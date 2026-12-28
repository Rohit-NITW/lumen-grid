import assert from "node:assert/strict";
import test from "node:test";
import { monitorStreams } from "./monitoring-stream.mjs";

test("idle monitoring reuses two subscriptions per relay and retires old receipts and disconnected channels", () => {
  const listeners = new Map(),
    calls = { on: 0, off: 0 };
  const db = {
    ref: (path) => ({
      on(_event, callback) {
        listeners.set(path, callback);
        calls.on++;
      },
      off(_event, callback) {
        if (listeners.get(path) === callback) listeners.delete(path);
        calls.off++;
      },
    }),
  };
  let now = 100000;
  const monitor = monitorStreams(db, () => now);
  const channels = Array.from({ length: 14 }, (_, i) => ({
    device: "ctrl" + i,
    relay: "R",
    ct: "C",
  }));
  const first = channels[0],
    prefix = "relayStage1/ctrl0/R";
  const emit = (path, value) => listeners.get(path)({ val: () => value });
  monitor.connection(true);
  for (let tick = 0; tick < 100; tick++)
    for (const c of channels) monitor.status(c);
  assert.equal(calls.on, 28);
  assert.equal(listeners.size, 28);
  emit(prefix + "/health", {
    mode: "TEST",
    output: "DISABLED",
    session: "boot",
    lastSeen: now,
    heartbeatMs: 5000,
  });
  const command = {
    mode: "TEST",
    session: "boot",
    state: "ON",
    commandId: "a".repeat(20),
    sequence: 1,
    expiresAt: now + 1000,
  };
  emit(prefix + "/command", command);
  emit(prefix + "/acknowledgements/TEST/" + command.commandId, {
    commandId: command.commandId,
    mode: "TEST",
    session: "boot",
    sequence: 1,
    requestedState: "ON",
    acknowledgedAt: now,
    result: "TEST_RECEIVED",
  });
  assert.equal(monitor.status(first).gateway.matched, true);
  emit(prefix + "/command", {
    ...command,
    commandId: "b".repeat(20),
    sequence: 2,
  });
  assert.equal(monitor.status(first).ack, null);
  assert.equal(listeners.size, 29);
  assert.ok(
    !listeners.has(prefix + "/acknowledgements/TEST/" + command.commandId),
  );
  now += 16000;
  assert.equal(monitor.status(first).gateway.online, false);
  monitor.forget(first);
  assert.equal(listeners.size, 26);
  monitor.connection(false);
  assert.equal(listeners.size, 0);
  assert.equal(monitor.status(first).gateway.online, false);
  monitor.connection(true);
  assert.equal(monitor.status(first).command, null);
});
