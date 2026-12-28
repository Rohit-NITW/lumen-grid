import test from "node:test";
import assert from "node:assert/strict";
import {
  dayAt,
  instant,
  fixed,
  windows,
  solarDay,
  calendar,
  layer,
  scheduleSchema,
} from "../services/automation-time.js";
const india = { timezone: "Asia/Kolkata", latitude: 17.98, longitude: 79.53 };
const t = (date, m) => instant(date, m, india.timezone);
test("one-minute clock handles and multiple cross-midnight windows", () => {
  const day = "2026-12-28",
    base = t(day, 0),
    on = t(day, 19 * 60 + 46),
    off = t(day, 19 * 60 + 49);
  const { spans } = windows(
    { intervals: [fixed(1186, 1189), fixed(22 * 60, 6 * 60)] },
    india,
    {},
    base,
    base + 86400000,
  );
  assert.deepEqual(spans, [
    [base, t(day, 360)],
    [on, off],
    [t(day, 1320), base + 86400000],
  ]);
  assert.equal((((off - on) / 3600000) * 30) / 1000, 0.0015);
  assert.throws(
    () =>
      windows(
        { intervals: [fixed(100, 200), fixed(150, 180)] },
        india,
        {},
        base,
        base + 86400000,
      ),
    /Overlapping/,
  );
});
test("DST ambiguous and skipped wall clock times; dated weekly intervals", () => {
  assert.equal(instant("2026-03-08", 150, "America/New_York"), null);
  assert.equal(
    new Date(instant("2026-11-01", 90, "America/New_York")).toISOString(),
    "2026-11-01T05:30:00.000Z",
  );
  const rule = {
    ...fixed(600, 720, [1]),
    from: "2026-12-28",
    to: "2026-12-28",
  };
  assert.equal(
    windows(
      { intervals: [rule] },
      india,
      {},
      t("2026-12-26", 0),
      t("2027-01-05", 0),
    ).spans.length,
    1,
  );
});
test("365-day solar calendar, polar night, site corrections, and sunset offsets", () => {
  const days = calendar("2026-01-01", 365, india, {});
  assert.equal(days.length, 365);
  assert.equal(days.at(-1).day, "2026-12-31");
  assert.ok(
    days[0].sunrise > 360 &&
      days[0].sunrise < 450 &&
      days[0].sunset > 1000 &&
      days[0].sunset < 1150,
  );
  assert.equal(
    solarDay("2026-12-21", { timezone: "UTC", latitude: 89, longitude: 0 })
      .sunrise,
    null,
  );
  const day = "2026-06-11",
    manual = { [day]: { sunrise: 330, sunset: 1110, source: "operator" } };
  const i = {
    ...fixed(0, 0),
    start: { basis: "sunset", minute: 0, offset: -15 },
    end: { basis: "sunset", minute: 0, offset: 45 },
  };
  assert.deepEqual(
    windows({ intervals: [i] }, india, manual, t(day, 0), t(day, 1439)).spans,
    [[t(day, 1095), t(day, 1155)]],
  );
  assert.equal(dayAt(t(day, 10), "Asia/Kolkata"), day);
});
test("overrides resume current schedule at expiry, maintenance always suppresses ON", () => {
  assert.deepEqual(
    layer([[200, 300]], 0, 400, [{ start: 105, end: 210, state: "ON" }], false),
    [[105, 300]],
  );
  assert.deepEqual(
    layer(
      [[200, 300]],
      0,
      400,
      [
        { start: 205, end: 220, state: "OFF" },
        { start: 100, end: 280, state: "ON" },
      ],
      false,
    ),
    [
      [100, 205],
      [220, 300],
    ],
  );
  assert.deepEqual(
    layer([[200, 300]], 0, 400, [{ start: 105, end: 210, state: "ON" }], true),
    [],
  );
  assert.throws(() =>
    scheduleSchema.parse({
      intervals: [{ ...fixed(1, 23), from: "2026-02-30" }],
    }),
  );
});
