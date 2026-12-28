import { readFileSync, writeFileSync, renameSync } from "node:fs";
// Local review only. All network destinations below are loopback. The virtual relay always reports DISABLED.
import { setTimeout as delay } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const fromBackend = createRequire(
  new URL("../../stage2/Backend/package.json", import.meta.url),
);
const { initializeApp } = fromBackend("firebase-admin/app"),
  { getAuth } = fromBackend("firebase-admin/auth");
const expectedDb =
  "postgres://candela_review:candela_local_only@127.0.0.1:55484/candela_review";
if (
  process.env.DATABASE_URL !== expectedDb ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9200" ||
  process.env.FIREBASE_DATABASE_EMULATOR_HOST !== "127.0.0.1:9101" ||
  process.env.GOOGLE_CLOUD_PROJECT !== "demo-candela-platform" ||
  process.env.STAGE2_STORE_PATH !==
    resolve(".data/platform-review/waveforms.sqlite")
)
  throw Error("Review environment required");
import { Storage, path } from "../../stage2/Backend/storage.mjs";
import { calibrate } from "../../stage2/Backend/signal.mjs";
import { fleet, channelName } from "./fleet.mjs";
import { virtualLampState } from "./virtual-load.mjs";

const project = "demo-candela-platform";
const fixture = fleet.find(
  (c) => channelName(c) === (process.argv[2] || "LG001/RLY1/CT1"),
);
if (!fixture) throw Error("Unrecognized demo channel");
const device = {
  device: fixture.device,
  relay: fixture.relay,
  ct: fixture.ct,
  ratedWatts: 30 * fixture.count,
  tariff: 8,
};
const primary = device.device === "LG001";
const channel = path(device),
  pair = device.device + "/" + device.relay,
  base = "relayStage1/" + pair,
  source = "stage2Raw/" + channel,
  receipts = "stage2Ack/" + channel;
const epoch = Date.now(),
  boot = "00000001-" + randomBytes(4).toString("hex"),
  session = boot + "-00000001";
const timeValue = { ".sv": "timestamp" };
const authEndpoint =
  "http://127.0.0.1:9200/identitytoolkit.googleapis.com/v1/accounts:";
async function identity(email, password) {
  const call = async (method) =>
    fetch(authEndpoint + method + "?key=review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
  let r = await call("signInWithPassword");
  if (!r.ok) {
    r = await call("signUp");
    if (!r.ok) throw Error("Emulator sign-in failed: " + r.status);
  }
  return r.json();
}
async function rtdb(key, token, method = "GET", value) {
  const url = new URL("http://127.0.0.1:9101/" + key + ".json");
  url.searchParams.set("ns", project);
  const headers = { "Content-Type": "application/json" };
  if (token === "owner") headers.Authorization = "Bearer owner";
  else url.searchParams.set("auth", token);
  const response = await fetch(url, {
    method,
    headers,
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  if (!response.ok)
    throw Error(method + " " + key + " returned " + response.status);
  return response.json();
}
function frame(id, seq, time, on) {
  const amp = on
    ? 36 + 0.6 * Math.sin(seq / 7)
    : 2.5 + 0.14 * Math.sin(seq / 6);
  return {
    deviceId: device.device,
    ctId: device.ct,
    relayId: device.relay,
    output: "DISABLED",
    bootId: id,
    batchId: id + "-" + seq.toString(16).padStart(8, "0"),
    timeKnown: true,
    timestamp: time,
    uptimeMs: Math.max(0, time - epoch),
    sequence: seq,
    adcBits: 12,
    sampleCount: 400,
    sampleRateHz: 2000,
    samples: Array.from({ length: 400 }, (_, i) =>
      Math.round(
        2048 +
          amp *
            (Math.sin((Math.PI * i) / 20) +
              0.12 * Math.sin((3 * Math.PI * i) / 20)) +
          0.6 * Math.cos(i * 0.29 + seq),
      ),
    ),
  };
}
let backendTime = Date.now();
const storage = new Storage(process.env.STAGE2_STORE_PATH, () => backendTime);
storage.db.exec("PRAGMA busy_timeout=10000");
function seedHistory() {
  const seedBoot = "00000001-ae001001";
  const selected = storage.one(
    "SELECT MIN(changed) AS changed FROM profile_changes WHERE channel=? AND version='review-reference-2026-01'",
    channel,
  );
  const seedSize = storage.one(
    "SELECT count(*) AS n FROM telemetry WHERE channel=? AND id LIKE ?",
    channel,
    seedBoot + "-%",
  );
  if (selected?.changed != null && seedSize.n === 720) return;
  const start =
    selected?.changed != null
      ? selected.changed + 300000
      : Date.now() - 6 * 3600000;
  if (selected?.changed == null)
    storage.tx(() => {
      for (const [index, version] of [
        "review-reference-2026-01",
        "review-reference-2026-02",
      ].entries()) {
        const p = {
          ...calibrate(
            [1.85, 1.79, 1.87],
            [25.4, 25.8, 25.7],
            fixture.count * (index === 0 ? 0.143 : 0.146),
          ),
          source: "synthetic-review-fixture",
          fixture: true,
          observations: [],
        };
        storage.run(
          "INSERT INTO profiles VALUES(?,?,?)",
          channel,
          version,
          JSON.stringify(p),
        );
        backendTime = start - 300000 + 60000 * index;
        storage.activate(channel, version);
      }
    });
  backendTime = Date.now();
  for (let seq = 1; seq <= 720; seq++) {
    const time = start + 30000 * seq;
    const cycle = Math.floor((seq - 1) / 40);
    const b = frame(
      seedBoot,
      seq,
      time,
      (cycle + fleet.indexOf(fixture)) % 4 !== 1,
    );
    b.uptimeMs = seq * 30000;
    storage.ingest(device, b);
  }
  console.log("Seeded 720 synthetic frames and two review reference profiles.");
}
// Short measured windows on each demo day make the data-coverage gaps visible in reports.
function seedDailyHistory() {
  const id = "00000001-ae002030",
    version = "review-reference-2026-01";
  const anchor = storage.one(
    "SELECT min(time) AS time FROM telemetry WHERE channel=? AND id LIKE ?",
    channel,
    "00000001-ae001001-%",
  ).time;
  if (!anchor) return;
  const first = anchor - 30 * 86400000;
  if (
    !storage.one(
      "SELECT 1 AS present FROM profile_changes WHERE channel=? AND version=? AND changed=?",
      channel,
      version,
      first - 1000,
    )
  ) {
    storage.run(
      "INSERT INTO profile_changes(channel,changed,version) VALUES(?,?,?)",
      channel,
      first - 1000,
      version,
    );
  }
  for (let day = 0; day < 30; day++) {
    for (let n = 0; n < 15; n++) {
      const seq = 1 + day * 15 + n,
        at = first + day * 86400000 + n * 60000;
      const batchId = id + "-" + seq.toString(16).padStart(8, "0");
      if (
        storage.one(
          "SELECT 1 FROM captures WHERE channel=? AND id=?",
          channel,
          batchId,
        )
      )
        continue;
      const sample = frame(id, seq, at, n < 6 + (day % 7));
      sample.uptimeMs = at - first;
      storage.ingest(device, sample);
    }
  }
}
const accounts = getAuth(initializeApp({ projectId: project }));
const moderatorUid = "candela-review-moderator";
async function ensureOperator() {
  try {
    await accounts.getUser(moderatorUid);
  } catch (e) {
    if (e.code !== "auth/user-not-found") throw e;
    await accounts.createUser({
      uid: moderatorUid,
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    });
  }
}
let gateway,
  uid,
  lastLogin = 0;
async function signIn() {
  await ensureOperator();
  gateway = await identity(
    primary
      ? "gateway@candela.example"
      : "gateway-" + device.device.toLowerCase() + "@candela.example",
    "ReviewDevice-Only!2026",
  );
  uid = gateway.localId;
  await rtdb("gatewayRegistry/" + device.device, "owner", "PUT", {
    enabled: true,
    writerUid: uid,
  });
  await rtdb(
    "relayOperators/" + device.device + "/" + moderatorUid,
    "owner",
    "PUT",
    true,
  );
  lastLogin = Date.now();
}
async function seedLegacy() {
  // Match the exact synthetic ON/OFF changes used for the waveform history.
  // The portal estimator uses the same device time, independent of the upload time.
  const seeded = storage.all(
    "SELECT time,state,amps FROM telemetry WHERE channel=? AND id LIKE '00000001-ae001001-%' ORDER BY time",
    channel,
  );
  const updates = {};
  let prev = "OFF",
    i = 0;
  if (!seeded.length) throw Error("Missing waveform history");
  for (const row of seeded) {
    if (row.state === prev || !["ON", "OFF"].includes(row.state)) continue;
    updates["s19c-ae001001-" + ++i] = {
      timestamp: row.time,
      eventTimestamp: row.time,
      eventSequence: i,
      eventTimeKnown: true,
      sampleUptimeMs: row.time - seeded[0].time + 1000,
      status: row.state,
      previousStatus: prev,
      deviceId: device.device,
      simulated: true,
      current: row.amps,
    };
    prev = row.state;
  }
  if (prev === "ON") {
    const row = seeded.at(-1),
      t = row.time;
    updates["s19c-ae001001-" + ++i] = {
      timestamp: t,
      eventTimestamp: t,
      eventSequence: i,
      eventTimeKnown: true,
      sampleUptimeMs: t - seeded[0].time + 1000,
      status: "OFF",
      previousStatus: "ON",
      deviceId: device.device,
      simulated: true,
      current: 0,
    };
  }
  await rtdb("devices/LG001/readings", "owner", "PATCH", updates);
}
// Model a single TEST receiver. Atomic local storage precedes the Firebase receipt.
const planFile = resolve(
  process.env.REVIEW_DATA,
  primary
    ? "virtual-lg001-program.json"
    : "virtual-" + device.device + "-" + device.relay + "-program.json",
);
const manualFile = resolve(
  process.env.REVIEW_DATA,
  "virtual-" + device.device + "-" + device.relay + "-lamp.json",
);
function readLocal(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
let virtualProgram = readLocal(planFile),
  manualLamp = readLocal(manualFile),
  receiptGeneration = 0;
function acceptsProgram(p, now) {
  return (
    p?.schema === 1 &&
    p.mode === "TEST" &&
    p.deviceId === device.device &&
    p.relayId === device.relay &&
    Number.isSafeInteger(p.generation) &&
    p.generation > 0 &&
    (!virtualProgram || p.generation >= virtualProgram.generation) &&
    p.start <= now &&
    p.end > now &&
    p.end - p.start <= 8 * 86400 &&
    Number.isSafeInteger(p.count) &&
    p.count >= 0 &&
    p.count <= 120 &&
    typeof p.locked === "boolean" &&
    (!p.locked || p.count === 0) &&
    (p.spans || []).length === p.count &&
    (p.spans || []).every(
      ([a, b], i, s) =>
        Number.isInteger(a) &&
        Number.isInteger(b) &&
        a < b &&
        a >= p.start &&
        b <= p.end &&
        (!i || a >= s[i - 1][1]),
    )
  );
}
async function syncVirtualProgram(token, now) {
  const g = await rtdb("automationPrograms/" + pair + "/generation", token);
  if (!g || g === receiptGeneration) return;
  const p = await rtdb("automationPrograms/" + pair, token);
  if (!acceptsProgram(p, now / 1000)) return;
  if (
    virtualProgram &&
    p.generation === virtualProgram.generation &&
    JSON.stringify(p) !== JSON.stringify(virtualProgram)
  )
    throw Error("Conflicting stored schedule generation");
  writeFileSync(planFile + ".tmp", JSON.stringify(p), { mode: 0o600 });
  renameSync(planFile + ".tmp", planFile);
  virtualProgram = p;
  await rtdb("automationReceipts/" + pair, token, "PUT", {
    deviceId: p.deviceId,
    relayId: p.relayId,
    generation: p.generation,
    mode: "TEST",
    receivedAt: timeValue,
    result: "STORED",
  });
  receiptGeneration = p.generation;
}
async function start() {
  for (let tries = 0; ; tries++) {
    try {
      await signIn();
      break;
    } catch (e) {
      if (tries >= 60) throw e;
      await delay(1000);
    }
  }
  seedHistory();
  seedDailyHistory();
  backendTime = Date.now();
  if (primary) await seedLegacy();
  const existing = await rtdb(source, "owner");
  let pending = existing?.bootId ? existing : null,
    nextTime = 0,
    seq = 0,
    effectiveSeconds = 8,
    lastHeartbeat = 0,
    lastCommand = null;
  console.log(
    "Virtual " +
      channel +
      " running in TEST with output DISABLED. Waveforms and amperes are synthetic.",
  );
  for (;;) {
    try {
      const now = Date.now();
      backendTime = now;
      if (now - lastLogin > 45 * 60000) await signIn();
      if (now - lastHeartbeat >= 5000) {
        const settings = await rtdb(
          "stage2Capture/" + channel,
          gateway.idToken,
        );
        const normalSeconds = settings?.normalSeconds ?? 8;
        const interval =
          settings?.expiresAt > now
            ? settings.diagnosticSeconds
            : normalSeconds;
        if (interval !== effectiveSeconds)
          nextTime = Math.min(nextTime, now + interval * 1000);
        effectiveSeconds = interval;
        const capture = {
          version: settings?.version ?? 0,
          normalSeconds,
          effectiveSeconds,
          queued: pending ? 1 : 0,
          dropped: 0,
          invalidWindows: 0,
        };
        await rtdb(base + "/health", gateway.idToken, "PUT", {
          mode: "TEST",
          output: "DISABLED",
          session,
          lastSeen: timeValue,
          heartbeatMs: 5000,
          commandTimeoutMs: 20000,
          capture,
        });
        lastHeartbeat = now;
      }
      // Roll out new rules independently of health/telemetry.
      try {
        await syncVirtualProgram(gateway.idToken, now);
      } catch (e) {
        console.warn("Review schedule retry:", e.message);
      }
      const cmd = await rtdb(base + "/command", gateway.idToken);
      if (
        cmd?.session === session &&
        cmd.mode === "TEST" &&
        cmd.commandId !== lastCommand &&
        cmd.expiresAt > now &&
        ["ON", "OFF"].includes(cmd.state)
      ) {
        const receipt = {
          commandId: cmd.commandId,
          mode: "TEST",
          session,
          sequence: cmd.sequence,
          requestedState: cmd.state,
          appliedState: "DISABLED",
          result:
            virtualProgram?.locked && cmd.state === "ON"
              ? "INVALID"
              : "TEST_RECEIVED",
          processedAt: now,
          acknowledgedAt: timeValue,
        };
        if (receipt.result === "TEST_RECEIVED" && manualLamp?.commandId !== cmd.commandId) {
          manualLamp = {
            commandId: cmd.commandId,
            on: cmd.state === "ON",
            generation: virtualProgram?.generation || 0,
          };
          writeFileSync(manualFile + ".tmp", JSON.stringify(manualLamp), {
            mode: 0o600,
          });
          renameSync(manualFile + ".tmp", manualFile);
          nextTime = 0;
        }
        await rtdb(
          base + "/acknowledgements/TEST/" + cmd.commandId,
          gateway.idToken,
          "PUT",
          receipt,
        );
        lastCommand = cmd.commandId;
      }
      if (pending) {
        const ack = await rtdb(receipts, gateway.idToken);
        if (ack?.batchId === pending.batchId) {
          pending = null;
        } else if (pending.bootId === boot) {
          await rtdb(source, gateway.idToken, "PUT", pending);
        }
      }
      if (!pending && now >= nextTime) {
        const capturedAt = Date.now();
        const on = virtualLampState({
          calibration: storage.session(channel),
          program: virtualProgram,
          manual: manualLamp,
          now: capturedAt,
          background:
            (Math.floor((capturedAt - epoch) / 180000) +
              fleet.indexOf(fixture)) %
              3 !==
            2,
        });
        pending = frame(boot, ++seq, capturedAt, on);
        await rtdb(source, gateway.idToken, "PUT", pending);
        // Append synthetic legacy state through the emulator and exercise the portal's exact-ID sync.
        const legacy = {
          deviceId: device.device,
          simulated: true,
          status: on ? "ON" : "OFF",
          current: on ? 0.146 : 0,
          timestamp: capturedAt,
        };
        if (primary)
          await rtdb(
            "devices/LG001/readings/live-" + pending.batchId,
            "owner",
            "PUT",
            legacy,
          );
        nextTime = capturedAt + effectiveSeconds * 1000;
      }
    } catch (e) {
      console.warn("Review gateway retry:", e.message);
    }
    await delay(1000);
  }
}
await start();
