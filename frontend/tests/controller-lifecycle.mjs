import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startLocalDatabase } from "../../scripts/database.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const reserve = createServer().listen(0, "127.0.0.1");
await once(reserve, "listening");
const port = reserve.address().port;
await new Promise((r) => reserve.close(r));
await mkdir(path.join(root, ".data"), { recursive: true });
const directory = await mkdtemp(
  path.join(root, ".data", "controller-lifecycle-"),
);
const password = randomBytes(16).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL:
    "postgres://inventory:inventory@127.0.0.1:" + port + "/inventory",
  JWT_SECRET: randomBytes(36).toString("hex"),
  MODERATOR_EMAIL: "identity-review@candela.test",
  MODERATOR_PASSWORD: password,
  ADMIN_EMAIL: "identity-viewer@candela.test",
  ADMIN_PASSWORD: randomBytes(18).toString("hex"),
  STAGE2_ENABLED: "false",
  DEMO_MODE: "false",
});
const database = await startLocalDatabase({
  directory: path.relative(root, directory),
});
let browser, server, db;
try {
  const { migrator } = await import("../../backend/src/migrate.js");
  await migrator.up();
  db = await import("../../backend/src/models/index.js");
  await (await import("../../backend/src/seeders/admin.js")).bootstrapAdmin();
  const { app } = await import("../../backend/src/app.js");
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  const errors = [],
    relayWrites = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.method() !== "GET" && /\/api\/stage2\//.test(r.url()))
      relayWrites.push(r.url());
  });
  page.setDefaultTimeout(10000);
  const request = async (url, data) => {
    const response = await page.request.post(base + "/api" + url, { data });
    assert.ok(response.ok(), response.status() + " " + (await response.text()));
    return response.status() === 204 ? null : response.json();
  };
  await request("/auth/moderator-login", {
    email: process.env.MODERATOR_EMAIL,
    password,
  });
  const profile = await (
    await page.request.get(base + "/api/auth/profile")
  ).json();
  await page.addInitScript(
    (id) => localStorage.setItem("candela-tour-seen-" + id, "1"),
    profile.user.id,
  );

  const { rememberChannel, setDirectoryTransport } = await import(
    "../../backend/src/services/controller-directory.js"
  );
  const { select } = await import("../../backend/src/services/equipment.js");
  const place = await request("/equipment/locations", {
    name: "Campus",
    division: "North",
  });
  const unit = await request("/equipment/controllers", {
    device_id: "UI-BOARD-01",
    name: "Entrance",
    division_id: place.division.id,
    hardware_model: "Fixture HW",
    capabilities_verified: true,
    supported_relay_count: 1,
    supported_ct_count: 1,
  });
  const idle = await request("/equipment/controllers", {
    device_id: "UI-SPARE",
    name: "Spare",
    division_id: place.division.id,
  });
  const [g] = await select(
    "UPDATE equipment_relays SET ct_key='CT1' WHERE controller_id=$1 RETURNING *",
    [unit.id],
  );
  const grants = new Map([[unit.device_id, true]]);
  setDirectoryTransport({
    verifiedDeviceIdentity: async (key) =>
      grants.has(key)
        ? { uid: "fake-device-account", enabled: grants.get(key) }
        : null,
    async setDeviceEnabled(key, uid, enabled) {
      assert.equal(uid, "fake-device-account");
      grants.set(key, enabled);
      return true;
    },
  });
  rememberChannel(
    { device: unit.device_id, relay: g.relay_key, ct: g.ct_key },
    {
      health: {
        mode: "TEST",
        lastSeen: Date.now(),
        heartbeatMs: 30000,
        output: "DISABLED",
        session: "test-01",
        capture: { queued: 7 },
        details: {
          firmwareVersion: "test-fw-3",
          hardwareVersion: "fixture-hw-1",
          uptimeSeconds: 120,
          signalDbm: -70,
          resetReason: "power-on",
          watchdogResets: 0,
        },
      },
    },
  );
  const dialog = page.getByRole("dialog"),
    button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
  const click = async (name, root = page) => button(name, root).click();
  const open = async (id) => {
    await page.goto(base + "/controllers?controller=" + encodeURIComponent(id));
    await button("Controller health").waitFor();
  };
  await open(unit.device_id);
  await click("Controller health");
  await dialog.getByText("test-fw-3", { exact: true }).waitFor();
  assert.equal(
    await dialog.getByText("Signal strength", { exact: true }).count(),
    0,
  );
  await click("Close dialog", dialog);
  await page.evaluate(() => localStorage.setItem("lighting-view", "advanced"));
  await open(unit.device_id);
  await click("Controller health");
  await dialog.locator("summary").click();
  await dialog.getByText("-70 dBm", { exact: true }).waitFor();
  await dialog.getByText("power-on", { exact: true }).waitFor();
  await click("Close dialog", dialog);
  await click("Edit controller");
  await dialog.getByLabel("Display ID", { exact: true }).fill("MAIN-ENTRANCE");
  await click("Save controller", dialog);
  await dialog.waitFor({ state: "hidden" });
  await page
    .getByText(/MAIN-ENTRANCE ·/)
    .first()
    .waitFor();
  await click("Bind device");
  await click("Bind device", dialog);
  await button("Replace controller").waitFor();
  await click("Disable controller");
  await click("Disable controller", dialog);
  await button("Enable controller").waitFor();
  assert.equal(grants.get(unit.device_id), false);
  await click("Enable controller");
  await click("Enable controller", dialog);
  await button("Disable controller").waitFor();
  assert.equal(grants.get(unit.device_id), true);
  await open(idle.device_id);
  await click("Archive controller");
  await click("Archive controller", dialog);
  await dialog.waitFor({ state: "hidden" });
  await click("Archived controllers");
  await dialog.getByText("UI-SPARE · Spare", { exact: true }).waitFor();
  await click("Restore", dialog);
  await click("Restore controller", dialog);
  await button("Enable controller").waitFor();
  assert.deepEqual(relayWrites, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS real browser: authenticated health, missing/fresh diagnostic evidence, simple and advanced views, rename, bind, disable/enable, archive/restore. No relay command.",
  );
} finally {
  if (browser) await browser.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  if (db) await db.sequelize.close();
  await database.stop();
  await rm(directory, { recursive: true, force: true });
}
