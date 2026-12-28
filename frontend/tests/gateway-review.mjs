import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://localhost:4384";
const config = await (await fetch(base + "/api/config")).json();
assert.equal(
  config.stage2_local_review,
  true,
  "Only execute on the explicitly marked local review simulator",
);
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function login(moderator) {
  const context = await browser.newContext({
    viewport: { width: 1380, height: 920 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(25000);
  await page.goto(base + (moderator ? "/moderator/login" : "/login"));
  await page
    .getByRole("button", {
      name: moderator ? "Use demo moderator" : "Use demo account",
    })
    .click();
  assert.equal(
    await page.locator('input[name="email"]').inputValue(),
    moderator ? "moderator@candela.example" : "admin@candela.example",
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
  return { context, page, errors };
}
const snap = async (page) =>
  (await page.request.get(base + "/api/stage2/LG001")).json();

async function action(page, button, route, dialog = false) {
  if (dialog) page.once("dialog", (prompt) => prompt.accept());
  const done = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/stage2/LG001/" + route,
  );
  await button.click();
  const response = await done;
  assert.ok(
    response.ok(),
    route + " returned " + response.status() + ": " + (await response.text()),
  );
}

try {
  const mod = await login(true);
  const { page } = mod;
  await page.goto(base + "/settings");
  await page.getByLabel("View", { exact: true }).selectOption("advanced");
  await page.goto(base + "/locations");
  await page.locator(".location-card").filter({ hasText: "NITW" }).click();
  await page
    .locator(".division-card")
    .filter({ hasText: "Administrative Block" })
    .click();
  await page.locator(".wattage-card").filter({ hasText: "30W" }).click();
  await page.getByRole("link", { name: "LG001", exact: true }).click();
  await page.getByRole("heading", { name: "Consumption summary" }).waitFor();
  await page
    .getByRole("button", { name: "Report history", exact: true })
    .click();
  const modal = page.getByRole("dialog", {
    name: "LG001 · Device report history",
  });
  await modal.getByRole("link", { name: "Gateway & CT" }).click();
  await page.waitForURL(base + "/gateways/LG001");
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "NITW" })
    .waitFor();
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Administrative Block" })
    .waitFor();
  await page
    .getByRole("img", { name: /Raw ADC waveform, 400 points/ })
    .waitFor();
  await page.getByRole("img", { name: /RMS history, \d+ points/ }).waitFor();
  console.log(
    "Moderator session navigated NITW / Administrative Block / 30W / LG001 device history to native gateway, both charts visible.",
  );
  const original = await snap(page);
  const start = page.getByRole("button", { name: "Start calibration" });
  await page.getByLabel("Measured reference current").fill("0.15");
  await action(page, start, "start", true);
  for (let i = 0; i < 6; i++) {
    const expected = i % 2 ? "ON" : "OFF";
    await page
      .getByText(
        "Ready for " + expected + " waveform · " + i + " of 6 captured.",
        { exact: true },
      )
      .waitFor();
    await action(
      page,
      page.getByRole("button", { name: "Collect waveform" }),
      "collect",
      true,
    );
    console.log("Submitted observed " + expected + " capture " + (i + 1));
  }
  await action(
    page,
    page.getByRole("button", { name: "Save calibration profile" }),
    "accept",
  );
  await page
    .getByText(
      "All six captures completed. The calibration profile is saved.",
      { exact: true },
    )
    .waitFor();
  const calibrated = await snap(page);
  assert.equal(calibrated.gateway.commandId, original.gateway.commandId);
  assert.equal(calibrated.gateway.output, "DISABLED");
  assert.ok(calibrated.energy.kwh > 0 && calibrated.energy.cost > 0);
  assert.equal(calibrated.profile.referenceAmps, 0.15);
  assert.deepEqual(
    calibrated.profile.observations.map((r) => r.state),
    ["OFF", "ON", "OFF", "ON", "OFF", "ON"],
  );
  assert.ok(
    calibrated.profile.observations.every((r) => r.batchId && r.capturedAt > 0),
  );
  await page.getByText("Confirmed bench captures (6)", { exact: true }).click();
  assert.equal(await page.locator(".gateway-profile details li").count(), 6);
  const restoreVersion =
    original.activeVersion ||
    original.profile?.session ||
    calibrated.versions.find((v) => v.version !== calibrated.profile.session)
      ?.version;
  if (restoreVersion) {
    const select = page.getByLabel("Profile version");
    for (const version of [restoreVersion, calibrated.profile.session]) {
      await select.selectOption(version);
      await action(
        page,
        page.getByRole("button", { name: "Restore selected profile" }),
        "restore",
        true,
      );
      await page.waitForFunction(
        (v) =>
          document.querySelector(".gateway-profile p strong")?.textContent ===
          v,
        version,
      );
    }
    console.log(
      "Restored a previous calibration, then reactivated the six-window review profile.",
    );
  }
  for (const state of ["ON", "OFF"]) {
    const initial = (await snap(page)).gateway.commandId;
    await page
      .getByRole("slider", { name: "Test relay switch" })
      .press(state === "ON" ? "End" : "Home");
    await action(
      page,
      page.getByRole("button", { name: "Confirm " + state }),
      "relay",
    );
    await page.waitForFunction(
      ({ initial, state }) => {
        const panel = document.querySelector(".gateway-stack .gateway-section");
        const field = (name) =>
          [...panel.querySelectorAll("dl>div")].find(
            (row) => row.firstChild.textContent === name,
          )?.lastChild.textContent;
        return (
          field("Commanded state") === state &&
          field("Command ID") !== initial &&
          field("Command response") === "TEST_RECEIVED" &&
          field("Reported output") === "Disabled"
        );
      },
      { initial, state },
    );
  }
  const older = page.getByRole("button", { name: "Older", exact: true });
  await older.click();
  await page.getByText("Page 2", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Newer", exact: true }).click();
  await page.getByText("Page 1", { exact: true }).waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export history CSV" }).click();
  const file = await download;
  assert.ok(file.suggestedFilename().endsWith(".csv"));
  const text = await readFile(await file.path(), "utf8");
  assert.ok(text.startsWith("Batch ID,Recorded time"));
  assert.ok(text.includes(calibrated.profile.observations.at(-1).batchId));
  assert.deepEqual(mod.errors, []);
  console.log(
    "Three OFF/ON calibration cycles saved six waveform IDs and timestamps, TEST ON/OFF receipts left output disabled, paged history and CSV verified.",
  );
  const seedVersion = "review-reference-2026-02";
  await page.getByLabel("Profile version").selectOption(seedVersion);
  await action(
    page,
    page.getByRole("button", { name: "Restore selected profile" }),
    "restore",
    true,
  );
  await page.waitForFunction(
    (version) =>
      document.querySelector(".gateway-profile p strong")?.textContent ===
      version,
    seedVersion,
  );
  await mod.context.close();

  const admin = await login(false);
  await admin.page
    .getByRole("navigation")
    .getByRole("link", { name: "Calibration", exact: true })
    .click();
  await admin.page
    .getByText("Read-only relay access.", { exact: false })
    .waitFor();
  assert.equal(
    await admin.page
      .getByRole("button", {
        name: /Test ON command|Collect waveform|Start calibration|Restore selected profile/,
      })
      .count(),
    0,
  );
  const read = await snap(admin.page);
  assert.equal(read.capabilities.canOperate, false);
  assert.equal(read.activeVersion, seedVersion);
  assert.equal(read.profile.referenceAmps, 0.146);
  assert.notEqual(read.session?.status, "running");
  assert.equal(read.gateway.output, "DISABLED");
  assert.deepEqual(admin.errors, []);
  await admin.context.close();
  console.log(
    "Admin viewed the active calibrated profile, history and readings with read-only permissions.",
  );
} finally {
  await browser.close();
}
