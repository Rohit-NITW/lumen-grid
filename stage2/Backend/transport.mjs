import {unpackReviewWaveform} from "./review-waveform.mjs";
import {monitorStreams} from "./monitoring-stream.mjs";
import {physicalPermission,isolatedRelayFixture} from "./commissioning.mjs";
import {
  initializeApp,
  deleteApp,
  applicationDefault,
  cert,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import { gatewayView } from "./coordinator.mjs";
import { path, clientError } from "./storage.mjs";
import { randomUUID } from "node:crypto";

export function portalTransport(env) {
  const secrets =
    env.STAGE2_SERVICE_ACCOUNT_JSON || env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const options = {
    credential: secrets ? cert(JSON.parse(secrets)) : applicationDefault(),
    databaseURL: env.FIREBASE_DATABASE_URL,
  };
  const project = env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT;
  if (project) options.projectId = project;
  const reviewWire = env.STAGE2_LOCAL_REVIEW==="true" && /^demo-/.test(project||"") &&
    /^127\.0\.0\.1:\d+$/.test(env.FIREBASE_DATABASE_EMULATOR_HOST||"") && env.NODE_ENV!=="production";
  return firebaseTransport(options, { streamWaveforms: true, reviewWire });
}
export function firebaseTransport(options, { streamWaveforms = false, emulatedRelayTest = false, reviewWire = false } = {}) {
  const app = initializeApp(options);
  const db = getDatabase(app),
    auth = getAuth(app);
  // Use one cancellable value listener per in-flight path. A disconnected
  // database cannot leave an HTTP request or synchronization tick waiting forever.
  const reads = new Map();
  const connection = db.ref(".info/connected");
  const monitor=monitorStreams(db);
  let connected = false;
  const onConnection = (snapshot) => {
    connected = snapshot.val() === true;
    monitor.connection(connected);
    if (!connected) {
      ackCache.clear();
      for(const entry of subscriptions.values()) entry.ref.off("value",entry.callback);
      subscriptions.clear();
    }
  };
  const read = (p) => {
    if (reads.has(p)) return reads.get(p);
    const ref = db.ref(p);
    const request = new Promise((resolve, reject) => {
      const finish = (fn, value) => {
        clearTimeout(timer);
        ref.off("value", receive);
        fn(value);
      };
      const receive = snapshot => {
        if (connected) finish(resolve, snapshot.val());
        else finish(reject, clientError("Gateway connection unavailable. Please retry.", 503));
      };
      const timer = setTimeout(() => finish(reject, clientError("Gateway response timed out. Please retry.", 503)), 4500);
      ref.on("value", receive, e => finish(reject, e));
    }).finally(() => reads.delete(p));
    reads.set(p, request);
    return request;
  };
  const base = (c) => "relayStage1/" + c.device + "/" + c.relay;
  const ackCache = new Map();
  const subscriptions = new Map();
  connection.on("value", onConnection);
  function readWaveform(c) {
    const key = path(c);
    if (!streamWaveforms) return read("stage2Raw/" + key);
    if(!connected) return null;
    let entry = subscriptions.get(key);
    if (entry?.retryAt && Date.now() >= entry.retryAt) {
      entry.ref.off("value", entry.callback);
      subscriptions.delete(key);
      entry = null;
    }
    if (!entry) {
      entry = { ref: db.ref("stage2Raw/" + key), latest: null, retryAt: 0 };
      subscriptions.set(key, entry);
      entry.callback = (snapshot) => {
        const frame=snapshot.val();
        try { entry.latest = reviewWire && frame?.reviewSamples ? unpackReviewWaveform(frame) : frame; }
        catch { entry.latest=null; }
      };
      entry.ref.on("value", entry.callback, () => {
        entry.latest = null;
        entry.retryAt = Date.now() + 30000;
      });
    }
    return entry.latest;
  }
  return {
    async registeredDevices() {
      const registry = await read("gatewayRegistry");
      return Object.entries(registry || {}).filter(([device,entry]) =>
        /^[A-Za-z0-9_-]{1,64}$/.test(device) && entry?.enabled === true && typeof entry.writerUid === "string")
        .map(([device]) => device);
    },
    async describeDevice(device) {
      const enrollment = await read("gatewayRegistry/" + device);
      const registered = enrollment?.enabled === true && typeof enrollment.writerUid === "string";
      return { registered, capabilities: registered ? await read("gatewayCapabilities/" + device) : null };
    },
    async verifiedDeviceIdentity(device) {
      const record = await read("gatewayRegistry/" + device);
      if (!record || typeof record.writerUid !== "string") return null;
      const account = await auth.getUser(record.writerUid).catch(e => { if(e.code==="auth/user-not-found") return null; throw e; });
      if (!account || account.disabled || account.uid !== record.writerUid) return null;
      return { uid: account.uid, enabled: record.enabled === true };
    },
    async deviceAssignedToSite(uid, siteId) {
      const account=await auth.getUser(uid).catch(e => { if(e.code==="auth/user-not-found") return null; throw e; });
      return !!account && !account.disabled && Number(account.customClaims?.lumenGridLocationId) === siteId;
    },
    async provisionedDevice(device, uid) {
      const account=await auth.getUser(uid).catch(e => { if(e.code==="auth/user-not-found") return null; throw e; });
      return !!account && !account.disabled && account.customClaims?.lumenGridHardwareId === device;
    },
    async setDeviceEnabled(device, expectedUid, enable, revision, enroll=false) {
      const key = "gatewayRegistry/" + device;
      const current = await read(key);
      if (current && current.writerUid !== expectedUid) return false;
      if (!current && !(enroll && await this.provisionedDevice(device,expectedUid))) return false;
      const submission = db.ref(key).transaction(record => {
        if (!record) return !current && enroll ? {enabled:enable,portalDisabled:!enable,writerUid:expectedUid,portalRevision:revision} : undefined;
        if (record.writerUid !== expectedUid || (record.portalRevision ?? 0) > revision) return;
        if (enable && !record.enabled && record.portalDisabled !== true) return;
        return { ...record, enabled: enable, portalDisabled: !enable, portalRevision: revision };
      });
      let timer;
      try {
        const result=await Promise.race([submission,new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(clientError("Registry synchronization timed out.",503)),4500);
        })]);
        return result.committed;
      } finally { clearTimeout(timer); }
    },
    async verify(token) {
      return (await auth.verifyIdToken(token, true)).uid;
    },
    async authorized(c, uid, checkAccount = false) {
      const [membership, device, user] = await Promise.all([
        read("relayOperators/" + c.device + "/" + uid),
        read("gatewayRegistry/" + c.device),
        checkAccount ? auth.getUser(uid) : null,
      ]);
      return (
        membership === true &&
        device?.enabled === true &&
        typeof device.writerUid === "string" &&
        device.writerUid !== uid &&
        !user?.disabled
      );
    },
    async status(c) {
      const [health, command] = await Promise.all([
        read(base(c) + "/health"),
        read(base(c) + "/command"),
      ]);
      const ack =
        command &&
        ["LIVE", "TEST"].includes(command.mode) &&
        /^[-a-zA-Z0-9_]{20}$/.test(command.commandId)
          ? await read(
              base(c) +
                "/acknowledgements/" +
                command.mode +
                "/" +
                command.commandId,
            )
          : null;
      return {
        health,
        command,
        ack,
        gateway: gatewayView(health, command, ack, Date.now()),
      };
    },
    monitorStatus: async c=>monitor.status(c),
    dropChannel(c) {
      monitor.forget(c);
      const k=path(c),entry=subscriptions.get(k);
      if(entry) entry.ref.off("value",entry.callback);
      subscriptions.delete(k); ackCache.delete(k);
    },
    raw: readWaveform,
    async close() {
      for (const e of subscriptions.values()) e.ref.off("value", e.callback);
      subscriptions.clear();
      monitor.clear();
      connection.off("value", onConnection);
      await deleteApp(app);
    },
    captureRequest: (c) => read("stage2Capture/" + path(c)),
    async setCaptureRequest(c, normalSeconds, diagnosticSeconds, minutes) {
      const ref = db.ref("stage2Capture/" + path(c));
      const expiresAt = minutes ? Date.now() + minutes * 60000 : 0;
      const result = await ref.transaction((prior) => ({
        version: Number(prior?.version || 0) + 1,
        normalSeconds,
        diagnosticSeconds,
        expiresAt,
      }));
      return result.snapshot.val();
    },
    async calibrationReporting(c, until) {
      const ref = db.ref("stage2Capture/" + path(c));
      const now = Date.now();
      // Preserve an operator's active diagnostic lease. Release only our own request.
      // Read before transaction so a missing local SDK snapshot cannot spuriously abort an update.
      await ref.get();
      await ref.transaction((prior) => {
        if (!until && (!prior || prior.source !== "calibration")) return;
        if (until && prior?.source !== "calibration" && prior?.expiresAt > now)
          return;
        return {
          version: (prior?.version ?? 0) + 1,
          normalSeconds: prior?.normalSeconds ?? 30,
          diagnosticSeconds: 5,
          source: until ? "calibration" : "normal",
          expiresAt: until ? Math.min(until, now + 600000) : 0,
        };
      });
    },
    async publishProfile(c, version, profile) {
      await db
        .ref("stage2Profiles/" + path(c))
        .update({ ["versions/" + version]: profile, active: version });
    },
    async ack(c, receipt) {
      const k = path(c);
      if (ackCache.get(k) === receipt.batchId) return;
      await db.ref("stage2Ack/" + k).set(receipt);
      ackCache.set(k, receipt.batchId);
    },
    async automaticApproved(c) {
      const enrollment = await read("relayCommissioning/" + c.device + "/" + c.relay);
      return enrollment?.ctId === c.ct && enrollment.manual === true && enrollment.automatic === true;
    },
    async issue(c, uid, health, prior, state, operation="manual", onPrepared) {
      const fixture=emulatedRelayTest && isolatedRelayFixture(process.env) && options.projectId==="demo-lumengrid-relay"
          && options.databaseURL==="https://demo-lumengrid-relay.firebaseio.com";
      if(health.mode==="LIVE" && !fixture && !physicalPermission(process.env,c,operation))
        throw clientError("LIVE output is disabled for this channel and operation.",409);
      if(health.mode==="LIVE" && operation==="automatic"){
        const enrollment=await read("relayCommissioning/"+c.device+"/"+c.relay);
        if(enrollment?.ctId!==c.ct || enrollment?.automatic!==true)
          throw clientError("Automatic calibration has not been approved for this channel.",409);
      }
      // Use the initiating operator's RTDB rules for each automated submission.
      // Stage 1 rules check liveness, mode, sequence, exclusivity, identity and expiry at commit.
      const scoped = initializeApp(
        { ...options, databaseAuthVariableOverride: { uid, token:{lumengridRelayServer:true} } },
        "operation-" + randomUUID(),
      );
      try {
        const scopedDb = getDatabase(scoped),
          node = scopedDb.ref(base(c) + "/command");
        const id = node.push().key;
        if (
          !Number.isInteger(health.commandTimeoutMs) ||
          health.commandTimeoutMs < 8000 ||
          health.commandTimeoutMs > 60000
        )
          throw clientError("Invalid command timeout");
        const data = {
          commandId: id,
          deviceId: c.device,
          relay: c.relay,
          state,
          issuedAt: { ".sv": "timestamp" },
          mode: health.mode,
          session: health.session,
          sequence: prior?.session === health.session ? prior.sequence + 1 : 1,
          expiresAt: Date.now() + health.commandTimeoutMs - 1500,
        };
        onPrepared?.(id);
        let timer;
        try {
          await Promise.race([
            node.set(data),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(clientError("Unable to reach the device. Please try again.", 504)),
                Math.min(8000, data.expiresAt - Date.now()));
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
        return id;
      } finally {
        await deleteApp(scoped);
      }
    },
  };
}
