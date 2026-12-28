// Verify a candidate generated from the shipped rules; no default Firebase app or project is used.
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { get, ref, set, serverTimestamp } from "firebase/database";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
if (!/^127\.0\.0\.1:\d+$/.test(host || ""))
  throw Error("Use the local RTDB emulator to run this test.");
const fixture = await mkdtemp(join(tmpdir(), "lumengrid-rules-fixture-"));
let env;
try {
  const input = join(fixture, "channels.json"),
    output = join(fixture, "candidate.json");
  await writeFile(
    input,
    JSON.stringify([{ device: "LG002", relay: "RLY2", ct: "CT2" }]),
  );
  const result = spawnSync(
    "python3",
    [
      fileURLToPath(new URL("../channel_rules.py", import.meta.url)),
      input,
      output,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  env = await initializeTestEnvironment({
    projectId: "demo-lg-generated-channel",
    database: {
      host: "127.0.0.1",
      port: Number(host.split(":")[1]),
      rules: await readFile(output, "utf8"),
    },
  });
  await env.clearDatabase();
  const own = env.authenticatedContext("board-002").database(),
    other = env.authenticatedContext("board-001").database();
  const operator = env.authenticatedContext("operator-002").database(),
    foreignOperator = env.authenticatedContext("operator-001").database();
  const guest = env.unauthenticatedContext().database();
  const rootWrite = async (path, value) =>
    env.withSecurityRulesDisabled((c) => set(ref(c.database(), path), value));
  await rootWrite("gatewayRegistry", {
    LG001: { writerUid: "board-001", enabled: true },
    LG002: { writerUid: "board-002", enabled: true },
  });
  await rootWrite("relayOperators", {
    LG001: { "operator-001": true },
    LG002: { "operator-002": true },
  });
  const capabilitiesPath = "gatewayCapabilities/LG002";
  const report = { hardwareModel: "Virtual board", relayKeys: ["RLY1", "RLY2"], ctKeys: ["CT1", "CT2"] };
  await assertSucceeds(set(ref(own, capabilitiesPath), report));
  await assertFails(set(ref(other, capabilitiesPath), report));
  await assertFails(set(ref(operator, capabilitiesPath), report));
  await assertFails(set(ref(own, capabilitiesPath), { ...report, ctKeys: {wrongKey: "CT1"} }));
  await assertFails(set(ref(own, capabilitiesPath), { ...report, relayKeys: "RLY1" }));
  await assertFails(set(ref(own, capabilitiesPath), { ...report, relayKeys: ["invalid/path"] }));
  await assertFails(set(ref(own, capabilitiesPath), { ...report, commissioned: true }));
  const chan = "LG002/RLY2/CT2",
    base = "relayStage1/LG002/RLY2";
  const session = "00000001-a1b2c3d4-00000001",
    commandId = "-ExampleRelayCmd0001";
  const health = {
    session,
    mode: "TEST",
    output: "DISABLED",
    lastSeen: serverTimestamp(),
    commandTimeoutMs: 20000,
    heartbeatMs: 15000,
  };
  await assertSucceeds(set(ref(own, base + "/health"), health));
  await assertFails(set(ref(other, base + "/health"), health));
  const command = {
    commandId,
    deviceId: "LG002",
    relay: "RLY2",
    session,
    mode: "TEST",
    state: "ON",
    sequence: 1,
    issuedAt: serverTimestamp(),
    expiresAt: Date.now() + 16000,
  };
  await assertFails(set(ref(foreignOperator, base + "/command"), command));
  await assertFails(set(ref(own, base + "/command"), command));
  await assertSucceeds(set(ref(operator, base + "/command"), command));
  await assertSucceeds(get(ref(own, base + "/command")));
  await assertFails(get(ref(other, base + "/command")));
  await assertFails(get(ref(guest, base + "/command")));
  const cmdAck = base + "/acknowledgements/TEST/" + commandId;
  const seen = {
    commandId,
    session,
    mode: "TEST",
    sequence: 1,
    requestedState: "ON",
    appliedState: "DISABLED",
    result: "TEST_RECEIVED",
    processedAt: Date.now(),
    acknowledgedAt: serverTimestamp(),
  };
  await assertFails(set(ref(other, cmdAck), seen));
  await assertFails(set(ref(operator, cmdAck), seen));
  await assertSucceeds(set(ref(own, cmdAck), seen));
  const stageAck = "stage2Ack/" + chan,
    raw = "stage2Raw/" + chan,
    settings = "stage2Capture/" + chan;
  const bootId = "00000001-aabbccdd",
    batchId = bootId + "-00000001";
  const frame = {
    deviceId: "LG002",
    relayId: "RLY2",
    ctId: "CT2",
    batchId,
    bootId,
    sequence: 1,
    timestamp: Date.now(),
    timeKnown: true,
    uptimeMs: 4000,
    output: "DISABLED",
    adcBits: 12,
    sampleCount: 400,
    sampleRateHz: 2000,
    samples: Array.from({ length: 400 }, (_, i) => 2050 + (i % 5)),
  };
  await assertFails(set(ref(other, raw), frame));
  await assertFails(set(ref(operator, raw), frame));
  await assertFails(set(ref(own, raw), { ...frame, ctId: "CT1" }));
  await assertSucceeds(set(ref(own, raw), frame));
  await rootWrite(settings, {
    version: 3,
    normalSeconds: 30,
    diagnosticSeconds: 5,
    expiresAt: 0,
  });
  assert.equal(
    (await assertSucceeds(get(ref(own, settings)))).val().version,
    3,
  );
  await assertFails(get(ref(other, settings)));
  await assertFails(set(ref(own, settings), { version: 9 }));
  await rootWrite(stageAck, { batchId, receivedAt: Date.now() });
  await assertSucceeds(get(ref(own, stageAck)));
  await assertFails(get(ref(other, stageAck)));
  await assertFails(
    set(ref(own, stageAck), { batchId, receivedAt: Date.now() }),
  );
  const auto = "automationPrograms/LG002/RLY2",
    autoAck = "automationReceipts/LG002/RLY2";
  await rootWrite(auto, {
    deviceId: "LG002",
    relayId: "RLY2",
    generation: 2,
    mode: "TEST",
    locked: true,
    count: 0,
  });
  await assertSucceeds(get(ref(own, auto)));
  await assertFails(get(ref(other, auto)));
  const receipt = {
    deviceId: "LG002",
    relayId: "RLY2",
    generation: 2,
    mode: "TEST",
    result: "STORED",
    receivedAt: serverTimestamp(),
  };
  await assertFails(set(ref(other, autoAck), receipt));
  await assertSucceeds(set(ref(own, autoAck), receipt));
  await rootWrite("gatewayRegistry/LG002/enabled", false);
  await assertFails(get(ref(own, settings)));
  await assertFails(set(ref(own, capabilitiesPath), report));
  await assertFails(set(ref(own, base + "/health"), health));
  console.log(
    "PASS: generated LG002/RLY2/CT2 rules compiled and enforced command, raw, settings, receipt, foreign UID and disabled registration boundaries.",
  );
} finally {
  if (env) await env.cleanup();
  await rm(fixture, { recursive: true, force: true });
}
