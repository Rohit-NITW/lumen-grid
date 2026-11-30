import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import Decimal from "decimal.js";
import { app } from "../app.js";
import {
  sequelize,
  Bulb,
  Controller,
  User,
  ApprovalHistory,
  EnergyReading,
  BulbStatus,
} from "../models/index.js";
import { keyHash } from "../services/ingestion.js";
import { dateKey, money, rangeFor } from "../services/monitoring.js";
const admin = request.agent(app),
  operator = request.agent(app);
const range = {
  from: dateKey(new Date(Date.now() - 6 * 86400000)),
  to: dateKey(),
};
let divisionId,
  locationId,
  exampleBulb,
  controllerId = "TEST-CTRL",
  baselineBulb,
  intervalBulb;
const key = process.env.CONTROLLER_API_KEY;
const registration = {
  full_name: "Integration Applicant",
  email: "integration@example.com",
  password: "StrongTest!2026",
  confirm_password: "StrongTest!2026",
  designation: "Electrical Engineer",
  contact_number: "+91 98765 43210",
};
before(async () => {
  await admin
    .post("/api/auth/admin-login")
    .send({ email: "moderator@candela.example", password: "DemoAdmin!2026" })
    .expect(200);
  await operator
    .post("/api/auth/login")
    .send({ email: "admin@candela.example", password: "DemoUser!2026" })
    .expect(200);
  exampleBulb = await Bulb.findOne({ order: [["id", "ASC"]] });
  divisionId = exampleBulb.division_id;
  const location = await operator
    .get("/api/locations")
    .query(range)
    .expect(200);
  locationId = location.body.data[0].id;
});
after(async () => {
  await sequelize.close();
});
describe("Authentication and authorization", () => {
  it("reports PostgreSQL health and public application configuration", async () => {
    const h = await request(app).get("/api/health").expect(200);
    assert.equal(h.body.database, "postgresql");
    const c = await request(app).get("/api/config").expect(200);
    assert.equal(c.body.refresh_seconds, 30);
  });
  it("serves the built frontend and supports deep-link entry routes", async () => {
    for (const route of [
      "/",
      "/login",
      "/register",
      "/pending",
      "/admin/login",
      "/locations/1",
      "/divisions/1/bulbs/40",
      "/analytics",
      "/settings",
    ]) {
      const result = await request(app).get(route).expect(200);
      assert.match(result.text, /Candela Technologies/);
      assert.match(result.text, /id="root"/);
    }
  });
  it("rejects unauthenticated access and invalid credentials", async () => {
    await request(app).get("/api/monitoring/summary").expect(401);
    await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@candela.example", password: "incorrect" })
      .expect(401);
  });
  it("issues a protected JWT cookie without exposing password hashes", async () => {
    const result = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@candela.example", password: "DemoUser!2026" })
      .expect(200);
    assert.match(result.headers["set-cookie"][0], /HttpOnly/);
    assert.match(result.headers["set-cookie"][0], /SameSite=Strict/);
    assert.equal(result.body.user.password_hash, undefined);
    const p = await operator.get("/api/auth/profile").expect(200);
    assert.equal(p.body.user.role, "ADMIN");
    assert.equal(p.body.user.password_hash, undefined);
  });
  it("blocks users from every administrator mutation and dedicated admin login", async () => {
    await operator.get("/api/admin/requests").expect(403);
    await operator.get("/api/admin/users").expect(403);
    await operator.put("/api/admin/users/1/approve").send({}).expect(403);
    await operator.put("/api/admin/users/1/reject").send({}).expect(403);
    await operator
      .put("/api/electricity/rate")
      .send({ unit_cost: 9 })
      .expect(403);
    await request(app)
      .post("/api/auth/admin-login")
      .send({ email: "admin@candela.example", password: "DemoUser!2026" })
      .expect(403);
  });
  it("validates registration, rejects privilege fields and normalizes email", async () => {
    await request(app)
      .post("/api/auth/register")
      .send({ ...registration, confirm_password: "different" })
      .expect(400);
    await request(app)
      .post("/api/auth/register")
      .send({ ...registration, role: "MODERATOR" })
      .expect(400);
    const r = await request(app)
      .post("/api/auth/register")
      .send({ ...registration, email: "INTEGRATION@example.com" })
      .expect(201);
    assert.equal(r.body.user.email, registration.email);
    assert.equal(r.body.user.role, "ADMIN");
    assert.equal(r.body.user.approval_status, "PENDING");
    assert.equal(r.body.user.password_hash, undefined);
    const stored = await User.scope("withPassword").findByPk(r.body.user.id);
    assert.match(stored.password_hash, /^\$2[aby]\$/);
    await request(app)
      .post("/api/auth/register")
      .send(registration)
      .expect(409);
  });
  it("displays exact pending approval message and approves atomically with history", async () => {
    const pending = await request(app)
      .post("/api/auth/login")
      .send({ email: registration.email, password: registration.password })
      .expect(403);
    assert.equal(
      pending.body.message,
      "Your registration is pending approval.",
    );
    const list = await admin
      .get("/api/admin/requests")
      .query({ limit: 100 })
      .expect(200);
    const applicant = list.body.data.find(
      (u) => u.email === registration.email,
    );
    assert.ok(applicant);
    await admin
      .put(`/api/admin/users/${applicant.id}/approve`)
      .send({ remarks: "Verified integration test" })
      .expect(200);
    await admin
      .put(`/api/admin/users/${applicant.id}/reject`)
      .send({})
      .expect(409);
    await request(app)
      .post("/api/auth/login")
      .send({ email: registration.email, password: registration.password })
      .expect(200);
    const history = await ApprovalHistory.findOne({
      where: { user_id: applicant.id },
    });
    assert.equal(history.action, "APPROVED");
    assert.ok(history.admin_id);
    assert.ok(history.action_date);
    const h = await admin.get("/api/admin/history").expect(200);
    assert.ok(
      h.body.data.some(
        (r) =>
          r.applicant.email === registration.email && r.administrator.full_name,
      ),
    );
  });
  it("rejects a registration and keeps rejected users out", async () => {
    const form = { ...registration, email: "rejected-integration@example.com" };
    const r = await request(app)
      .post("/api/auth/register")
      .send(form)
      .expect(201);
    await admin
      .put(`/api/admin/users/${r.body.user.id}/reject`)
      .send({ remarks: "No assignment" })
      .expect(200);
    const result = await request(app)
      .post("/api/auth/login")
      .send({ email: form.email, password: form.password })
      .expect(403);
    assert.equal(result.body.code, "REGISTRATION_REJECTED");
    const rejected = await admin
      .get("/api/admin/users")
      .query({ status: "REJECTED" })
      .expect(200);
    assert.ok(rejected.body.data.find((u) => u.id === r.body.user.id));
  });
  it("rejects cross-origin mutations and clears the session on logout", async () => {
    await admin
      .put("/api/electricity/rate")
      .set("Origin", "https://untrusted.example")
      .send({ unit_cost: 5 })
      .expect(403);
    const agent = request.agent(app);
    await agent
      .post("/api/auth/login")
      .send({ email: registration.email, password: registration.password })
      .expect(200);
    await agent.post("/api/auth/logout").expect(200);
    await agent.get("/api/auth/profile").expect(401);
  });
});
describe("Database-driven monitoring and electricity costs", () => {
  it("fetches all locations, divisions, wattages, bulbs and details", async () => {
    const locations = await operator
      .get("/api/locations")
      .query(range)
      .expect(200);
    assert.equal(locations.body.data.length, 4);
    assert.equal(locations.body.data[0].name, "NIT Warangal");
    const location = await operator
      .get(`/api/locations/${locationId}`)
      .query(range)
      .expect(200);
    assert.equal(location.body.location_name, "NIT Warangal");
    const divisions = await operator
      .get(`/api/locations/${locationId}/divisions`)
      .query(range)
      .expect(200);
    assert.equal(divisions.body.data.length, 7);
    const detail = await operator
      .get(`/api/divisions/${divisionId}`)
      .query(range)
      .expect(200);
    assert.equal(detail.body.location.location_name, "NIT Warangal");
    const wattages = await operator
      .get(`/api/divisions/${divisionId}/wattages`)
      .query(range)
      .expect(200);
    assert.equal(wattages.body.data.length, 7);
    const bulbs = await operator
      .get(`/api/divisions/${divisionId}/bulbs/40`)
      .query(range)
      .expect(200);
    assert.ok(bulbs.body.data.every((b) => b.wattage === 40));
    assert.ok(bulbs.body.data[0].last_updated);
    await operator
      .get(`/api/divisions/${divisionId}/bulbs`)
      .query(range)
      .expect(200);
  });
  it("returns consistent measured totals at every hierarchy level", async () => {
    const summary = (
      await operator.get("/api/monitoring/summary").query(range).expect(200)
    ).body;
    const locations = (
      await operator.get("/api/locations").query(range).expect(200)
    ).body.data;
    assert.equal(
      locations.reduce((s, r) => s + r.total_bulbs, 0),
      summary.total_bulbs,
    );
    assert.equal(
      new Decimal(
        locations.reduce((s, r) => s.plus(r.units_consumed), new Decimal(0)),
      ).toNumber(),
      summary.units_consumed,
    );
    assert.equal(
      summary.bulbs_on + summary.bulbs_off + summary.bulbs_unknown,
      summary.total_bulbs,
    );
    for (const location of locations) {
      const divisions = (
        await operator
          .get(`/api/locations/${location.id}/divisions`)
          .query(range)
          .expect(200)
      ).body.data;
      assert.equal(
        divisions
          .reduce((s, d) => s.plus(d.units_consumed), new Decimal(0))
          .toNumber(),
        location.units_consumed,
      );
    }
    const wattages = (
      await operator
        .get(`/api/divisions/${divisionId}/wattages`)
        .query(range)
        .expect(200)
    ).body.data;
    for (const w of wattages) {
      const bulbs = (
        await operator
          .get(`/api/divisions/${divisionId}/bulbs/${w.wattage}`)
          .query({ ...range, limit: 100 })
          .expect(200)
      ).body.data;
      assert.equal(
        bulbs
          .reduce((s, b) => s.plus(b.units_consumed), new Decimal(0))
          .toNumber(),
        w.units_consumed,
      );
      assert.equal(
        w.total_cost,
        money(w.units_consumed, summary.rate.unit_cost),
      );
    }
  });
  it("paginates and filters bulbs and reading histories", async () => {
    const first = (
      await operator
        .get(`/api/divisions/${divisionId}/bulbs`)
        .query({ ...range, limit: 2, page: 1 })
        .expect(200)
    ).body;
    const second = (
      await operator
        .get(`/api/divisions/${divisionId}/bulbs`)
        .query({ ...range, limit: 2, page: 2 })
        .expect(200)
    ).body;
    assert.equal(first.data.length, 2);
    assert.notEqual(first.data[0].id, second.data[0].id);
    assert.ok(first.pagination.total > 2);
    const on = (
      await operator
        .get(`/api/divisions/${divisionId}/bulbs`)
        .query({ status: "ON" })
        .expect(200)
    ).body;
    assert.ok(on.data.every((b) => b.status === "ON"));
    const search = (
      await operator
        .get(`/api/divisions/${divisionId}/bulbs`)
        .query({ search: exampleBulb.bulb_code })
        .expect(200)
    ).body;
    assert.equal(search.data.length, 1);
    const energy = (
      await operator
        .get(`/api/bulbs/${exampleBulb.id}/energy`)
        .query({ ...range, limit: 2 })
        .expect(200)
    ).body;
    assert.equal(energy.data.length, 2);
    assert.ok(energy.pagination.pages > 1);
    const status = (
      await operator.get(`/api/bulbs/${exampleBulb.id}/status`).expect(200)
    ).body;
    assert.ok(["ON", "OFF"].includes(status.latest.status));
    assert.equal(
      status.latest.total_cost,
      money(status.latest.units_consumed, status.rate.unit_cost),
    );
  });
  it("returns empty datasets without fabricating readings", async () => {
    const future = "2090-01-01";
    const a = (
      await operator
        .get("/api/analytics/consumption")
        .query({ from: future, to: future })
        .expect(200)
    ).body;
    assert.equal(a.daily.length, 1);
    assert.equal(a.daily[0].units_consumed, 0);
    assert.equal(a.summary.units_consumed, 0);
    assert.ok(a.summary.total_bulbs > 0);
    await operator.get("/api/locations/9999999").expect(404);
    await operator.get("/api/divisions/not-an-id").expect(400);
    await operator
      .get(`/api/divisions/${divisionId}/bulbs`)
      .query({ limit: 1000 })
      .expect(400);
    await operator
      .get("/api/monitoring/summary")
      .query({ from: "2026-02-30", to: "2026-03-03" })
      .expect(400);
    await operator
      .get("/api/monitoring/summary")
      .query({ from: "2026-03-03", to: "2026-03-01" })
      .expect(400);
  });
  it("provides all six analytics datasets and scoped summaries", async () => {
    const analytics = (
      await operator.get("/api/analytics/consumption").query(range).expect(200)
    ).body;
    assert.equal(analytics.daily.length, 7);
    assert.equal(analytics.locations.length, 4);
    assert.equal(analytics.wattages.length, 7);
    assert.ok(analytics.divisions.length > 7);
    assert.equal(
      analytics.daily
        .reduce((s, d) => s.plus(d.units_consumed), new Decimal(0))
        .toNumber(),
      analytics.summary.units_consumed,
    );
    const scoped = (
      await operator
        .get("/api/analytics/consumption")
        .query({ ...range, location_id: locationId, division_id: divisionId })
        .expect(200)
    ).body;
    const division = (
      await operator
        .get(`/api/divisions/${divisionId}`)
        .query(range)
        .expect(200)
    ).body;
    assert.equal(
      scoped.summary.units_consumed,
      division.summary.units_consumed,
    );
    const cost = (
      await operator.get("/api/analytics/cost").query(range).expect(200)
    ).body;
    assert.equal(cost.daily.length, 7);
    const status = (
      await operator.get("/api/analytics/status-distribution").expect(200)
    ).body;
    assert.equal(
      status.data.reduce((s, d) => s + d.value, 0),
      analytics.summary.total_bulbs,
    );
  });
  it("updates the tariff, retains history and recalculates costs without changing energy", async () => {
    const before = (
      await operator
        .get("/api/electricity/cost-summary")
        .query(range)
        .expect(200)
    ).body;
    const oldRate = (await operator.get("/api/electricity/rate").expect(200))
      .body;
    await admin
      .put("/api/electricity/rate")
      .send({ unit_cost: -1 })
      .expect(400);
    await admin
      .put("/api/electricity/rate")
      .send({ unit_cost: 9.125 })
      .expect(200);
    const after = (
      await operator
        .get("/api/electricity/cost-summary")
        .query(range)
        .expect(200)
    ).body;
    assert.equal(before.units_consumed, after.units_consumed);
    assert.equal(after.total_cost, money(after.units_consumed, 9.125));
    const h = (await admin.get("/api/electricity/rate-history").expect(200))
      .body;
    assert.ok(h.pagination.total >= 2);
    assert.ok(h.data[0].administrator.full_name);
    await admin
      .put("/api/electricity/rate")
      .send({ unit_cost: oldRate.unit_cost })
      .expect(200);
  });
  it("handles IST day boundaries and exact decimal rounding", () => {
    const r = rangeFor({ from: "2026-11-25", to: "2026-11-25" });
    assert.equal(r.start, "2026-11-24T18:30:00.000Z");
    assert.equal(r.end, "2026-11-25T18:30:00.000Z");
    assert.equal(money("150", "8"), 1200);
    assert.equal(money("0.1", "0.2"), 0.02);
    assert.equal(money("1.005", "1"), 1.01);
  });
});
describe("Controller authentication and exactly-once energy ingestion", () => {
  const baseTime = Date.now() - 180000;
  const time = (offset) => new Date(baseTime + offset).toISOString();
  const send = (payload, apiKey = key) =>
    request(app)
      .post("/api/controller/energy-update")
      .set("x-api-key", apiKey)
      .send(payload);
  const payload = (overrides) => ({
    controller_id: controllerId,
    bulb_id: baselineBulb.id,
    status: "ON",
    cumulative_kwh: 100,
    timestamp: time(0),
    event_id: "baseline",
    ...overrides,
  });
  before(async () => {
    await Controller.create({
      id: controllerId,
      name: "Integration device",
      api_key_hash: keyHash(key),
      enabled: true,
    });
    baselineBulb = await Bulb.create({
      division_id: divisionId,
      controller_id: controllerId,
      bulb_name: "Test cumulative meter",
      bulb_code: "TEST-CUMULATIVE",
      wattage: 40,
      installation_date: "2026-01-01",
      is_active: true,
      reading_mode: "CUMULATIVE",
    });
    intervalBulb = await Bulb.create({
      division_id: divisionId,
      controller_id: controllerId,
      bulb_name: "Test interval meter",
      bulb_code: "TEST-INTERVAL",
      wattage: 12,
      installation_date: "2026-01-01",
      is_active: true,
      reading_mode: "INTERVAL",
    });
  });
  it("requires an authorized device key and a bulb assigned to the controller", async () => {
    await send(payload({}), "bad-key").expect(401);
    await send(payload({ bulb_id: exampleBulb.id })).expect(403);
    await send(payload({ controller_id: "MISSING" })).expect(401);
    await send(payload({ cumulative_kwh: -1 })).expect(400);
    await send(
      payload({ timestamp: new Date(Date.now() + 600000).toISOString() }),
    ).expect(400);
    await send(payload({ cumulative_kwh: 0.1234567 })).expect(400);
  });
  it("treats the first cumulative reading as a zero-energy baseline", async () => {
    const r = await send(payload({})).expect(201);
    assert.equal(r.body.energy_added, 0);
    assert.equal(r.body.baseline, true);
    assert.equal(
      await EnergyReading.sum("energy_consumed", {
        where: { bulb_id: baselineBulb.id },
      }),
      0,
    );
  });
  it("adds only measured differences and keeps status history", async () => {
    const r = await send(
      payload({
        cumulative_kwh: 100.125,
        timestamp: time(10000),
        event_id: "second",
        status: "OFF",
      }),
    ).expect(201);
    assert.equal(r.body.energy_added, 0.125);
    const s = await operator
      .get(`/api/bulbs/${baselineBulb.id}/status`)
      .expect(200);
    assert.equal(s.body.latest.status, "OFF");
    assert.equal(Number(s.body.latest.units_consumed), 0.125);
    assert.equal(
      await BulbStatus.count({ where: { bulb_id: baselineBulb.id } }),
      2,
    );
  });
  it("accepts retry payloads without counting them again and rejects conflicting retries", async () => {
    const p = payload({
      cumulative_kwh: 100.125,
      timestamp: time(10000),
      event_id: "second",
      status: "OFF",
    });
    const r = await send(p).expect(200);
    assert.equal(r.body.duplicate, true);
    assert.equal(r.body.energy_added, 0);
    await send({ ...p, cumulative_kwh: 101 }).expect(409);
    await send({ ...p, status: "ON" }).expect(409);
    assert.equal(
      await EnergyReading.count({ where: { bulb_id: baselineBulb.id } }),
      2,
    );
  });
  it("rejects out-of-order values, meter resets, and mixed reading modes", async () => {
    const out = await send(
      payload({
        cumulative_kwh: 100.05,
        timestamp: time(5000),
        event_id: "late",
      }),
    ).expect(409);
    assert.equal(out.body.code, "OUT_OF_ORDER");
    const reset = await send(
      payload({ cumulative_kwh: 2, timestamp: time(20000), event_id: "reset" }),
    ).expect(409);
    assert.equal(reset.body.code, "METER_RESET");
    await send({
      controller_id: controllerId,
      bulb_id: baselineBulb.id,
      reading_type: "INTERVAL",
      interval_kwh: 2,
      status: "ON",
      timestamp: time(30000),
    }).expect(409);
    assert.equal(
      await EnergyReading.sum("energy_consumed", {
        where: { bulb_id: baselineBulb.id },
      }),
      0.125,
    );
  });
  it("serializes concurrent retries so precisely one increment is recorded", async () => {
    const p = payload({
      cumulative_kwh: 100.25,
      timestamp: time(40000),
      event_id: "concurrent",
    });
    const responses = await Promise.all([send(p), send(p), send(p)]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 200, 201]);
    assert.equal(
      await EnergyReading.sum("energy_consumed", {
        where: { bulb_id: baselineBulb.id },
      }),
      0.25,
    );
  });
  it("supports provisioned interval meters and prevents interval retry double counting", async () => {
    const p = {
      controller_id: controllerId,
      bulb_id: intervalBulb.id,
      status: "ON",
      reading_type: "INTERVAL",
      interval_kwh: 0.375,
      timestamp: time(0),
      event_id: "interval-1",
    };
    const first = await send(p).expect(201);
    assert.equal(first.body.energy_added, 0.375);
    await send(p).expect(200);
    await send({
      ...p,
      timestamp: time(5000),
      event_id: "interval-2",
      interval_kwh: 0.125,
    }).expect(201);
    assert.equal(
      await EnergyReading.sum("energy_consumed", {
        where: { bulb_id: intervalBulb.id },
      }),
      0.5,
    );
  });
  it("surfaces ingested controller updates in dashboard totals", async () => {
    const rows = await operator
      .get(`/api/divisions/${divisionId}/bulbs/40`)
      .query({ ...range, search: baselineBulb.bulb_code })
      .expect(200);
    assert.equal(rows.body.data[0].units_consumed, 0.25);
    assert.equal(rows.body.data[0].status, "ON");
    const energy = await operator
      .get(`/api/bulbs/${baselineBulb.id}/energy`)
      .query(range)
      .expect(200);
    assert.equal(energy.body.pagination.total, 3);
  });
});
