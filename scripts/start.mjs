import { migrator } from "../backend/src/migrate.js";
import { config } from "../backend/src/config/env.js";
await migrator.up();
if (config.demo) {
  const { seedDemo } = await import("../backend/src/seeders/demo.js");
  await seedDemo();
} else if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const { bootstrapAdmin } = await import("../backend/src/seeders/admin.js");
  await bootstrapAdmin();
}
await import("../backend/src/server.js");
