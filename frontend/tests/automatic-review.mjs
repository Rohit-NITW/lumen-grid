import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://127.0.0.1:4384";
const config = await (await fetch(base + "/api/config")).json();
assert.equal(config.stage2_local_review, true);
const cancellationOnly = process.argv.includes("--cancel-only");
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
  const catalog = await (
    await page.request.get(base + "/api/equipment")
  ).json();
  const group = catalog.groups.find(
    (g) =>
      g.device_id === "HM201" &&
      g.bulb_count > 1 &&
      !g.sensor_shared &&
      g.ct_key,
  );
  assert.ok(
    group,
    "A mapped high-mast group with a dedicated sensor is required for this simulator exercise.",
  );
  const channel =
    "/stage2/channels/" +
    [group.device_id, group.relay_key, group.ct_key]
      .map(encodeURIComponent)
      .join("/");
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
    "Finish the current circuit calibration before starting this exercise.",
  );
  async function start() {
    await page.goto(base + "/calibration?group=" + group.id);
    const dialog = page.locator(".calibration-flow");
    const input = dialog.getByLabel("Enter the measured current");
    assert.equal(await input.inputValue(), "");
    const button = dialog.getByRole("button", {
      name: "Start Calibration",
      exact: true,
    });
    assert.ok(await button.isDisabled());
    await input.fill("570 mA");
    await dialog.getByText("Reference current · 0.57 A").waitFor();
    await button.click();
    const confirm = dialog.locator("[data-confirm-circuit]");
    assert.match(await confirm.innerText(), new RegExp(group.device_id));
    assert.match(await confirm.innerText(), new RegExp(group.relay_key));
    assert.ok(
      (await confirm.innerText()).includes(group.bulb_count.toString()),
    );
    await dialog
      .getByRole("button", { name: "Confirm and start", exact: true })
      .click();
    await dialog.getByRole("button", { name: "Stop Calibration" }).waitFor();
    return dialog;
  }
  let dialog = await start();
  await dialog.getByRole("button", { name: "Stop Calibration" }).click();
  await dialog.getByText("Calibration stopped", { exact: true }).waitFor();
  assert.doesNotMatch(await dialog.innerText(), /physical relay/i);
  assert.equal((await snapshot()).activeVersion, before.activeVersion);
  if (cancellationOnly) {
    assert.deepEqual(errors, []);
    console.log(
      "PASS: confirmed the selected circuit, stopped its active simulated run and preserved the prior active version.",
    );
  } else {
    dialog = await start();
    await dialog
      .getByText("Calibration Successful", { exact: true })
      .waitFor({ timeout: 210000 });
    const after = await snapshot();
    assert.equal(after.session.status, "complete");
    assert.equal(after.profile.referenceAmps, 0.57);
    assert.ok(after.profile.detectedAmps > 0);
    assert.deepEqual(
      after.profile.observations.map((o) => o.state),
      ["OFF", "ON", "OFF", "ON", "OFF", "ON"],
    );
    assert.equal(
      new Set(after.profile.observations.map((o) => o.batchId)).size,
      6,
    );
    assert.ok(
      after.profile.observations.every(
        (o) => o.capturedAt >= o.confirmedAt + 5000,
      ),
    );
    assert.equal(after.activeVersion, after.session.id);
    assert.equal(after.gateway.commandId, before.gateway.commandId);
    assert.equal(after.gateway.output, "DISABLED");
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    if (before.activeVersion) {
      const restored = await page.request.post(
        base + "/api" + channel + "/restore",
        {
          headers: { Origin: base },
          data: {
            version: before.activeVersion,
            expectedActiveVersion: after.activeVersion,
            groupVersion: after.group.version,
          },
        },
      );
      assert.ok(restored.ok());
    }
    assert.deepEqual(errors, []);
    console.log(
      "PASS: shared-circuit consent, pasted mA conversion, cancellation, six unique fresh OFF/ON measurements, validated auto-save, and restoration of the original simulator profile.",
    );
  }
} finally {
  await browser.close();
}
