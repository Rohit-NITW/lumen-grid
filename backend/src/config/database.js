import { Sequelize } from "sequelize";
import { config } from "./env.js";
export const sequelize = new Sequelize(config.databaseUrl, {
  dialect: "postgres",
  logging: false,
  pool: { max: 10, min: 0, acquire: 30000, idle: 10000 },
  dialectOptions:
    process.env.DB_SSL === "true"
      ? { ssl: { require: true, rejectUnauthorized: true } }
      : {},
  define: { underscored: true, freezeTableName: true },
});
