import { app } from "./app.js";
import { config } from "./config/env.js";
import { sequelize } from "./models/index.js";
await sequelize.authenticate();
const server = app.listen(config.port, "0.0.0.0", () =>
  console.log(`LumenGrid API ready on http://localhost:${config.port}`),
);
async function shutdown() {
  server.close(async () => {
    await sequelize.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
