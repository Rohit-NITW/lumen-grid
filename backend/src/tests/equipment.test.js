import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import jwt from "jsonwebtoken";
import { workspaceRouter } from "../routes/workspace.js";
import { inventoryRouter } from "../routes/inventory.js";
import { adminRouter } from "../routes/admin.js";
import { createStage2 } from "../routes/stage2.js";
import { Storage } from "../../../stage2/Backend/storage.mjs";
import { equipmentRouter } from "../routes/equipment.js";
import { errorHandler } from "../middleware/errors.js";
import { resolveGroup } from "../services/equipment.js";
import { sequelize, User, Location, Division, Bulb } from "../models/index.js";
import { syncBulb } from "../services/firebase.js";
const app = express();
app.use(cookieParser(), express.json());
app.use("/equipment", equipmentRouter);
app.use("/admin", adminRouter);
app.use("/legacy-inventory", inventoryRouter);
app.use("/workspace", workspaceRouter);
const accessStore = new Storage(":memory:");
let testCommands = 0;
const fixtureChannel = {
  device: "LG001",
  ct: "CT1",
  relay: "RLY1",
  ratedWatts: 30,
};
app.use(
  "/switch-test",
  createStage2({
    storage: accessStore,
    operators: new Map([["equipmentadmin@candela.test", "access-test-uid"]]),
    findChannel: async () => ({
      channel: fixtureChannel,
      bulb: { wattage: 30 },
    }),
    io: {
      authorized: async (_channel, uid) => uid === "access-test-uid",
      status: async () => ({
        health: { mode: "TEST", output: "DISABLED" },
        gateway: {
          mode: "TEST",
          output: "DISABLED",
          online: true,
          pending: false,
        },
      }),
      issue: async () => {
        testCommands++;
        return "test-receipt";
      },
    },
  }).router,
);
app.use(errorHandler);
const client = request(app);
let div, view, owner;
const call = (method, path, body, token = owner) => {
  const r = client[method]("/equipment" + path).set(
    "Cookie",
    "candela_session=" + token,
  );
  return body ? r.send(body) : r;
};
async function token(role) {
  const u = await User.create({
    full_name: "Equipment test " + role,
    email: "equipment" + role.toLowerCase() + "@candela.test",
    password_hash: "fixture-no-login",
    designation: "testing",
    contact_number: "1234567890",
    role,
    approval_status: "APPROVED",
  });
  return jwt.sign({ sub: u.id }, process.env.JWT_SECRET, {
    issuer: "candela-technologies",
    audience: "candela-technologies-app",
    expiresIn: "10m",
  });
}
before(async () => {
  owner = await token("MODERATOR");
  view = await token("ADMIN");
  const l = await Location.create({
    location_name: "Equipment isolated site",
    created_at: new Date(),
  });
  div = await Division.create({
    division_name: "East mast",
    location_id: l.id,
  });
});
after(async () => {
  accessStore.close();
  if (div)
    await sequelize.transaction(async (transaction) => {
      const opt = { bind: [div.id], transaction };
      // Remove only the isolated fixture rows so legacy aggregate tests see their original seed.
      await sequelize.query(
        "DELETE FROM equipment_activity WHERE actor_id IN(SELECT id FROM users WHERE email IN ('equipmentmoderator@candela.test','equipmentadmin@candela.test'))",
        { transaction },
      );
      await sequelize.query(
        "DELETE FROM access_changes WHERE account_id IN (SELECT id FROM users WHERE email='equipmentadmin@candela.test')",
        { transaction },
      );
      await sequelize.query("DELETE FROM bulbs WHERE division_id=$1", opt);
      await sequelize.query(
        "DELETE FROM equipment_relays WHERE division_id=$1",
        opt,
      );
      await sequelize.query(
        "DELETE FROM equipment_controllers WHERE division_id=$1",
        opt,
      );
      await sequelize.query("DELETE FROM divisions WHERE id=$1", opt);
      await sequelize.query("DELETE FROM locations WHERE id=$1", {
        bind: [div.location_id],
        transaction,
      });
      await sequelize.query(
        "DELETE FROM electricity_rates WHERE updated_by IN (SELECT id FROM users WHERE email='equipmentmoderator@candela.test')",
        { transaction },
      );
      await sequelize.query(
        "DELETE FROM users WHERE email IN ('equipmentmoderator@candela.test','equipmentadmin@candela.test')",
        { transaction },
      );
    });
  await sequelize.close();
});
const bulb = (code) => ({
  bulb_code: code,
  bulb_name: code,
  wattage: 30,
  expected_current: 1,
});
const ctrl = (n, code) => ({
  device_id: code,
  name: "East",
  division_id: div.id,
  kind: "High-mast",
  communication: "4G",
  ct_count: n,
  supported_relay_count: n,
  supported_ct_count: n,
  capabilities_verified: true,
  capabilities: ["Current"],
  relays: Array.from({ length: n }, (_, i) => ({
    name: "Head " + i,
    ct_key: "CT" + (i + 1),
  })),
});
async function getRows() {
  return (
    await call("get", "/bulbs?limit=200&location_id=" + div.location_id).expect(
      200,
    )
  ).body.rows;
}
const item = (r) => ({ id: r.id, revision: r.revision });
test("controller wizard persists drafts, atomically saves 4 and 10 mapped relays and rejects invalid sensor pairs", async () => {
  await call("put", "/draft", {
    step: 4,
    form: { device_id: "MST401" },
  }).expect(204);
  assert.equal((await call("get", "/draft").expect(200)).body.body.step, 4);
  const four = ctrl(4, "MST401"),
    ten = ctrl(10, "MST402");
  await call("post", "/controllers", four, view).expect(403);
  const unverified = structuredClone(four);
  delete unverified.capabilities_verified;
  await call("post", "/controllers", unverified).expect(400);
  delete unverified.supported_relay_count;
  delete unverified.supported_ct_count;
  await call("post", "/controllers", unverified).expect(400);
  const invalid = structuredClone(four);
  invalid.relays[2].ct_key = "CT1";
  await call("post", "/controllers", invalid).expect(400);
  await call("post", "/controllers", four).expect(201);
  await call("post", "/controllers", ten).expect(201);
  assert.equal((await call("get", "/draft")).body.body, null);
  const data = (await call("get", "/")).body;
  assert.equal(data.groups.filter((x) => x.device_id === "MST401").length, 4);
  assert.equal(data.groups.filter((x) => x.device_id === "MST402").length, 10);
  const original = [
    process.env.STAGE2_ENABLED,
    process.env.STAGE2_EXTRA_CHANNELS,
  ];
  try {
    process.env.STAGE2_ENABLED = "true";
    process.env.STAGE2_EXTRA_CHANNELS = JSON.stringify([
      { device: "MST401", relay: "RLY2", ct: "CT2" },
    ]);
    await call("get", "/connection?device_id=MST401")
      .expect(307)
      .expect("Location", "/api/stage2/channels/MST401/RLY2/CT2");
    const unsupported = await call(
      "get",
      "/connection?device_id=MST402",
    ).expect(200);
    assert.equal(unsupported.body.online, null);
  } finally {
    ["STAGE2_ENABLED", "STAGE2_EXTRA_CHANNELS"].forEach((key, i) => {
      if (original[i] === undefined) delete process.env[key];
      else process.env[key] = original[i];
    });
  }
});
test("single and bulk addition, duplicate rollback, move, edit, stale revision, archive and restore update group totals once", async () => {
  const a = (await resolveGroup("MST401", "RLY1")).group,
    b = (await resolveGroup("MST402", "RLY2")).group;
  await call("post", "/groups/" + a.id + "/bulbs", {
    bulbs: [bulb("EQ001")],
  }).expect(201);
  await call("post", "/groups/" + a.id + "/bulbs", {
    bulbs: [2, 3, 4, 5, 6].map((n) => bulb("EQ00" + n)),
  }).expect(201);
  const suggestion = (await call("get", "/suggest?prefix=EQ&count=2")).body
    .codes;
  assert.deepEqual(suggestion, ["EQ007", "EQ008"]);
  await call("post", "/groups/" + a.id + "/bulbs", {
    bulbs: suggestion.map(bulb),
  }).expect(201);
  await call("post", "/groups/" + a.id + "/bulbs", {
    bulbs: [bulb("WILLROLLBACK"), bulb("EQ003")],
  }).expect(409);
  let snapshot = await resolveGroup("MST401", "RLY1");
  assert.equal(snapshot.group.bulb_count, 8);
  assert.equal(snapshot.group.installed_watts, 240);
  assert.equal(+snapshot.group.expected_current, 8);
  assert.ok(snapshot.bulbs.every((x) => !x.hardware_id));
  assert.equal(snapshot.group.review_required, true);
  const rows = await getRows(),
    one = rows.find((x) => x.bulb_code === "EQ001"),
    two = rows.find((x) => x.bulb_code === "EQ002");
  await call("post", "/bulbs/change", {
    items: [item(one)],
    action: "edit",
    changes: { bulb_code: "EQ002" },
  }).expect(409);
  await call("post", "/bulbs/change", {
    items: [item(one)],
    action: "edit",
    changes: { bulb_code: "EQ001A", wattage: 40, expected_current: 1.5 },
  }).expect(204);
  await call("post", "/bulbs/change", {
    items: [item(one)],
    action: "archive",
  }).expect(409);
  let renamed = (await getRows()).find((x) => x.id === one.id);
  await call("post", "/bulbs/change", {
    items: [item(renamed), item(two)],
    action: "edit",
    changes: { group_id: b.id },
  }).expect(204);
  snapshot = await resolveGroup("MST402", "RLY2");
  assert.equal(snapshot.group.installed_watts, 70);
  assert.equal(+snapshot.group.expected_current, 2.5);
  const moved = (await getRows()).filter((x) => x.group_id === b.id);
  await call("post", "/bulbs/change", {
    items: moved.map(item),
    action: "archive",
  }).expect(204);
  assert.equal((await resolveGroup("MST402", "RLY2")).group.bulb_count, 0);
  const archived = (await call("get", "/bulbs?archived=true&group_id=" + b.id))
    .body.rows;
  await call(
    "post",
    "/bulbs/change",
    { items: archived.map(item), action: "restore" },
    view,
  ).expect(403);
  await call("post", "/bulbs/change", {
    items: archived.map(item),
    action: "restore",
  }).expect(204);
  assert.equal((await resolveGroup("MST402", "RLY2")).group.bulb_count, 2);
});
test("renaming a hardware-linked bulb keeps the immutable Firebase read key and historical SQL identity", async () => {
  const r = await Bulb.create({
    bulb_code: "LG987654",
    bulb_name: "Exact identity test",
    wattage: 30,
    division_id: div.id,
    installation_date: "2026-12-01",
  });
  const read = async (code) => {
    assert.equal(code, "LG987654");
    return {
      sample: {
        deviceId: "LG987654",
        status: "ON",
        current: 0.25,
        timestamp: 1800000000000,
      },
    };
  };
  await syncBulb(r, read);
  await call("post", "/bulbs/change", {
    items: [item(r)],
    action: "edit",
    changes: { bulb_code: "FIXED987654" },
  }).expect(204);
  const now = await r.reload();
  assert.equal(now.bulb_code, "FIXED987654");
  assert.equal(now.hardware_id, "LG987654");
  await syncBulb(now, read);
  const [[{ n }]] = await sequelize.query(
    "SELECT count(*)::int AS n FROM firebase_samples WHERE bulb_id=$1",
    { bind: [r.id] },
  );
  assert.equal(n, 1);
  await call("post", "/bulbs/change", {
    items: [item(now)],
    action: "archive",
  }).expect(204);
  await now.reload();
  await call("post", "/bulbs/change", {
    items: [item(now)],
    action: "purge",
    confirm: now.bulb_code,
  }).expect(409);
});

test("group energy from multiple CT channels is counted once and location/ward status scopes remain independent", async () => {
  const { Storage } = await import("../../../stage2/Backend/storage.mjs");
  const { calibrate } = await import("../../../stage2/Backend/signal.mjs");
  const { setStage2Storage } = await import("../services/stage2-store.js");
  const { analytics, bulbRows } = await import("../services/monitoring.js");
  const { ElectricityRate } = await import("../models/index.js");
  if (!(await ElectricityRate.count())) {
    const account = await User.findOne({
      where: { email: "equipmentmoderator@candela.test" },
    });
    await ElectricityRate.create({
      unit_cost: 8,
      effective_from: new Date(0),
      updated_at: new Date(0),
      updated_by: account.id,
    });
  }
  const groups = [
    (await resolveGroup("MST401", "RLY1")).group,
    (await resolveGroup("MST402", "RLY2")).group,
  ];
  const start = Date.parse("2026-10-20T09:00:00+05:30"),
    store = new Storage(":memory:", () => start + 60000);
  try {
    for (const group of groups) {
      const c = {
          device: group.device_id,
          relay: group.relay_key,
          ct: group.ct_key,
          ratedWatts: group.installed_watts,
          tariff: 8,
        },
        key = [c.device, c.relay, c.ct].join("/");
      const profile = calibrate([1, 1, 1], [19, 19, 19], 0.1);
      store.run(
        "INSERT INTO profiles VALUES(?,?,?)",
        key,
        "working",
        JSON.stringify(profile),
      );
      store.run(
        "INSERT INTO profile_changes VALUES(?,?,?)",
        key,
        start - 10000,
        "working",
      );
      store.run("INSERT INTO active VALUES(?,?)", key, "working");
      for (const [i, amp] of [28, 1].entries()) {
        const boot = "00000001-00000002",
          seq = i + 1;
        store.ingest(c, {
          deviceId: c.device,
          relayId: c.relay,
          ctId: c.ct,
          bootId: boot,
          sequence: seq,
          batchId: boot + "-" + seq.toString(16).padStart(8, "0"),
          timeKnown: true,
          uptimeMs: i * 60000,
          timestamp: start + i * 60000,
          output: "DISABLED",
          sampleRateHz: 2000,
          adcBits: 12,
          sampleCount: 400,
          samples: Array.from(
            { length: 400 },
            (_, j) => 2048 + Math.round(amp * Math.sin((Math.PI * j) / 20)),
          ),
        });
      }
    }
    setStage2Storage(store);
    const q = {
      from: "2026-10-20",
      to: "2026-10-20",
      location_id: div.location_id,
      division_id: div.id,
    };
    const result = await analytics(q);
    assert.deepEqual(
      result.locations.map((x) => x.id),
      [div.location_id],
    );
    assert.deepEqual(
      result.divisions.map((x) => x.id),
      [div.id],
    );
    const total = groups.reduce((s, g) => s + g.installed_watts, 0) / 60000;
    assert.ok(Math.abs(result.daily[0].units_consumed - total) < 1e-11);
    assert.ok(Math.abs(result.summary.units_consumed - total) < 1e-11);
    const cards = await bulbRows({
      divisionId: div.id,
      query: q,
      page: 1,
      limit: 30,
      offset: 0,
    });
    const members = cards.data.filter((x) =>
      groups.some((g) => g.id === x.group_id),
    );
    assert.equal(members.length, 8);
    assert.ok(
      members.every(
        (x) =>
          x.status === null &&
          x.reading.scope === "group" &&
          x.reading.group_status === "OFF" &&
          x.reading.amps === null,
      ),
    );
    assert.ok(
      Math.abs(members.reduce((v, x) => v + x.units_consumed, 0) - total) <
        1e-11,
    );
  } finally {
    setStage2Storage(null);
    store.close();
  }
});

test("changing role and denied permissions takes effect for an existing cookie on equipment, legacy inventory and TEST switching", async () => {
  const account = await User.findOne({
    where: { email: "equipmentadmin@candela.test" },
  });
  const superUser = await User.findOne({
    where: { email: "equipmentmoderator@candela.test" },
  });
  const api = (method, path, cookie = view) =>
    client[method](path).set("Cookie", "candela_session=" + cookie);
  const url = "/admin/users/" + account.id + "/access";
  await api("get", "/admin/users").expect(403);
  await api("put", url).send({ role: "SUPER_ADMIN", denied: [] }).expect(403);
  await api("put", "/admin/users/" + superUser.id + "/access", owner)
    .send({ role: "VIEWER" })
    .expect(409);
  const assign = (role, denied = []) =>
    api("put", url, owner).send({ role, denied }).expect(200);
  const group = (await resolveGroup("MST401", "RLY1")).group;
  const create = (id) =>
    call("post", "/groups/" + group.id + "/bulbs", { bulbs: [bulb(id)] }, view);
  const relay = () =>
    api("post", "/switch-test/LG001/relay").send({
      state: "OFF",
      expectedMode: "TEST",
    });
  const initial = testCommands;
  try {
    await relay().expect(403);
    await assign("ADMINISTRATOR", ["switch", "inventory.add"]);
    await create("ACLDENIED").expect(403);
    await api("get", "/legacy-inventory").expect(403);
    await relay().expect(403);
    await assign("ADMINISTRATOR");
    await api("get", "/legacy-inventory").expect(200);
    await create("ACLPERMITTED").expect(201);
    await relay().expect(201);
    await assign("VIEWER");
    await create("ACLDOWNGRADE").expect(403);
    await relay().expect(403);
    await api("get", "/equipment").expect(200);
    const [changes] = await sequelize.query(
      "SELECT previous, updated FROM access_changes WHERE account_id=$1 ORDER BY id",
      { bind: [account.id] },
    );
    assert.equal(changes.length, 3);
    assert.equal(changes[2].previous.role, "ADMINISTRATOR");
    assert.equal(changes[2].updated.role, "VIEWER");
    assert.equal(testCommands, initial + 1);
  } finally {
    await account.update({ access_role: null, denied_permissions: [] });
  }
});
test("the site map distinguishes unresolved faults and maintenance from unknown load and respects location scope", async () => {
  const group = (await resolveGroup("MST401", "RLY1")).group;
  const map = async (location) =>
    (
      await client
        .get("/workspace/map?location=" + location)
        .set("Cookie", "candela_session=" + view)
        .expect(200)
    ).body.markers;
  const marker = async () =>
    (await map(div.location_id)).find((m) => m.device_id === "MST401");
  const sql = (text) => sequelize.query(text, { bind: [group.id] });
  try {
    assert.equal((await marker()).status, "Unknown");
    assert.deepEqual(await map(2147483600), []);
    const now = Date.now(),
      sec = Math.floor(now / 1000);
    const [[{ id: version }]] = await sequelize.query(
      "INSERT INTO automation_versions(group_id,payload,actor) VALUES($1,'{}','map-fixture') RETURNING id",
      { bind: [group.id] },
    );
    assert.equal(
      (await marker()).controls.find((r) => r.relay === "RLY1").status,
      "Schedule saved",
    );
    const program = {
      deviceId: "MST401",
      relayId: "RLY1",
      mode: "TEST",
      generation: 21,
      start: sec - 300,
      end: sec + 300,
      locked: false,
      count: 0,
    };
    const receipt = {
      deviceId: "MST401",
      relayId: "RLY1",
      mode: "TEST",
      generation: 21,
      result: "STORED",
      receivedAt: now - 1000,
    };
    await sequelize.query(
      "INSERT INTO automation_delivery(group_id,version_id,generation,fingerprint,program,receipt,last_try) VALUES($1,$2,21,'fixture',$3::jsonb,$4::jsonb,now()-interval '3 seconds')",
      {
        bind: [
          group.id,
          version,
          JSON.stringify(program),
          JSON.stringify(receipt),
        ],
      },
    );
    const acknowledged = await marker();
    assert.equal(acknowledged.status, "Scheduled OFF");
    assert.equal(acknowledged.load, null);
    await sql(
      "INSERT INTO automation_overrides(group_id,kind,state,actor,active_from) VALUES($1,'rain','OFF','map-fixture',now()-interval '30 seconds')",
    );
    assert.equal((await marker()).status, "Active override OFF");
    await sql(
      "INSERT INTO automation_overrides(group_id,kind,state,actor,active_from) VALUES($1,'manual','ON','map-fixture',now())",
    );
    assert.equal((await marker()).status, "Override pending");
    await sql(
      "INSERT INTO equipment_incidents(group_id,code,priority,message,details,opened_at,last_at) VALUES($1,'offline','medium','fixture','{}',now(),now())",
    );
    assert.equal((await marker()).status, "Offline");
    await sql(
      "INSERT INTO equipment_incidents(group_id,code,priority,message,details,opened_at,last_at) VALUES($1,'current_low','high','fixture','{}',now(),now())",
    );
    assert.equal((await marker()).status, "Fault");
    await sql(
      "INSERT INTO equipment_maintenance(group_id,locked,reason) VALUES($1,true,'fixture')",
    );
    assert.equal((await marker()).status, "Maintenance");
  } finally {
    await sql(
      "DELETE FROM automation_overrides WHERE group_id=$1 AND actor='map-fixture'",
    );
    await sql(
      "DELETE FROM automation_delivery WHERE group_id=$1 AND fingerprint='fixture'",
    );
    await sql(
      "DELETE FROM automation_versions WHERE group_id=$1 AND actor='map-fixture'",
    );
    await sql("DELETE FROM equipment_maintenance WHERE group_id=$1");
    await sql("DELETE FROM service_tickets WHERE incident_id IN (SELECT id FROM equipment_incidents WHERE group_id=$1)");
    await sql("DELETE FROM equipment_incidents WHERE group_id=$1");
  }
});

test("organization CRUD, empty-only removal and location reassignment use scoped permission, revisions and compare-and-swap", async () => {
  const api = (method, route, token = owner) =>
    client[method]("/workspace" + route).set(
      "Cookie",
      "candela_session=" + token,
    );
  const assignUrl = "/locations/" + div.location_id + "/organization";
  const fixtureIds = [];
  try {
    await api("get", "/organizations", view).expect(200);
    await api("post", "/organizations", view)
      .send({ name: "Denied" })
      .expect(403);
    const a = (
      await api("post", "/organizations")
        .send({ name: "Organization fixture A" })
        .expect(201)
    ).body;
    const b = (
      await api("post", "/organizations")
        .send({ name: "Organization fixture B" })
        .expect(201)
    ).body;
    await api("post", "/organizations")
      .send({ name: "organization fixture a" })
      .expect(409);
    fixtureIds.push(a.id, b.id);
    const url = "/organizations/" + a.id;
    await api("put", url, view)
      .send({ name: "not allowed", revision: 1 })
      .expect(403);
    await api("put", url).send({ name: b.name, revision: 1 }).expect(409);
    const renamed = (
      await api("put", url)
        .send({ name: "Organization fixture Renamed", revision: 1 })
        .expect(200)
    ).body;
    assert.equal(renamed.revision, 2);
    await api("put", url).send({ name: a.name, revision: 1 }).expect(409);
    await api("put", assignUrl, view)
      .send({ organization: a.id, previous: null })
      .expect(403);
    await api("put", assignUrl)
      .send({ organization: a.id, previous: null })
      .expect(204);
    await api("put", assignUrl)
      .send({ organization: b.id, previous: null })
      .expect(409);
    await api("delete", url).send({ revision: 2 }).expect(409);
    const locs = (await api("get", "/locations", view).expect(200)).body
      .locations;
    assert.equal(
      locs.find((s) => s.id === div.location_id).organization_id,
      a.id,
    );
    await api("put", assignUrl)
      .send({ organization: b.id, previous: a.id })
      .expect(204);
    await api("delete", url, view).send({ revision: 2 }).expect(403);
    await api("delete", url).send({ revision: 1 }).expect(409);
    await api("delete", url).send({ revision: 2 }).expect(204);
    await api("put", assignUrl)
      .send({ organization: a.id, previous: b.id })
      .expect(409);
    await api("put", assignUrl)
      .send({ organization: null, previous: b.id })
      .expect(204);
    await api("delete", "/organizations/" + b.id)
      .send({ revision: 1 })
      .expect(204);
    assert.ok(
      !(await api("get", "/organizations").expect(200)).body.organizations.some(
        (o) => o.id === a.id || o.id === b.id,
      ),
    );
  } finally {
    await sequelize.query(
      "UPDATE locations SET organization_id=null WHERE id=$1",
      { bind: [div.location_id] },
    );
    await sequelize.query("DELETE FROM organizations WHERE id=ANY($1::int[])", {
      bind: [fixtureIds],
    });
  }
});

test("verified capacities have independent controller keys, permanent circuit and sensor IDs, explicit mapping, shared-sensor detection, and protected archive", async () => {
  const unknown = (
    await call("post", "/controllers", {
      device_id: "CAP-EMPTY",
      name: "Undeclared",
      division_id: div.id,
    }).expect(201)
  ).body;
  assert.equal(unknown.supported_relay_count, null);
  await call("post", "/controllers/" + unknown.id + "/relays", {
    name: "Extra",
    division_id: div.id,
    ct_key: null,
  }).expect(409);
  await call("delete", "/controllers/" + unknown.id).expect(204);
  const definition = {
    device_id: "CAP-MANY",
    name: "Capability test",
    division_id: div.id,
    hardware_model: "Fixture",
    supported_relay_count: 70,
    supported_ct_count: 65,
  };
  await call("post", "/controllers", definition).expect(400);
  const c = (
    await call("post", "/controllers", {
      ...definition,
      capabilities_verified: true,
    }).expect(201)
  ).body;
  const catalog = async () => (await call("get", "/").expect(200)).body;
  let directory = await catalog();
  assert.equal(
    directory.controllers.some((k) => k.id === unknown.id),
    false,
  );
  const relays = directory.groups.filter((g) => g.controller_id === c.id);
  assert.equal(relays.length, 70);
  assert.equal(new Set(relays.map((r) => r.circuit_id)).size, 70);
  assert.ok(relays.every((r) => r.ct_key === null));
  assert.equal(
    directory.sensors.filter((s) => s.controller_id === c.id).length,
    65,
  );
  assert.equal(
    new Set(directory.sensors.map((s) => s.id)).size,
    directory.sensors.length,
  );
  const [a, b] = relays;
  await call("patch", "/groups/" + a.id, {
    version: a.version,
    ct_key: "CT66",
  }).expect(400);
  await call("patch", "/groups/" + a.id, {
    version: a.version,
    ct_key: "CT65",
    name: "Main entrance",
  }).expect(204);
  await call("patch", "/groups/" + b.id, {
    version: b.version,
    ct_key: "CT65",
  }).expect(204);
  directory = await catalog();
  const shared = directory.groups.filter((g) => [a.id, b.id].includes(g.id));
  assert.ok(
    shared.every(
      (g) =>
        g.sensor_shared && g.calibration_status === "Shared current sensor",
    ),
  );
  assert.equal(shared[0].sensor_id, shared[1].sensor_id);
  assert.equal(shared[0].relay_key, a.relay_key);
  await call("delete", "/controllers/" + c.id).expect(409);
  const bulbs = Array.from({ length: 10 }, (_, i) => bulb("MULTI-" + (i + 1)));
  const added = (
    await call("post", "/groups/" + a.id + "/bulbs", { bulbs }).expect(201)
  ).body.rows;
  assert.equal(added.length, 10);
  const selection = added.slice(0, 5).map(item);
  await call("post", "/bulbs/change", {
    items: selection,
    action: "archive",
  }).expect(204);
  const dup = (
    await call("post", "/bulbs/check-ids", {
      codes: ["MULTI-1", "MULTI-1", "MULTI-10", "FRESH"],
    }).expect(200)
  ).body.duplicates;
  assert.deepEqual(dup.sort(), ["MULTI-1", "MULTI-10"]);
  const trash = (
    await call("get", "/bulbs?archived=true&group_id=" + a.id).expect(200)
  ).body.rows;
  assert.equal(trash.length, 5);
  await call("post", "/bulbs/change", {
    items: trash.map(item),
    action: "restore",
  }).expect(204);
  const concurrent = await Promise.all(
    [1, 2].map(() =>
      call("post", "/groups/" + a.id + "/bulbs", {
        bulbs: [bulb("NEW-SINGLE-ID")],
      }),
    ),
  );
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 409]);
});

test("shared-sensor snapshots and direct control endpoints reject independent calibration and switching before transport", async (t) => {
  const shared = await resolveGroup("CAP-MANY", "RLY1");
  assert.equal(shared.group.sensor_shared, true);
  const { device_id: device, relay_key: relay, ct_key: ct } = shared.group;
  const channel = { device, relay, ct };
  const storage = new Storage(":memory:");
  t.after(() => storage.close());
  let commands = 0;
  const app = express();
  app.use(express.json(), cookieParser());
  app.use(
    "/stage",
    createStage2({
      hardware: channel,
      base: "",
      storage,
      simulated: true,
      operators: new Map([["equipmentmoderator@candela.test", "operator"]]),
      io: {
        authorized: async () => true,
        status: async () => ({
          gateway: {
            online: true,
            mode: "TEST",
            output: "DISABLED",
            session: "boot-1",
          },
        }),
        issue: async () => {
          commands++;
          return "unexpected";
        },
      },
      findChannel: async () => ({ ...shared, channel, bulb: shared.bulbs[0] }),
    }).router,
  );
  app.use(errorHandler);
  const auth = { Cookie: "candela_session=" + owner };
  const req = request(app);
  const snapshot = (await req.get("/stage/calibration").set(auth).expect(200))
    .body;
  assert.match(snapshot.reason, /multiple relay circuits/);
  assert.equal(
    (await req.get("/stage/control").set(auth).expect(200)).body.canSwitch,
    false,
  );
  await req
    .post("/stage/start")
    .set(auth)
    .send({ mode: "observed", confirmBench: true, reference: 0.2 })
    .expect(409);
  await req
    .post("/stage/relay")
    .set(auth)
    .send({ state: "ON", expectedMode: "TEST" })
    .expect(409);
  assert.equal(commands, 0);
  assert.equal(storage.activeTargets().length, 0);
});

test("discovery requires enrollment and preserves nonsequential firmware channel identities during operator assignment", async (t) => {
  const { setDirectoryTransport, discoverController, probeController } =
    await import("../services/controller-directory.js");
  let allowed = false;
  setDirectoryTransport({
    describeDevice: async () => ({
      registered: allowed,
      capabilities: {
        hardwareModel: "Reported board",
        relayKeys: ["LIGHT-A", "LIGHT-Z"],
        ctKeys: ["S2"],
      },
    }),
    status: async () => ({
      health: { lastSeen: Date.now(), heartbeatMs: 5000 },
      gateway: { online: true },
    }),
  });
  t.after(() => setDirectoryTransport(null));
  await discoverController("FIRMWARE-MAP");
  const get = async () => (await call("get", "/").expect(200)).body;
  assert.ok(
    !(await get()).controllers.some((c) => c.device_id === "FIRMWARE-MAP"),
  );
  allowed = true;
  await discoverController("FIRMWARE-MAP");
  assert.equal((await probeController("FIRMWARE-MAP")).online, true);
  const c = (await get()).controllers.find(
    (c) => c.device_id === "FIRMWARE-MAP",
  );
  assert.equal(c.division_id, null);
  assert.equal(c.capability_source, "firmware");
  const assigned = (
    await call("post", "/controllers", {
      device_id: c.device_id,
      name: "East gate",
      division_id: div.id,
    }).expect(201)
  ).body;
  assert.equal(assigned.id, c.id);
  const groups = (await get()).groups.filter(
    (g) => g.device_id === c.device_id,
  );
  assert.deepEqual(
    groups.map((g) => g.relay_key),
    ["LIGHT-A", "LIGHT-Z"],
  );
  assert.ok(groups.every((g) => g.ct_key === null));
  await call("patch", "/groups/" + groups[1].id, {
    version: groups[1].version,
    ct_key: "S2",
  }).expect(204);
  await call("patch", "/controllers/" + c.id, {
    supported_relay_count: 3,
    supported_ct_count: 1,
    capabilities_verified: true,
  }).expect(409);
  await sequelize.query(
    "DELETE FROM equipment_activity WHERE action='firmware-capabilities' AND details->>'device_id'='FIRMWARE-MAP'",
  );
});

test("a second portal coordinator cannot open its own store until the database owner releases hardware", async () => {
  const { acquireRuntimeOwner } = await import("../services/runtime-owner.js");
  const first = await acquireRuntimeOwner();
  try {
    await assert.rejects(acquireRuntimeOwner(), /already coordinates hardware/);
    first.assert();
  } finally {
    await first.close();
  }
  const replacement = await acquireRuntimeOwner();
  replacement.assert();
  await replacement.close();
});

test("durable running reservations reject peer mapping, bulk membership and relay changes from another replica", async () => {
  const first = (await resolveGroup("MST401", "RLY1")).group,
    peer = (await resolveGroup("MST401", "RLY2")).group;
  await sequelize.query(
    "UPDATE equipment_relays SET calibration_session='fixture-active',calibration_until=now()+interval '1 minute' WHERE id=$1",
    { bind: [first.id] },
  );
  try {
    await call("patch", "/groups/" + peer.id, {
      version: peer.version,
      ct_key: first.ct_key,
    }).expect(409);
    await call("post", "/groups/" + first.id + "/bulbs", {
      bulbs: [bulb("LOCKED-ADD")],
    }).expect(409);
    assert.equal(
      (await resolveGroup("MST401", "RLY2")).group.ct_key,
      peer.ct_key,
    );
    assert.ok(
      !(await resolveGroup("MST401", "RLY1")).bulbs.some(
        (b) => b.bulb_code === "LOCKED-ADD",
      ),
    );
  } finally {
    await sequelize.query(
      "UPDATE equipment_relays SET calibration_session=NULL,calibration_until=NULL WHERE id=$1",
      { bind: [first.id] },
    );
  }
});

test("restore requires the revision and the currently viewed active profile, and rename preserves installation type and transport", async (t) => {
  const target = await resolveGroup("MST401", "RLY1");
  const group = target.group,
    channel = { device: "MST401", relay: "RLY1", ct: group.ct_key };
  const storage = new Storage(":memory:");
  t.after(() => storage.close());
  const key = [channel.device, channel.relay, channel.ct].join("/");
  storage.run(
    "INSERT INTO profiles VALUES(?,?,?)",
    key,
    "older",
    JSON.stringify({ groupVersion: group.version }),
  );
  storage.run(
    "INSERT INTO profiles VALUES(?,?,?)",
    key,
    "recent",
    JSON.stringify({ groupVersion: group.version }),
  );
  storage.activate(key, "recent");
  const app = express();
  app.use(express.json(), cookieParser());
  app.use(
    "/stage",
    createStage2({
      hardware: channel,
      base: "",
      storage,
      simulated: true,
      operators: new Map([["equipmentmoderator@candela.test", "operator"]]),
      io: { authorized: async () => true },
      findChannel: async () => ({ ...target, channel, bulb: target.bulbs[0] }),
    }).router,
  );
  app.use(errorHandler);
  const send = (b) =>
    request(app)
      .post("/stage/restore")
      .set("Cookie", "candela_session=" + owner)
      .send(b);
  await send({ version: "older" }).expect(409);
  await send({
    version: "older",
    groupVersion: group.version,
    expectedActiveVersion: "older",
  }).expect(409);
  await send({
    version: "older",
    groupVersion: group.version + 1,
    expectedActiveVersion: "recent",
  }).expect(409);
  assert.equal(
    storage.one("SELECT version FROM active WHERE channel=?", key).version,
    "recent",
  );
  await send({
    version: "older",
    groupVersion: group.version,
    expectedActiveVersion: "recent",
  }).expect(204);
  assert.equal(
    storage.one("SELECT version FROM active WHERE channel=?", key).version,
    "older",
  );
  const edited = (
    await call("patch", "/controllers/" + group.controller_id, {
      name: "Rename only",
    }).expect(200)
  ).body;
  assert.equal(edited.kind, "High-mast");
  assert.equal(edited.communication, "4G");
});

test("loss of the dedicated database connection pauses ownership and the coordinator reclaims a free lock", async () => {
  const { acquireRuntimeOwner } = await import("../services/runtime-owner.js");
  const owner = await acquireRuntimeOwner();
  try {
    const [[row]] = await sequelize.query(
      "SELECT pg_terminate_backend(pid) AS terminated FROM pg_stat_activity WHERE datname=current_database() AND application_name='lumengrid-stage2-coordinator'",
    );
    assert.equal(row.terminated, true);
    let stopped = false;
    for (let i = 0; i < 50 && !stopped; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      try {
        owner.assert();
      } catch {
        stopped = true;
      }
    }
    assert.equal(stopped, true);
    assert.equal(await owner.recover(), true);
    owner.assert();
    assert.equal(await owner.recover(), false);
  } finally {
    await owner.close();
  }
});

test("calibration history, details and filtered exports enforce monitoring access and registered circuit identity", async () => {
  const { setStage2Storage } = await import("../services/stage2-store.js");
  const store = new Storage(":memory:");
  setStage2Storage(store);
  try {
    await call("post","/controllers",ctrl(1,"HIST861")).expect(201);
    const {group} = await resolveGroup("HIST861","RLY1");
    const key = "HIST861/RLY1/CT1", reference = 0.312;
    store.save(key,{id:"local-failure",status:"failed",operator:"sim-test",reference,
      simulated:true,message:"No fresh OFF observation.",context:{relayId:group.id}});
    store.save(key,{id:"local-stop",status:"cancelled",operator:"sim-test",reference:0.23,simulated:true});
    store.save("Unregistered/RLY1/CT1",{id:"hidden",status:"failed",operator:"unknown"});
    await client.get("/equipment/calibration-history").expect(401);
    const result = await call("get","/calibration-history?device=HIST861&status=failed",null,view).expect(200);
    assert.deepEqual(result.body.rows.map(row=>row.id),["local-failure"]);
    const report = await call("get","/calibration-history/record?device=HIST861&relay=RLY1&sensor=CT1&id=local-failure",null,view).expect(200);
    assert.equal(report.body.attempt.message,"No fresh OFF observation.");
    assert.equal(report.body.record.groupId,group.id);
    await call("get","/calibration-history/record?device=Unregistered&relay=RLY1&sensor=CT1&id=hidden",null,view).expect(404);
    await call("get","/calibration-history/record?device=HIST861&relay=RLY1&sensor=CT2&id=local-failure",null,view).expect(404);
    const csv = await call("get","/calibration-history/export?device=HIST861&status=failed").expect(200);
    assert.match(csv.headers["content-disposition"],/calibration-history\.csv/);
    assert.match(csv.text,/local-failure/);
    assert.doesNotMatch(csv.text,/local-stop|hidden/);
  } finally {
    setStage2Storage(null);
    store.close();
  }
});

test("visible ID, circuit configuration and controller access survive lifecycle changes", async (t) => {
  const { setDirectoryTransport } = await import("../services/controller-directory.js");
  const oldId = "LIFE-BOARD-A", nextId = "LIFE-BOARD-B";
  const enabled = new Map([[oldId,true],[nextId,true]]);
  setDirectoryTransport({
    verifiedDeviceIdentity: async key => enabled.has(key) ? {uid:"test-device-"+key,enabled:enabled.get(key)} : null,
    setDeviceEnabled: async (key,uid,value) => {
      assert.equal(uid,"test-device-"+key);
      enabled.set(key,value);
      return true;
    },
  });
  t.after(()=>setDirectoryTransport(null));
  const directory=async()=>(await call("get","/").expect(200)).body;
  const read=async key=>(await directory()).controllers.find(c=>c.device_id===key);
  const action=async (key,name,rest={},status=204)=>{
    const c=await read(key);
    return call("post","/controllers/"+c.id+"/lifecycle", {action:name,confirm:true,revision:c.record_revision,...rest}).expect(status);
  };
  const first=(await call("post","/controllers",{...ctrl(1,oldId),display_id:"ENTRANCE-01"}).expect(201)).body;
  await call("post","/controllers",{...ctrl(1,nextId),display_id:"entrance-01"}).expect(409);
  await call("post","/controllers",ctrl(1,nextId)).expect(201);
  await call("patch","/controllers/"+first.id,{display_id:nextId}).expect(409);
  await call("patch","/controllers/"+first.id,{display_id:"CAMPUS-01",record_revision:first.record_revision}).expect(200);
  await call("patch","/controllers/"+first.id,{display_id:"STALE",record_revision:first.record_revision}).expect(409);
  assert.equal((await read(oldId)).display_id,"CAMPUS-01");
  const a=(await resolveGroup(oldId,"RLY1")).group;
  await call("patch","/groups/"+a.id,{version:a.version,supply_voltage:230,power_factor:1.5}).expect(400);
  await call("patch","/groups/"+a.id,{version:a.version,contactor_id:"CON-A",bulb_type:"LED",nominal_bulb_watts:30,supply_voltage:230,power_factor:0.9}).expect(204);
  await call("post","/groups/"+a.id+"/bulbs",{bulbs:[bulb("LIFE-LAMP-1"),bulb("LIFE-LAMP-2")]}).expect(201);
  const configured=(await resolveGroup(oldId,"RLY1")).group;
  assert.equal(configured.electrical_configured_at instanceof Date,true);
  assert.equal(Number(configured.common_unit_watts),30);
  assert.equal(Number(configured.installed_watts),60);
  const health=(await call("get","/controllers/"+first.id+"/health",null,view).expect(200)).body;
  assert.equal(health.online,null);
  assert.equal(health.channels[0].last_upload_at,null);
  await action(oldId,"bind",{device_account:"wrong-device"},409);
  const record=await read(oldId);
  await call("post","/controllers/"+record.id+"/lifecycle",{confirm:true,action:"bind",revision:record.record_revision},view).expect(403);
  await action(oldId,"bind");
  await action(nextId,"bind");
  const before=await read(oldId);
  assert.ok(before.is_bound);
  assert.equal("binding_uid" in before,false);
  await action(oldId,"disable");
  assert.equal(enabled.get(oldId),false);
  await action(oldId,"enable");
  assert.equal(enabled.get(oldId),true);
  const next=await read(nextId);
  await action(oldId,"replace",{replacement_id:next.id,replacement_revision:next.record_revision});
  assert.equal((await resolveGroup(oldId,"RLY1")).bulbs.length,0);
  const successor=await resolveGroup(nextId,"RLY1");
  assert.equal(successor.bulbs.length,2);
  assert.equal(successor.group.previous_group_id,a.id);
  assert.equal(successor.group.contactor_id,"CON-A");
  assert.equal(successor.group.review_required,true);
  assert.equal(enabled.get(oldId),false);
  assert.equal(enabled.get(nextId),false);
  await action(oldId,"enable",{},409);
  const empty=(await call("post","/controllers",{device_id:"LIFE-EMPTY",name:"Spare unit",division_id:div.id}).expect(201)).body;
  await call("delete","/controllers/"+empty.id).expect(204);
  const archived=(await call("get","/controllers/archived").expect(200)).body.rows.find(c=>c.id===empty.id);
  assert.ok(archived.archived_at);
  await call("post","/controllers/"+empty.id+"/lifecycle",{confirm:true,action:"restore",revision:archived.record_revision}).expect(204);
  assert.ok((await read("LIFE-EMPTY")).disabled_at);
});
