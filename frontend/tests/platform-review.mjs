import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://localhost:4384";
assert.equal(
  (await (await fetch(base + "/api/config")).json()).stage2_local_review,
  true,
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1380, height: 920 },
  });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/moderator/login");
  await page.getByRole("button", { name: "Use demo moderator" }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page
    .getByRole("heading", { name: "Home", exact: true })
    .waitFor()
    .catch(async (err) => {
      console.error(
        page.url(),
        (await page.locator("body").innerText()).slice(0, 1200),
        errors,
      );
      throw err;
    });
  console.log("Desktop login and home");
  const picker = page.getByRole("combobox", { name: "Location", exact: true });
  await picker.selectOption({ label: "NIT Warangal" });
  const search = page.getByRole("textbox", {
    name: "Search lights and places",
  });
  await search.fill("LG001");
  await page.locator(".search-results a").first().waitFor();
  await search.press("Escape");
  for (const url of [
    "/equipment",
    "/controllers",
    "/automation",
    "/alerts",
    "/analytics",
    "/map",
    "/settings",
  ]) {
    await page.goto(base + url);
    const heading = page
      .locator(url === "/map" ? ".map-panel h2" : "h1")
      .first();
    await heading.waitFor();
    console.log(url, await heading.innerText());
  }
  await page.getByLabel("View", { exact: true }).selectOption("advanced");
  await page.getByLabel("Appearance", { exact: true }).selectOption("dark");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.getByLabel("Language", { exact: true }).selectOption("te");
  await page.getByRole("link", { name: "నా లైట్లు", exact: true }).waitFor();
  await page.goto(base + "/gateways/LG001");
  await page
    .getByRole("img", { name: /Raw ADC waveform, 400 points/ })
    .waitFor();
  const area = page.locator("#electrical-report");
  for (const k of ["Last 7 days", "Last 30 days", "Live"]) {
    await area.getByRole("button", { name: k, exact: true }).click();
    await area.getByRole("button", { name: "CSV", exact: true }).waitFor();
    console.log("Graph period", k);
  }
  for (const [label, ext] of [
    ["CSV", "csv"],
    ["Excel", "xlsx"],
    ["Chart image", "png"],
  ]) {
    const promised = page.waitForEvent("download");
    await area.getByRole("button", { name: label, exact: true }).click();
    const d = await promised;
    assert.ok(d.suggestedFilename().endsWith("." + ext));
    const file = await readFile(await d.path());
    if (ext === "xlsx")
      assert.match(
        strFromU8(unzipSync(file)["xl/worksheets/sheet1.xml"]),
        /Estimated kWh/,
      );
    if (ext === "png") {
      assert.equal(file.subarray(1, 4).toString(), "PNG");
      assert.ok(
        file.readUInt32BE(16) > 300 && file.readUInt32BE(20) >= 250,
        "Full plot exported",
      );
    }
    if (ext === "csv") assert.match(file.toString(), /Simulation/);
    console.log("Verified report download", ext, file.length);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name: "నా లైట్లు", exact: true }).click();
  await page.locator("h1").waitFor();
  const widths = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  assert.ok(
    widths[0] <= widths[1] + 2,
    "Mobile horizontal overflow " + widths.join("/"),
  );
  console.log(
    "Mobile menu, location search, language and display preferences pass",
    widths,
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
