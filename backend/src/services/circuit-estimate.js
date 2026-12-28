import { circuitPower } from "../../../stage2/Backend/circuit-meter.mjs";

const number = (x) =>
  x != null && x !== "" && Number.isFinite(Number(x)) ? Number(x) : null;
const positive = (x) => (number(x) > 0 ? Number(x) : null);
const inspection = "Abnormal current detected – inspection required.";

export function groupLoad(group, bulbs, measured, profile, evidence = {}) {
  const count = bulbs.length;
  const amps = group.sensor_shared ? null : number(measured);
  const calibrationValid =
    !group.review_required &&
    !group.sensor_shared &&
    positive(profile?.referenceAmps) &&
    (profile.groupVersion == null ||
      group.version == null ||
      profile.groupVersion === group.version);
  const healthy = calibrationValid ? Number(profile.referenceAmps) : null;
  const expected = healthy || positive(group.expected_current);
  const types = new Set(
    bulbs.map((b) =>
      String(b.bulb_type || "")
        .trim()
        .toLowerCase(),
    ),
  );
  const watts = new Set(bulbs.map((b) => positive(b.wattage)));
  const mixed = types.size > 1 || watts.size > 1;
  const identical =
    count > 0 && !mixed && !watts.has(null) && (count === 1 || !types.has(""));
  const baselineCount = profile?.context?.bulbs?.length;
  const comparable = identical && baselineCount === count;
  const perBulb = healthy && comparable ? healthy / count : null;
  const tolerance = Math.max(
    0.01,
    Math.min(0.99, Number(group.tolerance_pct ?? 15) / 100),
  );
  const reduction =
    healthy && amps != null
      ? Math.max(0, ((healthy - amps) * 100) / healthy)
      : null;
  const result = {
    count,
    actualAmps: amps,
    expectedAmps: expected,
    healthyAmps: healthy,
    tolerance,
    calibratedAverage: perBulb,
    presentAverage: null,
    estimatedOperating: null,
    estimatedFailed: null,
    reductionPercent: null,
    confidence: mixed
      ? "Different lights share this circuit."
      : "Aggregate current only",
    deviation: expected && amps !== null ? amps - expected : null,
    power: circuitPower(
      amps,
      group.sensor_shared ? null : evidence.meter,
      group,
      profile,
    ),
  };
  if (
    !evidence.online ||
    !evidence.expectOn ||
    evidence.suspended ||
    !healthy ||
    amps == null
  )
    return result;
  result.reductionPercent = reduction;
  if (
    !perBulb ||
    !positive(profile.amperesPerCount) ||
    profile.statistics?.quality !== "High separation"
  ) {
    if (!mixed && reduction > tolerance * 100) result.confidence = inspection;
    return result;
  }
  const samples = evidence.samples || [];
  if (samples.length < 3) return result;
  const times = samples.map((s) => s.time),
    oldest = Math.min(...times),
    newest = Math.max(...times);
  const gap = evidence.now - newest;
  const simulated =
    samples.every((s) => s.source === "simulated-meter") &&
    profile.source === "simulated";
  const referenceVoltage =
    positive(profile.context?.referenceVoltage) || (simulated ? 230 : null);
  const eligible =
    gap >= 0 &&
    gap <= 90000 &&
    newest - oldest >= 20000 &&
    newest - oldest <= 180000 &&
    oldest >= (profile.completedAt || 0) &&
    oldest >= (evidence.lastChange || 0) + 10000 &&
    new Set(times).size === samples.length &&
    !!samples[0].boot &&
    samples.every(
      (s) =>
        s.boot === samples[0].boot &&
        s.profile === profile.profileVersion &&
        s.known === 1 &&
        s.intended === "ON" &&
        Number(s.stable) === 1 &&
        number(s.amps) != null &&
        s.amps >= 0 &&
        !s.clipped &&
        !s.unstable &&
        (simulated || s.source === "verified-meter") &&
        referenceVoltage &&
        positive(s.volts) &&
        Math.abs(s.volts / referenceVoltage - 1) <= 0.02,
    );
  const accuracy = number(profile.sensorCalibration?.absoluteAccuracyAmps);
  if (!eligible || (!simulated && !(accuracy != null && accuracy >= 0))) {
    if (reduction > tolerance * 100) result.confidence = inspection;
    return result;
  }
  const values = samples.map((s) => s.amps).sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)];
  // Conservative uncertainty around a count boundary: sampling, repeatability and model drift.
  const intrinsic =
    positive(profile.sensorCalibration?.minimumResolvableChangeAmps) ??
    profile.amperesPerCount *
      Math.max(
        0.5,
        (profile.statistics.onRange || 0) / 2,
        (profile.statistics.offRange || 0) / 2,
      );
  const uncertainty =
    intrinsic +
    (simulated ? 0 : accuracy) +
    (values.at(-1) - values[0]) / 2 +
    healthy * 0.015;
  const operating = Math.round(median / perBulb);
  const residual = Math.abs(median - operating * perBulb);
  if (
    operating < 0 ||
    operating > count ||
    residual + uncertainty >= perBulb / 2
  ) {
    if (reduction > tolerance * 100) result.confidence = inspection;
    return result;
  }
  result.estimatedOperating = operating;
  result.estimatedFailed = count - operating;
  result.confidence = "Estimate from stable circuit readings";
  return result;
}

export function measuredLoad(
  store,
  key,
  group,
  bulbs,
  status,
  profile,
  maintenance = false,
) {
  const samples = store.all(
    `SELECT t.time,t.amps,c.profile,c.boot,c.known,json_extract(c.signal,'$.clipped') clipped,
    json_extract(c.signal,'$.unstable') unstable,m.intended,m.stable,m.source,m.volts,m.factor,m.watts,m.voltage_at
    FROM telemetry t JOIN captures c USING(channel,id) LEFT JOIN circuit_meter_samples m USING(channel,id)
    WHERE t.channel=? ORDER BY t.time DESC,t.id DESC LIMIT 3`,
    key,
  );
  const latest = samples[0],
    now = store.now(),
    gw = status?.gateway;
  const fresh = !!(
    gw?.online &&
    latest?.known &&
    latest.boot &&
    gw.session?.startsWith(latest.boot + "-") &&
    now >= latest.time &&
    now - latest.time <= 90000 &&
    !latest.clipped &&
    !latest.unstable
  );
  const expectOn = !!(
    fresh &&
    !gw.pending &&
    (latest.intended ? latest.intended === "ON" : gw.output === "ON")
  );
  return groupLoad(group, bulbs, fresh ? latest.amps : null, profile, {
    samples,
    now,
    online: fresh,
    expectOn,
    suspended: maintenance || store.session(key)?.status === "running",
    lastChange: gw.matched ? status.ack?.acknowledgedAt : 0,
    meter: fresh ? latest : null,
  });
}
