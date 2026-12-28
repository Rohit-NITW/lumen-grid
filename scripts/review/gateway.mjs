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
  "postgres://candela_review:candela_local_only@127.0.0.1:55483/candela_review";
if (
  process.env.DATABASE_URL !== expectedDb ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9199" ||
  process.env.FIREBASE_DATABASE_EMULATOR_HOST !== "127.0.0.1:9100" ||
  process.env.GOOGLE_CLOUD_PROJECT !== "demo-candela-complete" ||
  process.env.STAGE2_STORE_PATH !==
    resolve(".data/complete-review/waveforms.sqlite")
)
  throw Error("Review environment required");
import { Storage, path } from "../../stage2/Backend/storage.mjs";
import { calibrate } from "../../stage2/Backend/signal.mjs";

const project = "demo-candela-complete",
  device = {
    device: "LG001",
    relay: "RLY1",
    ct: "CT1",
    ratedWatts: 30,
    tariff: 8,
  };
const channel = path(device),
  base = "relayStage1/LG001/RLY1",
  source = "stage2Raw/" + channel,
  receipts = "stage2Ack/" + channel;
const epoch = Date.now(),
  boot = "00000001-" + randomBytes(4).toString("hex"),
  session = boot + "-00000001";
const timeValue = { ".sv": "timestamp" };
const authEndpoint =
  "http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:";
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
  const url = new URL("http://127.0.0.1:9100/" + key + ".json");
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
            index === 0 ? 0.143 : 0.146,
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
    const b = frame(seedBoot, seq, time, cycle % 4 !== 1);
    b.uptimeMs = seq * 30000;
    storage.ingest(device, b);
  }
  console.log("Seeded 720 synthetic frames and two review reference profiles.");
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
  gateway = await identity("gateway@candela.example", "ReviewDevice-Only!2026");
  uid = gateway.localId;
  await rtdb("gatewayRegistry/LG001", "owner", "PUT", {
    enabled: true,
    writerUid: uid,
  });
  await rtdb("relayOperators/LG001/" + moderatorUid, "owner", "PUT", true);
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
  backendTime = Date.now();
  await seedLegacy();
  const existing = await rtdb(source, "owner");
  let pending = existing?.bootId ? existing : null,
    nextTime = 0,
    seq = 0,
    lastHeartbeat = 0,
    lastCommand = null;
  console.log(
    "Virtual LG001 running: TEST/DISABLED. Listed amperes and data are synthetic.",
  );
  for (;;) {
    try {
      const now = Date.now();
      backendTime = now;
      if (now - lastLogin > 45 * 60000) await signIn();
      if (now - lastHeartbeat >= 5000) {
        await rtdb(base + "/health", gateway.idToken, "PUT", {
          mode: "TEST",
          output: "DISABLED",
          session,
          lastSeen: timeValue,
          heartbeatMs: 5000,
          commandTimeoutMs: 20000,
        });
        lastHeartbeat = now;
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
          result: "TEST_RECEIVED",
          processedAt: now,
          acknowledgedAt: timeValue,
        };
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
        const s = storage.session(channel);
        const on =
          s?.status === "running" && s.mode === "observed"
            ? s.expect === "ON"
            : Math.floor((now - epoch) / 180000) % 3 !== 2;
        pending = frame(boot, ++seq, now, on);
        await rtdb(source, gateway.idToken, "PUT", pending);
        // Append synthetic legacy state through the emulator and exercise the portal's exact-ID sync.
        const legacy = {
          deviceId: device.device,
          simulated: true,
          status: on ? "ON" : "OFF",
          current: on ? 0.146 : 0,
          timestamp: now,
        };
        await rtdb(
          "devices/LG001/readings/live-" + pending.batchId,
          "owner",
          "PUT",
          legacy,
        );
        nextTime = now + 8000;
      }
    } catch (e) {
      console.warn("Review gateway retry:", e.message);
    }
    await delay(1000);
  }
}
await start();
