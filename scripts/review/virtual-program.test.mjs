import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readReceiverState,
  writeReceiverState,
  storeReceiverProgram,
} from "./virtual-program.mjs";
import { virtualLampState } from "./virtual-load.mjs";
test("offline receiver follows durable UTC windows across a power restart and reconciles only the newest valid program", () => {
  const dir = mkdtempSync(join(tmpdir(), "lg-receiver-power-")),
    plan = join(dir, "program.json"),
    observed = join(dir, "observed.json");
  try {
    const channel = { device: "Bench", relay: "RLY2" },
      start = 1800000000,
      program = {
        schema: 1,
        deviceId: channel.device,
        relayId: channel.relay,
        mode: "TEST",
        locked: false,
        generation: 4,
        count: 1,
        start,
        end: start + 600,
        spans: [[start + 20, start + 180]],
      };
    const sync = (p, at) =>
      storeReceiverProgram(
        plan,
        p,
        readReceiverState(plan),
        channel,
        at * 1000,
      );
    const local = (at) =>
      virtualLampState({
        now: at * 1000,
        program: readReceiverState(plan),
        lastKnown: readReceiverState(observed)?.on ?? false,
        background: false,
      });
    assert.ok(sync(program, start));
    assert.equal(local(start + 10), false);
    assert.equal(local(start + 30), true);
    writeReceiverState(observed, { on: true });
    // Terminate and restart an isolated receiver process. It has no emulator credentials or network dependency.
    const restarted = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import {readReceiverState} from "./virtual-program.mjs";
      import {virtualLampState} from "./virtual-load.mjs";
      const [file,lamp,now]=process.argv.slice(1);
      process.stdout.write(JSON.stringify(virtualLampState({program:readReceiverState(file),lastKnown:readReceiverState(lamp).on,now:Number(now),background:false})));
    `,
        plan,
        observed,
        String((start + 40) * 1000),
      ],
      {
        cwd: fileURLToPath(new URL(".", import.meta.url)),
        encoding: "utf8",
        env: {},
      },
    );
    assert.equal(restarted.status, 0, restarted.stderr);
    assert.equal(restarted.stdout, "true");
    assert.equal(local(start + 40), true);
    assert.equal(local(start + 181), false);
    assert.equal(local(start + 601), false);
    assert.equal(sync({ ...program, generation: 3 }, start + 30), false);
    assert.equal(sync({ ...program, deviceId: "Other" }, start + 30), false);
    assert.equal(sync({ ...program, generation: 5 }, start + 601), false);
    assert.throws(
      () =>
        sync({ ...program, spans: [[start + 30, start + 170]] }, start + 40),
      /Conflicting/,
    );
    assert.equal(
      sync(
        { ...program, schema: 2, generation: 6, count: 0, spans: [] },
        start + 50,
      ),
      true,
    );
    assert.equal(local(start + 55), true);
    assert.equal(
      sync(
        { ...program, generation: 7, locked: true, count: 0, spans: [] },
        start + 60,
      ),
      true,
    );
    assert.equal(local(start + 65), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
