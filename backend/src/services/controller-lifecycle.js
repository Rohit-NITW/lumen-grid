import { z } from "zod";
import { permit } from "../middleware/access.js";
import { ApiError } from "../middleware/errors.js";
import { idSchema as id } from "./validation.js";
import { audit, select, transaction, write } from "./equipment.js";
import {
  channelHealth,
  circuitSummary,
  devicePresence,
  directoryTransport,
} from "./controller-directory.js";
import { getStage2Storage } from "./stage2-store.js";

const update = z.object({ revision: id, confirm: z.literal(true) }).strict();
const lifecycle = update
  .extend({
    action: z.enum([
      "bind",
      "disable",
      "enable",
      "restore",
      "replace",
      "retry",
    ]),
    replacement_id: id.optional(),
    replacement_revision: id.optional(),
    device_account: z.string().trim().min(1).max(128).optional(),
  })
  .strict();
async function verifyIdentity(controller, candidate) {
  const transport = directoryTransport();
  if (!transport?.verifiedDeviceIdentity)
    throw new ApiError(503, "Connect to the device registry and retry.");
  const identity = await transport.verifiedDeviceIdentity(controller.device_id);
  if (
    !identity &&
    !controller.binding_uid &&
    candidate &&
    (await transport.provisionedDevice?.(controller.device_id, candidate))
  )
    return { uid: candidate, enabled: false, enroll: true };
  if (
    !identity ||
    (candidate && candidate !== identity.uid) ||
    (controller.binding_uid && controller.binding_uid !== identity.uid)
  )
    throw new ApiError(
      409,
      "Verify this unit's device account and hardware address before binding it.",
    );
  return identity;
}

// Server owns registry writes. Keep a durable desired state after a network
// interruption. A differently bound credential can never be enabled by a retry.
export async function synchronizeControllerRegistry(onlyId = null) {
  const io = directoryTransport();
  if (!io?.setDeviceEnabled) return;
  const pending = await select(
    "SELECT id FROM equipment_controllers WHERE registry_pending AND ($1::integer IS NULL OR id=$1) ORDER BY id",
    [onlyId],
  );
  for (const { id: controllerId } of pending) {
    await transaction(async (t) => {
      const [c] = await select(
        "SELECT * FROM equipment_controllers WHERE id=$1 AND registry_pending FOR UPDATE SKIP LOCKED",
        [controllerId],
        t,
      );
      if (!c || !c.binding_uid) return;
      const enable = c.disabled_at == null && c.archived_at == null;
      if (
        await io.setDeviceEnabled(
          c.device_id,
          c.binding_uid,
          enable,
          c.record_revision,
          c.enrollment_pending,
        )
      )
        await write(
          "UPDATE equipment_controllers SET registry_pending=false,enrollment_pending=false WHERE id=$1",
          [c.id],
          t,
        );
    }).catch(() => {
      /* A later discovery pass retries the persisted request. */
    });
  }
}

async function assertIdle(controller, t) {
  const [lock] = await select(
    "SELECT id FROM equipment_relays WHERE controller_id=$1 AND calibration_until>now() LIMIT 1",
    [controller.id],
    t,
  );
  if (
    lock ||
    getStage2Storage()
      ?.activeTargets?.()
      .some((s) => s.channel.split("/")[0] === controller.device_id)
  )
    throw new ApiError(
      409,
      "Stop calibration before changing this controller.",
    );
}
async function replaceController(old, next, actor, t) {
  if (
    next.id === old.id ||
    next.archived_at ||
    next.replaced_by ||
    !next.binding_uid ||
    !next.division_id
  )
    throw new ApiError(409, "Choose another registered and bound controller.");
  if (!old.binding_uid)
    throw new ApiError(
      409,
      "Bind the old unit to its registered identity before replacing it.",
    );
  await assertIdle(next, t);
  // A newly installed board gets its own acquisition history and commissioning.
  const groups = await select(
    "SELECT * FROM equipment_relays WHERE controller_id=ANY($1::integer[]) ORDER BY id FOR UPDATE",
    [[old.id, next.id]],
    t,
  );
  const originals = groups.filter((g) => g.controller_id === old.id);
  const successors = groups.filter((g) => g.controller_id === next.id);
  const used = await select(
    `SELECT r.id FROM equipment_relays r WHERE r.controller_id=$1 AND
    (r.previous_group_id IS NOT NULL OR EXISTS(SELECT 1 FROM bulbs b WHERE b.group_id=r.id)
      OR EXISTS(SELECT 1 FROM automation_versions v WHERE v.group_id=r.id)) LIMIT 1`,
    [next.id],
    t,
  );
  if (
    used.length ||
    originals.some(
      (g) =>
        !successors.find(
          (n) => n.relay_key === g.relay_key && n.ct_key === g.ct_key,
        ),
    )
  )
    throw new ApiError(
      409,
      "Choose an unused replacement with matching verified relay and sensor assignments.",
    );
  if (
    successors.some(
      (g) =>
        g.ct_key &&
        getStage2Storage()?.profile(
          [next.device_id, g.relay_key, g.ct_key].join("/"),
        ),
    )
  )
    throw new ApiError(
      409,
      "The replacement already has a calibration. Choose an unused controller.",
    );
  const programs = await select(
    `SELECT a.program FROM automation_delivery a JOIN equipment_relays r ON a.group_id=r.id
    WHERE r.controller_id=ANY($1::integer[]) AND a.program IS NOT NULL`,
    [[old.id, next.id]],
    t,
  );
  if (
    programs.some(
      ({ program: p }) =>
        p.end * 1000 > Date.now() && (p.spans?.length || p.fallbackOn),
    )
  )
    throw new ApiError(
      409,
      "Pause the old schedules and wait for their cached programmes to expire before replacement.",
    );
  for (const original of originals) {
    const replacement = successors.find(
      (g) => g.relay_key === original.relay_key,
    );
    await write(
      `UPDATE equipment_relays SET name=$2,division_id=$3,contactor_id=$4,bulb_type=$5,nominal_bulb_watts=$6,
      supply_voltage=$7,power_factor=$8,electrical_configured_at=$9,previous_group_id=$10,version=version+1,review_required=true WHERE id=$1`,
      [
        replacement.id,
        original.name,
        original.division_id,
        original.contactor_id,
        original.bulb_type,
        original.nominal_bulb_watts,
        original.supply_voltage,
        original.power_factor,
        original.electrical_configured_at,
        original.id,
      ],
      t,
    );
    // The legacy per-bulb meter uses a separate credential. An installer can
    // commission the successor meter independently of the group-monitoring board.
    const moved = await select(
      "UPDATE bulbs SET group_id=$2,controller_id=CASE WHEN controller_id=$3 THEN NULL ELSE controller_id END WHERE group_id=$1 AND is_active RETURNING id",
      [original.id, replacement.id, old.device_id],
      t,
    );
    await audit(
      actor,
      "controller-replacement-transfer",
      null,
      replacement.id,
      { previous_group_id: original.id, bulbs: moved.map((b) => b.id) },
      t,
    );
    await write(
      "UPDATE equipment_relays SET version=version+1,review_required=true WHERE id=$1",
      [original.id],
      t,
    );
  }
  await write(
    "UPDATE equipment_controllers SET disabled_at=coalesce(disabled_at,now()),registry_pending=(binding_uid IS NOT NULL),replaced_by=$2 WHERE id=$1",
    [old.id, next.id],
    t,
  );
  await write(
    "UPDATE equipment_controllers SET division_id=$2,disabled_at=coalesce(disabled_at,now()),registry_pending=true WHERE id=$1",
    [next.id, old.division_id],
    t,
  );
}
export function mountControllerLifecycle(router) {
  router.get(
    "/controllers/archived",
    permit("controllers.manage"),
    async (_req, res) => {
      const rows = await select(
        "SELECT id,display_id,device_id,name,record_revision,archived_at FROM equipment_controllers WHERE archived_at IS NOT NULL ORDER BY name,id",
      );
      res.json({ rows });
    },
  );
  router.get("/controllers/:id/health", async (req, res) => {
    const [c] = await select(
      "SELECT id,device_id,display_id,name,hardware_model,capability_source,disabled_at,bound_at,registry_pending FROM equipment_controllers WHERE id=$1",
      [id.parse(req.params.id)],
    );
    if (!c) throw new ApiError(404, "Controller not found.");
    const channels = await select(
      `SELECT r.id,r.name,r.relay_key,r.ct_key,r.review_required,EXISTS(SELECT 1 FROM equipment_relays p WHERE p.controller_id=r.controller_id AND p.id<>r.id AND p.ct_key=r.ct_key) AS sensor_shared,d.generation,d.receipt
      FROM equipment_relays r LEFT JOIN automation_delivery d ON d.group_id=r.id WHERE r.controller_id=$1 ORDER BY r.id`,
      [c.id],
    );
    const store = getStage2Storage();
    const reports = channels.map((channel) => {
      const hardware = [c.device_id, channel.relay_key, channel.ct_key].join(
        "/",
      );
      const h = channelHealth({ ...channel, device_id: c.device_id });
      const sample = channel.ct_key && store?.latestObservation(hardware);
      return {
        ...channel,
        health: h,
        last_upload_at:
          channel.ct_key && store
            ? (store.one(
                "SELECT max(received) AS at FROM captures WHERE channel=?",
                hardware,
              )?.at ?? null)
            : null,
        last_reading_at: sample?.time || null,
        calibration_status: circuitSummary({
          ...channel,
          device_id: c.device_id,
        }).calibration_status,
      };
    });
    const latest = reports
      .filter((r) => r.health?.lastSeen)
      .sort((a, b) => b.health.lastSeen - a.health.lastSeen)[0];
    res
      .set("Cache-Control", "private, no-store")
      .json({
        controller: c,
        ...devicePresence(c.device_id),
        latest: latest?.health || null,
        channels: reports,
      });
  });
  router.post(
    "/controllers/:id/lifecycle",
    permit("controllers.manage"),
    async (req, res) => {
      const controllerId = id.parse(req.params.id);
      const b = lifecycle.parse(req.body);
      const affected = [controllerId];
      if (b.action === "replace") {
        if (
          !b.replacement_id ||
          !b.replacement_revision ||
          b.replacement_id === controllerId
        )
          throw new ApiError(400, "Choose another replacement controller.");
        affected.push(b.replacement_id);
      }
      await transaction(async (t) => {
        const rows = await select(
          "SELECT * FROM equipment_controllers WHERE id=ANY($1::integer[]) ORDER BY id FOR UPDATE",
          [affected],
          t,
        );
        const c = rows.find((c) => c.id === controllerId);
        if (
          !c ||
          (!!c.archived_at && b.action !== "restore" && b.action !== "retry")
        )
          throw new ApiError(404, "Controller not found.");
        if (c.record_revision !== b.revision)
          throw new ApiError(
            409,
            "This controller changed. Refresh and try again.",
          );
        await assertIdle(c, t);
        if (b.action === "bind") {
          const identity = await verifyIdentity(c, b.device_account);
          if (
            req.user.access_location_id &&
            !(await directoryTransport()?.deviceAssignedToSite?.(
              identity.uid,
              req.user.access_location_id,
            ))
          )
            throw new ApiError(
              403,
              "A site administrator can bind only a device provisioned for this location.",
            );
          if (
            (!identity.enabled && !identity.enroll) ||
            c.disabled_at ||
            c.replaced_by
          )
            throw new ApiError(409, "The device registration is disabled.");
          await write(
            "UPDATE equipment_controllers SET binding_uid=$2,bound_at=now(),enrollment_pending=$3,registry_pending=$3 WHERE id=$1 AND binding_uid IS NULL",
            [c.id, identity.uid, !!identity.enroll],
            t,
          );
        } else if (b.action === "disable" || b.action === "enable") {
          if (b.action === "enable" && c.replaced_by)
            throw new ApiError(
              409,
              "This unit was replaced. Open the replacement controller.",
            );
          let uid = c.binding_uid;
          if (
            !uid &&
            !req.user.access_location_id &&
            directoryTransport()?.verifiedDeviceIdentity
          )
            uid =
              (await directoryTransport().verifiedDeviceIdentity(c.device_id))
                ?.uid ?? null;
          await write(
            `UPDATE equipment_controllers SET disabled_at=CASE WHEN $2 THEN now() ELSE NULL END,binding_uid=$3::varchar,
          bound_at=CASE WHEN $3::varchar IS NULL THEN bound_at ELSE coalesce(bound_at,now()) END,registry_pending=($3::varchar IS NOT NULL) WHERE id=$1`,
            [c.id, b.action === "disable", uid],
            t,
          );
        } else if (b.action === "restore") {
          if (!c.archived_at)
            throw new ApiError(
              409,
              "This controller is already in the directory.",
            );
          await write(
            "UPDATE equipment_controllers SET archived_at=NULL,disabled_at=coalesce(disabled_at,now()) WHERE id=$1",
            [c.id],
            t,
          );
        } else if (b.action === "replace") {
          const next = rows.find((v) => v.id === b.replacement_id);
          if (!next || next.record_revision !== b.replacement_revision)
            throw new ApiError(
              409,
              "The replacement controller changed. Refresh and retry.",
            );
          await replaceController(c, next, req.user.id, t);
        }
        await audit(
          req.user.id,
          "controller-" + b.action,
          null,
          null,
          {
            controller_id: c.id,
            device_id: c.device_id,
            replacement_id: b.replacement_id,
          },
          t,
        );
      });
      for (const id of affected) await synchronizeControllerRegistry(id);
      res.sendStatus(204);
    },
  );
}
