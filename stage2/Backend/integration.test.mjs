import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Storage, path } from "./storage.mjs";
import { Coordinator, gatewayView } from "./coordinator.mjs";
import { buildApp, channelsConfig } from "./server.mjs";

const c = {
  device: "LG001",
  relay: "RLY1",
  ct: "CT1",
  ratedWatts: 30,
  tariff: 8,
};
const k = path(c),
  epoch = 1800000000000,
  bootId = "00000001-abcd1234";
function frame(seq, time, amplitude, state = "ON") {
  return {
    deviceId: c.device,
    relayId: c.relay,
    ctId: c.ct,
    bootId,
    sequence: seq,
    timeKnown: time !== 0,
    uptimeMs: seq * 30000,
    batchId: bootId + "-" + seq.toString(16).padStart(8, "0"),
    output: state,
    timestamp: time,
    sampleRateHz: 2000,
    adcBits: 12,
    sampleCount: 400,
    samples: Array.from(
      { length: 400 },
      (_, i) => 2048 + Math.round(amplitude * Math.sin((i * Math.PI) / 20)),
    ),
  };
}
function fixture(file = ":memory:") {
  let time = epoch;
  const now = () => time;
  const storage = new Storage(file, now);
  const h = {
    mode: "LIVE",
    session: "00000001-abcd1234-00000001",
    output: "OFF",
    heartbeatMs: 15000,
    lastSeen: time,
    commandTimeoutMs: 20000,
  };
  let command = null,
    ack = null;
  const io = {
    health: h,
    uploads: [],
    issued: [],
    batch: null,
    online: true,
    verify: async (token) => {
      if (token === "expired") throw Error();
      return token;
    },
    authorized: async (_, uid) => uid === "operator",
    async raw() {
      if (!this.online) throw Error("Disconnected");
      return this.batch;
    },
    async ack(_, receipt) {
      this.uploads.push(receipt);
    },
    async status() {
      return {
        health: h,
        command,
        ack,
        gateway: gatewayView(
          { ...h, lastSeen: this.online ? h.lastSeen : 0 },
          command,
          ack,
          now(),
        ),
      };
    },
    async issue(_, uid, health, prior, state) {
      const id = String(this.issued.length + 1).padStart(20, "0");
      command = {
        commandId: id,
        state,
        mode: h.mode,
        sequence: (prior?.sequence ?? 0) + 1,
        session: health.session,
        expiresAt: now() + 20000,
      };
      this.issued.push(command);
      return id;
    },
    apply() {
      h.output = command.state;
      ack = {
        commandId: command.commandId,
        mode: h.mode,
        session: h.session,
        sequence: command.sequence,
        requestedState: command.state,
        appliedState: command.state,
        result: "APPLIED",
        acknowledgedAt: now(),
      };
    },
  };
  const coord = new Coordinator(storage, io);
  return {
    storage,
    io,
    coord,
    now,
    advance(ms) {
      time += ms;
      h.lastSeen = time;
    },
    set(t) {
      time = t;
      h.lastSeen = t;
    },
  };
}

test("lost ack, reconnect, restart, idempotent replay, unknown wall time and conflicting duplicate", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lumengrid-")),
    file = join(dir, "site.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const f = fixture(file),
    b = frame(1, epoch, 9);
  f.io.batch = b;
  f.io.ack = async () => {
    throw Error("disconnected after commit");
  };
  await assert.rejects(f.coord.sync(c));
  f.storage.close();
  const next = fixture(file);
  t.after(() => next.storage.close());
  next.io.batch = b;
  await next.coord.sync(c);
  assert.deepEqual(next.io.uploads, [
    { batchId: b.batchId, receivedAt: epoch },
  ]);
  assert.equal(next.storage.history(k).length, 1);
  next.io.online = false;
  await assert.rejects(next.coord.sync(c));
  next.io.online = true;
  next.io.batch = frame(2, 0, 20);
  await next.coord.sync(c);
  assert.equal(next.storage.history(k)[0].timeKnown, 0);
  next.io.batch = { ...b, samples: b.samples.map((x) => x + 1) };
  await assert.rejects(next.coord.sync(c), /Conflicting/);
  assert.equal(next.storage.history(k).length, 2);
});

test("guided 30 W reference calibration, operator isolation, startup recovery, restore and cost", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lumengrid-")),
    file = join(dir, "site.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let f = fixture(file);
  await f.coord.operate(c, "start", { reference: 0.15 }, "operator");
  let capturedTime;
  for (let i = 1; i <= 6; i++) {
    if (i === 3) {
      capturedTime = f.now();
      f.storage.close();
      f = fixture(file);
      f.set(capturedTime);
      assert.equal(f.storage.session(k).on.length, 1);
    }
    const on = i % 2 === 0;
    f.io.health.output = on ? "ON" : "OFF";
    await assert.rejects(f.coord.operate(c, "collect", {}, "other"));
    await f.coord.operate(c, "collect", {}, "operator");
    f.advance(6000);
    f.io.batch = frame(i, f.now(), on ? 13 : 1, on ? "ON" : "OFF");
    await f.coord.sync(c);
  }
  const p = f.storage.profile(k);
  assert.equal(f.storage.session(k).status, "complete");
  assert.equal(p.referenceAmps, 0.15);
  for (const [seq, amp, out] of [
    [7, 13, "ON"],
    [8, 1, "OFF"],
  ]) {
    f.advance(30000);
    f.io.batch = frame(seq, f.now(), amp, out);
    await f.coord.sync(c);
  }
  assert.ok(Math.abs(f.storage.history(k)[1].amps - 0.15) < 0.0001);
  assert.equal(f.storage.overview(k).energy.kwh, 0.0005);
  assert.equal(f.storage.overview(k).energy.cost, 0.004);
  const version = f.storage.session(k).id;
  await f.coord.operate(c, "restore", { version }, "operator");
  f.storage.close();
  f = fixture(file);
  assert.deepEqual(f.storage.profile(k), p);
  f.storage.close();
});

test("late arrivals split energy deterministically and clipping makes the next interval unknown", (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  const p = {
    noise: 0,
    baseline: 10,
    offThreshold: 3,
    onThreshold: 6,
    amperesPerCount: 0.01,
  };
  f.storage.run(
    "INSERT INTO profiles VALUES(?,?,?)",
    k,
    "base",
    JSON.stringify(p),
  );
  f.storage.activate(k, "base");
  f.advance(120000);
  f.storage.ingest(c, frame(3, epoch + 120000, 12));
  f.storage.ingest(c, frame(1, epoch, 12));
  assert.equal(f.storage.overview(k).energy.kwh, null);
  f.storage.ingest(c, frame(2, epoch + 60000, 12));
  assert.equal(f.storage.overview(k).energy.kwh, 0.001);
  const clipped = frame(4, epoch + 90000, 10);
  clipped.samples[0] = 4095;
  f.storage.ingest(c, clipped);
  assert.equal(f.storage.overview(k).energy.kwh, 0.00075);
  assert.equal(f.storage.overview(k).alerts[0].message, "ADC clipping");
});

test("automatic calibration requires affirmative commissioning and confirmation, terminates after six applied commands", async (t) => {
  const f = fixture(),
    config = { ...c, automaticCommissioned: true };
  t.after(() => f.storage.close());
  const body = { mode: "automatic", confirmAutomatic: true };
  await assert.rejects(f.coord.operate(c, "start", body, "operator"));
  await assert.rejects(
    f.coord.operate(config, "start", { mode: "automatic" }, "operator"),
  );
  await f.coord.operate(config, "start", body, "operator");
  for (let i = 1; i <= 6; i++) {
    await f.coord.sync(config);
    assert.equal(f.io.issued.length, i);
    f.io.apply();
    await f.coord.sync(config);
    f.advance(6000);
    f.io.batch = frame(
      i,
      f.now(),
      i % 2 === 0 ? 14 : 1,
      i % 2 === 0 ? "ON" : "OFF",
    );
    await f.coord.sync(config);
  }
  await f.coord.sync(config);
  assert.equal(f.io.issued.length, 6);
  assert.equal(f.storage.session(k).status, "complete");
  assert.deepEqual(
    f.io.issued.map((x) => x.state),
    ["OFF", "ON", "OFF", "ON", "OFF", "ON"],
  );
});

test("disconnect during calibration fails closed, reconnect sends no further commands", async (t) => {
  const f = fixture(),
    config = { ...c, automaticCommissioned: true };
  t.after(() => f.storage.close());
  await f.coord.operate(
    config,
    "start",
    { mode: "automatic", confirmAutomatic: true },
    "operator",
  );
  await f.coord.sync(config);
  f.io.online = false;
  await assert.rejects(f.coord.sync(config));
  f.io.online = true;
  await f.coord.sync(config);
  assert.equal(f.storage.session(k).status, "failed");
  assert.equal(f.io.issued.length, 1);
});

test("device restart invalidates guided session; cancellation prevents queued capture", async (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  await f.coord.operate(c, "start", {}, "operator");
  await f.coord.operate(c, "collect", {}, "operator");
  f.io.health.session = "00000002-abcd1234-00000002";
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).status, "failed");
  await f.coord.operate(c, "start", {}, "operator");
  await f.coord.operate(c, "collect", {}, "operator");
  await f.coord.operate(c, "stop", {}, "operator");
  f.advance(6000);
  f.io.batch = frame(1, f.now(), 1, "OFF");
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).off.length, 0);
});

test("HTTP operator auth, gateway state, lookup, paginated measurements, history CSV and JSON API", async (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  for (let i = 1; i <= 125; i++)
    f.storage.ingest(c, frame(i, epoch - i * 1000, 12));
  const app = buildApp({
    storage: f.storage,
    io: f.io,
    channels: [c],
    coordinator: f.coord,
  });
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
    s.on("error", reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port + "/api/" + k;
  const get = (url, token = "operator") =>
    fetch(base + url, { headers: { Authorization: "Bearer " + token } });
  assert.equal((await get("", "expired")).status, 401);
  assert.equal((await get("", "outsider")).status, 403);
  assert.equal((await (await get("")).json()).gateway.online, true);
  const page = await (await get("/history")).json(),
    next = await (await get("/history?before=" + page.nextCursor)).json();
  assert.equal(page.rows.length, 120);
  assert.equal(next.rows.length, 5);
  assert.equal(
    (await (await get("/history.csv")).text()).trim().split("\r\n").length,
    126,
  );
  assert.equal((await get("/history?from=no")).status, 400);
  assert.equal(
    (
      await fetch(base + "/start", {
        method: "POST",
        headers: {
          Authorization: "Bearer operator",
          "Content-Type": "application/json",
        },
        body: '{"reference":0.13}',
      })
    ).status,
    204,
  );
});

test("invalid channel configurations rejected", () => {
  for (const value of [
    [c, c],
    [{ ...c, automaticCommissioned: "false" }],
    [{ ...c, tariff: -4 }],
    [{ ...c, ct: "../other" }],
  ])
    assert.throws(() => channelsConfig(JSON.stringify(value)));
});

test("calibration rejects clipped windows, expires after thirty minutes and preserves the active profile", async (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  f.storage.run(
    "INSERT INTO profiles VALUES(?,?,?)",
    k,
    "old",
    JSON.stringify({ noise: 1, baseline: 8 }),
  );
  f.storage.activate(k, "old");
  await f.coord.operate(c, "start", {}, "operator");
  await f.coord.operate(c, "collect", {}, "operator");
  f.advance(6000);
  f.io.batch = frame(1, f.now(), 5, "OFF");
  f.io.batch.samples[20] = 4095;
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).off.length, 0);
  assert.match(f.storage.session(k).message, /rejected/);
  f.advance(1800000);
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).status, "expired");
  assert.equal(f.storage.profile(k).baseline, 8);
});

test("unknown timestamp and replayed samples from another boot never extend energy across a restart", (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  f.storage.run(
    "INSERT INTO profiles VALUES(?,?,?)",
    k,
    "p",
    JSON.stringify({ offThreshold: 2, onThreshold: 5 }),
  );
  f.storage.activate(k, "p");
  f.storage.ingest(c, frame(1, epoch, 9));
  f.advance(30000);
  const b = frame(1, f.now(), 9);
  b.bootId = "00000002-edcb4321";
  b.batchId = b.bootId + "-00000001";
  f.storage.ingest(c, b);
  assert.equal(f.storage.overview(k).energy.kwh, null);
});

test("aborted automated session does not resume or send a command on backend restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lumengrid-")),
    file = join(dir, "site.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const f = fixture(file),
    cfg = { ...c, automaticCommissioned: true };
  await f.coord.operate(
    cfg,
    "start",
    { mode: "automatic", confirmAutomatic: true },
    "operator",
  );
  await f.coord.sync(cfg);
  f.storage.close();
  const g = fixture(file);
  t.after(() => g.storage.close());
  await g.coord.sync(cfg);
  assert.equal(g.storage.session(k).status, "failed");
  assert.deepEqual(g.io.issued, []);
});

test("an earlier boot cannot satisfy a newly armed calibration even if its wall clock matches", async (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  await f.coord.operate(c, "start", {}, "operator");
  await f.coord.operate(c, "collect", {}, "operator");
  f.advance(6000);
  const stale = frame(5, f.now(), 1, "OFF");
  stale.bootId = "00000001-ffffffff";
  stale.batchId = stale.bootId + "-00000005";
  f.io.batch = stale;
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).off.length, 0);
  assert.equal(f.io.uploads[0].batchId, stale.batchId);
  f.io.batch = frame(6, f.now(), 1, "OFF");
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).off.length, 1);
});

test("upgrading a retained milestone reading preserves its energy, rejects conflicting replay and prorates late arrivals", (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  const prefix = bootId + "-00000001-";
  function legacy(seq, at, amplitude, output) {
    const {
      bootId: _boot,
      sequence,
      uptimeMs,
      timeKnown,
      ...b
    } = frame(seq, at, amplitude, output);
    return { ...b, batchId: prefix + seq };
  }
  const first = legacy(1, epoch, 12, "ON"),
    last = legacy(3, epoch + 60000, 1, "OFF");
  const rms = (b) =>
    Math.sqrt(
      b.samples.reduce((s, x) => s + (x - 2048) ** 2, 0) / b.samples.length,
    );
  for (const b of [first, last])
    f.storage.run(
      "INSERT INTO telemetry VALUES(?,?,?,?,?,?,?)",
      k,
      b.batchId,
      b.timestamp,
      rms(b),
      b.output,
      b.output === "ON" ? 0.15 : 0,
      JSON.stringify({ output: b.output, samples: b.samples }),
    );
  f.storage.run(
    "INSERT INTO intervals VALUES(?,?,?,?,?)",
    k,
    last.batchId,
    last.timestamp,
    0.0005,
    0.004,
  );
  f.advance(60000);
  assert.throws(
    () => f.storage.ingest(c, { ...last, output: "ON" }),
    /differs/,
  );
  f.storage.ingest(c, last);
  assert.equal(f.storage.overview(k).energy.kwh, 0.0005);
  assert.equal(f.storage.history(k)[0].amps, 0);
  const mid = legacy(2, epoch + 30000, 1, "OFF");
  f.storage.ingest(c, mid);
  assert.equal(f.storage.overview(k).energy.kwh, 0.00025);
  assert.equal(f.storage.overview(k).energy.cost, 0.002);
  f.storage.ingest(c, last);
  assert.equal(f.storage.overview(k).energy.kwh, 0.00025);
});

test("an interrupted SQLite write rolls back calibration progress, sample and acknowledgement together", async (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  await f.coord.operate(c, "start", {}, "operator");
  await f.coord.operate(c, "collect", {}, "operator");
  f.advance(6000);
  f.io.batch = frame(1, f.now(), 1, "OFF");
  f.storage.db.exec(
    "CREATE TRIGGER reject_capture BEFORE INSERT ON captures BEGIN SELECT RAISE(ABORT,'test write interruption'); END;",
  );
  await assert.rejects(f.coord.sync(c), /interruption/);
  assert.equal(f.storage.history(k).length, 0);
  assert.equal(f.storage.session(k).off.length, 0);
  assert.equal(f.io.uploads.length, 0);
  f.storage.db.exec("DROP TRIGGER reject_capture");
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).off.length, 1);
  assert.equal(f.io.uploads.length, 1);
  assert.equal(f.storage.history(k).length, 1);
});

test("CT-only operator-observed cycles use fresh ADC windows with inhibited output and issue zero relay commands", async (t) => {
  const f = fixture();
  t.after(() => f.storage.close());
  f.io.health.mode = "TEST";
  f.io.health.output = "DISABLED";
  await assert.rejects(
    f.coord.operate(c, "start", { mode: "observed" }, "operator"),
  );
  await f.coord.operate(
    c,
    "start",
    { mode: "observed", confirmBench: true },
    "operator",
  );
  for (let i = 1; i <= 6; i++) {
    const observedState = i % 2 === 1 ? "OFF" : "ON";
    await assert.rejects(f.coord.operate(c, "collect", {}, "operator"));
    await assert.rejects(
      f.coord.operate(
        c,
        "collect",
        {
          confirmObserved: true,
          observedState: observedState === "OFF" ? "ON" : "OFF",
        },
        "operator",
      ),
    );
    await f.coord.operate(
      c,
      "collect",
      { confirmObserved: true, observedState },
      "operator",
    );
    f.advance(6000);
    if (i === 1) {
      f.io.batch = frame(404, f.now(), 1, "DISABLED");
      f.io.batch.samples[0] = 4095;
      await f.coord.sync(c);
      assert.equal(f.storage.session(k).observations[0].batchId, undefined);
      f.advance(1000);
    }
    f.io.batch = frame(i, f.now(), i % 2 === 1 ? 1 : 12, "DISABLED");
    await f.coord.sync(c);
    const observed = f.storage.session(k).observations.at(-1);
    assert.equal(observed.state, observedState);
    assert.equal(observed.batchId, f.io.batch.batchId);
    assert.equal(observed.capturedAt, f.io.batch.timestamp);
  }
  const profile = f.storage.profile(k);
  assert.equal(profile.source, "operator-observed");
  assert.equal(profile.amperesPerCount, null);
  assert.equal(profile.observations.length, 6);
  f.advance(30000);
  f.io.batch = frame(7, f.now(), 12, "DISABLED");
  await f.coord.sync(c);
  assert.equal(f.storage.history(k)[0].state, "ON");
  assert.equal(f.storage.history(k)[0].amps, null);
  assert.equal(f.io.issued.length, 0);
  await f.coord.operate(
    c,
    "start",
    { mode: "observed", confirmBench: true },
    "operator",
  );
  f.io.health.mode = "LIVE";
  f.io.health.output = "OFF";
  await f.coord.sync(c);
  assert.equal(f.storage.session(k).status, "failed");
});

test("a lost supervision lease prevents the next automatic command", async (t) => {
  const f = fixture(), cfg = { ...c, automaticCommissioned: true };
  t.after(() => f.storage.close());
  await f.coord.operate(cfg, "start", {
    mode: "automatic", supervised: true, confirmAutomatic: true,
  }, "operator");
  const id = f.storage.session(k).id;
  await assert.rejects(f.coord.operate(cfg, "supervise", {sessionId:id}, "another"));
  f.advance(20000);
  await f.coord.operate(cfg, "supervise", {sessionId:id}, "operator");
  assert.equal(f.storage.session(k).supervisionUntil, f.now() + 45000);
  f.advance(46000);
  await f.coord.sync(cfg);
  assert.equal(f.storage.session(k).status, "failed");
  assert.equal(f.io.issued.length, 0);
});
test("stopping simulated automatic capture preserves the active profile and uses simulation feedback", async (t) => {
  const f = fixture(); t.after(() => f.storage.close());
  Object.assign(f.io.health, {mode:"TEST", output:"DISABLED"});
  await f.coord.operate(c,"start",{mode:"observed", confirmBench:true, reviewAuto:true, simulated:true}, "operator");
  await f.coord.operate(c,"stop",{},"operator");
  const result = f.storage.session(k);
  assert.equal(result.status,"cancelled");
  assert.match(result.message,/virtual light/);
  assert.doesNotMatch(result.message,/physical/);
  assert.equal(f.io.issued.length,0);
});
