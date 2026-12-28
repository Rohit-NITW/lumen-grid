import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import request from "supertest";
import { User, Location, Division, sequelize } from "../models/index.js";
import { inventoryRouter } from "../routes/inventory.js";
import { monitoringRouter } from "../routes/monitoring.js";
import { setStage2Storage } from "../services/stage2-store.js";
import { setDirectoryTransport } from "../services/controller-directory.js";
import { equipmentRouter } from "../routes/equipment.js";
import { workspaceRouter } from "../routes/workspace.js";
import { automationRouter } from "../routes/automation.js";
import { createStage2 } from "../routes/stage2.js";
import { Storage } from "../../../stage2/Backend/storage.mjs";
import { errorHandler } from "../middleware/errors.js";
import { select, write } from "../services/equipment.js";

const app = express();
app.use(express.json(), cookieParser());
app.use("/api/equipment", equipmentRouter);
app.use("/api/workspace", workspaceRouter);
app.use("/api/admin/inventory", inventoryRouter);
app.use("/api/automation", automationRouter);
const store = new Storage(":memory:");
const sites = [],
  statusReads = [];
for (const name of ["NORTH", "SOUTH"]) {
  const hardware = { device: "BOUNDARY-" + name, relay: "RLY1", ct: "CT1" };
  app.use(
    "/api/stage2/channels/" + hardware.device + "/RLY1/CT1",
    createStage2({
      storage: store,
      hardware,
      base: "",
      operators: new Map(),
      io: {
        async status() {
          statusReads.push(hardware.device);
          return {
            gateway: { online: false, matched: false, mode: "TEST" },
            health: null,
          };
        },
        async issue() {
          assert.fail(
            "The read-only fixture must not dispatch a device command",
          );
        },
      },
    }).router,
  );
}
app.use("/api", monitoringRouter);
app.use(errorHandler);
const client = request(app);
let member;
function api(method, url, body) {
  const req = client[method]("/api/" + url).set(
    "Cookie",
    "candela_session=" + member.cookie,
  );
  return body ? req.send(body) : req;
}
before(async () => {
  for (const name of ["NORTH", "SOUTH"]) {
    const location = await Location.create({
      location_name: "Scope " + name,
      created_at: new Date(),
    });
    const division = await Division.create({
      division_name: "Scope " + name,
      location_id: location.id,
    });
    const [controller] = await select(
      "INSERT INTO equipment_controllers(device_id,name,division_id,kind,communication,ct_count) VALUES($1,$1,$2,'Other','Unreported',1) RETURNING *",
      ["BOUNDARY-" + name, division.id],
    );
    const [archive] = await select(
      "INSERT INTO equipment_controllers(device_id,name,division_id,kind,communication,ct_count,archived_at) VALUES($1,$1,$2,'Other','Unreported',0,now()) RETURNING *",
      ["SHELF-" + name, division.id],
    );
    const [relay] = await select(
      "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id) VALUES($1,'RLY1','CT1',$2,$3) RETURNING *",
      [controller.id, "Relay " + name, division.id],
    );
    sites.push({ location, division, controller, relay, archive });
  }
  const account = await User.create({
    full_name: "Scoped administrator",
    email: "scope-fleet@candela.test",
    password_hash: "unused-test-account",
    designation: "test",
    contact_number: "1234567890",
    role: "ADMIN",
    approval_status: "APPROVED",
    access_role: "LOCATION_ADMIN",
    access_location_id: sites[0].location.id,
  });
  member = {
    id: account.id,
    cookie: jwt.sign({ sub: account.id }, process.env.JWT_SECRET, {
      issuer: "candela-technologies",
      audience: "candela-technologies-app",
      expiresIn: "10m",
    }),
  };
});
after(async () => {
  setStage2Storage(null);
  setDirectoryTransport(null);
  store.close();
  if (member) {
    await write("DELETE FROM equipment_activity WHERE actor_id=$1", [
      member.id,
    ]);
    await write("DELETE FROM users WHERE id=$1", [member.id]);
  }
  for (const site of sites) {
    await write("DELETE FROM automation_scope_policies WHERE location_id=$1", [
      site.location.id,
    ]);
    await write("DELETE FROM bulbs WHERE division_id=$1", [site.division.id]);
    await write("DELETE FROM equipment_relays WHERE division_id=$1", [
      site.division.id,
    ]);
    await write("DELETE FROM equipment_controllers WHERE division_id=$1", [
      site.division.id,
    ]);
    await write("DELETE FROM divisions WHERE id=$1", [site.division.id]);
    await write("DELETE FROM locations WHERE id=$1", [site.location.id]);
  }
  await sequelize.close();
});
test("assigned location filters directory, archive, bulbs, search and health", async () => {
  const [local, other] = sites;
  const directory = (await api("get", "equipment").expect(200)).body;
  assert.deepEqual(
    directory.locations.map((l) => l.id),
    [local.location.id],
  );
  assert.deepEqual(
    directory.controllers.map((c) => c.id),
    [local.controller.id],
  );
  assert.deepEqual(
    directory.groups.map((g) => g.id),
    [local.relay.id],
  );
  const archived = (
    await api("get", "equipment/controllers/archived").expect(200)
  ).body.rows;
  assert.deepEqual(
    archived.map((c) => c.id),
    [local.archive.id],
  );
  await api(
    "get",
    "equipment/controllers/" + local.controller.id + "/health",
  ).expect(200);
  await api(
    "get",
    "equipment/controllers/" + other.controller.id + "/health",
  ).expect(403);
  await api("get", "equipment/bulbs?location_id=" + other.location.id).expect(
    403,
  );
  assert.deepEqual(
    (await api("get", "workspace/search?q=BOUNDARY").expect(200)).body.results
      .filter((r) => r.kind === "Controller")
      .map((r) => r.href),
    ["/controllers?controller=BOUNDARY-NORTH"],
  );
  const bulb = {
    bulb_code: "BOUNDARY-LAMP",
    bulb_name: "Boundary light",
    wattage: 30,
  };
  await api("post", "equipment/groups/" + other.relay.id + "/bulbs", {
    bulbs: [bulb],
  }).expect(403);
  const chosen = (
    await api("post", "equipment/groups/" + local.relay.id + "/bulbs", {
      bulbs: [bulb],
    }).expect(201)
  ).body.rows[0];
  const bulbs = (await api("get", "equipment/bulbs").expect(200)).body.rows;
  assert.deepEqual(
    bulbs.map((b) => b.id),
    [chosen.id],
  );
  await api("post", "equipment/bulbs/change", {
    action: "move",
    items: [{ id: chosen.id, revision: chosen.revision }],
    changes: { group_id: other.relay.id },
  }).expect(403);
});
test("schedule policy, controller move/replacement and Stage 2 commands use the assigned geography", async () => {
  const [local, other] = sites;
  await api(
    "get",
    "automation/policy?scope=controller&id=" + local.controller.id,
  ).expect(200);
  await api(
    "get",
    "automation/policy?scope=controller&id=" + other.controller.id,
  ).expect(403);
  await api("put", "automation/policy", {
    scope: "location",
    id: local.location.id,
    mode: "manual",
    revision: null,
  }).expect(204);
  await api("put", "automation/policy", {
    scope: "location",
    id: other.location.id,
    mode: "manual",
    revision: null,
  }).expect(403);
  await api(
    "post",
    "equipment/controllers/" + local.controller.id + "/lifecycle",
    {
      confirm: true,
      action: "replace",
      revision: local.controller.record_revision,
      replacement_id: other.controller.id,
      replacement_revision: other.controller.record_revision,
    },
  ).expect(403);
  await api("patch", "equipment/controllers/" + local.controller.id, {
    division_id: other.division.id,
  }).expect(403);
  await api(
    "post",
    "equipment/controllers/" + other.archive.id + "/lifecycle",
    {
      confirm: true,
      revision: other.archive.record_revision,
      action: "restore",
    },
  ).expect(403);
  const path = (s) =>
    "stage2/channels/" + s.controller.device_id + "/RLY1/CT1/";
  await api("get", path(local) + "control").expect(200);
  const before = [...statusReads];
  await api("get", path(other) + "control").expect(403);
  await api("post", path(other) + "relay", {
    state: "ON",
    expectedMode: "TEST",
  }).expect(403);
  assert.deepEqual(statusReads, before);
  assert.ok(!before.includes(other.controller.device_id));
});

test("scoped probes, legacy creation, activity, error envelopes and historical reports keep their site", async () => {
  const [local, other] = sites;
  const read = [];
  setDirectoryTransport({
    async describeDevice(device) {
      read.push(device);
      return { registered: false };
    },
  });
  for (const suffix of ["probe", "connection"]) {
    await api(
      "get",
      "equipment/" + suffix + "?device_id=" + other.controller.device_id,
    ).expect(403);
    await api(
      "get",
      "equipment/" + suffix + "?device_id=" + local.controller.device_id,
    ).expect(200);
  }
  assert.ok(!read.includes(other.controller.device_id));
  await api("post", "equipment/controllers", {
    device_id: "FOREIGN-REQUEST",
    name: "Ignored",
    division_id: local.division.id,
    relays: [{ name: "Outside", division_id: other.division.id }],
  }).expect(403);
  await api("post", "admin/inventory/bulbs", {
    bulb_name: "Ignored",
    bulb_code: "LG8654362",
    wattage: 30,
    division_id: other.division.id,
  }).expect(403);
  await api("post", "admin/inventory/bulbs", {
    bulb_name: "Legacy local",
    bulb_code: "LG8654362",
    wattage: 30,
    division_id: local.division.id,
  }).expect(201);
  const summary = (await api("get", "monitoring/summary").expect(200)).body;
  assert.equal(Number(summary.total_locations), 1);
  await api(
    "get",
    "electricity/cost-summary?location_id=" + other.location.id,
  ).expect(403);
  const localPolicy = (
    await api(
      "get",
      "automation/policy?scope=circuit&id=" + local.relay.id,
    ).expect(200)
  ).body;
  assert.equal(localPolicy.groups[0].source, "location");
  await api(
    "get",
    "automation/policy?scope=circuit&id=" + other.relay.id,
  ).expect(403);
  const activity = (await api("get", "equipment/activity").expect(200)).body
    .rows;
  assert.ok(activity.some((row) => row.action === "add"));
  assert.ok(
    activity.every(
      (row) => row.details.recorded_location_id === local.location.id,
    ),
  );
  setStage2Storage(store);
  const key = local.controller.device_id + "/RLY1/CT1";
  for (const [id, location] of [
    ["local-record", local.location],
    ["other-before-move", other.location],
  ]) {
    store.save(key, {
      id,
      status: "failed",
      operator: "test",
      reference: 1,
      context: {
        locationId: location.id,
        locationName: location.location_name,
        relayId: local.relay.id,
      },
    });
  }
  await api(
    "get",
    "equipment/calibration-history/record?device=" +
      local.controller.device_id +
      "&relay=RLY1&sensor=CT1&id=local-record",
  ).expect(200);
  const hidden = await api(
    "get",
    "equipment/calibration-history/record?device=" +
      local.controller.device_id +
      "&relay=RLY1&sensor=CT1&id=other-before-move",
  ).expect(404);
  assert.ok(hidden.body.message);
  const list = (await api("get", "equipment/calibration-history").expect(200))
    .body;
  assert.deepEqual(
    list.rows.map((r) => r.id),
    ["local-record"],
  );
  const csv = await api("get", "equipment/calibration-history/export").expect(
    200,
  );
  assert.ok(
    csv.text.includes("local-record") &&
      !csv.text.includes("other-before-move"),
  );
  await api(
    "get",
    "stage2/channels/" + other.controller.device_id + "/RLY1/CT1/history.csv",
  ).expect(403);
  const code = await select("SELECT id FROM users WHERE email=$1", [
    "scope-fleet@candela.test",
  ]);
  await write(
    "UPDATE users SET denied_permissions=ARRAY['monitor']::text[] WHERE id=$1",
    [code[0].id],
  );
  const denied = await api("get", "equipment").expect(403);
  assert.equal(denied.body.code, "FORBIDDEN");
});
