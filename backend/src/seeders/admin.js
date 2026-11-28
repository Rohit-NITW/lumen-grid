import bcrypt from "bcrypt";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { User, ElectricityRate, sequelize } from "../models/index.js";
import { email, password } from "../services/validation.js";
export async function bootstrapAdmin() {
  const input = z
    .object({
      email,
      password,
      name: z.string().min(2).max(100),
      rate: z.coerce.number().min(0).max(10000),
    })
    .parse({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
      name: process.env.ADMIN_NAME || "System Administrator",
      rate: process.env.INITIAL_UNIT_COST || 8,
    });
  await sequelize.transaction(async (transaction) => {
    const [admin, created] = await User.findOrCreate({
      where: { email: input.email },
      defaults: {
        full_name: input.name,
        password_hash: await bcrypt.hash(input.password, 12),
        designation: "System Administrator",
        contact_number: process.env.ADMIN_CONTACT || "Not provided",
        role: "ADMIN",
        approval_status: "APPROVED",
      },
      transaction,
    });
    if (admin.role !== "ADMIN")
      throw new Error(
        "ADMIN_EMAIL already belongs to a normal user. It was not elevated.",
      );
    if (!(await ElectricityRate.count({ transaction }))) {
      const now = new Date();
      await ElectricityRate.create(
        {
          unit_cost: input.rate,
          effective_from: now,
          updated_at: now,
          updated_by: admin.id,
        },
        { transaction },
      );
    }
    console.log(
      created
        ? "Administrator created with an initial electricity rate."
        : "Administrator already exists; credentials were left unchanged.",
    );
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await bootstrapAdmin();
  } finally {
    await sequelize.close();
  }
}
