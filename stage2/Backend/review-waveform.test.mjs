import assert from "node:assert/strict";
import test from "node:test";
import {
  packReviewWaveform,
  unpackReviewWaveform,
} from "./review-waveform.mjs";
test("simulator wire format preserves every signed-off 12-bit measurement and uses a bounded scalar payload", () => {
  const samples = Array.from({ length: 400 }, (_, i) => (i * 233) % 4096);
  samples[0] = 4095;
  samples[1] = 0;
  const frame = {
    sampleRateHz: 2000,
    adcBits: 12,
    sampleCount: 400,
    samples,
    batchId: "ABC-001",
  };
  const wire = packReviewWaveform(frame);
  assert.equal(wire.reviewSamples.length, 808);
  assert.deepEqual(unpackReviewWaveform(wire), frame);
  assert.equal(unpackReviewWaveform(frame), frame);
  assert.throws(() => unpackReviewWaveform({ ...wire, reviewSamples: "bad" }));
  assert.throws(() =>
    packReviewWaveform({ ...frame, samples: [-1, ...samples.slice(1)] }),
  );
});

import { Storage, path } from "./storage.mjs";
import { calibrate, waveform, reportedSignal } from "./signal.mjs";
test("device summaries classify independently, preserve idempotency and never become calibration evidence", () => {
  const now = Date.now(),
    storage = new Storage(":memory:", () => now, { source: "simulation" });
  const channel = {
      device: "Board",
      relay: "R",
      ct: "CT",
      ratedWatts: 30,
      tariff: 8,
    },
    key = path(channel);
  try {
    const samples = Array.from({ length: 400 }, (_, i) =>
        i % 2 ? 2070 : 2030,
      ),
      bootId = "00000001-aabbccdd";
    const common = {
      deviceId: "Board",
      relayId: "R",
      ctId: "CT",
      bootId,
      sequence: 1,
      batchId: bootId + "-00000001",
      uptimeMs: 120000,
      output: "DISABLED",
      timeKnown: true,
      timestamp: now,
      adcBits: 12,
      sampleRateHz: 2000,
      sampleCount: 400,
    };
    const signal = waveform({ ...common, samples }),
      frame = { ...common, signal };
    assert.deepEqual(signal, {
      offset: 2050,
      rms: 20,
      filteredRms: 20,
      cycleMad: 0,
      clipped: false,
      unstable: false,
    });
    assert.deepEqual(reportedSignal(frame), signal);
    assert.throws(() => reportedSignal({ ...frame, samples }));
    assert.throws(() =>
      reportedSignal({ ...frame, signal: { ...signal, offset: NaN } }),
    );
    storage.run(
      "INSERT INTO profiles VALUES(?,?,?)",
      key,
      "test",
      JSON.stringify(calibrate([1, 1, 1], [20, 20, 20], 0.14)),
    );
    storage.activate(key, "test");
    storage.capture = () => assert.fail("summary supplied to raw calibration");
    storage.ingest(channel, frame);
    storage.ingest(channel, frame);
    assert.equal(storage.history(key).length, 1);
    assert.equal(storage.latestObservation(key).state, "ON");
    assert.equal(storage.overview(key).raw.samples, undefined);
    assert.throws(
      () =>
        storage.ingest(channel, { ...frame, signal: { ...signal, rms: 21 } }),
      /Conflicting/,
    );
  } finally {
    storage.close();
  }
});
