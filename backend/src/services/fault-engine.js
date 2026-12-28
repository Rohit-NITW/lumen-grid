import { groupLoad } from "./circuit-estimate.js";
export { groupLoad };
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
  load: measuredLoad,
  maintenance = false,
  expectedOperation,
}) {
  const load = measuredLoad ?? groupLoad(group, bulbs, sample?.amps, profile);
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
    result.push({ code, bad, message, cause, action, priority, observation,
      ...(observation===sample?.id && freshMs>120000 ? {maxGapMs:freshMs} : {}) });
  }
  const reported=diagnostics.reportSeconds;
  const freshMs=Number.isInteger(reported) && reported>=5 && reported<=300 ? Math.max(90000,reported*2000) : 90000;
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
      (!sample || !sample.received || now - sample.received > freshMs),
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
  if (gateway.online && Number.isSafeInteger(diagnostics.heartbeat)) {
    const dbm=diagnostics.signalDbm;
    if (Number.isInteger(dbm) && dbm>=-140 && dbm<=-20) {
      emit("weak_signal", dbm<=-105, "Cellular signal is weak", "The modem reported "+dbm+" dBm",
        "Check the antenna, connectors and network coverage.", "warning", diagnostics.heartbeat);
      result.at(-1).holdActive=dbm< -99;
    }
    if (!maintenance && !gateway.pending && session?.status!=="running" &&
        ["ON","OFF"].includes(diagnostics.contactorExpected) && ["OPEN","CLOSED"].includes(diagnostics.contactor)) {
      const closed=diagnostics.contactor==="CLOSED";
      emit("contactor_mismatch",closed!==(diagnostics.contactorExpected==="ON"),"Contactor feedback disagrees with the output",
        "Auxiliary contact reports "+diagnostics.contactor+" while the relay output is "+diagnostics.contactorExpected,
        "Have a qualified technician check the contactor and auxiliary feedback circuit.", "high", diagnostics.heartbeat);
    }
  }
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
      (now - sample.time > freshMs || sample.time > now + 5000))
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
  if (Number.isInteger(diagnostics.switchCount))
    emit("repeated_switching",diagnostics.switchCount>=4,"Relay output changed repeatedly",
      diagnostics.switchCount+" observed state changes in ten minutes.",
      "Review the controller schedule, power and recent switching events.","high");
  if (typeof diagnostics.daylight==="boolean" && ["ON","OFF"].includes(sample.state) && ["ON","OFF"].includes(expectedOperation))
    emit("daytime_lighting",diagnostics.daylight && expectedOperation==="OFF" && sample.state==="ON",
      "Lights are drawing current during daylight","The solar calendar indicates daylight and this circuit is scheduled OFF.",
      "Review manual overrides and check the relay, contactor and supply.","warning");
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
      load.estimatedFailed > 0 ? "Possible failed lights: " + load.estimatedFailed : "Current is lower than expected",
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
    now - previous.last <= Math.min(600000, Math.max(120000, observation.maxGapMs || 0));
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
