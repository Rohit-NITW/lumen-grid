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
  return firebaseTransport(options, { streamWaveforms: true });
}
export function firebaseTransport(options, { streamWaveforms = false, emulatedRelayTest = false } = {}) {
  const app = initializeApp(options);
  const db = getDatabase(app),
    auth = getAuth(app);
  const read = async (p) => (await db.ref(p).get()).val();
  const base = (c) => "relayStage1/" + c.device + "/" + c.relay;
  const ackCache = new Map();
  const subscriptions = new Map();
  function readWaveform(c) {
    const key = path(c);
    if (!streamWaveforms) return read("stage2Raw/" + key);
    let entry = subscriptions.get(key);
    if (entry?.retryAt && Date.now() >= entry.retryAt) {
      subscriptions.delete(key);
      entry = null;
    }
    if (!entry) {
      entry = { ref: db.ref("stage2Raw/" + key), latest: null, retryAt: 0 };
      subscriptions.set(key, entry);
      entry.callback = (snapshot) => {
        entry.latest = snapshot.val();
      };
      entry.ref.on("value", entry.callback, () => {
        entry.latest = null;
        entry.retryAt = Date.now() + 30000;
      });
    }
    return entry.latest;
  }
  return {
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
    raw: readWaveform,
    async close() {
      for (const e of subscriptions.values()) e.ref.off("value", e.callback);
      subscriptions.clear();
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
    async issue(c, uid, health, prior, state, operation="manual") {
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
        await node.set(data);
        return id;
      } finally {
        await deleteApp(scoped);
      }
    },
  };
}
