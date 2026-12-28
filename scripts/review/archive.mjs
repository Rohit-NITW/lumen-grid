// A local-review fixture in the same retained-reading format as expired raw waveforms.
// Only the emulator gateway launcher imports this module. It never writes Firebase.
import { path } from "../../stage2/Backend/storage.mjs";
import { classify } from "../../stage2/Backend/signal.mjs";

const minute = 60000,
  day = 1440 * minute;
const boot = "00000001-ae004030";
const archiveId = (t) =>
  boot +
  "-" +
  Math.floor(t / minute)
    .toString(16)
    .padStart(8, "0");
const version = "review-reference-2026-01";

export function seedReviewArchive(store, device, index) {
  const channel = path(device);
  const profile = store.one(
    "SELECT body FROM profiles WHERE channel=? AND version=?",
    channel,
    version,
  );
  if (!profile) return;
  const settings = JSON.parse(profile.body);
  if (!settings.fixture || settings.source !== "synthetic-review-fixture")
    throw Error(
      "The demonstration archive requires a synthetic review profile.",
    );

  store.tx(() => {
    store.db.exec(
      "CREATE TABLE IF NOT EXISTS review_archive_progress(channel TEXT PRIMARY KEY, until_ms INTEGER NOT NULL)",
    );
    // Keep the last ten minutes for the actual emulator heartbeat and command feedback.
    const end = Math.floor((store.now() - 10 * minute) / minute) * minute;
    const last = store.one(
      "SELECT until_ms FROM review_archive_progress WHERE channel=?",
      channel,
    )?.until_ms;
    const first = Math.max(end - 30 * day, last ?? 0);
    if (first >= end) return;

    const existing = store.all(
      "SELECT time FROM telemetry WHERE channel=? AND time BETWEEN ? AND ? AND id NOT BETWEEN ? AND ? ORDER BY time",
      channel,
      first - 90000,
      end + 90000,
      boot + "-",
      boot + "-z",
    );
    // Classification uses the profile effective when the reading would have been acquired,
    // including intervening user calibrations and restores. Before the first change only
    // the original simulated reference is available in this historical demonstration.
    const changes = store.all(
      `SELECT h.changed,h.version,p.body FROM profile_changes h
       LEFT JOIN profiles p ON p.channel=h.channel AND p.version=h.version
       WHERE h.channel=? AND h.changed<? ORDER BY h.changed,h.rowid`,
      channel,
      end,
    );
    let effectiveVersion = version,
      effectiveProfile = settings,
      changeIndex = 0;
    const telemetry = store.db.prepare(
      "INSERT INTO telemetry(channel,id,time,rms,state,amps) VALUES(?,?,?,?,?,?)",
    );
    const capture = store.db.prepare(
      "INSERT INTO captures(channel,id,received,known,boot,watts,tariff,profile,output) VALUES(?,?,?,1,?,?,?,?, 'DISABLED')",
    );
    const interval = store.db.prepare(
      "INSERT INTO intervals(channel,id,time,kwh,cost) VALUES(?,?,?,?,?)",
    );
    let cursor = 0,
      previous = store.one(
        "SELECT state FROM telemetry WHERE channel=? AND id=? AND time=?",
        channel,
        archiveId(first - minute),
        first - minute,
      )?.state;
    for (let t = first; t < end; t += minute) {
      while (cursor < existing.length && existing[cursor].time < t - 90000)
        cursor++;
      // Keep a buffer around earlier fixture windows: never split or double count a stored interval.
      if (existing[cursor]?.time <= t + 90000) {
        previous = null;
        continue;
      }
      while (changes[changeIndex]?.changed <= t) {
        const change = changes[changeIndex++];
        effectiveVersion = change.version;
        effectiveProfile = change.body ? JSON.parse(change.body) : null;
      }
      const seq = Math.floor(t / minute);
      const id = archiveId(t);
      const localMinute = (t / minute + 330) % 1440;
      const dayOfRun = Math.floor(t / day);
      const offset = Math.round(14 * Math.sin(dayOfRun / 5 + index));
      const night = localMinute < 357 + offset || localMinute >= 1093 + offset;
      const rms = night
        ? settings.baseline * (1 + 0.017 * Math.sin(seq / 37 + index))
        : settings.noise + 0.05 * Math.sin(seq / 21);
      const sample = classify({ rms }, effectiveProfile, previous);
      telemetry.run(channel, id, t, rms, sample.state, sample.amps);
      capture.run(
        channel,
        id,
        t,
        boot,
        device.ratedWatts,
        device.tariff,
        effectiveVersion,
      );
      if (previous === "ON" || previous === "OFF") {
        const kwh = previous === "ON" ? device.ratedWatts / 60000 : 0;
        interval.run(channel, id, t, kwh, kwh * device.tariff);
      }
      previous = sample.state;
    }
    store.run(
      `INSERT INTO review_archive_progress VALUES(?,?)
      ON CONFLICT(channel) DO UPDATE SET until_ms=excluded.until_ms`,
      channel,
      end,
    );
  });
}
