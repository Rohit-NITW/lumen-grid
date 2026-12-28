import { Router } from "express";
import { z } from "zod";
import { Location, Division, Bulb } from "../models/index.js";
import { permit } from "../middleware/access.js";
import { authenticate } from "../middleware/auth.js";
import { ApiError } from "../middleware/errors.js";
import { idSchema, name } from "../services/validation.js";
import { dateKey } from "../services/monitoring.js";

export const inventoryRouter = Router();
inventoryRouter.use(authenticate, permit("inventory.add"));
const description = z.string().trim().max(1000).optional();
inventoryRouter.get("/", async (_req, res) => {
  const [locations, divisions] = await Promise.all([
    Location.findAll({ order: [["location_name", "ASC"]] }),
    Division.findAll({ order: [["division_name", "ASC"]] }),
  ]);
  res.json({ locations, divisions });
});
inventoryRouter.post("/locations", async (req, res) => {
  const input = z
    .object({
      location_name: name,
      description,
      municipality: z.string().trim().max(100).optional(),
      zone: z.string().trim().max(100).optional(),
      ward: z.string().trim().max(100).optional(),
    })
    .strict()
    .parse(req.body);
  res
    .status(201)
    .json(await Location.create({ ...input, created_at: new Date() }));
});
inventoryRouter.post("/divisions", async (req, res) => {
  const input = z
    .object({ division_name: name, location_id: idSchema, description })
    .strict()
    .parse(req.body);
  if (!(await Location.findByPk(input.location_id)))
    throw new ApiError(404, "Location not found.");
  res.status(201).json(await Division.create(input));
});
inventoryRouter.post("/bulbs", async (req, res) => {
  const input = z
    .object({
      bulb_name: name,
      division_id: idSchema,
      bulb_code: z
        .string()
        .max(40)
        .regex(
          /^LG[0-9]{3,}$/,
          "Enter the exact hardware ID, for example LG002.",
        ),
      wattage: z.number().int().positive().max(100000),
    })
    .strict()
    .parse(req.body);
  if (!(await Division.findByPk(input.division_id)))
    throw new ApiError(404, "Division not found.");
  res
    .status(201)
    .json(await Bulb.create({ ...input, installation_date: dateKey() }));
});
