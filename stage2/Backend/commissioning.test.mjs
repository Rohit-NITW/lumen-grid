import assert from "node:assert/strict";
import test from "node:test";
import { physicalPermission, isolatedRelayFixture } from "./commissioning.mjs";
const c = { device: "LG001", relay: "RLY1", ct: "CT1" };
const complete = {
  STAGE2_LIVE_COMMISSIONED: "true",
  STAGE2_LIVE_CHANNELS: "LG001/RLY1/CT1",
  STAGE2_AUTO_CALIBRATION_CHANNELS: "LG001/RLY1/CT1",
  AUTOMATION_LIVE_CHANNELS: "LG001/RLY1",
};
test("one exact channel needs independent approvals for the three physical operations", () => {
  for (const op of ["manual", "automatic", "schedule"]) {
    assert.equal(physicalPermission({}, c, op), false);
    assert.equal(
      physicalPermission(
        { ...complete, STAGE2_LIVE_COMMISSIONED: "false" },
        c,
        op,
      ),
      false,
    );
    assert.equal(
      physicalPermission({ ...complete, STAGE2_LIVE_CHANNELS: "" }, c, op),
      false,
    );
    for (const field of ["relay", "device", "ct"])
      assert.equal(
        physicalPermission(complete, { ...c, [field]: c[field] + "2" }, op),
        false,
      );
    for (const local of [
      { DEMO_MODE: "true" },
      { STAGE2_LOCAL_REVIEW: "true" },
      { FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1:9000" },
      { FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099" },
    ]) {
      assert.equal(physicalPermission({ ...complete, ...local }, c, op), false);
    }
    assert.equal(physicalPermission(complete, c, op), true);
  }
  assert.equal(
    physicalPermission(
      { ...complete, STAGE2_AUTO_CALIBRATION_CHANNELS: "" },
      c,
      "automatic",
    ),
    false,
  );
  assert.equal(
    physicalPermission(
      { ...complete, AUTOMATION_LIVE_CHANNELS: "" },
      c,
      "schedule",
    ),
    false,
  );
  assert.equal(physicalPermission(complete, c, "invalid"), false);
});
test("virtual LIVE receipt harness requires two loopback emulators and the exact demo namespace", () => {
  const e = {
    GOOGLE_CLOUD_PROJECT: "demo-lumengrid-relay",
    FIREBASE_DATABASE_URL: "https://demo-lumengrid-relay.firebaseio.com",
    FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1:9630",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9631",
  };
  assert.equal(isolatedRelayFixture(e), true);
  for (const key of Object.keys(e))
    assert.equal(
      isolatedRelayFixture({ ...e, [key]: "other.example.com" }),
      false,
    );
});

test("a 64-character identifier still requires its literal enrolled triple", () => {
  const c = { device: "D".repeat(64), relay: "CHANNEL", ct: "SENSOR" };
  const exact = [c.device, c.relay, c.ct].join("/");
  assert.equal(
    physicalPermission(
      { STAGE2_LIVE_COMMISSIONED: "true", STAGE2_LIVE_CHANNELS: exact },
      c,
    ),
    true,
  );
  assert.equal(
    physicalPermission(
      {
        STAGE2_LIVE_COMMISSIONED: "true",
        STAGE2_LIVE_CHANNELS: exact.slice(1),
      },
      c,
    ),
    false,
  );
  assert.equal(
    physicalPermission(
      { STAGE2_LIVE_COMMISSIONED: "true", STAGE2_LIVE_CHANNELS: exact },
      c,
      "automatic",
    ),
    false,
  );
});
