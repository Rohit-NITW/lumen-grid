import { DataTypes as D } from "sequelize";
import { sequelize } from "../config/database.js";
const id = () => ({ type: D.INTEGER, primaryKey: true, autoIncrement: true });
const str = (n = 255) => ({ type: D.STRING(n), allowNull: false });
const fk = () => ({ type: D.INTEGER, allowNull: false });
const dec = () => ({ type: D.DECIMAL(18, 6), allowNull: false });
const date = () => ({ type: D.DATE, allowNull: false });
const define = (name, attrs, opts = {}) =>
  sequelize.define(
    name,
    { id: id(), ...attrs },
    { timestamps: false, ...opts },
  );
export const User = define(
  "users",
  {
    full_name: str(100),
    email: { ...str(), unique: true },
    password_hash: str(),
    designation: str(100),
    contact_number: str(25),
    access_role: { type: D.TEXT },
    access_location_id: { type: D.INTEGER },
    denied_permissions: {
      type: D.ARRAY(D.TEXT),
      defaultValue: [],
      allowNull: false,
    },
    role: { ...str(10), defaultValue: "ADMIN" },
    approval_status: { ...str(10), defaultValue: "PENDING" },
  },
  {
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    defaultScope: { attributes: { exclude: ["password_hash"] } },
    scopes: { withPassword: {} },
  },
);
export const ApprovalHistory = define("approval_history", {
  user_id: fk(),
  admin_id: fk(),
  action: str(10),
  remarks: { type: D.TEXT },
  action_date: date(),
});
export const Location = define("locations", {
  location_name: str(100),
  municipality: D.TEXT,
  zone: D.TEXT,
  ward: D.TEXT,
  description: { type: D.TEXT },
  created_at: date(),
});
export const Division = define("divisions", {
  location_id: fk(),
  division_name: str(100),
  description: { type: D.TEXT },
});
export const Controller = sequelize.define(
  "controllers",
  {
    id: { ...str(80), primaryKey: true },
    name: str(100),
    api_key_hash: str(64),
    enabled: { type: D.BOOLEAN, defaultValue: true, allowNull: false },
  },
  { timestamps: false },
);
export const Bulb = define("bulbs", {
  division_id: fk(),
  controller_id: { type: D.STRING(80), allowNull: true },
  bulb_name: str(100),
  bulb_code: { ...str(40), unique: true },
  hardware_id: D.STRING(80),
  group_id: D.INTEGER,
  expected_current: D.DECIMAL,
  bulb_type: D.STRING(80),
  manufacturer: D.STRING(100),
  notes: D.TEXT,
  archived_at: D.DATE,
  revision: { type: D.INTEGER, defaultValue: 1 },
  wattage: { type: D.INTEGER, allowNull: false },
  installation_date: { type: D.DATEONLY, allowNull: false },
  is_active: { type: D.BOOLEAN, allowNull: false, defaultValue: true },
  reading_mode: { ...str(12), defaultValue: "CUMULATIVE" },
});
export const BulbStatus = define("bulb_status", {
  bulb_id: fk(),
  status: str(3),
  units_consumed: dec(),
  recorded_at: date(),
});
export const ElectricityRate = define("electricity_rates", {
  unit_cost: { type: D.DECIMAL(12, 4), allowNull: false },
  effective_from: date(),
  updated_by: fk(),
  updated_at: date(),
});
export const EnergyReading = define("energy_readings", {
  bulb_id: fk(),
  energy_consumed: dec(),
  raw_value: dec(),
  reading_type: str(12),
  reading_timestamp: date(),
  external_id: { type: D.STRING(100), allowNull: true },
});
Location.hasMany(Division, { foreignKey: "location_id" });
Division.belongsTo(Location, { foreignKey: "location_id" });
Division.hasMany(Bulb, { foreignKey: "division_id" });
Bulb.belongsTo(Division, { foreignKey: "division_id" });
Controller.hasMany(Bulb, { foreignKey: "controller_id" });
Bulb.belongsTo(Controller, { foreignKey: "controller_id" });
Bulb.hasMany(BulbStatus, { foreignKey: "bulb_id" });
Bulb.hasMany(EnergyReading, { foreignKey: "bulb_id" });
BulbStatus.belongsTo(Bulb, { foreignKey: "bulb_id" });
EnergyReading.belongsTo(Bulb, { foreignKey: "bulb_id" });
User.hasMany(ApprovalHistory, { foreignKey: "user_id", as: "approvals" });
ApprovalHistory.belongsTo(User, { foreignKey: "user_id", as: "applicant" });
ApprovalHistory.belongsTo(User, {
  foreignKey: "admin_id",
  as: "administrator",
});
ElectricityRate.belongsTo(User, {
  foreignKey: "updated_by",
  as: "administrator",
});
export { sequelize };
