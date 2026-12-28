import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(
  new URL("../../stage2/Website/tests/package.json", import.meta.url),
)("playwright-core");
const base = "http://127.0.0.1:4384";
assert.equal(
  (await (await fetch(base + "/api/config")).json()).stage2_local_review,
  true,
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const auth = await page.request.post(base + "/api/auth/moderator-login", {
    headers: { Origin: base },
    data: {
      email: "moderator@candela.example",
      password: "CandelaReview!2026",
    },
  });
  assert.equal(auth.status(), 200);
  const live = await (
    await page.request.get(base + "/api/workspace/map")
  ).json();
  assert.ok(
    live.markers.length > 0 &&
      live.markers.every((m) => Array.isArray(m.controls)),
  );
  await page.goto(base + "/map");
  await page
    .locator(".map-directory")
    .getByText(/Sensed load/)
    .first()
    .waitFor();
  // Deterministically exercise the Leaflet marker presentation without changing any controller data.
  const labels = ["Scheduled OFF", "Active override ON", "Override pending"];
  const overlays = labels.map((status, i) => ({
    ...live.markers[0],
    device_id: "QA" + i,
    name: "Visual " + i,
    latitude: 17 + i,
    longitude: 79 + i,
    status,
    load: "ON",
    controls: [
      {
        relay: "RLY1",
        status,
        mode: status === "Override pending" ? null : "TEST",
        requestedState: "ON",
      },
    ],
  }));
  await page.route("**/api/workspace/map*", (r) =>
    r.fulfill({ json: { markers: overlays } }),
  );
  await page.reload();
  for (let i = 0; i < labels.length; i++) {
    const entry = page
      .locator(".map-directory a")
      .filter({ hasText: "Visual " + i });
    await entry
      .getByText("Visual " + i + " · " + labels[i], { exact: false })
      .waitFor();
    await entry.getByText(/Sensed load ON/).waitFor();
  }
  const colors = await page
    .locator(".leaflet-overlay-pane path")
    .evaluateAll((paths) => paths.map((p) => p.getAttribute("fill")));
  assert.equal(new Set(colors).size, 3);
  assert.deepEqual(errors, []);
  console.log(
    "Map passed: live route and sensor labels, plus three distinct Leaflet automation colours and directory states using local browser fixtures.",
  );
} finally {
  await browser.close();
}
