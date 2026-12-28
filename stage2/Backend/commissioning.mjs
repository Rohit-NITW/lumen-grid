// The strings in the closed allowlists are exact device/relay/CT identities.
function listed(csv, key) {
  return (
    typeof csv === "string" &&
    csv.split(",").some((entry) => entry.trim() === key)
  );
}
export function physicalPermission(env, channel, operation = "manual") {
  const { device, relay, ct } = channel;
  if (
    ![device, relay, ct].every(
      (value) =>
        typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value),
    )
  )
    return false;
  if (
    env.STAGE2_LIVE_COMMISSIONED !== "true" ||
    env.STAGE2_LOCAL_REVIEW === "true" ||
    env.DEMO_MODE === "true" ||
    env.FIREBASE_DATABASE_EMULATOR_HOST ||
    env.FIREBASE_AUTH_EMULATOR_HOST
  )
    return false;
  const key = [device, relay, ct].join("/");
  if (!listed(env.STAGE2_LIVE_CHANNELS, key)) return false;
  if (operation === "automatic")
    return listed(env.STAGE2_AUTO_CALIBRATION_CHANNELS, key);
  if (operation === "schedule")
    return listed(env.AUTOMATION_LIVE_CHANNELS, device + "/" + relay);
  return operation === "manual";
}
// Injectable only via the local test runner. The literal demo namespace has no deployed resources.
export function isolatedRelayFixture(env) {
  const local = (host) => /^127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(host || "");
  return (
    env.GOOGLE_CLOUD_PROJECT === "demo-lumengrid-relay" &&
    env.FIREBASE_DATABASE_URL ===
      "https://demo-lumengrid-relay.firebaseio.com" &&
    local(env.FIREBASE_DATABASE_EMULATOR_HOST) &&
    local(env.FIREBASE_AUTH_EMULATOR_HOST)
  );
}
