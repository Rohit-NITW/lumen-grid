import bcrypt from "bcrypt";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { User, ElectricityRate, sequelize } from "../models/index.js";
import { email, password } from "../services/validation.js";

export async function bootstrapAdmin() {
  const rate = z.coerce
    .number()
    .min(0)
    .max(10000)
    .parse(process.env.INITIAL_UNIT_COST || 8);
  const accounts = [
    {
      role: "MODERATOR",
      name: "Candela Moderator",
      address: "moderator@candela.example",
    },
    { role: "ADMIN", name: "Candela Admin", address: "admin@candela.example" },
  ];
  await sequelize.transaction(async (transaction) => {
    for (const { role, name, address } of accounts) {
      const login = email.parse(process.env[`${role}_EMAIL`] || address);
      const existing = await User.findOne({
        where: { email: login },
        transaction,
      });
      if (
        existing &&
        (existing.role !== role || existing.approval_status !== "APPROVED")
      )
        throw new Error(
          `${role}_EMAIL belongs to a different or unapproved account.`,
        );
      let account = existing;
      if (!account) {
        const secret = password.safeParse(process.env[`${role}_PASSWORD`]);
        if (!secret.success)
          throw new Error(
            `Set ${role}_PASSWORD to a private password of 10–72 bytes.`,
          );
        account = await User.create(
          {
            email: login,
            role,
            full_name: name,
            designation: name,
            contact_number: "Not provided",
            approval_status: "APPROVED",
            password_hash: await bcrypt.hash(secret.data, 12),
          },
          { transaction },
        );
      }
      if (
        role === "MODERATOR" &&
        !(await ElectricityRate.count({ transaction }))
      ) {
        const now = new Date();
        await ElectricityRate.create(
          {
            unit_cost: rate,
            effective_from: now,
            updated_at: now,
            updated_by: account.id,
          },
          { transaction },
        );
      }
    }
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await bootstrapAdmin();
  } finally {
    await sequelize.close();
  }
}
