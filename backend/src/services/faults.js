import { QueryTypes } from "sequelize";
import { sequelize } from "../config/database.js";
import { ApiError } from "../middleware/errors.js";
import { advanceFault, faultsFor } from "./fault-engine.js";
export const rows = (sql, bind = [], transaction) =>
  sequelize.query(sql, { bind, type: QueryTypes.SELECT, transaction });
export async function controlGroupLock(groupId, fn) {
  return sequelize.transaction(async (tx) => {
    await rows(
      "SELECT pg_advisory_xact_lock(783214,$1::integer)",
      [groupId],
      tx,
    );
    return fn(tx);
  });
}
export async function readMaintenance(device, relay, transaction) {
  const [r] = await rows(
    `SELECT m.* FROM equipment_controllers c JOIN equipment_relays r ON r.controller_id=c.id
    JOIN equipment_maintenance m ON m.group_id=r.id WHERE c.device_id=$1 AND r.relay_key=$2`,
    [device, relay],
    transaction,
  );
  return r ?? { locked: false, generation: 0 };
}
export async function activeFaultsForGroup(id) {
  return rows(
    "SELECT * FROM equipment_incidents WHERE group_id=$1 AND recovered_at IS NULL ORDER BY opened_at DESC",
    [id],
  );
}
export async function recordFaults(group, bulbs, observation) {
  const { load, result } = faultsFor({ ...observation, group, bulbs });
  return controlGroupLock(group.id, async (tx) => {
    const [existing] = await rows(
      "SELECT state FROM equipment_fault_state WHERE group_id=$1",
      [group.id],
      tx,
    );
    const state = existing?.state || {};
    for (const item of result) {
      const previous = state[item.code];
      const next = advanceFault(previous, item, observation.now);
      if (previous === next.state) continue;
      state[item.code] = next.state;
      const details = {
        load,
        cause: item.cause,
        action: item.action,
        device: group.device_id,
        relay: group.relay_key,
        ct: group.ct_key,
        groupName: group.name,
        bulbs: bulbs.map((b) => b.bulb_code),
      };
      const when = new Date(observation.now);
      if (next.event === "opened")
        await sequelize.query(
          `INSERT INTO equipment_incidents(group_id,code,priority,message,details,opened_at,last_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
          {
            bind: [
              group.id,
              item.code,
              item.priority,
              item.message,
              JSON.stringify(details),
              new Date(next.state.since),
              when,
            ],
            transaction: tx,
          },
        );
      else if (next.event === "recovered")
        await sequelize.query(
          "UPDATE equipment_incidents SET recovered_at=$3,last_at=$3 WHERE group_id=$1 AND code=$2 AND recovered_at IS NULL",
          { bind: [group.id, item.code, when], transaction: tx },
        );
      else if (item.bad && next.state.active)
        await sequelize.query(
          "UPDATE equipment_incidents SET last_at=$3,details=$4 WHERE group_id=$1 AND code=$2 AND recovered_at IS NULL",
          {
            bind: [group.id, item.code, when, JSON.stringify(details)],
            transaction: tx,
          },
        );
    }
    await sequelize.query(
      "INSERT INTO equipment_fault_state VALUES($1,$2) ON CONFLICT(group_id) DO UPDATE SET state=excluded.state",
      { bind: [group.id, JSON.stringify(state)], transaction: tx },
    );
  });
}
export async function setMaintenance(
  groupId,
  { locked, reason, technician },
  userId,
) {
  return controlGroupLock(groupId, async (tx) => {
    if (
      !(
        await rows("SELECT id FROM equipment_relays WHERE id=$1", [groupId], tx)
      ).length
    )
      throw new ApiError(404, "Relay group not found.");
    const bind = [groupId, locked, reason, technician || null, userId];
    await sequelize.query(
      `INSERT INTO equipment_maintenance(group_id,locked,reason,technician,changed_by) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(group_id) DO UPDATE SET locked=excluded.locked,reason=excluded.reason,technician=excluded.technician,
      changed_by=excluded.changed_by,changed_at=now(),generation=equipment_maintenance.generation+1`,
      { bind, transaction: tx },
    );
    await sequelize.query(
      "INSERT INTO equipment_service_history(group_id,locked,reason,technician,actor) VALUES($1,$2,$3,$4,$5)",
      { bind, transaction: tx },
    );
  });
}
