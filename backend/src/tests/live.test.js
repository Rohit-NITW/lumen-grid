import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

process.env.DEMO_MODE = "false";
process.env.MODERATOR_EMAIL = "moderator@candela.test";
process.env.ADMIN_EMAIL = "admin@candela.test";
process.env.MODERATOR_PASSWORD = "PrivateTestModerator12";
process.env.ADMIN_PASSWORD = "PrivateTestAdmin12";
const { app } = await import("../app.js");
const { sequelize } = await import("../models/index.js");
const { bootstrapAdmin } = await import("../seeders/admin.js");
const { syncBulb } = await import("../services/firebase.js");
const moderator = request.agent(app),
  admin = request.agent(app);
const inventory = "/api/admin/inventory";
const fixture = {
  "-P7TstRIWh4Sq2A2c19T": {
    current: 0.45,
    deviceId: "LG001",
    simulated: true,
    status: "ON",
    timestamp: 1795814561557,
  },
  "-P7WAcAGxTCUJtqZ6anN": {
    current: 0.45,
    deviceId: "LG001",
    simulated: true,
    status: "ON",
    timestamp: 1795853026002,
  },
};
const devices = { LG001: fixture };
const range = { from: "2026-11-26", to: "2026-11-29" };
let division, connected, waiting;
const read = async (id, query) => {
  if (!devices[id]) return null;
  const entries = Object.entries(devices[id]).sort(([a], [b]) =>
    a.localeCompare(b, "en"),
  );
  return Object.fromEntries(
    query.limitToLast
      ? entries.slice(-1)
      : entries.filter(([k]) => !query.startAt || k >= query.startAt),
  );
};
const connect = (bulb) => syncBulb(bulb, read);
const status = async (bulb) =>
  (await admin.get(`/api/bulbs/${bulb.id}/status`).expect(200)).body.latest;
before(async () => {
  await bootstrapAdmin();
  await bootstrapAdmin();
  await moderator
    .post("/api/auth/moderator-login")
    .send({
      email: process.env.MODERATOR_EMAIL,
      password: process.env.MODERATOR_PASSWORD,
    })
    .expect(200);
  await admin
    .post("/api/auth/login")
    .send({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    })
    .expect(200);
});
after(() => sequelize.close());
it("restricts inventory writes to moderators and enforces exact, globally unique bulb IDs", async () => {
  for (const kind of ["locations", "divisions", "bulbs"]) {
    await admin
      .post(inventory + "/" + kind)
      .send({})
      .expect(403);
    await request(app)
      .post(inventory + "/" + kind)
      .send({})
      .expect(401);
  }
  const site = (
    await moderator
      .post(inventory + "/locations")
      .send({ location_name: "NITW test campus" })
      .expect(201)
  ).body;
  division = (
    await moderator
      .post(inventory + "/divisions")
      .send({ division_name: "Administrative block", location_id: site.id })
      .expect(201)
  ).body;
  const input = {
    division_id: division.id,
    bulb_name: "Test bulb",
    wattage: 40,
  };
  const add = (code, expected) =>
    moderator
      .post(inventory + "/bulbs")
      .send({ ...input, bulb_code: code })
      .expect(expected);
  connected = (await add("LG001", 201)).body;
  waiting = (await add("LG003", 201)).body;
  await add("lg001", 400);
  await add("LG001", 409);
  await request(app)
    .post("/api/auth/login")
    .send({
      email: process.env.MODERATOR_EMAIL,
      password: process.env.MODERATOR_PASSWORD,
    })
    .expect(403);
});
it("shows the hardware current and simulated flag and leaves missing data null throughout the live APIs", async () => {
  await connect(connected);
  await connect(waiting);
  const live = await status(connected);
  assert.equal(live.status, "ON");
  assert.equal(live.amps, 0.45);
  assert.equal(live.simulated, true);
  assert.equal(live.recorded_at, new Date(1795853026002).toISOString());
  assert.equal(live.total_cost, null);
  assert.equal(await status(waiting), null);
  const list = (
    await admin
      .get(`/api/divisions/${division.id}/bulbs/40`)
      .query(range)
      .expect(200)
  ).body.data;
  assert.equal(list.length, 2);
  assert.equal(list[0].reading.amps, 0.45);
  for (const key of [
    "reading",
    "status",
    "units_consumed",
    "total_cost",
    "last_updated",
  ])
    assert.equal(list[1][key], null, key);
  const history = (
    await admin
      .get(`/api/bulbs/${connected.id}/energy`)
      .query(range)
      .expect(200)
  ).body;
  assert.equal(history.pagination.total, 2);
  assert.equal(history.data[0].reading.amps, 0.45);
  assert.equal(history.data[0].energy_consumed, null);
  const analytics = (
    await admin
      .get("/api/analytics/consumption")
      .query({ ...range, division_id: division.id })
      .expect(200)
  ).body;
  assert.equal(analytics.summary.bulbs_unknown, 1);
  assert.equal(analytics.summary.bulbs_on, 1);
  assert.equal(analytics.summary.units_consumed, null);
  assert(analytics.daily.every((row) => row.units_consumed === null));
});
it("picks up a newly reporting bulb, preserves zero and hides readings after removal or an ID mismatch", async () => {
  devices.LG003 = {
    first: {
      ...Object.values(fixture)[0],
      deviceId: "LG003",
      current: 0,
      status: "OFF",
      interval_kwh: 0.25,
    },
  };
  await connect(waiting);
  await connect(waiting);
  assert.equal((await status(waiting)).amps, 0);
  assert.equal((await status(waiting)).status, "OFF");
  const getRows = async () =>
    (
      await admin
        .get(`/api/divisions/${division.id}/bulbs`)
        .query({ ...range, search: "LG003" })
        .expect(200)
    ).body.data;
  assert.equal((await getRows())[0].units_consumed, 0.25);
  devices.LG003.first.deviceId = "LG001";
  await connect(waiting);
  assert.equal(await status(waiting), null);
  delete devices.LG003;
  await connect(waiting);
  assert.equal((await getRows())[0].units_consumed, null);
});

it("estimates 5.1 seconds of ON time across IST midnight and excludes a long ON gap", async () => {
  const midnight = Date.parse("2026-11-29T00:00:00+05:30");
  const samples = [[-2000, "ON"], [400, "ON"], [3100, "OFF"], [50000, "ON"], [90000, "ON"]];
  const bulb = (await moderator.post(inventory + "/bulbs").send({
    division_id: division.id, bulb_name: "Timing fixture", bulb_code: "LG004", wattage: 30,
  }).expect(201)).body;
  devices.LG004 = Object.fromEntries(samples.map(([ms, status], index) => [
    "sample" + index, { deviceId: "LG004", timestamp: midnight + ms, status },
  ]));
  await connect(bulb);
  for (const [day, seconds] of [["2026-11-28", 2], ["2026-11-29", 3.1]]) {
    const result = await admin.get(`/api/divisions/${division.id}/bulbs`)
      .query({ from: day, to: day, search: "LG004" }).expect(200);
    assert.ok(Math.abs(result.body.data[0].units_consumed - 30 * seconds / 3600000) < 1e-12);
  }
});

it("recovers a delayed ON event, pairs by gateway time and prices the interval once", async () => {
  const bulb = (await moderator.post(inventory + "/bulbs").send({
    division_id: division.id, bulb_name: "Paired gateway", bulb_code: "LG005", wattage: 30,
  }).expect(201)).body;
  const start = Date.parse("2026-11-28T23:30:00+05:30");
  const record = (seq, elapsed, status) => ({
    deviceId: "LG005", status, previousStatus: status === "ON" ? "OFF" : "ON",
    eventTimeKnown: true, eventSequence: seq, sampleUptimeMs: 5000 + elapsed,
    eventTimestamp: start + elapsed, timestamp: start + 86400000, simulated: true,
  });
  const records = devices.LG005 = { "s19c-fe513ddf-10": record(10, 3600000, "OFF") };
  await connect(bulb);
  records["s19c-fe513ddf-9"] = record(9, 0, "ON");
  records["s19c-fe513ddf-11"] = record(11, 4000000, "ON");
  records["s19c-fe513ddf-12"] = { ...record(12, 4100000, "OFF"), sampleUptimeMs: 0 };
  await connect(bulb);
  await connect(bulb);
  for (const day of ["2026-11-28", "2026-11-29"]) {
    const result = await admin.get(`/api/divisions/${division.id}/bulbs`)
      .query({ from: day, to: day, search: "LG005" }).expect(200);
    const row = result.body.data[0];
    assert.equal(Number(row.units_consumed), 0.015);
    assert.ok(Number(row.total_cost) > 0);
  }
});

it("clips paired device energy at CT cutover, splits CT at IST midnight and preserves the separate device history", async () => {
  const { Storage } = await import("../../../stage2/Backend/storage.mjs");
  const { setStage2Storage } = await import("../services/stage2-store.js");
  const { calibrate } = await import("../../../stage2/Backend/signal.mjs");
  const midnight = Date.parse("2026-11-24T00:00:00+05:30");
  const channel = {device:"LG001",relay:"RLY1",ct:"CT1",ratedWatts:40,tariff:8};
  const name = "LG001/RLY1/CT1";
  const store = new Storage(":memory:",()=>midnight+300000);
  const query = date=>({from:date,to:date,division_id:division.id});
  // This event pair straddles both the source handoff and local midnight.
  for(const [seq,delta,status] of [[1,-120000,"ON"],[2,120000,"OFF"]]) {
    fixture["s19c-acde1234-"+seq]={deviceId:"LG001",status,simulated:true,
      timestamp:midnight+delta,eventTimestamp:midnight+delta, eventSequence:seq,
      eventTimeKnown:true,sampleUptimeMs:delta+121000,previousStatus:status==="ON"?"OFF":"ON"};
  }
  await connect(connected);
  const base = "/api/analytics/consumption";
  const beforeCutover = (await admin.get(base).query(query("2026-11-24")).expect(200)).body;
  assert.ok(Math.abs(beforeCutover.daily[0].units_consumed-40*120/3600000)<1e-10);
  try {
    const profile=calibrate([1,1.1,1],[19,18.7,19],null);
    store.run("INSERT INTO profiles VALUES(?,?,?)",name,"profile",JSON.stringify(profile));
    store.run("INSERT INTO active VALUES(?,?)",name,"profile");
    store.run("INSERT INTO profile_changes VALUES(?,?,?)",name,midnight-200000,"profile");
    const boot="00000001-bbbb2211";
    for(const [seq,delta,amp] of [[1,-10000,28],[2,20000,1],[3,150000,1]]){
      store.ingest(channel,{deviceId:"LG001",relayId:"RLY1",ctId:"CT1",bootId:boot,
        sequence:seq,batchId:boot+"-"+seq.toString(16).padStart(8,"0"),timeKnown:true,
        uptimeMs:delta+120000,output:"DISABLED",sampleRateHz:2000,adcBits:12,sampleCount:400,
        timestamp:midnight+delta,samples:Array.from({length:400},(_,i)=>2048+Math.round(amp*Math.sin(Math.PI*i/20)))});
    }
    setStage2Storage(store);
    for(const [day,seconds] of [["2026-11-23",120],["2026-11-24",20]]){
      const body=(await admin.get(base).query(query(day)).expect(200)).body;
      const expected = 40*seconds/3600000;
      assert.ok(Math.abs(body.daily[0].units_consumed-expected)<1e-10, day+" daily energy");
      assert.ok(Math.abs(body.summary.units_consumed-expected)<1e-10, day+" summary energy");
      assert.equal(body.daily[0].total_cost,Math.round(expected*body.rate.unit_cost*100)/100);
    }
    const gap=(await admin.get(base).query(query("2026-11-25")).expect(200)).body;
    assert.equal(gap.daily[0].units_consumed,null);
    const list=(await admin.get(`/api/divisions/${division.id}/bulbs`).query({...query("2026-11-24"),search:"LG001"}).expect(200)).body;
    assert.equal(list.data[0].reading.source,"CT");
    assert.equal(list.data[0].reading.status,"OFF");
    assert.equal(list.data[0].reading.amps,null);
    const archive=(await admin.get(`/api/bulbs/${connected.id}/energy`).query(query("2026-11-24")).expect(200)).body;
    assert.ok(archive.data.some(row=>row.reading.event?.sequence===2));
  } finally {
    setStage2Storage(null); store.close();
  }
});
