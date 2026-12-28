// A controller receipt and an electrical observation are independent evidence.
export function relayFeedback({
  gateway,
  health,
  command,
  ack,
  sample,
  now,
  simulated,
}) {
  const same =
    !!command &&
    command.session === gateway.session &&
    command.mode === gateway.mode;
  const requested = same ? command.state : null;
  const fresh = Boolean(
    gateway.online &&
      sample?.known &&
      sample.boot &&
      gateway.session?.startsWith(sample.boot + "-") &&
      sample.time <= now &&
      now - sample.time <= 90000 &&
      sample.signal &&
      !sample.signal.clipped &&
      !sample.signal.unstable &&
      ["ON", "OFF"].includes(sample.state),
  );
  const observed = fresh ? sample.state : null;
  const contactAfterReceipt = !gateway.matched || health?.lastSeen >= ack?.acknowledgedAt;
  const base = {
    contactorState: gateway.online && contactAfterReceipt && ["OPEN","CLOSED"].includes(health?.details?.contactorState) ? health.details.contactorState : null,
    requested,
    observed,
    reported:
      gateway.online && ["ON", "OFF"].includes(gateway.output)
        ? gateway.output
        : null,
    amps: fresh ? sample.amps : null,
    sampleAt: fresh ? sample.time : null,
    commandId: same ? command.commandId : null,
    ackResult: gateway.matched ? ack.result : null,
    ackAt: gateway.matched ? ack.acknowledgedAt : null,
  };
  // CT-only TEST receipts acknowledge a diagnostic message. The bench load switches independently.
  const monitorOnly = !simulated && gateway.mode === "TEST";
  const expected = simulated ? requested : base.reported;
  let phase;
  if (!gateway.online) phase = "offline";
  else if (monitorOnly) phase = observed ? "confirmed" : "unknown";
  else if (gateway.pending) phase = "switching";
  else if (requested && !gateway.matched) phase = "timeout";
  else if (
    requested &&
    !(simulated
      ? ack.result === "TEST_RECEIVED"
      : ack.result === "APPLIED" && ack.appliedState === requested)
  )
    phase = "rejected";
  else if (expected && base.contactorState && (base.contactorState === "CLOSED") !== (expected === "ON"))
    phase = "contactor-mismatch";
  else if (requested && (!fresh || sample.time < ack.acknowledgedAt))
    phase = now - ack.acknowledgedAt > 90000 ? "unverified" : "measuring";
  else if (expected && observed && expected !== observed)
    phase = expected === "ON" ? "no-load" : "unexpected-load";
  else phase = observed ? "confirmed" : "unknown";
  return { ...base, phase };
}

export function channelFeedback(storage, key, status, simulated, sample = storage.latestObservation(key)) {
  return relayFeedback({ ...status, sample, now: storage.now(), simulated });
}
