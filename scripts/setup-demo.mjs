import fs from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, ".env");
if (fs.existsSync(target)) {
  console.log(".env already exists; it was not changed.");
  process.exit(0);
}
fs.writeFileSync(
  target,
  `DATABASE_URL=postgres://lumen:lumen@127.0.0.1:5432/lumen\nJWT_SECRET=${randomBytes(48).toString("hex")}\nCONTROLLER_API_KEY=${randomBytes(32).toString("hex")}\nFRONTEND_URL=http://localhost:5173,http://localhost:4000\nPORT=4000\nPOSTGRES_PASSWORD=lumen\nDEMO_MODE=true\nEMBEDDED_POSTGRES=true\nSEED_ADMIN_EMAIL=moderator@candela.example\nSEED_ADMIN_PASSWORD=DemoAdmin!2026\nSEED_USER_EMAIL=admin@candela.example\nSEED_USER_PASSWORD=DemoUser!2026\n`,
  { mode: 0o600 },
);
console.log(
  "Created .env with generated JWT and controller secrets. Demo account instructions are in README.md.",
);
