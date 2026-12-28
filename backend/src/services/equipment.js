import { QueryTypes } from "sequelize";
import { sequelize, Bulb, Division } from "../models/index.js";
import { ApiError } from "../middleware/errors.js";
import { dateKey } from "./monitoring.js";
export const select = (sql, bind = [], transaction) =>
  sequelize.query(sql, { bind, transaction, type: QueryTypes.SELECT });
export const write = (sql, bind = [], transaction) =>
  sequelize.query(sql, { bind, transaction });
export const groupsSql = `SELECT r.*,c.device_id,c.name AS controller_name,c.kind,d.location_id,d.division_name,l.location_name,
 t.bulb_count,t.installed_watts,t.expected_current FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id
 JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id JOIN equipment_group_totals t ON t.group_id=r.id`;
export async function resolveGroup(device, relay) {
  const [group] = await select(
    groupsSql + " WHERE c.device_id=$1 AND r.relay_key=$2",
    [device, relay],
  );
  if (!group) return null;
  const bulbs = await select(
    "SELECT id,bulb_code,bulb_name,wattage,expected_current,bulb_type,manufacturer,hardware_id FROM bulbs WHERE is_active AND group_id=$1 ORDER BY bulb_code",
    [group.id],
  );
  return { group, bulbs };
}
export async function transaction(fn) {
  try {
    return await sequelize.transaction(fn);
  } catch (e) {
    if (
      e.name === "SequelizeUniqueConstraintError" ||
      e.original?.code === "23505"
    )
      throw new ApiError(
        409,
        "This ID or sensor assignment already exists. No changes were saved.",
      );
    if (e.original?.code === "40001" || e.original?.code === "40P01")
      throw new ApiError(
        409,
        "Another change was saved at the same time. Refresh and retry.",
      );
    throw e;
  }
}
export async function requireDivision(id, t) {
  if (!(await Division.findByPk(id, { transaction: t })))
    throw new ApiError(404, "Location division not found.");
}
export async function groupForWrite(id, t) {
  const [r] = await select(
    "SELECT * FROM equipment_relays WHERE id=$1 FOR UPDATE",
    [id],
    t,
  );
  if (!r) throw new ApiError(404, "Relay group not found.");
  return r;
}
export async function markGroups(groups, t) {
  const ids = [...new Set(groups.filter(Boolean))].sort((a, b) => a - b);
  if (ids.length)
    await write(
      "UPDATE equipment_relays SET review_required=true,version=version+1 WHERE id=ANY($1::int[])",
      [ids],
      t,
    );
}
export async function audit(actor, action, bulb, group, details, t) {
  await write(
    "INSERT INTO equipment_activity(actor_id,action,bulb_id,group_id,details) VALUES($1,$2,$3,$4,$5::jsonb)",
    [actor, action, bulb, group, JSON.stringify(details)],
    t,
  );
}
export async function addBulbs(group, inputs, actor, t) {
  const fields = inputs.map((b) => ({
    ...b,
    division_id: group.division_id,
    group_id: group.id,
    installation_date: b.installation_date ?? dateKey(),
  }));
  const rows = await Bulb.bulkCreate(fields, {
    transaction: t,
    returning: true,
  });
  for (const row of rows)
    await audit(
      actor,
      "add",
      row.id,
      group.id,
      { bulb_code: row.bulb_code },
      t,
    );
  await markGroups([group.id], t);
  return rows;
}
export async function suggested(prefix, start, width, count, t) {
  const [{ max }] = await select(
    "SELECT max(substring(bulb_code FROM length($1::text)+1)::numeric) AS max FROM bulbs WHERE left(bulb_code,length($1::text))=$1 AND substring(bulb_code FROM length($1::text)+1) ~ '^[0-9]{1,9}$'",
    [prefix],
    t,
  );
  const num = start ?? Number(max ?? 0) + 1;
  if (num + count - 1 > 999999999)
    throw new ApiError(
      400,
      "Choose a shorter starting number or a new prefix.",
    );
  return Array.from(
    { length: count },
    (_, i) => prefix + String(num + i).padStart(width, "0"),
  );
}
