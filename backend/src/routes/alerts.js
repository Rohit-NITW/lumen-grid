import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { permit } from "../middleware/access.js";
import { ApiError } from "../middleware/errors.js";
import { rows, readMaintenance, setMaintenance } from "../services/faults.js";

export const alertsRouter = Router();
alertsRouter.use(authenticate);
const id = z.coerce.number().int().positive();
const equipment =
  " FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id ";
const fields =
  "r.id AS group_id,r.name AS group_name,r.relay_key,r.ct_key,c.device_id,d.id AS division_id,d.division_name,l.id AS location_id,l.location_name";
alertsRouter.get("/", async (req, res) => {
  const status = z
    .enum(["active", "acknowledged", "resolved", "all"])
    .parse(req.query.status || "active");
  const location = req.query.location_id
    ? id.parse(req.query.location_id)
    : null;
  const page = id.max(10000).parse(req.query.page || 1),
    limit = id.max(50).parse(req.query.limit || 50),
    group = req.query.group_id ? id.parse(req.query.group_id) : null;
  const condition = {
    active: "a.recovered_at IS NULL",
    acknowledged: "a.recovered_at IS NULL AND a.acknowledged_at IS NOT NULL",
    resolved: "a.recovered_at IS NOT NULL",
    all: "true",
  }[status];
  const day=req.query.day?z.iso.date().parse(req.query.day):null;
  const from =
    equipment +
    " JOIN equipment_incidents a ON a.group_id=r.id WHERE ($1::int IS NULL OR l.id=$1) AND ($2::int IS NULL OR r.id=$2) AND ($3::date IS NULL OR (a.opened_at AT TIME ZONE 'Asia/Kolkata')::date=$3)";
  const [totals] = await rows(
    "SELECT count(*) FILTER(WHERE a.recovered_at IS NULL AND a.acknowledged_at IS NULL)::int AS unread,count(*) FILTER(WHERE " +
      condition +
      ")::int AS total" +
      from,
    [location, group,day],
  );
  const data = await rows(
    "SELECT a.*," +
      fields +
      from +
      " AND (" +
      condition +
      ") ORDER BY coalesce(a.recovered_at,a.opened_at) DESC,a.id DESC LIMIT $4 OFFSET $5",
    [location, group, day,limit, (page - 1) * limit],
  );
  res.json({ ...totals, data, page, limit });
});
alertsRouter.post("/:id/acknowledge", permit("alerts"), async (req, res) => {
  const found = await rows(
    `UPDATE equipment_incidents SET acknowledged_by=coalesce(acknowledged_by,$2),acknowledged_at=coalesce(acknowledged_at,now()) WHERE id=$1 AND recovered_at IS NULL RETURNING id`,
    [id.parse(req.params.id), req.user.id],
  );
  if (!found.length)
    throw new ApiError(
      409,
      "This alert has already recovered or no longer exists.",
    );
  res.sendStatus(204);
});
alertsRouter.get("/maintenance", async (req, res) => {
  const location = req.query.location_id
    ? id.parse(req.query.location_id)
    : null;
  const data = await rows(
    "SELECT " +
      fields +
      ",m.reason,m.technician,m.changed_at,m.generation,coalesce(m.locked,false) AS locked, delivery.last_try, delivery.program AS sent, delivery.receipt " +
      equipment +
      " LEFT JOIN equipment_maintenance m ON m.group_id=r.id LEFT JOIN automation_delivery delivery ON delivery.group_id=r.id WHERE ($1::int IS NULL OR l.id=$1) ORDER BY c.device_id,r.relay_key",
    [location],
  );
  for (const m of data) {
    m.confirmation = !m.changed_at
      ? null
      : m.sent?.locked === m.locked &&
          m.receipt?.generation === m.sent.generation &&
          m.receipt?.result === "STORED" &&
          m.receipt.deviceId === m.device_id &&
          m.receipt.relayId === m.relay_key &&
          m.receipt.mode === m.sent.mode &&
          m.receipt.receivedAt >= Date.parse(m.changed_at)
        ? m.receipt.mode === "TEST"
          ? "Confirmed in TEST"
          : "Confirmed by controller"
        : "Waiting for controller confirmation";
    m.lastReceipt = m.receipt?.receivedAt ?? null;
    delete m.sent;
    delete m.receipt;
  }
  const history = await rows(
    "SELECT " +
      fields +
      ",m.recorded_at,m.reason,m.technician,m.locked" +
      equipment +
      " JOIN equipment_service_history m ON m.group_id=r.id WHERE ($1::int IS NULL OR l.id=$1) ORDER BY m.id DESC LIMIT 80",
    [location],
  );
  res.json({ data, history });
});
alertsRouter.put(
  "/maintenance/:device/:relay",
  permit("maintenance"),
  async (req, res) => {
    const body = z
      .object({
        locked: z.boolean(),
        reason: z.string().trim().min(2).max(500),
        technician: z.string().trim().max(100).optional(),
      })
      .strict()
      .parse(req.body);
    const [group] = await rows(
      "SELECT r.id" + equipment + " WHERE c.device_id=$1 AND r.relay_key=$2",
      [req.params.device, req.params.relay],
    );
    if (!group) throw new ApiError(404, "Relay group not found.");
    await setMaintenance(group.id, body, req.user.id);
    res.json(await readMaintenance(req.params.device, req.params.relay));
  },
);
