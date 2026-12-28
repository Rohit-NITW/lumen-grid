import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { permit } from "../middleware/access.js";
import { ApiError } from "../middleware/errors.js";
import { sequelize } from "../config/database.js";
import { select } from "../services/equipment.js";
import {
  circuitReading,
  devicePresence,
} from "../services/controller-directory.js";

export const fieldRouter = Router();
fieldRouter.use(authenticate, permit("monitor"));
const id = z.coerce.number().int().positive();
const site = (req) =>
  req.user.access_location_id ||
  (req.query.location_id ? id.parse(req.query.location_id) : null);
const address = ` JOIN equipment_relays r ON r.id=i.group_id JOIN equipment_controllers c ON c.id=r.controller_id
 JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id `;
const ticketFrom =
  " FROM service_tickets t JOIN equipment_incidents i ON i.id=t.incident_id ";
const ticketFields = `t.*,i.group_id,i.code,i.message,i.priority,i.opened_at,i.recovered_at,
  i.details->>'action' AS suggested_action, coalesce(t.equipment_at_open->>'affected',i.details->'load'->>'estimatedFailed') AS affected_estimate,
  t.equipment_at_open->>'device' AS device_id,t.equipment_at_open->>'label' AS display_id,t.equipment_at_open->>'relay' AS relay_key,
  t.equipment_at_open->>'circuit' AS circuit,t.equipment_at_open->>'division' AS division_name,t.equipment_at_open->>'location' AS location_name`;
const statuses = [
  "open",
  "assigned",
  "repairing",
  "repaired",
  "verified",
  "closed",
];
const permittedTransitions = {
  assign: ["open", "assigned", "repairing"],
  start: ["assigned"],
  repair: ["repairing"],
  verify: ["repaired"],
  close: ["verified"],
};
const actionStatus = {
  assign: "assigned",
  start: "repairing",
  repair: "repaired",
  verify: "verified",
  close: "closed",
};
const shortText = z.string().trim().max(2000);
const ticketAction = z
  .object({
    action: z.enum(["assign", "start", "repair", "verify", "close"]),
    revision: id,
    technician: z.string().trim().max(100).optional(),
    notes: shortText.optional(),
    components: shortText.optional(),
    cost: z.number().nonnegative().max(99999999999).optional(),
    verification: shortText.optional(),
  })
  .strict();
async function getTicket(req, tx, lock = false) {
  const [row] = await select(
    "SELECT " +
      ticketFields +
      ticketFrom +
      " WHERE t.id=$1 AND ($2::integer IS NULL OR t.opened_location_id=$2)" +
      (lock ? " FOR UPDATE OF t" : ""),
    [id.parse(req.params.ticket), site(req)],
    tx,
  );
  if (!row) throw new ApiError(404, "Ticket not found.");
  return row;
}
fieldRouter.get("/tickets", async (req, res) => {
  const page = id.parse(req.query.page || 1),
    status = z
      .enum([...statuses, "pending", "all"])
      .parse(req.query.status || "pending");
  const where =
    " WHERE ($1::integer IS NULL OR t.opened_location_id=$1) AND ($2='all' OR ($2='pending' AND t.status<>'closed') OR t.status=$2)";
  const params = [site(req), status];
  const [all, [count]] = await Promise.all([
    select(
      "SELECT " +
        ticketFields +
        ticketFrom +
        where +
        " ORDER BY t.changed_at DESC,t.id DESC LIMIT 30 OFFSET $3",
      [...params, (page - 1) * 30],
    ),
    select("SELECT count(*)::integer AS total" + ticketFrom + where, params),
  ]);
  res.json({ rows: all, total: count.total, page });
});
fieldRouter.get("/tickets/:ticket", async (req, res) => {
  const ticket = await getTicket(req);
  const [events, photos] = await Promise.all([
    select(
      "SELECT e.status,e.details,e.recorded_at,u.full_name AS actor FROM ticket_events e LEFT JOIN users u ON u.id=e.actor_id WHERE ticket_id=$1 ORDER BY e.id",
      [ticket.id],
    ),
    select(
      "SELECT id,phase,created_at FROM ticket_photos WHERE ticket_id=$1 ORDER BY id",
      [ticket.id],
    ),
  ]);
  res.json({ ticket, events, photos });
});
fieldRouter.post(
  "/tickets/:ticket/action",
  permit("maintenance"),
  async (req, res) => {
    const a = ticketAction.parse(req.body);
    await sequelize.transaction(async (tx) => {
      const ticket = await getTicket(req, tx, true);
      if (
        ticket.revision !== a.revision ||
        !permittedTransitions[a.action].includes(ticket.status)
      )
        throw new ApiError(
          409,
          "The ticket changed. Refresh it and check the current step.",
        );
      if (a.action === "assign" && !a.technician)
        throw new ApiError(400, "Enter the technician’s name.");
      if (a.action === "verify" && !a.verification)
        throw new ApiError(400, "Record how the repair was verified.");
      const status =
        a.action === "assign" && ticket.status === "repairing"
          ? "repairing"
          : actionStatus[a.action];
      await select(
        `UPDATE service_tickets SET status=$2,technician=coalesce($3,technician),notes=coalesce($4,notes),
      components=coalesce($5,components),cost=coalesce($6,cost),verification=coalesce($7,verification),
      revision=revision+1,changed_at=now() WHERE id=$1 RETURNING id`,
        [
          ticket.id,
          status,
          a.technician ?? null,
          a.notes ?? null,
          a.components ?? null,
          a.cost ?? null,
          a.verification ?? null,
        ],
        tx,
      );
      await select(
        "INSERT INTO ticket_events(ticket_id,status,actor_id,details) VALUES($1,$2,$3,$4) RETURNING id",
        [ticket.id, status, req.user.id, JSON.stringify(a)],
        tx,
      );
    });
    res.sendStatus(204);
  },
);
fieldRouter.post(
  "/tickets/:ticket/photos",
  permit("maintenance"),
  async (req, res) => {
    const value = z
      .object({
        phase: z.enum(["before", "after"]),
        image: z.string().min(24).max(2800000),
      })
      .strict()
      .parse(req.body);
    const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+=*)$/.exec(
      value.image,
    );
    if (!match) throw new ApiError(400, "Choose a JPEG or PNG photo.");
    const bytes = Buffer.from(match[2], "base64"),
      png = match[1] === "png";
    if (
      bytes.length > 2 * 1024 * 1024 ||
      !(png
        ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    )
      throw new ApiError(400, "Choose a JPEG or PNG photo up to 2 MB.");
    await sequelize.transaction(async (tx) => {
      const ticket = await getTicket(req, tx, true);
      if (ticket.status === "closed")
        throw new ApiError(409, "This ticket is closed.");
      await select(
        "INSERT INTO ticket_photos(ticket_id,phase,mime,data,actor_id) VALUES($1,$2,$3,$4,$5) RETURNING id",
        [ticket.id, value.phase, "image/" + match[1], bytes, req.user.id],
        tx,
      );
    });
    res.sendStatus(201);
  },
);
fieldRouter.get("/tickets/:ticket/photos/:photo", async (req, res) => {
  const ticket = await getTicket(req);
  const [photo] = await select(
    "SELECT mime,data FROM ticket_photos WHERE ticket_id=$1 AND id=$2",
    [ticket.id, id.parse(req.params.photo)],
  );
  if (!photo) throw new ApiError(404, "Photo not found.");
  res
    .set("Cache-Control", "private, no-store")
    .type(photo.mime)
    .send(photo.data);
});
fieldRouter.get("/overview", async (req, res) => {
  const params = [site(req)];
  const [groups, controllers, orphans, incidents, daily, pending] =
    await Promise.all([
      select(
        `SELECT r.id,r.relay_key,r.ct_key,r.name,c.device_id,c.disabled_at,l.location_name,d.location_id,d.division_name,del.program,del.receipt,
      EXISTS(SELECT 1 FROM equipment_relays s WHERE s.controller_id=r.controller_id AND s.ct_key=r.ct_key AND s.id<>r.id) AS shared,
      coalesce(b.n,0)::integer AS lights FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id
      JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id
      LEFT JOIN (SELECT group_id,count(*) AS n FROM bulbs WHERE is_active GROUP BY group_id)b ON b.group_id=r.id
      LEFT JOIN automation_delivery del ON del.group_id=r.id WHERE c.archived_at IS NULL AND ($1::integer IS NULL OR d.location_id=$1)
      ORDER BY c.device_id,r.id`,
        params,
      ),
      select(
        `SELECT c.id,c.device_id,c.name FROM equipment_controllers c WHERE c.archived_at IS NULL AND
      ($1::integer IS NULL OR EXISTS(SELECT 1 FROM divisions d WHERE d.id=c.division_id AND d.location_id=$1) OR
       EXISTS(SELECT 1 FROM equipment_relays r JOIN divisions d ON d.id=r.division_id WHERE r.controller_id=c.id AND d.location_id=$1))
      ORDER BY c.device_id`,
        params,
      ),
      select(
        `SELECT d.location_id,l.location_name,d.division_name,count(*)::integer AS lights FROM bulbs b JOIN divisions d ON b.division_id=d.id JOIN locations l ON l.id=d.location_id
      WHERE b.is_active AND b.group_id IS NULL AND ($1::integer IS NULL OR d.location_id=$1) GROUP BY d.location_id,l.location_name,d.division_name`,
        params,
      ),
      select(
        "SELECT i.group_id,i.code,i.details->'load' AS load FROM equipment_incidents i" +
          address +
          " WHERE i.recovered_at IS NULL AND ($1::int IS NULL OR d.location_id=$1)",
        params,
      ),
      select(
        "SELECT (i.opened_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day,count(*)::integer AS n FROM equipment_incidents i" +
          address +
          " WHERE i.opened_at>=now()-interval '30 days' AND ($1::int IS NULL OR d.location_id=$1) GROUP BY 1 ORDER BY 1",
        params,
      ),
      select(
        "SELECT count(*)::integer AS n" +
          ticketFrom +
          " WHERE t.status<>'closed' AND ($1::int IS NULL OR t.opened_location_id=$1)",
        params,
      ),
    ]);
  const byGroup = new Map();
  for (const incident of incidents) {
    const list = byGroup.get(incident.group_id) || [];
    list.push(incident);
    byGroup.set(incident.group_id, list);
  }
  const now = Date.now() / 1000;
  const circuits = groups.map(({ program, receipt, ...g }) => {
    const feedback =
      g.ct_key && !g.shared && !g.disabled_at ? circuitReading(g) : null;
    const faults = byGroup.get(g.id) || [];
    const validEstimate = faults
      .filter((f) => f.code === "low" || f.code === "no_current")
      .map((f) => Number(f.load?.estimatedFailed))
      .filter((n) => Number.isInteger(n) && n > 0 && n <= g.lights);
    const intentional =
      feedback?.requested === "OFF" ||
      feedback?.reported === "OFF" ||
      program?.locked === true;
    const invalid = faults.some((f) =>
      [
        "missing",
        "noise",
        "saturation",
        "flat_signal",
        "configuration",
        "offline",
      ].includes(f.code),
    );
    const failed =
      feedback && !invalid && !intentional && validEstimate.length
        ? Math.max(...validEstimate)
        : 0;
    const on =
      !invalid && feedback?.phase === "confirmed" && feedback.observed === "ON"
        ? g.lights - failed
        : 0;
    const off =
      !invalid &&
      intentional &&
      feedback?.phase === "confirmed" &&
      feedback.observed === "OFF"
        ? g.lights
        : 0;
    const stored =
      program &&
      receipt?.result === "STORED" &&
      receipt.deviceId === g.device_id &&
      receipt.relayId === g.relay_key &&
      receipt.mode === program.mode &&
      receipt.generation === program.generation;
    const events =
      stored && !program.locked && program.end > now
        ? [...new Set((program.spans || []).flat())]
            .filter((v) => v > now && v <= now + 86400 && v <= program.end)
            .sort((a, b) => a - b)
        : [];
    return {
      ...g,
      on,
      off,
      possible: failed,
      unknown: g.lights - on - off - failed,
      events,
      monitored: !!g.ct_key && !g.shared,
    };
  });
  const unsorted = orphans.map((o) => ({
    ...o,
    unknown: o.lights,
    possible: 0,
    on: 0,
    off: 0,
    name: null,
    events: [],
  }));
  const totals = {
    lights: 0,
    on: 0,
    off: 0,
    possible: 0,
    unknown: 0,
    monitored: circuits.filter((g) => g.monitored).length,
    events: 0,
    alerts: incidents.length,
    maintenance: pending[0].n,
  };
  const bySite = {};
  for (const c of [...circuits, ...unsorted]) {
    const site = (bySite[c.location_id] ??= { lights: 0, on: 0 });
    site.lights += c.lights;
    site.on += c.on;
    for (const k of ["lights", "on", "off", "possible", "unknown"])
      totals[k] += c[k];
    totals.events += c.events.length;
  }
  const devices = controllers.map((c) => ({
    ...c,
    ...devicePresence(c.device_id),
  }));
  totals.controllers = devices.length;
  totals.online = devices.filter((c) => c.online === true).length;
  totals.offline = devices.filter((c) => c.online === false).length;
  totals.unconfirmed = devices.length - totals.online - totals.offline;
  const filter = z
    .enum([
      "lights",
      "on",
      "off",
      "possible",
      "unknown",
      "monitored",
      "controllers",
      "online",
      "offline",
      "events",
    ])
    .optional()
    .parse(req.query.filter);
  const page = id.parse(req.query.page || 1);
  let list = [];
  if (["controllers", "online", "offline"].includes(filter))
    list = devices.filter(
      (c) => filter === "controllers" || c.online === (filter === "online"),
    );
  else if (filter)
    list = [...circuits, ...unsorted].filter((c) =>
      filter === "events" ? c.events.length : c[filter] > 0,
    );
  res.json({
    totals,
    bySite,
    records: list.slice((page - 1) * 25, page * 25),
    recordCount: list.length,
    page,
    faultHistory: daily,
  });
});
const markerTables = {
  controller: {
    key: "controller_id",
    sql: "SELECT c.id,c.name,c.device_id,d.location_id FROM equipment_controllers c JOIN divisions d ON d.id=c.division_id WHERE c.archived_at IS NULL",
  },
  circuit: {
    key: "group_id",
    sql: "SELECT r.id,r.name,c.device_id,r.relay_key,r.ct_key,d.location_id,EXISTS(SELECT 1 FROM equipment_relays other WHERE other.controller_id=r.controller_id AND other.id<>r.id AND other.ct_key=r.ct_key) AS shared FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id JOIN divisions d ON d.id=r.division_id WHERE c.archived_at IS NULL",
  },
  pole: {
    key: "bulb_id",
    sql: "SELECT b.id,b.bulb_name AS name,d.location_id FROM bulbs b JOIN divisions d ON d.id=b.division_id WHERE b.is_active",
  },
};
fieldRouter.get("/pins", async (req, res) => {
  const rows = await Promise.all(
    Object.entries(markerTables).map(async ([kind, { key, sql }]) =>
      (
        await select(
          `SELECT f.latitude,f.longitude,a.* FROM field_markers f JOIN (${sql}) a ON a.id=f.${key} WHERE ($1::int IS NULL OR a.location_id=$1) ORDER BY f.id`,
          [site(req)],
        )
      ).map((a) => ({ ...a, kind })),
    ),
  );
  res.json({
    markers: rows.flat().map((p) => {
      if (p.kind === "controller") {
        const state = devicePresence(p.device_id).online;
        return {
          ...p,
          status:
            state === true ? "Online" : state === false ? "Offline" : "Unknown",
        };
      }
      const feedback =
        p.kind === "circuit" && p.ct_key && !p.shared
          ? circuitReading(p)
          : null;
      const status =
        feedback?.phase === "confirmed"
          ? "Load " + feedback.observed
          : "Unknown";
      return { ...p, status: p.kind === "pole" ? "Position only" : status };
    }),
  });
});
fieldRouter.put(
  "/pins/:kind/:id",
  permit("controllers.manage"),
  async (req, res) => {
    const kind = z
      .enum(["controller", "circuit", "pole"])
      .parse(req.params.kind);
    const { key, sql } = markerTables[kind],
      equipmentId = id.parse(req.params.id);
    const { latitude, longitude } = z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .strict()
      .parse(req.body);
    const found = await select(
      `INSERT INTO field_markers(kind,${key},latitude,longitude,actor_id)
    SELECT $1,a.id,$3,$4,$5 FROM (${sql}) a WHERE a.id=$2 AND ($6::int IS NULL OR a.location_id=$6)
    ON CONFLICT(${key}) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,actor_id=excluded.actor_id,changed_at=now() RETURNING id`,
      [kind, equipmentId, latitude, longitude, req.user.id, site(req)],
    );
    if (!found.length)
      throw new ApiError(404, "Equipment not found in this location.");
    res.sendStatus(204);
  },
);
