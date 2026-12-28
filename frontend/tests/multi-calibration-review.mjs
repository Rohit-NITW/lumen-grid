// Runs three operator workflows against the dedicated local review. Each stores one new simulated profile.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const require = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
);
const { chromium } = require("playwright-core");
const base = "http://127.0.0.1:4384";
const settings = await (
  await fetch(base + "/api/config", { signal: AbortSignal.timeout(10000) })
).json();
assert.equal(settings.stage2_local_review, true);
const meterExample = process.argv.includes("--435mA");
const targets = [
  ["LG001", "RLY1", "CT1", 5, 0.73],
  ["LG001", "RLY2", "CT2", 3, 0.435],
  ["LG002", "RLY1", "CT1", 10, 1.46],
];
const evidence = process.env.REVIEW_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });
const endpoint = ([d, r, c]) =>
  base + "/api/stage2/channels/" + [d, r, c].join("/");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 960 },
  });
  page.setDefaultTimeout(35000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const get = async (url) => {
    const r = await page.request.get(url, { timeout: 20000 });
    assert.ok(r.ok(), r.status() + " " + url);
    return r.json();
  };
  const snap = (t) => get(endpoint(t) + "/calibration");
  const control = (t) => get(endpoint(t) + "/control");
  const versions = async () =>
    Promise.all(targets.map(async (t) => (await snap(t)).activeVersion));
  const shot = async (name) => {
    if (evidence)
      await page.screenshot({
        path: join(evidence, name + ".png"),
        fullPage: true,
      });
  };
  await page.goto(base + "/moderator/login");
  await page.getByRole("button", { name: "Use demo moderator" }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
  const skip = page.getByRole("button", { name: "Skip tour", exact: true });
  if (await skip.isVisible()) await skip.click();
  const initial = await versions(),
    expected = [...initial],
    profiles = [];
  for (const [i, t] of targets.entries()) {
    if (meterExample && i !== 1) continue;
    const [d, r, c, count, usualReference] = t;
    const ref = usualReference;
    let status, info;
    for (let attempt = 0; attempt < 30; attempt++) {
      status = await get(endpoint(t));
      info = await snap(t);
      if (
        status.gateway.mode === "TEST" &&
        status.gateway.online &&
        !info.reason
      )
        break;
      if (info.session?.status === "running") break;
      await delay(2000);
    }
    assert.equal(status.gateway.mode, "TEST");
    assert.equal(status.gateway.output, "DISABLED");
    assert.equal(status.capabilities.physical, false);
    assert.notEqual(
      status.session?.status,
      "running",
      "Operator already calibrating " + endpoint(t),
    );
    assert.equal(info.reason, null);
    assert.equal(info.mode, "simulation");
    assert.equal(info.online, true);
    assert.equal(info.bulbs.length, count);
    // Resume an interrupted evidence collection only after comparing the saved report
    // to the actual, still-active channel version. Normal runs always use the UI.
    if (
      i < targets.length - 1 &&
      evidence &&
      process.env.REVIEW_RESUME_REPORTS === "1"
    ) {
      const filename = [d, r, c, info.activeVersion].join("-") + ".json";
      let report;
      try {
        report = JSON.parse(await readFile(join(evidence, filename), "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (report) {
        assert.deepEqual(report.profile, info.profile);
        assert.equal(report.version, info.activeVersion);
        assert.equal(report.profile.referenceAmps, ref);
        assert.equal(report.profile.observations.length, 6);
        assert.equal(report.profile.context.circuitId, info.group.circuit_id);
        profiles.push(info.profile);
        console.log("Revalidated completed browser report", filename);
        continue;
      }
    }
    await page.goto(base + "/calibration");
    if (i === 0) {
      const fields = page.locator(".fleet-fields select");
      await fields.nth(0).selectOption(String(info.group.location_id));
      await fields.nth(1).selectOption(String(info.group.division_id));
      await fields.nth(2).selectOption(d);
    } else {
      await page.getByTestId("calibration-controller-search").fill(d);
    }
    await page
      .locator('[data-relay-card="' + info.group.id + '"]')
      .getByRole("button", { name: /calibrate/i })
      .click();
    if (i === 1) await page.getByLabel("Current unit").selectOption("mA");
    await page
      .getByPlaceholder("Meter reading")
      .fill(i === 1 ? "435" : String(ref));
    if (i === 0 || meterExample)
      await shot(
        meterExample ? "calibration-reference-435mA" : "calibration-reference",
      );
    await page
      .getByRole("button", { name: "Start Calibration", exact: true })
      .click();
    const confirmation = page.locator("[data-confirm-circuit]");
    for (const value of [d, r, c, String(count), ref + " A"])
      assert.ok((await confirmation.innerText()).includes(value), value);
    const siblings = targets.filter((other) => other !== t);
    const siblingStates = async () =>
      Promise.all(
        siblings.map(async (other) => {
          const [status, state, calibration] = await Promise.all([
            control(other), get(endpoint(other)), snap(other),
          ]);
          // An idle simulator varies its background load every three minutes. Only its
          // actual relay output, commands, receipts and calibration target are controlled here.
          return [
            status.online,
            state.gateway.output,
            status.feedback.commandId,
            status.feedback.requested,
            status.feedback.ackAt,
            calibration.session?.id ?? null,
          ];
        }),
      );
    const beforeSiblings = await siblingStates();
    const start = page.waitForResponse(
      (resp) =>
        resp.url() === endpoint(t) + "/start" &&
        resp.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Confirm and start", exact: true })
      .click();
    const received = await start;
    assert.ok(
      received.ok(),
      "Start response " + received.status() + " " + (await received.text()),
    );
    await page
      .getByRole("progressbar", { name: "Calibration progress" })
      .waitFor();
    assert.ok(
      await page.getByRole("button", { name: /^Change relay$/i }).isDisabled(),
    );
    assert.ok(
      await page
        .getByRole("button", { name: /^Change controller$/i })
        .isDisabled(),
    );
    if (i === 0) {
      const sibling = await snap(targets[1]);
      assert.match(sibling.reason, /other calibration/i);
      assert.equal(sibling.activeVersion, initial[1]);
      await shot("calibration-progress");
    }
    const deadline = Date.now() + 240000;
    let state,
      last = -1;
    while (Date.now() < deadline) {
      state = await snap(t);
      if (state.session?.status === "complete") break;
      assert.equal(state.session?.status, "running", state.session?.message);
      const captured = state.session.off.length + state.session.on.length;
      if (last !== captured) console.log(d, r, "captured", captured + "/6");
      last = captured;
      await delay(2500);
    }
    assert.equal(
      state.session.status,
      "complete",
      JSON.stringify(state.session),
    );
    await page
      .getByText("Calibration Successful", { exact: true })
      .waitFor();
    const result = await page.locator("[data-calibration-result]").innerText();
    for (const value of [d, r, ref + " A", state.profile.statistics.quality])
      assert.ok(result.includes(value), value);
    for (const name of [
      "Done",
      "Calibrate Another Relay",
      "Recalibrate",
      "View History",
      "Change Controller",
    ])
      await page
        .locator(".calibration-actions")
        .getByRole("button", { name, exact: true })
        .waitFor();
    assert.deepEqual(
      await siblingStates(),
      beforeSiblings,
      "Unrelated relay commands and measured states must stay unchanged.",
    );
    const profile = state.profile;
    assert.equal(profile.source, "simulated");
    assert.equal(profile.profileVersion, state.activeVersion);
    assert.notEqual(state.activeVersion, initial[i]);
    assert.equal(profile.referenceAmps, ref);
    assert.equal(profile.offReadings.length, 3);
    assert.equal(profile.onReadings.length, 3);
    assert.deepEqual(
      profile.observations.map((x) => x.state),
      ["OFF", "ON", "OFF", "ON", "OFF", "ON"],
    );
    assert.equal(new Set(profile.observations.map((x) => x.batchId)).size, 6);
    assert.deepEqual(
      [profile.context.device, profile.context.relay, profile.context.ct],
      [d, r, c],
    );
    assert.equal(profile.context.bulbs.length, count);
    assert.equal(profile.context.sensorId, info.group.sensor_id);
    assert.equal(profile.context.circuitId, info.group.circuit_id);
    profiles.push(profile);
    expected[i] = state.activeVersion;
    assert.deepEqual(await versions(), expected);
    await page.locator("details.saved-calibration summary").click();
    const waiting = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download calibration report" })
      .click();
    const downloaded = await waiting;
    assert.equal(
      downloaded.suggestedFilename(),
      [d, r, c, state.activeVersion].join("-") + ".json",
    );
    const report = JSON.parse(await readFile(await downloaded.path(), "utf8"));
    assert.equal(report.version, state.activeVersion);
    assert.equal(report.profile.context.circuitId, profile.context.circuitId);
    assert.equal(report.profile.observations.length, 6);
    if (evidence)
      await downloaded.saveAs(join(evidence, downloaded.suggestedFilename()));
    await shot("calibrated-" + d + "-" + r);
    if (i !== targets.length - 1) {
      await page
        .getByRole("button", { name: "Calibrate Another Relay", exact: true })
        .click();
      await page.locator('[data-relay-card="' + info.group.id + '"]').waitFor();
      assert.equal(
        await page.locator(".fleet-fields select").nth(2).inputValue(),
        d,
      );
      assert.equal(await page.getByPlaceholder("Meter reading").count(), 0);
    }
    console.log(
      "PASS",
      [d, r, c].join("/"),
      state.activeVersion,
      "circuit",
      profile.context.circuitId,
      "sensor",
      profile.context.sensorId,
      "reference",
      ref,
      "downloaded",
      downloaded.suggestedFilename(),
    );
  }
  if (meterExample) {
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].referenceAmps, 0.435);
    assert.deepEqual(await versions(), [
      initial[0],
      profiles[0].profileVersion,
      initial[2],
    ]);
    console.log(
      "PASS: 435 mA converted to 0.435 A, stored on LG001 relay 2 only. Active versions:",
      JSON.stringify(expected),
    );
  } else {
    assert.equal(new Set(profiles.map((p) => p.profileVersion)).size, 3);
    assert.equal(new Set(profiles.map((p) => p.context.circuitId)).size, 3);
    assert.equal(new Set(profiles.map((p) => p.context.sensorId)).size, 3);
    const last = targets.length - 1;
    await page.locator("summary", { hasText: "Advanced Details" }).click();
    async function restore(version) {
      await page.getByLabel("Saved profiles").selectOption(version);
      const response = page.waitForResponse(
        (r) =>
          r.url() === endpoint(targets[last]) + "/restore" &&
          r.request().method() === "POST",
      );
      page.once("dialog", (d) => d.accept());
      await page.getByRole("button", { name: "Restore profile" }).click();
      const done = await response;
      assert.ok(done.ok(), await done.text());
      expected[last] = version;
      assert.deepEqual(await versions(), expected);
    }
    if (initial[last]) {
      await restore(initial[last]);
      await restore(profiles[last].profileVersion);
    }
    await page.reload();
    assert.deepEqual(await versions(), expected);
    console.log(
      "PASS: three distinct calibration reports, eighteen scoped observations, same-operator lock, scoped restore and all physical outputs disabled.",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
