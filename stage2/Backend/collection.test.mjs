import test from "node:test";
import assert from "node:assert/strict";
import { Storage } from "./storage.mjs";

test("a timed CT step requires three stable windows and restarts after interruption", (t) => {
  let now = 1800000000000;
  const db = new Storage(":memory:", () => now);
  t.after(() => db.close());
  const k = "LG001/RLY1/CT1",
    boot = "00000001-00000002";
  const health = {
    online: true,
    mode: "TEST",
    output: "DISABLED",
    session: boot + "-00000001",
  };
  db.start(
    k,
    {
      mode: "observed",
      confirmBench: true,
      sampleSeconds: 5,
      stabilizationSeconds: 2,
    },
    "operator",
    health,
  );
  db.collect(k, health, { confirmObserved: true, observedState: "OFF" });
  let n = 0;
  function window(delay, rms = 1, clipped = false) {
    now += delay;
    n++;
    db.capture(
      k,
      {
        timeKnown: true,
        timestamp: now,
        bootId: boot,
        batchId: boot + "-" + n.toString(16).padStart(8, "0"),
        output: "DISABLED",
      },
      { filteredRms: rms, clipped, unstable: false },
      true,
    );
    return db.session(k);
  }
  assert.equal(window(1000).windows.length, 0);
  assert.equal(window(1000).windows.length, 1);
  assert.equal(window(2500, 1, true).windows.length, 0);
  assert.equal(window(2500).windows.length, 1);
  assert.equal(window(2500, 16).windows.length, 2);
  assert.match(window(2600).message, /varied/);
  assert.equal(window(1000).windows.length, 1);
  assert.equal(window(91000).windows.length, 1);
  assert.equal(window(30000).windows.length, 2);
  const accepted = window(31000);
  assert.deepEqual(accepted.off, [1]);
  assert.equal(accepted.expect, "ON");
  assert.equal(accepted.observations[0].capturedAt, now);
});
