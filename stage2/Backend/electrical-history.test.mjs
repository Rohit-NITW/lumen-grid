import test from "node:test";
import assert from "node:assert/strict";
import { Storage } from "./storage.mjs";
import { reportingRange, electricalHistory } from "./electrical-history.mjs";
test("electrical report splits a covered ON interval at both period edges and preserves missing days", () => {
  const s = new Storage(":memory:"),
    t = Date.UTC(2026, 0, 4, 18, 30),
    k = "LG001/RLY1/CT1";
  try {
    for (const [id, at, a] of [
      ["a", t - 30000, 0.15],
      ["b", t + 30000, 0.1],
      ["c", t + 900000, 0.09],
    ]) {
      s.run(
        "INSERT INTO telemetry(channel,id,time,amps,state) VALUES (?,?,?,?,?)",
        k,
        id,
        at,
        a,
        "ON",
      );
      s.run("INSERT INTO captures(channel,id,known) VALUES (?,?,1)", k, id);
    }
    s.run(
      "INSERT INTO intervals(channel,id,time,kwh,cost) VALUES (?,?,?,?,?)",
      k,
      "b",
      t + 30000,
      0.0005,
      0.004,
    );
    const r = electricalHistory(s, k, {
      start: t - 10000,
      end: t + 50000,
      step: 10000,
    });
    assert.equal(r.rows.length, 6);
    assert.equal(r.totals.coverage, 40000);
    assert.ok(Math.abs(r.totals.kwh - (0.0005 * 2) / 3) < 1e-12);
    assert.equal(r.rows[4].kwh, null);
    assert.equal(r.rows[4].min, 0.1);
    assert.equal(
      electricalHistory(s, k, { start: t + 2e5, end: t + 3e5, step: 1e5 })
        .totals.kwh,
      null,
    );
    for (const days of [7, 30]) {
      const range = reportingRange({ days }, t + 30000);
      assert.equal(Math.ceil((range.end - range.start) / range.step), days);
    }
    assert.throws(() => reportingRange({ from: 1, to: 0 }));
  } finally {
    s.close();
  }
});
