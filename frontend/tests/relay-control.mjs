import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://127.0.0.1:4384",
  channel = "/api/stage2/channels/HM201/RLY1/CT1";
assert.equal(
  (await (await fetch(base + "/api/config")).json()).stage2_local_review,
  true,
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext();
const page = await context.newPage(),
  other = await context.newPage();
const errors = [],
  commands = [];
for (const tab of [page, other]) {
  tab.on("pageerror", (e) => errors.push(e.message));
  tab.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/relay"))
      commands.push(r.url());
  });
}
const get = async (path) => {
  const res = await page.request.get(base + path);
  assert.equal(res.status(), 200);
  return res.json();
};
const wait = (text, tab = page) =>
  tab.getByText(text, { exact: true }).first().waitFor({ timeout: 100000 });
async function switchGroup(target) {
  const btn = page.getByRole("switch").first();
  assert.equal(
    await btn.getAttribute("aria-checked"),
    target === "ON" ? "false" : "true",
  );
  await btn.press("Space");
  const modal = page.getByRole("dialog", {
    name: "Switch 6 lights " + target + "?",
  });
  assert.equal(await modal.getByRole("listitem").count(), 6);
  await modal.getByRole("button", { name: "Confirm " + target }).click();
}
let simulation;
try {
  const login = await page.request.post(base + "/api/auth/moderator-login", {
    headers: { Origin: base },
    data: {
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    },
  });
  assert.equal(login.status(), 200);
  const snapshot = await get(channel + "/control");
  assert.equal(snapshot.simulated, true);
  const unaffected = "/api/stage2/channels/HM201/RLY2/CT2/control";
  const before = (await get(unaffected)).feedback.commandId;
  const [bulb] = snapshot.bulbs;
  assert.equal(snapshot.bulbs.length, 6);
  assert.equal(snapshot.calibrating, false);
  simulation = snapshot.simulationFault;
  await page.goto(base + "/bulbs/" + bulb.id + "/overview");
  await other.goto(base + "/gateways/HM201/RLY1/CT1");
  const btn = page.getByRole("switch").first();
  await btn.waitFor();
  await page.waitForFunction(() =>
    document.querySelector('[role="switch"]:enabled'),
  );
  await other.waitForFunction(() =>
    document.querySelector('[role="switch"]:enabled'),
  );
  assert.equal(
    commands.length,
    0,
    "Opening a bulb and gateway must be read-only",
  );
  await btn.click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(commands.length, 0);
  if ((await btn.getAttribute("aria-checked")) === "true") {
    await switchGroup("OFF");
    await wait("Group switched OFF");
  }
  const advanced = page.getByText("Advanced relay details", { exact: true });
  await advanced.click();
  const fault = page.getByLabel("Simulated load");
  await fault.selectOption("open");
  await page.waitForFunction(
    () =>
      document.querySelector(".light-control select")?.value === "open" &&
      !document.querySelector(".light-control select")?.disabled,
  );
  await switchGroup("ON");
  await wait("Light may not be working. Please check.");
  await wait("Light may not be working. Please check.", other);
  assert.equal((await get(channel + "/control")).feedback.observed, "OFF");
  // A successful ON acknowledgement still lets the operator explicitly turn the relay OFF after a failed lamp.
  await switchGroup("OFF");
  await wait("Group switched OFF");
  await fault.selectOption("normal");
  await switchGroup("ON");
  await wait("Group is ON");
  await wait("Group is ON", other);
  const on = (await get(channel + "/control")).feedback.amps;
  assert.ok(on > 0);
  await switchGroup("OFF");
  await wait("Group switched OFF");
  await wait("Group switched OFF", other);
  const off = (await get(channel + "/control")).feedback.amps;
  assert.ok(off >= 0 && off < on);
  assert.equal((await get(unaffected)).feedback.commandId, before);
  assert.ok(commands.every((u) => u === base + channel + "/relay"));
  assert.deepEqual(errors, []);
  console.log(
    "PASS: page opening and cancel sent no commands; actual six-light group confirmed, fault recovered, ON/OFF CT current",
    on,
    off,
    "A; bulb and gateway synchronized; other channel untouched.",
  );
} finally {
  if (simulation != null)
    await page.request.post(base + channel + "/simulation/fault", {
      headers: { Origin: base },
      data: { fault: simulation },
    });
  await browser.close();
}
