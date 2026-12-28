import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const require = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
);
const { chromium } = require("playwright-core");
const base = "http://127.0.0.1:4384";
const output = process.env.REVIEW_SCREENSHOT_DIRECTORY;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    }),
    errors = [],
    operations = [];
  page.setDefaultTimeout(45000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      /\/(relay|start|restore|action|overrides)$/.test(r.url())
    )
      operations.push(r.url());
  });
  const login = await page.request.post(base + "/api/auth/moderator-login", {
    headers: { Origin: base },
    data: {
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    },
  });
  assert.ok(login.ok());
  const { user } = await login.json();
  await page.addInitScript(
    (id) => localStorage.setItem("candela-tour-seen-" + id, "1"),
    user.id,
  );
  const capture = async (locator, name) => {
    if (output)
      await locator.screenshot({ path: output + "/" + name + ".png" });
  };
  await page.goto(base + "/");
  const nav = page.locator(".sidebar nav a");
  await nav.first().waitFor();
  assert.deepEqual(
    (await nav.allTextContents()).map((s) => s.trim()),
    [
      "Home",
      "My Lights",
      "Controllers",
      "Calibration",
      "Automation",
      "Electricity Usage",
      "Alerts",
      "Maintenance",
      "Reports",
      "Settings",
      "Help",
    ],
  );
  const installed = page.getByRole("button", { name: /Installed lights/ });
  await installed.waitFor();
  await capture(page.locator(".field-metrics"), "dashboard");
  await installed.click();
  await page.locator(".field-results li").first().waitFor();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Close/i })
    .first()
    .click();
  await page.goto(base + "/maintenance");
  const jobs = await (
    await page.request.get(base + "/api/field/tickets?status=all")
  ).json();
  const target =
    jobs.rows.find((r) => r.message.includes("earlier inspection")) ||
    jobs.rows[0];
  assert.ok(target, "seeded simulation ticket expected");
  await page.goto(base + "/maintenance?ticket=" + target.id);
  await page
    .getByRole("dialog")
    .getByRole("heading", { name: target.message })
    .waitFor();
  await capture(page.getByRole("dialog"), "maintenance");
  await page.getByText("Photos and work history", { exact: true }).click();
  await page.getByRole("dialog").getByRole("list").waitFor();
  await page.goto(base + "/automation");
  const data = await (await page.request.get(base + "/api/equipment")).json();
  const circuit = data.groups.find((g) => g.device_id === "SIM001");
  await page.getByLabel("Apply at").selectOption("circuit");
  await page.getByLabel("Choose equipment").selectOption(String(circuit.id));
  await page.getByRole("button", { name: "Preview seven days" }).click();
  await page.locator(".au table tbody tr").nth(6).waitFor();
  await capture(
    page.locator(".au-card").filter({ has: page.locator("table") }),
    "solar",
  );
  await page.goto(base + "/map");
  await page.getByRole("button", { name: "Set equipment position" }).click();
  await page.getByLabel("Choose equipment").waitFor();
  const coords = await (
    await page.request.get(base + "/api/field/pins")
  ).json();
  assert.ok(
    ["pole", "controller", "circuit"].every((k) =>
      coords.markers.some((m) => m.kind === k),
    ),
  );
  await page.goto(
    base + "/reports?window=24h&device_id=SIM001&group_id=" + circuit.id,
  );
  await page.locator(".recharts-wrapper").first().waitFor();
  await capture(page.locator(".recharts-wrapper").first(), "report");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [
    "/",
    "/maintenance",
    "/automation",
    "/reports?device_id=SIM001&window=24h",
    "/manage-bulbs",
  ]) {
    await page.goto(base + path);
    await page.locator("h1,h2").first().waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "mobile overflow " + path,
    );
  }
  await page.goto(base + "/help");
  await page.locator(".fleet-help-grid article").nth(17).waitFor();
  assert.equal(await page.locator(".fleet-help-grid article").count(), 18);
  assert.deepEqual(errors, []);
  assert.deepEqual(operations, []);
  console.log(
    "PASS desktop and mobile field portal: navigation, dashboard drill-down, historical repair, seven solar nights, three map marker types, circuit report, 18 guides and command-free navigation.",
  );
} finally {
  await browser.close();
}
