import test from "node:test";
import assert from "node:assert/strict";
import {
  groupLoad,
  faultsFor,
  advanceFault,
} from "../services/fault-engine.js";
const bulbs = Array.from({ length: 5 }, () => ({
  wattage: 30,
  expected_current: 1,
}));
const group = {
  expected_current: 5,
  tolerance_pct: 15,
  review_required: false,
};
const healthy = { referenceAmps: 5 };
const snapshot = (a, output = "ON", extra = {}) =>
  faultsFor({
    group,
    bulbs,
    profile: healthy,
    gateway: { online: true },
    sample: {
      id: "b",
      received: 1000,
      time: 1000,
      timeKnown: 1,
      state: a ? "ON" : "OFF",
      amps: a,
      output,
    },
    now: 1000,
    ...extra,
  });

test("Five comparable lights at 5 A and a drop to 4 A retain the verified baseline and identify a group abnormality", () => {
  const all = groupLoad(group, bulbs, 5, healthy),
    four = snapshot(4);
  assert.equal(all.estimatedOperating, null);
  assert.equal(four.load.estimatedOperating, null);
  assert.equal(four.load.estimatedFailed, null);
  const off = snapshot(0, "OFF");
  assert.equal(off.load.estimatedFailed, null);
  assert.equal(off.result.find(r => r.code === "no_current").bad, false);
  assert.equal(four.load.healthyAmps, 5);
  assert.equal(four.load.actualAmps, 4);
  assert.equal(four.result.find((r) => r.code === "low").bad, true);
  assert.equal(
    groupLoad(group, [...bulbs, { wattage: 200 }], 4, healthy).estimatedFailed,
    null,
  );
  assert.equal(
    groupLoad({ ...group, review_required: true }, bulbs, 4, healthy)
      .estimatedFailed,
    null,
  );
  assert.equal(groupLoad(group, bulbs, null, healthy).estimatedFailed, null);
});
test("Electrical mismatches distinguish TEST, missing samples and maintenance from actual output", () => {
  assert.equal(
    snapshot(0).result.find((r) => r.code === "no_current").bad,
    true,
  );
  assert.equal(
    snapshot(5, "OFF").result.find((r) => r.code === "off_current").bad,
    true,
  );
  assert.equal(snapshot(7).result.find((r) => r.code === "high").bad, true);
  assert.ok(!snapshot(7, "DISABLED").result.some((r) => r.code === "high"));
  assert.ok(
    !snapshot(7, "ON", { maintenance: true }).result.some(
      (r) => r.code === "high",
    ),
  );
  assert.ok(
    !snapshot(7, "ON", { signal: { clipped: true } }).result.some(
      (r) => r.code === "high",
    ),
  );
  assert.equal(
    snapshot(7, "ON", { signal: { clipped: true } }).result.find(
      (r) => r.code === "saturation",
    ).bad,
    true,
  );
  assert.equal(
    snapshot(7, "ON", { signal: { unstable: true } }).result.find(
      (r) => r.code === "noise",
    ).bad,
    true,
  );
});
test("Alarm has one notification across repeated samples, deduplicates an upload and confirms recovery", () => {
  let s = {},
    events = [];
  for (const [t, tok, bad] of [
    [0, "a", true],
    [5000, "a", true],
    [10000, "b", true],
    [12000, "c", true],
    [14000, "d", true],
    [18000, "e", false],
    [21000, "f", false],
    [29000, "g", false],
  ]) {
    const result = advanceFault(s, { bad, observation: tok }, t);
    s = result.state;
    if (result.event) events.push(result.event);
  }
  assert.deepEqual(events, ["opened", "recovered"]);
});
test("Four field diagnostics require the matching instrument, observation and operating context",()=>{
 const inputs={heartbeat:1000,signalDbm:-108,contactor:"OPEN",contactorExpected:"ON",switchCount:4,daylight:true};
 const active=extra=>snapshot(5,"ON",{diagnostics:inputs,expectedOperation:"OFF",...extra}).result;
 const find=(list,code)=>list.find(r=>r.code===code);
 const codes=["weak_signal","contactor_mismatch","repeated_switching","daytime_lighting"];
 for(const code of codes) assert.equal(find(active(),code)?.bad,true,code);
 assert.equal(find(active(),"weak_signal").observation,1000);
 for(const code of codes) assert.equal(find(active({diagnostics:{}}),code),undefined);
 assert.equal(find(active({maintenance:true}),"contactor_mismatch"),undefined);
 assert.equal(find(active({session:{status:"running"}}),"repeated_switching"),undefined);
 assert.equal(find(active({diagnostics:{...inputs,contactor:"UNKNOWN"}}),"contactor_mismatch"),undefined);
 assert.equal(find(active({expectedOperation:"ON"}),"daytime_lighting")?.bad,false);
 assert.equal(find(active({diagnostics:{...inputs,daylight:false}}),"daytime_lighting")?.bad,false);
 assert.equal(find(active({diagnostics:{...inputs,signalDbm:-102}}),"weak_signal")?.holdActive,true);
 let state={}, event;
 for(const n of [0,0,1,2]) {
  const row=find(active({diagnostics:{...inputs,heartbeat:1000+15000*n}}),"weak_signal");
  const update=advanceFault(state,row,1000+15000*n);state=update.state;event=update.event;
 }
 assert.equal(event,"opened");assert.equal(state.count,3);
});
