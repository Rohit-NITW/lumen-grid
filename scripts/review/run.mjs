import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import {
  createWriteStream,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";

const root = process.env.REVIEW_ROOT,
  data = process.env.REVIEW_DATA;
if (
  !root ||
  !data ||
  process.env.PORT !== "4383" ||
  process.env.HOST !== "127.0.0.1"
)
  throw Error("Use scripts/review/start.sh");
if (!existsSync(join(root, "frontend/dist/index.html")))
  throw Error("Build the portal first with npm run build.");
const children = [];
let stopping = false;
function launch(label, cmd, args) {
  const output = createWriteStream(join(data, label + ".log"), { flags: "a" });
  const child = spawn(cmd, args, {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
    detached: true,
  });
  for (const stream of [child.stdout, child.stderr])
    stream.pipe(output, { end: false });
  children.push(child);
  child.once("close", () => output.end());
  child.on("error", (e) => {
    console.error(label, e.message);
    void stop(1);
  });
  return child;
}
function watch(label, child) {
  child.once("exit", (code) => {
    if (!stopping) {
      console.error(
        label + " exited (" + code + "). See " + join(data, label + ".log"),
      );
      void stop(1);
    }
  });
}
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  // Give emulators time to save their own review snapshot.
  for (const child of children.slice().reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const done = once(child, "exit").catch(() => {});
    child.kill("SIGINT");
    await Promise.race([done, delay(12000)]);
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
  }
  process.exit(code);
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
async function ready(check, description, seconds = 90) {
  let lastError;
  for (let i = 0; i < seconds * 2; i++) {
    try {
      if (await check()) return;
    } catch (e) {
      lastError = e;
    }
    await delay(500);
  }
  throw Error(
    description + " did not become ready. " + (lastError?.message || ""),
  );
}
function portFree(port) {
  return new Promise((resolve, reject) => {
    const check = net.createServer();
    check.once("error", () =>
      reject(
        Error(
          "Port " +
            port +
            " is already in use. The dedicated review services may already be running.",
        ),
      ),
    );
    check.listen(port, "127.0.0.1", () => check.close(resolve));
  });
}
async function main() {
  for (const port of [4383, 55483, 9100, 9199, 4453, 4553])
    await portFree(port);
  const database = launch("postgres", process.execPath, [
    "scripts/review/database.mjs",
  ]);
  watch("postgres", database);
  const { Client } = await import("pg");
  await ready(async () => {
    const pg = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 1000,
    });
    try {
      await pg.connect();
      return (await pg.query("SELECT 1")).rowCount === 1;
    } finally {
      await pg.end().catch(() => {});
    }
  }, "Dedicated PostgreSQL");
  const emulators = launch("emulators", "bash", [
    "scripts/review/emulators.sh",
  ]);
  watch("emulators", emulators);
  const expectedRules = JSON.parse(
    readFileSync(join(root, "stage2/Firebase/database.rules.json"), "utf8"),
  );
  await ready(async () => {
    const [auth, db] = await Promise.all([
      fetch("http://127.0.0.1:9199/"),
      fetch(
        "http://127.0.0.1:9100/.settings/rules.json?ns=demo-candela-complete",
        { headers: { Authorization: "Bearer owner" } },
      ),
    ]);
    return (
      (await auth.json()).authEmulator?.ready === true &&
      db.ok &&
      isDeepStrictEqual(await db.json(), expectedRules)
    );
  }, "Firebase emulators");
  const seed = launch("seed", process.execPath, ["scripts/review/seed.mjs"]);
  const [code] = await once(seed, "exit");
  if (code !== 0) throw Error("Seed failed; see seed.log");
  const gateway = launch("virtual-gateway", process.execPath, [
    "scripts/review/gateway.mjs",
  ]);
  watch("virtual-gateway", gateway);
  await ready(async () => {
    const r = await fetch(
      "http://127.0.0.1:9100/relayStage1/LG001/RLY1/health.json?ns=demo-candela-complete",
      { headers: { Authorization: "Bearer owner" } },
    );
    const h = await r.json();
    return h?.output === "DISABLED" && Date.now() - h.lastSeen < 10000;
  }, "Virtual gateway");
  const portal = launch("portal", process.execPath, ["scripts/start.mjs"]);
  watch("portal", portal);
  await ready(async () => {
    const r = await fetch("http://127.0.0.1:4383/api/health");
    return r.ok;
  }, "Portal");
  writeFileSync(
    join(data, "session.json"),
    JSON.stringify({
      pid: process.pid,
      url: "http://127.0.0.1:4383",
      started: new Date().toISOString(),
      project: "demo-candela-complete",
    }),
  );
  console.log(
    "Candela review is running at http://127.0.0.1:4383. Sign in as moderator@candela.example or admin@candela.example with CandelaReview!2026. Ctrl+C stops this review.",
  );
}
main().catch((e) => {
  console.error(e.message);
  void stop(1);
});
