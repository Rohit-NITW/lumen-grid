import { z } from "zod";
import { Controller, Bulb, sequelize } from "../models/index.js";
import { keyHash } from "../services/ingestion.js";
const schema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(100),
  key: z.string().min(32),
  bulbIds: z.array(z.number().int().positive()).min(1),
});
try {
  const input = schema.parse({
    id: process.env.DEVICE_ID,
    name: process.env.DEVICE_NAME,
    key: process.env.DEVICE_API_KEY,
    bulbIds: (process.env.DEVICE_BULB_IDS || "")
      .split(",")
      .filter(Boolean)
      .map(Number),
  });
  await sequelize.transaction(async (transaction) => {
    const bulbs = await Bulb.findAll({
      where: { id: input.bulbIds },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (bulbs.length !== new Set(input.bulbIds).size)
      throw new Error(
        "Some bulb IDs do not exist. No assignments were changed.",
      );
    if (bulbs.some((b) => b.controller_id && b.controller_id !== input.id))
      throw new Error(
        "A bulb is already assigned to another controller. Review assignments before provisioning.",
      );
    await Controller.upsert(
      {
        id: input.id,
        name: input.name,
        api_key_hash: keyHash(input.key),
        enabled: true,
      },
      { transaction },
    );
    await Bulb.update(
      { controller_id: input.id },
      { where: { id: input.bulbIds }, transaction },
    );
  });
  console.log("Controller provisioned. API keys are stored only as hashes.");
} finally {
  await sequelize.close();
}
