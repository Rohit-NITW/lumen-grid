import { startLocalDatabase, root } from "./database.mjs";
import dotenv from "dotenv";
import path from "node:path";
dotenv.config({ path: path.join(root, ".env"), quiet: true });
const postgres = await startLocalDatabase();
console.log("Local PostgreSQL ready. Leave this process running.");
const hold = setInterval(() => {}, 60000);
async function stop() {
  clearInterval(hold);
  await postgres.stop();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
