import { physicalPermission } from "../../../stage2/Backend/commissioning.mjs";
import { isAbsolute } from "node:path";
import {
  localStage2Review,
  setStage2Storage,
} from "../services/stage2-store.js";
import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { ApiError } from "../middleware/errors.js";
import { Bulb, User } from "../models/index.js";
import { hasPermission } from "../middleware/access.js";
import { groupLoad } from "../services/fault-engine.js";
import {
  controlGroupLock,
  readMaintenance,
  recordFaults,
  rows as pgRows,
} from "../services/faults.js";
import { mountElectricalHistory } from "../../../stage2/Backend/electrical-history.mjs";
import { currentRate } from "../services/monitoring.js";
import {
  Coordinator,
  gatewayView,
} from "../../../stage2/Backend/coordinator.mjs";
import { Storage, path } from "../../../stage2/Backend/storage.mjs";
import { mountHistory } from "../../../stage2/Backend/history.mjs";
import { portalTransport } from "../../../stage2/Backend/transport.mjs";

const defaultChannel = {
  device: "LG001",
  relay: "RLY1",
  ct: "CT1",
  automaticCommissioned: false,
};
const actionSchemas = {
  start: z
    .object({
      mode: z.enum(["observed", "guided", "automatic"]),
      reviewAuto: z.literal(true).optional(),
      reviewProfile: z.literal(true).optional(),
      confirmBench: z.literal(true).optional(),
      confirmAutomatic: z.literal(true).optional(),
      groupVersion: z.number().int().positive().optional(),
      confirmAffected: z.literal(true).optional(),
      stabilizationSeconds: z.number().int().min(2).max(60).optional(),
      sampleSeconds: z.number().int().min(5).max(120).optional(),
      scale: z
        .discriminatedUnion("method", [
          z.object({
            method: z.literal("profile"),
            version: z.string().min(1).max(128),
          }),
          z.object({
            method: z.literal("hardware"),
            verified: z.literal(true),
            ctRatio: z.number().positive().max(1000000),
            burdenOhms: z.number().positive().max(100000),
            voltsPerCount: z.number().positive().max(1),
            gain: z.number().positive().max(10000),
            correction: z.number().positive().max(10),
          }),
        ])
        .optional(),
      reference: z.number().positive().finite().nullable().optional(),
    })
    .strict(),
  collect: z
    .object({
      observedState: z.enum(["ON", "OFF"]).optional(),
      confirmObserved: z.literal(true).optional(),
    })
    .strict(),
  capture: z
    .object({
      normalSeconds: z.number().int().min(5).max(60),
      diagnosticSeconds: z.number().int().min(2).max(10),
      minutes: z.number().int().min(0).max(10),
    })
    .strict(),
  stop: z.object({}).strict(),
  accept: z.object({ sessionId: z.string().uuid() }).strict(),
  discard: z.object({ sessionId: z.string().uuid() }).strict(),
  restore: z.object({ version: z.string().min(1).max(128) }).strict(),
  relay: z
    .object({
      state: z.enum(["ON", "OFF"]),
      expectedMode: z.enum(["TEST", "LIVE"]).optional(),
      groupVersion: z.number().int().positive().optional(),
      confirmAffected: z.literal(true).optional(),
      calibrationStep: z.literal(true).optional(),
    })
    .strict(),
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
async function inventory(hardware) {
  const { resolveGroup } = await import("../services/equipment.js");
  const linked = await resolveGroup(hardware.device, hardware.relay);
  if (!linked || linked.group.ct_key !== hardware.ct) return null;
  const { group, bulbs } = linked;
  const bulb = bulbs.find((b) => b.hardware_id === hardware.device) ||
    bulbs[0] || {
      id: null,
      bulb_code: hardware.device,
      bulb_name: group.name,
      wattage: null,
      division_id: group.division_id,
    };
  const maintenance = await readMaintenance(hardware.device, hardware.relay);
  let tariff = null;
  try {
    tariff = (await currentRate()).unit_cost;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 503)) throw e;
  }
  return {
    bulb: { ...bulb, division_id: group.division_id },
    group,
    bulbs,
    maintenance,
    channel: {
      ...hardware,
      maintenanceLocked: maintenance.locked,
      groupVersion: group.version,
      ratedWatts: Number(group.installed_watts) || null,
      tariff,
    },
  };
}
function conversion(body, k, storage) {
  if (!body.scale) return;
  if (body.reference != null)
    throw new ApiError(400, "Choose one verified source for the conversion.");
  const scale = body.scale;
  if (scale.method === "profile") {
    const row = storage.one(
      "SELECT body FROM profiles WHERE channel=? AND version=?",
      k,
      scale.version,
    );
    const previous = row ? JSON.parse(row.body) : null;
    if (!previous?.amperesPerCount || previous.amperesPerCount <= 0)
      throw new ApiError(400, "That profile has no current conversion.");
    scale.factor = previous.amperesPerCount;
  } else
    scale.factor =
      (scale.voltsPerCount * scale.ctRatio * scale.correction) /
      (scale.burdenOhms * scale.gain);
  if (!Number.isFinite(scale.factor) || scale.factor <= 0)
    throw new ApiError(400, "Invalid current conversion scale.");
}
export function createStage2({
  storage,
  io,
  operators,
  simulated = false,
  hardware = defaultChannel,
  base = "/LG001",
  findChannel = () => inventory(hardware),
  commissioned = false,
  automaticCommissioned = false,
  approvedModerator = async (email, permission = "calibration") =>
    hasPermission(
      await User.findOne({
        where: { email, approval_status: "APPROVED" },
        raw: true,
      }),
      permission,
    ),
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
      (await approvedModerator(email, "calibration")) &&
      (storage.session(path(c))?.mode === "observed" ||
        (await approvedModerator(email, "switch"))) &&
      (await io.authorized(c, uid, true))
    );
  });
  let mirroredVersion = null,
    energyHour = null,
    energyRatio = null;
  let leaseState = null,
    refreshLeaseAt = 0;
  const runLocked = (found, work) =>
    found.group ? controlGroupLock(found.group.id, work) : work(null);
  function commissionedFor(found) {
    return !!(
      commissioned &&
      !simulated &&
      found.group &&
      found.group.device_id === hardware.device &&
      found.group.relay_key === hardware.relay &&
      found.group.ct_key === hardware.ct &&
      found.bulbs?.length
    );
  }

  router.use(auth);
  router.use(base, async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const found = await findChannel();
    if (!found)
      throw new ApiError(
        404,
        "Register this controller, relay and CT together in the equipment directory.",
      );
    found.channel = {
      ...found.channel,
      automaticCommissioned: automaticCommissioned && commissionedFor(found),
    };
    req.found = found;
    req.channel = found.channel;
    req.bulb = found.bulb;
    next();
  });
  async function operatorUid(user, permission) {
    if (!hasPermission(user, permission)) return null;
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
    const canSwitch =
      !!status && !!(await operatorUid(req.user, "switch").catch(() => null));
    const canCalibrate =
      !!status &&
      !!(await operatorUid(req.user, "calibration").catch(() => null));
    const canOperate = canSwitch || canCalibrate;
    const physical =
      commissionedFor(req.found) && gateway.mode === "LIVE" && gateway.online;
    const overview = storage.overview(path(req.channel));
    const group = req.found.group;
    const load = group
      ? groupLoad(
          group,
          req.found.bulbs,
          overview.rows[0]?.amps,
          overview.profile,
        )
      : null;
    res.json({
      ...overview,
      capture: {
        requested:
          (await io.captureRequest?.(req.channel).catch(() => null)) ?? null,
        reported: status?.health?.capture ?? null,
      },
      group,
      bulbs: req.found.bulbs || [req.bulb],
      load,
      maintenance: req.found.maintenance || { locked: false },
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
      automaticAllowed:
        physical &&
        automaticCommissioned &&
        !req.found.maintenance?.locked &&
        canCalibrate &&
        canSwitch,
      capabilities: {
        canOperate,
        canSwitch,
        canCalibrate,
        physical,
        ctOnly: !physical,
        automatic:
          physical &&
          automaticCommissioned &&
          canCalibrate &&
          canSwitch &&
          !req.found.maintenance?.locked,
        relayTestOnly: !physical,
      },
    });
  });
  mountHistory(router, base, storage, {
    simulated,
    filename:
      [
        "Candela",
        hardware.device,
        hardware.relay,
        hardware.ct,
        simulated ? "simulation" : "history",
      ].join("-") + ".csv",
  });
  mountElectricalHistory(router, base, storage);
  router.post(base + "/:action", async (req, res) => {
    const action = req.params.action;
    if (!Object.hasOwn(actionSchemas, action))
      throw new ApiError(404, "Stage 2 operation not found.");
    if (!req.is("application/json"))
      throw new ApiError(415, "A JSON request body is required.");
    const body = actionSchemas[action].parse(req.body);
    const permission = action === "relay" ? "switch" : "calibration";
    if (!hasPermission(req.user, permission))
      throw new ApiError(403, "This account cannot perform that operation.");
    const uid = await operatorUid(req.user, permission).catch(() => {
      throw new ApiError(
        503,
        "Firebase operator authorization is unavailable.",
      );
    });
    if (!uid)
      throw new ApiError(
        403,
        "This operation requires a Firebase operator assignment for the selected controller.",
      );
    const response = await runLocked(req.found, async (tx) => {
      const group = req.found.group;
      const current = group
        ? (
            await pgRows(
              "SELECT version,review_required FROM equipment_relays WHERE id=$1 FOR SHARE",
              [group.id],
              tx,
            )
          )[0]
        : null;
      const lock = group
        ? await readMaintenance(hardware.device, hardware.relay, tx)
        : { locked: false };
      if (
        lock.locked &&
        (action === "start" ||
          action === "collect" ||
          (action === "relay" && body.state === "ON"))
      )
        throw new ApiError(409, "Maintenance lock is active.");
      if (action === "capture") {
        if (!io.setCaptureRequest)
          throw new ApiError(
            503,
            "The gateway transport cannot configure acquisition.",
          );
        await io.setCaptureRequest(
          req.channel,
          body.normalSeconds,
          body.diagnosticSeconds,
          body.minutes,
        );
        return null;
      }
      const k = path(req.channel);
      if (action === "accept" || action === "discard") {
        await coord.locked(req.channel, async () => {
          storage.tx(() => {
            const s = storage.session(k);
            if (
              s?.id !== body.sessionId ||
              s.status !== "review" ||
              !s.candidate
            )
              throw new ApiError(
                409,
                "This result is no longer awaiting review.",
              );
            if (s.operator !== uid && action === "accept")
              throw new ApiError(
                403,
                "Only the operator who ran these cycles can accept the result.",
              );
            if (action === "accept") {
              if (
                lock.locked ||
                (s.groupVersion != null && s.groupVersion !== current?.version)
              )
                throw new ApiError(
                  409,
                  "Group or maintenance settings changed. Discard and repeat the calibration.",
                );
              storage.run(
                "INSERT INTO profiles VALUES(?,?,?)",
                k,
                s.id,
                JSON.stringify(s.candidate),
              );
              storage.activate(k, s.id);
              s.status = "complete";
            } else s.status = "cancelled";
            delete s.candidate;
            storage.save(k, s);
          });
        });
        return null;
      }
      const liveConfirmed =
        commissionedFor(req.found) &&
        current &&
        body.confirmAffected === true &&
        body.groupVersion === current.version;
      if (action === "start") {
        if (body.reviewAuto && (!simulated || body.mode !== "observed"))
          throw new ApiError(
            400,
            "Virtual cycles require the local simulator.",
          );
        if (!["observed", "guided", "automatic"].includes(body.mode))
          throw new ApiError(400, "Choose a calibration method.");
        if (body.mode === "automatic" && !body.confirmAutomatic)
          throw new ApiError(400, "Confirm three automatic relay cycles.");
        if (
          body.mode !== "observed" &&
          (!liveConfirmed || !hasPermission(req.user, "switch"))
        )
          throw new ApiError(
            409,
            "Relay switching requires a commissioned channel and confirmation of the affected group.",
          );

        if (body.mode !== "observed") {
          const { gateway } = await io.status(req.channel);
          const latest = storage.one(
            "SELECT t.time,c.boot,c.known,c.signal FROM telemetry t JOIN captures c USING(channel,id) WHERE channel=? ORDER BY t.time DESC,t.id DESC LIMIT 1",
            k,
          );
          const signal = latest?.signal ? JSON.parse(latest.signal) : null;
          const age = latest ? storage.now() - latest.time : Infinity;
          if (
            !gateway.online ||
            gateway.mode !== "LIVE" ||
            !latest?.known ||
            !latest.boot ||
            !gateway.session?.startsWith(latest.boot + "-") ||
            age < 0 ||
            age > 90000 ||
            !signal ||
            signal.clipped ||
            signal.unstable
          )
            throw new ApiError(
              409,
              "A recent clean CT window from the current commissioned gateway session is required.",
            );
          body.sampleSeconds ??= 60;
        }
        body.groupVersion = current?.version ?? null;
        conversion(body, k, storage);
      }
      if (action === "relay") {
        const commandId = await coord.locked(req.channel, async () => {
          const session = storage.session(k);
          const guided =
            session?.status === "running" &&
            session.mode === "guided" &&
            session.operator === uid &&
            session.expect === body.state &&
            body.calibrationStep === true &&
            hasPermission(req.user, "calibration") &&
            !session.armed;
          if (session?.status === "running" && !guided)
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
            (body.expectedMode && body.expectedMode !== gateway.mode) ||
            (current &&
              body.groupVersion != null &&
              body.groupVersion !== current.version) ||
            !(
              (gateway.mode === "TEST" && gateway.output === "DISABLED") ||
              (gateway.mode === "LIVE" &&
                body.expectedMode === "LIVE" &&
                liveConfirmed &&
                ["ON", "OFF"].includes(gateway.output))
            ) ||
            gateway.pending
          )
            throw new ApiError(
              409,
              "Relay control requires a fresh matching mode, a confirmed group and no pending command.",
            );
          if (gateway.mode === "LIVE" && !guided && group) {
            const { recordManualOverride } =
              await import("../services/automation.js");
            await recordManualOverride(
              group.id,
              body.state,
              new Date(Date.now() + 3600000),
              req.user.id,
              tx,
            );
          }
          const id = await io
            .issue(req.channel, uid, health, command, body.state)
            .catch((error) => {
              if (error.status) throw error;
              throw new ApiError(
                409,
                "The gateway did not accept this TEST command. Refresh its heartbeat and operator assignment.",
              );
            });
          return { id, mode: gateway.mode, guided };
        });
        return {
          commandId: commandId.id,
          state: body.state,
          mode: commandId.mode,
        };
      }
      if (
        action === "collect" &&
        !["observed", "guided"].includes(
          storage.session(path(req.channel))?.mode,
        )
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
      if (action === "start" && body.reviewAuto && simulated) {
        const active = storage.session(k);
        storage.save(k, { ...active, reviewAuto: true });
      }
      return null;
    });
    if (response) return res.status(201).json(response);
    return res.sendStatus(204);
  });
  async function tick() {
    const found = await findChannel();
    if (found) {
      const channel = {
          ...found.channel,
          automaticCommissioned:
            automaticCommissioned && commissionedFor(found),
        },
        k = path(channel);
      await runLocked(found, async (tx) => {
        if (found.group) {
          const lock = await readMaintenance(channel.device, channel.relay, tx);
          channel.maintenanceLocked = lock.locked;
          const [membership] = await pgRows(
            "SELECT version FROM equipment_relays WHERE id=$1 FOR SHARE",
            [found.group.id],
            tx,
          );
          channel.groupVersion = membership?.version;
        }
        try {
          await coord.sync(channel);
        } catch (error) {
          const interrupted = storage.session(k);
          if (interrupted?.status === "running")
            storage.fail(
              k,
              interrupted,
              "Capture communication interrupted. Verify the load before restarting calibration.",
            );
          if (!found.group) throw error;
          console.warn(
            "CT synchronization will retry",
            channel.device,
            error.code || error.name,
          );
        }
        const s = storage.session(k);
        if (io.calibrationReporting) {
          const running = !!(s?.status === "running" && s.sampleMs > 0);
          if (
            running !== leaseState ||
            (running && Date.now() >= refreshLeaseAt)
          ) {
            try {
              await io.calibrationReporting(channel, running ? s.expires : 0);
              leaseState = running;
              refreshLeaseAt = Date.now() + 480000;
            } catch (error) {
              console.warn(
                "CT reporting request will retry",
                channel.device,
                error.code || error.name,
              );
            }
          }
        }
        if (
          simulated &&
          !channel.maintenanceLocked &&
          s?.reviewAuto &&
          s.status === "running" &&
          s.mode === "observed" &&
          !s.armed
        ) {
          const email = identities.get(s.operator);
          if (
            email &&
            (await approvedModerator(email, "calibration")) &&
            (await io.authorized(channel, s.operator, true))
          ) {
            const { gateway } = await io.status(channel);
            if (
              gateway.online &&
              gateway.mode === "TEST" &&
              gateway.output === "DISABLED"
            )
              await coord.operate(
                channel,
                "collect",
                { confirmObserved: true, observedState: s.expect },
                s.operator,
              );
          }
        }
        if (
          found.group &&
          s?.status === "complete" &&
          s.groupVersion != null &&
          found.group.review_required
        )
          await pgRows(
            "UPDATE equipment_relays SET review_required=false WHERE id=$1 AND version=$2 RETURNING id",
            [found.group.id, s.groupVersion],
            tx,
          );
      });
      if (found.group) {
        const seen = storage.overview(k),
          status = await io
            .status(channel)
            .catch(() => ({ gateway: { online: false } }));
        const { effectiveAutomation } =
          await import("../services/automation.js");
        const desired = await effectiveAutomation(found.group.id).catch(
          () => null,
        );
        const now = storage.now();
        const restartCount = storage.one(
          "SELECT count(DISTINCT boot) AS n FROM captures WHERE channel=? AND received>=? AND known=1",
          k,
          now - 1800000,
        )?.n;
        const [delivery] = await pgRows(
          "SELECT first_try,receipt,generation FROM (SELECT last_try AS first_try,receipt,generation FROM automation_delivery WHERE group_id=$1) x",
          [found.group.id],
        );
        const syncAge = delivery
          ? delivery.receipt?.result === "STORED" &&
            String(delivery.receipt.generation) === String(delivery.generation)
            ? 0
            : delivery.first_try
              ? now - Date.parse(delivery.first_try)
              : null
          : null;
        const hour = Math.floor(now / 3600000);
        if (hour !== energyHour) {
          energyHour = hour;
          // Compare the last completed hour with the same local hour on previous days.
          // Require nearly complete coverage in every comparator to avoid treating gaps as savings.
          const start = (hour - 1) * 3600000;
          const totals = storage.all(
            `WITH timed AS (SELECT t.time,lag(t.time) OVER(ORDER BY t.time,t.id) AS prior,t.id FROM telemetry t JOIN captures c USING(channel,id) WHERE t.channel=? AND c.known=1 AND t.time>=? AND t.time<?)
          SELECT cast((i.time-?+604800000)/3600000 AS integer) AS h,sum(i.kwh) AS kwh,sum(t.time-t.prior) AS covered FROM intervals i JOIN timed t ON t.id=i.id WHERE i.channel=? AND t.prior IS NOT NULL AND t.time>t.prior AND t.time-t.prior<=90000 GROUP BY h HAVING covered>=3420000`,
            k,
            start - 7 * 86400000 - 90000,
            start + 3600000,
            start,
            k,
          );
          const last = totals.find((r) => r.h === 168),
            history = totals.filter(
              (r) => r.h >= 0 && r.h < 168 && r.h % 24 === 0 && r.kwh > 0,
            );
          energyRatio =
            last && history.length >= 5
              ? last.kwh /
                (history.reduce((sum, v) => sum + v.kwh, 0) / history.length)
              : null;
        }
        await recordFaults(found.group, found.bulbs, {
          profile: seen.profile,
          gateway: status.gateway,
          sample: seen.rows[0],
          signal: seen.raw || {},
          session: seen.session,
          now,
          maintenance: channel.maintenanceLocked,
          expectedOperation: desired,
          diagnostics: { restartCount, syncAge, energyRatio },
        });
        const version = storage.one(
          "SELECT version FROM active WHERE channel=?",
          k,
        )?.version;
        if (version && mirroredVersion !== version && io.publishProfile) {
          await io.publishProfile(channel, version, seen.profile);
          mirroredVersion = version;
        }
      }
    }
    storage.releaseRaw();
  }
  return { router, tick };
}

export function parseExtraChannels(raw) {
  const key = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
  const additional = z
    .array(
      z
        .object({
          device: key,
          relay: key,
          ct: key,
          commissioned: z.boolean().optional(),
        })
        .strict(),
    )
    .max(100)
    .parse(JSON.parse(raw || "[]"));
  const pairs = new Set([defaultChannel.device + "/" + defaultChannel.relay]);
  const sensors = new Set([defaultChannel.device + "/" + defaultChannel.ct]);
  for (const { device, relay, ct } of additional) {
    if (pairs.has(device + "/" + relay) || sensors.has(device + "/" + ct))
      throw Error("A relay or CT was assigned twice on the same controller.");
    pairs.add(device + "/" + relay);
    sensors.add(device + "/" + ct);
  }
  return additional;
}
export function openStage2(env) {
  if (!env.STAGE2_STORE_PATH || !isAbsolute(env.STAGE2_STORE_PATH))
    throw Error("Set STAGE2_STORE_PATH to a persistent SQLite file");
  const operators = operatorMapping(env.STAGE2_OPERATOR_UIDS);
  const io = portalTransport(env);
  const storage = new Storage(env.STAGE2_STORE_PATH);
  setStage2Storage(storage);
  const simulated = localStage2Review(env);
  const additional = parseExtraChannels(env.STAGE2_EXTRA_CHANNELS);
  const channels = [defaultChannel, ...additional];
  const router = Router({ caseSensitive: true });
  const tasks = channels.map((hardware, index) => {
    const base = index ? "/channels/" + path(hardware) : "/LG001";
    const runtime = createStage2({
      storage,
      io,
      operators,
      hardware,
      base,
      simulated,
      commissioned:
        !simulated &&
        physicalPermission(env, hardware) &&
        (!index || hardware.commissioned === true),
      automaticCommissioned: physicalPermission(env, hardware, "automatic"),
    });
    router.use(runtime.router);
    return runtime.tick;
  });
  async function tick() {
    for (const [index, sync] of tasks.entries()) {
      try {
        await sync();
      } catch (error) {
        console.error(
          "Channel sync failed",
          path(channels[index]),
          error.code || error.name,
        );
      }
    }
  }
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
    await io.close?.();
    setStage2Storage(null);
    storage.close();
  }
  return {
    router,
    start,
    stop,
    channels: channels.map(({ device, relay, ct }) => ({ device, relay, ct })),
  };
}
