// Read-only smoke test for the isolated complete-portal review.
import assert from "node:assert/strict";
import { join } from "node:path";
import { campus, fleet, inventory, channelName } from "./fleet.mjs";
import { readFile } from "node:fs/promises";
const portal = "http://127.0.0.1:4384";
const api = portal + "/api";
const first = fleet.find(c => c.legacyFeed);
const primary = "/stage2/channels/" + channelName(first);
const emulator = "http://127.0.0.1:9101/";
if (
  process.env.STAGE2_LOCAL_REVIEW !== "true" ||
  process.env.PORT !== "4384" ||
  process.env.GOOGLE_CLOUD_PROJECT !== "demo-candela-platform"
) {
  throw Error(
    "Source scripts/review/env.sh in the review project before running this test.",
  );
}
async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  assert.ok(res.ok, "GET " + url + " returned " + res.status);
  return res.json();
}
async function login(moderator) {
  const key = moderator ? "MODERATOR" : "ADMIN";
  const endpoint = moderator ? "/moderator-login" : "/login";
  const response = await fetch(api + "/auth" + endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: portal },
    body: JSON.stringify({
      email: process.env[key + "_EMAIL"],
      password: process.env[key + "_PASSWORD"],
    }),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200, key + " sign in");
  assert.equal((await response.json()).user.role, key);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("candela_session="));
  return { Cookie: cookie };
}
const ruleUrl = emulator + ".settings/rules.json?ns=demo-candela-platform";
assert.deepEqual(
  await getJson(ruleUrl, { Authorization: "Bearer owner" }),
  JSON.parse(
    await readFile(join(process.env.REVIEW_DATA, "rules.json"), "utf8"),
  ),
  "exact channel-specific generated review rules must be installed on the review namespace",
);
const anonymous = await fetch(
  emulator + "relayStage1/" + first.device + "/" + first.relay + "/health.json?ns=demo-candela-platform",
);
assert.ok(
  [401, 403].includes(anonymous.status),
  "anonymous heartbeat read denied",
);
const [moderator, admin] = await Promise.all([login(true), login(false)]);
const health = await getJson(api + "/config", moderator);
assert.equal(health.stage2_local_review, true);
assert.equal(health.stage2_enabled, true);

const [locations, gateway, readOnly, missingFeed] = await Promise.all([
  getJson(api + "/locations", moderator),
  getJson(api + primary, moderator),
  getJson(api + primary, admin),
  getJson(emulator + "devices/LG003/readings.json?ns=demo-candela-platform", {
    Authorization: "Bearer owner",
  }),
]);
assert.equal(missingFeed, null, "LG003 emulator feed must be absent");
assert.equal(gateway.gateway.online, true);
assert.equal(gateway.gateway.mode, "TEST");
assert.equal(gateway.gateway.output, "DISABLED");
assert.equal(gateway.capabilities.canOperate, true);
assert.equal(readOnly.capabilities.canOperate, false);
assert.ok(gateway.versions.length >= 2);
assert.ok(gateway.energy.kwh > 0 && gateway.energy.cost > 0);
const nitw = locations.data.find((row) => row.name === campus);
assert.ok(nitw, "Original campus inventory");
const divisions = await getJson(
  api + "/locations/" + nitw.id + "/divisions",
  admin,
);
const block = divisions.data.find((row) => row.name === "Administrative Block");
assert.ok(block, "Administrative Block");
const list = await getJson(api + "/divisions/" + block.id + "/bulbs/30", admin);
const seeded = list.data.find((row) => row.bulb_code === "LG001");
const missing = list.data.find((row) => row.bulb_code === "LG003");
assert.ok(seeded?.units_consumed > 0 && seeded?.total_cost > 0);
assert.ok(missing, "missing feed bulb still listed");
for (const key of ["last_updated", "units_consumed", "total_cost", "reading"])
  assert.equal(missing[key], null, "LG003 " + key);
const [status, history] = await Promise.all([
  getJson(api + "/bulbs/" + seeded.id + "/status", admin),
  getJson(api + primary + "/history", admin),
]);
assert.ok(
  ["ON", "OFF"].includes(status.latest?.status),
  "legacy exact-ID sync",
);
assert.ok(
  history.rows.length >= 2 && history.nextCursor,
  "paginated waveform history",
);
console.log(
  "PASS: separate logins, gateway permissions, inhibited TEST heartbeat, profiles, legacy LG001 sync, history, kWh/cost, and missing LG003 readings.",
);

const configured = new Set(health.stage2_channels.map(channelName));
for (const channel of fleet) assert.ok(configured.has(channelName(channel)), channelName(channel));
const unmapped = inventory.find(group => group.ct === null);
assert.ok(!health.stage2_channels.some(c => c.device === unmapped.device && c.relay === unmapped.relay));

for (const c of fleet.filter(c => c !== first)) {
  const g = await getJson(
    api + "/stage2/channels/" + channelName(c),
    moderator,
  );
  assert.equal(g.gateway.mode, "TEST");
  assert.equal(g.gateway.output, "DISABLED");
  assert.ok(g.gateway.online, "online " + channelName(c));
  assert.ok(g.versions.length >= 2);
  assert.ok(g.energy.kwh > 0, "historical energy " + channelName(c));
}
console.log(
  `PASS: ${fleet.length} scoped channels on ${new Set(fleet.map(c => c.device)).size} controllers report TEST telemetry and historical energy.`,
);
