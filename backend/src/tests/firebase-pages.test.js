import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { Bulb, Division, Location, sequelize } from "../models/index.js";
import { syncBulbPage } from "../services/firebase.js";

let site, ward;
const start = 1800000000000;
before(async () => {
  site = await Location.create({
    location_name: "Firebase paging test",
    created_at: new Date(),
  });
  ward = await Division.create({
    location_id: site.id,
    division_name: "Reconciliation fixture",
  });
});
after(async () => {
  if (ward) {
    await Bulb.destroy({ where: { division_id: ward.id } });
    await ward.destroy();
  }
  if (site) await site.destroy();
  await sequelize.close();
});
async function create(code) {
  return Bulb.create({
    bulb_code: code,
    bulb_name: code,
    wattage: 30,
    division_id: ward.id,
    installation_date: "2026-12-01",
  });
}
function sample(code, time) {
  return { deviceId: code, status: "ON", current: 0.13, timestamp: time };
}
const keys = (n) => "k" + String(n).padStart(4, "0");
function source(code, records) {
  const queries = [];
  let indexed = true;
  async function read(id, q) {
    assert.equal(id, code);
    queries.push(q);
    assert.ok(
      q.limitToFirst === 251 || q.limitToLast === 8,
      "every request must use a bounded window",
    );
    if (q.orderBy === "timestamp" && !indexed)
      throw Object.assign(Error("unindexed timestamp"), { httpStatus: 400 });
    const rows = Object.entries(records)
      .filter(([k]) => !q.startAt || k >= q.startAt)
      .sort(
        ([a, x], [b, y]) =>
          (q.orderBy === "timestamp" ? x.timestamp - y.timestamp : 0) ||
          (a < b ? -1 : 1),
      );
    const selected = q.limitToLast
      ? rows.slice(-q.limitToLast)
      : rows.slice(0, q.limitToFirst);
    return selected.length ? Object.fromEntries(selected.reverse()) : null;
  }
  return {
    read,
    queries,
    setIndex(v) {
      indexed = v;
    },
  };
}
async function state(id) {
  const [[data]] = await sequelize.query(
    "SELECT b.id,b.hardware_id,d.latest,d.cursor_key,(SELECT count(*)::int FROM firebase_samples s WHERE s.bulb_id=b.id) AS count FROM bulbs b LEFT JOIN firebase_devices d ON b.id=d.bulb_id WHERE b.id=$1",
    { bind: [id] },
  );
  return data;
}
async function tick(bulb, feed, now) {
  await syncBulbPage(await state(bulb.id), feed.read, now);
  return state(bulb.id);
}
test("bounded pages resume after restart, catch a late old key on the next sweep, and never count replays twice", async () => {
  const id = "LG998001",
    bulb = await create(id);
  const records = Object.fromEntries(
    Array.from({ length: 504 }, (_, i) => [keys(i + 1), sample(id, start + i)]),
  );
  const feed = source(id, records);
  let s = await tick(bulb, feed, start);
  assert.equal(s.count, 259);
  assert.equal(JSON.parse(s.cursor_key).after, keys(251));
  assert.equal(s.latest.recorded_at, new Date(start + 503).toISOString());
  const lateKey = keys(10) + "a";
  records[lateKey] = sample(id, start - 61000);
  await tick(bulb, feed, start + 15000);
  s = await tick(bulb, feed, start + 30000);
  assert.equal(s.count, 504);
  assert.equal(JSON.parse(s.cursor_key).nextSweep, start + 330000);
  // A newly uploaded high-timestamp record at a lexically old key reaches the tail immediately.
  records[keys(10) + "b"] = sample(id, start + 31000);
  s = await tick(bulb, feed, start + 45000);
  assert.equal(s.count, 505);
  assert.equal(s.latest.recorded_at, new Date(start + 31000).toISOString());
  assert.equal(feed.queries.filter((q) => q.limitToFirst).length, 3);
  for (const t of [330000, 345000, 360000, 660000, 675000, 690000])
    s = await tick(bulb, feed, start + t);
  assert.equal(s.count, 506);
  const [[late]] = await sequelize.query(
    "SELECT reading FROM firebase_samples WHERE bulb_id=$1 AND sample_key=$2",
    { bind: [bulb.id, lateKey] },
  );
  assert.equal(late.reading.recorded_at, new Date(start - 61000).toISOString());
});
test("an absent feed clears current status, keeps history, retries index failures after cooldown, and resumes on reappearance", async () => {
  const id = "LG998002",
    bulb = await create(id),
    records = {};
  const feed = source(id, records);
  feed.setIndex(false);
  // Simulate an old installation containing a primitive JSON cursor.
  await sequelize.query(
    "INSERT INTO firebase_devices (bulb_id,latest,cursor_key,checked_at,available) VALUES($1,null,$2,now(),true)",
    { bind: [bulb.id, JSON.stringify("legacy-key")] },
  );
  let s = await tick(bulb, feed, start);
  assert.equal(s.latest, null);
  assert.equal(JSON.parse(s.cursor_key).retryIndex, start + 3600000);
  records.sample = sample(id, start + 3000);
  s = await tick(bulb, feed, start + 15000);
  assert.equal(s.count, 1);
  assert.equal(s.latest.amps, 0.13);
  delete records.sample;
  s = await tick(bulb, feed, start + 30000);
  assert.equal(s.count, 1);
  assert.equal(s.latest, null);
  await tick(bulb, feed, start + 45000);
  assert.equal(feed.queries.filter((q) => q.orderBy === "timestamp").length, 1);
  feed.setIndex(true);
  records.back = { ...sample(id, start + 3600000), status: "OFF", current: 0 };
  s = await tick(bulb, feed, start + 3600001);
  assert.equal(s.count, 2);
  assert.equal(s.latest.amps, 0);
  assert.equal(s.latest.status, "OFF");
  assert.equal(feed.queries.filter((q) => q.orderBy === "timestamp").length, 2);
  assert.ok(
    feed.queries.filter((q) => q.orderBy === "$key" && q.limitToLast === 8)
      .length >= 4,
  );
});
test("null array positions are excluded from the Firebase child count when closing a reconciliation page", async () => {
  const id = "LG998003",
    bulb = await create(id);
  const row = sample(id, start),
    page = Array(260).fill(null);
  // Firebase can return sparse numeric children as an array when more than half are present.
  for (let i = 100; i < 260; i++) page[i] = row;
  const result = await tick(
    bulb,
    { read: async (_id, q) => (q.limitToLast ? { 259: row } : page) },
    start,
  );
  assert.equal(result.count, 160);
  assert.equal(JSON.parse(result.cursor_key).nextSweep, start + 300000);
});
