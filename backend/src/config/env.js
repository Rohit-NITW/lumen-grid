import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
if (process.env.STAGE2_LOCAL_REVIEW !== "true") {
  dotenv.config({ path: path.join(root, ".env"), quiet: true });
}
export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl:
    process.env.DATABASE_URL || "postgres://lumen:lumen@localhost:5432/lumen",
  jwtSecret: process.env.JWT_SECRET,
  production: process.env.NODE_ENV === "production",
  origins: (
    process.env.FRONTEND_URL || "http://localhost:5173,http://localhost:4000"
  )
    .split(",")
    .map((s) => s.trim()),
  demo: process.env.NODE_ENV !== "production" && process.env.DEMO_MODE === "true",
};
export function requireSecrets() {
  if (
    !config.jwtSecret ||
    config.jwtSecret.length < 32 ||
    config.jwtSecret.startsWith("replace-with-")
  )
    throw new Error("JWT_SECRET must contain at least 32 characters.");
}
