import pg from "pg";
import { config } from "../config/env.js";
import { ApiError } from "../middleware/errors.js";

// SQLite is the authoritative acquisition store. Hold one PostgreSQL session lock per portal database.
export async function acquireRuntimeOwner() {
  let connection,
    held = false,
    closed = false;
  async function claim() {
    const candidate = new pg.Client({
      connectionString: config.databaseUrl,
      application_name: "lumengrid-stage2-coordinator",
      connectionTimeoutMillis: 4500,
      keepAlive: true,
      ssl:
        process.env.DB_SSL === "true"
          ? { rejectUnauthorized: true }
          : undefined,
    });
    const lost = () => {
      if (connection === candidate) held = false;
    };
    candidate.on("error", lost);
    candidate.on("end", lost);
    try {
      await candidate.connect();
      const { rows } = await candidate.query(
        "SELECT pg_try_advisory_lock(783215,1) AS acquired",
      );
      if (!rows[0].acquired)
        throw new ApiError(
          409,
          "Another backend already coordinates hardware for this database.",
        );
      connection = candidate;
      held = true;
    } catch (error) {
      await candidate.end().catch(() => {});
      throw error;
    }
  }
  await claim();
  return {
    assert() {
      if (!held || closed)
        throw new ApiError(
          503,
          "Hardware coordination is reconnecting. Wait for the controller to reconnect before retrying.",
        );
    },
    async recover() {
      if (held || closed) return false;
      await connection.end().catch(() => {});
      await claim();
      return true;
    },
    async close() {
      if (closed) return;
      closed = true;
      held = false;
      await connection.end().catch(() => {});
    },
  };
}
