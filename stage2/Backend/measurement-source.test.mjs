import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Storage } from "./storage.mjs";

test("simulation and physical processes cannot reuse or relabel a calibration database", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "calibration-source-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const source of ["simulation", "physical"]) {
    const path = join(dir, source + ".sqlite");
    let store = new Storage(path, Date.now, { source });
    store.start("device/relay/sensor", {mode:"observed", confirmBench:true, simulated:source !== "simulation"}, "user",
      {online:true, mode:"TEST", output:"DISABLED", session:"boot-A"});
    assert.equal(store.session("device/relay/sensor").simulated, source === "simulation");
    const sessionId = store.session("device/relay/sensor").id;
    store.close();
    assert.throws(() => new Storage(path, Date.now, {source: source === "physical" ? "simulation" : "physical"}), /separate acquisition databases/);
    store = new Storage(path, Date.now, {source});
    assert.equal(store.session("device/relay/sensor").id, sessionId);
    store.close();
  }
});

test("legacy hardware and simulator profiles stay in their original acquisition store during upgrade", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "legacy-source-"));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  for (const [source, label] of [["simulation","synthetic-review-fixture"], ["physical","operator-observed"]]) {
    const filename = join(dir, source + ".sqlite");
    const old = new Storage(filename);
    old.run("INSERT INTO profiles VALUES(?,?,?)","d/r/c","v1",JSON.stringify({source:label}));
    old.activate("d/r/c","v1");
    old.close();
    assert.throws(() => new Storage(filename, Date.now, {source:source === "physical" ? "simulation":"physical"}), /separate acquisition databases/);
    const upgraded = new Storage(filename, Date.now, {source});
    assert.equal(upgraded.profile("d/r/c").source, label);
    upgraded.close();
  }
});
