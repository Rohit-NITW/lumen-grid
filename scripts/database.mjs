import EmbeddedPostgres from "embedded-postgres";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export async function startLocalDatabase({
  url: connectionString,
  directory = ".data/postgres",
} = {}) {
  const url = new URL(
    connectionString ||
      process.env.DATABASE_URL ||
      "postgres://lumen:lumen@127.0.0.1:5432/lumen",
  );
  if (!["localhost", "127.0.0.1"].includes(url.hostname))
    throw new Error("Embedded PostgreSQL requires a loopback host.");
  const databaseDir = path.join(root, directory);
  process.env.TMPDIR ||= path.join(root, ".data/tmp");
  fs.mkdirSync(process.env.TMPDIR, { recursive: true });
  fs.mkdirSync(path.dirname(databaseDir), { recursive: true });
  const postgres = new EmbeddedPostgres({
    databaseDir,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    port: Number(url.port || 5432),
    persistent: true,
    authMethod: "scram-sha-256",
    postgresFlags: ["-h", "127.0.0.1", "-k", ""],
    onLog: (message) => {
      if (String(message).includes("FATAL")) console.error(message);
    },
    onError: console.error,
  });
  if (!fs.existsSync(path.join(databaseDir, "PG_VERSION")))
    await postgres.initialise();
  await postgres.start();
  const client = postgres.getPgClient();
  await client.connect();
  const name = url.pathname.slice(1);
  const exists = await client.query(
    "SELECT 1 FROM pg_database WHERE datname=$1",
    [name],
  );
  if (!exists.rowCount) await postgres.createDatabase(name);
  await client.end();
  return postgres;
}
