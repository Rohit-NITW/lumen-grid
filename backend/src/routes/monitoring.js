import { Router } from "express";
import { z } from "zod";
import { Op } from "sequelize";
import {
  Location,
  Division,
  Bulb,
  BulbStatus,
  EnergyReading,
  ElectricityRate,
  User,
} from "../models/index.js";
import { authenticate, requireAdmin } from "../middleware/auth.js";
import { ApiError } from "../middleware/errors.js";
import { idSchema, pagination, meta } from "../services/validation.js";
import {
  summaryData,
  groupedData,
  bulbRows,
  rangeFor,
  currentRate,
  analytics,
  money,
} from "../services/monitoring.js";
export const monitoringRouter = Router();
monitoringRouter.use(authenticate);
const mustFind = async (model, id, options) => {
  const record = await model.findByPk(idSchema.parse(id), options);
  if (!record) throw new ApiError(404, "Record not found.");
  return record;
};
monitoringRouter.get("/locations", async (req, res) =>
  res.json(await groupedData("locations", req.query)),
);
monitoringRouter.get("/locations/:id", async (req, res) => {
  const location = await mustFind(Location, req.params.id);
  res.json({
    ...location.toJSON(),
    summary: await summaryData(req.query, { locationId: location.id }),
  });
});
monitoringRouter.get("/locations/:locationId/divisions", async (req, res) => {
  const location = await mustFind(Location, req.params.locationId);
  res.json(
    await groupedData("divisions", req.query, { locationId: location.id }),
  );
});
monitoringRouter.get("/divisions/:id", async (req, res) => {
  const division = await mustFind(Division, req.params.id, {
    include: [{ model: Location }],
  });
  res.json({
    ...division.toJSON(),
    summary: await summaryData(req.query, { divisionId: division.id }),
  });
});
monitoringRouter.get("/divisions/:divisionId/wattages", async (req, res) => {
  const division = await mustFind(Division, req.params.divisionId);
  res.json(
    await groupedData("wattages", req.query, { divisionId: division.id }),
  );
});
async function listBulbs(req, res) {
  const division = await mustFind(Division, req.params.divisionId);
  const wattage = req.params.wattage
    ? idSchema.parse(req.params.wattage)
    : null;
  res.json(
    await bulbRows({
      divisionId: division.id,
      wattage,
      query: req.query,
      ...pagination(req.query),
    }),
  );
}
monitoringRouter.get("/divisions/:divisionId/bulbs", listBulbs);
monitoringRouter.get("/divisions/:divisionId/bulbs/:wattage", listBulbs);
monitoringRouter.get("/bulbs/:id/status", async (req, res) => {
  const bulb = await mustFind(Bulb, req.params.id);
  const status = await BulbStatus.findOne({
    where: { bulb_id: bulb.id },
    order: [
      ["recorded_at", "DESC"],
      ["id", "DESC"],
    ],
  });
  const rate = await currentRate();
  res.json({
    bulb,
    latest: status
      ? {
          ...status.toJSON(),
          total_cost: money(status.units_consumed, rate.unit_cost),
        }
      : null,
    rate,
  });
});
monitoringRouter.get("/bulbs/:id/energy", async (req, res) => {
  const bulb = await mustFind(Bulb, req.params.id);
  const { page, limit, offset } = pagination(req.query),
    range = rangeFor(req.query),
    rate = await currentRate();
  const { rows, count } = await EnergyReading.findAndCountAll({
    where: {
      bulb_id: bulb.id,
      reading_timestamp: { [Op.gte]: range.start, [Op.lt]: range.end },
    },
    order: [["reading_timestamp", "DESC"]],
    limit,
    offset,
  });
  res.json({
    data: rows.map((r) => ({
      ...r.toJSON(),
      total_cost: money(r.energy_consumed, rate.unit_cost),
    })),
    pagination: meta(page, limit, count),
    range,
    rate,
  });
});
monitoringRouter.get("/monitoring/summary", async (req, res) =>
  res.json(await summaryData(req.query)),
);
monitoringRouter.get("/electricity/rate", async (req, res) =>
  res.json(await currentRate()),
);
monitoringRouter.put("/electricity/rate", requireAdmin, async (req, res) => {
  const { unit_cost } = z
    .object({
      unit_cost: z
        .number()
        .finite()
        .min(0)
        .max(10000)
        .refine(
          (v) => Number(v.toFixed(4)) === v,
          "Use at most four decimal places.",
        ),
    })
    .strict()
    .parse(req.body);
  const now = new Date();
  const rate = await ElectricityRate.create({
    unit_cost,
    effective_from: now,
    updated_by: req.user.id,
    updated_at: now,
  });
  res.json({
    ...rate.toJSON(),
    unit_cost: Number(rate.unit_cost),
    message: "Electricity rate updated.",
  });
});
monitoringRouter.get(
  "/electricity/rate-history",
  requireAdmin,
  async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { rows, count } = await ElectricityRate.findAndCountAll({
      include: [
        { model: User, as: "administrator", attributes: ["full_name"] },
      ],
      order: [
        ["effective_from", "DESC"],
        ["id", "DESC"],
      ],
      limit,
      offset,
    });
    res.json({ data: rows, pagination: meta(page, limit, count) });
  },
);
monitoringRouter.get("/electricity/cost-summary", async (req, res) =>
  res.json(await summaryData(req.query)),
);
monitoringRouter.get("/analytics/consumption", async (req, res) =>
  res.json(await analytics(req.query)),
);
monitoringRouter.get("/analytics/cost", async (req, res) => {
  const a = await analytics(req.query);
  res.json({
    daily: a.daily,
    locations: a.locations,
    divisions: a.divisions,
    wattages: a.wattages,
    rate: a.rate,
    range: a.range,
  });
});
monitoringRouter.get("/analytics/status-distribution", async (req, res) => {
  const s = await summaryData(req.query);
  res.json({
    data: [
      { name: "ON", value: s.bulbs_on },
      { name: "OFF", value: s.bulbs_off },
      { name: "UNKNOWN", value: s.bulbs_unknown },
    ],
  });
});
