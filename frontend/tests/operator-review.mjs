import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(new URL("../../stage2/Website/tests/package.json", import.meta.url))("playwright-core");
const origin = "http://127.0.0.1:4384";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const get = async path => {
    const res = await page.request.get(origin + "/api" + path);
    assert.ok(res.ok(), path + " · HTTP " + res.status());
    return res.json();
  };
  assert.equal((await get("/config")).stage2_local_review, true);
  const signed = await page.request.post(origin + "/api/auth/moderator-login", {
    headers: { Origin: origin },
    data: { email: "moderator@candela.example", password: "CandelaReview!2026" },
  });
  assert.ok(signed.ok());
  const light = (await get("/equipment/bulbs?limit=100")).rows.find(b => b.bulb_code === "LG001");
  assert.ok(light);
  const errors = [], commands = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/relay")) commands.push(request.url());
  });
  await page.goto(origin + "/bulbs/" + light.id + "/overview");
  const toggle = page.getByRole("switch", { name: light.bulb_name + " ON/OFF switch" });
  const ready = () => page.waitForFunction(() => {
    const control = document.querySelector('button[role="switch"]');
    return control && !control.disabled && ["ON", "OFF"].includes(control.dataset.state);
  });
  await ready();
  for (const [width, height] of [[1280,800],[390,844]]) {
    await page.setViewportSize({ width, height });
    const bounds = await toggle.boundingBox();
    assert(bounds && bounds.y >= 0 && bounds.y + bounds.height <= height);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.equal(commands.length, 0);
  const states = (await toggle.getAttribute("aria-checked")) === "true" ? ["OFF","ON","OFF"] : ["ON","OFF"];
  for (const target of states) {
    await toggle.focus();
    await toggle.press("Space");
    await page.getByText("Light is " + target, { exact: true }).waitFor({ timeout: 100000 });
    const { feedback } = await get("/stage2/LG001/control");
    assert.equal(feedback.phase, "confirmed");
    assert.equal(feedback.observed, target);
    assert.equal(feedback.ackResult, "TEST_RECEIVED");
    assert.ok(feedback.sampleAt >= feedback.ackAt);
    assert.ok(target === "ON" ? feedback.amps > 0.05 : feedback.amps < 0.03);
  }
  assert.equal(commands.length, states.length);
  assert.deepEqual(errors, []);
  console.log("LG001 switch is visible at both viewport sizes. Keyboard ON/OFF verified with matching receipts and fresh current.");
} finally {
  await browser.close();
}
