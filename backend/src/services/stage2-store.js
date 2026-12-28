// The overview can read its selected CT source without loading the optional runtime.
let activeStorage = null;
export function getStage2Storage() {
  return activeStorage;
}
export function setStage2Storage(storage) {
  activeStorage = storage;
}

export function localStage2Review(env) {
  if (env.STAGE2_LOCAL_REVIEW !== "true") return false;
  const project = env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT;
  if (
    env.NODE_ENV === "production" ||
    env.STAGE2_ENABLED !== "true" ||
    env.HOST !== "127.0.0.1" ||
    !/^demo-[a-z0-9-]+$/.test(project || "") ||
    ![
      env.FIREBASE_AUTH_EMULATOR_HOST,
      env.FIREBASE_DATABASE_EMULATOR_HOST,
    ].every((host) => /^127\.0\.0\.1:[0-9]+$/.test(host || ""))
  ) {
    throw Error(
      "Local Stage 2 review requires a development server and two Firebase emulators on loopback in a demo project.",
    );
  }
  return true;
}
