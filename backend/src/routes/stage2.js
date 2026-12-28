import { daylightFor, observedSwitchCount } from "../services/field-diagnostics.js";
import { acquireRuntimeOwner } from "../services/runtime-owner.js";
import { calibrationReminder, discoverController, rememberChannel, setDirectoryTransport } from "../services/controller-directory.js";
import { select } from "../services/equipment.js";
import { channelFeedback } from "../services/relay-feedback.js";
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
import { hasPermission, permit } from "../middleware/access.js";
import { measuredLoad } from "../services/circuit-estimate.js";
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
import { synchronizeControllerRegistry } from "../services/controller-lifecycle.js";
import { portalTransport } from "../../../stage2/Backend/transport.mjs";

// Historic deep links and stores use the first release's bundled deployment settings.
import legacyChannel from "../../../stage2/Backend/legacy-channel.json" with {type:"json"};
const actionSchemas = {
  start: z
    .object({
      mode: z.enum(["observed", "guided", "automatic"]),
      reviewAuto: z.literal(true).optional(),
      operatorWizard: z.literal(true).optional(),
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
      referenceVoltage:z.number().positive().max(1000).finite().optional(),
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
      normalSeconds: z.number().int().min(5).max(300),
      diagnosticSeconds: z.number().int().min(2).max(10),
      minutes: z.number().int().min(0).max(10),
    })
    .strict(),
  stop: z.object({}).strict(),
  supervise: z.object({ sessionId: z.string().uuid() }).strict(),
  accept: z.object({ sessionId: z.string().uuid() }).strict(),
  discard: z.object({ sessionId: z.string().uuid() }).strict(),
  restore: z.object({
    version: z.string().min(1).max(128),
    expectedActiveVersion: z.string().min(1).max(128).nullable().optional(),
    groupVersion: z.number().int().positive().optional(),
  }).strict(),
  relay: z
    .object({
      state: z.enum(["ON", "OFF"]),
      expectedMode: z.enum(["TEST", "LIVE"]).optional(),
      groupVersion: z.number().int().positive().optional(),
      confirmAffected: z.literal(true).optional(),
      bulbId: z.number().int().positive().optional(),
      previousCommand: z.string().max(128).nullable().optional(),
      gatewaySession: z.string().min(1).max(128).optional(),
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
      supplyVoltage: group.supply_voltage == null ? null : Number(group.supply_voltage),
      powerFactor: group.power_factor == null ? null : Number(group.power_factor),
      voltageAt: group.electrical_configured_at ? Date.parse(group.electrical_configured_at) : null,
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
  hardware = legacyChannel,
  base = "/" + hardware.device,
  findChannel = () => inventory(hardware),
  commissioned = false,
  automaticCommissioned = false,
  assertOwnership = () => {},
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
    energyRatio = null,
    switchKey = null, switchCount = null;
  // An expired remote lease releases itself. Only an active/recent local collection needs a transport update.
  let leaseState = false,
    refreshLeaseAt = 0;
  const runLocked = (found, work) =>
    found.group ? controlGroupLock(found.group.id, work) : work(null);
  function commissionedFor(found) {
    return !!(
      commissioned &&
      !simulated &&
      found.group && !found.group.sensor_shared &&
      found.group.device_id === hardware.device &&
      found.group.relay_key === hardware.relay &&
      found.group.ct_key === hardware.ct &&
      found.bulbs?.length
    );
  }

  router.use(auth,permit("monitor"));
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
    if (req.method !== "GET" && (found.group?.disabled_at || found.group?.registry_pending))
      throw new ApiError(409,"This controller is disabled. Review its equipment settings.");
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
  function recordReceipt(key, status) {
    if (status?.gateway.matched)
      storage.run("UPDATE relay_history SET ack=?,ack_at=? WHERE channel=? AND command_id=? AND ack IS NULL",
        status.ack.result, status.ack.acknowledgedAt, key, status.command.commandId);
  }
  router.get(base + "/control", async (req, res) => {
    const key = path(req.channel);
    const [status, operator] = await Promise.all([
      io.status(req.channel).catch(() => null),
      operatorUid(req.user, "switch").catch(() => null),
    ]);
    const gateway = status?.gateway ?? gatewayView(null, null, null, storage.now());
    const simulation = simulated && gateway.mode === "TEST" && gateway.output === "DISABLED";
    const physical = commissionedFor(req.found) && gateway.mode === "LIVE" && ["ON", "OFF"].includes(gateway.output);
    const bulbs = req.found.bulbs || [req.bulb];
    recordReceipt(key, status);
    res.json({
      channel: { device: hardware.device, relay: hardware.relay, ct: hardware.ct },
      groupVersion: req.found.group?.version, bulbs, simulated,
      simulationFault: simulated ? storage.one("SELECT fault FROM review_faults WHERE channel=?", key)?.fault || "normal" : null,
      online: gateway.online, session: gateway.session, mode: gateway.mode,
      canSwitch: !!operator && !req.found.group?.registry_pending && !req.found.group?.disabled_at && !req.found.group?.sensor_shared && gateway.online && (simulation || physical) && bulbs.length > 0,
      assigned: !!operator, enabled: simulation || physical, locked: !!req.found.maintenance?.locked,
      calibrating: storage.session(key)?.status === "running",
      feedback: channelFeedback(storage, key, { ...status, gateway }, simulation),
      history: storage.all("SELECT command_id,issued,actor,state,mode,ack,ack_at FROM relay_history WHERE channel=? ORDER BY issued DESC LIMIT 12", key),
    });
  });
  function displaySession(session) {
    if (simulated && session?.status === "cancelled" &&
        session.message === "Stopped. Check physical relay output.")
      return { ...session, message: "Calibration stopped. The virtual light has returned to normal control." };
    return session;
  }
  function sensorProblem(k, gateway) {
    if (!gateway?.online) return "Device offline. Reconnect the gateway and retry.";
    if (gateway.pending) return "A switch request is still in progress.";
    const latest = storage.one(
      "SELECT t.time,c.boot,c.known,c.signal FROM telemetry t JOIN captures c USING(channel,id) WHERE channel=? ORDER BY t.time DESC,t.id DESC LIMIT 1", k,
    );
    if (!latest?.known || !latest.boot || !gateway.session?.startsWith(latest.boot + "-"))
      return "The current sensor has not reported since the gateway restarted.";
    const age = storage.now() - latest.time;
    if (age < 0 || age > 90000) return "The current reading is out of date. Check the sensor and retry.";
    const signal = latest.signal && JSON.parse(latest.signal);
    if (!signal || signal.clipped || signal.unstable)
      return "The sensor reading is unstable. Check the sensor and retry.";
    return null;
  }
  async function automaticReady(found) {
    return automaticCommissioned && commissionedFor(found) &&
      !!(await io.automaticApproved?.(found.channel).catch(() => false));
  }
  // A narrow snapshot for the operator's wizard, independent of graph history and energy totals.
  router.get(base + "/calibration", async (req, res) => {
    const k = path(req.channel);
    const [status, operator] = await Promise.all([
      io.status(req.channel).catch(() => null),
      operatorUid(req.user, "calibration").catch(() => null),
    ]);
    const gateway = status?.gateway;
    const group = req.found.group;
    const physical = commissionedFor(req.found) && gateway?.mode === "LIVE" && ["ON","OFF"].includes(gateway.output);
    const automatic = physical && hasPermission(req.user, "switch") && await automaticReady(req.found);
    const mode = simulated ? "simulation" : physical ? "live" : "observed";
    const session = displaySession(storage.session(k));
    const profile = storage.profile(k);
    const activeVersion = storage.one("SELECT version FROM active WHERE channel=?", k)?.version ?? null;
    // A later restore can change the active version while the operator is viewing a completed run.
    const completedRun = session?.status === "complete" && session.id !== activeVersion
      ? storage.one("SELECT body FROM profiles WHERE channel=? AND version=?", k, session.id)
      : null;
    const reason = (group?.disabled_at || group?.registry_pending) ? "This controller is disabled. Review its equipment settings." : group?.sensor_shared ? "This current sensor measures multiple relay circuits. Independent calibration requires a dedicated current sensor." :
      storage.conflictingTarget(k, operator) ? "Stop your other calibration before starting this circuit." : sensorProblem(k, gateway) ||
      (!operator ? "Your account needs permission to calibrate this light." :
        req.found.maintenance?.locked ? "Maintenance is in progress on this circuit." :
        (!group || !req.found.bulbs?.length) ? "Assign a light, relay and current sensor to this circuit." :
        mode === "live" && !automatic ? "Automatic switching needs separate commissioning approval and switch permission." :
        mode !== "live" && !(gateway.mode === "TEST" && gateway.output === "DISABLED") ?
          "The gateway is not in the approved current-monitoring mode." : null);
    res.json({
      mode, reason, online: !!gateway?.online, automatic: simulated || automatic,
      channel: hardware, group, bulbs: req.found.bulbs || [], session, profile, activeVersion,
      completedProfile: completedRun ? JSON.parse(completedRun.body) : null,
      lightState: gateway?.online ? channelFeedback(storage, k, status, simulated).observed : null,
      owned: !!session && session.operator === operator, canCalibrate: !!operator,
      ...calibrationReminder(profile?.completedAt),
      canRestore: !!operator && !group?.sensor_shared && !req.found.maintenance?.locked,
      versions: storage.all("SELECT version, json_extract(body,'$.completedAt') AS completedAt,json_extract(body,'$.referenceAmps') AS referenceAmps FROM profiles WHERE channel=? ORDER BY rowid DESC", k),
    });
  });
  router.get(base + "/calibration/report", (req,res) => {
    const k = path(req.channel);
    const version = req.query.version ?? storage.one("SELECT version FROM active WHERE channel=?",k)?.version;
    const profile = typeof version === "string" && storage.one("SELECT body FROM profiles WHERE channel=? AND version=?",k,version);
    if (!profile) throw new ApiError(404,"There is no saved calibration report for this circuit and version.");
    const body=JSON.parse(profile.body);
    if(req.user.access_location_id && body.context?.locationId && Number(body.context.locationId)!==req.user.access_location_id)
      throw new ApiError(404,"There is no saved calibration report for this circuit and version.");
    res.attachment([hardware.device,hardware.relay,hardware.ct,version].join("-")+".json")
      .json({channel:hardware,version,profile:body});
  });
  if (simulated) router.post(base + "/simulation/fault", async (req, res) => {
    const { fault } = z.object({ fault: z.enum(["normal", "open", "stuck", "partial"]) }).strict().parse(req.body);
    if (!(await operatorUid(req.user, "switch"))) throw new ApiError(403, "An authorized simulator operator is required.");
    await coord.locked(req.channel, async () => {
      const key = path(req.channel);
      if (storage.session(key)?.status === "running") throw new ApiError(409, "Stop calibration before changing the simulated load.");
      storage.run("INSERT OR REPLACE INTO review_faults VALUES(?,?)", key, fault);
    });
    res.sendStatus(204);
  });
  router.get(base, async (req, res) => {
    const status = await io.status(req.channel).catch(() => null);
    const gateway =
      status?.gateway ?? gatewayView(null, null, null, storage.now());
    const { command, ack } = status ?? {};
    const canSwitch =
      !!status && !req.found.group?.sensor_shared && !!(await operatorUid(req.user, "switch").catch(() => null));
    const canCalibrate =
      !!status &&
      !!(await operatorUid(req.user, "calibration").catch(() => null));
    const canOperate = canSwitch || canCalibrate;
    const physical =
      commissionedFor(req.found) && gateway.mode === "LIVE" && gateway.online;
    const overview = storage.overview(path(req.channel));
    const group = req.found.group;
    const load = group
      ? measuredLoad(storage,path(req.channel),group,req.found.bulbs,status,overview.profile,req.found.maintenance?.locked)
      : null;
    res.json({
      ...overview,
      session: displaySession(overview.session),
      ownsCalibration: !!overview.session && overview.session.operator === operators.get(req.user.email.toLowerCase()),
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
      assertOwnership();
      const group = req.found.group;
      const current = group
        ? (
            await pgRows(
              "SELECT r.version,r.review_required,c.disabled_at,c.archived_at,c.registry_pending FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id WHERE r.id=$1 FOR SHARE OF r,c",
              [group.id],
              tx,
            )
          )[0]
        : null;
      if (current?.disabled_at || current?.archived_at || current?.registry_pending) throw new ApiError(409,"This controller is disabled. Review its equipment settings.");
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
      if (action === "capture" && storage.session(path(req.channel))?.status === "running")
        throw new ApiError(409,"Stop calibration before changing sensor acquisition.");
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
      if (group && current?.version !== group.version && action !== "stop" && action !== "discard")
        throw new ApiError(409, "The selected circuit changed. Refresh the equipment before continuing.");
      if (storage.conflictingTarget(k, null) && ["start","relay","collect","capture","restore","accept"].includes(action))
        throw new ApiError(409,"Another calibration is using this relay or current sensor.");
      if(group?.sensor_shared && action === "relay") throw new ApiError(409,"This sensor spans several relays. Configure independent feedback before switching this circuit.");
      if (group?.sensor_shared && ["start","collect","restore","accept"].includes(action))
        throw new ApiError(409, "This current sensor measures multiple relay circuits. Independent calibration requires a dedicated current sensor.");
      if (action === "restore") {
        if(lock.locked) throw new ApiError(409,"Maintenance is in progress on this circuit.");
        if(group && (body.groupVersion!==current?.version || body.expectedActiveVersion===undefined))
          throw new ApiError(409,"Refresh the circuit and choose a saved version again.");
        if(body.expectedActiveVersion!==undefined && body.expectedActiveVersion!==(storage.one("SELECT version FROM active WHERE channel=?",k)?.version??null))
          throw new ApiError(409,"The active calibration changed. Refresh before restoring.");
        if(storage.session(k)?.status==="review") throw new ApiError(409,"Save or discard the current calibration first.");
      }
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
            if (s.operator !== uid)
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
              storage.commitProfile(k,s.id,s.candidate);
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
        if (group && !req.found.bulbs?.length) throw new ApiError(409,"Assign a light to this circuit before calibrating.");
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

        const { gateway } = await io.status(req.channel);
        const unavailable = sensorProblem(k, gateway);
        if (unavailable) throw new ApiError(409, unavailable);
        if (body.mode !== "observed") {
          if (gateway.mode !== "LIVE" || !["ON", "OFF"].includes(gateway.output))
            throw new ApiError(409, "The commissioned gateway has not confirmed its output.");
          if (body.mode === "automatic" && !(await automaticReady(req.found)))
            throw new ApiError(409, "Automatic switching is not approved for this circuit.");
          const [delivery] = await pgRows(
            "SELECT generation,receipt,program FROM automation_delivery WHERE group_id=$1", [group.id], tx,
          );
          if (delivery?.generation > 0 && (delivery.receipt?.result !== "STORED" ||
              String(delivery.receipt?.generation) !== String(delivery.generation)))
            throw new ApiError(409, "The gateway is updating its schedule. Retry after it confirms the update.");
          // A gateway may execute its cached schedule without another backend write.
          // Refuse LIVE cycles while that program can still affect the physical output.
          if (delivery?.program?.mode === "LIVE" && Number(delivery.program.end) * 1000 >= storage.now())
            throw new ApiError(409,"Pause the active hardware schedule and wait for its program to expire before calibrating this relay.");
          body.sampleSeconds ??= 60;
        }
        if (body.operatorWizard) {
          if (!group || !req.found.bulbs?.length || body.groupVersion !== current?.version ||
              (req.found.bulbs.length > 1 && !body.confirmAffected))
            throw new ApiError(409, "The connected lights changed. Review the circuit again.");
          if (!(body.reference > 0)) throw new ApiError(400, "Enter the measured current first.");
          // The server owns all capture timing, and the last accepted sample is an ON reading.
          body.stabilizationSeconds = 5;
          body.sampleSeconds = simulated ? 0 : 30;
        }
        body.supervised = body.mode === "automatic";
        body.simulated = simulated;
        body.groupVersion = current?.version ?? null;
        body.context = {
          device: hardware.device, relay: hardware.relay, ct: hardware.ct,
          organizationId: group?.organization_id ?? null, locationId: group?.location_id ?? null, divisionId: group?.division_id ?? null,
          locationName: group?.location_name ?? null, divisionName: group?.division_name ?? null,
          controllerName: group?.controller_name ?? null, controllerDisplayId:group?.controller_display_id ?? null,
          referenceVoltage:body.referenceVoltage ?? null, voltageAt:body.referenceVoltage ? storage.now() : null,
          voltageSource:body.referenceVoltage ? "manual" : null, tolerancePct:Number(group?.tolerance_pct ?? 15), relayName: group?.name ?? null,
          controllerId: group?.controller_id ?? null, relayId: group?.id ?? null,
          sensorId: group?.sensor_id ?? null, circuitId: group?.circuit_id ?? null,
          hardwareConfigurationVersion: group?.configuration_version ?? null,
          bulbs: (req.found.bulbs || []).map(({id,bulb_code,wattage,bulb_type}) => ({id,code:bulb_code,watts:wattage,type:bulb_type || null})),
        };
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
          const status = await io
            .status(req.channel)
            .catch(() => {
              throw new ApiError(503, "Gateway status is unavailable.");
            });
          const { health, gateway, command } = status;
          recordReceipt(k, status);
          rememberChannel(req.channel, status, channelFeedback(storage,k,status,simulated));
          const previous = command?.session === gateway.session && command?.mode === gateway.mode ? command.commandId : null;
          if ((body.gatewaySession && body.gatewaySession !== gateway.session) ||
              (body.previousCommand !== undefined && body.previousCommand !== previous))
            throw new ApiError(409, "The device state changed. Check the switch and try again.");
          if (body.bulbId != null && !req.found.bulbs?.some((b) => b.id === body.bulbId))
            throw new ApiError(409, "This light is no longer assigned to this relay.");
          if (group && (current?.version !== group.version || !req.found.bulbs.length ||
              (req.found.bulbs.length > 1 && (!body.confirmAffected || body.groupVersion !== current.version))))
            throw new ApiError(409, "Review the list of connected lights before switching this group.");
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
          const recordIssue = (id) => storage.run(
            "INSERT OR IGNORE INTO relay_history(channel,command_id,issued,actor,state,mode) VALUES(?,?,?,?,?,?)",
            k, id, storage.now(), req.user.email, body.state, gateway.mode);
          const id = await io
            .issue(req.channel, uid, health, command, body.state, "manual", recordIssue)
            .catch((error) => {
              if (error.status) throw error;
              throw new ApiError(
                409,
                "The gateway did not accept this TEST command. Refresh its heartbeat and operator assignment.",
              );
            });
          recordIssue(id);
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
      if(group && action === "start"){
        const started=storage.session(k);
        await pgRows("UPDATE equipment_relays SET calibration_session=$2,calibration_until=$3 WHERE id=$1 RETURNING id",
          [group.id,started.id,new Date(started.expires)],tx);
      }
      if(group && action === "stop") await pgRows("UPDATE equipment_relays SET calibration_session=NULL,calibration_until=NULL WHERE id=$1 RETURNING id",[group.id],tx);
      if (action === "restore" && group) {
        const saved = storage.profile(k);
        await pgRows("UPDATE equipment_relays SET review_required=$2 WHERE id=$1 RETURNING id",
          [group.id, saved?.groupVersion == null || saved.groupVersion !== current.version ||
            saved.context?.hardwareConfigurationVersion !== group.configuration_version], tx);
      }
      return null;
    });
    if (response) return res.status(201).json(response);
    return res.sendStatus(204);
  });
  async function tick(schedules) {
    const found = await findChannel();
    if (found && !found.group?.disabled_at && !found.group?.registry_pending) {
      const channel = {
          ...found.channel,
          automaticCommissioned:
            automaticCommissioned && commissionedFor(found),
        },
        k = path(channel);
      await runLocked(found, async (tx) => {
        assertOwnership();
        if (found.group) {
          const lock = await readMaintenance(channel.device, channel.relay, tx);
          channel.maintenanceLocked = lock.locked;
          if(found.group.sensor_shared) {
            const current = storage.session(k);
            if(current?.status==="running") storage.fail(k,current,"The sensor now measures more than one circuit. Review its mapping.");
            return;
          }
          const [membership] = await pgRows(
            "SELECT r.version,r.calibration_session,c.disabled_at,c.archived_at,c.registry_pending FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id WHERE r.id=$1 FOR SHARE OF r,c",
            [found.group.id],
            tx,
          );
          if (!membership || membership.disabled_at || membership.archived_at || membership.registry_pending || membership.version !== found.group.version) return;
          channel.groupVersion = membership.version;
          const active=storage.session(k);
          if(active?.status==="running" && active.id!==membership.calibration_session) {
            storage.fail(k,active,"The hardware reservation changed. Review the circuit and start again.");
          }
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
        if(found.group && s?.status!=="running")
          await pgRows("UPDATE equipment_relays SET calibration_session=NULL,calibration_until=NULL WHERE id=$1 AND calibration_session IS NOT NULL RETURNING id",[found.group.id],tx);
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
          storage.one("SELECT version FROM active WHERE channel=?",k)?.version === s.id &&
          s.groupVersion != null &&
          found.group.review_required
        )
          await pgRows(
            "UPDATE equipment_relays SET review_required=false WHERE id=$1 AND version=$2 RETURNING id",
            [found.group.id, s.groupVersion],
            tx,
          );
      });
      if (found.group && !found.group.sensor_shared) {
        const sample = storage.latestObservation(k),
          profile = storage.profile(k),
          status = await (io.monitorStatus || io.status)(channel)
            .catch(() => ({ gateway: { online: false } }));
        recordReceipt(k, status);
        const load = measuredLoad(storage,k,found.group,found.bulbs,status,profile,channel.maintenanceLocked);
        rememberChannel(channel, status, {...channelFeedback(storage,k,status,simulated,sample), load});
        const { effectiveAutomation } =
          await import("../services/automation.js");
        const desired = await effectiveAutomation(found.group.id,storage.now(),schedules).catch(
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
        const currentSession=storage.session(k);
        const observationKey=[sample?.id,Math.floor(now/60000),currentSession?.status,currentSession?.finishedAt].join("/");
        if(switchKey!==observationKey){
          switchCount=observedSwitchCount(storage,k,now,simulated,currentSession);
          switchKey=observationKey;
        }
        const daylight=["ON","OFF"].includes(desired) && sample?.timeKnown ? await daylightFor(found.group.location_id,sample.time,now) : null;
        const modelOutput=simulated && sample ? storage.one("SELECT intended FROM circuit_meter_samples WHERE channel=? AND id=?",k,sample.id)?.intended : null;
        await recordFaults(found.group, found.bulbs, {
          profile, load,
          gateway: status.gateway,
          sample: modelOutput ? {...sample,output:modelOutput} : sample,
          signal: sample?.signal || {},
          session: storage.session(k),
          now,
          maintenance: channel.maintenanceLocked,
          expectedOperation: desired,
          diagnostics: { restartCount, syncAge, energyRatio, switchCount, daylight, signalDbm:status.health?.details?.signalDbm,
            contactor:status.health?.details?.contactorState, heartbeat:status.health?.lastSeen,
            contactorExpected:simulated && Math.abs(Number(status.health?.lastSeen)-Number(sample?.time))<=30000 ? modelOutput : status.health?.output,
            reportSeconds:status.health?.capture?.effectiveSeconds },
        });
        const version = storage.one(
          "SELECT version FROM active WHERE channel=?",
          k,
        )?.version;
        if (version && mirroredVersion !== version && io.publishProfile) {
          await io.publishProfile(channel, version, profile);
          mirroredVersion = version;
        }
      }
    }
    storage.releaseRaw();
  }
  return { router, tick };
}

const channelSpec = z.object({
  device: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), relay:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  ct:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), commissioned:z.boolean().optional(),
}).strict();
function channelsFrom(raw, initial) {
  const inputs = z.array(channelSpec).parse(JSON.parse(raw || "[]"));
  const seen = new Set(initial.map(c=>c.device+"/"+c.relay));
  for(const {device,relay} of inputs) {
    const address = device+"/"+relay;
    if(seen.has(address)) throw Error("A relay was assigned twice on the same controller.");
    seen.add(address);
  }
  return inputs;
}
export const parseExtraChannels = raw => channelsFrom(raw,[legacyChannel]);
export function configuredChannels(env) {
  return env.STAGE2_CHANNELS ? channelsFrom(env.STAGE2_CHANNELS,[]) : [legacyChannel,...parseExtraChannels(env.STAGE2_EXTRA_CHANNELS)];
}
export async function openStage2(env) {
  if (!env.STAGE2_STORE_PATH || !isAbsolute(env.STAGE2_STORE_PATH))
    throw Error("Set STAGE2_STORE_PATH to a persistent SQLite file");
  const operators = operatorMapping(env.STAGE2_OPERATOR_UIDS);
  const configured = configuredChannels(env);
  const simulated = localStage2Review(env);
  const owner = await acquireRuntimeOwner();
  let io,storage;
  try {
    io=portalTransport(env);
    storage=new Storage(env.STAGE2_STORE_PATH, Date.now, { source: simulated ? "simulation" : "physical" });
  } catch(error) {
    await io?.close?.();await owner.close();throw error;
  }
  storage.assertOwnership=owner.assert;
  for(const action of ["issue","setCaptureRequest","publishProfile","calibrationReporting","ack"]){
    const send=io[action];
    if(send) io[action]=(...args)=>{owner.assert();return send.apply(io,args);};
  }
  setStage2Storage(storage);
  setDirectoryTransport(io);
  const runtime = new Map();
  function channelRuntime(c) {
    const k = path(c);
    if (!runtime.has(k)) {
      const hardware = {device:c.device,relay:c.relay,ct:c.ct};
      // Only server-owned configuration and commissioning can authorize physical output.
      const allow = configured.find(grant=>path(grant)===k);
      const legacyInstall = !env.STAGE2_CHANNELS && k===path(legacyChannel);
      runtime.set(k,createStage2({
        storage,io,operators,hardware,base:"",simulated,assertOwnership:owner.assert,
        commissioned: !simulated && physicalPermission(env,hardware) && (legacyInstall || allow?.commissioned===true),
        automaticCommissioned:physicalPermission(env,hardware,"automatic"),
      }));
    }
    return runtime.get(k);
  }
  const router = Router({caseSensitive:true});
  router.use("/channels/:device/:relay/:ct", authenticate,async(req,res,next)=>{
    const hardware=channelSpec.parse(req.params);
    if (!runtime.has(path(hardware)) && !(await inventory(hardware))) throw new ApiError(404,"No matching controller, relay and current sensor mapping.");
    channelRuntime(hardware).router(req,res,next);
  });
  if(configured.some(c=>path(c)===path(legacyChannel)))
    router.use("/"+legacyChannel.device,(req,res,next)=>channelRuntime(legacyChannel).router(req,res,next));
  let channels = configured.map(({device,relay,ct})=>({device,relay,ct}));
  let discoverAt = 0;
  async function tick() {
    if(await owner.recover()) {
      // A lost coordination connection invalidates any worker's in-flight electrical intent.
      for(const {channel,session} of storage.activeTargets())
        storage.fail(channel,session,"The database connection changed. Review the reported light state before starting again.");
    }
    owner.assert();
    if(Date.now()>=discoverAt) {
      discoverAt = Date.now()+60000;
      try {
        await synchronizeControllerRegistry();
        const devices = await io.registeredDevices();
        for(const device of devices) {
          try { await discoverController(device); }
          catch(e) { console.warn("Controller capabilities need review",device,e.code||e.name); }
        }
      } catch(e) { console.warn("Controller discovery unavailable",e.code||e.name); }
    }
    const assigned=await select(`SELECT c.device_id AS device,r.relay_key AS relay,r.ct_key AS ct FROM equipment_relays r
      JOIN equipment_controllers c ON c.id=r.controller_id WHERE c.archived_at IS NULL AND c.disabled_at IS NULL AND NOT c.registry_pending AND r.ct_key IS NOT NULL ORDER BY c.id,r.id`);
    channels=assigned;
    const active=new Set(assigned.map(path));
    for (const previous of runtime.keys()) if(!active.has(previous)){
      const old=storage.session(previous);
      if(old?.status==="running") storage.fail(previous,old,"Controller or sensor mapping changed. Review the circuit and start again.");
      const [device,relay,ct]=previous.split("/");
      io.dropChannel?.({device,relay,ct});
      runtime.delete(previous);
    }
    // Reuse the two fleet directory queries for this monitoring sweep. Command and schedule publication still recheck their grants.
    const {automationSnapshot}=await import("../services/automation.js");
    const schedules=await automationSnapshot().catch(()=>({groups:[],byGroup:new Map(),saved:new Map()}));
    // Bounded batches keep slow or disconnected devices independent.
    for(let i=0;i<assigned.length;i+=6)
      await Promise.all(assigned.slice(i,i+6).map(async c=>{
        try { await channelRuntime(c).tick(schedules); }
        catch(e) { console.error("Channel sync failed",path(c),e.code||e.name); }
      }));
  }
  let timer,job,closed=false;
  function start() {
    if(closed||job||timer) return;
    job=tick().catch(e=>console.warn("Controller sync will retry",e.code||e.name)).finally(()=>{
      job=null;
      if(!closed) timer=setTimeout(()=>{timer=null;start();},5000);
    });
  }
  async function stop() {
    closed=true; clearTimeout(timer); await job; await io.close?.();
    setDirectoryTransport(null); setStage2Storage(null); storage.close(); await owner.close();
  }
  return {router,start,stop,get channels(){return channels;}};
}
