import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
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
const directory = await mkdtemp(path.join(root, ".data", "manage-bulbs-"));
const password = randomBytes(16).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL:
    "postgres://inventory:inventory@127.0.0.1:" + port + "/inventory",
  JWT_SECRET: randomBytes(36).toString("hex"),
  MODERATOR_EMAIL: "inventory-review@candela.test",
  MODERATOR_PASSWORD: password,
  ADMIN_EMAIL: "inventory-reader@candela.test",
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
  const places = [];
  for (const i of [1, 2]) {
    const p = await request("/equipment/locations", {
      name: "Site " + i,
      division: "Block " + i,
    });
    await request("/equipment/controllers", {
      device_id: "TEST-HUB-" + i,
      name: "Controller " + i,
      division_id: p.division.id,
      supported_relay_count: i + 1,
      supported_ct_count: i,
      capabilities_verified: true,
    });
    places.push(p);
  }
  const catalog = await (
    await page.request.get(base + "/api/equipment")
  ).json();
  const first = catalog.groups.find((g) => g.device_id === "TEST-HUB-1"),
    other = catalog.groups.find((g) => g.device_id === "TEST-HUB-2");
  const btn = (name, el = page) =>
    el.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog"),
    inDialog = (name) => btn(name, dialog).click();
  const field = (label) => dialog.getByLabel(label, { exact: true });
  const rows = () => page.locator(".mb-table tbody tr");
  const load = async (url) => {
    await page.goto(base + url);
    const skip = page.getByRole("button", { name: /skip tour/i });
    if (await skip.isVisible()) await skip.click();
    await page
      .getByRole("heading", { name: "Manage bulbs", exact: true })
      .waitFor();
  };
  await load("/manage-bulbs?group=" + first.id + "&add=1");
  assert.equal(await field("Location").inputValue(), String(places[0].site.id));
  assert.equal(
    await field("Division").inputValue(),
    String(places[0].division.id),
  );
  assert.equal(await field("Controller").inputValue(), first.device_id);
  assert.equal(await field("Relay").inputValue(), String(first.id));
  assert.equal(await field("Relay").locator("option").count(), 3);
  await inDialog("Next");
  await field("Watts per bulb").fill("30");
  await field("Quantity").fill("10");
  await inDialog("Preview bulb IDs");
  await field("Bulb ID").first().waitFor();
  assert.equal(await field("Bulb ID").count(), 10);
  assert.equal(await field("Bulb ID").nth(9).inputValue(), "SL010");
  await inDialog("Review addition");
  await dialog.getByText("300 W", { exact: true }).waitFor();
  await inDialog("Save bulbs");
  await page.getByRole("link", { name: "SL010", exact: true }).waitFor();
  assert.equal(await rows().count(), 10);
  const row = (code) =>
    rows().filter({ has: page.getByRole("link", { name: code, exact: true }) });
  const [original] = await db.sequelize.query(
    "SELECT id FROM bulbs WHERE bulb_code='SL001'",
  );
  await btn("Edit", row("SL001")).click();
  await field("Bulb ID").fill("ROW-RENAMED");
  await inDialog("Save changes");
  await row("ROW-RENAMED").waitFor();
  const [renamed] = await db.sequelize.query(
    "SELECT id FROM bulbs WHERE bulb_code='ROW-RENAMED'",
  );
  assert.deepEqual(renamed, original);
  for (const id of ["ROW-RENAMED", "SL002", "SL003", "SL004", "SL005"])
    await page.getByLabel("Select " + id, { exact: true }).check();
  await btn("Delete selected").click();
  await dialog.getByRole("heading", { name: /remove 5 bulbs/ }).waitFor();
  await inDialog("Cancel");
  assert.equal(await rows().count(), 10);
  await btn("Delete selected").click();
  await inDialog("Delete 5 bulbs");
  await row("SL002").waitFor({ state: "detached" });
  assert.equal(await rows().count(), 5);
  await btn("Recycle Bin").click();
  await row("SL002").waitFor();
  await page.getByLabel("Select all visible bulbs").check();
  await btn("Restore selected").click();
  await inDialog("Restore bulbs");
  await page.getByText("No removed bulbs match this view").waitFor();
  await btn("Active bulbs").click();
  await row("SL002").waitFor();
  for (const id of ["SL002", "SL003"])
    await page.getByLabel("Select " + id, { exact: true }).check();
  await btn("Edit selected").click();
  await field("Watts per bulb").fill("45");
  await inDialog("Save changes");
  await row("SL002").getByText("45 W").waitFor();
  for (const id of ["SL002", "SL003"])
    await page.getByLabel("Select " + id, { exact: true }).check();
  await btn("Move selected").click();
  await field("Location").selectOption(String(places[1].site.id));
  assert.equal(await field("Division").locator("option").count(), 2);
  assert.equal(await field("Controller").isDisabled(), true);
  await field("Division").selectOption(String(places[1].division.id));
  assert.equal(await field("Controller").locator("option").count(), 2);
  await field("Controller").selectOption(other.device_id);
  assert.equal(await field("Relay").locator("option").count(), 4);
  await field("Relay").selectOption(String(other.id));
  await inDialog("Move bulbs");
  await row("SL002").waitFor({ state: "detached" });
  await load("/manage-bulbs?group=" + other.id);
  await row("SL002").waitFor();
  assert.equal(await rows().count(), 2);
  await btn("Add Lights").click();
  await inDialog("Next");
  await inDialog("Import CSV or Excel");
  const csv = (text, name = "inventory.csv") => ({
    name,
    mimeType: "text/csv",
    buffer: Buffer.from(text),
  });
  await field("Choose a file").setInputFiles(
    csv("Bulb ID,Bulb name,Wattage\nA,Head,30\nA,Tail,27"),
  );
  await inDialog("Preview bulb IDs");
  await dialog
    .getByRole("alert")
    .filter({ hasText: "repeats row 2" })
    .waitFor();
  await field("Choose a file").setInputFiles(
    csv('Bulb ID,Bulb name,Wattage\nSL002,"Path, south",30'),
  );
  await inDialog("Preview bulb IDs");
  assert.equal(await field("Bulb name").inputValue(), "Path, south");
  await inDialog("Review addition");
  await dialog
    .getByRole("alert")
    .filter({ hasText: "Already used: SL002" })
    .waitFor();
  await field("Bulb ID").fill("CSV-SOUTH");
  await inDialog("Review addition");
  await inDialog("Save bulbs");
  await row("CSV-SOUTH").waitFor();
  await btn("Add Lights").click();
  await inDialog("Next");
  await inDialog("Import CSV or Excel");
  const matrix = [
    ["Bulb ID", "Bulb name", "Wattage"],
    ["XL-PATH", "Excel path", "40"],
  ];
  const sheet =
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    matrix
      .map(
        (r, i) =>
          '<row r="' +
          (i + 1) +
          '">' +
          r
            .map(
              (v, j) =>
                '<c r="' +
                String.fromCharCode(65 + j) +
                (i + 1) +
                '" t="inlineStr"><is><t>' +
                v +
                "</t></is></c>",
            )
            .join("") +
          "</row>",
      )
      .join("") +
    "</sheetData></worksheet>";
  await field("Choose a file").setInputFiles({
    name: "inventory.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(
      zipSync({
        "[Content_Types].xml": strToU8(
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
        ),
        "_rels/.rels": strToU8(
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        ),
        "xl/workbook.xml": strToU8(
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Inventory" sheetId="4" r:id="rId4"/></sheets></workbook>',
        ),
        "xl/_rels/workbook.xml.rels": strToU8(
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/></Relationships>',
        ),
        "xl/worksheets/sheet4.xml": strToU8(sheet),
      }),
    ),
  });
  await inDialog("Preview bulb IDs");
  assert.equal(await field("Bulb ID").inputValue(), "XL-PATH");
  await inDialog("Review addition");
  await inDialog("Save bulbs");
  await row("XL-PATH").waitFor();
  const download = page.waitForEvent("download");
  await btn("Export CSV").click();
  assert.equal((await download).suggestedFilename(), "lumengrid-bulbs.csv");
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("heading", { name: "Manage bulbs", exact: true })
    .waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "Mobile page overflows",
  );
  await btn("Show me how", page.locator(".mb-heading")).click();
  assert.equal(await page.locator("#mb-add.mb-highlight").count(), 1);
  await btn("Close guide").click();
  await page.getByLabel("Find bulbs", { exact: true }).fill("Excel path");
  await page.waitForFunction(
    () => document.querySelectorAll(".mb-table tbody tr").length === 1,
  );
  await row("XL-PATH").waitFor();
  // Check the same form an operator uses for known and unknown hardware.
  await page.goto(base + "/controllers?setup=1");
  await field("Location").selectOption(String(places[0].site.id));
  await field("Division").selectOption(String(places[0].division.id));
  await field("Controller ID").fill("UI-HUB");
  await field("Controller name").fill("Test mast");
  await field("Hardware model").fill("Verified virtual fixture");
  await field("Supported relays").fill("4");
  await field("Supported current sensors").fill("2");
  await dialog.getByText("Lighting layout / Communication").click();
  await field("Lighting layout").selectOption("High-mast");
  await dialog.getByRole("checkbox").check();
  await btn("Save controller", dialog).click();
  await page.waitForURL(/controller=UI-HUB/);
  const openControllers = async () =>
    (await page.request.get(base + "/api/equipment")).json();
  let verifiedCatalog = await openControllers();
  const created = verifiedCatalog.controllers.find(
    (c) => c.device_id === "UI-HUB",
  );
  assert.equal(created.kind, "High-mast");
  assert.equal(created.supported_relay_count, 4);
  assert.equal(
    verifiedCatalog.groups.filter((g) => g.controller_id === created.id).length,
    4,
  );
  assert.ok(
    verifiedCatalog.groups
      .filter((g) => g.controller_id === created.id)
      .every((g) => g.ct_key === null),
  );
  await btn("Edit controller").click();
  await field("Controller name").fill("Renamed test mast");
  const renameResponse = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().includes("/api/equipment/controllers/"),
  );
  await btn("Save controller", dialog).click();
  const renamedController = await renameResponse;
  assert.ok(renamedController.ok(), await renamedController.text());
  await page
    .getByRole("region", { name: "Controllers", exact: true })
    .getByRole("button", { name: "Renamed test mast", exact: true })
    .waitFor();
  verifiedCatalog = await openControllers();
  assert.equal(
    verifiedCatalog.controllers.find((c) => c.id === created.id).kind,
    "High-mast",
  );
  await page.goto(base + "/controllers?setup=1");
  await field("Location").selectOption(String(places[1].site.id));
  await field("Division").selectOption(String(places[1].division.id));
  await field("Controller ID").fill("UI-UNKNOWN");
  await field("Controller name").fill("Awaiting verification");
  await btn("Save controller", dialog).click();
  await page.waitForURL(/controller=UI-UNKNOWN/);
  const pendingCatalog = await openControllers();
  assert.equal(
    pendingCatalog.groups.filter((g) => g.device_id === "UI-UNKNOWN").length,
    0,
  );
  await btn("Archive controller").click();
  await btn("Archive controller", dialog).click();
  await page.waitForURL(base + "/controllers");
  assert.ok(
    !(await openControllers()).controllers.some(
      (c) => c.device_id === "UI-UNKNOWN",
    ),
  );
  await page.goto(base + "/manage-bulbs");
  await page.evaluate(() => localStorage.setItem("lighting-language", "hi"));
  await page.reload();
  await page
    .getByRole("heading", { name: "बल्ब प्रबंधन", exact: true })
    .waitFor();
  assert.deepEqual(relayWrites, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS real Chrome and PostgreSQL: deep-linked relay, add 10 generated IDs, preserved internal ID on edit, remove and restore five, bulk edit and cross-location move, dependent selectors, duplicate validation, CSV/XLSX import, export, Hindi labels, tour, mobile layout, no relay commands.",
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
