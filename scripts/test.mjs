import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import fs from "node:fs/promises";
import { root, startLocalDatabase } from "./database.mjs";
// Tests always use a disposable, isolated real PostgreSQL cluster. Never use DATABASE_URL from .env.
process.env.DATABASE_URL =
  "postgres://lumen_test:lumen_test@127.0.0.1:55432/lumen_test";
process.env.JWT_SECRET = randomBytes(48).toString("hex");
process.env.CONTROLLER_API_KEY = randomBytes(32).toString("hex");
process.env.DEMO_MODE = "true";
process.env.NODE_ENV = "test";
process.env.SEED_ADMIN_EMAIL = "moderator@candela.example";
process.env.SEED_USER_EMAIL = "admin@candela.example";
process.env.SEED_ADMIN_PASSWORD = "DemoAdmin!2026";
process.env.SEED_USER_PASSWORD = "DemoUser!2026";
const directory = `.data/test-${Date.now()}`;
const postgres = await startLocalDatabase({ directory });
let exitCode = 1;
try {
  const { migrator } = await import("../backend/src/migrate.js");
  await migrator.up();
  const { seedDemo } = await import("../backend/src/seeders/demo.js");
  await seedDemo();
  const { sequelize } = await import("../backend/src/models/index.js");
  await sequelize.close();
  const files = (await fs.readdir(path.join(root, "backend/src/tests")))
    .filter((f) => f.endsWith(".test.js"))
    .map((f) => path.join(root, "backend/src/tests", f));
  exitCode = await new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--test", "--test-concurrency=1", ...files],
      { stdio: "inherit", env: process.env },
    );
    child.on("exit", (code) => resolve(code ?? 1));
  });
} finally {
  await postgres.stop();
  await fs.rm(path.join(root, directory), { recursive: true, force: true });
}
process.exitCode = exitCode;
