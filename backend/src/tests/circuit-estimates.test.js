import test from "node:test";
import assert from "node:assert/strict";
import { groupLoad } from "../services/circuit-estimate.js";
import { circuitPower } from "../../../stage2/Backend/circuit-meter.mjs";
const bulbs = Array.from({ length: 10 }, (_, i) => ({
  id: i + 1,
  bulb_type: "LED",
  wattage: 30,
}));
const group = { version: 4, tolerance_pct: 10 };
const profile = {
  referenceAmps: 1.46,
  source: "simulated",
  profileVersion: "good",
  groupVersion: 4,
  completedAt: 50,
  amperesPerCount: 0.003,
  context: { bulbs, referenceVoltage: 230 },
  statistics: { quality: "High separation", onRange: 1, offRange: 0.5 },
};
const samples = [30000, 45000, 60000].map((time) => ({
  time,
  volts: 229.9,
  boot: "gateway",
  profile: "good",
  known: 1,
  intended: "ON",
  stable: 1,
  source: "simulated-meter",
  amps: 1.168,
}));
const evidence = { samples, now: 61000, online: true, expectOn: true };
test("a persistent 20% reduction across ten comparable lights estimates eight working without altering the 146 mA reference", () => {
  const r = groupLoad(group, bulbs, 1.168, profile, evidence);
  assert.equal(r.calibratedAverage, 0.146);
  assert.equal(r.estimatedOperating, 8);
  assert.equal(r.estimatedFailed, 2);
  assert.ok(Math.abs(r.reductionPercent - 20) < 1e-8);
});
test("partial counts require recent steady ON signals, matched mapping, useful resolution, stable voltage and equal loads", () => {
  for (const obs of [
    { online: false },
    { expectOn: false },
    { suspended: true },
    { now: 151001 },
    { samples: samples.slice(1) },
    { samples: samples.map((s) => ({ ...s, volts: 202 })) },
    { samples: samples.map((s) => ({ ...s, stable: 0 })) },
    { samples: [samples[0], samples[0], samples[1]] },
    { lastChange: 30000 },
  ])
    assert.equal(
      groupLoad(group, bulbs, 1.168, profile, { ...evidence, ...obs })
        .estimatedFailed,
      null,
    );
  assert.equal(
    groupLoad(
      group,
      [...bulbs.slice(1), { wattage: 30, bulb_type: "Sodium" }],
      1.168,
      profile,
      evidence,
    ).calibratedAverage,
    null,
  );
  assert.equal(
    groupLoad(
      group,
      bulbs,
      1.168,
      { ...profile, amperesPerCount: 0.5 },
      evidence,
    ).estimatedFailed,
    null,
  );
  assert.equal(
    groupLoad(
      { ...group, sensor_shared: true },
      bulbs,
      1.168,
      profile,
      evidence,
    ).actualAmps,
    null,
  );
  assert.equal(
    groupLoad({ ...group, version: 5 }, bulbs, 1.168, profile, evidence)
      .calibratedAverage,
    null,
  );
  assert.equal(
    groupLoad(
      group,
      bulbs,
      1.168,
      { ...profile, source: "operator-observed" },
      evidence,
    ).estimatedFailed,
    null,
  );
});
test("apparent power never implies active watts or unity PF, and the reference voltage remains a historical reading", () => {
  const noPf = circuitPower(
    1.46,
    null,
    { supply_voltage: 230 },
    { context: { referenceVoltage: 228, voltageAt: 100 } },
  );
  assert.equal(noPf.apparentVA, 335.8);
  assert.equal(noPf.activeWatts, null);
  assert.equal(noPf.manualVolts, 228);
  assert.equal(noPf.voltageSource, "configured");
  const r = circuitPower(
    2,
    null,
    { supply_voltage: 230, power_factor: 0.8 },
    {},
  );
  assert.equal(r.activeWatts, 368);
  assert.equal(r.powerSource, "estimated");
  assert.equal(
    circuitPower(
      2,
      { source: "verified-meter", volts: 225, watts: 340, time: 101 },
      {},
      {},
    ).activeWatts,
    340,
  );
});
