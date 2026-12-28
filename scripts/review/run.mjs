import { spawn, execFileSync } from "node:child_process";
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
import { fleet, channelName } from "./fleet.mjs";

const root = process.env.REVIEW_ROOT,
  data = process.env.REVIEW_DATA;
if (
  !root ||
  !data ||
  process.env.PORT !== "4384" ||
  process.env.HOST !== "127.0.0.1"
)
  throw Error("Use scripts/review/start.sh");
if (!existsSync(join(root, "frontend/dist/index.html")))
  throw Error("Build the portal first with npm run build.");
const children = new Set();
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
  children.add(child);
  child.once("exit", () => children.delete(child));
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
// Losing one simulator or the Firebase CLI must not shut down the portal.
// Each replacement gateway generates a new session and rejects old relay commands.
function supervise(label, command, args) {
  const child = launch(label, command, args);
  if (label === "emulators") watchEmulatorHealth(child);
  child.once("exit", () => {
    if (stopping) return;
    if (label === "emulators") {
      // The CLI starts Java in its process group. A crashed CLI can leave the
      // database listening on the port without a functioning emulator hub.
      try { process.kill(-child.pid, "SIGTERM"); } catch (e) {
        if (e.code !== "ESRCH") console.warn(e.message);
      }
    }
    console.warn(label + " disconnected. Restarting the local service.");
    setTimeout(() => { if (!stopping) supervise(label, command, args); }, 2500);
  });
  return child;
}
// The Java process can keep its socket open after its RTDB namespace has failed.
function watchEmulatorHealth(child) {
  let failures = 0;
  let timer;
  let forceStop;
  let exited = false;
  const probe = async () => {
    if (stopping || exited) return;
    try {
      const response = await fetch(
        "http://127.0.0.1:9101/gatewayRegistry.json?shallow=true&ns=demo-candela-platform",
        { headers: { Authorization: "Bearer owner" }, signal: AbortSignal.timeout(3500) },
      );
      if (response.status === 429) {
        // The RTDB has confirmed it is alive. Give its rate limiter time to recover.
        failures = 0;
        timer = setTimeout(probe, 20000);
        return;
      }
      if (!response.ok) throw Error("HTTP " + response.status);
      await response.json();
      failures = 0;
    } catch {
      failures++;
    }
    if (stopping || exited) return;
    if (failures < 3) {
      timer = setTimeout(probe, 10000);
      return;
    }
    console.warn("Local Firebase stopped answering database reads. Restarting the emulator.");
    child.kill("SIGINT");
    // Let the CLI export first. Only terminate its own detached process group.
    forceStop = setTimeout(() => {
      try { process.kill(-child.pid, "SIGTERM"); }
      catch (err) { if (err.code !== "ESRCH") console.warn(err.message); }
    }, 15000);
  };
  timer = setTimeout(probe, 20000);
  child.once("exit", () => {
    exited = true;
    clearTimeout(timer);
    clearTimeout(forceStop);
  });
}
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  // Give emulators time to save their own review snapshot.
  for (const child of [...children].reverse()) {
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
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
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
  for (const port of [4384, 55484, 9101, 9200, 4454, 4554])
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
  execFileSync("python3", [join(root, "scripts/review/prepare-rules.py")]);
  supervise("emulators", "bash", [
    "scripts/review/emulators.sh",
  ]);
  const expectedRules = JSON.parse(
    readFileSync(join(data, "rules.json"), "utf8"),
  );
  await ready(async () => {
    const [auth, db] = await Promise.all([
      fetch("http://127.0.0.1:9200/", { signal: AbortSignal.timeout(2000) }),
      fetch(
        "http://127.0.0.1:9101/.settings/rules.json?ns=demo-candela-platform",
        { headers: { Authorization: "Bearer owner" }, signal: AbortSignal.timeout(2000) },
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
  // Seed one SQLite channel at a time. Each receiver keeps its own TEST session,
  // while receiver processes for one physical device share its emulator identity.
  const multiplexed = new Set();
  for (const [i, channel] of fleet.entries()) {
    const label = i
      ? "virtual-" + channel.device + "-" + channel.relay
      : "virtual-gateway";
    const launched = Date.now();
    if (channel.multiplex) {
      if (!multiplexed.has(channel.device)) {
        supervise("virtual-"+channel.device, process.execPath, ["scripts/review/controller.mjs", channel.device]);
        multiplexed.add(channel.device);
      }
    } else {
      supervise(label, process.execPath, ["scripts/review/gateway.mjs", channelName(channel)]);
    }
    await ready(async () => {
      const r = await fetch(
        "http://127.0.0.1:9101/relayStage1/" +
          channel.device +
          "/" +
          channel.relay +
          "/health.json?ns=demo-candela-platform",
        { headers: { Authorization: "Bearer owner" }, signal: AbortSignal.timeout(2000) },
      );
      const h = await r.json();
      return (
        h?.mode === "TEST" && h.output === "DISABLED" && h.lastSeen >= launched
      );
    }, label);
  }
  supervise("portal", process.execPath, ["scripts/start.mjs"]);
  await ready(async () => {
    const r = await fetch("http://127.0.0.1:4384/api/health", { signal: AbortSignal.timeout(2000) });
    return r.ok;
  }, "Portal");
  writeFileSync(
    join(data, "session.json"),
    JSON.stringify({
      pid: process.pid,
      url: "http://127.0.0.1:4384",
      started: new Date().toISOString(),
      project: "demo-candela-platform",
    }),
  );
  console.log(
    "Candela review is running at http://127.0.0.1:4384. Sign in as moderator@candela.example or admin@candela.example with CandelaReview!2026. Ctrl+C stops this review.",
  );
}
main().catch((e) => {
  console.error(e.message);
  void stop(1);
});
