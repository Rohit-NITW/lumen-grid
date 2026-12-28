// Isolated load fixture. Uses the same waveform, duplicate handling, SQLite indexes and reporting path as the service.
import assert from "node:assert/strict";
import { mkdtempSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Storage, path } from "../../stage2/Backend/storage.mjs";
import { calibrate, waveform } from "../../stage2/Backend/signal.mjs";
import { packReviewWaveform } from "../../stage2/Backend/review-waveform.mjs";
const folder = mkdtempSync(join(tmpdir(), "lg-fleet-scale-")),
  file = join(folder, "fleet.sqlite"),
  now = Date.now();
const store = new Storage(file, () => now, { source: "simulation" }),
  profile = calibrate([1.1, 1.2, 1.3], [25.2, 25.4, 25.5], 0.15);
const channels = Array.from({ length: 1000 }, (_, i) => ({
  device: "SIM" + String(1 + Math.floor(i / 10)).padStart(3, "0"),
  relay: "RLY" + (1 + (i % 10)),
  ct: "CT" + (1 + (i % 10)),
  ratedWatts: 30,
  tariff: 8,
}));
const bootId = "00000001-ff000001",
  samples = Array.from({ length: 400 }, (_, i) =>
    Math.round(2048 + 36 * Math.sin((i * 2 * Math.PI) / 40)),
  );
function frame(c, seq) {
  return {
    deviceId: c.device,
    relayId: c.relay,
    ctId: c.ct,
    output: "DISABLED",
    bootId,
    batchId: bootId + "-" + seq.toString(16).padStart(8, "0"),
    sequence: seq,
    uptimeMs: seq * 30000,
    timeKnown: true,
    timestamp: now - (3 - seq) * 30000,
    adcBits: 12,
    sampleCount: 400,
    sampleRateHz: 2000,
    samples,
  };
}
try {
  store.tx(() => {
    for (const c of channels) {
      store.run(
        "INSERT INTO profiles VALUES(?,?,?)",
        path(c),
        "scale",
        JSON.stringify(profile),
      );
      store.activate(path(c), "scale");
    }
  });
  const started = performance.now();
  for (let seq = 1; seq <= 3; seq++)
    for (const c of channels) store.ingest(c, frame(c, seq));
  const ingestMs = performance.now() - started,
    readAt = performance.now();
  for (const c of channels) assert.equal(store.history(path(c)).length, 3);
  const readMs = performance.now() - readAt,
    retryAt = performance.now();
  for (const c of channels) store.ingest(c, frame(c, 3));
  const retryMs = performance.now() - retryAt;
  const counts = store.one(
    "SELECT COUNT(*) AS total, COUNT(DISTINCT channel) AS circuits FROM telemetry",
  );
  assert.equal(counts.total, 3000);
  assert.equal(counts.circuits, 1000);
  store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const sample = frame(channels[0], 1),
    bytes = (x) => Buffer.byteLength(JSON.stringify(x));
  const { samples: rawSamples, ...metadata } = sample,
    summary = { ...metadata, signal: waveform(sample) };
  const summaryStart = performance.now();
  for (const c of channels) {
    const raw = frame(c, 4),
      { samples, ...meta } = raw;
    store.ingest(c, { ...meta, timestamp: now, signal: waveform(raw) });
  }
  const summaryMs = performance.now() - summaryStart;
  assert.equal(store.one("SELECT count(*) AS n FROM telemetry").n, 4000);
  console.log(
    JSON.stringify(
      {
        controllers: new Set(channels.map((c) => c.device)).size,
        circuits: counts.circuits,
        captures: counts.total,
        samplesProcessed: counts.total * 400,
        ingestSeconds: +(ingestMs / 1000).toFixed(3),
        capturesPerSecond: +(3000000 / ingestMs).toFixed(1),
        read1000HistoriesMs: Math.round(readMs),
        duplicate1000Ms: Math.round(retryMs),
        rowsAfterDuplicates: counts.total,
        sqliteBytes: statSync(file).size,
        peakProcessRssMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
        summary1000Ms: Math.round(summaryMs),
        payloadBytes: {
          physicalSummary: bytes(summary),
          physicalWaveform: bytes(sample),
          reviewPackedWaveform: bytes(packReviewWaveform(sample)),
        },
        referenceFiveMinuteSamplesPerDay: 288000,
        referenceOneMinuteControllerHeartbeatsPerDay: 144000,
        physicalSummaryJsonBytesPerDayAtFiveMinutes: 288000 * bytes(summary),
        physicalWaveformJsonBytesPerDayAtFiveMinutes: 288000 * bytes(sample),
        transport:
          "Single-process local durable receiver benchmark. Excludes TLS, Firebase protocol, cellular framing and radio reconnects.",
      },
      null,
      2,
    ),
  );
} finally {
  store.close();
  rmSync(folder, { recursive: true, force: true });
}
