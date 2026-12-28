import { JWT } from "google-auth-library";
import { QueryTypes } from "sequelize";
import { sequelize } from "../models/index.js";
import { setTimeout as delay } from "node:timers/promises";

function measurement(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

// Firmware appends one object per push key and timestamps it in Unix milliseconds.
export function normalizeReading(record, deviceId, key = "") {
  if (!record || record.deviceId !== deviceId) return null;
  const match = /^(s19c-[0-9a-f]{8})-(\d+)$/i.exec(key);
  const structured =
    /^s19c-/i.test(key) ||
    "eventSequence" in record ||
    "eventTimestamp" in record;
  const knownTime =
    record.eventTimeKnown === true &&
    Number.isSafeInteger(record.eventTimestamp) &&
    record.eventTimestamp > 0 &&
    record.eventTimestamp < 253402300800000;
  const ms =
    structured && knownTime
      ? record.eventTimestamp
      : measurement(record.timestamp);
  const date = ms === null ? null : new Date(ms);
  return {
    ...(structured && {
      event: {
        session: match?.[1].toLowerCase() ?? null,
        sequence:
          match &&
          Number.isSafeInteger(record.eventSequence) &&
          record.eventSequence > 0 &&
          record.eventSequence === Number(match[2])
            ? record.eventSequence
            : null,
        uptime: Number.isSafeInteger(record.sampleUptimeMs)
          ? measurement(record.sampleUptimeMs)
          : null,
        previous: record.previousStatus,
        knownTime,
      },
    }),
    status: ["ON", "OFF"].includes(record.status) ? record.status : null,
    amps: measurement(record.current),
    recorded_at:
      date && Number.isFinite(date.getTime()) ? date.toISOString() : null,
    simulated: typeof record.simulated === "boolean" ? record.simulated : null,
    meter: measurement(record.cumulative_kwh),
    interval_kwh: measurement(record.interval_kwh),
    volts: measurement(record.voltage),
    watts: measurement(record.power_w),
  };
}

export function firebaseReader() {
  const url = new URL(process.env.FIREBASE_DATABASE_URL);
  if (
    process.env.STAGE2_LOCAL_REVIEW === "true" &&
    process.env.NODE_ENV !== "production"
  ) {
    const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
    const project = process.env.GCLOUD_PROJECT;
    if (
      !/^127\.0\.0\.1:\d+$/.test(host || "") ||
      !/^demo-[a-z0-9-]+$/.test(project || "") ||
      url.protocol !== "http:" ||
      url.host !== host ||
      url.searchParams.get("ns") !== project
    ) {
      throw new Error(
        "The local review reader requires the matching loopback emulator and demo namespace.",
      );
    }
    return async (code, query) => {
      if (/[.#$\[\]/\x00-\x1f\x7f]/.test(code)) return null;
      const endpoint = new URL(
        `/devices/${encodeURIComponent(code)}/readings.json`,
        url,
      );
      endpoint.searchParams.set("ns", project);
      for (const [name, value] of Object.entries(query))
        endpoint.searchParams.set(name, JSON.stringify(value));
      const response = await fetch(endpoint, {
        headers: { Authorization: "Bearer owner" },
        signal: AbortSignal.timeout(8000),
        redirect: "error",
      });
      if (!response.ok)
        throw Object.assign(
          new Error(`Emulator read failed (HTTP ${response.status})`),
          { httpStatus: response.status },
        );
      return response.json();
    };
  }
  if (
    url.protocol !== "https:" ||
    !/\.(firebaseio\.com|firebasedatabase\.app)$/.test(url.hostname)
  )
    throw new Error(
      "Set FIREBASE_DATABASE_URL to your HTTPS Realtime Database URL.",
    );
  const key = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "null");
  if (!key?.client_email || !key?.private_key)
    throw new Error(
      "Set FIREBASE_SERVICE_ACCOUNT_JSON to the Firebase reader service account JSON.",
    );
  const client = new JWT({
    email: key.client_email,
    key: key.private_key,
    scopes: [
      "https://www.googleapis.com/auth/firebase.database",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
  });
  return async (code, query) => {
    // Legacy inventory can have IDs that are invalid Firebase keys.
    if (/[.#$\[\]/\x00-\x1f\x7f]/.test(code)) return null;
    const endpoint = new URL(
      `/devices/${encodeURIComponent(code)}/readings.json`,
      url,
    );
    for (const [name, value] of Object.entries(query))
      endpoint.searchParams.set(name, JSON.stringify(value));
    const headers = await client.getRequestHeaders();
    const response = await fetch(endpoint, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok)
      throw Object.assign(
        new Error(`Firebase read failed (HTTP ${response.status})`),
        { httpStatus: response.status },
      );
    return response.json();
  };
}

export async function syncBulb(bulb, read) {
  const { id } = bulb;
  const code =
    bulb.hardware_id === undefined ? bulb.bulb_code : bulb.hardware_id;
  if (!code) return;
  const snapshot = await read(code, {});
  const { samples, latest } = readings(snapshot, code);
  return saveReadings(id, samples, latest, null);
}
function newest(a, b) {
  if (!a) return b;
  if (!b) return a;
  return b.recorded_at >= a.recorded_at ? b : a;
}
function readings(snapshot, code) {
  const samples = new Map();
  let latest = null;
  for (const [key, record] of Object.entries(snapshot || {})) {
    if (!record || typeof record !== "object" || Array.isArray(record))
      continue;
    const reading = normalizeReading(record, code, key);
    if (reading?.recorded_at) {
      samples.set(key, reading);
      latest = newest(latest, reading);
    }
  }
  return { samples, latest };
}
function keyOrder(a, b) {
  const asInteger = (k) =>
    /^-?0*\d{1,10}$/.test(k) &&
    Number(k) >= -2147483648 &&
    Number(k) <= 2147483647
      ? Number(k)
      : null;
  const x = asInteger(a),
    y = asInteger(b);
  if (x != null || y != null)
    return x == null ? 1 : y == null ? -1 : x - y || a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}
export async function syncBulbPage(bulb, read, now = Date.now()) {
  const code = bulb.hardware_id;
  if (!code) return;
  let state = {};
  try {
    const parsed = JSON.parse(bulb.cursor_key || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      state = parsed;
  } catch {
    /* A plain legacy key starts a new sweep. */
  }
  let tail;
  if (!(state.retryIndex > now)) {
    try {
      tail = await read(code, { orderBy: "timestamp", limitToLast: 8 });
    } catch (e) {
      if (e.httpStatus !== 400) throw e;
      state.retryIndex = now + 3600000;
    }
  }
  if (tail === undefined)
    tail = await read(code, { orderBy: "$key", limitToLast: 8 });
  if (!tail || !Object.values(tail).some((value) => value !== null)) {
    // A missing feed clears the displayed sample immediately. Keep the index
    // cooldown across empty polls until Firebase can serve a timestamp query.
    return saveReadings(
      bulb.id,
      new Map(),
      null,
      state.retryIndex > now
        ? JSON.stringify({ retryIndex: state.retryIndex })
        : null,
    );
  }
  let snapshot = tail,
    latest = newest(bulb.latest, readings(tail, code).latest);
  if (!state.nextSweep || state.nextSweep <= now) {
    const count = 250;
    const page =
      (await read(code, {
        orderBy: "$key",
        ...(state.after ? { startAt: state.after } : {}),
        limitToFirst: count + 1,
      })) || {};
    // REST can serialize integer keys as an array with explicit null gaps.
    // Only children that exist count toward Firebase's page boundary.
    const keys = Object.keys(page)
      .filter((key) => page[key] !== null)
      .sort(keyOrder);
    snapshot = { ...page, ...tail };
    const best = newest(state.best, readings(snapshot, code).latest);
    if (keys.length <= count) {
      latest = best;
      state = { nextSweep: now + 300000, retryIndex: state.retryIndex };
    } else {
      state = { after: keys.at(-1), best, retryIndex: state.retryIndex };
      latest = newest(latest, best);
    }
  }
  return saveReadings(
    bulb.id,
    readings(snapshot, code).samples,
    latest,
    JSON.stringify(state),
  );
}
async function saveReadings(id, samples, latest, cursor) {
  await sequelize.transaction(async (transaction) => {
    if (samples.size) {
      const records = [...samples].map(([sample_key, r]) => ({
        sample_key,
        reading_timestamp: r.recorded_at,
        meter: r.meter,
        interval_kwh: r.interval_kwh,
        reading: r,
      }));
      await sequelize.query(
        `INSERT INTO firebase_samples (bulb_id, sample_key, reading_timestamp, meter, interval_kwh, reading)
        SELECT $1, r.* FROM jsonb_to_recordset($2::jsonb) AS r(sample_key text, reading_timestamp timestamptz, meter numeric, interval_kwh numeric, reading jsonb)
        ON CONFLICT (bulb_id, sample_key) DO UPDATE SET reading_timestamp=EXCLUDED.reading_timestamp,
        meter=EXCLUDED.meter, interval_kwh=EXCLUDED.interval_kwh, reading=EXCLUDED.reading
        WHERE firebase_samples.reading IS DISTINCT FROM EXCLUDED.reading`,
        { bind: [id, JSON.stringify(records)], transaction },
      );
    }
    await sequelize.query(
      `INSERT INTO firebase_devices (bulb_id, latest, cursor_key, checked_at, available)
      VALUES ($1, $2::jsonb, $3, now(), true) ON CONFLICT (bulb_id) DO UPDATE SET
      latest=EXCLUDED.latest, cursor_key=EXCLUDED.cursor_key, checked_at=now(), available=true`,
      { bind: [id, latest && JSON.stringify(latest), cursor], transaction },
    );
  });
}
export function startFirebaseSync() {
  const read = firebaseReader();
  const controller = new AbortController();
  const run = async () => {
    while (!controller.signal.aborted) {
      try {
        const bulbs = await sequelize.query(
          `SELECT b.id,b.bulb_code,b.hardware_id,d.cursor_key,d.latest FROM bulbs b
          LEFT JOIN firebase_devices d ON b.id=d.bulb_id WHERE b.is_active AND b.hardware_id IS NOT NULL ORDER BY b.id`,
          { type: QueryTypes.SELECT },
        );
        for (
          let i = 0;
          i < bulbs.length && !controller.signal.aborted;
          i += 4
        ) {
          await Promise.all(
            bulbs.slice(i, i + 4).map(async (bulb) => {
              try {
                await syncBulbPage(bulb, read);
              } catch (error) {
                console.warn(
                  "Firebase read unavailable for",
                  bulb.bulb_code,
                  error.response?.status || error.code || error.name,
                );
                await sequelize.query(
                  `INSERT INTO firebase_devices (bulb_id, checked_at, available)
                VALUES ($1, now(), false) ON CONFLICT (bulb_id) DO UPDATE SET checked_at=now(), available=false`,
                  { bind: [bulb.id] },
                );
              }
            }),
          );
        }
      } catch (e) {
        console.error("Firebase synchronization failed:", e.name);
      }
      await delay(15000, null, { signal: controller.signal }).catch(() => {});
    }
  };
  const done = run();
  return async () => {
    controller.abort();
    await done;
  };
}
