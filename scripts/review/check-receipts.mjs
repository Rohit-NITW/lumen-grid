// This check submits two TEST messages to the independent HM201 emulator receivers.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
if (
  process.env.GCLOUD_PROJECT !== "demo-candela-platform" ||
  process.env.STAGE2_LOCAL_REVIEW !== "true" ||
  process.env.FIREBASE_DATABASE_EMULATOR_HOST !== "127.0.0.1:9101" ||
  process.env.STAGE2_LIVE_COMMISSIONED !== "false"
)
  throw Error("Use only with the local review environment");
const base = "http://127.0.0.1:4384/api";
const config = await (await fetch(base + "/config")).json();
assert.equal(config.stage2_local_review, true);
const signed = await fetch(base + "/auth/moderator-login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    email: process.env.MODERATOR_EMAIL,
    password: process.env.MODERATOR_PASSWORD,
  }),
});
assert.equal(signed.status, 200);
const Cookie = signed.headers.get("set-cookie").split(";")[0];
const urls = [
  base + "/stage2/channels/HM201/RLY1/CT1",
  base + "/stage2/channels/HM201/RLY2/CT2",
];
async function status(index) {
  const result = await fetch(urls[index], { headers: { Cookie } });
  assert.equal(result.status, 200);
  const overview = await result.json();
  assert.equal(overview.gateway.mode, "TEST");
  assert.equal(overview.gateway.output, "DISABLED");
  assert.ok(overview.gateway.online);
  assert.ok(overview.capabilities.canSwitch);
  assert.equal(overview.capabilities.physical, false);
  if (overview.session?.status === "running")
    throw Error(
      "A calibration is running on this local fixture; finish it before this test.",
    );
  return overview;
}
for (const index of [0, 1]) {
  const [before, other] = await Promise.all([status(index), status(1 - index)]);
  const state = before.rows[0]?.state === "ON" ? "OFF" : "ON";
  const sent = await fetch(urls[index] + "/relay", {
    method: "POST",
    headers: { Cookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      state,
      expectedMode: "TEST",
      groupVersion: before.group.version,
      confirmAffected: true,
    }),
  });
  assert.equal(
    sent.status,
    201,
    "TEST submit " + urls[index] + " " + (sent.ok ? "" : await sent.text()),
  );
  const { commandId, mode } = await sent.json();
  assert.equal(mode, "TEST");
  const deadline = Date.now() + 45000;
  let acknowledged = false;
  while (Date.now() < deadline) {
    const data = await status(index);
    if (
      data.gateway.commandId === commandId &&
      data.gateway.ackResult === "TEST_RECEIVED"
    ) {
      assert.equal(data.gateway.commanded, state);
      const sample = data.rows[0];
      if (
        sample?.state === state &&
        sample.id !== before.rows[0]?.id &&
        sample.time >= data.gateway.ackAt
      ) {
        assert.equal(sample.output, "DISABLED");
        assert.ok(sample.timeKnown && typeof sample.rms === "number");
        const profile = data.profile;
        assert.ok(
          state === "ON"
            ? sample.rms >= profile.onThreshold
            : sample.rms <= profile.offThreshold,
        );
        if (profile.amperesPerCount == null) assert.equal(sample.amps, null);
        else {
          assert.equal(typeof sample.amps, "number");
          const boundary =
            Math.sqrt(
              Math.max(
                0,
                (state === "ON" ? profile.onThreshold : profile.offThreshold) **
                  2 -
                  profile.noise ** 2,
              ),
            ) * profile.amperesPerCount;
          assert.ok(
            state === "ON" ? sample.amps >= boundary : sample.amps <= boundary,
          );
        }
        acknowledged = true;
        break;
      }
    }
    await delay(400);
  }
  assert.ok(
    acknowledged,
    "Matching TEST receipt and fresh sensed waveform for " + urls[index],
  );
  assert.equal(
    (await status(1 - index)).gateway.commandId,
    other.gateway.commandId,
    "Other relay command must remain independent.",
  );
}
console.log(
  "PASS: two independent HM201 TEST requests, matched receipts and fresh state/current waveforms for both virtual lamps; both outputs stayed DISABLED.",
);
