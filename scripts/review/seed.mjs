// This seed is deliberately restricted to the review cluster and emulator services.
if (
  process.env.DATABASE_URL !==
    "postgres://candela_review:candela_local_only@127.0.0.1:55483/candela_review" ||
  process.env.FIREBASE_DATABASE_EMULATOR_HOST !== "127.0.0.1:9100" ||
  process.env.GOOGLE_CLOUD_PROJECT !== "demo-candela-complete"
)
  throw Error("Run via scripts/review/start.sh");
const { migrator } = await import("../../backend/src/migrate.js");
const { bootstrapAdmin } = await import("../../backend/src/seeders/admin.js");
const { sequelize, Location, Division, Bulb } = await import(
  "../../backend/src/models/index.js"
);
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
        where: { bulb_code },
        defaults: {
          bulb_name,
          division_id: division.id,
          wattage: 30,
          installation_date: new Date().toISOString().slice(0, 10),
        },
        ...opt,
      });
    }
  });
  console.log(
    "Review inventory ready: NITW / Administrative Block / LG001 and LG003.",
  );
} finally {
  await sequelize.close();
}
