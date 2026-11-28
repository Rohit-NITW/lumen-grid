import { Umzug, SequelizeStorage } from "umzug";
import { sequelize } from "./config/database.js";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
export const migrator = new Umzug({
  migrations: {
    glob: ["*.js", { cwd: path.join(here, "migrations") }],
    resolve: ({ name, path: migrationPath, context }) => ({
      name,
      up: async () =>
        (await import(pathToFileURL(migrationPath).href)).up({ context }),
      down: async () =>
        (await import(pathToFileURL(migrationPath).href)).down({ context }),
    }),
  },
  context: sequelize.getQueryInterface(),
  storage: new SequelizeStorage({ sequelize }),
  logger: console,
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await migrator.up();
  } finally {
    await sequelize.close();
  }
}
