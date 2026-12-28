import { QueryTypes } from "sequelize";
import { sequelize, Bulb, Division } from "../models/index.js";
import { getStage2Storage } from "./stage2-store.js";
import { ApiError } from "../middleware/errors.js";
import { dateKey } from "./monitoring.js";
export const select = (sql, bind = [], transaction) =>
  sequelize.query(sql, { bind, transaction, type: QueryTypes.SELECT });
export const write = (sql, bind = [], transaction) =>
  sequelize.query(sql, { bind, transaction });
export const groupsSql = `SELECT r.*,c.device_id,c.display_id AS controller_display_id,c.disabled_at,c.registry_pending,c.name AS controller_name,c.kind,d.location_id,d.division_name,l.location_name,l.organization_id,
 t.bulb_count,t.installed_watts,t.expected_current,s.id AS sensor_id,ec.id AS circuit_id,
 c.configuration_version,c.capability_source,lamps.common_unit_watts,lamps.common_bulb_type,
 CASE WHEN coalesce(circuit_policy.mode,CASE WHEN delivery.version_id IS NOT NULL THEN 'custom' END,
 controller_policy.mode,division_policy.mode,location_policy.mode,'manual')='manual' THEN 'Manual' ELSE 'Scheduled' END AS automation_status,
 EXISTS(SELECT 1 FROM equipment_relays other WHERE other.controller_id=r.controller_id AND other.ct_key=r.ct_key AND other.id<>r.id) AS sensor_shared FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id
 JOIN equipment_circuits ec ON ec.group_id=r.id LEFT JOIN equipment_sensors s ON s.controller_id=c.id AND s.ct_key=r.ct_key
 JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id JOIN equipment_group_totals t ON t.group_id=r.id
 LEFT JOIN automation_delivery delivery ON delivery.group_id=r.id
 LEFT JOIN automation_scope_policies circuit_policy ON circuit_policy.group_id=r.id
 LEFT JOIN automation_scope_policies controller_policy ON controller_policy.controller_id=c.id
 LEFT JOIN automation_scope_policies division_policy ON division_policy.division_id=d.id
 LEFT JOIN automation_scope_policies location_policy ON location_policy.location_id=l.id
 LEFT JOIN LATERAL (SELECT CASE WHEN min(b.wattage)=max(b.wattage) THEN min(b.wattage) END AS common_unit_watts,
   CASE WHEN count(*)=count(nullif(trim(b.bulb_type),'')) AND min(lower(trim(b.bulb_type)))=max(lower(trim(b.bulb_type)))
   THEN min(trim(b.bulb_type)) END AS common_bulb_type FROM bulbs b WHERE b.group_id=r.id AND b.is_active) lamps ON true`;
export async function resolveGroup(device, relay) {
  const [group] = await select(
    groupsSql + " WHERE c.archived_at IS NULL AND c.device_id=$1 AND r.relay_key=$2",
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
    if (e.original?.code === "55006") throw new ApiError(409,"Stop the active calibration before changing this equipment.");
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
    "SELECT r.*,c.device_id FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id WHERE r.id=$1 AND c.archived_at IS NULL FOR UPDATE OF r,c",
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
    `INSERT INTO equipment_activity(actor_id,action,bulb_id,group_id,details)
     SELECT $1,$2,$3,$4,$5::jsonb || jsonb_strip_nulls(jsonb_build_object('recorded_location_id',d.location_id))
       FROM (SELECT coalesce((SELECT division_id FROM equipment_relays WHERE id=$4),
         (SELECT division_id FROM bulbs WHERE id=$3),
         (SELECT division_id FROM equipment_controllers WHERE id::text=($5::jsonb->>'controller_id') OR device_id=($5::jsonb->>'device_id') LIMIT 1)) AS division) AS target
       LEFT JOIN divisions d ON d.id=target.division`,
    [actor, action, bulb, group, JSON.stringify(details)],
    t,
  );
}
export async function addBulbs(group, inputs, actor, t) {
  if (group.device_id && group.ct_key && getStage2Storage()?.session([group.device_id,group.relay_key,group.ct_key].join("/"))?.status==="running")
    throw new ApiError(409,"Stop calibration before adding lights to this circuit.");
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
  await write(`INSERT INTO equipment_activity(actor_id,action,bulb_id,group_id,details)
    SELECT $1,'add',b.id,b.group_id,jsonb_build_object('bulb_code',b.bulb_code,'recorded_location_id',d.location_id) FROM bulbs b JOIN divisions d ON d.id=b.division_id WHERE b.id=ANY($2::int[])`,
    [actor,rows.map(row=>row.id)],t);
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
