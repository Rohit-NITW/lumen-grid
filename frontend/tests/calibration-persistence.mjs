// Read-only browser/API replay against the three reports downloaded by multi-calibration-review.mjs.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const evidence = process.env.REVIEW_EVIDENCE;
assert.ok(
  evidence,
  "Set REVIEW_EVIDENCE to the directory with the three downloaded profile reports.",
);
const origin = "http://127.0.0.1:4384";
const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const config = await (await fetch(origin + "/api/config")).json();
assert.equal(config.stage2_local_review, true);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  const login = await page.request.post(origin + "/api/auth/moderator-login", {
    headers: { Origin: origin },
    data: {
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    },
  });
  if (!login.ok()) throw new Error("Local sign-in returned HTTP " + login.status() + ". " + await login.text());
  const reports = await Promise.all(
    (await readdir(evidence))
      .filter((name) => name.endsWith(".json"))
      .map(async (name) =>
        JSON.parse(await readFile(join(evidence, name), "utf8")),
      ),
  );
  const records = [];
  for (const [device, relay, ct] of [
    ["LG001", "RLY1", "CT1"],
    ["LG001", "RLY2", "CT2"],
    ["LG002", "RLY1", "CT1"],
  ]) {
    const channel = [device, relay, ct].join("/");
    const snapshotURL =
      origin + "/api/stage2/channels/" + channel + "/calibration";
    const first = await (await page.request.get(snapshotURL)).json();
    await page.goto(
      origin + "/calibration?group=" + encodeURIComponent(first.group.id),
    );
    await page.locator("#calibration-reading").waitFor();
    const refreshed = page.waitForResponse(
      (r) => r.url() === snapshotURL && r.ok(),
    );
    await page.reload();
    const state = await (await refreshed).json();
    await page.locator("#calibration-reading").waitFor();
    const report = reports.find(
      (r) =>
        r.version === state.activeVersion &&
        r.channel?.device === device &&
        r.channel.relay === relay &&
        r.channel.ct === ct,
    );
    assert.ok(
      report,
      "The active version on " + channel + " must match its downloaded report.",
    );
    assert.deepEqual(state.profile, report.profile);
    assert.equal(state.profile.observations.length, 6);
    assert.equal(
      state.profile.context.circuitId,
      String(state.group.circuit_id),
    );
    assert.deepEqual(state.channel, { device, relay, ct });
    const control = await (
      await page.request.get(snapshotURL.slice(0, -"/calibration".length))
    ).json();
    assert.equal(control.gateway.online, true);
    assert.equal(control.gateway.mode, "TEST");
    assert.equal(control.gateway.output, "DISABLED");
    records.push({
      channel,
      version: state.activeVersion,
      circuitId: state.profile.context.circuitId,
      referenceAmps: state.profile.referenceAmps,
    });
  }
  assert.equal(new Set(records.map((r) => r.version)).size, 3);
  console.log(JSON.stringify(records, null, 2));
} finally {
  await browser.close();
}
