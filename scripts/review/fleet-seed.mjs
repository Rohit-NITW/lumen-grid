import { fleet } from "./fleet.mjs";
import {
  sequelize,
  Location,
  Division,
} from "../../backend/src/models/index.js";

const coordinates = {
  NITW: [17.983, 79.53],
  "Hanamkonda Transit Plaza": [18.002, 79.559],
  "Kazipet Rail Square": [17.976, 79.506],
};
export async function seedPlaces(transaction) {
  const options = { transaction };
  // This ledger lets a reviewer rename, archive or remove a demo bulb without
  // reseeding the original display ID when starting the demo again.
  const query = (sql, bind = []) => sequelize.query(sql, { transaction, bind });
  await query(
    "CREATE TABLE IF NOT EXISTS review_fixture_keys(name text PRIMARY KEY)",
  );
  const beginFixture = async (key) =>
    (
      await query(
        "INSERT INTO review_fixture_keys(name) VALUES($1) ON CONFLICT DO NOTHING RETURNING name",
        [key],
      )
    )[0].length === 1;
  for (const group of fleet.slice(1)) {
    const [site] = await Location.findOrCreate({
      where: { location_name: group.site },
      defaults: {
        created_at: new Date(),
        municipality: "Warangal",
        zone: group.site === "NITW" ? "Campus" : "Central",
        description: "Simulated local review installation",
      },
      ...options,
    });
    const [division] = await Division.findOrCreate({
      where: { location_id: site.id, division_name: group.division },
      ...options,
    });
    const [lat, lon] = coordinates[group.site];
    await query(
      "INSERT INTO location_markers(location_id,latitude,longitude) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [site.id, lat, lon],
    );
    await query(
      "INSERT INTO automation_sites(location_id,latitude,longitude,timezone) VALUES($1,$2,$3,'Asia/Kolkata') ON CONFLICT DO NOTHING",
      [site.id, lat, lon],
    );
    await query(
      "INSERT INTO equipment_controllers(device_id,name,division_id,kind,communication,ct_count,capabilities) VALUES($1,$2,$3,$4,'4G',$5,'[\"Current\"]') ON CONFLICT(device_id) DO NOTHING",
      [
        group.device,
        group.name,
        division.id,
        group.kind,
        fleet.filter((c) => c.device === group.device).length,
      ],
    );
    const [[controller]] = await query(
      "SELECT id FROM equipment_controllers WHERE device_id=$1",
      [group.device],
    );
    await query(
      "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id,tolerance_pct,review_required) VALUES($1,$2,$3,$4,$5,12,false) ON CONFLICT(controller_id,relay_key) DO NOTHING",
      [controller.id, group.relay, group.ct, group.label, division.id],
    );
    const [[relay]] = await query(
      "SELECT id FROM equipment_relays WHERE controller_id=$1 AND relay_key=$2",
      [controller.id, group.relay],
    );
    for (let i = 1; i <= group.count; i++) {
      const code = group.key + "-" + String(i).padStart(2, "0");
      if (await beginFixture("bulb:" + code))
        await query(
          "INSERT INTO bulbs(bulb_code,bulb_name,wattage,division_id,group_id,installation_date,expected_current,bulb_type,manufacturer) VALUES($1,$2,30,$3,$4,CURRENT_DATE-45,0.146,'LED','Review fixture')",
          [code, group.label + " " + i, division.id, relay.id],
        );
    }
    if (group.historicalFault && (await beginFixture("fault:" + group.key)))
      await query(
        "INSERT INTO equipment_incidents(group_id,code,priority,message,details,opened_at,last_at,recovered_at) VALUES($1,'low','warning','Simulated low current during an earlier inspection',$2::jsonb,now()-interval '25 hours',now()-interval '24 hours',now()-interval '24 hours')",
        [
          relay.id,
          JSON.stringify({
            fixture: true,
            device: group.device,
            relay: group.relay,
            ct: group.ct,
            groupName: group.label,
            cause: "Synthetic inspection example",
            action: "Review the previous group load and recovery.",
          }),
        ],
      );
    if (group.maintenance && (await beginFixture("maintenance:" + group.key))) {
      const reason = "Review exercise: scheduled service-lane lamp inspection";
      await query(
        "INSERT INTO equipment_maintenance(group_id,locked,reason,technician) VALUES($1,true,$2,'Demo service team') ON CONFLICT DO NOTHING",
        [relay.id, reason],
      );
      await query(
        "INSERT INTO equipment_service_history(group_id,locked,reason,technician) VALUES($1,true,$2,'Demo service team')",
        [relay.id, reason],
      );
    }
  }
}
