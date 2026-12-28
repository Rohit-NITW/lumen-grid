import { z } from "zod";
import { ApiError } from "../middleware/errors.js";
import { getStage2Storage } from "./stage2-store.js";
import { audit, select, write, transaction } from "./equipment.js";
import { gatewayView } from "../../../stage2/Backend/coordinator.mjs";

const key = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const keys = z
  .array(key)
  .refine((items) => new Set(items).size === items.length);
const capabilities = z.object({
  hardwareModel: z.string().trim().min(1).max(120),
  relayKeys: keys,
  ctKeys: keys,
});
let transport = null;
const seen = new Map();
export function setDirectoryTransport(io) {
  transport = io;
  if (!io) seen.clear();
}
export const directoryTransport = () => transport;
export function channelHealth(group) {
  return seen.get([group.device_id,group.relay_key,group.ct_key].join("/"))?.health ?? null;
}
export function rememberChannel(channel, status, feedback) {
  if (!status) return;
  const at = status.health?.lastSeen;
  const key = [channel.device, channel.relay, channel.ct].join("/");
  const old = seen.get(key);
  if (!Number.isSafeInteger(at) && old) return;
  seen.set(key, { health: status.health ?? null, feedback });
}
export function devicePresence(device) {
  let at = 0,
    online = false,
    known = false;
  for (const [target, record] of seen) {
    if (target.split("/")[0] !== device) continue;
    known = true;
    at = Math.max(at, record.health?.lastSeen || 0);
    online ||= gatewayView(record.health, null, null, Date.now()).online;
  }
  return {
    online: known ? online : null,
    last_connected: at ? new Date(at).toISOString() : null,
  };
}
export function circuitReading(group) {
  const k = [group.device_id, group.relay_key, group.ct_key].join("/");
  const record = seen.get(k);
  if (
    !record?.health ||
    !gatewayView(record.health, null, null, Date.now()).online
  )
    return null;
  const feedback = record.feedback;
  if (!feedback || !feedback.sampleAt || Date.now() - feedback.sampleAt > 90000)
    return null;
  return feedback;
}
export function calibrationReminder(
  completedAt,
  now = Date.now(),
  days = Number(process.env.STAGE2_CALIBRATION_REVIEW_DAYS ?? 365),
) {
  const reviewDays = Number.isFinite(days) && days > 0 ? days : 365;
  const deadline = Number(completedAt) + reviewDays * 86400000;
  if (!completedAt || !Number.isFinite(deadline) || deadline > 8640000000000000)
    return { review_due: false, review_due_at: null };
  return {
    review_due: now >= deadline,
    review_due_at: new Date(deadline).toISOString(),
  };
}
export function circuitSummary(group) {
  const k = [group.device_id, group.relay_key, group.ct_key].join("/");
  const store = group.ct_key && getStage2Storage();
  const profile = store ? store.profile(k) : null;
  const latest = store ? store.session(k) : null;
  const reading = circuitReading(group);
  const reminder = calibrationReminder(profile?.completedAt);
  let state;
  if (!group.ct_key) state = "missing";
  else if (group.sensor_shared) state = "shared";
  else if (latest?.status === "running" || latest?.status === "review") state = latest.status;
  else if (["failed", "expired"].includes(latest?.status) && (!profile?.completedAt || latest.started >= profile.completedAt)) state = "failed";
  else if (!profile) state = "required";
  else if (group.review_required || reminder.review_due) state = "recommended";
  else state = "calibrated";
  return {
    ...group,
    ...reminder,
    calibration_state: state,
    has_calibration: Boolean(profile),
    latest_attempt_status: latest?.status ?? null,
    operating_state: reading?.phase === "confirmed" ? reading.observed : null,
    calibration_status: !group.ct_key
      ? "Missing current sensor"
      : group.sensor_shared
        ? "Shared current sensor"
        : !profile
          ? "Not calibrated"
          : group.review_required || reminder.review_due
            ? "Recalibration recommended"
            : "Calibrated",
    last_calibrated_at: profile?.completedAt
      ? new Date(profile.completedAt).toISOString()
      : null,
    previous_reference_amps: profile?.referenceAmps ?? null,
    latest_current_amps: reading?.amps ?? null,
  };
}
export async function probeController(device) {
  const result = transport ? await transport.describeDevice(device) : null;
  const evidence = capabilities.safeParse(result?.capabilities);
  if (
    result?.registered &&
    evidence.success &&
    !devicePresence(device).online
  ) {
    // Detect first contact even before an operator has assigned a division or current sensor.
    for (const relay of evidence.data.relayKeys) {
      const status = await transport
        .status({ device, relay })
        .catch(() => null);
      if (!status) break;
      if (status?.health)
        rememberChannel({ device, relay, ct: "" }, status, null);
      if (status?.gateway?.online) break;
    }
  }
  return {
    device_id: device,
    registered: result?.registered ?? null,
    ...devicePresence(device),
    capabilities: evidence.success ? evidence.data : null,
  };
}
export async function configureChannels(
  controller,
  { relays, sensors, relayKeys, ctKeys, source },
  t,
) {
  // Materializing verified hardware in SQL avoids allocating caller-sized arrays in the API process.
  await write("SET LOCAL statement_timeout='5s'", [], t);
  // A verified downgrade can never orphan or reinterpret an existing physical key.
  const [mismatch] = await select(
    `SELECT EXISTS(SELECT 1 FROM equipment_relays WHERE controller_id=$1
    AND NOT(CASE WHEN $2::text[] IS NOT NULL THEN relay_key=ANY($2::text[])
      ELSE CASE WHEN relay_key ~ '^RLY[1-9][0-9]*$' THEN substring(relay_key FROM 4)::numeric <= $3 ELSE false END END)) AS bad_relay,
    EXISTS(SELECT 1 FROM equipment_relays WHERE controller_id=$1 AND ct_key IS NOT NULL
    AND NOT(CASE WHEN $4::text[] IS NOT NULL THEN ct_key=ANY($4::text[])
      ELSE CASE WHEN ct_key ~ '^CT[1-9][0-9]*$' THEN substring(ct_key FROM 3)::numeric <= $5 ELSE false END END)) AS bad_ct`,
    [controller.id, relayKeys ?? null, relays, ctKeys ?? null, sensors],
    t,
  );
  if (mismatch.bad_relay || mismatch.bad_ct)
    throw new ApiError(
      409,
      "The reported hardware differs from saved mappings. Review those mappings before changing capabilities.",
    );
  await write(
    `UPDATE equipment_controllers SET supported_relay_count=$2,supported_ct_count=$3,ct_count=$3,
    verified_relay_keys=$4,verified_ct_keys=$5,capability_source=$6,configuration_version=configuration_version+1 WHERE id=$1`,
    [controller.id, relays, sensors, relayKeys ?? null, ctKeys ?? null, source],
    t,
  );
  await write(
    "UPDATE equipment_relays SET version=version+1,review_required=true WHERE controller_id=$1",
    [controller.id],
    t,
  );
  if (controller.division_id)
    await write(
      `INSERT INTO equipment_relays(controller_id,division_id,relay_key,name)
      SELECT $1,$2,k,k FROM (SELECT unnest($3::text[]) AS k UNION ALL
        SELECT 'RLY'||n FROM generate_series(1,CASE WHEN $3::text[] IS NULL THEN $4 ELSE 0 END) n) channels
      ON CONFLICT(controller_id,relay_key) DO NOTHING`,
      [controller.id, controller.division_id, relayKeys ?? null, relays],
      t,
    );
}
export async function discoverController(device) {
  const result = await probeController(device);
  if (!result.registered) return;
  const evidence = result.capabilities;
  await transaction(async (t) => {
    await write(
      `INSERT INTO equipment_controllers(device_id,name,kind,communication,ct_count)
      VALUES($1,$1,'Other','Unreported',0) ON CONFLICT(device_id) DO NOTHING`,
      [device],
      t,
    );
    if (!evidence) return;
    const [c] = await select(
      "SELECT * FROM equipment_controllers WHERE device_id=$1 AND archived_at IS NULL FOR UPDATE",
      [device],
      t,
    );
    if (
      !c ||
      (c.capability_source === "simulation" &&
        process.env.STAGE2_LOCAL_REVIEW === "true")
    )
      return;
    if (
      c.capability_source === "firmware" &&
      c.hardware_model === evidence.hardwareModel &&
      JSON.stringify(c.verified_relay_keys) ===
        JSON.stringify(evidence.relayKeys) &&
      JSON.stringify(c.verified_ct_keys) === JSON.stringify(evidence.ctKeys)
    )
      return;
    await configureChannels(
      c,
      {
        relays: evidence.relayKeys.length,
        sensors: evidence.ctKeys.length,
        relayKeys: evidence.relayKeys,
        ctKeys: evidence.ctKeys,
        source: "firmware",
      },
      t,
    );
    await write(
      "UPDATE equipment_controllers SET hardware_model=$2 WHERE id=$1",
      [c.id, evidence.hardwareModel],
      t,
    );
    await audit(
      null,
      "firmware-capabilities",
      null,
      null,
      { device_id: device, ...evidence },
      t,
    );
  });
}
