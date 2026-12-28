const finite = (value) =>
  value !== "" && value != null && Number.isFinite(Number(value));
const positive = (value) => finite(value) && Number(value) > 0;
export function groupLoad(group, bulbs, measured, profile) {
  const count = bulbs.length,
    amps = finite(measured) ? Number(measured) : null;
  const watts = bulbs.map((b) => Number(b.wattage)),
    declared = bulbs.map((b) =>
      positive(b.expected_current) ? Number(b.expected_current) : null,
    );
  const homogeneous =
    count > 0 &&
    bulbs.every(
      (b) =>
        (b.bulb_type ?? null) === (bulbs[0].bulb_type ?? null) &&
        (b.manufacturer ?? null) === (bulbs[0].manufacturer ?? null),
    ) &&
    watts.every((w) => w === watts[0]) &&
    declared.every((a) => a === declared[0]);
  const calibrated =
    !group.review_required && positive(profile?.referenceAmps)
      ? Number(profile.referenceAmps)
      : null;
  const expected = positive(group.expected_current)
    ? Number(group.expected_current)
    : calibrated;
  const average = calibrated && count ? calibrated / count : null;
  const tolerance = Math.max(
    0.01,
    Math.min(0.99, Number(group.tolerance_pct ?? 15) / 100),
  );
  const units = average && amps !== null ? amps / average : null;
  const quantized = units !== null ? Math.round(units) : null;
  // Counts are ambiguous when the noise band spans half of a single bulb or bulbs differ.
  const estimated =
    homogeneous &&
    average &&
    units !== null &&
    quantized <= count &&
    quantized >= 0 &&
    Math.abs(units - quantized) <= Math.min(0.35, tolerance * count) &&
    tolerance * count < 1
      ? quantized
      : null;
  return {
    count,
    actualAmps: amps,
    expectedAmps: expected,
    healthyAmps: calibrated,
    tolerance,
    calibratedAverage: average,
    presentAverage: amps !== null && count ? amps / count : null,
    estimatedOperating: estimated,
    estimatedFailed: estimated === null ? null : count - estimated,
    confidence: estimated === null ? "Unavailable" : "Indicative",
    deviation: expected && amps !== null ? amps - expected : null,
  };
}

export function faultsFor({
  group,
  bulbs,
  profile,
  gateway = {},
  sample,
  signal = {},
  session,
  now,
  diagnostics = {},
  maintenance = false,
  expectedOperation,
}) {
  const load = groupLoad(group, bulbs, sample?.amps, profile);
  const result = [];
  function emit(
    code,
    bad,
    message,
    cause,
    action,
    priority = "warning",
    observation = sample?.id,
  ) {
    result.push({ code, bad, message, cause, action, priority, observation });
  }
  // Use health observations for transport issues and unique capture IDs for electrical issues.
  const tick = Math.floor(now / 5000);
  emit(
    "offline",
    gateway.online === false,
    "Controller is offline",
    "No recent heartbeat",
    "Check controller power and connectivity.",
    "high",
    tick,
  );
  emit(
    "missing",
    gateway.online &&
      (!sample || !sample.received || now - sample.received > 90000),
    "Sensor readings stopped",
    "No recent capture reached the server",
    "Check CT acquisition and the pending upload queue.",
    "warning",
    tick,
  );
  emit(
    "calibration",
    session?.status === "failed" || session?.status === "expired",
    "Calibration needs attention",
    session?.message || "Calibration did not complete",
    "Review the signal and repeat the three cycles.",
    "warning",
    tick,
  );
  emit(
    "configuration",
    !!group.review_required,
    "Group calibration needs review",
    "Connected equipment changed",
    "Check the connected bulbs and repeat calibration.",
    "warning",
    tick,
  );
  emit(
    "unacknowledged",
    !!gateway.commanded && !gateway.matched && !gateway.pending,
    "Command has no acknowledgement",
    "Controller did not confirm before expiry",
    "Inspect the gateway and command history.",
    "high",
    tick,
  );
  if (diagnostics.restartCount != null)
    emit(
      "restarts",
      diagnostics.restartCount >= 3,
      "Controller restarted repeatedly",
      "Multiple distinct gateway boots in 30 minutes",
      "Check power and the device watchdog history.",
      "high",
      tick,
    );
  if (diagnostics.syncAge != null)
    emit(
      "schedule_sync",
      diagnostics.syncAge > 120000,
      "Schedule delivery needs attention",
      "Controller has not confirmed its current stored schedule",
      "Check connectivity and the controller schedule receipt.",
      "warning",
      tick,
    );
  if (diagnostics.energyRatio != null)
    emit(
      "usage",
      diagnostics.energyRatio > 1.5,
      "Energy use is higher than usual",
      "The latest covered hour exceeded its historical range",
      "Check operating hours and unexpected loads.",
      "warning",
      tick,
    );
  if (
    !sample ||
    (sample.timeKnown &&
      (now - sample.time > 90000 || sample.time > now + 5000))
  )
    return { load, result };
  emit(
    "clock",
    !sample.timeKnown,
    "Gateway clock is unknown",
    "Capture time could not be established",
    "Check the gateway clock synchronization.",
  );
  emit(
    "saturation",
    !!signal.clipped,
    "Sensor signal is clipped",
    "ADC samples reached a measurement limit",
    "Ask a technician to check the sensing range.",
  );
  emit(
    "noise",
    !!signal.unstable,
    "Sensor reading is unstable",
    "Repeated waveform instability",
    "Check CT placement and the signal conditioning.",
  );
  if (
    !gateway.online ||
    maintenance ||
    session?.status === "running" ||
    signal.clipped ||
    signal.unstable ||
    !sample.timeKnown ||
    group.review_required
  )
    return { load, result };
  const on = sample.output === "ON",
    off = sample.output === "OFF";
  // TEST output is disabled. Acknowledged TEST commands say nothing about real current.
  emit(
    "flat_signal",
    on && signal.rms === 0,
    "Sensor waveform is flat while the output is ON",
    "Sensor signal or load may be absent",
    "Check CT acquisition and the connected lighting group.",
  );
  if (!on && !off) return { load, result };
  const measured = load.actualAmps,
    expected = load.expectedAmps;
  emit(
    "no_current",
    on && sample.state === "OFF",
    "Relay is ON with no detected load",
    "Possible open load or contactor problem",
    "Check the associated group and contactor.",
    "high",
  );
  emit(
    "off_current",
    off && sample.state === "ON",
    "Load detected while the relay is OFF",
    "Possible stuck contactor or another supply",
    "Have a qualified technician inspect the circuit.",
    "critical",
  );
  if (measured !== null && expected) {
    const tolerance = expected * load.tolerance;
    emit(
      "low",
      on && measured > 0 && measured < expected - tolerance,
      "Current is lower than expected",
      "Possible partial group failure",
      "Inspect the group. A shared CT cannot identify an individual failed bulb.",
    );
    result.at(-1).holdActive =
      on && measured > 0 && measured < expected - tolerance * 0.75;
    emit(
      "high",
      on && measured > expected + tolerance,
      "Current is higher than expected",
      "Possible unexpected load or incorrect settings",
      "Verify the connected loads and expected current.",
      "high",
    );
    result.at(-1).holdActive = on && measured > expected + tolerance * 0.75;
    emit(
      "baseline",
      on &&
        profile?.referenceAmps > 0 &&
        Math.abs(measured - profile.referenceAmps) > tolerance &&
        Math.abs(measured - expected) <= tolerance,
      "Current differs from the calibrated baseline",
      "Possible changed load or calibration drift",
      "Verify current with a reference meter before recalibrating.",
    );
  }
  if (["ON", "OFF"].includes(expectedOperation))
    emit(
      "schedule_state",
      expectedOperation !== sample.output,
      "Output differs from scheduled operation",
      "Active schedule and observed output differ",
      "Review overrides, synchronization and the local clock.",
    );
  return { load, result };
}

export function advanceFault(previous = {}, observation, now) {
  if (
    observation.observation == null ||
    observation.observation === previous.token
  )
    return { state: previous };
  const bad =
    observation.bad === true ||
    (previous.active === true && observation.holdActive === true);
  const continuing =
    previous.bad === bad &&
    now >= previous.last &&
    now - previous.last <= 120000;
  const state = {
    bad,
    token: observation.observation,
    since: continuing ? previous.since : now,
    count: continuing ? previous.count + 1 : 1,
    last: now,
    active: previous.active === true,
  };
  if (state.count >= 3 && now - state.since >= 8000 && state.active !== bad) {
    state.active = bad;
    return { state, event: bad ? "opened" : "recovered" };
  }
  return { state };
}
