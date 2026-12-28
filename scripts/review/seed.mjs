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
const { sequelize, Location, Division, Bulb } =
  await import("../../backend/src/models/index.js");
const { seedPlaces } = await import("./fleet-seed.mjs");
try {
  await migrator.up();
  await bootstrapAdmin();
  await sequelize.transaction(async (transaction) => {
    const opt = { transaction };
    const [site] = await Location.findOrCreate({
      where: { location_name: "NITW" },
      defaults: {
        description: "National Institute of Technology Warangal",
        created_at: new Date(),
      },
      ...opt,
    });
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
    for (const [bulb_code, bulb_name] of [
      ["LG001", "Entrance streetlight"],
      ["LG003", "Walkway streetlight"],
    ]) {
      await Bulb.findOrCreate({
        where: { hardware_id: bulb_code },
        defaults: {
          bulb_code,
          bulb_name,
          division_id: division.id,
          wattage: 30,
          installation_date: new Date().toISOString().slice(0, 10),
        },
        ...opt,
      });
    }
    await seedPlaces(transaction);
    await sequelize.query(
      "CREATE TABLE IF NOT EXISTS review_seed_steps (name text PRIMARY KEY)",
      opt,
    );
    const [steps] = await sequelize.query(
      "INSERT INTO review_seed_steps VALUES('initial-organizations') ON CONFLICT DO NOTHING RETURNING name",
      opt,
    );
    if (steps.length) {
      for (const [org, places] of [
        ["NIT Warangal", ["NITW"]],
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
    "Demo inventory ready: NITW, Hanamkonda Transit Plaza and Kazipet Rail Square.",
  );
} finally {
  await sequelize.close();
}
