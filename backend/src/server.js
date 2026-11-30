import { app } from "./app.js";
import { config } from "./config/env.js";
import { sequelize } from "./models/index.js";
import { startFirebaseSync } from "./services/firebase.js";
await sequelize.authenticate();
let stopSync;
if (!config.demo) {
  if (!config.production && !process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    console.warn("Live reader is waiting for FIREBASE_SERVICE_ACCOUNT_JSON. Configure it and restart to fetch readings.");
  } else {
    stopSync = startFirebaseSync();
  }
}
const server = app.listen(config.port, "0.0.0.0", () =>
  console.log(`Candela Technologies API ready on http://localhost:${config.port}`),
);
async function shutdown() {
  server.close(async () => {
    await stopSync?.();
    await sequelize.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
