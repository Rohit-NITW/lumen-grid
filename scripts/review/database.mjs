// Do not connect to or initialize a user-managed database.
import { startLocalDatabase } from "../database.mjs";
if (
  process.env.DATABASE_URL !==
  "postgres://candela_review:candela_local_only@127.0.0.1:55483/candela_review"
)
  throw Error("Expected the isolated review DB");
const db = await startLocalDatabase({
  url: process.env.DATABASE_URL,
  directory: ".data/complete-review/postgres",
});
console.log("Review PostgreSQL ready on 127.0.0.1:55483");
const hold = setInterval(() => {}, 60000);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(hold);
  await db.stop();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
