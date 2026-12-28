// Isolated real PostgreSQL + RTDB emulator integration. The gateway is an emulated identity.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { get, ref, set, serverTimestamp } from "firebase/database";
import {
  initializeTestEnvironment,
  assertFails,
} from "@firebase/rules-unit-testing";
const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
if (!/^127\.0\.0\.1:\d+$/.test(host || ""))
  throw Error("Run inside an isolated Firebase RTDB emulator.");
const project = "demo-platform-automation-tests",
  st = Date.now();
Object.assign(process.env, {
  DATABASE_URL:
    "postgres://automation_test:local_fixture@127.0.0.1:55485/automation_test",
  STAGE2_ENABLED: "true",
  STAGE2_LOCAL_REVIEW: "true",
  NODE_ENV: "test",
  DEMO_MODE: "false",
  HOST: "127.0.0.1",
  GOOGLE_CLOUD_PROJECT: project,
  GCLOUD_PROJECT: project,
  FIREBASE_DATABASE_URL: "http://" + host + "/?ns=" + project,
  JWT_SECRET: randomBytes(40).toString("hex"),
  ADMIN_EMAIL: "reader@candela.example",
  MODERATOR_EMAIL: "writer@candela.example",
  ADMIN_PASSWORD: "AutomationFixture!Only",
  MODERATOR_PASSWORD: "AutomationFixture!Only",
  FIREBASE_SERVICE_ACCOUNT_JSON: "",
  STAGE2_SERVICE_ACCOUNT_JSON: "",
  INITIAL_UNIT_COST: "8",
  DB_SSL: "false",
});
const { startLocalDatabase } = await import("../../../scripts/database.mjs");
const cluster = await startLocalDatabase({
  url: process.env.DATABASE_URL,
  directory: ".data/automation-test-" + st,
});
const { sequelize, Location, Division, Bulb } = await import(
  "../../../backend/src/models/index.js"
);
const { migrator } = await import("../../../backend/src/migrate.js");
const { bootstrapAdmin } = await import(
  "../../../backend/src/seeders/admin.js"
);
const { automationRouter } = await import(
  "../../../backend/src/routes/automation.js"
);
const { authRouter } = await import("../../../backend/src/routes/auth.js");
const { syncAutomationOnce, closeAutomationTransport } = await import(
  "../../../backend/src/services/automation.js"
);
const { setMaintenance } = await import(
  "../../../backend/src/services/faults.js"
);
const { fixed } = await import(
  "../../../backend/src/services/automation-time.js"
);
const { errorHandler } = await import(
  "../../../backend/src/middleware/errors.js"
);
const local = createRequire(
  new URL("../../../backend/package.json", import.meta.url),
);
const express = local("express"),
  cookies = local("cookie-parser");
const test = await initializeTestEnvironment({
  projectId: project,
  database: {
    host: "127.0.0.1",
    port: +host.split(":")[1],
    rules: await readFile(
      new URL("../database.rules.json", import.meta.url),
      "utf8",
    ),
  },
});
let server;
try {
  await migrator.up();
  await bootstrapAdmin();
  const site = await Location.create({
    location_name: "Automation Lab",
    created_at: new Date(),
  });
  const div = await Division.create({
    location_id: site.id,
    division_name: "Bench",
  });
  await Bulb.create({
    bulb_code: "LG001",
    bulb_name: "Bench lamp",
    division_id: div.id,
    wattage: 30,
    installation_date: "2026-12-28",
  });
  const app = express();
  app.use(express.json(), cookies());
  app.use("/auth", authRouter);
  app.use("/automation", automationRouter);
  if (errorHandler) app.use(errorHandler);
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = "http://127.0.0.1:" + server.address().port;
  async function http(method, path, body, cookie) {
    return fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  async function req(method, path, body, cookie) {
    const result = await http(method, path, body, cookie);
    const text = await result.text();
    assert.ok(
      result.ok,
      method + " " + path + " " + result.status + " " + text.slice(0, 250),
    );
    return text.startsWith("{") || text.startsWith("[")
      ? JSON.parse(text)
      : null;
  }
  const login = await http("POST", "/auth/moderator-login", {
    email: process.env.MODERATOR_EMAIL,
    password: process.env.MODERATOR_PASSWORD,
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const user = (await req("GET", "/auth/profile", null, cookie)).user;
  const groups = (await req("GET", "/automation", null, cookie)).groups;
  assert.equal(groups.length, 1);
  const g = groups[0].id;
  await req(
    "PUT",
    "/automation/sites/" + site.id,
    { latitude: 17.98, longitude: 79.53, timezone: "Asia/Kolkata" },
    cookie,
  );
  const cal = await req("GET", "/automation/sites/" + site.id, null, cookie);
  assert.equal(cal.rows.length, 365);
  const policy = { intervals: [fixed(1186, 1189), fixed(1320, 360)] };
  await req(
    "POST",
    "/automation/save",
    { groupIds: [g], policy, sync: false },
    cookie,
  );
  let list = await req("GET", "/automation", null, cookie);
  assert.ok(list.groups[0].draft);
  assert.equal(list.groups[0].delivery, null);
  assert.ok(
    (
      await req(
        "POST",
        "/automation/groups/" + g + "/preview",
        { policy, days: 7 },
        cookie,
      )
    ).kwh > 0,
  );
  await req(
    "POST",
    "/automation/save",
    { groupIds: [g], policy, sync: true },
    cookie,
  );
  await test.withSecurityRulesDisabled((c) =>
    set(ref(c.database(), "gatewayRegistry/LG001"), {
      enabled: true,
      writerUid: "gateway",
    }),
  );
  const gw = test.authenticatedContext("gateway").database(),
    foreign = test.authenticatedContext("other").database();
  const prog = "automationPrograms/LG001/RLY1",
    ack = "automationReceipts/LG001/RLY1";
  await syncAutomationOnce();
  let p = (await get(ref(gw, prog))).val();
  assert.ok(p?.spans?.length > 0);
  assert.equal(p.mode, "TEST");
  await assertFails(get(ref(foreign, prog)));
  await assertFails(set(ref(gw, prog), p));
  const receipt = (x) => ({
    deviceId: "LG001",
    relayId: "RLY1",
    mode: "TEST",
    result: "STORED",
    generation: x,
    receivedAt: serverTimestamp(),
  });
  await assertFails(set(ref(gw, ack), receipt(p.generation + 1)));
  await assertFails(set(ref(foreign, ack), receipt(p.generation)));
  await set(ref(gw, ack), receipt(p.generation));
  await syncAutomationOnce();
  list = await req("GET", "/automation", null, cookie);
  assert.equal(list.groups[0].delivery.receipt.generation, p.generation);
  await req(
    "POST",
    "/automation/overrides",
    { groupIds: [g], state: (p.spans||[]).some(([a,b])=>a<=Date.now()/1000 && Date.now()/1000<b) ? "OFF" : "ON", duration: 15 },
    cookie,
  );
  await syncAutomationOnce();
  const over = (await get(ref(gw, prog))).val();
  assert.ok(over.generation > p.generation);
  list = await req("GET", "/automation", null, cookie);
  await req(
    "DELETE",
    "/automation/overrides/" + list.groups[0].overrides[0].id,
    null,
    cookie,
  );
  await setMaintenance(
    g,
    { locked: true, reason: "Isolated fixture" },
    user.id,
  );
  await syncAutomationOnce();
  p = (await get(ref(gw, prog))).val();
  assert.equal(p.locked, true);
  assert.equal(p.count, 0);
  await setMaintenance(g, { locked: false, reason: "Fixture ready" }, user.id);
  await syncAutomationOnce();
  const release = (await get(ref(gw, prog))).val();
  assert.equal(release.locked, false);
  assert.ok(release.generation > p.generation);
  // Apply parent schedules, exercise inheritance, reject stale edits and preserve manual handover.
  const readPolicy=(scope,id)=>req("GET","/automation/policy?scope="+scope+"&id="+id,null,cookie);
  const savePolicy=async(scope,id,mode)=>req("PUT","/automation/policy",{scope,id,mode,revision:(await readPolicy(scope,id)).explicit?.revision ?? null},cookie);
  const preview=await req("POST","/automation/policy/preview",{scope:"location",id:site.id,mode:"solar",sunsetOffset:-15,sunriseOffset:15},cookie);
  assert.equal(preview.days.length,7); assert.ok(preview.days.every(day=>day.intervals[0]?.hours>10 && day.sunriseTomorrow>0));
  await savePolicy("location",site.id,"solar");
  await savePolicy("division",div.id,"fixed");
  await savePolicy("circuit",g,"inherit");
  assert.equal((await readPolicy("circuit",g)).groups[0].source,"division");
  await savePolicy("controller",groups[0].controller_id,"manual");
  await syncAutomationOnce();
  assert.equal((await get(ref(gw,prog))).val().schema,2);
  assert.equal((await readPolicy("circuit",g)).groups[0].mode,"manual");
  const stale=await http("PUT","/automation/policy",{scope:"controller",id:groups[0].controller_id,mode:"solar",revision:null},cookie);
  assert.equal(stale.status,409);
  await savePolicy("controller",groups[0].controller_id,"inherit");
  await savePolicy("division",div.id,"inherit");
  assert.equal((await readPolicy("circuit",g)).groups[0].source,"location");
  await req("POST","/automation/overrides",{kind:"manual",groupIds:[g],state:"OFF",duration:"next"},cookie);
  assert.equal((await req("GET","/automation",null,cookie)).groups[0].overrides[0].kind,"manual");
  console.log("PASS: hierarchy, week of solar crossings, timezone offsets, stale policy rejection, manual handover and next-event override.");
  console.log(
    "PASS: real PG + portal auth/roles + draft/preview/save + 365 days + device-specific RTDB program, receipt, wrong UID/version denials, override, maintenance and release.",
  );
} finally {
  await closeAutomationTransport();
  await test.cleanup();
  if (server) await new Promise((r) => server.close(r));
  await sequelize.close();
  await cluster.stop();
  process.exitCode ??= 0;
}
