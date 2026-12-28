import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import Decimal from "decimal.js";
import { Op, QueryTypes } from "sequelize";
import {
  Bulb,
  BulbStatus,
  EnergyReading,
  Controller,
  sequelize,
} from "../models/index.js";
import { ApiError } from "../middleware/errors.js";
import { EventEmitter } from "node:events";
export const monitoringEvents = new EventEmitter(); // Attach an authenticated WebSocket/SSE bridge here in a future release.
export const keyHash = (value) =>
  createHash("sha256").update(value).digest("hex");
const quantity = z
  .number()
  .finite()
  .min(0)
  .max(999999999)
  .refine(
    (n) => new Decimal(n).decimalPlaces() <= 6,
    "Energy supports up to six decimal places.",
  );
export const readingSchema = z
  .object({
    controller_id: z.string().min(1).max(80),
    bulb_id: z.number().int().positive(),
    status: z.enum(["ON", "OFF"]),
    cumulative_kwh: quantity.optional(),
    interval_kwh: quantity.optional(),
    reading_type: z.enum(["CUMULATIVE", "INTERVAL"]).default("CUMULATIVE"),
    timestamp: z.iso.datetime({ offset: true }),
    event_id: z.string().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const valid =
      v.reading_type === "CUMULATIVE"
        ? v.cumulative_kwh !== undefined && v.interval_kwh === undefined
        : v.interval_kwh !== undefined && v.cumulative_kwh === undefined;
    if (!valid)
      ctx.addIssue({
        code: "custom",
        message: "Send exactly the energy field matching the reading_type.",
      });
  });
export async function ingest(payload, apiKey) {
  const input = readingSchema.parse(payload);
  const controller = await Controller.findByPk(input.controller_id);
  const candidate = keyHash(typeof apiKey === "string" ? apiKey : "");
  if (
    !apiKey ||
    !controller?.enabled ||
    !timingSafeEqual(
      Buffer.from(candidate, "hex"),
      Buffer.from(controller.api_key_hash, "hex"),
    )
  )
    throw new ApiError(
      401,
      "Invalid controller credentials.",
      "INVALID_DEVICE",
    );
  const timestamp = new Date(input.timestamp);
  if (timestamp.getTime() > Date.now() + 300000)
    throw new ApiError(
      400,
      "Controller timestamp is more than five minutes in the future.",
    );
  const raw = new Decimal(input.cumulative_kwh ?? input.interval_kwh);
  const result = await sequelize.transaction(async (transaction) => {
    const [registration] = await sequelize.query(
      "SELECT disabled_at,archived_at,registry_pending FROM equipment_controllers WHERE device_id=$1 FOR SHARE",
      { bind: [controller.id], transaction, type: QueryTypes.SELECT },
    );
    if (registration?.disabled_at || registration?.archived_at || registration?.registry_pending)
      throw new ApiError(403, "This controller is disabled.", "DEVICE_DISABLED");
    // Serializing per bulb makes duplicate detection and delta calculation atomic across workers.
    const bulb = await Bulb.findByPk(input.bulb_id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!bulb || !bulb.is_active)
      throw new ApiError(404, "Active bulb not found.");
    if (bulb.controller_id !== controller.id)
      throw new ApiError(403, "This controller is not assigned to this bulb.");
    if (bulb.reading_mode !== input.reading_type)
      throw new ApiError(
        409,
        "Reading type does not match the configured bulb meter mode.",
      );
    const duplicate = await EnergyReading.findOne({
      where: {
        bulb_id: bulb.id,
        [Op.or]: [
          { reading_timestamp: timestamp },
          ...(input.event_id ? [{ external_id: input.event_id }] : []),
        ],
      },
      transaction,
    });
    if (duplicate) {
      const status = await BulbStatus.findOne({
        where: { bulb_id: bulb.id, recorded_at: duplicate.reading_timestamp },
        transaction,
      });
      if (
        !raw.eq(duplicate.raw_value) ||
        duplicate.reading_type !== input.reading_type ||
        +duplicate.reading_timestamp !== +timestamp ||
        status?.status !== input.status
      )
        throw new ApiError(
          409,
          "This event ID or timestamp already has a different payload.",
          "CONFLICTING_READING",
        );
      return { duplicate: true, reading_id: duplicate.id, energy_added: 0 };
    }
    const previous = await EnergyReading.findOne({
      where: { bulb_id: bulb.id },
      order: [["reading_timestamp", "DESC"]],
      transaction,
    });
    if (previous && timestamp <= previous.reading_timestamp)
      throw new ApiError(
        409,
        "Out-of-order readings are not accepted. Resubmit in timestamp order.",
        "OUT_OF_ORDER",
      );
    let delta =
      input.reading_type === "INTERVAL"
        ? raw
        : previous
          ? raw.minus(previous.raw_value)
          : new Decimal(0);
    if (delta.lt(0))
      throw new ApiError(
        409,
        "Cumulative meter decreased. Provision a new meter baseline before sending further readings.",
        "METER_RESET",
      );
    const reading = await EnergyReading.create(
      {
        bulb_id: bulb.id,
        energy_consumed: delta.toFixed(6),
        raw_value: raw.toFixed(6),
        reading_type: input.reading_type,
        reading_timestamp: timestamp,
        external_id: input.event_id || null,
      },
      { transaction },
    );
    const [aggregate] = await sequelize.query(
      "SELECT COALESCE(SUM(energy_consumed), 0)::text AS total FROM energy_readings WHERE bulb_id = :bulbId",
      {
        replacements: { bulbId: bulb.id },
        type: QueryTypes.SELECT,
        transaction,
      },
    );
    const total = aggregate.total;
    await BulbStatus.create(
      {
        bulb_id: bulb.id,
        status: input.status,
        units_consumed: String(total || 0),
        recorded_at: timestamp,
      },
      { transaction },
    );
    return {
      duplicate: false,
      reading_id: reading.id,
      energy_added: delta.toNumber(),
      baseline: input.reading_type === "CUMULATIVE" && !previous,
    };
  });
  if (!result.duplicate)
    monitoringEvents.emit("reading", {
      bulb_id: input.bulb_id,
      timestamp: input.timestamp,
    });
  return result;
}
