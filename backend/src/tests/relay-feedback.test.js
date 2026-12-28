import test from "node:test";
import assert from "node:assert/strict";
import { relayFeedback } from "../services/relay-feedback.js";
import { gatewayView } from "../../../stage2/Backend/coordinator.mjs";

const now = 1890000000000,
  boot = "field-boot",
  session = boot + "-01";
const command = {
  commandId: "c",
  state: "ON",
  mode: "TEST",
  session,
  sequence: 1,
  expiresAt: now + 10000,
};
const health = {
  mode: "TEST",
  output: "DISABLED",
  session,
  lastSeen: now,
  heartbeatMs: 5000,
};
const ack = {
  ...command,
  requestedState: "ON",
  acknowledgedAt: now - 100,
  result: "TEST_RECEIVED",
  appliedState: "DISABLED",
};
const sample = {
  time: now,
  state: "ON",
  amps: 0.146,
  known: true,
  boot,
  signal: {},
};
function feedback(changes) {
  const args = {
    health,
    command,
    ack,
    sample,
    simulated: true,
    now,
    ...changes,
  };
  return relayFeedback({
    ...args,
    gateway: gatewayView(args.health, args.command, args.ack, args.now),
  });
}
test("a fresh post-receipt CT measurement verifies this channel's load", () => {
  assert.equal(feedback().phase, "confirmed");
  assert.equal(feedback().amps, 0.146);
  for (const change of [
    { time: ack.acknowledgedAt - 1 },
    { boot: "prior" },
    { known: false },
    { signal: { clipped: true } },
    { time: now + 1 },
  ])
    assert.equal(
      feedback({ sample: { ...sample, ...change } }).phase,
      "measuring",
    );
  assert.equal(feedback({ ack: null }).phase, "switching");
  assert.equal(feedback({ ack: { ...ack, sequence: 2 } }).phase, "switching");
  assert.equal(
    feedback({ ack: { ...ack, acknowledgedAt: now + 30000 } }).phase,
    "switching",
  );
  assert.equal(
    feedback({ command: { ...command, issuedAt: now } }).phase,
    "switching",
  );
  assert.equal(
    feedback({ ack: null, command: { ...command, expiresAt: now - 1 } }).phase,
    "timeout",
  );
  assert.equal(
    feedback({ health: { ...health, lastSeen: now - 15000 } }).phase,
    "offline",
  );
});
test("faults, failed acknowledgements, missing CT and shared measurement recover without inventing current", () => {
  assert.equal(
    feedback({ sample: { ...sample, state: "OFF", amps: 0 } }).phase,
    "no-load",
  );
  assert.equal(
    feedback({
      command: { ...command, state: "OFF" },
      ack: { ...ack, requestedState: "OFF" },
    }).phase,
    "unexpected-load",
  );
  assert.equal(
    feedback({ ack: { ...ack, result: "INVALID" } }).phase,
    "rejected",
  );
  assert.equal(
    feedback({ ack: { ...ack, acknowledgedAt: now - 91000 }, sample: null })
      .phase,
    "unverified",
  );
  assert.equal(feedback({ sample: null }).amps, null);
  assert.equal(feedback({ command: null, ack: null }).phase, "confirmed");
  assert.equal(
    feedback({ command: null, ack: null, sample: null }).phase,
    "unknown",
  );
});

test("a CT-only diagnostic does not control its independent load; LIVE heartbeat output is checked against current", () => {
  assert.equal(
    feedback({ simulated: false, sample: { ...sample, state: "OFF", amps: 0 } })
      .phase,
    "confirmed",
  );
  assert.equal(
    feedback({
      simulated: false,
      command: null,
      ack: null,
      health: { ...health, mode: "LIVE", output: "OFF" },
    }).phase,
    "unexpected-load",
  );
});

test("fresh auxiliary contact, output and sensed current remain independent", () => {
  const result=feedback({health:{...health,details:{contactorState:"OPEN"}}});
  assert.equal(result.contactorState,"OPEN");
  assert.equal(result.requested,"ON");
  assert.equal(result.observed,"ON");
  assert.equal(result.phase,"contactor-mismatch");
  assert.equal(feedback({sample:null,health:{...health,details:{contactorState:"OPEN"}}}).phase,"contactor-mismatch");
  assert.equal(feedback({health:{...health,lastSeen:ack.acknowledgedAt-1,details:{contactorState:"OPEN"}}}).contactorState,null);
  assert.equal(feedback({health:{...health,details:{contactorState:"CLOSED"}}}).phase,"confirmed");
  assert.equal(feedback({health:{...health,lastSeen:now-15000,details:{contactorState:"CLOSED"}}}).contactorState,null);
});
