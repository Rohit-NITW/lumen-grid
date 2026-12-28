import { campus, capabilities, inventory } from "./fleet.mjs";
import {
  sequelize,
  Location,
  Division,
} from "../../backend/src/models/index.js";

const coordinates = {
  [campus]: [17.983, 79.53],
  "Hanamkonda Transit Plaza": [18.002, 79.559],
  "Kazipet Rail Square": [17.976, 79.506],
};
// Keep the original campus ID so historic bulbs, divisions, coordinates and organizations remain linked.
export async function reviewCampus(transaction) {
  const query = (sql, bind = []) => sequelize.query(sql, { transaction, bind });
  await query("CREATE TABLE IF NOT EXISTS review_fixture_sites(name text PRIMARY KEY,location_id integer UNIQUE NOT NULL REFERENCES locations(id) ON DELETE CASCADE)");
  const [[known]] = await query("SELECT location_id FROM review_fixture_sites WHERE name='campus'");
  if (known) return Location.findByPk(known.location_id, {transaction});
  const legacy = await Location.findOne({where:{location_name:"NITW"}, transaction});
  const named = await Location.findOne({where:{location_name:campus}, transaction});
  let site = legacy || named;
  if (!site) site = await Location.create({
    location_name: campus, description:"National Institute of Technology Warangal", created_at:new Date(),
  }, {transaction});
  if (legacy && !named) {
    site.location_name = campus;
    await site.save({transaction});
  }
  await query("INSERT INTO review_fixture_sites(name,location_id) VALUES('campus',$1) ON CONFLICT DO NOTHING", [site.id]);
  return site;
}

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
  const campusLocation = await reviewCampus(transaction);
  for (const group of inventory) {
    const [site] = group.site === campus ? [campusLocation] : await Location.findOrCreate({
      where: { location_name: group.site },
      defaults: {
        created_at: new Date(),
        municipality: "Warangal",
        zone: group.site === campus ? "Campus" : "Central",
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
        capabilities.get(group.device).ctKeys.length,
      ],
    );
    const [[controller]] = await query(
      "SELECT id FROM equipment_controllers WHERE device_id=$1",
      [group.device],
    );
    if (await beginFixture("capabilities:v2:" + group.device)) {
      const report = capabilities.get(group.device);
      await query(
        `UPDATE equipment_controllers SET hardware_model=$2,ct_count=$3,
           supported_ct_count=$3,supported_relay_count=$4,verified_relay_keys=$5,verified_ct_keys=$6,
           capability_source='simulation' WHERE id=$1 AND capability_source IN ('unknown','simulation')`,
        [controller.id, report.hardwareModel, report.ctKeys.length, report.relayKeys.length, report.relayKeys, report.ctKeys],
      );
    }
    await query(
      "INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id,tolerance_pct,review_required) VALUES($1,$2,$3,$4,$5,12,false) ON CONFLICT(controller_id,relay_key) DO NOTHING",
      [controller.id, group.relay, group.ct, group.label, division.id],
    );
    const [[relay]] = await query(
      "SELECT id FROM equipment_relays WHERE controller_id=$1 AND relay_key=$2",
      [controller.id, group.relay],
    );
    if (group.previousSite && await beginFixture("campus-assignment:v3:" + group.device + ":" + group.relay)) {
      const [[previous]] = await query(
        "SELECT d.id FROM divisions d JOIN locations l ON l.id=d.location_id WHERE d.division_name=$1 AND l.location_name=$2",
        [group.previousDivision, group.previousSite],
      );
      if (previous) {
        // Only the original, known simulated assignment is eligible. Preserve any operator reassignments.
        await query(
          `UPDATE equipment_controllers SET division_id=$3,name=CASE WHEN name=$4 THEN $5 ELSE name END
           WHERE id=$1 AND division_id=$2 AND capability_source='simulation'`,
          [controller.id, previous.id, division.id, group.previousName, group.name],
        );
        const [moved] = await query(
          `UPDATE equipment_relays SET division_id=$3 WHERE id=$1 AND division_id=$2
           AND EXISTS(SELECT 1 FROM equipment_controllers WHERE id=$4 AND capability_source='simulation') RETURNING id`,
          [relay.id, previous.id, division.id, controller.id],
        );
        if (moved.length) {
          await query("UPDATE bulbs SET division_id=$3 WHERE group_id=$1 AND division_id=$2", [relay.id, previous.id, division.id]);
          await query(
            "INSERT INTO equipment_activity(action,group_id,details) VALUES('review_campus_assignment',$1,$2::jsonb)",
            [relay.id, JSON.stringify({fromDivisionId:previous.id,toDivisionId:division.id,source:"local simulation seed"})],
          );
        }
      }
    }
    let added = 0;
    for (let i = 1 + (group.originalBulbs || 0); i <= group.count; i++) {
      const code = group.key + "-" + String(i).padStart(2, "0");
      if (!(await beginFixture("bulb:" + code))) continue;
      // A previously edited bulb can legitimately occupy the sample's preferred display ID.
      // Let the unique index arbitrate without moving or replacing that existing bulb.
      const watts = group.watts || 30;
      for (let suffix = 0; ; suffix++) {
        const display = suffix ? code + "-DEMO" + suffix : code;
        const [inserted] = await query(
          `INSERT INTO bulbs(bulb_code,bulb_name,wattage,division_id,group_id,installation_date,expected_current,bulb_type,manufacturer)
           VALUES($1,$2,$3,$4,$5,CURRENT_DATE-45,$6,$7,'Review fixture')
           ON CONFLICT(bulb_code) DO NOTHING RETURNING id`,
          [display, group.label + " " + i, watts, division.id, relay.id, watts * 0.146 / 30, group.bulbType || "LED"],
        );
        if (inserted.length) { added++; break; }
      }
    }
    if (group.originalBulbs && added)
      await query("UPDATE equipment_relays SET review_required=true,version=version+1 WHERE id=$1", [relay.id]);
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
