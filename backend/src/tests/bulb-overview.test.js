import { test } from "node:test";
import assert from "node:assert/strict";
import { combineBin, reportBins } from "../services/bulb-overview.js";
test("current group installed watts allocate energy without inventing individual electrical measurements", () => {
  const ct = {
    kwh: 0.04,
    coverageMs: 2400000,
    watts: 60,
    measured: 2,
    amps: 0.5,
    max: 0.7,
    onHours: 1,
    samples: 2,
  };
  const r = combineBin({}, {}, ct, 0.25, true, 8);
  assert.equal(r.kwh, 0.01);
  assert.equal(r.cost, 0.08);
  assert.equal(r.estimatedWatts, 15);
  assert.equal(r.metered, null);
  assert.equal(r.amps, null);
  assert.equal(r.peak, null);
  assert.equal(r.hours, null);
  assert.equal(r.groupHours, 1);
  assert.equal(r.groupAmps, 0.5);
});
test("no readings stay missing and known zero survives; meter and status-based increments remain distinguishable", () => {
  const absent = combineBin({}, {}, null, null, false, 8);
  assert.equal(absent.kwh, null);
  assert.equal(absent.hours, null);
  assert.equal(absent.cost, null);
  const zero = combineBin(
    {},
    { metered_kwh: 0, amp_n: 1, amp_sum: 0, peak: 0 },
    null,
    null,
    false,
    8,
  );
  assert.equal(zero.metered, 0);
  assert.equal(zero.amps, 0);
  assert.equal(zero.estimated, null);
  const both = combineBin({}, { metered_kwh: 3 }, { kwh: 2 }, 1, false, 8);
  assert.equal(both.kwh, 5);
  assert.equal(both.metered, 3);
  assert.equal(both.estimated, 2);
});
test("weekly and monthly graph buckets clip at India-local boundaries", () => {
  const t = (s) => Date.parse(s + "+05:30"),
    a = t("2026-11-29T14:30:00"),
    b = t("2026-12-02T04:00:00");
  assert.deepEqual(
    reportBins(a, b, 1000, "weekly").map((r) => r.end),
    [t("2026-11-30T00:00:00"), b],
  );
  assert.deepEqual(
    reportBins(a, b, 1000, "monthly").map((r) => r.end),
    [t("2026-12-01T00:00:00"), b],
  );
});
