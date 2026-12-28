import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { translator } from "../src/locale.js";

const base = "http://127.0.0.1:4384",
  dist = fileURLToPath(new URL("../dist/", import.meta.url));
const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const config = await (await fetch(base + "/api/config")).json();
assert.equal(config.stage2_local_review, true);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const language of ["hi", "te"]) {
    const t = translator(language),
      context = await browser.newContext({
        viewport: { width: 390, height: 844 },
      });
    try {
      const login = await context.request.post(
        base + "/api/auth/moderator-login",
        {
          headers: { Origin: base },
          data: {
            email: "moderator@candela.example",
            password: "CandelaReview!2026",
          },
        },
      );
      assert.ok(login.ok());
      const get = async (url) => (await context.request.get(base + url)).json();
      const profile = await get("/api/auth/profile"),
        catalog = await get("/api/equipment");
      const group = catalog.groups.find(
        (g) => g.device_id === "HM201" && g.ct_key && !g.sensor_shared,
      );
      const endpoint =
        "/api/stage2/channels/" +
        [group.device_id, group.relay_key, group.ct_key]
          .map(encodeURIComponent)
          .join("/");
      const real = await get(endpoint + "/calibration");
      let snapshot = {
        ...real,
        session: null,
        reason: null,
        owned: true,
        canRestore: true,
        canCalibrate: true,
        group: { ...real.group, version: 123 },
        activeVersion: "v-current",
        versions: [
          { version: "v-current", completedAt: Date.now() },
          { version: "v-previous", completedAt: Date.now() - 60000 },
        ],
        profile: { referenceAmps: 1.32, completedAt: Date.now() },
      };
      let restore;
      await context.addInitScript(
        ({ language, id }) => {
          localStorage.setItem("lighting-language", language);
          localStorage.setItem("candela-tour-seen-" + id, "1");
        },
        { language, id: profile.user.id },
      );
      const page = await context.newPage(),
        errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route(base + "/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          local = url.pathname;
        if (local === endpoint + "/calibration" && req.method() === "GET")
          return route.fulfill({ json: snapshot });
        if (req.method() !== "GET" && local.startsWith("/api/")) {
          assert.equal(
            local,
            endpoint + "/restore",
            "Unexpected write during read-only review",
          );
          restore = req.postDataJSON();
          return route.fulfill({ status: 204 });
        }
        if (local.startsWith("/assets/") || req.isNavigationRequest()) {
          const rel = local.startsWith("/assets/")
            ? local.slice(1)
            : "index.html";
          return route.fulfill({
            body: await readFile(path.join(dist, rel)),
            contentType: rel.endsWith(".js")
              ? "application/javascript"
              : rel.endsWith(".css")
                ? "text/css"
                : "text/html",
          });
        }
        await route.continue();
      });
      page.setDefaultTimeout(9000);
      const btn = (name) =>
        page.getByRole("button", { name: t(name), exact: true });
      async function mobile() {
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          "Viewport overflow: " + language + " " + page.url(),
        );
      }
      await page.goto(base + "/controllers");
      await page
        .getByRole("heading", { name: t("Controllers"), exact: true })
        .waitFor();
      await page
        .getByRole("button", { name: "+ " + t("Add controller"), exact: true })
        .click();
      const dialog = page.getByRole("dialog");
      for (const key of [
        "Controller ID",
        "Controller name",
        "Supported relays",
        "Supported current sensors",
      ])
        await dialog.getByLabel(t(key), { exact: true }).waitFor();
      await dialog
        .getByLabel(
          t("I verified these channel counts against the controller hardware."),
        )
        .waitFor();
      await dialog
        .getByRole("button", { name: t("Save controller") })
        .waitFor();
      await mobile();
      await dialog
        .getByRole("button", { name: t("Cancel"), exact: true })
        .click();
      await page.goto(base + "/controllers?controller=" + group.device_id);
      await btn("Configure current sensors").click();
      await dialog
        .getByText(t("Use Edit on a relay card to assign its current sensor."))
        .waitFor();
      await dialog.press("Escape");
      const card = page
        .locator(".eq-group")
        .filter({
          has: page.getByRole("heading", { name: group.name, exact: true }),
        });
      await card.getByRole("button", { name: t("Edit"), exact: true }).click();
      await dialog.getByLabel(t("Current sensor"), { exact: true }).waitFor();
      await dialog
        .getByLabel(t("Group or street name"), { exact: true })
        .waitFor();
      await dialog.press("Escape");
      await mobile();
      await page.goto(base + "/calibration?guide=reference");
      const choices = page.locator(".fleet-fields select");
      async function select(i, value) {
        const field = choices.nth(i);
        await page.waitForFunction(
          (i) =>
            document
              .querySelectorAll(".fleet-fields select")
              [i]?.classList.contains("fleet-guide-target"),
          i,
        );
        await field.selectOption(String(value));
      }
      await select(0, group.location_id);
      await select(1, group.division_id);
      await select(2, group.device_id);
      await select(3, group.id);
      const reading = page.getByLabel(
        t("Enter the measured current when all connected lights are ON."),
        { exact: true },
      );
      await reading.waitFor();
      await page.waitForFunction(() =>
        document
          .querySelector("#calibration-reading")
          ?.classList.contains("fleet-guide-target"),
      );
      assert.ok(page.url().includes("guide=reference"));
      await btn("Done").click();
      await reading.fill("1320mA");
      assert.ok(await btn("Start Calibration").isEnabled());
      await btn("Start Calibration").click();
      await page.getByText(t("Confirm calibration"), {exact: true}).waitFor();
      assert.ok((await page.locator("[data-confirm-circuit]").innerText()).includes(group.device_id));
      assert.ok((await page.locator("[data-confirm-circuit]").innerText()).includes(group.relay_key));
      assert.ok((await page.locator("[data-confirm-circuit]").innerText()).includes("1.32 A"));
      assert.ok(await btn("Confirm and start").isEnabled());
      await btn("Back").click();
      assert.equal(await reading.inputValue(), "1320mA");
      await mobile();
      await btn("Change relay").click();
      await choices.nth(3).selectOption(String(group.id));
      await reading.waitFor();
      assert.equal(await reading.inputValue(), "");
      assert.ok(await btn("Start Calibration").isDisabled());
      await page
        .locator("summary")
        .filter({ hasText: t("Advanced Details") })
        .click();
      await page.getByLabel(t("Saved profiles")).selectOption("v-previous");
      page.once("dialog", (dlg) => dlg.accept());
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/restore")),
        btn("Restore profile").click(),
      ]);
      assert.deepEqual(restore, {
        version: "v-previous",
        expectedActiveVersion: "v-current",
        groupVersion: 123,
      });
      snapshot = {
        ...snapshot,
        reason: "Device offline. Reconnect the gateway and retry.",
      };
      await page.reload();
      await page.getByText(t(snapshot.reason), { exact: true }).waitFor();
      assert.equal(await btn("Start Calibration").isDisabled(), true);
      snapshot = {
        ...snapshot,
        reason: null,
        session: {
          id: "preview",
          status: "running",
          off: [],
          on: [],
          expect: "OFF",
          started: Date.now(),
        },
      };
      await page.reload();
      await btn("Stop Calibration").waitFor();
      await page
        .getByRole("progressbar", { name: t("Calibration progress") })
        .waitFor();
      await mobile();
      snapshot = {
        ...snapshot,
        session: { id: "preview", status: "review", off: [], on: [] },
      };
      await page.reload();
      await btn("Save calibration profile").waitFor();
      await btn("Discard result").waitFor();
      await mobile();
      assert.deepEqual(errors, []);
      console.log(
        "PASS " +
          language +
          ": controller setup, sensor and relay edit, cascading guided selection, whole-load consent, stale-input reset, offline reason, stop, save, version-checked restore and 390px layout.",
      );
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
