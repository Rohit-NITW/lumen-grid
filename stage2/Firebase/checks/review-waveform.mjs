import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import { set, ref } from "firebase/database";
import { databasePort } from "./emulator-network.mjs";
import {
  packReviewWaveform,
  unpackReviewWaveform,
} from "../../Backend/review-waveform.mjs";
const root = fileURLToPath(new URL("../../../", import.meta.url));
const candidate = spawnSync(
  "python3",
  [
    "-c",
    `import json,runpy
generate=runpy.run_path("stage2/Firebase/channel_rules.py")["generate"]
with open("stage2/Firebase/database.rules.json") as source: document=generate(json.load(source),[{"device":"Board_Q","relay":"Lamp_X","ct":"Outside_CT"}],include_example=False)
runpy.run_path("scripts/review/packed-rules.py")["permit_review_encoding"](document)
print(json.dumps(document))`,
  ],
  { cwd: root, encoding: "utf8" },
);
assert.equal(candidate.status, 0, candidate.stderr);
const env = await initializeTestEnvironment({
  projectId: "demo-lg-packed-review",
  database: { host: "127.0.0.1", port: databasePort, rules: candidate.stdout },
});
try {
  await env.clearDatabase();
  const owner = (p, v) =>
    env.withSecurityRulesDisabled((c) => set(ref(c.database(), p), v));
  await owner("gatewayRegistry/Board_Q", { enabled: true, writerUid: "board" });
  const path = "stage2Raw/Board_Q/Lamp_X/Outside_CT",
    writer = ref(env.authenticatedContext("board").database(), path);
  const bootId = "00000001-aabb00dd",
    frame = {
      bootId,
      deviceId: "Board_Q",
      relayId: "Lamp_X",
      ctId: "Outside_CT",
      output: "DISABLED",
      batchId: bootId + "-00000001",
      sequence: 1,
      adcBits: 12,
      sampleCount: 400,
      sampleRateHz: 2000,
      timeKnown: true,
      timestamp: Date.now(),
      uptimeMs: 12345,
      samples: Array.from({ length: 400 }, (_, i) => i * 3),
    };
  const body = packReviewWaveform(frame);
  assert.deepEqual(unpackReviewWaveform(body), frame);
  await assertSucceeds(set(writer, body));
  await assertSucceeds(set(writer, body));
  await assertFails(set(writer, frame));
  await assertFails(set(writer, { ...body, samples: frame.samples }));
  await assertFails(
    set(writer, { ...body, reviewSamples: body.reviewSamples.slice(1) }),
  );
  await assertFails(
    set(writer, {
      ...body,
      reviewSamples: body.reviewSamples.slice(0, -1) + "!",
    }),
  );
  await assertFails(
    set(writer, {
      ...body,
      reviewSamples:
        body.reviewSamples.slice(0, -1) +
        (body.reviewSamples.endsWith("B") ? "A" : "B"),
    }),
  );
  await assertFails(
    set(ref(env.authenticatedContext("wrong-board").database(), path), body),
  );
  await owner("stage2Ack/Board_Q/Lamp_X/Outside_CT", {
    batchId: frame.batchId,
    receivedAt: Date.now(),
  });
  await assertSucceeds(
    set(writer, { ...frame, batchId: bootId + "-00000002", sequence: 2 }),
  );
  console.log(
    "PASS: local compact RTDB schema, 400-value exact round-trip, wrong UID, malformed payloads, immutable retries and legacy receiver interoperability.",
  );
} finally {
  await env.cleanup();
}
