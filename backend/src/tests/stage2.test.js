import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import { createStage2, operatorMapping } from "../routes/stage2.js";
import { localStage2Review } from "../services/stage2-store.js";
import { ApiError, errorHandler } from "../middleware/errors.js";
import { Storage } from "../../../stage2/Backend/storage.mjs";
import { gatewayView } from "../../../stage2/Backend/coordinator.mjs";

const device = "LG001",
  boot = "00000001-00000002",
  base = "/api/stage2/LG001";
const channel = {
  device,
  ct: "CT1",
  relay: "RLY1",
  ratedWatts: 30,
  tariff: 8,
  automaticCommissioned: false,
};
const mappings = operatorMapping(
  '{"moderator@candela.example":"firebase-operator"}',
);
function fixture(t) {
  let now = 1800000000000,
    sequence = 0,
    batch = null,
    command = null,
    ack = null;
  const storage = new Storage(":memory:", () => now);
  t.after(() => storage.close());
  const health = {
    output: "DISABLED",
    mode: "TEST",
    lastSeen: now,
    heartbeatMs: 10000,
    session: boot + "-00000001",
    commandTimeoutMs: 20000,
  };
  const flags = { active: true, member: true, connected: true, approved: true },
    commands = [],
    receipts = [];
  let captureRequest = null;
  const io = {
    async captureRequest() {
      return captureRequest;
    },
    async setCaptureRequest(_c, normalSeconds, diagnosticSeconds, minutes) {
      captureRequest = {
        version: 1,
        normalSeconds,
        diagnosticSeconds,
        expiresAt: now + minutes * 60000,
      };
    },
    async authorized(c, uid, checkUser) {
      assert.equal(c.device, device);
      assert.equal(uid, "firebase-operator");
      assert.equal(checkUser, true);
      return flags.member;
    },
    async status() {
      if (!flags.connected) throw Error("offline");
      return {
        health,
        command,
        ack,
        gateway: gatewayView(health, command, ack, now),
      };
    },
    async issue(_c, uid, h, prior, state) {
      assert.equal(uid, "firebase-operator");
      assert.equal(h.mode, "TEST");
      const id = String(commands.length + 1).padStart(20, "0");
      command = {
        commandId: id,
        state,
        session: h.session,
        mode: h.mode,
        expiresAt: now + 15000,
        sequence: (prior?.sequence ?? 0) + 1,
      };
      commands.push(command);
      return id;
    },
    async raw() {
      return batch;
    },
    async ack(_c, receipt) {
      receipts.push(receipt);
    },
  };
  const auth = (req, _res, next) => {
    const role = req.get("test-role");
    if (!role) throw new ApiError(401, "Sign in.");
    if (role === "PENDING") throw new ApiError(403, "Approval required.");
    req.user = {
      email: (req.get("test-email") || role.toLowerCase()) + "@candela.example",
      role,
    };
    next();
  };
  const { router, tick } = createStage2({
    storage,
    io,
    operators: mappings,
    approvedModerator: async (email) =>
      email === "moderator@candela.example" && flags.approved !== false,
    auth,
    findChannel: async () =>
      flags.active
        ? {
            channel,
            bulb: { id: 1, bulb_code: device, wattage: 30, division_id: 2 },
          }
        : null,
  });
  const app = express();
  app.use(express.json());
  app.use("/api/stage2", router);
  app.use(errorHandler);
  const api = request(app);
  function post(action, body, role = "MODERATOR") {
    return api
      .post(base + "/" + action)
      .set("test-role", role)
      .send(body);
  }
  function get(suffix = "", role = "ADMIN") {
    return api.get(base + suffix).set("test-role", role);
  }
  async function frame(on) {
    now += 6000;
    health.lastSeen = now;
    sequence++;
    batch = {
      deviceId: device,
      ctId: "CT1",
      relayId: "RLY1",
      bootId: boot,
      sequence,
      batchId: boot + "-" + sequence.toString(16).padStart(8, "0"),
      timeKnown: true,
      timestamp: now,
      uptimeMs: sequence * 6000,
      output: "DISABLED",
      sampleRateHz: 2000,
      adcBits: 12,
      sampleCount: 400,
      samples: Array.from(
        { length: 400 },
        (_, i) =>
          2048 + Math.round((on ? 28 : 2) * Math.sin((Math.PI * i) / 20)),
      ),
    };
    await tick();
  }
  function acknowledge() {
    ack = {
      ...command,
      requestedState: command.state,
      acknowledgedAt: now,
      result: "TEST_RECEIVED",
      appliedState: "DISABLED",
    };
  }
  return {
    api,
    get,
    post,
    flags,
    commands,
    receipts,
    frame,
    health,
    acknowledge,
  };
}

test("native portal reads use approved accounts and exact active LG001 inventory", async (t) => {
  const f = fixture(t);
  await f.api.get(base).expect(401);
  await f.get("", "PENDING").expect(403);
  await f.api.get("/api/stage2/lg001").set("test-role", "ADMIN").expect(404);
  await f.api.get("/api/stage2/LG002").set("test-role", "ADMIN").expect(404);
  let result = await f.get().expect(200);
  assert.equal(result.body.bulb.division_id, 2);
  assert.equal(result.body.capabilities.canOperate, false);
  assert.equal(result.body.gateway.output, "DISABLED");
  await f.post("relay", { state: "ON" }, "ADMIN").expect(403);
  assert.equal(
    (await f.get("", "MODERATOR")).body.capabilities.canOperate,
    true,
  );
  await f.api
    .post(base + "/relay")
    .set("test-role", "MODERATOR")
    .set("test-email", "unmapped")
    .send({ state: "ON" })
    .expect(403);
  f.flags.member = false;
  await f.post("start", { mode: "observed", confirmBench: true }).expect(403);
  f.flags.connected = false;
  result = await f.get().expect(200);
  assert.equal(result.body.gateway.transportAvailable, false);
  assert.equal(result.body.gateway.online, false);
  f.flags.active = false;
  await f.get().expect(404);
  await f.get("/history").expect(404);
});

test("native relay only submits TEST on fresh inhibited hardware and exposes matched receipt", async (t) => {
  const f = fixture(t);
  await f.post("relay", { state: "ON", mode: "LIVE" }).expect(400);
  await f.post("start", { mode: "automatic", confirmBench: true }).expect(400);
  f.health.mode = "LIVE";
  await f.post("relay", { state: "ON" }).expect(409);
  f.health.mode = "TEST";
  f.health.output = "OFF";
  await f.post("relay", { state: "ON" }).expect(409);
  f.health.output = "DISABLED";
  f.health.lastSeen -= 40000;
  await f.post("relay", { state: "ON" }).expect(409);
  f.health.lastSeen += 40000;
  const issued = await f.post("relay", { state: "ON" }).expect(201);
  await f.post("relay", { state: "OFF" }).expect(409);
  f.acknowledge();
  const {
    body: { gateway },
  } = await f.get();
  assert.equal(gateway.commandId, issued.body.commandId);
  assert.equal(gateway.ackResult, "TEST_RECEIVED");
  assert.equal(gateway.ackAt, f.health.lastSeen);
  assert.equal(gateway.output, "DISABLED");
  await f.post("relay", { state: "OFF" }).expect(201);
  assert.deepEqual(
    f.commands.map((c) => c.state),
    ["ON", "OFF"],
  );
});

test("six externally observed captures complete via portal; estimated consumption, history and CSV use retained CT data", async (t) => {
  const f = fixture(t);
  await f.post("start", {mode: "observed", confirmBench: true}).expect(409);
  await f.frame(false);
  await f
    .post("start", { mode: "observed", confirmBench: true, reference: null })
    .expect(204);
  await f
    .post("collect", { confirmObserved: true, observedState: "ON" })
    .expect(409);
  await f.post("relay", { state: "ON" }).expect(409);
  await f.post("relay", { state: "OFF" }).expect(409);
  assert.equal(f.commands.length, 0);
  for (let cycle = 0; cycle < 3; cycle++)
    for (const state of ["OFF", "ON"]) {
      await f
        .post("collect", { confirmObserved: true, observedState: state })
        .expect(204);
      await f.frame(state === "ON");
    }
  await f.frame(true);
  await f.frame(false);
  const { body } = await f.get();
  assert.equal(body.session.status, "complete");
  assert.equal(body.activeVersion, body.versions[0].version);
  assert.equal(body.profile.source, "operator-observed");
  assert.equal(body.profile.observations.length, 6);
  assert.ok(
    body.profile.observations.every(
      (o) => o.batchId && o.capturedAt >= o.confirmedAt + 5000,
    ),
  );
  assert.equal(body.profile.amperesPerCount, null);
  assert.ok(body.energy.kwh > 0);
  assert.ok(Math.abs(body.energy.cost - body.energy.kwh * 8) < 1e-10);
  assert.equal(body.rows[0].state, "OFF");
  assert.equal(f.commands.length, 0);
  assert.equal(f.receipts.length, 9);
  await f.post("restore", { version: "missing" }).expect(409);
  await f.post("restore", { version: body.versions[0].version }).expect(204);
  const history = await f.get("/history").expect(200);
  assert.equal(history.body.rows.length, 9);
  assert.equal(history.body.nextCursor, null);
  assert.equal(
    (
      await f.get(
        "/history?before=" +
          history.body.rows[0].time +
          ":" +
          history.body.rows[0].id,
      )
    ).body.rows.length,
    8,
  );
  const csv = await f.get("/history.csv").expect(200);
  assert.match(csv.text, /ADC RMS counts/);
  assert.equal(csv.text.trim().split("\r\n").length, 10);
});

test("review-only sign-in hints require an explicitly local development environment", () => {
  const env = {
    STAGE2_LOCAL_REVIEW: "true",
    STAGE2_ENABLED: "true",
    HOST: "127.0.0.1",
    NODE_ENV: "development",
    GOOGLE_CLOUD_PROJECT: "demo-candela-complete",
    FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1:9100",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9199",
  };
  assert.equal(localStage2Review({}), false);
  assert.equal(localStage2Review(env), true);
  for (const override of [
    { HOST: "0.0.0.0" },
    { NODE_ENV: "production" },
    { GOOGLE_CLOUD_PROJECT: "real" },
    { FIREBASE_AUTH_EMULATOR_HOST: "example.com:9199" },
  ])
    assert.throws(() => localStage2Review({ ...env, ...override }));
  assert.throws(() =>
    operatorMapping('{"a@candela.example":"same","b@candela.example":"same"}'),
  );
});

test("revoking portal or Firebase operator access between confirmation and capture prevents profile writes", async (t) => {
  for (const permission of ["member", "approved"]) {
    const f = fixture(t);
    await f.frame(false);
    await f.post("start", { mode: "observed", confirmBench: true }).expect(204);
    await f
      .post("collect", { confirmObserved: true, observedState: "OFF" })
      .expect(204);
    f.flags[permission] = false;
    await f.frame(false);
    const { body } = await f.get();
    assert.equal(body.session.status, "failed");
    assert.equal(body.session.off.length, 0);
    assert.equal(body.profile, null);
    assert.equal(body.rows.length, 2);
    assert.equal(f.receipts.length, 2);
    assert.equal(f.commands.length, 0);
  }
});

test("capture settings require calibration permission, Firebase assignment and bounded intervals", async (t) => {
  const f = fixture(t),
    body = { normalSeconds: 30, diagnosticSeconds: 5, minutes: 3 };
  await f.post("capture", body, "ADMIN").expect(403);
  f.flags.member = false;
  await f.post("capture", body).expect(403);
  f.flags.member = true;
  for (const invalid of [
    { normalSeconds: 0 },
    { diagnosticSeconds: 1 },
    { minutes: 11 },
  ])
    await f.post("capture", { ...body, ...invalid }).expect(400);
  await f.post("capture", body).expect(204);
  const { body: overview } = await f.get().expect(200);
  assert.equal(overview.capture.requested.version, 1);
  assert.equal(overview.capture.reported, null);
  assert.equal(f.commands.length, 0);
});

test("relay snapshot is read-only and stale client retries cannot republish after their receipt", async (t) => {
  const f = fixture(t);
  const control = await f.get("/control", "MODERATOR").expect(200);
  assert.equal(f.commands.length, 0);
  assert.equal(control.body.canSwitch, false, "CT-only receiver keeps physical switching disabled");
  const body = { state: "ON", gatewaySession: f.health.session, previousCommand: null, expectedMode: "TEST" };
  await f.post("relay", { ...body, gatewaySession: "old-session" }).expect(409);
  await f.post("relay", { ...body, bulbId: 355 }).expect(409);
  const sent = await f.post("relay", body).expect(201);
  f.acknowledge();
  await f.post("relay", body).expect(409);
  const { body: status } = await f.get("/control", "MODERATOR").expect(200);
  assert.equal(status.history.length, 1);
  assert.equal(status.history[0].command_id, sent.body.commandId);
  assert.equal(status.history[0].ack, "TEST_RECEIVED");
  assert.equal(status.history[0].actor, "moderator@candela.example");
  assert.equal(f.commands.length, 1);
});

test("profile review interval is advisory, configurable and has no date before a first profile", async () => {
  const { calibrationReminder } = await import("../services/controller-directory.js");
  const day=86400000, completed=Date.UTC(2025,0,1);
  assert.deepEqual(calibrationReminder(null),{review_due:false,review_due_at:null});
  assert.equal(calibrationReminder(completed,completed+6*day,7).review_due,false);
  assert.equal(calibrationReminder(completed,completed+7*day,7).review_due,true);
  assert.equal(calibrationReminder(completed,completed+365*day,-2).review_due,true);
});
