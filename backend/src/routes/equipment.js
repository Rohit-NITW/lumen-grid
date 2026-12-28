import { Router } from "express";
import { mountControllerLifecycle, synchronizeControllerRegistry } from "../services/controller-lifecycle.js";
import { mountCalibrationHistory } from "../services/calibration-history.js";
import { Op } from "sequelize";
import { z } from "zod";
import { Bulb } from "../models/index.js";
import { authenticate } from "../middleware/auth.js";
import { permit, hasPermission } from "../middleware/access.js";
import {
  circuitReading,
  circuitSummary,
  directoryTransport,
  configureChannels,
  devicePresence,
  probeController,
} from "../services/controller-directory.js";
import { getStage2Storage } from "../services/stage2-store.js";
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
mountCalibrationHistory(router);
mountControllerLifecycle(router);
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
    bulbs: z.array(bulbFields).default([]),
  })
  .strict();
const count = z.number().int().nonnegative().max(2147483647);
const supportedFields = {
  supported_relay_count: count.optional(),
  supported_ct_count: count.optional(),
  capabilities_verified: z.literal(true).optional(),
};
const controller = z
  .object({
    device_id: key,
    display_id: key.optional(),
    name,
    division_id: id,
    hardware_model: z.string().trim().max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    kind: z
      .enum(["Street", "High-mast", "Building", "Other"])
      .default("Street"),
    communication: z
      .enum(["4G", "Wi-Fi", "Ethernet", "Unreported"])
      .default("Unreported"),
    ct_count: count.optional(),
    capabilities: z
      .array(z.enum(["Current", "Voltage", "Energy meter"]))
      .default([]),
    relays: z.array(relay).optional(),
    ...supportedFields,
  })
  .strict();
function hasCounts(b) {
  return b.supported_relay_count != null || b.supported_ct_count != null;
}
function assertVerified(b) {
  if (
    hasCounts(b) &&
    (!b.capabilities_verified ||
      b.supported_relay_count == null ||
      b.supported_ct_count == null)
  )
    throw new ApiError(
      400,
      "Confirm both supported channel counts against the installed hardware.",
    );
}
async function mutableController(id, t) {
  const [c] = await select(
    "SELECT * FROM equipment_controllers WHERE id=$1 AND archived_at IS NULL FOR UPDATE",
    [id],
    t,
  );
  if (!c) throw new ApiError(404, "Controller not found.");
  return c;
}
function ensureIdle(device, relayKey) {
  const store = getStage2Storage();
  const active = store?.activeTargets?.().some(({ channel }) => {
    const [d, r] = channel.split("/");
    return d === device && (!relayKey || r === relayKey);
  });
  if (active)
    throw new ApiError(
      409,
      "Stop the active calibration before changing this equipment.",
    );
}
const bulbSelect = `SELECT b.*,r.name AS group_name,c.display_id AS controller_display_id,r.relay_key,r.ct_key,coalesce(c.device_id,b.controller_id) AS device_id,
  (SELECT count(*)::int FROM bulbs peer WHERE peer.group_id=r.id AND peer.is_active) AS group_bulb_count,
  EXISTS(SELECT 1 FROM equipment_relays other WHERE other.controller_id=r.controller_id AND other.ct_key=r.ct_key AND other.id<>r.id) AS sensor_shared,d.location_id,d.division_name,l.location_name FROM bulbs b JOIN divisions d ON d.id=b.division_id JOIN locations l ON l.id=d.location_id LEFT JOIN equipment_relays r ON r.id=b.group_id LEFT JOIN equipment_controllers c ON c.id=r.controller_id`;
router.get("/", async (_req, res) => {
  const [controllers, groups, locations, divisions, sensors, organizations] =
    await Promise.all([
      select(`SELECT c.*, (SELECT count(*)::int FROM equipment_incidents i JOIN equipment_relays r ON r.id=i.group_id
      WHERE r.controller_id=c.id AND i.recovered_at IS NULL) AS active_faults FROM equipment_controllers c WHERE c.archived_at IS NULL ORDER BY c.name,c.id`),
      select(groupsSql + " WHERE c.archived_at IS NULL ORDER BY c.name,r.id"),
      select("SELECT * FROM locations ORDER BY location_name"),
      select("SELECT * FROM divisions ORDER BY division_name"),
      select(`SELECT s.* FROM equipment_sensors s JOIN equipment_controllers c ON c.id=s.controller_id WHERE c.archived_at IS NULL AND
      (c.verified_ct_keys IS NULL OR s.ct_key=ANY(c.verified_ct_keys)) AND
      (c.verified_ct_keys IS NOT NULL OR c.supported_ct_count IS NULL OR
       CASE WHEN s.ct_key ~ '^CT[1-9][0-9]*$' THEN substring(s.ct_key FROM 3)::numeric<=c.supported_ct_count ELSE false END) ORDER BY s.id`),
      select("SELECT * FROM organizations ORDER BY name"),
    ]);
  res.json({
    controllers: controllers.map((c) => ({
      ...c, binding_uid: undefined, is_bound: !!c.binding_uid,
      ...devicePresence(c.device_id),
    })),
    groups: groups.map(circuitSummary),
    locations,
    divisions,
    organizations,
    sensors,
  });
});
router.get("/activity", async (req, res) => {
  const q = z
    .object({ device_id: key.optional(), page: id.default(1) })
    .parse(req.query);
  const rows = await select(
    `SELECT a.id,a.action,a.bulb_id,a.group_id,a.details,a.created_at,u.full_name AS actor,
    coalesce(c.device_id, a.details->>'device_id', changed.device_id) AS device_id
    FROM equipment_activity a LEFT JOIN users u ON u.id=a.actor_id LEFT JOIN equipment_relays r ON r.id=a.group_id
    LEFT JOIN equipment_controllers c ON c.id=r.controller_id LEFT JOIN equipment_controllers changed ON changed.id::text=a.details->>'controller_id'
    WHERE ($1::text IS NULL OR coalesce(c.device_id,a.details->>'device_id',changed.device_id)=$1) AND ($3::int IS NULL OR a.details->>'recorded_location_id'=$3::int::text) ORDER BY a.id DESC LIMIT 51 OFFSET $2`,
    [q.device_id ?? null, (q.page - 1) * 50,req.user.access_location_id ?? null],
  );
  res.json({ rows: rows.slice(0, 50), more: rows.length > 50, page: q.page });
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
  res.json({
    rows: rows.map((row) => {
      const reading =
        row.is_active && !row.sensor_shared ? circuitReading(row) : null;
      const group_state =
        reading?.phase === "confirmed" ? reading.observed : null;
      return {
        ...row,
        group_state,
        light_state: row.group_bulb_count === 1 ? group_state : null,
      };
    }),
    total: totals.total,
    page: q.page,
  });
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
      count: id.max(10000).default(1),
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
router.post("/bulbs/check-ids", async (req, res) => {
  if (
    !["inventory.add", "inventory.edit"].some((p) => hasPermission(req.user, p))
  )
    throw new ApiError(403, "Inventory permission is required.");
  const { codes, exclude_id } = z
    .object({ codes: z.array(code), exclude_id: id.optional() })
    .strict()
    .parse(req.body);
  const existing = await select(
    "SELECT bulb_code FROM bulbs WHERE bulb_code=ANY($1::text[]) AND ($2::int IS NULL OR id<>$2)",
    [codes, exclude_id ?? null],
  );
  const duplicates = new Set(existing.map((b) => b.bulb_code));
  const seen = new Set();
  for (const value of codes) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  res.json({ duplicates: [...duplicates] });
});
router.post("/controllers", permit("controllers.manage"), async (req, res) => {
  const b = controller.parse(req.body);
  assertVerified(b);
  const legacy = b.relays != null;
  if ((legacy || b.ct_count != null) && !hasCounts(b))
    throw new ApiError(
      400,
      "Confirm the relay and sensor counts against the installed hardware.",
    );
  const layout = b.relays ?? [];
  const sensors = layout.map((r) => r.ct_key).filter(Boolean);
  if (
    legacy &&
    ((hasCounts(b) &&
      (layout.length > b.supported_relay_count ||
        b.ct_count !== b.supported_ct_count)) ||
      new Set(sensors).size !== sensors.length ||
      sensors.some(
        (k) =>
          !/^CT[1-9][0-9]*$/.test(k) || Number(k.slice(2)) > (b.ct_count ?? 0),
      ))
  )
    throw new ApiError(
      400,
      "Choose a distinct installed sensor for each initial channel. Shared mapping is available in Configure Relays.",
    );
  const bulbs = layout.flatMap((r) => r.bulbs);
  if (
    bulbs.length &&
    (!hasPermission(req.user, "inventory.add") ||
      (bulbs.length > 1 && !hasPermission(req.user, "inventory.bulk")))
  )
    throw new ApiError(403, "Bulb creation permission is required.");
  const result = await transaction(async (t) => {
    await requireDivision(b.division_id, t);
    const [c] = await select(
      `INSERT INTO equipment_controllers(device_id,name,division_id,kind,communication,ct_count,capabilities,hardware_model,description,display_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10::varchar,$1::varchar))
      ON CONFLICT(device_id) DO UPDATE SET division_id=EXCLUDED.division_id,name=EXCLUDED.name,description=EXCLUDED.description,display_id=coalesce($10::varchar,equipment_controllers.display_id),
      hardware_model=coalesce(equipment_controllers.hardware_model,EXCLUDED.hardware_model),kind=EXCLUDED.kind,communication=EXCLUDED.communication
      WHERE $11::boolean AND equipment_controllers.division_id IS NULL AND equipment_controllers.archived_at IS NULL RETURNING *`,
      [
        b.device_id,
        b.name,
        b.division_id,
        b.kind,
        b.communication,
        b.ct_count ?? 0,
        JSON.stringify(b.capabilities),
        b.hardware_model ?? null,
        b.description ?? null,
        b.display_id ?? null,
        !req.user.access_location_id,
      ],
      t,
    );
    if (!c)
      throw new ApiError(
        409,
        "A controller already uses this ID. Open its existing record.",
      );
    if (
      c.capability_source === "firmware" &&
      (legacy ||
        (hasCounts(b) &&
          (b.supported_relay_count !== c.supported_relay_count ||
            b.supported_ct_count !== c.supported_ct_count)))
    )
      throw new ApiError(
        409,
        "Use the relay and sensor keys reported by this controller.",
      );
    for (const [i, r] of layout.entries()) {
      const div = r.division_id ?? c.division_id;
      await requireDivision(div, t);
      const [g] = await select(
        "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [c.id, "RLY" + (i + 1), r.ct_key, r.name, div],
        t,
      );
      if (r.bulbs.length) await addBulbs(g, r.bulbs, req.user.id, t);
    }
    if (c.capability_source === "firmware")
      await configureChannels(
        c,
        {
          relays: c.supported_relay_count,
          sensors: c.supported_ct_count,
          relayKeys: c.verified_relay_keys,
          ctKeys: c.verified_ct_keys,
          source: "firmware",
        },
        t,
      );
    else if (hasCounts(b))
      await configureChannels(
        c,
        {
          relays: b.supported_relay_count,
          sensors: b.supported_ct_count,
          source: "technician",
        },
        t,
      );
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
    return mutableController(c.id, t);
  });
  res.status(201).json({ ...result, binding_uid: undefined, is_bound: !!result.binding_uid });
});
router.patch(
  "/controllers/:id",
  permit("controllers.manage"),
  async (req, res) => {
    const b = controller
      .pick({
        name: true,
        display_id: true,
        division_id: true,
        hardware_model: true,
        description: true,
        kind: true,
        communication: true,
        supported_relay_count: true,
        supported_ct_count: true,
        capabilities_verified: true,
      })
      .partial()
      .extend({
        record_revision: id.optional(),
        kind: controller.shape.kind.removeDefault().optional(),
        communication: controller.shape.communication
          .removeDefault()
          .optional(),
      })
      .strict()
      .parse(req.body);
    assertVerified(b);
    const result = await transaction(async (t) => {
      let c = await mutableController(id.parse(req.params.id), t);
      ensureIdle(c.device_id);
      if (b.record_revision != null && b.record_revision !== c.record_revision) throw new ApiError(409,"This controller changed. Refresh and try again.");
      const newlyAssigned = c.division_id == null && b.division_id != null;
      if (b.division_id != null && b.division_id !== c.division_id) {
        await requireDivision(b.division_id, t);
        await write(
          "UPDATE equipment_relays SET division_id=$2,version=version+1 WHERE controller_id=$1",
          [c.id, b.division_id],
          t,
        );
        await write(
          "UPDATE bulbs SET division_id=$2 WHERE group_id IN (SELECT id FROM equipment_relays WHERE controller_id=$1)",
          [c.id, b.division_id],
          t,
        );
      }
      [c] = await select(
        `UPDATE equipment_controllers SET name=coalesce($2,name),division_id=coalesce($3,division_id),hardware_model=coalesce($4,hardware_model),
      description=coalesce($5,description),kind=coalesce($6,kind),communication=coalesce($7,communication),display_id=coalesce($8,display_id) WHERE id=$1 RETURNING *`,
        [
          c.id,
          b.name ?? null,
          b.division_id ?? null,
          b.hardware_model ?? null,
          b.description ?? null,
          b.kind ?? null,
          b.communication ?? null,
          b.display_id ?? null,
        ],
        t,
      );
      if (hasCounts(b)) {
        if (
          c.capability_source === "firmware" &&
          (b.supported_relay_count !== c.supported_relay_count ||
            b.supported_ct_count !== c.supported_ct_count)
        )
          throw new ApiError(
            409,
            "Use the authenticated controller's reported channel list.",
          );
        if (c.capability_source !== "firmware")
          await configureChannels(
            c,
            {
              relays: b.supported_relay_count,
              sensors: b.supported_ct_count,
              source: "technician",
            },
            t,
          );
      }
      if (c.capability_source === "firmware" && newlyAssigned)
        await configureChannels(
          c,
          {
            relays: c.supported_relay_count,
            sensors: c.supported_ct_count,
            relayKeys: c.verified_relay_keys,
            ctKeys: c.verified_ct_keys,
            source: "firmware",
          },
          t,
        );
      await audit(
        req.user.id,
        "controller-edit",
        null,
        null,
        { controller_id: c.id, changes: b },
        t,
      );
      return mutableController(c.id, t);
    });
    res.json({ ...result, binding_uid: undefined, is_bound: !!result.binding_uid });
  },
);
router.delete(
  "/controllers/:id",
  permit("controllers.manage"),
  async (req, res) => {
    await transaction(async (t) => {
      const c = await mutableController(id.parse(req.params.id), t);
      ensureIdle(c.device_id);
      const [mapping] = await select(
        `SELECT EXISTS(SELECT 1 FROM bulbs b LEFT JOIN equipment_relays r ON r.id=b.group_id WHERE b.is_active AND (r.controller_id=$1 OR b.controller_id=$2))
      OR EXISTS(SELECT 1 FROM equipment_relays WHERE controller_id=$1 AND ct_key IS NOT NULL)
      OR EXISTS(SELECT 1 FROM automation_versions v JOIN equipment_relays r ON r.id=v.group_id WHERE r.controller_id=$1) AS active`,
        [c.id, c.device_id],
        t,
      );
      if (mapping.active)
        throw new ApiError(
          409,
          "Move active bulbs and remove sensor and schedule mappings before archiving this controller.",
        );
      const uid = c.binding_uid ?? (!req.user.access_location_id ? (await directoryTransport()?.verifiedDeviceIdentity?.(c.device_id))?.uid : null) ?? null;
      await write(
        "UPDATE equipment_controllers SET archived_at=now(),disabled_at=coalesce(disabled_at,now()),binding_uid=$2::varchar,bound_at=CASE WHEN $2::varchar IS NOT NULL THEN coalesce(bound_at,now()) ELSE bound_at END,registry_pending=($2::varchar IS NOT NULL) WHERE id=$1",
        [c.id, uid],
        t,
      );
      await audit(
        req.user.id,
        "controller-archive",
        null,
        null,
        { controller_id: c.id },
        t,
      );
    });
    await synchronizeControllerRegistry(id.parse(req.params.id));
    res.sendStatus(204);
  },
);
router.patch("/sensors/:id", permit("controllers.manage"), async (req, res) => {
  const b = z.object({ name }).strict().parse(req.body);
  const result = await transaction(async (t) => {
    const [row] = await select(
      "UPDATE equipment_sensors s SET name=$2 FROM equipment_controllers c WHERE s.id=$1 AND c.id=s.controller_id AND c.archived_at IS NULL RETURNING s.*",
      [id.parse(req.params.id), b.name],
      t,
    );
    if (!row) throw new ApiError(404, "Sensor not found.");
    await audit(
      req.user.id,
      "sensor-rename",
      null,
      null,
      { sensor_id: row.id, name: b.name },
      t,
    );
    return row;
  });
  res.json(result);
});
router.patch("/groups/:id", permit("controllers.manage"), async (req, res) => {
  const b = z
    .object({
      name: name.optional(),
      expected_override: current.optional(),
      tolerance_pct: z.number().positive().max(100).optional(),
      ct_key: key.nullable().optional(),
      contactor_id: z.string().trim().min(1).max(100).nullable().optional(),
      bulb_type: z.string().trim().min(1).max(80).nullable().optional(),
      nominal_bulb_watts: z.number().int().min(1).max(100000).nullable().optional(),
      supply_voltage: z.number().finite().positive().nullable().optional(),
      power_factor: z.number().min(0).max(1).nullable().optional(),
      version: id,
    })
    .strict()
    .parse(req.body);
  await transaction(async (t) => {
    const g = await groupForWrite(id.parse(req.params.id), t);
    if (g.version !== b.version)
      throw new ApiError(409, "The group changed. Refresh before editing.");
    const c = await mutableController(g.controller_id, t);
    const sensor = b.ct_key === undefined ? g.ct_key : b.ct_key;
    if (
      sensor !== null &&
      !(
        await select(
          "SELECT id FROM equipment_sensors WHERE controller_id=$1 AND ct_key=$2",
          [c.id, sensor],
          t,
        )
      ).length
    )
      throw new ApiError(
        400,
        "Select an installed current sensor belonging to this controller.",
      );
    if (sensor && c.verified_ct_keys && !c.verified_ct_keys.includes(sensor))
      throw new ApiError(
        400,
        "The controller does not report this current sensor.",
      );
    if (
      sensor &&
      !c.verified_ct_keys &&
      c.supported_ct_count != null &&
      (!/^CT[1-9][0-9]*$/.test(sensor) ||
        Number(sensor.slice(2)) > c.supported_ct_count)
    )
      throw new ApiError(
        400,
        "The current sensor exceeds verified hardware support.",
      );
    ensureIdle(c.device_id);
    if (g.ct_key !== sensor)
      await write(
        "UPDATE equipment_relays SET review_required=true,version=version+1 WHERE controller_id=$1 AND ct_key=ANY($2::text[]) AND id<>$3",
        [c.id, [g.ct_key, sensor].filter(Boolean), g.id],
        t,
      );
    await write(
      `UPDATE equipment_relays SET name=$2,expected_override=$3,tolerance_pct=$4,ct_key=$5::varchar,
      contactor_id=$6,bulb_type=$7::varchar,nominal_bulb_watts=$8,supply_voltage=$9,power_factor=$10,
      electrical_configured_at=CASE WHEN supply_voltage IS DISTINCT FROM $9 OR power_factor IS DISTINCT FROM $10 THEN now() ELSE electrical_configured_at END,
      review_required=review_required OR ct_key IS DISTINCT FROM $5::varchar OR expected_override IS DISTINCT FROM $3
        OR bulb_type IS DISTINCT FROM $7::varchar OR nominal_bulb_watts IS DISTINCT FROM $8 OR supply_voltage IS DISTINCT FROM $9,
      version=version+1 WHERE id=$1`,
      [
        g.id,
        b.name ?? g.name,
        b.expected_override === undefined
          ? g.expected_override
          : b.expected_override,
        b.tolerance_pct ?? g.tolerance_pct,
        sensor,
        ...["contactor_id","bulb_type","nominal_bulb_watts","supply_voltage","power_factor"].map(field=>b[field] === undefined ? g[field] : b[field]),
      ],
      t,
    );
    await audit(req.user.id, "group-edit", null, g.id, b, t);
  });
  res.sendStatus(204);
});
router.post("/groups/:id/bulbs", permit("inventory.add"), async (req, res) => {
  const b = z
    .object({ bulbs: z.array(bulbFields).min(1) })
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
      items: z.array(z.object({ id, revision: id }).strict()).min(1),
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
    const groupIds = [
      ...new Set(
        [...rows.map((b) => b.group_id), edits.group_id].filter(Boolean),
      ),
    ].sort((a, b) => a - b);
    const groups = new Map();
    for (const groupId of groupIds) {
      const [g] = await select(
        "SELECT r.*,c.device_id,c.archived_at FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id WHERE r.id=$1 FOR UPDATE OF r,c",
        [groupId],
        t,
      );
      if (!g || (g.archived_at && edits.group_id === g.id))
        throw new ApiError(409, "Select a relay on an active controller.");
      ensureIdle(g.device_id, g.relay_key);
      groups.set(g.id, g);
    }
    const dest = edits.group_id ? groups.get(edits.group_id) : null;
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
            ...(b.action === "restore" && groups.get(row.group_id)?.archived_at
              ? { group_id: null }
              : {}),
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
        relay_key: key.optional(),
        division_id: id,
        ct_count: count.optional(),
        ct_key: key.nullable(),
      })
      .strict()
      .parse(req.body);
    const row = await transaction(async (t) => {
      const c = await mutableController(id.parse(req.params.id), t);
      ensureIdle(c.device_id);
      if (c.supported_relay_count == null || c.capability_source === "unknown")
        throw new ApiError(
          409,
          "Verify this controller's hardware capabilities first.",
        );
      if (
        c.division_id !== b.division_id ||
        (b.ct_count != null && b.ct_count !== c.supported_ct_count)
      )
        throw new ApiError(
          400,
          "Use the controller's division and verified sensor configuration.",
        );
      const [candidate] = await select(
        `SELECT k FROM (SELECT unnest($2::text[]) AS k UNION ALL
        SELECT 'RLY'||n FROM generate_series(1, CASE WHEN $2::text[] IS NULL THEN $3 ELSE 0 END) n) available
        WHERE ($4::text IS NULL OR k=$4) AND NOT EXISTS(SELECT 1 FROM equipment_relays WHERE controller_id=$1 AND relay_key=k) LIMIT 1`,
        [
          c.id,
          c.verified_relay_keys,
          c.supported_relay_count,
          b.relay_key ?? null,
        ],
        t,
      );
      const physical = candidate?.k;
      if (!physical)
        throw new ApiError(
          409,
          "No unused verified relay matches this selection.",
        );
      if (
        b.ct_key &&
        !(
          await select(
            "SELECT id FROM equipment_sensors WHERE controller_id=$1 AND ct_key=$2",
            [c.id, b.ct_key],
            t,
          )
        ).length
      )
        throw new ApiError(400, "Choose an installed current sensor.");
      const [g] = await select(
        "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [c.id, physical, b.ct_key, b.name, b.division_id],
        t,
      );
      await audit(
        req.user.id,
        "relay-add",
        null,
        g.id,
        { device_id: c.device_id, relay_key: physical },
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
router.get("/probe", permit("controllers.manage"), async (req, res) => {
  res.json(await probeController(key.parse(req.query.device_id)));
});
router.get("/connection", permit("controllers.manage"), async (req, res) => {
  const device = key.parse(req.query.device_id);
  const { configuredChannels } = await import("./stage2.js");
  const known =
    process.env.STAGE2_ENABLED === "true"
      ? configuredChannels(process.env).filter((c) => c.device === device)
      : [];
  const assigned = await select(
    groupsSql +
      " WHERE c.archived_at IS NULL AND c.device_id=$1 AND r.ct_key IS NOT NULL ORDER BY r.id",
    [device],
  );
  const match =
    assigned.find((r) =>
      known.some((c) => c.ct === r.ct_key && c.relay === r.relay_key),
    ) ?? (getStage2Storage() ? assigned[0] : null);
  if (!match)
    return res.json({
      ...(await probeController(device)),
      message:
        "No monitored channel is configured. Confirm the controller and sensor mapping.",
    });
  res.redirect(
    307,
    "/api/stage2/channels/" +
      [device, match.relay_key, match.ct_key].map(encodeURIComponent).join("/"),
  );
});
router.get("/bulbs/:id", async (req, res) => {
  const [bulb] = await select(bulbSelect + " WHERE b.id=$1", [
    id.parse(req.params.id),
  ]);
  if (!bulb) throw new ApiError(404, "Bulb not found.");
  res.json(bulb);
});
