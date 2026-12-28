import test from "node:test";
import assert from "node:assert/strict";
import { Storage } from "./storage.mjs";

test("an operator and a physical sensor cannot be reserved by competing sessions; an independent controller may run concurrently", (t) => {
  let now = 10000;
  const store = new Storage(":memory:", () => now);
  t.after(() => store.close());
  const start = (key, operator) =>
    store.start(key, { mode: "observed", confirmBench: true }, operator, {
      online: true,
      mode: "TEST",
      output: "DISABLED",
      session: "boot-A",
    });
  start("first/one/current", "staff");
  assert.throws(
    () => start("first/two/separate", "staff"),
    /Stop the other active calibration/,
  );
  assert.throws(
    () => start("first/two/current", "other"),
    /Stop the other active calibration/,
  );
  assert.throws(
    () => start("first/one/another", "other"),
    /Stop the other active calibration/,
  );
  start("second/one/current", "other");
  assert.equal(store.activeTargets().length, 2);
  now += 1800001;
  start("first/two/current", "staff");
  assert.equal(store.activeTargets().length, 1);
});

test("three complete six-window sessions preserve their own version, equipment identity, references, operator and original readings", (t) => {
  let now = 100000;
  const store = new Storage(":memory:", () => now);
  t.after(() => store.close());
  const targets = ["LG001/RLY1/CT1", "LG001/RLY2/CT2", "LG002/RLY1/CT1"];
  const versions = [];
  targets.forEach((key, i) => {
    const [device, relay, ct] = key.split("/");
    const gateway = {
      online: true,
      mode: "TEST",
      output: "DISABLED",
      session: "boot-a",
    };
    const context = {
      device,
      relay,
      ct,
      circuitId: i + 10,
      sensorId: i + 30,
      relayId: i + 10,
      controllerId: i === 2 ? 2 : 1,
      hardwareConfigurationVersion: i + 1,
      bulbs: [{ id: i + 8, code: "B" + i, watts: 30 }],
    };
    store.start(
      key,
      {
        mode: "observed",
        confirmBench: true,
        reference: 0.1 + i * 0.1,
        context,
        groupVersion: 2,
      },
      "operator",
      gateway,
    );
    for (let n = 0; n < 6; n++) {
      const observedState = n % 2 ? "ON" : "OFF";
      store.collect(key, gateway, { confirmObserved: true, observedState });
      now += 6000;
      store.capture(
        key,
        {
          bootId: "boot",
          output: "DISABLED",
          timestamp: now,
          batchId: "batch" + n,
        },
        { filteredRms: n % 2 ? 50 + i : 2 },
        true,
      );
    }
    const profile = store.profile(key);
    assert.deepEqual(profile.context, context);
    assert.equal(profile.operator, "operator");
    assert.equal(profile.circuitReference.version, profile.profileVersion);
    assert.equal(profile.sensorCalibration.version, profile.profileVersion);
    assert.equal(profile.sensorCalibration.sensorId, context.sensorId);
    assert.equal(
      JSON.parse(
        store.one(
          "SELECT body FROM circuit_reference_versions WHERE channel=? AND version=?",
          key,
          profile.profileVersion,
        ).body,
      ).circuitId,
      context.circuitId,
    );
    assert.equal(
      JSON.parse(
        store.one(
          "SELECT body FROM sensor_calibration_versions WHERE device=? AND sensor=? AND version=?",
          device,
          ct,
          profile.profileVersion,
        ).body,
      ).sensorId,
      context.sensorId,
    );
    assert.equal(profile.onReadings.length, 3);
    assert.equal(profile.offReadings.length, 3);
    assert.equal(profile.observations.length, 6);
    assert.ok(profile.statistics.quality);
    versions.push(profile.profileVersion);
  });
  assert.equal(new Set(versions).size, 3);
  targets.forEach((key, i) => {
    assert.equal(store.profile(key).profileVersion, versions[i]);
    assert.equal(store.profile(key).context.device, key.split("/")[0]);
    assert.equal(store.profile(key).referenceAmps, 0.1 + i * 0.1);
    assert.equal(
      store.one(
        "SELECT version FROM profiles WHERE channel=? AND version=?",
        key,
        versions[(i + 1) % 3],
      ),
      undefined,
    );
  });
});

test("standalone registration accepts multiple independent controllers and identifies shared sensors on their own controller", async () => {
  const { channelsConfig } = await import("./server.mjs");
  const records = channelsConfig(
    JSON.stringify([
      { device: "first", relay: "east", ct: "sensor" },
      { device: "first", relay: "west", ct: "sensor" },
      { device: "second", relay: "east", ct: "sensor" },
    ]),
  );
  assert.deepEqual(
    records.map((c) => c.sensorShared),
    [true, true, false],
  );
  assert.throws(
    () => channelsConfig(JSON.stringify([records[0], records[0]])),
    /physical relay/,
  );
});

test("a three-cycle simulation leaves a steady neighbouring relay and same-number relay on another controller unchanged", async (t) => {
  const { virtualLampState } = await import("../../scripts/review/virtual-load.mjs");
  let now = 100000;
  const storage = new Storage(":memory:", () => now, {source:"simulation"});
  t.after(() => storage.close());
  const target = "controllerA/relay1/ct1";
  const adjacent = "controllerA/relay2/ct2";
  const other = "controllerB/relay1/ct1";
  const hardware = {online:true,mode:"TEST",output:"DISABLED",session:"boot-local"};
  // Each receiver reads the current session only at its own equipment address.
  const output = (key, steady) => virtualLampState({
    calibration:storage.session(key), manual:{generation:0,on:steady}, now, background:!steady
  });
  storage.start(target,{mode:"observed",confirmBench:true,reference:0.75},"operator",hardware);
  for (let capture = 0; capture < 6; capture++) {
    const on = capture % 2 === 1;
    assert.equal(output(target,false),on);
    assert.equal(output(adjacent,true),true);
    assert.equal(output(other,false),false);
    storage.collect(target,hardware,{confirmObserved:true,observedState:on ? "ON":"OFF"});
    now += 6000;
    storage.capture(target,{bootId:"boot",output:"DISABLED",timestamp:now,batchId:"window-"+capture},{filteredRms:on ? 80:2},true);
  }
  assert.equal(storage.session(target).status,"complete");
  assert.equal(storage.session(adjacent),null);
  assert.equal(storage.session(other),null);
});
