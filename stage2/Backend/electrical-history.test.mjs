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
    assert.equal(r.rows[5].faults, null);
    assert.equal(r.rows[4].faults, 0);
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

import { aggregateCircuits } from "./electrical-buckets.mjs";
import { meterObservation } from "./circuit-meter.mjs";
test("distinct circuits, sparse voltage, standby energy, tariffs and missing coverage remain distinguishable at fleet scope", () => {
  const s = new Storage(":memory:", Date.now, { source: "simulation" }),
    start = 1000000;
  try {
    const groups = [
      { id: 1, device_id: "D", relay_key: "R1", ct_key: "C1" },
      { id: 2, device_id: "D", relay_key: "R2", ct_key: "C2" },
      { id: 3, device_id: "D", relay_key: "R3", ct_key: null },
    ];
    function capture(channel, id, time, state, amps) {
      s.run(
        "INSERT INTO telemetry(channel,id,time,amps,state) VALUES(?,?,?,?,?)",
        channel,
        id,
        time,
        amps,
        state,
      );
      s.run(
        "INSERT INTO captures(channel,id,known,watts,boot,tariff) VALUES(?,?,1,NULL,'boot',8)",
        channel,
        id,
      );
    }
    for (const [channel, state, watts] of [
      ["D/R1/C1", "ON", 120],
      ["D/R2/C2", "OFF", 2],
    ]) {
      capture(channel, "a", start - 5000, state, 0.5);
      capture(channel, "b", start + 55000, state, 0.5);
      meterObservation(s, channel, "a", start - 5000, {
        volts: 228,
        watts,
        source: "simulated-meter",
      });
      meterObservation(
        s,
        channel,
        "b",
        start + 55000,
        channel.endsWith("C1")
          ? { volts: 230, watts, source: "simulated-meter" }
          : { volts: 240, source: "configured" },
      );
      s.reconcile(channel, "b");
    }
    const r = aggregateCircuits(s, groups, {
      start,
      end: start + 120000,
      step: 60000,
    });
    assert.equal(r.scope.independentCount, 2);
    assert.equal(r.totals.monitoredCircuits, 2);
    assert.equal(r.rows[0].volts, 230);
    assert.equal(r.rows[0].meterWatts, 120);
    assert.equal(r.rows[1].volts, null);
    assert.equal(r.circuits[2].kwh, null);
    assert.ok(Math.abs(r.totals.kwh - (122 * 55000) / 3600000000) < 1e-12);
    assert.equal(r.totals.onHours, 55000 / 3600000);
    assert.equal(r.totals.coveragePercent, (110000 * 100) / 360000);
    assert.deepEqual(r.totals.methods, ["simulated-meter"]);
    s.run("UPDATE intervals SET cost=NULL WHERE channel='D/R2/C2'");
    assert.equal(
      aggregateCircuits(s, groups, { start, end: start + 120000, step: 60000 })
        .totals.cost,
      null,
    );
    assert.throws(() =>
      meterObservation(s, "X", "a", start, {
        volts: 230,
        source: "verified-meter",
      }),
    );
  } finally {
    s.close();
  }
});
