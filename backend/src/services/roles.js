export const permissions = Object.freeze([
  "monitor",
  "switch",
  "calibration",
  "schedules",
  "alerts",
  "maintenance",
  "inventory.add",
  "inventory.edit",
  "inventory.archive",
  "inventory.purge",
  "inventory.bulk",
  "controllers.manage",
  "users.manage",
  "tariff",
]);
const administrator = permissions.filter(
  (p) => !["users.manage", "inventory.purge"].includes(p),
);
const defaults = {
  SUPER_ADMIN: permissions,
  ADMINISTRATOR: administrator,
  LOCATION_ADMIN: administrator.filter(p=>p!=="tariff"),
  OPERATOR: ["monitor", "switch", "schedules", "calibration", "alerts"],
  TECHNICIAN: ["monitor", "alerts", "maintenance", "calibration"],
  VIEWER: ["monitor"],
};
export const accessRoles = Object.keys(defaults);
export function effectiveRole(user) {
  return (
    user?.access_role ?? (user?.role === "MODERATOR" ? "SUPER_ADMIN" : "VIEWER")
  );
}
export function capabilities(user) {
  return (defaults[effectiveRole(user)] || []).filter(
    (key) => !(user?.denied_permissions || []).includes(key),
  );
}
export function hasPermission(user, key) {
  return !!user && capabilities(user).includes(key);
}
