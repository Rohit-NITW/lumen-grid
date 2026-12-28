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
const require = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
);
const { chromium } = require("playwright-core");
const free = createServer().listen(0, "127.0.0.1");
await once(free, "listening");
const port = free.address().port;
await new Promise((resolve) => free.close(resolve));
await mkdir(path.join(root, ".data"), { recursive: true });
const directory = await mkdtemp(path.join(root, ".data", "equipment-browser-"));
const password = randomBytes(20).toString("hex");
Object.assign(process.env, {
  DATABASE_URL: "postgres://wizard:wizard@127.0.0.1:" + port + "/wizard",
  JWT_SECRET: randomBytes(36).toString("hex"),
  NODE_ENV: "test",
  DEMO_MODE: "false",
  STAGE2_ENABLED: "false",
  MODERATOR_EMAIL: "equipment@candela.test",
  MODERATOR_PASSWORD: password,
  ADMIN_EMAIL: "equipmentviewer@candela.test",
  ADMIN_PASSWORD: randomBytes(20).toString("hex"),
});
const cluster = await startLocalDatabase({
  directory: path.relative(root, directory),
});
let browser, server, sequelize;
try {
  const { migrator } = await import("../../backend/src/migrate.js");
  await migrator.up();
  const db = await import("../../backend/src/models/index.js");
  sequelize = db.sequelize;
  const { bootstrapAdmin } = await import("../../backend/src/seeders/admin.js");
  await bootstrapAdmin();
  const site = await db.Location.create({
    location_name: "Wizard QA",
    created_at: new Date(),
  });
  const division = await db.Division.create({
    location_id: site.id,
    division_name: "East block",
  });
  const { app } = await import("../../backend/src/app.js");
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7000);
  const login = await page.request.post(base + "/api/auth/moderator-login", {
    data: { email: process.env.MODERATOR_EMAIL, password },
  });
  assert.equal(login.status(), 200);
  await page.goto(base + "/equipment");
  const btn = (name, context = page) =>
    context.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const next = () => btn("Next", dialog).click();
  await btn("Add controller").click();
  await dialog
    .getByLabel("Location", { exact: true })
    .selectOption(String(site.id));
  await dialog
    .getByLabel("Division", { exact: true })
    .selectOption(String(division.id));
  await next();
  await dialog.getByLabel("Controller ID on its label").fill("QA-C22");
  await dialog.getByLabel("Controller name").fill("East tower");
  await dialog.getByLabel("Lighting layout").selectOption("High-mast");
  await next();
  await dialog.getByLabel("Installed relay count").fill("2");
  await next();
  await dialog
    .getByLabel("Relay 1 · street or group name")
    .fill("East circuit");
  await dialog
    .getByLabel("Relay 2 · street or group name")
    .fill("West circuit");
  await btn("Save for later", dialog).click();
  await dialog.waitFor({ state: "hidden" });
  await btn("Add controller").click();
  await btn("Continue saved setup", dialog).click();
  assert.equal(
    await dialog.getByLabel("Relay 1 · street or group name").inputValue(),
    "East circuit",
  );
  await next();
  await dialog.getByLabel("Bulb count").first().fill("1");
  await next();
  assert.equal(await dialog.getByLabel("East circuit").inputValue(), "CT1");
  assert.equal(await dialog.getByLabel("West circuit").inputValue(), "");
  await next();
  await btn("Check connection", dialog).click();
  await dialog.getByRole("status").waitFor();
  await next();
  await next();
  await dialog.getByLabel("Bulb 1 ID").fill("TWR-WEST01");
  await btn("Finish setup", dialog).click();
  await dialog.waitFor({ state: "hidden" });
  const group = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "East circuit" }) });
  await btn("+ Add multiple bulbs", group).click();
  await dialog.getByLabel("Bulb ID", { exact: true }).first().waitFor();
  await dialog.getByLabel("Bulb ID", { exact: true }).nth(0).fill("QA-001");
  await dialog.getByLabel("Bulb ID", { exact: true }).nth(1).fill("QA-002");
  await btn("Add bulbs", dialog).click();
  await dialog.waitFor({ state: "hidden" });
  const row = (code) => page.getByRole("row").filter({ has: btn(code) });
  await btn("Edit", row("QA-001")).click();
  await dialog.getByLabel("Bulb ID", { exact: true }).fill("QA-RENAMED");
  await btn("Save changes", dialog).click();
  await dialog.waitFor({ state: "hidden" });
  await btn("Delete", row("QA-RENAMED")).click();
  await btn("Delete bulb", dialog).click();
  await dialog.waitFor({ state: "hidden" });
  await btn("Recently deleted").click();
  await btn("Restore", row("QA-RENAMED")).click();
  await btn("Restore", dialog).click();
  await dialog.waitFor({ state: "hidden" });
  await btn("All equipment").click();
  await page.getByLabel("Find bulbs").fill("QA-RENAMED");
  await row("QA-RENAMED").waitFor();
  const [result] = await sequelize.query(
    "SELECT b.bulb_code,b.is_active,r.relay_key,r.ct_key,c.device_id FROM bulbs b JOIN equipment_relays r ON b.group_id=r.id JOIN equipment_controllers c ON c.id=r.controller_id WHERE b.bulb_code='QA-RENAMED'",
  );
  assert.deepEqual(result, [
    {
      bulb_code: "QA-RENAMED",
      is_active: true,
      relay_key: "RLY1",
      ct_key: "CT1",
      device_id: "QA-C22",
    },
  ]);
  assert.equal(await db.Bulb.count(), 3);
  await page.goto(base + "/settings");
  await page.getByText("Organizations and locations", { exact: true }).click();
  const pick = page.getByLabel("Organization to edit"),
    name = page.getByLabel("Organization name", { exact: true });
  async function storeAction(label, method, postfix) {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === method &&
        new URL(r.url()).pathname.endsWith(postfix),
    );
    await btn(label).click();
    const actual = await response;
    assert.ok(actual.ok(), await actual.text());
  }
  await name.fill("East cooperative");
  await storeAction("Save organization", "POST", "/workspace/organizations");
  await pick.selectOption({ label: "East cooperative" });
  const oid = await pick.inputValue();
  await name.fill("East campus committee");
  await storeAction("Save organization", "PUT", "/organizations/" + oid);
  await page.getByLabel("Location to assign").selectOption(String(site.id));
  const target = page.getByLabel("Assigned organization");
  await target.selectOption(oid);
  await storeAction("Save location assignment", "PUT", "/organization");
  await pick.selectOption({ label: "East campus committee" });
  await btn("Remove empty organization").waitFor({ state: "hidden" });
  await target.selectOption("");
  await storeAction("Save location assignment", "PUT", "/organization");
  await btn("Remove empty organization").click();
  await storeAction("Confirm removal", "DELETE", "/organizations/" + oid);
  console.log(
    "PASS: real Settings form created and renamed an organization, assigned/unassigned a location and removed the empty organization.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: full browser wizard and draft, saved two relay groups, exact sensor mapping, checked disconnected fixture, added and renamed bulbs, archived and restored; zero browser exceptions.",
  );
} finally {
  if (browser) await browser.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  if (sequelize) await sequelize.close();
  await cluster.stop();
  await rm(directory, { recursive: true, force: true });
}
