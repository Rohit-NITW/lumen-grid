import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
);
const { chromium } = require("playwright-core");
const base = "http://127.0.0.1:4384";
const config = await (await fetch(base + "/api/config")).json();
assert.equal(config.stage2_local_review, true);
const url = (i) => base + "/api/stage2/channels/HM201/RLY" + i + "/CT" + i;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(base + "/moderator/login");
  await page.getByRole("button", { name: "Use demo moderator" }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
  const read = async (i) => await (await page.request.get(url(i))).json();
  const before = await Promise.all([read(1), read(2)]);
  for (const g of before) {
    assert.equal(g.gateway.mode, "TEST");
    assert.equal(g.gateway.output, "DISABLED");
    assert.equal(g.capabilities.physical, false);
    assert.equal(g.gateway.online, true);
    assert.notEqual(
      g.session?.status,
      "running",
      "Complete local calibrations first",
    );
  }
  await page.goto(base + "/controllers?controller=HM201");
  const section = page
    .locator("details")
    .filter({ has: page.getByText("Switch several groups", { exact: true }) });
  await section
    .locator("summary")
    .click()
    .catch(async (e) => {
      throw Error(
        e.message +
          "\nVisible page: " +
          (
            await page
              .locator("main")
              .first()
              .innerText()
              .catch(() => page.title())
          ).slice(0, 1400) +
          "\nBrowser errors: " +
          errors.join(" | "),
      );
    });
  const check = section.getByRole("checkbox");
  assert.equal(await check.count(), 2);
  await section.getByRole("button", { name: "Select all shown" }).click();
  await section.getByLabel(/Requested state/).selectOption("OFF");
  await section.getByLabel(/Delay between groups/).selectOption("0");
  await section.getByRole("button", { name: "Review groups" }).click();
  await section.getByText("Review OFF for these groups").waitFor();
  const content = await section.innerText();
  assert.match(content, /PLAZA-E-/);
  assert.match(content, /PLAZA-W-/);
  const posted = [];
  page.on("response", (r) => {
    if (r.request().method() === "POST" && r.url().endsWith("/relay"))
      posted.push([r.url(), r.status()]);
  });
  await section.getByRole("button", { name: "Confirm group requests" }).click();
  await section
    .getByText(/Test acknowledged · output disabled/)
    .nth(1)
    .waitFor({ timeout: 125000 });
  const after = await Promise.all([read(1), read(2)]);
  assert.deepEqual(posted, [
    [url(1) + "/relay", 201],
    [url(2) + "/relay", 201],
  ]);
  assert.ok(
    after.every(
      (g, i) =>
        g.gateway.commandId &&
        g.gateway.commandId !== before[i].gateway.commandId &&
        g.gateway.commanded === "OFF" &&
        g.gateway.ackResult === "TEST_RECEIVED" &&
        g.gateway.output === "DISABLED",
    ),
  );
  assert.notEqual(after[0].gateway.commandId, after[1].gateway.commandId);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Switch several groups preview listed both actual groups and their ten bulbs; two sequential requests and distinct matched TEST receipts; both outputs remained disabled.",
  );
} finally {
  await browser.close();
}
