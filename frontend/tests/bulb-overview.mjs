import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://127.0.0.1:4384";
const timeout = Date.now() + 55000;
while (true) {
  try {
    if (
      (await fetch(base + "/api/health", { signal: AbortSignal.timeout(2000) }))
        .ok
    )
      break;
  } catch {
    /* The isolated review can still be starting. */
  }
  if (Date.now() > timeout)
    throw Error("The isolated local review did not become healthy.");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
assert.equal(
  (await (await fetch(base + "/api/config")).json()).stage2_local_review,
  true,
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const login = await page.request.post(base + "/api/auth/moderator-login", {
    headers: { Origin: base },
    data: {
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    },
  });
  assert.equal(login.status(), 200);
  const get = async (path) => {
    const response = await page.request.get(base + "/api" + path);
    assert.equal(
      response.status(),
      200,
      path + " " + (await response.text()).substring(0, 80),
    );
    return response.json();
  };
  const bulbs = (await get("/equipment/bulbs?limit=100")).rows;
  const own = bulbs.find((b) => b.bulb_code === "LG001");
  const missing = bulbs.find((b) => b.bulb_code === "LG003");
  assert.ok(own && missing);
  const withData = await get("/bulbs/" + own.id + "/overview?window=7d");
  assert.ok(withData.totals.kwh > 0 && withData.totals.cost > 0);
  const noData = await get("/bulbs/" + missing.id + "/overview?window=7d");
  assert.equal(noData.totals.kwh, null);
  const shared = bulbs.find(
    (b) => b.group_id !== own.group_id && b.ct_key && b.device_id !== "LG001",
  );
  if (shared) {
    const r = await get(
      "/bulbs/" + shared.id + "/overview?window=7d&grouping=weekly",
    );
    assert.ok(r.shared && r.share > 0 && r.share < 1);
    assert.equal(r.latest.amps, null);
    assert.equal(r.totals.hours, null);
    assert.ok(r.rows.some((v) => v.groupAmps != null));
  }
  await page.goto(
    base + "/divisions/" + own.division_id + "/bulbs/" + own.wattage,
  );
  await page.getByRole("link", { name: "LG001", exact: true }).click();
  await page.getByRole("heading", { name: "Bulb history" }).waitFor();
  const report = page.locator("#electrical-report");
  await report.getByText("Simulated history", { exact: false }).waitFor();
  for (const [label, days] of [
    ["Last 30 days", 30],
    ["Last 7 days", 7],
  ]) {
    const loaded = page.waitForResponse(
      (r) =>
        r.url().includes("/bulbs/" + own.id + "/overview") &&
        r.url().includes("window=" + days + "d") &&
        r.ok(),
    );
    await report.getByRole("button", { name: label, exact: true }).click();
    const result = await (await loaded).json();
    assert.equal(result.rows.length, days);
    assert.ok(
      result.totals.coveragePercent > 90 &&
        result.totals.coveragePercent <= 100,
    );
    await report.getByRole("img", { name: "Current history" }).waitFor();
    assert.equal(await report.locator(".recharts-line").count(), 1);
  }
  await report.getByRole("checkbox", { name: "Minimum" }).check();
  assert.equal(await report.locator(".recharts-line").count(), 2);
  await report.getByRole("checkbox", { name: "Minimum" }).uncheck();
  for (const [tab, label] of [
    ["Units", "Electricity consumption"],
    ["Hours", "Operating time"],
    ["Cost", "Electricity cost"],
  ]) {
    await report.getByRole("combobox", { name: "Graph", exact: true }).selectOption(tab);
    await report.getByRole("img", { name: label + " history" }).waitFor();
  }
  await page
    .locator(".bulb-options summary")
    .filter({ hasText: "Advanced details" })
    .click();
  await page.getByRole("heading", { name: "Consumption summary" }).waitFor();
  let liveReads = 0;
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (
      u.pathname === "/api/bulbs/" + own.id + "/overview" &&
      u.searchParams.get("window") === "live" &&
      r.ok()
    )
      liveReads++;
  });
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await page.getByText(/Refreshing every 5 seconds/).waitFor();
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      clearInterval(p);
      reject(Error("Live window did not refresh"));
    }, 15000);
    const p = setInterval(() => {
      if (liveReads >= 2) {
        clearTimeout(t);
        clearInterval(p);
        resolve();
      }
    }, 150);
  });
  for (const [button, title] of [
    ["Edit bulb", "Edit bulb details"],
    ["Delete bulb", "Do you want to remove this bulb?"],
  ]) {
    if (button === "Delete bulb")
      await page.getByText("More options", { exact: true }).click();
    await page.getByRole("button", { name: button, exact: true }).click();
    await page
      .getByRole("dialog", { name: title })
      .getByRole("button", { name: "Cancel" })
      .click();
  }
  await page
    .getByLabel("Location", { exact: true })
    .selectOption(String(own.location_id));
  await page.waitForURL(base + "/locations/" + own.location_id);
  const catalogSearch = await get(
    "/workspace/search?q=LG001&location=" + own.location_id,
  );
  assert.equal(
    catalogSearch.results[0]?.href,
    "/bulbs/" + own.id + "/overview",
    "Exact bulb code should be the first scoped result",
  );
  await page.getByLabel("Search lights and places").fill("LG001");
  await page
    .locator('.search-results a[href="/bulbs/' + own.id + '/overview"]')
    .click();
  await page.getByRole("heading", { name: "Bulb history" }).waitFor();
  await page.getByLabel("More time periods").selectOption("1h");
  await page.getByRole("combobox", { name: "Graph", exact: true }).selectOption("Current");
  await page.getByRole("button", { name: "Show table", exact: true }).click();
  await page.getByRole("columnheader", { name: "Average (A)" }).waitFor();
  for (const group of ["daily", "weekly", "monthly"])
    await page.getByRole("combobox", {name:"Group by",exact:true}).selectOption(group);
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByText("Through", { exact: true }).waitFor();
  await page
    .getByRole("button", { name: "Report history", exact: true })
    .click();
  await page.getByRole("dialog").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Passed scoped location navigation, global bulb search, edit/delete confirmations (cancelled), two live refreshes, summaries, custom and calendar charts, retained device history, missing values, and shared CT allocation.",
  );
} finally {
  await browser.close();
}
