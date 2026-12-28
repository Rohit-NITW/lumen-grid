import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import jwt from "jsonwebtoken";
import { alertsRouter } from "../routes/alerts.js";
import { errorHandler } from "../middleware/errors.js";
import { recordFaults, rows } from "../services/faults.js";
import { sequelize } from "../models/index.js";

test("group incidents open once, authorize acknowledgement and recover after fresh readings", async (t) => {
  const app = express();
  app.use(cookieParser(), express.json());
  app.use("/alerts", alertsRouter);
  app.use(errorHandler);
  const [division] = await rows("SELECT id FROM divisions ORDER BY id LIMIT 1");
  const [controller] = await rows(
    "INSERT INTO equipment_controllers(device_id,name,division_id,ct_count) VALUES('TEST-INCIDENT-01','Single channel incident fixture',$1,1) RETURNING id",
    [division.id],
  );
  let group;
  t.after(async () => {
    try {
      await sequelize.transaction(async (tx) => {
        if (group) {
          await sequelize.query("DELETE FROM service_tickets WHERE incident_id IN (SELECT id FROM equipment_incidents WHERE group_id=$1)", {bind:[group.id],transaction:tx});
          for (const table of ["equipment_incidents", "equipment_fault_state"])
            await sequelize.query(
              "DELETE FROM " + table + " WHERE group_id=$1",
              { bind: [group.id], transaction: tx },
            );
          await sequelize.query("DELETE FROM equipment_relays WHERE id=$1", {
            bind: [group.id],
            transaction: tx,
          });
        }
        await sequelize.query("DELETE FROM equipment_controllers WHERE id=$1", {
          bind: [controller.id],
          transaction: tx,
        });
      });
    } finally {
      await sequelize.close();
    }
  });
  [group] = await rows(
    "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id,review_required) VALUES($1,'RLY1','CT1','Incident fixture',$2,false) RETURNING *",
    [controller.id, division.id],
  );
  group.device_id = "TEST-INCIDENT-01";
  const bulbs = [{ bulb_code: "LIGHT-01", wattage: 30 }],
    now = Date.now(),
    client = request(app);
  const [moderator] = await rows(
    "SELECT id FROM users WHERE role='MODERATOR' AND approval_status='APPROVED' ORDER BY id LIMIT 1",
  );
  const [viewer] = await rows(
    "SELECT id FROM users WHERE role='ADMIN' AND approval_status='APPROVED' ORDER BY id LIMIT 1",
  );
  function cookie(u) {
    return (
      "candela_session=" +
      jwt.sign({ sub: u.id }, process.env.JWT_SECRET, {
        issuer: "candela-technologies",
        audience: "candela-technologies-app",
        expiresIn: "2m",
      })
    );
  }
  async function observation(delta, online) {
    await recordFaults(group, bulbs, {
      now: now + delta,
      gateway: { online },
      sample: {
        id: "sample-" + delta,
        timeKnown: true,
        received: now + delta,
        time: now + delta,
        output: "DISABLED",
        state: "OFF",
      },
    });
  }
  for (const dt of [0, 5000, 10000, 10000, 15000]) await observation(dt, false);
  const filter = "/alerts?group_id=" + group.id + "&status=";
  const active = (
    await client
      .get(filter + "active")
      .set("Cookie", cookie(viewer))
      .expect(200)
  ).body;
  assert.equal(active.total, 1);
  assert.equal(active.unread, 1);
  const incident = active.data[0];
  assert.equal(incident.code, "offline");
  assert.deepEqual(incident.details.bulbs, ["LIGHT-01"]);
  const ack = "/alerts/" + incident.id + "/acknowledge";
  await client.post(ack).set("Cookie", cookie(viewer)).send({}).expect(403);
  await client.post(ack).set("Cookie", cookie(moderator)).send({}).expect(204);
  const accepted = (
    await client
      .get(filter + "acknowledged")
      .set("Cookie", cookie(moderator))
      .expect(200)
  ).body;
  assert.equal(accepted.total, 1);
  assert.equal(accepted.unread, 0);
  for (const dt of [20000, 25000, 30000]) await observation(dt, true);
  const resolved = (
    await client
      .get(filter + "resolved")
      .set("Cookie", cookie(viewer))
      .expect(200)
  ).body;
  assert.equal(resolved.total, 1);
  assert.equal(resolved.data[0].id, incident.id);
  assert.ok(resolved.data[0].recovered_at);
  await client.post(ack).set("Cookie", cookie(moderator)).send({}).expect(409);
});
