import { Router } from "express";
import { Op } from "sequelize";
import { z } from "zod";
import { Bulb } from "../models/index.js";
import { authenticate } from "../middleware/auth.js";
import { permit, hasPermission } from "../middleware/access.js";
import { ApiError } from "../middleware/errors.js";
import { idSchema as id } from "../services/validation.js";
import {
  select,
  write,
  groupsSql,
  transaction,
  requireDivision,
  groupForWrite,
  addBulbs,
  audit,
  markGroups,
  suggested,
} from "../services/equipment.js";
const router = Router();
export { router as equipmentRouter };
router.use(authenticate, permit("monitor"));
const name = z.string().trim().min(1).max(100),
  key = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const code = z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/),
  current = z.number().finite().positive().max(100000).nullable();
const bulbFields = z
  .object({
    bulb_code: code,
    bulb_name: name,
    wattage: z.number().int().min(1).max(100000),
    expected_current: current.optional(),
    bulb_type: z.string().trim().max(80).nullable().optional(),
    manufacturer: z.string().trim().max(100).nullable().optional(),
    installation_date: z.iso.date().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();
const relay = z
  .object({
    name,
    ct_key: key.nullable(),
    division_id: id.optional(),
    bulbs: z.array(bulbFields).max(250).default([]),
  })
  .strict();
const controller = z
  .object({
    device_id: key,
    name,
    division_id: id,
    kind: z.enum(["Street", "High-mast", "Building", "Other"]),
    communication: z.enum(["4G", "Wi-Fi", "Ethernet"]),
    ct_count: z.number().int().min(0).max(64),
    capabilities: z
      .array(z.enum(["Current", "Voltage", "Energy meter"]))
      .max(3)
      .default([]),
    relays: z.array(relay).min(1).max(64),
  })
  .strict();
const bulbSelect = `SELECT b.*,r.name AS group_name,r.relay_key,r.ct_key,coalesce(c.device_id,b.controller_id) AS device_id,d.location_id,d.division_name,l.location_name FROM bulbs b JOIN divisions d ON d.id=b.division_id JOIN locations l ON l.id=d.location_id LEFT JOIN equipment_relays r ON r.id=b.group_id LEFT JOIN equipment_controllers c ON c.id=r.controller_id`;
router.get("/", async (_req, res) => {
  const [controllers, groups, locations, divisions] = await Promise.all([
    select("SELECT * FROM equipment_controllers ORDER BY name,id"),
    select(groupsSql + " ORDER BY c.name,r.id"),
    select("SELECT * FROM locations ORDER BY location_name"),
    select("SELECT * FROM divisions ORDER BY division_name"),
  ]);
  res.json({ controllers, groups, locations, divisions });
});
router.get("/bulbs", async (req, res) => {
  const q = z
    .object({
      archived: z.enum(["true", "false"]).default("false"),
      device_id: z.string().max(80).optional(),
      group_id: id.optional(),
      location_id: id.optional(),
      search: z.string().max(100).default(""),
      page: id.default(1),
      limit: id.max(200).default(50),
      unassigned: z.enum(["true", "false"]).default("false"),
    })
    .parse(req.query);
  const bind = [
    q.archived === "false",
    q.group_id ?? null,
    q.location_id ?? null,
    q.search,
    q.unassigned === "true",
    q.device_id ?? null,
  ];
  const wh =
    " WHERE b.is_active=$1 AND ($6::text IS NULL OR coalesce(c.device_id,b.controller_id)=$6) AND ($2::int IS NULL OR b.group_id=$2) AND ($3::int IS NULL OR d.location_id=$3) AND ($5::boolean=false OR b.group_id IS NULL) AND strpos(lower(concat_ws(' ',b.bulb_code,b.bulb_name,b.hardware_id,r.name,c.device_id,d.division_name,l.location_name)),lower($4))>0";
  const [totals] = await select(
    "SELECT count(*)::int AS total FROM (" + bulbSelect + wh + ") found",
    bind,
  );
  const rows = await select(
    bulbSelect + wh + " ORDER BY b.bulb_code,b.id LIMIT $7 OFFSET $8",
    [...bind, q.limit, (q.page - 1) * q.limit],
  );
  res.json({ rows, total: totals.total, page: q.page });
});
router.get("/suggest", permit("inventory.add"), async (req, res) => {
  const q = z
    .object({
      prefix: z
        .string()
        .regex(/^[A-Za-z][A-Za-z0-9_-]{0,20}$/)
        .default("LED"),
      start: z.coerce.number().int().min(0).max(999999999).optional(),
      width: z.coerce.number().int().min(1).max(9).default(3),
      count: id.max(250).default(1),
    })
    .parse(req.query);
  res.json({ codes: await suggested(q.prefix, q.start, q.width, q.count) });
});
router.get("/draft", permit("controllers.manage"), async (req, res) =>
  res.json(
    (
      await select(
        "SELECT body,updated_at FROM equipment_drafts WHERE user_id=$1",
        [req.user.id],
      )
    )[0] ?? { body: null },
  ),
);
router.put("/draft", permit("controllers.manage"), async (req, res) => {
  if (
    !req.body ||
    typeof req.body !== "object" ||
    Array.isArray(req.body) ||
    Buffer.byteLength(JSON.stringify(req.body), "utf8") > 512 * 1024
  )
    throw new ApiError(400, "Invalid setup draft.");
  await write(
    "INSERT INTO equipment_drafts(user_id,body) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET body=excluded.body,updated_at=now()",
    [req.user.id, JSON.stringify(req.body)],
  );
  res.sendStatus(204);
});
router.post("/controllers", permit("controllers.manage"), async (req, res) => {
  const b = controller.parse(req.body),
    sensors = b.relays.map((r) => r.ct_key).filter(Boolean);
  if (
    new Set(sensors).size !== sensors.length ||
    sensors.some(
      (s) => !/^CT[1-9][0-9]*$/.test(s) || Number(s.slice(2)) > b.ct_count,
    )
  )
    throw new ApiError(
      400,
      "Choose a distinct installed sensor for each relay, or leave it unassigned.",
    );
  const bulbs = b.relays.flatMap((r) => r.bulbs);
  if (bulbs.length > 250)
    throw new ApiError(400, "Add up to 250 bulbs per submission.");
  if (
    bulbs.length &&
    (!hasPermission(req.user, "inventory.add") ||
      (bulbs.length > 1 && !hasPermission(req.user, "inventory.bulk")))
  )
    throw new ApiError(403, "Bulb creation permission is required.");
  const result = await transaction(async (t) => {
    await requireDivision(b.division_id, t);
    const [c] = await select(
      "INSERT INTO equipment_controllers(device_id,name,division_id,kind,communication,ct_count,capabilities) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [
        b.device_id,
        b.name,
        b.division_id,
        b.kind,
        b.communication,
        b.ct_count,
        JSON.stringify([...new Set(b.capabilities)]),
      ],
      t,
    );
    for (const [i, r] of b.relays.entries()) {
      const div = r.division_id ?? b.division_id;
      if (div !== b.division_id) await requireDivision(div, t);
      const [g] = await select(
        "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [c.id, "RLY" + (i + 1), r.ct_key, r.name, div],
        t,
      );
      if (r.bulbs.length) await addBulbs(g, r.bulbs, req.user.id, t);
    }
    await audit(
      req.user.id,
      "controller-create",
      null,
      null,
      { device_id: c.device_id },
      t,
    );
    await write(
      "DELETE FROM equipment_drafts WHERE user_id=$1",
      [req.user.id],
      t,
    );
    return c;
  });
  res.status(201).json(result);
});
router.patch(
  "/controllers/:id",
  permit("controllers.manage"),
  async (req, res) => {
    const b = z
      .object({
        name,
        kind: controller.shape.kind,
        communication: z.enum(["4G", "Wi-Fi", "Ethernet", "Unreported"]),
      })
      .strict()
      .parse(req.body);
    const [row] = await select(
      "UPDATE equipment_controllers SET name=$2,kind=$3,communication=$4 WHERE id=$1 RETURNING *",
      [id.parse(req.params.id), b.name, b.kind, b.communication],
    );
    if (!row) throw new ApiError(404, "Controller not found.");
    res.json(row);
  },
);
router.patch("/groups/:id", permit("controllers.manage"), async (req, res) => {
  const b = z
    .object({
      name,
      expected_override: current,
      tolerance_pct: z.number().positive().max(100),
      ct_key: key.nullable(),
      version: id,
    })
    .strict()
    .parse(req.body);
  await transaction(async (t) => {
    const g = await groupForWrite(id.parse(req.params.id), t);
    if (g.version !== b.version)
      throw new ApiError(409, "The group changed. Refresh before editing.");
    const [c] = await select(
      "SELECT ct_count FROM equipment_controllers WHERE id=$1",
      [g.controller_id],
      t,
    );
    if (
      b.ct_key &&
      (!/^CT[1-9][0-9]*$/.test(b.ct_key) ||
        Number(b.ct_key.slice(2)) > c.ct_count)
    )
      throw new ApiError(400, "Select an installed CT sensor.");
    await write(
      "UPDATE equipment_relays SET name=$2,expected_override=$3,tolerance_pct=$4,ct_key=$5,review_required=review_required OR ct_key IS DISTINCT FROM $5 OR expected_override IS DISTINCT FROM $3,version=version+1 WHERE id=$1",
      [g.id, b.name, b.expected_override, b.tolerance_pct, b.ct_key],
      t,
    );
    await audit(req.user.id, "group-edit", null, g.id, b, t);
  });
  res.sendStatus(204);
});
router.post("/groups/:id/bulbs", permit("inventory.add"), async (req, res) => {
  const b = z
    .object({ bulbs: z.array(bulbFields).min(1).max(250) })
    .strict()
    .parse(req.body);
  if (b.bulbs.length > 1 && !hasPermission(req.user, "inventory.bulk"))
    throw new ApiError(403, "Bulk permission is required.");
  const rows = await transaction(async (t) =>
    addBulbs(
      await groupForWrite(id.parse(req.params.id), t),
      b.bulbs,
      req.user.id,
      t,
    ),
  );
  res.status(201).json({ rows });
});
const changes = bulbFields
  .partial()
  .extend({ group_id: id.optional() })
  .strict();
router.post("/bulbs/change", async (req, res) => {
  const b = z
    .object({
      items: z
        .array(z.object({ id, revision: id }).strict())
        .min(1)
        .max(250),
      action: z.enum(["edit", "archive", "restore", "purge"]),
      changes: changes.optional(),
      confirm: z.string().max(40).optional(),
    })
    .strict()
    .parse(req.body);
  const required = {
    edit: "inventory.edit",
    archive: "inventory.archive",
    restore: "inventory.archive",
    purge: "inventory.purge",
  };
  if (
    !hasPermission(req.user, required[b.action]) ||
    (b.items.length > 1 && !hasPermission(req.user, "inventory.bulk"))
  )
    throw new ApiError(403, "Permission is required for this change.");
  const edits = b.changes ?? {};
  if (
    (b.action === "edit") !== !!Object.keys(edits).length ||
    new Set(b.items.map((i) => i.id)).size !== b.items.length
  )
    throw new ApiError(400, "Select bulbs and enter the changes.");
  if (b.items.length > 1 && (edits.bulb_code || b.action === "purge"))
    throw new ApiError(
      400,
      "Change IDs or permanently delete one bulb at a time.",
    );
  await transaction(async (t) => {
    const rows = await Bulb.findAll({
      where: { id: { [Op.in]: b.items.map((i) => i.id) } },
      order: [["id", "ASC"]],
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (rows.length !== b.items.length)
      throw new ApiError(404, "One or more bulbs could not be found.");
    const dest = edits.group_id ? await groupForWrite(edits.group_id, t) : null;
    const affected = [];
    for (const row of rows) {
      if (row.revision !== b.items.find((i) => i.id === row.id).revision)
        throw new ApiError(
          409,
          "A selected bulb changed. Refresh and review the selection.",
        );
      if (row.is_active !== ["edit", "archive"].includes(b.action))
        throw new ApiError(
          409,
          "A selected bulb is no longer in the expected state.",
        );
      if (b.action === "purge") {
        if (b.confirm !== row.bulb_code)
          throw new ApiError(400, "Type the exact bulb ID to confirm.");
        if (row.hardware_id)
          throw new ApiError(
            409,
            "Keep this hardware-linked bulb archived to preserve its device identity and history.",
          );
        const [has] = await select(
          "SELECT EXISTS(SELECT 1 FROM energy_readings WHERE bulb_id=$1 UNION ALL SELECT 1 FROM bulb_status WHERE bulb_id=$1 UNION ALL SELECT 1 FROM firebase_samples WHERE bulb_id=$1) AS history",
          [row.id],
          t,
        );
        if (has.history)
          throw new ApiError(
            409,
            "This bulb has readings. Keep it archived to preserve its history.",
          );
        await audit(
          req.user.id,
          b.action,
          row.id,
          row.group_id,
          { bulb_code: row.bulb_code },
          t,
        );
        await row.destroy({ transaction: t });
        continue;
      }
      const before = row.toJSON();
      if (b.action === "edit")
        await row.update(
          { ...edits, ...(dest && { division_id: dest.division_id }) },
          { transaction: t },
        );
      else
        await row.update(
          {
            is_active: b.action === "restore",
            archived_at: b.action === "archive" ? new Date() : null,
          },
          { transaction: t },
        );
      if (
        b.action !== "edit" ||
        ["group_id", "wattage", "expected_current", "bulb_type"].some(
          (k) =>
            Object.hasOwn(edits, k) && String(before[k]) !== String(edits[k]),
        )
      )
        affected.push(before.group_id, row.group_id);
      await audit(
        req.user.id,
        b.action,
        row.id,
        row.group_id,
        { old: before, change: edits },
        t,
      );
    }
    await markGroups(affected, t);
  });
  res.sendStatus(204);
});
router.post(
  "/controllers/:id/relays",
  permit("controllers.manage"),
  async (req, res) => {
    const b = z
      .object({
        name,
        division_id: id,
        ct_count: z.number().int().min(0).max(64),
        ct_key: key.nullable(),
      })
      .strict()
      .parse(req.body);
    const row = await transaction(async (t) => {
      const [c] = await select(
        "SELECT * FROM equipment_controllers WHERE id=$1 FOR UPDATE",
        [id.parse(req.params.id)],
        t,
      );
      if (!c) throw new ApiError(404, "Controller not found.");
      await requireDivision(b.division_id, t);
      const [{ count }] = await select(
        "SELECT count(*)::int AS count FROM equipment_relays WHERE controller_id=$1",
        [c.id],
        t,
      );
      if (
        count >= 64 ||
        b.ct_count < c.ct_count ||
        (b.ct_key &&
          (!/^CT[1-9][0-9]*$/.test(b.ct_key) ||
            Number(b.ct_key.slice(2)) > b.ct_count))
      )
        throw new ApiError(400, "Check the installed relay and sensor counts.");
      await write(
        "UPDATE equipment_controllers SET ct_count=$2 WHERE id=$1",
        [c.id, b.ct_count],
        t,
      );
      const [g] = await select(
        "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [c.id, "RLY" + (count + 1), b.ct_key, b.name, b.division_id],
        t,
      );
      await audit(
        req.user.id,
        "relay-add",
        null,
        g.id,
        { device_id: c.device_id, relay_key: g.relay_key },
        t,
      );
      return g;
    });
    res.status(201).json(row);
  },
);
router.post("/locations", permit("controllers.manage"), async (req, res) => {
  const b = z
    .object({
      name,
      division: name,
      municipality: z.string().max(100).optional(),
      zone: z.string().max(100).optional(),
      ward: z.string().max(100).optional(),
    })
    .strict()
    .parse(req.body);
  const place = await transaction(async (t) => {
    const [site] = await select(
      "INSERT INTO locations(location_name,created_at,municipality,zone,ward) VALUES($1,now(),$2,$3,$4) RETURNING *",
      [b.name, b.municipality || null, b.zone || null, b.ward || null],
      t,
    );
    const [division] = await select(
      "INSERT INTO divisions(location_id,division_name) VALUES($1,$2) RETURNING *",
      [site.id, b.division],
      t,
    );
    return { site, division };
  });
  res.status(201).json(place);
});
router.get("/connection", permit("controllers.manage"), async (req, res) => {
  const device = key.parse(req.query.device_id);
  const channels = [];
  if (process.env.STAGE2_ENABLED === "true") {
    const { parseExtraChannels } = await import("./stage2.js");
    channels.push(
      { device: "LG001", relay: "RLY1", ct: "CT1" },
      ...parseExtraChannels(process.env.STAGE2_EXTRA_CHANNELS),
    );
  }
  const candidates = channels.filter((c) => c.device === device);
  if (!candidates.length)
    return res.json({
      online: null,
      message:
        "No connected gateway adapter for this hardware ID. Save the layout and commission its firmware.",
    });
  const assigned = await select(
    "SELECT r.relay_key,r.ct_key FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id WHERE c.device_id=$1",
    [device],
  );
  const c = candidates.find((c) =>
    assigned.some((r) => r.relay_key === c.relay && r.ct_key === c.ct),
  );
  if (!c)
    return res.json({
      online: null,
      message:
        "Save the matching controller, relay and sensor assignment before checking its gateway.",
    });
  const route =
    c.device === "LG001" && c.relay === "RLY1" && c.ct === "CT1"
      ? "LG001"
      : "channels/" +
        [c.device, c.relay, c.ct].map(encodeURIComponent).join("/");
  res.redirect(307, "/api/stage2/" + route);
});
router.get("/bulbs/:id", async (req, res) => {
  const [bulb] = await select(bulbSelect + " WHERE b.id=$1", [
    id.parse(req.params.id),
  ]);
  if (!bulb) throw new ApiError(404, "Bulb not found.");
  res.json(bulb);
});
