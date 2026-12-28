import { physicalPermission } from "../../../stage2/Backend/commissioning.mjs";
import { QueryTypes } from "sequelize";
import { sequelize } from "../config/database.js";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { dayAt, shift, instant, windows, layer } from "./automation-time.js";
const requireStage2 = createRequire(
  new URL("../../../stage2/Backend/package.json", import.meta.url),
);
export const query = (sql, bind = [], transaction) =>
  sequelize.query(sql, { type: QueryTypes.SELECT, bind, transaction });
export const exec = (sql, bind = [], transaction) =>
  sequelize.query(sql, { bind, transaction });
export const groupList = () =>
  query(`SELECT r.id,r.name,r.relay_key,r.ct_key,r.review_required,c.device_id,c.name AS controller_name,c.kind AS controller_kind,d.id AS division_id,d.division_name,d.location_id,
 coalesce(t.bulb_count,0)::int AS bulb_count,coalesce(t.installed_watts,0)::float8 AS watts
 FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id JOIN divisions d ON d.id=r.division_id
 LEFT JOIN equipment_group_totals t ON t.group_id=r.id ORDER BY d.location_id,c.id,r.id`);
export async function siteFor(id) {
  return (
    (
      await query(
        "SELECT latitude,longitude,timezone FROM automation_sites WHERE location_id=$1",
        [id],
      )
    )[0] ?? { latitude: null, longitude: null, timezone: "Asia/Kolkata" }
  );
}
export async function correctionsFor(id) {
  return Object.fromEntries(
    (
      await query(
        "SELECT day::text,sunrise,sunset,source FROM solar_corrections WHERE location_id=$1",
        [id],
      )
    ).map((r) => [r.day, r]),
  );
}
export async function recordManualOverride(
  groupId,
  state,
  expiresAt,
  actor,
  transaction,
) {
  const work = async (tx) => {
    await query(
      "SELECT id FROM equipment_relays WHERE id=$1 FOR UPDATE",
      [groupId],
      tx,
    );
    await exec(
      "UPDATE automation_overrides SET cancelled_at=now() WHERE group_id=$1 AND kind='manual' AND cancelled_at IS NULL",
      [groupId],
      tx,
    );
    return (
      await query(
        "INSERT INTO automation_overrides(group_id,kind,state,expires_at,actor) VALUES($1,'manual',$2,$3,$4) RETURNING id",
        [
          groupId,
          state,
          expiresAt == null ? null : new Date(expiresAt),
          String(actor?.email ?? actor),
        ],
        tx,
      )
    )[0].id;
  };
  return transaction ? work(transaction) : sequelize.transaction(work);
}
export async function currentOverrides(id, from, to) {
  const rows = await query(
    `SELECT * FROM automation_overrides WHERE group_id=$1 AND cancelled_at IS NULL AND active_from < $3 AND (expires_at IS NULL OR expires_at > $2)
    ORDER BY CASE WHEN kind='manual' THEN 0 ELSE 1 END,id DESC`,
    [id, new Date(from), new Date(to)],
  );
  return rows.map((o) => ({
    ...o,
    start: +new Date(o.active_from),
    end: o.expires_at ? +new Date(o.expires_at) : to,
  }));
}
let io, appInstance;
function database() {
  if (io) return io;
  const { initializeApp, cert, applicationDefault } =
    requireStage2("firebase-admin/app");
  const projectId =
    process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
  const key =
    process.env.STAGE2_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const app = (appInstance = initializeApp(
    {
      projectId,
      databaseURL: process.env.FIREBASE_DATABASE_URL,
      credential: key ? cert(JSON.parse(key)) : applicationDefault(),
    },
    "automation-programs",
  ));
  return (io = requireStage2("firebase-admin/database").getDatabase(app));
}
export async function closeAutomationTransport() {
  const target = appInstance;
  io = null;
  appInstance = null;
  if (target) await requireStage2("firebase-admin/app").deleteApp(target);
}
export async function savedGroups() {
  return query(`WITH candidates(group_id) AS (
    SELECT group_id FROM automation_delivery UNION SELECT group_id FROM equipment_maintenance
    UNION SELECT group_id FROM automation_overrides WHERE cancelled_at IS NULL AND (expires_at IS NULL OR expires_at>now()))
    SELECT c.group_id,d.version_id,d.generation,d.fingerprint,d.receipt,d.last_try,d.last_error,d.attempts,v.payload
    FROM candidates c LEFT JOIN automation_delivery d USING(group_id) LEFT JOIN automation_versions v ON v.id=d.version_id`);
}
async function selection(group, day, groups) {
  const rules = await query(
    "SELECT * FROM automation_rotations WHERE $1=ANY(group_ids)",
    [group.id],
  );
  if (!rules.length) return { ok: true };
  const rule = rules[0],
    { readMaintenance, activeFaultsForGroup } = await import("./faults.js");
  const eligible = [];
  for (const id of rule.group_ids) {
    const g = groups.find((r) => r.id === id);
    if (
      !g ||
      g.bulb_count < 1 ||
      g.review_required ||
      (await readMaintenance(g.device_id, g.relay_key))?.locked ||
      (await activeFaultsForGroup(id)).length
    )
      continue;
    eligible.push(g.id);
  }
  if (rule.strategy === "daily" && eligible.length) {
    const n = Math.floor(Date.parse(day) / 86400000) % eligible.length;
    eligible.push(...eligible.splice(0, n));
  }
  if (rule.strategy === "hours") {
    const hrs = await query(
      `SELECT b.group_id, max(s.seconds) AS seconds FROM bulbs b JOIN
      (SELECT bulb_id,SUM(EXTRACT(epoch FROM ended-started)) AS seconds FROM firebase_status_intervals WHERE watts>0 AND reading_type='ESTIMATED' GROUP BY bulb_id) s ON s.bulb_id=b.id
      WHERE b.group_id=ANY($1::int[]) GROUP BY b.group_id`,
      [eligible],
    );
    const h = new Map(hrs.map((r) => [r.group_id, +r.seconds]));
    eligible.splice(
      0,
      eligible.length,
      ...eligible
        .filter((id) => h.has(id))
        .sort((a, b) => h.get(a) - h.get(b) || a - b),
    );
  }
  if (eligible.length < rule.target)
    return {
      ok: eligible.includes(group.id),
      warning: "Available eligible relays are below minimum coverage.",
    };
  return { ok: eligible.slice(0, rule.target).includes(group.id) };
}
export async function buildPlan(
  group,
  policy,
  from,
  to,
  { rotation = true, groups } = {},
) {
  const { readMaintenance } = await import("./faults.js");
  const maintenance = await readMaintenance(group.device_id, group.relay_key);
  const locked = !!maintenance?.locked;
  if (locked)
    return {
      spans: [],
      skipped: [],
      locked: true,
      lockGeneration: Number(maintenance.generation),
      overrides: [],
      warnings: [],
    };
  const site = await siteFor(group.location_id),
    corrections = await correctionsFor(group.location_id);
  const base = windows(policy, site, corrections, from, to);
  let spans = base.spans;
  const warnings = [];
  if (
    rotation &&
    (
      await query(
        "SELECT id FROM automation_rotations WHERE $1=ANY(group_ids)",
        [group.id],
      )
    ).length
  ) {
    const allowed = [];
    for (
      let day = dayAt(from, site.timezone), end = dayAt(to, site.timezone);
      day <= end;
      day = shift(day, 1)
    ) {
      const s = await selection(group, day, groups || (await groupList()));
      if (s.warning) warnings.push(s.warning);
      if (s.ok) {
        const a = instant(day, 0, site.timezone),
          b = instant(shift(day, 1), 0, site.timezone);
        if (a != null && b != null)
          allowed.push(
            ...spans
              .map(([x, y]) => [Math.max(a, x), Math.min(b, y)])
              .filter(([x, y]) => x < y),
          );
      }
    }
    spans = allowed;
  }
  const overrides = await currentOverrides(group.id, from, to);
  const effective = layer(spans, from, to, overrides, locked);
  return {
    spans: effective,
    skipped: base.skipped,
    locked,
    lockGeneration: Number(maintenance?.generation || 0),
    overrides,
    warnings: [...new Set(warnings)],
  };
}
export async function effectiveAutomation(groupId, now = Date.now()) {
  const g = (await groupList()).find((g) => g.id === groupId);
  const saved = (await savedGroups()).find((s) => s.group_id === groupId);
  if (!g || !saved) return null;
  const plan = await buildPlan(
    g,
    saved.payload ?? { intervals: [] },
    now,
    now + 1000,
  );
  return plan.spans.some(([from, to]) => from <= now && now < to)
    ? "ON"
    : "OFF";
}
function liveAllowed(group) {
  return physicalPermission(process.env, {
    device: group.device_id, relay: group.relay_key, ct: group.ct_key
  }, "schedule");
}
async function deliver(group, saved, groups) {
  const now = Date.now(),
    site = await siteFor(group.location_id),
    day = dayAt(now, site.timezone);
  const begin =
      instant(day, 0, site.timezone) ?? Math.floor(now / 60000) * 60000,
    end = begin + 7 * 86400000;
  const plan = await buildPlan(
    group,
    saved.payload ?? { intervals: [] },
    begin,
    end,
    { groups },
  );
  if (plan.spans.length > 120)
    throw Error("Controller supports 120 intervals in a seven-day program.");
  const path = group.device_id + "/" + group.relay_key;
  const db = database();
  const programRef = db.ref("automationPrograms/" + path),
    receiptRef = db.ref("automationReceipts/" + path);
  // Only the trusted service can enroll a gateway. A fresh compatible heartbeat must precede LIVE publication.
  let mode="TEST";
  if(liveAllowed(group)){
    const enrollment=(await db.ref("relayCommissioning/"+path).get()).val();
    if(enrollment?.manual===true && enrollment?.schedule===true && enrollment.ctId===group.ct_key){
      const health=(await db.ref("relayStage1/"+path+"/health").get()).val();
      const age=now-Number(health?.lastSeen);
      if(health?.mode!=="LIVE" || !["ON","OFF"].includes(health.output) || !Number.isInteger(health.heartbeatMs) ||
         !Number.isSafeInteger(health.lastSeen) || health.heartbeatMs<5000 || health.heartbeatMs>60000 || age<0 || age>=3*health.heartbeatMs)return;
      mode="LIVE";
    }
  }
  // Fixed calendar boundary makes periodic retries idempotent. Empty Firebase arrays are absent.
  const content = {
    schema: 1,
    deviceId: group.device_id,
    relayId: group.relay_key,
    mode,
    start: Math.floor(begin / 1000),
    end: Math.floor(end / 1000),
    locked: plan.locked,
    count: plan.spans.length,
    ...(plan.spans.length
      ? {
          spans: plan.spans.map(([a, b]) => [
            Math.ceil(a / 1000),
            Math.ceil(b / 1000),
          ]),
        }
      : {}),
  };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([content, plan.lockGeneration]))
    .digest("hex");
  let pending;
  await sequelize.transaction(async (transaction) => {
    await exec(
      "INSERT INTO automation_delivery(group_id) VALUES($1) ON CONFLICT DO NOTHING",
      [group.id],
      transaction,
    );
    const [row] = await query(
      "SELECT * FROM automation_delivery WHERE group_id=$1 FOR UPDATE",
      [group.id],
      transaction,
    );
    if (String(row.generation) !== String(saved.generation)) return;
    if (
      row.version_id !== saved.version_id &&
      (row.version_id != null || saved.version_id != null)
    )
      return;
    if (row.fingerprint !== fingerprint) {
      const [{ n }] = await query(
        "SELECT nextval('automation_generations') AS n",
        [],
        transaction,
      );
      pending = { ...content, generation: Number(n) };
      await exec(
        "UPDATE automation_delivery SET generation=$2,fingerprint=$3,program=$4::jsonb,receipt=NULL,last_error=NULL,last_try=NULL,attempts=0 WHERE group_id=$1",
        [group.id, n, fingerprint, JSON.stringify(pending)],
        transaction,
      );
    } else pending = row.program;
  });
  if (!pending) return;
  const receipt = (await receiptRef.get()).val();
  if (
    receipt?.result === "STORED" &&
    receipt?.generation === pending.generation &&
    receipt.deviceId === group.device_id &&
    receipt.relayId === group.relay_key &&
    receipt.mode === pending.mode
  ) {
    await exec(
      "UPDATE automation_delivery SET receipt=$3::jsonb,last_error=NULL WHERE group_id=$1 AND generation=$2",
      [group.id, pending.generation, JSON.stringify(receipt)],
    );
    return;
  }
  // A successfully staged immutable program stays available for a disconnected gateway.
  const remote = (await programRef.child("generation").get()).val();
  if (remote === pending.generation) return;
  const reservation = await query(
    `UPDATE automation_delivery SET attempts=attempts+1,last_try=now()
    WHERE group_id=$1 AND generation=$2 AND attempts<6 AND
    (last_try IS NULL OR last_try < now()-interval '10 seconds'*power(2,attempts)) RETURNING group_id`,
    [group.id, pending.generation],
  );
  if (!reservation.length) {
    await exec(
      "UPDATE automation_delivery SET last_error='Delivery paused after six attempts. Save and sync to retry.' WHERE group_id=$1 AND generation=$2 AND attempts>=6",
      [group.id, pending.generation],
    );
    return;
  }
  await programRef.transaction((current) =>
    current && current.generation >= pending.generation ? undefined : pending,
  );
  await exec(
    "UPDATE automation_delivery SET last_try=now(),last_error=NULL WHERE group_id=$1 AND generation=$2",
    [group.id, pending.generation],
  );
}
export async function syncAutomationOnce() {
  const groups = await groupList();
  for (const row of await savedGroups()) {
    const group = groups.find((g) => g.id === row.group_id);
    if (!group) continue;
    try {
      await deliver(group, row, groups);
    } catch (e) {
      console.warn(
        "Automation delivery pending for",
        group.id,
        e.code || e.name,
      );
      await exec(
        "UPDATE automation_delivery SET last_error=$2 WHERE group_id=$1",
        [group.id, e.message.slice(0, 180)],
      );
    }
  }
}

export function startAutomationSync() {
  if (process.env.STAGE2_ENABLED !== "true") return async () => {};
  let timer,
    job,
    closed = false;
  function tick() {
    if (closed) return;
    job = syncAutomationOnce()
      .catch((e) => console.warn("Schedule sync unavailable", e.code || e.name))
      .finally(() => {
        job = null;
        if (!closed) timer = setTimeout(tick, 15000);
      });
  }
  tick();
  return async () => {
    closed = true;
    clearTimeout(timer);
    await job;
    await closeAutomationTransport();
  };
}
