import { test } from "node:test";
import assert from "node:assert/strict";
import { Storage, path } from "../../stage2/Backend/storage.mjs";
import { calibrate } from "../../stage2/Backend/signal.mjs";
import {
  electricalHistory,
  reportingRange,
} from "../../stage2/Backend/electrical-history.mjs";
import { seedReviewArchive } from "./archive.mjs";
import {
  formatHours,
  energyChange,
} from "../../frontend/src/components/history-format.js";

test("review archive covers 30 days, protects existing windows and survives reseeding", () => {
  const anchor = Date.UTC(2026, 10, 30, 12);
  const s = new Storage(":memory:", () => anchor);
  const device = {
    device: "LG001",
    relay: "RLY1",
    ct: "CT1",
    ratedWatts: 30,
    tariff: 8,
  };
  const channel = path(device);
  const existing = anchor - 86400000;
  try {
    const profile = {
      ...calibrate([1, 1, 1], [25, 25, 25], 0.146),
      fixture: true,
      source: "synthetic-review-fixture",
    };
    s.run(
      "INSERT INTO profiles VALUES(?,?,?)",
      channel,
      "review-reference-2026-01",
      JSON.stringify(profile),
    );
    for (const [id, at] of [
      ["00000001-ae001001-00000001", anchor],
      ["existing-a", existing],
      ["existing-b", existing + 60000],
    ]) {
      s.run(
        "INSERT INTO telemetry(channel,id,time,amps,state) VALUES(?,?,?,?,?)",
        channel,
        id,
        at,
        0.15,
        "ON",
      );
      s.run(
        "INSERT INTO captures(channel,id,known) VALUES(?,?,1)",
        channel,
        id,
      );
    }
    s.run(
      "INSERT INTO intervals VALUES(?,?,?,?,?)",
      channel,
      "existing-b",
      existing + 60000,
      0.0005,
      0.004,
    );
    seedReviewArchive(s, device, 0);
    const range = reportingRange({ window: "30d" }, anchor);
    const r = electricalHistory(s, channel, range);
    assert.equal(r.rows.length, 30);
    assert.ok(r.totals.coveragePercent > 99 && r.totals.coveragePercent <= 100);
    assert.ok(r.totals.onHours > 320 && r.totals.onHours < 380);
    assert.ok(
      r.rows.every((b) => b.min < 0.01 && b.max > 0.14 && b.reference > 0.14),
    );
    assert.ok(Math.abs(r.totals.kwh * 8 - r.totals.cost) < 1e-9);
    const count = s.one("SELECT count(*) AS n FROM telemetry").n;
    seedReviewArchive(s, device, 0);
    assert.equal(s.one("SELECT count(*) AS n FROM telemetry").n, count);
    assert.equal(
      s.one("SELECT kwh FROM intervals WHERE id='existing-b'").kwh,
      0.0005,
    );
  } finally {
    s.close();
  }
});

test("coverage gates comparisons and display rounding preserves measured values", () => {
  assert.equal(formatHours(4.457), "4 hours 27 minutes");
  assert.equal(formatHours(1 / 60), "1 minute");
  assert.equal(formatHours(null), "—");
  assert.equal(
    energyChange(
      { coveragePercent: 4.9, kwh: 1 },
      { coveragePercent: 4.9, kwh: 2 },
    ),
    null,
  );
  assert.equal(
    energyChange(
      { coveragePercent: 100, kwh: 1 },
      { coveragePercent: 10, kwh: 2 },
    ),
    null,
  );
  assert.equal(
    energyChange(
      { coveragePercent: 99, kwh: 1 },
      { coveragePercent: 99, kwh: 2 },
    ),
    -50,
  );
  const now = Date.UTC(2026, 10, 30, 12);
  assert.equal(
    reportingRange({ from: now - 1000, to: now + 86400000 }, now).end,
    now,
  );
});

test("a later restart fills the latest month using the active profile timeline, without replacing captured or current data", () => {
  const day = 86400000,
    minute = 60000,
    start = Date.UTC(2026, 9, 1, 12);
  let now = start;
  const s = new Storage(":memory:", () => now);
  const device = {
      device: "LG001",
      relay: "RLY1",
      ct: "CT1",
      ratedWatts: 30,
      tariff: 8,
    },
    channel = path(device);
  const profile = {
    ...calibrate([1, 1, 1], [25, 25, 25], 0.146),
    fixture: true,
    source: "synthetic-review-fixture",
  };
  const original = "review-reference-2026-01",
    updated = "operator-calibration";
  try {
    s.run(
      "INSERT INTO profiles VALUES(?,?,?)",
      channel,
      original,
      JSON.stringify(profile),
    );
    s.activate(channel, original);
    seedReviewArchive(s, device, 0);
    const oldCount = s.one(
      "SELECT count(*) AS n FROM captures WHERE channel=?",
      channel,
    ).n;
    now = start + 25 * day;
    s.run(
      "INSERT INTO profiles VALUES(?,?,?)",
      channel,
      updated,
      JSON.stringify({ ...calibrate([1, 1, 1], [25, 25, 25], 0.165) }),
    );
    s.activate(channel, updated);
    const changeTime = now;
    const rawTime = now + day;
    // A preserved observation from an existing simulator. It must not be replaced or split.
    s.run(
      "INSERT INTO telemetry(channel,id,time,amps,state) VALUES(?,'preserved',?,.162,'ON')",
      channel,
      rawTime,
    );
    s.run(
      "INSERT INTO captures(channel,id,known,profile) VALUES(?,'preserved',1,?)",
      channel,
      updated,
    );
    now = start + 45 * day;
    seedReviewArchive(s, device, 0);
    const report = electricalHistory(
      s,
      channel,
      reportingRange({ window: "30d" }, now),
    );
    assert.ok(
      report.totals.coveragePercent > 99 &&
        report.totals.coveragePercent <= 100,
    );
    assert.ok(report.rows.every((r) => r.samples > 0));
    assert.equal(
      s.one(
        "SELECT count(*) AS n FROM captures WHERE channel=? AND received<=?",
        channel,
        start,
      ).n,
      oldCount,
    );
    assert.equal(
      s.one(
        "SELECT count(*) AS n FROM captures WHERE channel=? AND received>=? AND profile<>?",
        channel,
        changeTime,
        updated,
      ).n,
      0,
    );
    assert.equal(
      s.one(
        "SELECT count(*) AS n FROM captures WHERE channel=? AND received<? AND profile<>?",
        channel,
        changeTime,
        original,
      ).n,
      0,
    );
    assert.equal(
      s.one("SELECT version FROM active WHERE channel=?", channel).version,
      updated,
    );
    assert.equal(
      s.one("SELECT max(time) AS t FROM telemetry WHERE channel=?", channel).t,
      now - 11 * minute,
    );
    assert.deepEqual(
      Array.from(
        s.all(
          "SELECT id FROM telemetry WHERE channel=? AND time BETWEEN ? AND ?",
          channel,
          rawTime - minute,
          rawTime + minute,
        ),
        (r) => r.id,
      ),
      ["preserved"],
    );
    const count = s.one("SELECT count(*) AS n FROM captures").n;
    seedReviewArchive(s, device, 0);
    assert.equal(s.one("SELECT count(*) AS n FROM captures").n, count);
    now += minute;
    seedReviewArchive(s, device, 0);
    assert.equal(s.one("SELECT count(*) AS n FROM captures").n, count + 1);
    assert.equal(
      s.one(
        "SELECT count(*) AS n FROM profile_changes WHERE channel=?",
        channel,
      ).n,
      2,
    );
  } finally {
    s.close();
  }
});
