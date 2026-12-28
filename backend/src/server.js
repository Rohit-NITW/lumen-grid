import { app, stage2, localReview } from "./app.js";
import { config } from "./config/env.js";
import { sequelize } from "./models/index.js";
import { startFirebaseSync } from "./services/firebase.js";
import { startAutomationSync } from "./services/automation.js";
await sequelize.authenticate();
let stopSync;
if (!config.demo) {
  if (
    !localReview &&
    !config.production &&
    !process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  ) {
    console.warn(
      "Live reader is waiting for FIREBASE_SERVICE_ACCOUNT_JSON. Configure it and restart to fetch readings.",
    );
  } else {
    stopSync = startFirebaseSync();
  }
}
stage2?.start();
const stopAutomation = stage2 ? startAutomationSync() : null;
const server = app.listen(config.port, process.env.HOST || "0.0.0.0", () =>
  console.log(
    `Candela Technologies API ready on http://localhost:${config.port}`,
  ),
);
async function shutdown() {
  server.close(async () => {
    await stopAutomation?.();
    await stopSync?.();
    await stage2?.stop();
    await sequelize.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
