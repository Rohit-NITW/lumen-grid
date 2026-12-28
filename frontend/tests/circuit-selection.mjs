import { createRequire } from "node:module";
const require = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
);
const { chromium } = require("playwright-core");
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const root = "http://127.0.0.1:4384";
const directory = process.env.REVIEW_SCREENSHOT_DIRECTORY;
if (directory) fs.mkdirSync(directory, { recursive: true });
async function capture(page, name) {
  if (directory)
    await page.screenshot({ path: path.join(directory, name + ".png") });
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
        viewport: { width: 1220, height: 840 },
        deviceScaleFactor: 1,
      }),
      errors = [],
      cmds = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        r.method() === "POST" &&
        /\/(relay|start|restore|collect|stop|supervise)$/.test(r.url())
      )
        cmds.push(r.url());
    });
    await page.goto(root + "/calibration");
    await page.getByRole("button", { name: "Use demo moderator" }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(root + "/calibration");
    await page.getByRole("heading", { name: "Choose a circuit" }).waitFor();
    await page.getByRole("button", { name: "Skip tour" }).click();
    const catalog = await (
        await page.request.get(root + "/api/equipment")
      ).json(),
      group = catalog.groups.find(
        (g) => g.device_id === "LG001" && g.relay_key === "RLY2",
      );
    assert.equal(group.location_name, "NIT Warangal");
    assert.equal(group.division_name, "Administrative Block");
    assert.equal(
      catalog.groups.find((g) => g.device_id === "LG003").division_name,
      "Hostel Area",
    );
    assert.equal(Number(group.installed_watts), 90);
    assert.equal(group.bulb_count, 3);
    const loc = page.locator('[data-guide="location"]'),
      division = page.getByLabel("Division", { exact: true }),
      device = page.getByLabel("Controller", { exact: true }),
      relay = page.getByLabel("Relay", { exact: true });
    assert.equal(
      await page
        .getByRole("heading", { name: "Calibration", exact: true })
        .count(),
      1,
    );
    assert.equal(await device.inputValue(), "");
    assert.equal(await relay.inputValue(), "");
    assert.equal(await page.locator("[data-relay-card]").count(), 0);
    const { user } = await (
      await page.request.get(root + "/api/auth/profile")
    ).json();
    const old = catalog.groups.find(
      (g) =>
        g.ct_key && !["running", "review"].includes(g.latest_attempt_status),
    );
    assert(old);
    await page.evaluate(
      ({ uid, gid }) =>
        sessionStorage.setItem(
          "candela-active-calibration-" + uid,
          String(gid),
        ),
      { uid: user.id, gid: old.id },
    );
    await page.reload();
    await page.getByRole("heading", { name: "Choose a circuit" }).waitFor();
    assert.equal(await device.inputValue(), "");
    await page
      .getByRole("button", { name: "Search locations", exact: true })
      .click();
    await page
      .getByRole("searchbox", { name: "Find a location", exact: true })
      .fill("Warangal");
    assert.equal(await loc.locator("option").count(), 2);
    const newTab = page.getByRole("tab", {
      name: "New Calibration",
      exact: true,
    });
    const historyTab = page.getByRole("tab", {
      name: "Calibration History",
      exact: true,
    });
    await newTab.focus();
    await newTab.press("ArrowRight");
    await page.getByRole("region", { name: "Calibration History" }).waitFor();
    assert.equal(await historyTab.getAttribute("aria-selected"), "true");
    await historyTab.press("Home");
    await page.getByRole("heading", { name: "Choose a circuit" }).waitFor();
    assert.equal(await newTab.getAttribute("aria-selected"), "true");
    await loc.selectOption(String(group.location_id));
    await division.selectOption(String(group.division_id));
    await device.locator("option[value=LG002]").waitFor({ state: "attached" });
    const controllers = await device.locator("option").allTextContents();
    assert(controllers.some((x) => x.includes("LG002")));
    assert(!controllers.some((x) => x.includes("LG003")));
    await device.selectOption("LG001");
    assert.equal(await relay.locator("option").count(), 5);
    const card = (g) => page.locator('[data-relay-card="' + g.id + '"]');
    const current = page.locator("#calibration-reading");
    const belongsToDevice = async (selected) => {
      const visible = await page
        .locator("[data-relay-card]")
        .evaluateAll((cards) =>
          cards.map((c) => c.getAttribute("data-relay-card")).sort(),
        );
      assert.deepEqual(
        visible,
        catalog.groups
          .filter((g) => g.device_id === selected)
          .map((g) => String(g.id))
          .sort(),
      );
    };
    await belongsToDevice("LG001");
    const relaySearch = page.getByRole("searchbox", { name: "Search relays" });
    await relaySearch.fill(group.relay_key);
    assert.equal(await page.locator("[data-relay-card]").count(), 1);
    await relaySearch.fill("");
    await page
      .getByLabel("Filter by calibration status")
      .selectOption("missing");
    await page.getByText("No matching relays").waitFor();
    await page.getByLabel("Filter by calibration status").selectOption("");
    await capture(page, "choose");
    await card(group).getByRole("button").click();
    await page.getByRole("button", { name: "View Connected Bulbs" }).click();
    const bulbs = (
      await (
        await page.request.get(
          root + "/api/equipment/bulbs?group_id=" + group.id,
        )
      ).json()
    ).rows;
    for (const b of bulbs) {
      const row = page
        .getByRole("dialog")
        .getByRole("row")
        .filter({ hasText: b.bulb_code });
      assert((await row.innerText()).includes(b.bulb_name));
      assert((await row.innerText()).includes(b.location_name));
      assert((await row.innerText()).includes(Number(b.wattage) + " W"));
    }
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Edit assignment", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByLabel("Current sensor", { exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("dialog")
        .getByLabel("Current sensor", { exact: true })
        .inputValue(),
      group.ct_key,
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await page.goBack();
    await page.waitForURL(root + "/calibration?group=" + group.id);
    await current.fill("435 mA");
    await page.getByText("Reference current · 0.435 A").waitFor();
    await page.locator("#calibration-reading").blur();
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture(page, "calibrate");
    // Hold an old poll across a controller switch and let it finish after the new target loads.
    let releaseOld, markPending;
    const pending = new Promise((done) => {
      markPending = done;
    });
    const resume = new Promise((done) => {
      releaseOld = done;
    });
    const pathFor = (g) =>
      "/api/stage2/channels/" +
      [g.device_id, g.relay_key, g.ct_key].join("/") +
      "/calibration";
    const stale = await (await page.request.get(root + pathFor(group))).json();
    await page.route("**" + pathFor(group), async (route) => {
      markPending();
      await resume;
      await route.fulfill({ json: stale }).catch(() => {});
    });
    await Promise.race([
      pending,
      page.waitForTimeout(12000).then(() => {
        throw Error("Old channel poll never arrived");
      }),
    ]);
    await page
      .getByRole("button", { name: "Change relay", exact: true })
      .click();
    assert.equal(await device.inputValue(), "LG001");
    await device.selectOption("LG002");
    await belongsToDevice("LG002");
    assert.equal(await relay.locator("option").count(), 3);
    const other = catalog.groups.find(
      (g) => g.device_id === "LG002" && g.relay_key === "RLY1",
    );
    await card(other).getByRole("button").click();
    await current.waitFor();
    releaseOld();
    await page.waitForTimeout(150);
    assert.equal(await current.inputValue(), "");
    await current.fill(".321 A");
    await page
      .getByRole("button", { name: "Start Calibration", exact: true })
      .click();
    const confirmation = page.locator("[data-confirm-circuit]");
    assert((await confirmation.innerText()).includes(other.device_id));
    assert((await confirmation.innerText()).includes(other.relay_key));
    assert(!(await confirmation.innerText()).includes("0.435 A"));
    await page
      .getByRole("button", { name: "Change controller", exact: true })
      .click();
    assert.equal(await device.inputValue(), "");
    assert.equal(await relay.inputValue(), "");
    await page.getByTestId("calibration-controller-search").fill("lg002");
    assert.equal(await loc.inputValue(), String(other.location_id));
    assert.equal(await division.inputValue(), String(other.division_id));
    assert.equal(await device.inputValue(), "LG002");
    await belongsToDevice("LG002");
    await page.locator('.sidebar a[href="/calibration"]').click();
    await page.waitForURL(root + "/calibration");
    await page.waitForFunction(
      () => document.querySelector("#calibration-location")?.value === "",
    );
    assert.equal(await loc.inputValue(), "");
    assert.equal(await device.inputValue(), "");
    await page.goto(
      root +
        "/calibration?group=" +
        group.id +
        "&device=" +
        encodeURIComponent(other.device_id),
    );
    await page
      .getByRole("button", { name: "Clear selection", exact: true })
      .waitFor();
    assert.equal(await current.count(), 0);
    await page
      .getByRole("button", { name: "Clear selection", exact: true })
      .click();
    for (const g of [
      catalog.groups.find((g) => g.sensor_shared),
      catalog.groups.find((g) => !g.ct_key),
    ]) {
      assert(g);
      await page.goto(root + "/calibration?group=" + g.id);
      await page
        .getByRole("link", { name: "Configure current sensor" })
        .waitFor();
      assert.equal(
        await page.getByRole("button", { name: "Start Calibration" }).count(),
        0,
      );
    }
    await page.goto(root + "/controllers?controller=LG001");
    await page.getByRole("region", { name: "Relay groups" }).waitFor();
    await page
      .getByRole("region", { name: "Relay groups" })
      .scrollIntoViewIfNeeded();
    await capture(page, "controllers");
    await page.goto(root + "/manage-bulbs?group=" + group.id);
    await page.getByRole("heading", { name: /Manage bulbs/i }).waitFor();
    await page.locator("#mb-list tbody tr").first().waitFor();
    await capture(page, "bulbs");
    await page.getByRole("button", { name: "Add Lights", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await capture(page, "add");
    await page.goto(root + "/help");
    await page.getByRole("heading", { name: "Help", exact: true }).waitFor();
    assert.equal(
      await page.getByRole("link", { name: "Show me how" }).count(),
      18,
    );
    await page.getByRole("link", { name: "Show me how" }).nth(2).click();
    await page.locator(".fleet-guide-target").first().waitFor();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.goto(root + "/settings");
    await page.getByLabel("Language", { exact: true }).selectOption("te");
    await page.goto(root + "/help");
    await page.getByRole("heading", { name: "సహాయం", exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(root + "/calibration?group=" + group.id);
    await page.locator("#calibration-reading").waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    assert.equal(await page.locator("html").getAttribute("lang"), "te");
    await capture(page, "mobile");
    await page.goto(root + "/calibration");
    await page.getByTestId("calibration-controller-search").fill("lg001");
    await belongsToDevice("LG001");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    await capture(page, "mobile-relays");
    assert.deepEqual(errors, []);
    assert.deepEqual(cmds, []);
    console.log(
      "PASS blank sidebar entry; searchable location and controller ID; scoped, filtered relay cards; connected bulb details; independent selection and equipment edit paths; mA conversion; outdated response and invalid target protection; missing/shared CT guard; 18 help guides; Telugu desktop/mobile views; zero hardware or calibration commands on navigation.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
