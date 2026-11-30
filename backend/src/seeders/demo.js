import bcrypt from "bcrypt";
import Decimal from "decimal.js";
import { fileURLToPath } from "node:url";
import {
  sequelize,
  User,
  Location,
  Division,
  Bulb,
  BulbStatus,
  EnergyReading,
  ElectricityRate,
  Controller,
  ApprovalHistory,
} from "../models/index.js";
import { keyHash } from "../services/ingestion.js";
import { config } from "../config/env.js";
export async function seedDemo() {
  if (!config.demo || config.production)
    throw new Error(
      "Demo seeding requires DEMO_MODE=true and NODE_ENV other than production.",
    );
  if (await Location.count()) {
    console.log(
      "Demo records already exist; seed left the database unchanged.",
    );
    return;
  }
  const password = process.env.SEED_ADMIN_PASSWORD || "DemoAdmin!2026";
  const adminHash = await bcrypt.hash(password, 12),
    userHash = await bcrypt.hash(
      process.env.SEED_USER_PASSWORD || "DemoUser!2026",
      12,
    );
  if (
    !process.env.CONTROLLER_API_KEY ||
    process.env.CONTROLLER_API_KEY.length < 32
  )
    throw new Error(
      "Set a unique CONTROLLER_API_KEY with at least 32 characters.",
    );
  const now = new Date();
  await sequelize.transaction(async (transaction) => {
    const opt = { transaction };
    const admin = await User.create(
      {
        full_name: "System Administrator",
        email: process.env.SEED_ADMIN_EMAIL || "moderator@candela.example",
        password_hash: adminHash,
        designation: "Infrastructure Administrator",
        contact_number: "+91 90000 00001",
        role: "MODERATOR",
        approval_status: "APPROVED",
      },
      opt,
    );
    const operator = await User.create(
      {
        full_name: "Aarav Sharma",
        email: process.env.SEED_USER_EMAIL || "admin@candela.example",
        password_hash: userHash,
        designation: "Facilities Manager",
        contact_number: "+91 90000 00002",
        role: "ADMIN",
        approval_status: "APPROVED",
      },
      opt,
    );
    await ApprovalHistory.create(
      {
        user_id: operator.id,
        admin_id: admin.id,
        action: "APPROVED",
        remarks: "Seeded demonstration account.",
        action_date: now,
      },
      opt,
    );
    for (const [i, full_name, designation, approval_status] of [
      [1, "Priya Reddy", "Electrical Engineer", "PENDING"],
      [2, "Kiran Kumar", "Campus Supervisor", "PENDING"],
      [3, "Meera Rao", "Energy Analyst", "PENDING"],
      [4, "Ravi Verma", "Contractor", "REJECTED"],
    ]) {
      const u = await User.create(
        {
          full_name,
          email: `applicant${i}@example.com`,
          password_hash: userHash,
          designation,
          contact_number: `+91 90000 0001${i}`,
          role: "ADMIN",
          approval_status,
          created_at: new Date(+now - i * 86400000),
        },
        opt,
      );
      if (approval_status === "REJECTED")
        await ApprovalHistory.create(
          {
            user_id: u.id,
            admin_id: admin.id,
            action: "REJECTED",
            remarks: "Sample request: assignment could not be verified.",
            action_date: now,
          },
          opt,
        );
    }
    await ElectricityRate.create(
      {
        unit_cost: "8.0000",
        effective_from: new Date(+now - 365 * 86400000),
        updated_by: admin.id,
        updated_at: now,
      },
      opt,
    );
    const divisionNames = [
      "Administrative Block",
      "Academic Block",
      "Library",
      "Hostels",
      "Main Roads",
      "Laboratories",
      "Parking Areas",
    ];
    const locationEntries = [
      ["NIT Warangal", "National Institute of Technology campus", 7],
      ["Hanamkonda", "Urban streets and community spaces", 5],
      ["Kazipet", "Transit district and public infrastructure", 4],
      ["Warangal", "City facilities and municipal lighting", 6],
    ];
    let code = 1;
    for (const [
      locationIndex,
      [location_name, description, count],
    ] of locationEntries.entries()) {
      const location = await Location.create(
        { location_name, description, created_at: now },
        opt,
      );
      const controllerId = `CTRL-${String(location.id).padStart(3, "0")}`;
      await Controller.create(
        {
          id: controllerId,
          name: `${location_name} demo gateway`,
          api_key_hash: keyHash(process.env.CONTROLLER_API_KEY),
          enabled: true,
        },
        opt,
      );
      for (let d = 0; d < count; d++) {
        const division = await Division.create(
          {
            location_id: location.id,
            division_name: divisionNames[d],
            description: `Lighting network · ${location_name}`,
          },
          opt,
        );
        const energy = [],
          statuses = [];
        for (const wattage of [9, 12, 15, 20, 40, 60, 100]) {
          const countBulbs = 2 + ((locationIndex + d + wattage) % 4);
          for (let b = 0; b < countBulbs; b++) {
            const bulb = await Bulb.create(
              {
                division_id: division.id,
                controller_id: controllerId,
                bulb_name: `${divisionNames[d]} · Light ${b + 1}`,
                bulb_code: `B${String(code++).padStart(4, "0")}`,
                wattage,
                installation_date: "2025-06-15",
                is_active: true,
                reading_mode: "CUMULATIVE",
              },
              opt,
            );
            let cumulative = new Decimal(15 + (bulb.id % 30)),
              measured = new Decimal(0);
            for (let day = 30; day >= 0; day--) {
              // Seeded fixture values stand in for controller measurements; production never infers readings from wattage.
              const increment =
                day === 30
                  ? new Decimal(0)
                  : new Decimal("0.12").plus(
                      new Decimal((bulb.id * 17 + day * 11) % 85).div(100),
                    );
              cumulative = cumulative.plus(increment);
              measured = measured.plus(increment);
              const timestamp = new Date(
                +now - day * 86400000 - (bulb.id % 120) * 1000,
              );
              const status = (bulb.id + day) % 5 === 0 ? "OFF" : "ON";
              energy.push({
                bulb_id: bulb.id,
                energy_consumed: increment.toFixed(6),
                raw_value: cumulative.toFixed(6),
                reading_type: "CUMULATIVE",
                reading_timestamp: timestamp,
                external_id: `seed-${bulb.id}-${day}`,
              });
              statuses.push({
                bulb_id: bulb.id,
                status,
                units_consumed: measured.toFixed(6),
                recorded_at: timestamp,
              });
            }
          }
        }
        await EnergyReading.bulkCreate(energy, opt);
        await BulbStatus.bulkCreate(statuses, opt);
      }
    }
  });
  console.log(
    "Demo seed complete: four locations, measured energy fixtures, approved and pending users.",
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await seedDemo();
  } finally {
    await sequelize.close();
  }
}
