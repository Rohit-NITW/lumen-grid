import { writeFileSync, renameSync } from "node:fs";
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
import {packReviewWaveform} from "../../stage2/Backend/review-waveform.mjs";
import { Storage, path } from "../../stage2/Backend/storage.mjs";
import { calibrate, waveform } from "../../stage2/Backend/signal.mjs";
import { fleet, channelName, capabilities } from "./fleet.mjs";
import { seedReviewArchive } from "./archive.mjs";
import { watchReviewValue } from "./firebase-stream.mjs";
import { meterObservation } from "../../stage2/Backend/circuit-meter.mjs";
import {readReceiverState,writeReceiverState,storeReceiverProgram} from "./virtual-program.mjs";
import { virtualLampState } from "./virtual-load.mjs";

const project = "demo-candela-platform";
const fixture = fleet.find(
  (c) => channelName(c) === (new URL(import.meta.url).searchParams.get("channel") || process.argv[2] || channelName(fleet[0])),
);
if (!fixture) throw Error("Unrecognized demo channel");
const device = {
  device: fixture.device,
  relay: fixture.relay,
  ct: fixture.ct,
  ratedWatts: (fixture.watts || 30) * fixture.count,
  tariff: 8,
};
const legacyDevice = fleet.find((c) => c.legacyFeed)?.device;
const { Pool } = fromBackend("pg");
const pg = new Pool({connectionString: expectedDb, max: 1, connectionTimeoutMillis: 2000, idleTimeoutMillis: 30000, statement_timeout: 2000});
pg.on("error", e => console.warn("Simulated load connection:", e.message));
const referenceWatts = (fixture.referenceBulbs || fixture.count) * (fixture.watts || 30);
async function installedLoad() {
  const result = await pg.query(
    `SELECT t.installed_watts,t.bulb_count,r.ct_key,
      (SELECT count(*)::integer FROM equipment_relays peers WHERE peers.controller_id=c.id AND peers.ct_key=r.ct_key) AS assignments
     FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id
     JOIN equipment_group_totals t ON t.group_id=r.id WHERE c.device_id=$1 AND r.relay_key=$2 AND c.archived_at IS NULL`,
    [device.device, device.relay],
  );
  const group = result.rows[0];
  if (!group || group.ct_key !== device.ct || group.assignments !== 1) return null;
  return {watts:Number(group.installed_watts),count:Number(group.bulb_count)};
}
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
      signal: AbortSignal.timeout(4500),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
  let r = await call("signInWithPassword");
  if (!r.ok) {
    const reason = (await r.json()).error?.message;
    if (!["EMAIL_NOT_FOUND", "INVALID_LOGIN_CREDENTIALS"].includes(reason))
      throw Error("Emulator sign-in unavailable: " + r.status);
    r = await call("signUp");
    if (!r.ok) throw Error("Emulator sign-in failed: " + r.status);
  }
  return r.json();
}
function localUrl(key) {
  const url = new URL("http://127.0.0.1:9101/" + key + ".json");
  url.searchParams.set("ns", project);
  return url;
}
async function rtdb(key, token, method = "GET", value) {
  const url = localUrl(key);
  const headers = { "Content-Type": "application/json" };
  if (token === "owner") headers.Authorization = "Bearer owner";
  else url.searchParams.set("auth", token);
  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(4500),
    headers,
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  if (!response.ok) {
    const error = Error(method + " " + key + " returned " + response.status);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
function frame(id, seq, time, on, ratio = 1) {
  const amp = on
    ? (36 + 0.6 * Math.sin(seq / 7)) * ratio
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
      Math.min(4095, Math.max(0, Math.round(
        2048 +
          amp *
            (Math.sin((Math.PI * i) / 20) +
              0.12 * Math.sin((3 * Math.PI * i) / 20)) +
          0.6 * Math.cos(i * 0.29 + seq),
      ))),
    ),
  };
}
let backendTime = Date.now();
const storage = new Storage(process.env.STAGE2_STORE_PATH, () => backendTime, { source: "simulation", recover: false });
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
            (referenceWatts / 30) * (index === 0 ? 0.143 : 0.146),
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
    storage.ingest({ ...device, ratedWatts: referenceWatts }, b);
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
let gateway, lastLogin = 0;
let streams = {};
const controllerLeader = fleet.find(c => c.device === device.device) === fixture;
async function signIn() {
  if (fixture.legacyFeed && !lastLogin) await ensureOperator();
  gateway = await identity(
    device.device === legacyDevice ? "gateway@candela.example" : "gateway-" + device.device.toLowerCase() + "@candela.example",
    "ReviewDevice-Only!2026",
  );
  if (controllerLeader) {
    const registryKey = "gatewayRegistry/" + device.device;
    const registered = await rtdb(registryKey,"owner");
    if (!registered || registered.writerUid !== gateway.localId)
      await rtdb(registryKey,"owner","PATCH",{enabled:true,writerUid:gateway.localId});
    const operatorKey = "relayOperators/" + device.device + "/" + moderatorUid;
    if (await rtdb(operatorKey,"owner") !== true) await rtdb(operatorKey,"owner","PUT",true);
    const record = capabilities.get(device.device);
    const capabilitiesKey = "gatewayCapabilities/" + device.device;
    const prior = await rtdb(capabilitiesKey,"owner");
    if (prior?.hardwareModel !== record.hardwareModel ||
        JSON.stringify(prior.relayKeys) !== JSON.stringify(record.relayKeys) ||
        JSON.stringify(prior.ctKeys) !== JSON.stringify(record.ctKeys))
      await rtdb(capabilitiesKey,gateway.idToken,"PUT",record);
  }
  for (const stream of Object.values(streams)) stream.stop();
  streams = Object.fromEntries(Object.entries({
    settings:"stage2Capture/" + channel, command:base + "/command",
    generation:"automationPrograms/" + pair + "/generation", receipt:receipts,
  }).map(([key, address]) => [key,watchReviewValue(localUrl(address),gateway.idToken)]));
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
  await rtdb("devices/" + device.device + "/readings", "owner", "PATCH", updates);
}
// Model a single TEST receiver. Atomic local storage precedes the Firebase receipt.
const planFile = resolve(
  process.env.REVIEW_DATA,
  fixture.legacyFeed
    ? "virtual-lg001-program.json"
    : "virtual-" + device.device + "-" + device.relay + "-program.json",
);
const manualFile = resolve(
  process.env.REVIEW_DATA,
  "virtual-" + device.device + "-" + device.relay + "-lamp.json",
);
const heldFile=resolve(process.env.REVIEW_DATA,"virtual-"+device.device+"-"+device.relay+"-last-load.json");
let virtualProgram=readReceiverState(planFile),manualLamp=readReceiverState(manualFile),
  heldLamp=readReceiverState(heldFile)?.on ?? false, receiptGeneration=0;
async function syncVirtualProgram(token, now) {
  const g = streams.generation.value;
  if (!g || g === receiptGeneration) return;
  const p = await rtdb("automationPrograms/" + pair, token);
  if(!storeReceiverProgram(planFile,p,virtualProgram,device,now))return;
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
  seedReviewArchive(storage, { ...device, ratedWatts: referenceWatts }, fleet.indexOf(fixture));
  backendTime = Date.now();
  if (fixture.legacyFeed) await seedLegacy();
  const existing = await rtdb(source, "owner");
  let pending = existing?.bootId ? existing : null,
    nextTime = 0,
    retryUploadAt = 0,
    seq = 0,
    effectiveSeconds = 45,
    lastHeartbeat = 0,
    lastCommand = null;
  console.log(
    "Virtual " +
      channel +
      " running in TEST with output DISABLED. Waveforms and amperes are synthetic.",
  );
  let failures = 0, collecting = false, auxiliaryFeedback;
  for (;;) {
    try {
      const now = Date.now();
      backendTime = now;
      if (now - lastLogin > 45 * 60000) await signIn();
      const calibration = storage.session(channel);
      const running = calibration?.status === "running";
      if (running && !collecting) nextTime = 0;
      collecting = running;
      const settings = streams.settings.value;
      const normalSeconds = settings?.normalSeconds ?? 45;
      const configured = settings?.expiresAt > now ? settings.diagnosticSeconds : normalSeconds;
      const interval = collecting ? Math.min(configured,5) : configured;
      if (interval !== effectiveSeconds) nextTime = Math.min(nextTime, now + interval*1000);
      effectiveSeconds = interval;
      if (now - lastHeartbeat >= 10000) {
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
          heartbeatMs: 10000,
          commandTimeoutMs: 20000,
          capture,
          details: {uptimeSeconds:Math.floor((now-epoch)/1000),firmwareVersion:"LumenGrid simulator 2.1",
            hardwareVersion:"Virtual CT controller",resetReason:"Simulator start",watchdogResets:0,signalDbm:-75,...(auxiliaryFeedback ? {contactorState:auxiliaryFeedback}: {})},
        });
        lastHeartbeat = now;
      }
      // Roll out new rules independently of health/telemetry.
      try {
        await syncVirtualProgram(gateway.idToken, now);
      } catch (e) {
        console.warn("Review schedule retry:", e.message);
      }
      const cmd = streams.command.value;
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
        const ack = streams.receipt.value;
        if (ack?.batchId === pending.batchId) {
          pending = null;
        } else if (now >= retryUploadAt) {
          // A lost ACK is common during a restart. Avoid revalidating 400 samples
          // every second while the existing upload is already at the receiver.
          retryUploadAt = now + 15000;
          const uploadedId = await rtdb(source + "/batchId", "owner");
          if (uploadedId !== pending.batchId)
            await rtdb(source, gateway.idToken, "PUT", pending);
        }
      }
      if (!pending && now >= nextTime) {
        const capturedAt = Date.now();
        const intended = virtualLampState({
          calibration,
          program: virtualProgram,
          manual: manualLamp,
          now: capturedAt,
          lastKnown:heldLamp,
          background:
            (Math.floor((capturedAt - epoch) / 180000) +
              fleet.indexOf(fixture)) %
              3 !==
            2,
        });
        if(calibration?.status!=="running" && heldLamp!==intended) {
          writeReceiverState(heldFile,{on:intended});
          heldLamp=intended;
        }
        const fault = storage.one("SELECT fault FROM review_faults WHERE channel=?", channel)?.fault;
        const on = fault === "open" ? false : fault === "stuck" ? true : intended;
        if (fixture.auxContact) auxiliaryFeedback=(fault==="stuck" || intended)?"CLOSED":"OPEN";
        const load = await installedLoad();
        if (load === null) {
          // A changed/removed or now-shared mapping has no independent measurement.
          nextTime = capturedAt + effectiveSeconds * 1000;
          await delay(1000);
          continue;
        }
        const delivered = fault === "partial" && load.count > 2 ? load.watts*(load.count-2)/load.count : load.watts;
        const rawFrame=frame(boot, ++seq, capturedAt, on && delivered > 0, delivered / referenceWatts);
        if(effectiveSeconds>60) {
          const {samples,...fields}=rawFrame;
          pending={...fields,signal:waveform(rawFrame)};
        } else pending=packReviewWaveform(rawFrame);
        // This independent virtual meter models the supply and a fixed, undimmed load.
        // The physical acquisition path requires an actual verified instrument.
        meterObservation(storage,channel,pending.batchId,capturedAt,{
          volts:230 + Math.sin(seq/29)*0.45, factor:0.89, watts:on ? delivered : 0,
          intended:intended ? "ON":"OFF", stable:!calibration || calibration.status!=="running", source:"simulated-meter"
        });
        retryUploadAt = capturedAt + 15000;
        await rtdb(source, gateway.idToken, "PUT", pending);
        // Historical single-bulb readings remain in the legacy feed. The expanded group
        // only publishes new current to its scoped channel because its CT covers multiple bulbs.
        nextTime = capturedAt + effectiveSeconds * 1000;
      }
      failures = 0;
    } catch (e) {
      // A timeout or a 429 does not invalidate the gateway token. A single controller
      // leader reconciles enrollment only on a real identity failure or token renewal.
      if (e.status === 401 || e.status === 403) lastLogin = 0;
      failures++;
      console.warn("Review gateway retry:", e.message);
      await delay(Math.min(20000,1200 * 2 ** Math.min(failures,4)) + Math.random() * 700);
    }
    await delay(600);
  }
}
await start();
