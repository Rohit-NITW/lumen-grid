import { migrator } from "../backend/src/migrate.js";
import { config } from "../backend/src/config/env.js";
await migrator.up();
if (config.demo) {
  const { seedDemo } = await import("../backend/src/seeders/demo.js");
  await seedDemo();
} else {
  const { bootstrapAdmin } = await import("../backend/src/seeders/admin.js");
  await bootstrapAdmin();
}
await import("../backend/src/server.js");
