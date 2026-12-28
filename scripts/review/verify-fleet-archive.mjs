// Read-only evidence from the measurement store used by the running simulated portal.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fleet, channelName } from "./fleet.mjs";
const file = process.env.STAGE2_STORE_PATH;
if (
  process.env.STAGE2_LOCAL_REVIEW !== "true" ||
  process.env.GOOGLE_CLOUD_PROJECT !== "demo-candela-platform" ||
  !file ||
  resolve(file) !== resolve(process.env.REVIEW_DATA, "waveforms.sqlite")
)
  throw Error(
    "Use the local review environment and its own measurement store.",
  );
const db = new DatabaseSync(file, { readOnly: true });
try {
  assert.equal(
    db.prepare("SELECT source FROM acquisition_source WHERE id=1").get()
      ?.source,
    "simulation",
  );
  const archive = db.prepare(
    `SELECT count(*) AS records, min(time) AS first, max(time) AS latest,
          sum(CASE WHEN substr(id,1,17) IN ('00000001-ae002030','00000001-ae003030','00000001-ae004030') THEN 1 ELSE 0 END) AS archiveRows
       FROM telemetry WHERE channel=?`,
  );
  const list = fleet.map((c) => {
    const channel = channelName(c);
    const row = archive.get(channel);
    const spanDays = (row.latest - row.first) / 86400000;
    return {
      channel,
      records: row.records,
      archiveRows: row.archiveRows,
      first: new Date(row.first).toISOString(),
      latest: new Date(row.latest).toISOString(),
      spanDays: Number(spanDays.toFixed(3)),
    };
  });
  console.log(
    JSON.stringify(
      {
        source: "simulation",
        controllers: new Set(fleet.map((c) => c.device)).size,
        channels: list.length,
        minSpanDays: Math.min(...list.map((r) => r.spanDays)),
        minArchiveRows: Math.min(...list.map((r) => r.archiveRows)),
        rows: list,
      },
      null,
      2,
    ),
  );
  for (const r of list) {
    assert.ok(
      r.spanDays >= 29.99 && r.archiveRows >= 40000,
      "Incomplete 30-day simulation archive for " + r.channel,
    );
  }
} finally {
  db.close();
}
