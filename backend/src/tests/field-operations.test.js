import { test, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../app.js";
import { User, sequelize } from "../models/index.js";
import { rows } from "../services/faults.js";

after(() => sequelize.close());
function session(id) {
  return (
    "candela_session=" +
    jwt.sign({ sub: id }, process.env.JWT_SECRET, {
      issuer: "candela-technologies",
      audience: "candela-technologies-app",
      expiresIn: "5m",
    })
  );
}
test("a site administrator can repair a local ticket and a viewer can read the verified history", async () => {
  const [division] = await rows(
    "SELECT id,location_id FROM divisions ORDER BY id LIMIT 1",
  );
  const [other] = await rows("SELECT id FROM locations WHERE id<>$1 LIMIT 1", [
    division.location_id,
  ]);
  const [admin] = await rows(
    "SELECT id FROM users WHERE role='MODERATOR' AND approval_status='APPROVED' LIMIT 1",
  );
  const [viewer] = await rows(
    "SELECT id FROM users WHERE role='ADMIN' AND approval_status='APPROVED' AND access_role IS DISTINCT FROM 'LOCATION_ADMIN' LIMIT 1",
  );
  const user = await User.create({
    full_name: "Scoped repair account",
    email: "ticket-scope@candela.test",
    password_hash: "fixture",
    role: "ADMIN",
    designation: "repairs",
    contact_number: "1234567890",
    approval_status: "APPROVED",
  });
  const putAccess = (body) =>
    request(app)
      .put("/api/admin/users/" + user.id + "/access")
      .set("Cookie", session(admin.id))
      .send(body);
  await putAccess({ role: "LOCATION_ADMIN" }).expect(400);
  await putAccess({
    role: "LOCATION_ADMIN",
    location_id: division.location_id,
  }).expect(200);
  const local = session(user.id);
  const [controller] = await rows(
    "INSERT INTO equipment_controllers(device_id,name,division_id,ct_count) VALUES('FIELD-TEST-ONLY','Repair fixture',$1,1) RETURNING id",
    [division.id],
  );
  const [group] = await rows(
    "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id) VALUES($1,'RLY1','CT1','Repair circuit',$2) RETURNING id",
    [controller.id, division.id],
  );
  const [incident] = await rows(
    "INSERT INTO equipment_incidents(group_id,code,priority,message,details,opened_at,last_at) VALUES($1,'low','warning','Fixture loss',$2,now(),now()) RETURNING id",
    [group.id, JSON.stringify({ load: { estimatedFailed: 2 } })],
  );
  const [ticket] = await rows(
    "SELECT id FROM service_tickets WHERE incident_id=$1",
    [incident.id],
  );
  const url = "/api/field/tickets/" + ticket.id;
  const get = (target, token = local) =>
    request(app).get(target).set("Cookie", token);
  const change = (action, revision, extra = {}, token = local) =>
    request(app)
      .post(url + "/action")
      .set("Cookie", token)
      .send({ action, revision, ...extra });
  try {
    const detail = (await get(url).expect(200)).body;
    assert.equal(detail.ticket.affected_estimate, "2");
    await change(
      "assign",
      1,
      { technician: "Asha" },
      session(viewer.id),
    ).expect(403);
    await change("verify", 1, { verification: "Checked" }).expect(409);
    await change("assign", 1, { technician: "Asha" }).expect(204);
    await change("assign", 1, { technician: "Old tab" }).expect(409);
    await change("start", 2).expect(204);
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSPsAAAAASUVORK5CYII=";
    await request(app)
      .post(url + "/photos")
      .set("Cookie", local)
      .send({ phase: "before", image: png })
      .expect(201);
    await request(app)
      .post(url + "/photos")
      .set("Cookie", local)
      .send({
        phase: "after",
        image:
          "data:image/png;base64," +
          Buffer.from("invalid photo").toString("base64"),
      })
      .expect(400);
    await change("repair", 3, {
      notes: "Changed lamp",
      cost: 84.5,
      components: "30 W lamp",
    }).expect(204);
    await change("verify", 4).expect(400);
    await change("verify", 4, {
      verification: "Confirmed steady group current",
    }).expect(204);
    await change("close", 5).expect(204);
    const completed = (await get(url, session(viewer.id)).expect(200)).body;
    assert.equal(completed.ticket.status, "closed");
    assert.deepEqual(
      completed.events.map((e) => e.status),
      ["assigned", "repairing", "repaired", "verified", "closed"],
    );
    assert.equal(Number(completed.ticket.cost), 84.5);
    await get(url + "/photos/" + completed.photos[0].id)
      .expect("Content-Type", /png/)
      .expect(200);
    await request(app)
      .post(url + "/photos")
      .set("Cookie", local)
      .send({ phase: "after", image: png })
      .expect(409);
    const pos = "/api/field/pins/circuit/" + group.id,
      coordinates = { latitude: 17.98, longitude: 79.53 };
    await request(app)
      .put(pos)
      .set("Cookie", local)
      .send(coordinates)
      .expect(204);
    const markers = (await get("/api/field/pins").expect(200)).body.markers;
    assert.ok(
      markers.some(
        (m) =>
          m.kind === "circuit" &&
          m.id === group.id &&
          m.latitude === coordinates.latitude,
      ),
    );
    const overview = (await get("/api/field/overview").expect(200)).body.totals;
    assert.equal(
      overview.lights,
      overview.on + overview.off + overview.unknown + overview.possible,
    );
    assert.equal(overview.possible, 0);
    const [otherDivision] = await rows(
      "SELECT id FROM divisions WHERE location_id=$1 LIMIT 1",
      [other.id],
    );
    await rows(
      "UPDATE equipment_relays SET division_id=$2,name='Moved fixture' WHERE id=$1",
      [group.id, otherDivision.id],
    );
    const historical = (await get(url).expect(200)).body.ticket;
    assert.equal(historical.circuit, "Repair circuit");
    assert.equal(historical.opened_location_id, division.location_id);
    await rows("UPDATE equipment_relays SET division_id=$2 WHERE id=$1", [
      group.id,
      division.id,
    ]);
    await putAccess({ role: "LOCATION_ADMIN", location_id: other.id }).expect(
      200,
    );
    await get(url).expect(404);
    await get(url + "/photos/" + completed.photos[0].id).expect(404);
    await request(app)
      .put(pos)
      .set("Cookie", local)
      .send(coordinates)
      .expect(404);
    await get("/api/field/overview?location_id=" + division.location_id).expect(
      403,
    );
  } finally {
    for (const table of ["ticket_photos", "ticket_events"])
      await rows("DELETE FROM " + table + " WHERE ticket_id=$1", [ticket.id]);
    await rows("DELETE FROM service_tickets WHERE id=$1", [ticket.id]);
    await rows("DELETE FROM equipment_incidents WHERE id=$1", [incident.id]);
    await rows("DELETE FROM field_markers WHERE group_id=$1", [group.id]);
    await rows("DELETE FROM equipment_relays WHERE id=$1", [group.id]);
    await rows("DELETE FROM equipment_controllers WHERE id=$1", [
      controller.id,
    ]);
    await rows("DELETE FROM access_changes WHERE account_id=$1", [user.id]);
    await user.destroy();
  }
});
