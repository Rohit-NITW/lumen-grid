// Read-only operator history checks against the dedicated local simulator.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
);
const { chromium } = require("playwright-core");
const base = "http://127.0.0.1:4384";
const config = await (
  await fetch(base + "/api/config", { signal: AbortSignal.timeout(10000) })
).json();
assert.equal(config.stage2_local_review, true);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  page.setDefaultTimeout(20000);
  const errors = [],
    commands = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      /\/(relay|start|stop|restore|collect)$/.test(r.url())
    )
      commands.push(r.url());
  });
  await page.goto(base + "/moderator/login");
  await page.getByRole("button", { name: "Use demo moderator" }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
  const skip = page.getByRole("button", { name: "Skip tour", exact: true });
  if (await skip.isVisible()) await skip.click();
  const get = async (path) => {
    const r = await page.request.get(base + "/api" + path);
    assert.ok(r.ok(), path + " " + r.status());
    return r.json();
  };
  const catalog = await get("/equipment");
  const fixture = catalog.groups.find(
    (g) => g.device_id === "LG001" && g.relay_key === "RLY2",
  );
  assert(fixture);
  const { rows } = await get(
    "/equipment/calibration-history?device=LG001&relay=RLY2&sensor=CT2&status=complete",
  );
  assert(
    rows.length && rows.some((r) => r.id === r.activeVersion),
    "A saved simulation profile is required",
  );
  await page.goto(base + "/calibration?tab=history&group=" + fixture.id);
  const history = page.getByRole("region", { name: "Calibration History" });
  const label = (name) => name === "Calibration date (IST)" ? history.locator("input[type=date]") : history.getByRole("combobox", {name,exact:true});
  await history.waitFor();
  assert.equal(
    await label("Location").inputValue(),
    String(fixture.location_id),
  );
  assert.equal(
    await label("Division").inputValue(),
    String(fixture.division_id),
  );
  assert.equal(await label("Controller").inputValue(), "LG001");
  assert.equal(await label("Relay").inputValue(), "RLY2");
  assert.equal(await label("Current sensor").inputValue(), "CT2");
  await label("Calibration status").selectOption("complete");
  const active = history
    .locator("tr")
    .filter({ hasText: "Active profile" })
    .first();
  await active.getByRole("button", { name: "View details" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("LG001 · RLY2 · CT2", { exact: true }).waitFor();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download calibration report" }).click(),
  ]);
  const report = JSON.parse(await readFile(await file.path(), "utf8"));
  assert.equal(report.record.channel, "LG001/RLY2/CT2");
  assert.equal(
    report.profile.profileVersion ?? report.profile.session,
    report.record.id,
  );
  assert.equal(report.profile.source, "simulated");
  assert.equal(report.profile.observations.length, 6);
  assert.equal(
    await dialog
      .getByRole("button", { name: "Restore profile", exact: true })
      .count(),
    0,
  );
  await page.keyboard.press("Escape");
  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    history.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  const contents = await readFile(await csv.path(), "utf8");
  assert(
    contents.includes(report.record.id) &&
      contents.includes('"LG001","RLY2","CT2"'),
  );
  assert(!contents.includes('"LG002"'));
  await label("Calibration date (IST)").fill("2000-01-01");
  await history
    .getByText("No calibration records match these filters.")
    .waitFor();
  await history.getByRole("button", { name: "Clear filters" }).click();
  assert.equal(await label("Controller").inputValue(), "");
  await page.setViewportSize({ width: 390, height: 844 });
  await history.getByRole("button", { name: "View details" }).first().waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
    "mobile page overflows",
  );
  await label("Controller").fill("LG001");
  await label("Relay").fill("RLY2");
  await label("Calibration status").selectOption("complete");
  await history
    .locator("tr")
    .filter({ hasText: "Active profile" })
    .first()
    .getByRole("button", { name: "View details" })
    .click();
  await dialog
    .getByRole("button", { name: "Recalibrate", exact: true })
    .click();
  await page.waitForURL(
    (url) =>
      url.searchParams.get("group") === String(fixture.id) &&
      url.searchParams.get("tab") !== "history",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(commands, []);
  console.log(
    "PASS history scopes all filters to the selected circuit, downloads actual JSON and filtered CSV, handles an empty date, works on mobile and reopens the exact relay without issuing any command.",
  );
} finally {
  await browser.close();
}
