// A durable receipt confirms the controller's stored plan. It is independent of sensed load.
export function mapControl(row, now) {
  const p = row.program,
    ack = row.receipt,
    override = row.override;
  const nowSec = Math.floor(now / 1000);
  const valid =
    !!p &&
    !!ack &&
    !!row.fingerprint &&
    p.deviceId === row.device &&
    p.relayId === row.relay &&
    Number(row.generation) === p.generation &&
    ack.generation === p.generation &&
    ack.result === "STORED" &&
    ack.deviceId === p.deviceId &&
    ack.relayId === p.relayId &&
    ["LIVE", "TEST"].includes(p.mode) &&
    ack.mode === p.mode &&
    Number.isSafeInteger(ack.receivedAt) &&
    ack.receivedAt > 0 &&
    ack.receivedAt <= now + 5000 &&
    p.start <= nowSec &&
    nowSec < p.end &&
    p.locked === false;
  const state = valid
    ? (p.spans || []).some(([a, b]) => a <= nowSec && nowSec < b)
      ? "ON"
      : "OFF"
    : null;
  const delivered = Date.parse(row.last_try);
  const changesAfter = (at) =>
    !!at &&
    !(
      Number.isFinite(delivered) &&
      delivered >= Date.parse(at) &&
      ack?.receivedAt >= Date.parse(at)
    );
  let status = null;
  if (row.locked) status = "Maintenance";
  else if (override) {
    status =
      state === override.state &&
      !changesAfter(override.active_from) &&
      !changesAfter(row.last_cancel)
        ? "Active override " + state
        : "Override pending";
  } else if (row.version_id) {
    status =
      state && !changesAfter(row.last_cancel)
        ? "Scheduled " + state
        : "Schedule pending";
  } else if (row.saved) status = "Schedule saved";
  return {
    relay: row.relay,
    status,
    mode: valid ? p.mode : null,
    programState: state,
    overrideKind: override?.kind ?? null,
    requestedState: override?.state ?? null,
    receivedAt: valid ? ack.receivedAt : null,
  };
}

// The map has one pin per controller/site (several relay groups can share that pin).
export function mapStatus(marker) {
  if (marker.maintenance) return "Maintenance";
  if (marker.fault) return "Fault";
  if (marker.offline) return "Offline";
  const labels = marker.controls.map((r) => r.status);
  if (labels.includes("Override pending")) return "Override pending";
  const active = labels.filter((s) => s?.startsWith("Active override"));
  if (active.length)
    return active.every((s) => s === active[0])
      ? active[0]
      : "Mixed automation";
  const schedules = labels.filter((s) => s?.startsWith("Scheduled "));
  if (schedules.length)
    return schedules.every((s) => s === schedules[0])
      ? schedules[0]
      : "Mixed automation";
  if (labels.includes("Schedule pending")) return "Schedule pending";
  return marker.load === "MIXED"
    ? "Mixed load"
    : marker.load
      ? "Load " + marker.load
      : "Unknown";
}
