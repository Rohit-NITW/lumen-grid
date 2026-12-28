// This seed is deliberately restricted to the review cluster and emulator services.
if (
  process.env.DATABASE_URL !==
    "postgres://candela_review:candela_local_only@127.0.0.1:55484/candela_review" ||
  process.env.FIREBASE_DATABASE_EMULATOR_HOST !== "127.0.0.1:9101" ||
  process.env.GOOGLE_CLOUD_PROJECT !== "demo-candela-platform"
)
  throw Error("Run via scripts/review/start.sh");
const { migrator } = await import("../../backend/src/migrate.js");
const { bootstrapAdmin } = await import("../../backend/src/seeders/admin.js");
const { sequelize, Division } =
  await import("../../backend/src/models/index.js");
const { seedPlaces, reviewCampus } = await import("./fleet-seed.mjs");
try {
  await migrator.up();
  await bootstrapAdmin();
  await sequelize.transaction(async (transaction) => {
    const opt = { transaction };
    const site = await reviewCampus(transaction);
    // Approximate campus point for this isolated simulation. Operators set field coordinates separately.
    await sequelize.query(
      "INSERT INTO location_markers(location_id,latitude,longitude) VALUES($1,17.983,79.530) ON CONFLICT DO NOTHING",
      { bind: [site.id], transaction },
    );
    await sequelize.query(
      "INSERT INTO automation_sites(location_id,latitude,longitude,timezone) VALUES($1,17.983,79.530,'Asia/Kolkata') ON CONFLICT DO NOTHING",
      { bind: [site.id], transaction },
    );
    const [division] = await Division.findOrCreate({
      where: { location_id: site.id, division_name: "Administrative Block" },
      defaults: { description: "Administrative Block lighting" },
      ...opt,
    });
    await sequelize.query(
      "CREATE TABLE IF NOT EXISTS review_seed_steps (name text PRIMARY KEY)",
      opt,
    );
    const [initialBulbs] = await sequelize.query(
      "INSERT INTO review_seed_steps VALUES('original-bulb-identities-v2') ON CONFLICT DO NOTHING RETURNING name", opt,
    );
    if (initialBulbs.length) {
      for (const [hardwareId, label] of [["LG001", "Entrance streetlight"], ["LG003", "Walkway streetlight"]]) {
        const [existing] = await sequelize.query("SELECT id FROM bulbs WHERE hardware_id=$1", { transaction, bind: [hardwareId] });
        if (existing.length) continue;
        for (let suffix = 0; ; suffix++) {
          const display = suffix ? hardwareId + "-DEMO" + suffix : hardwareId;
          const [inserted] = await sequelize.query(
            `INSERT INTO bulbs(hardware_id,bulb_code,bulb_name,wattage,division_id,installation_date)
             VALUES($1,$2,$3,30,$4,CURRENT_DATE) ON CONFLICT(bulb_code) DO NOTHING RETURNING id`,
            { transaction, bind: [hardwareId, display, label, division.id] },
          );
          if (inserted.length) break;
        }
      }
    }
    await seedPlaces(transaction);
    const [examples]=await sequelize.query("INSERT INTO review_seed_steps VALUES('field-tour-v1') ON CONFLICT DO NOTHING RETURNING name",opt);
    if(examples.length){
      // One earlier simulated inspection is ready for an operator to verify and close.
      await sequelize.query(`INSERT INTO service_tickets(incident_id) SELECT id FROM equipment_incidents
        WHERE details->>'fixture'='true' AND message='Simulated low current during an earlier inspection' ON CONFLICT DO NOTHING`,opt);
      const [[circuit]]=await sequelize.query(`SELECT r.id,r.controller_id,(SELECT b.id FROM bulbs b WHERE b.group_id=r.id AND b.is_active ORDER BY b.id LIMIT 1) AS pole
        FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id WHERE c.device_id='SIM001' AND r.relay_key='RLY1'`,opt);
      if(circuit){
        for(const [kind,key,id,lat,lon] of [
          ["controller","controller_id",circuit.controller_id,17.9834,79.5303],
          ["circuit","group_id",circuit.id,17.9839,79.5308],
          ["pole","bulb_id",circuit.pole,17.9842,79.5311]]){
          if(id)await sequelize.query(`INSERT INTO field_markers(kind,${key},latitude,longitude) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,{transaction,bind:[kind,id,lat,lon]});
        }
        const policy={intervals:[{start:{basis:"sunset",minute:0,offset:-15},end:{basis:"sunrise",minute:0,offset:15},days:[0,1,2,3,4,5,6],from:null,to:null}]};
        await sequelize.query("INSERT INTO automation_scope_policies(group_id,mode,payload,actor) VALUES($1,'solar',$2,'local simulation seed') ON CONFLICT DO NOTHING",{transaction,bind:[circuit.id,JSON.stringify(policy)]});
      }
    }
    const [steps] = await sequelize.query(
      "INSERT INTO review_seed_steps VALUES('initial-organizations') ON CONFLICT DO NOTHING RETURNING name",
      opt,
    );
    if (steps.length) {
      for (const [org, places] of [
        ["NIT Warangal", [site.location_name]],
        [
          "Warangal public lighting (simulation)",
          ["Hanamkonda Transit Plaza", "Kazipet Rail Square"],
        ],
      ]) {
        await sequelize.query(
          "INSERT INTO organizations(name) VALUES($1) ON CONFLICT DO NOTHING",
          { transaction, bind: [org] },
        );
        await sequelize.query(
          "UPDATE locations SET organization_id=(SELECT id FROM organizations WHERE lower(name)=lower($1)) WHERE location_name=ANY($2::text[]) AND organization_id IS NULL",
          { transaction, bind: [org, places] },
        );
      }
    }
  });
  console.log(
    "Demo inventory ready: NIT Warangal, Hanamkonda Transit Plaza and Kazipet Rail Square.",
  );
} finally {
  await sequelize.close();
}
