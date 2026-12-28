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
  return firebaseTransport(options);
}
export function firebaseTransport(options) {
  const app = initializeApp(options);
  const db = getDatabase(app),
    auth = getAuth(app);
  const read = async (p) => (await db.ref(p).get()).val();
  const base = (c) => "relayStage1/" + c.device + "/" + c.relay;
  const ackCache = new Map();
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
    raw: (c) => read("stage2Raw/" + path(c)),
    async ack(c, receipt) {
      const k = path(c);
      if (ackCache.get(k) === receipt.batchId) return;
      await db.ref("stage2Ack/" + k).set(receipt);
      ackCache.set(k, receipt.batchId);
    },
    async issue(c, uid, health, prior, state) {
      // Use the initiating operator's RTDB rules for each automated submission.
      // Stage 1 rules check liveness, mode, sequence, exclusivity, identity and expiry at commit.
      const scoped = initializeApp(
        { ...options, databaseAuthVariableOverride: { uid } },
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
