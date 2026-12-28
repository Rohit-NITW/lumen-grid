import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://127.0.0.1:4384";
const channel = { device: "HM201", relay: "RLY1", ct: "CT1" },
  path = Object.values(channel).join("/");
const endpoint = "/api/stage2/channels/" + path,
  neighbor = "/api/stage2/channels/HM201/RLY2/CT2";
assert.equal(
  (await (await fetch(base + "/api/config")).json()).stage2_local_review,
  true,
);
const browser = await chromium.launch({ channel: "chrome", headless: true }),
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
const page = await context.newPage(),
  other = await context.newPage(),
  startup = await context.newPage();
const errors = [],
  commands = [];
let original = null,
  paused = 0,
  changed = false;
for (const tab of [page, other, startup]) {
  tab.setDefaultTimeout(18000);
  tab.on("pageerror", (e) => errors.push(e.message));
  tab.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/relay"))
      commands.push(r.url());
  });
}
const get = async (url) => {
  const r = await page.request.get(base + url);
  assert.equal(r.status(), 200);
  return r.json();
};
const snapshot = () => get(endpoint + "/control");
const ui = (tab) =>
  tab
    .locator(".light-control")
    .filter({ has: tab.getByRole("switch") })
    .first();
const waitStatus = (tab, label) =>
  ui(tab)
    .locator(".light-control-status")
    .filter({ hasText: new RegExp("^" + label + "$") })
    .waitFor({ timeout: 100000 });
async function waitState(state) {
  const label = state === "ON" ? "Group is ON" : "Group switched OFF";
  await Promise.all([waitStatus(page, label), waitStatus(other, label)]);
  const s = await snapshot();
  assert.equal(s.feedback.phase, "confirmed");
  assert.equal(s.feedback.observed, state);
  assert.equal(s.feedback.ackResult, "TEST_RECEIVED");
  for (const tab of [page, other])
    assert.equal(
      await ui(tab).getByRole("switch").getAttribute("aria-checked"),
      String(state === "ON"),
    );
  return s.feedback.amps;
}
async function confirmSwitch(state, cancel = false) {
  const n = commands.length,
    sw = ui(page).getByRole("switch");
  await ui(page).locator('[role="switch"]:enabled').waitFor({timeout:30000});
  await sw.focus();
  await sw.press("Space");
  const modal = page.getByRole("dialog", {
    name: "Switch 6 lights " + state + "?",
  });
  await modal.waitFor();
  assert.equal(await modal.getByRole("listitem").count(), 6);
  if (cancel) {
    await modal.press("Escape");
    await modal.waitFor({ state: "hidden" });
    assert.equal(commands.length, n);
    return;
  }
  await modal
    .getByRole("button", { name: "Confirm " + state, exact: true })
    .click();
  changed = true;
}
async function waitOnline(expect, limit = 55000) {
  const until = Date.now() + limit;
  do {
    if ((await snapshot()).online === expect) return;
    await delay(1000);
  } while (Date.now() < until);
  throw Error("Virtual gateway did not reach online=" + expect);
}
try {
  const login = await page.request.post(base + "/api/auth/moderator-login", {
    headers: { Origin: base },
    data: {
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    },
  });
  assert.equal(login.status(), 200);
  const profile = await get("/api/auth/profile");
  await context.addInitScript(
    (id) => localStorage.setItem("candela-tour-seen-" + id, "1"),
    profile.user.id,
  );
  const before = await snapshot(),
    neighborBefore = await get(neighbor + "/control"),
    info = await get(endpoint);
  assert.equal(info.gateway.output, "DISABLED");
  assert.equal(info.capabilities.physical, false);
  assert.equal(before.mode, "TEST");
  assert.equal(before.calibrating, false);
  assert.equal(before.simulated, true);
  assert.equal(before.online, true);
  assert.equal(before.simulationFault, "normal");
  assert.equal(before.bulbs.length, 6);
  original = before.feedback.reported || before.feedback.observed;
  assert.ok(["ON", "OFF"].includes(original));
  const url = base + "/bulbs/" + before.bulbs[0].id + "/overview";
  await Promise.all([page.goto(url), other.goto(base + "/gateways/" + path)]);
  await Promise.all([
    ui(page).getByRole("switch").waitFor(),
    ui(other).getByRole("switch").waitFor(),
  ]);
  assert.equal(commands.length, 0);
  const target = original === "ON" ? "OFF" : "ON";
  await confirmSwitch(target, true);
  console.log("Verified keyboard cancel left the six-light circuit unchanged.");
  await confirmSwitch(target);
  const targetAmps = await waitState(target);
  console.log("Both pages confirmed",target,"at",targetAmps,"A.");
  await confirmSwitch(original);
  const restoredAmps = await waitState(original);
  assert.ok(
    (target === "ON" ? targetAmps : restoredAmps) >
      (target === "OFF" ? targetAmps : restoredAmps),
  );
  if (original === "ON") {
    await confirmSwitch("OFF");
    await waitState("OFF");
  }
  const off = await get(endpoint);
  assert.equal(off.load.estimatedFailed, null);
  assert.equal(off.load.estimatedOperating, null);
  assert.equal(off.gateway.output, "DISABLED");
  assert.equal(await ui(page).getAttribute("data-tone"), "off");
  assert.equal(
    await ui(page).locator(".light-control-icon").getAttribute("data-lit"),
    "false",
  );
  assert.equal(
    (await get(neighbor + "/control")).feedback.commandId,
    neighborBefore.feedback.commandId,
  );
  assert.ok(commands.every((url) => url === base + endpoint + "/relay"));
  console.log(
    "PASS shared six-bulb cancel/confirm, separate pages synchronized, OFF and ON current, grey OFF/no failed-bulb estimate; adjacent relay unchanged. Original state:",
    original,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "390px bulb page overflow",
  );
  assert.ok(await ui(page).getByRole("switch").getAttribute("aria-label"));
  await startup.route("**/api/config", (route) => route.abort(), { times: 1 });
  await startup.goto(url);
  await startup
    .getByRole("heading", { name: "Workspace unavailable" })
    .waitFor();
  await startup.getByRole("button", { name: "Retry", exact: true }).click();
  await ui(startup).getByRole("switch").waitFor();
  console.log(
    "PASS keyboard-operated shared relay control, 390px viewport, startup error and successful retry.",
  );
  const processes = execFileSync("ps", ["-axo", "pid=,command="], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  const targets = processes
    .map((line) =>
      line
        .trim()
        .match(
          /^(\d+)\s+\S*node\s+scripts\/review\/gateway\.mjs\s+HM201\/RLY1\/CT1$/,
        ),
    )
    .filter(Boolean);
  assert.equal(
    targets.length,
    1,
    "Expected exactly one local virtual HM201/RLY1 gateway",
  );
  const pid = Number(targets[0][1]);
  process.kill(pid, "SIGSTOP");
  paused = pid;
  try {
    await waitOnline(false);
    await Promise.all([
      waitStatus(page, "Device offline"),
      waitStatus(other, "Device offline"),
    ]);
    assert.equal(await ui(page).getByRole("switch").isDisabled(), true);
    await ui(page).getByRole("button", { name: "Retry connection" }).click();
    assert.equal((await get(neighbor + "/control")).online, true);
  } finally {
    process.kill(paused, "SIGCONT");
    paused = 0;
  }
  await waitOnline(true);
  await page.waitForFunction(
    () => !document.querySelector(".light-control [role=switch]")?.disabled,
    {},
    { timeout: 45000 },
  );
  assert.equal((await get(endpoint)).gateway.output, "DISABLED");
  assert.equal(
    (await get(neighbor + "/control")).feedback.commandId,
    neighborBefore.feedback.commandId,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS paused only the selected virtual gateway, observed both pages offline and switching disabled, adjacent channel online, resumed same process and verified recovery.",
  );
} finally {
  if (paused) process.kill(paused, "SIGCONT");
  try {
    if (original && changed) {
      await waitOnline(true);
      const now = await snapshot();
      if ((now.feedback.reported || now.feedback.observed) !== original) {
        await confirmSwitch(original);
        await waitState(original);
      }
      const final = await snapshot();
      assert.equal(final.feedback.observed, original);
      console.log(
        "Restored",
        path,
        "to",
        original,
        "with the virtual gateway online.",
      );
    }
  } finally {
    await browser.close();
  }
}
