import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://127.0.0.1:4384";
const config = await (await fetch(base + "/api/config")).json();
assert.equal(config.stage2_local_review, true);
const channel = "/stage2/channels/LG011/RLY1/CT1";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const login = await page.request.post(base + "/api/auth/moderator-login", {
    headers: { Origin: base },
    data: {
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    },
  });
  assert.equal(login.status(), 200);
  const snapshot = async () => {
    const response = await page.request.get(base + "/api" + channel);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const before = await snapshot();
  assert.equal(before.gateway.mode, "TEST");
  assert.equal(before.gateway.output, "DISABLED");
  assert.ok(
    !["running", "review"].includes(before.session?.status),
    "Finish the current LG011 calibration before starting this exercise.",
  );
  await page.goto(base + "/gateways/LG011/RLY1/CT1");
  await page.getByLabel("Simulation method").selectOption("virtual-auto");
  await page.getByLabel("Measured reference current").fill("0.57");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Start calibration" }).click();
  await page
    .getByRole("button", { name: "Discard result" })
    .waitFor({ timeout: 170000 });
  const pending = await snapshot();
  assert.equal(pending.session.status, "review");
  assert.equal(pending.session.candidate.referenceAmps, 0.57);
  assert.deepEqual(
    pending.session.observations.map((o) => o.state),
    ["OFF", "ON", "OFF", "ON", "OFF", "ON"],
  );
  assert.equal(
    new Set(pending.session.observations.map((o) => o.batchId)).size,
    6,
  );
  assert.equal(pending.activeVersion, before.activeVersion);
  assert.equal(pending.gateway.commandId, before.gateway.commandId);
  const changed = page.waitForResponse(
    (r) =>
      r.url().endsWith(channel + "/discard") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Discard result" }).click();
  assert.ok((await changed).ok());
  const after = await snapshot();
  assert.equal(after.session.status, "cancelled");
  assert.equal(after.activeVersion, before.activeVersion);
  assert.equal(after.gateway.output, "DISABLED");
  assert.deepEqual(errors, []);
  console.log(
    "LG011 completed three automatic virtual OFF/ON cycles. Six unique waveforms reached review, no relay command was issued, and discarding retained the original profile.",
  );
} finally {
  await browser.close();
}
