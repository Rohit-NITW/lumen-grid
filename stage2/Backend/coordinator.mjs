import { path, clientError } from "./storage.mjs";

export function gatewayView(health, command, ack, now) {
  const online =
    !!health &&
    Number.isInteger(health.lastSeen) &&
    Number.isInteger(health.heartbeatMs) &&
    health.heartbeatMs >= 5000 &&
    health.heartbeatMs <= 60000 &&
    health.lastSeen <= now + 1500 &&
    now - health.lastSeen < 3 * health.heartbeatMs;
  const same = !!(
    health &&
    command &&
    command.mode === health.mode &&
    command.session === health.session
  );
  const matched = !!(
    same &&
    ack &&
    ack.commandId === command.commandId &&
    ack.mode === command.mode &&
    ack.session === command.session &&
    ack.sequence === command.sequence &&
    ack.requestedState === command.state &&
    Number.isSafeInteger(ack.acknowledgedAt) &&
    ack.acknowledgedAt <= now + 1500 &&
    (!Number.isSafeInteger(command.issuedAt) || ack.acknowledgedAt >= command.issuedAt)
  );
  const output =
    matched && ack.result === "APPLIED" && ack.acknowledgedAt >= health.lastSeen
      ? ack.appliedState
      : (health?.output ?? null);
  return {
    online,
    session: health?.session ?? null,
    lastSeen: health?.lastSeen ?? null,
    mode: health?.mode ?? null,
    output,
    commanded: same ? command.state : null,
    pending: !!(same && !matched && command.expiresAt > now),
    matched,
  };
}

// API actions and background steps share one serial lane per physical channel.
// A stop linearizes after any command submission already in progress.
export class Coordinator {
  constructor(storage, transport, authorizeCalibration = null) {
    this.storage = storage;
    this.authorizeCalibration = authorizeCalibration;
    this.io = transport;
    this.jobs = new Map();
  }
  async locked(c, job) {
    const k = path(c);
    const prior = this.jobs.get(k) || Promise.resolve();
    const pending = prior.catch(() => {}).then(job);
    this.jobs.set(k, pending);
    try {
      return await pending;
    } finally {
      if (this.jobs.get(k) === pending) this.jobs.delete(k);
    }
  }
  async operate(c, action, body, uid) {
    return this.locked(c, async () => {
      const k = path(c),
        s = this.storage.session(k);
      if (s?.status === "running" && s.operator !== uid && action !== "stop")
        throw clientError("Calibration is owned by another operator", 409);
      if (action === "supervise") {
        if (s?.id !== body.sessionId || s.status !== "running" || !s.supervisionUntil ||
            s.supervisionUntil <= this.storage.now())
          throw clientError("This supervised session has ended.", 409);
        s.supervisionUntil = this.storage.now() + 45000;
        return this.storage.save(k, s);
      }
      if (action === "restore") {
        if (
          s?.status === "running" ||
          !this.storage.one(
            "SELECT version FROM profiles WHERE channel=? AND version=?",
            k,
            String(body.version),
          )
        )
          throw clientError("Choose a saved profile outside calibration", 409);
        return this.storage.tx(() => this.storage.activate(k, body.version));
      }
      if (action === "stop") {
        if (s?.status !== "running")
          throw clientError("No active calibration session", 409);
        s.status = "cancelled";
        s.armed = null;
        s.message = s.simulated
          ? "Calibration stopped. The virtual light has returned to normal control."
          : s.mode === "observed"
            ? "Calibration stopped. You can switch the test load off."
            : "Calibration stopped. No further commands will be sent. Check the last reported light state.";

        return this.storage.save(k, s);
      }
      if (!["start", "collect"].includes(action))
        throw clientError("Unknown action", 404);
      const { gateway, command } = await this.io.status(c);
      if (action === "collect") {
        this.storage.collect(k, gateway, body);
        const armed = this.storage.session(k);
        armed.armCommand = command?.commandId ?? null;
        this.storage.save(k, armed);
        return;
      }
      if (
        body.mode === "automatic" &&
        (!c.automaticCommissioned ||
          body.confirmAutomatic !== true ||
          gateway.pending)
      )
        throw clientError(
          "Automatic operation requires commissioning, confirmation and an idle relay",
          409,
        );
      this.storage.start(k, body, uid, gateway);
      const started = this.storage.session(k);
      started.lastCommand = command?.commandId ?? null;
      this.storage.save(k, started);
    });
  }
  async manage(c) {
    const k = path(c),
      s = this.storage.session(k);
    if (s?.status !== "running") return;
    if (s.armed && this.storage.now() - s.armed > (s.sampleMs || 0) + 90000)
      return this.storage.fail(k, s, "The sensor did not provide a steady reading in time. Check the sensor and start again.");
    if (s.supervisionUntil && s.supervisionUntil <= this.storage.now())
      return this.storage.fail(k, s, "Supervision ended. Check the reported light state before starting again.");
    if (
      this.authorizeCalibration &&
      !(await this.authorizeCalibration(c, s.operator))
    ) {
      return this.storage.fail(
        k,
        s,
        "Operator authorization ended. Start a new calibration with an assigned moderator.",
      );
    }
    const { gateway, command, ack, health } = await this.io.status(c);
    if (
      !gateway.online ||
      gateway.mode !== (s.mode === "observed" ? "TEST" : "LIVE") ||
      (s.mode === "observed" && gateway.output !== "DISABLED") ||
      gateway.session !== s.gatewaySession
    )
      return this.storage.fail(
        k,
        s,
        s.simulated ? "Simulator disconnected or restarted. Reconnect it and start again." : "Gateway disconnected or restarted. Check the light and start again.",
      );
    if (
      c.maintenanceLocked ||
      (s.groupVersion != null && c.groupVersion !== s.groupVersion)
    )
      return this.storage.fail(
        k,
        s,
        "Relay group changed or maintenance is active. Check the group before restarting.",
      );
    if (s.mode === "observed") {
      if (gateway.pending || (command?.commandId ?? null) !== s.lastCommand)
        return this.storage.fail(k, s, "Another command changed the light. Start calibration again.");
      return;
    }
    if (s.mode !== "automatic") {
      if (
        s.armed &&
        (gateway.pending ||
          gateway.output !== s.expect ||
          (command?.commandId ?? null) !== (s.armCommand ?? null))
      ) {
        s.armed = null;
        s.message =
          "Relay state or command changed. Verify the output, then collect again.";
        this.storage.save(k, s);
      }
      return;
    }
    if (
      !c.automaticCommissioned ||
      !(await this.io.authorized(c, s.operator, true))
    )
      return this.storage.fail(
        k,
        s,
        "Automatic calibration authorization ended.",
      );
    if ((command?.commandId ?? null) !== s.lastCommand)
      return this.storage.fail(
        k,
        s,
        "Another relay command was issued; automatic calibration stopped.",
      );
    if (s.commandId && s.commandState === s.expect) {
      if (
        gateway.matched &&
        ack.result === "APPLIED" &&
        ack.appliedState === s.expect &&
        gateway.output === s.expect
      ) {
        if (!s.armed) {
          s.armed =
            Math.max(ack.acknowledgedAt, this.storage.now()) +
            (s.stabilizationMs ?? 5000);
          this.storage.save(k, s);
        }
        return;
      }
      if (!gateway.pending)
        this.storage.fail(
          k,
          s,
          "Relay acknowledgement failed, expired or reported a different output.",
        );
      return;
    }
    const issued = await this.io.issue(
      c,
      s.operator,
      health,
      command,
      s.expect,
      "automatic",
    );
    s.lastCommand = issued;
    s.commandId = issued;
    s.commandState = s.expect;
    s.armed = null;
    this.storage.save(k, s);
  }
  async sync(c) {
    return this.locked(c, async () => {
      const k = path(c);
      try {
        await this.manage(c);
      } catch (e) {
        const s = this.storage.session(k);
        if (s?.status === "running")
          this.storage.fail(
            k,
            s,
            s.simulated ? "Simulator connection interrupted. Reconnect it and start again." : "Communication interrupted. Check the reported light state.",
          );
        throw e;
      }
      const batch = await this.io.raw(c);
      if (!batch) return;
      const receivedAt = this.storage.ingest(c, batch);
      if (batch.timeKnown !== undefined)
        await this.io.ack(c, { batchId: batch.batchId, receivedAt });
    });
  }
}
