import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Storage } from "../../../stage2/Backend/storage.mjs";
import { historyStatement } from "../services/calibration-history.js";

test("calibration history preserves failed and cancelled attempts, keeps moved circuits scoped and filters recorded IST dates after restart", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "candela-history-"));
  const path = join(dir, "state.sqlite");
  const when = Date.parse("2026-12-29T00:15:00+05:30");
  let store = new Storage(path, () => when);
  t.after(() => {
    store.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const key = "A/B/S",
    other = "Other/B/S";
  const context = {
    relayId: 7,
    locationId: 2,
    divisionId: 4,
    locationName: "Former site",
    divisionName: "Former division",
  };
  const sample = {
    id: "first",
    status: "failed",
    reference: 0.435,
    context,
    message: "Disconnected",
    operator: "fixture",
    simulated: true,
    started: when - 5000,
    off: [1],
    on: [],
  };
  store.save(key, sample);
  store.save(key, { ...sample, id: "next", status: "cancelled" });
  store.commitProfile(key, "completed", {
    completedAt: when,
    context,
    source: "simulated",
    referenceAmps: 0.435,
  });
  store.save(key, { ...sample, id: "completed", status: "complete" });
  store.save(other, { ...sample, id: "other", context: { relayId: 8 } });
  store.save("A/B/OldSensor", { ...sample, id: "old-sensor" });
  store.save("A/B/Wrong", {
    ...sample,
    id: "wrong-group",
    context: { relayId: 99 },
  });
  store.run(
    "INSERT INTO profiles VALUES(?,?,?)",
    key,
    "legacy",
    JSON.stringify({ completedAt: when - 1000, source: "simulated" }),
  );
  store.close();
  store = new Storage(path, () => when);
  const directory = [
    {
      device_id: "A",
      relay_key: "B",
      mapped_sensor: "S",
      group_id: 7,
      location_name: "New site",
      division_name: "New division",
      location_id: 12,
      division_id: 14,
    },
  ];
  function rows(filters = {}, full = false) {
    const { statement, bind } = historyStatement(
      store,
      directory,
      filters,
      full,
    );
    return statement.all(bind);
  }
  assert.deepEqual(
    rows({
      status: "failed",
      sensor: "S",
      location: 2,
      division: 4,
      date: "2026-12-29",
    }).map((r) => r.id),
    ["first"],
  );
  assert.equal(rows({ date: "2026-12-28" }).length, 0);
  assert.equal(rows({ id: "wrong-group" }).length, 0);
  assert.equal(rows({ id: "other" }).length, 0);
  assert.equal(rows({ status: "cancelled" })[0].id, "next");
  assert.equal(
    JSON.parse(rows({ id: "first" }, true)[0].body).message,
    "Disconnected",
  );
  assert.equal(rows({ sensor: "OldSensor" })[0].mappedSensor, "S");
  assert.equal(rows({ id: "completed" }).length, 1);
  assert.equal(rows({ id: "completed" })[0].activeVersion, "completed");
  assert.equal(rows({ id: "legacy", location: 12 })[0].recordedLocation, 0);
  assert.equal(rows({ id: "completed", location: 12 }).length, 0);
  assert.equal(rows({ limit: 1, page: 1 }).length, 2);
});

test("in-progress sessions are listed once and a first upgrade recovers the last pre-journal attempt", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "candela-journal-")),
    path = join(dir, "state.sqlite");
  let now = 10000,
    store = new Storage(path, () => now);
  t.after(() => {
    store.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const key = "DEV/R2/CTa",
    registered = [{ device_id: "DEV", relay_key: "R2", group_id: 22 }];
  store.db.exec(
    "DROP TRIGGER journal_calibration_attempt;DROP TABLE calibration_attempts",
  );
  store.save(key, {
    id: "prior",
    status: "failed",
    started: now,
    reference: 0.1,
  });
  store.close();
  store = new Storage(path, () => now);
  store.save(key, {
    id: "new",
    status: "running",
    started: now,
    expires: now + 1000,
  });
  const list = () => {
    const q = historyStatement(store, registered);
    return q.statement.all(q.bind);
  };
  assert.deepEqual(
    list().map((r) => [r.id, r.status]),
    [
      ["prior", "failed"],
      ["new", "running"],
    ],
  );
  now += 1100;
  assert.equal(list().find((r) => r.id === "new").status, "expired");
  store.session(key);
  assert.equal(list().filter((r) => r.id === "new").length, 1);
});
