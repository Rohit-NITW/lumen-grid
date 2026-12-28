import test from "node:test";
import assert from "node:assert/strict";
import {Storage} from "../../../stage2/Backend/storage.mjs";
import {observedSwitchCount} from "../services/field-diagnostics.js";
test("rapid switching uses time-indexed observed changes, skips reboot boundaries and excludes calibration",()=>{
 const store=new Storage(":memory:",Date.now,{source:"simulation"}), t=Date.now(),channel="one/r/ct";
 try {
  for(const [i,state] of ["ON","OFF","ON","OFF","ON","OFF"].entries()){
   const time=t-(5-i)*10000,id=String(i),boot=i===5?"new":"old";
   store.run("INSERT INTO telemetry(channel,id,time,state) VALUES(?,?,?,?)",channel,id,time,state);
   store.run("INSERT INTO captures(channel,id,received,known,boot,output) VALUES(?,?,?,1,?,'DISABLED')",channel,id,time,boot);
   store.run("INSERT INTO circuit_meter_samples(channel,id,time,volts,intended,stable,source) VALUES(?,?,?,?,?,1,'simulated-meter')",channel,id,time,230,state);
  }
  assert.equal(observedSwitchCount(store,channel,t,true,null),4);
  assert.equal(observedSwitchCount(store,channel,t,false,null),null);
  assert.equal(observedSwitchCount(store,channel,t,true,{status:"running"}),null);
  assert.equal(observedSwitchCount(store,channel,t,true,{status:"complete",finishedAt:t-11000}),0);
  assert.equal(observedSwitchCount(store,"two/r/ct",t,true,null),null);
 } finally {store.close();}
});
