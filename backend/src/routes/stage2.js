import { isAbsolute } from "node:path";
import { localStage2Review, setStage2Storage } from "../services/stage2-store.js";
import { Router } from "express";
import { z } from "zod";
import { authenticate, requireModerator } from "../middleware/auth.js";
import { ApiError } from "../middleware/errors.js";
import { Bulb, User } from "../models/index.js";
import { currentRate } from "../services/monitoring.js";
import {
  Coordinator,
  gatewayView,
} from "../../../stage2/Backend/coordinator.mjs";
import { Storage, path } from "../../../stage2/Backend/storage.mjs";
import { mountHistory } from "../../../stage2/Backend/history.mjs";
import { portalTransport } from "../../../stage2/Backend/transport.mjs";

const hardware = {
  device: "LG001",
  relay: "RLY1",
  ct: "CT1",
  automaticCommissioned: false,
};
const actionSchemas = {
  start: z
    .object({
      mode: z.literal("observed"),
      confirmBench: z.literal(true),
      reference: z.number().positive().finite().nullable().optional(),
    })
    .strict(),
  collect: z
    .object({
      observedState: z.enum(["ON", "OFF"]),
      confirmObserved: z.literal(true),
    })
    .strict(),
  stop: z.object({}).strict(),
  restore: z.object({ version: z.string().min(1).max(128) }).strict(),
  relay: z.object({ state: z.enum(["ON", "OFF"]) }).strict(),
};
export function operatorMapping(raw) {
  const pairs = Object.entries(
    z
      .record(
        z.email(),
        z
          .string()
          .min(1)
          .max(128)
          .regex(/^[A-Za-z0-9_-]+$/),
      )
      .parse(JSON.parse(raw || "{}")),
  );
  const map = new Map(
    pairs.map(([email, uid]) => [email.trim().toLowerCase(), uid]),
  );
  if (map.size !== pairs.length || new Set(map.values()).size !== map.size)
    throw Error("Duplicate Stage 2 operator mapping");
  return map;
}
async function inventory() {
  const bulb = await Bulb.findOne({
    where: { bulb_code: hardware.device, is_active: true },
    attributes: ["id", "bulb_code", "bulb_name", "wattage", "division_id"],
    raw: true,
  });
  if (!bulb) return null;
  let tariff = null;
  try {
    tariff = (await currentRate()).unit_cost;
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 503)) throw error;
  }
  return { bulb, channel: { ...hardware, ratedWatts: bulb.wattage, tariff } };
}
export function createStage2({
  storage,
  io,
  operators,
  simulated = false,
  findChannel = inventory,
  approvedModerator = async (email) =>
    !!(await User.findOne({
      where: { email, role: "MODERATOR", approval_status: "APPROVED" },
      attributes: ["id"],
      raw: true,
    })),
  auth = authenticate,
}) {
  const router = Router({ caseSensitive: true });
  const identities = new Map(
    Array.from(operators, ([email, uid]) => [uid, email]),
  );
  const coord = new Coordinator(storage, io, async (c, uid) => {
    const email = identities.get(uid);
    return (
      !!email &&
      (await approvedModerator(email)) &&
      (await io.authorized(c, uid, true))
    );
  });
  const base = "/LG001";
  router.use(auth);
  router.use(base, async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const found = await findChannel();
    if (!found)
      throw new ApiError(404, "LG001 must be registered as an active bulb.");
    req.channel = found.channel;
    req.bulb = found.bulb;
    next();
  });
  async function operatorUid(user) {
    if (user.role !== "MODERATOR") return null;
    const uid = operators.get(user.email.toLowerCase());
    if (uid) {
      try {
        if (await io.authorized(hardware, uid, true)) return uid;
      } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }
    }
    return null;
  }
  router.get(base, async (req, res) => {
    const status = await io.status(req.channel).catch(() => null);
    const gateway =
      status?.gateway ?? gatewayView(null, null, null, storage.now());
    const { command, ack } = status ?? {};
    const canOperate =
      !!status && !!(await operatorUid(req.user).catch(() => null));
    res.json({
      ...storage.overview(path(req.channel)),
      activeVersion:
        storage.one(
          "SELECT version FROM active WHERE channel=?",
          path(req.channel),
        )?.version ?? null,
      gateway: {
        ...gateway,
        transportAvailable: !!status,
        commandId:
          command &&
          command.session === gateway.session &&
          command.mode === gateway.mode
            ? command.commandId
            : null,
        ackResult: gateway.matched ? ack.result : null,
        ackAt: gateway.matched ? ack.acknowledgedAt : null,
      },
      bulb: req.bulb,
      automaticAllowed: false,
      capabilities: {
        canOperate,
        ctOnly: true,
        automatic: false,
        relayTestOnly: true,
      },
    });
  });
  mountHistory(router, base, storage, {
    simulated,
    filename: simulated ? "Candela-LG001-CT-simulation.csv" : "Candela-LG001-CT-history.csv",
  });
  router.post(base + "/:action", requireModerator, async (req, res) => {
    const action = req.params.action;
    if (!Object.hasOwn(actionSchemas, action))
      throw new ApiError(404, "Stage 2 operation not found.");
    if (!req.is("application/json"))
      throw new ApiError(415, "A JSON request body is required.");
    const body = actionSchemas[action].parse(req.body);
    const uid = await operatorUid(req.user).catch(() => {
      throw new ApiError(
        503,
        "Firebase operator authorization is unavailable.",
      );
    });
    if (!uid)
      throw new ApiError(
        403,
        "A Firebase operator assignment for this moderator and LG001 is required.",
      );
    if (action === "relay") {
      const commandId = await coord.locked(req.channel, async () => {
        if (storage.session(path(req.channel))?.status === "running")
          throw new ApiError(
            409,
            "Complete or stop the active calibration before submitting a relay test.",
          );
        const { health, gateway, command } = await io
          .status(req.channel)
          .catch(() => {
            throw new ApiError(503, "Gateway status is unavailable.");
          });
        if (
          !gateway.online ||
          gateway.mode !== "TEST" ||
          gateway.output !== "DISABLED" ||
          gateway.pending
        )
          throw new ApiError(
            409,
            "A fresh TEST heartbeat with inhibited output and no pending command is required.",
          );
        return io
          .issue(req.channel, uid, health, command, body.state)
          .catch((error) => {
            if (error.status) throw error;
            throw new ApiError(
              409,
              "The gateway did not accept this TEST command. Refresh its heartbeat and operator assignment.",
            );
          });
      });
      return res
        .status(201)
        .json({ commandId, state: body.state, mode: "TEST" });
    }
    if (
      action === "collect" &&
      storage.session(path(req.channel))?.mode !== "observed"
    )
      throw new ApiError(
        409,
        "Start an observed CT calibration before confirming a window.",
      );
    await coord.operate(req.channel, action, body, uid).catch((error) => {
      if (error.status) throw error;
      throw new ApiError(
        503,
        "Calibration data is unavailable. Refresh the gateway and try again.",
      );
    });
    res.sendStatus(204);
  });
  async function tick() {
    const found = await findChannel();
    if (found) await coord.sync(found.channel);
    storage.releaseRaw();
  }
  return { router, tick };
}

export function openStage2(env) {
  if (!env.STAGE2_STORE_PATH || !isAbsolute(env.STAGE2_STORE_PATH))
    throw Error("Set STAGE2_STORE_PATH to a persistent SQLite file");
  const operators = operatorMapping(env.STAGE2_OPERATOR_UIDS);
  const io = portalTransport(env);
  const storage = new Storage(env.STAGE2_STORE_PATH);
  setStage2Storage(storage);
  const { router, tick } = createStage2({ storage, io, operators, simulated: localStage2Review(env) });
  let timer,
    job,
    closed = false;
  function start() {
    if (closed || job || timer) return;
    job = tick()
      .catch((error) =>
        console.error("LG001 sync failed", error.code || error.name),
      )
      .finally(() => {
        job = null;
        if (!closed)
          timer = setTimeout(() => {
            timer = null;
            start();
          }, 5000);
      });
  }
  async function stop() {
    closed = true;
    clearTimeout(timer);
    await job;
    setStage2Storage(null);
    storage.close();
  }
  return { router, start, stop };
}
