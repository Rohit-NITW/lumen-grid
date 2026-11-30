import { spawn } from "node:child_process";
import dotenv from "dotenv";
import path from "node:path";
import { root } from "./database.mjs";
dotenv.config({ path: path.join(root, ".env"), quiet: true });
let postgres;
if (process.env.EMBEDDED_POSTGRES === "true") {
  const { startLocalDatabase } = await import("./database.mjs");
  const demo = process.env.DEMO_MODE === "true" && process.env.NODE_ENV !== "production";
  postgres = await startLocalDatabase({ directory: demo ? ".data/demo" : ".data/live" });
  const { migrator } = await import("../backend/src/migrate.js");
  await migrator.up();
  if (demo) {
    const { seedDemo } = await import("../backend/src/seeders/demo.js");
    await seedDemo();
  } else {
    const { bootstrapAdmin } = await import("../backend/src/seeders/admin.js");
    await bootstrapAdmin();
  }
  const { sequelize } = await import("../backend/src/models/index.js");
  await sequelize.close();
}
const children = [
  spawn(process.execPath, ["--watch", "src/server.js"], {
    cwd: path.join(root, "backend"),
    stdio: "inherit",
    env: process.env,
  }),
  spawn(
    process.execPath,
    [
      path.join(root, "node_modules/vite/bin/vite.js"),
      "--host",
      "0.0.0.0",
      "--port",
      "5173",
    ],
    { cwd: path.join(root, "frontend"), stdio: "inherit", env: process.env },
  ),
];
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  children.forEach((c) => c.kill("SIGTERM"));
  if (postgres) await postgres.stop();
  process.exit(code);
}
for (const child of children)
  child.on("exit", (code) => {
    if (!stopping) stop(code || 0);
  });
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
