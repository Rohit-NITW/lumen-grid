import { calendar, dayAt, instant } from "./automation-time.js";
import { siteFor, correctionsFor } from "./automation.js";

const cache = new Map();
export async function daylightFor(locationId, at, now) {
  if (!locationId || !Number.isSafeInteger(at)) return null;
  let entry = cache.get(locationId);
  if (!entry || entry.until < now) {
    entry = {
      until: now + 60000,
      settings: Promise.all([siteFor(locationId), correctionsFor(locationId)]),
    };
    cache.set(locationId, entry);
  }
  try {
    const [site, corrections] = await entry.settings;
    if (site.latitude == null || site.longitude == null) return null;
    const day = dayAt(at, site.timezone);
    if (entry.day !== day) {
      const [sun] = calendar(day, 1, site, corrections);
      entry.sunrise =
        sun.sunrise == null ? null : instant(day, sun.sunrise, site.timezone);
      entry.sunset =
        sun.sunset == null ? null : instant(day, sun.sunset, site.timezone);
      entry.day = day;
    }
    if (entry.sunrise == null || entry.sunset == null) return null;
    return at >= entry.sunrise + 15 * 60000 && at < entry.sunset - 15 * 60000;
  } catch {
    cache.delete(locationId);
    return null;
  }
}

export function observedSwitchCount(store, key, now, simulated, session) {
  // Calibration deliberately switches the circuit. Start a new observation window after its last cycle.
  const from = Math.max(now - 600000, session?.finishedAt || 0);
  if (session?.status === "running") return null;
  const rows = store.all(
    `SELECT t.time,c.boot,c.output,m.intended FROM telemetry t JOIN captures c USING(channel,id)
    LEFT JOIN circuit_meter_samples m USING(channel,id) WHERE t.channel=? AND t.time>=? AND t.time<=?
    AND c.known=1 ORDER BY t.time,t.id`,
    key,
    from,
    now,
  );
  let previous,
    previousBoot,
    switches = 0,
    observations = 0;
  for (const row of rows) {
    const state = simulated ? row.intended : row.output;
    if (!["ON", "OFF"].includes(state) || !row.boot) {
      previous = null;
      continue;
    }
    if (previous && row.boot === previousBoot && previous !== state) switches++;
    previous = state;
    previousBoot = row.boot;
    observations++;
  }
  return observations >= 2 ? switches : null;
}
