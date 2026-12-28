import { aggregateCircuits } from "./electrical-buckets.mjs";
import { clientError, path } from "./storage.mjs";
const day = 86400000,
  ist = 19800000;
const spans = {
  live: 300000,
  "5m": 300000,
  "15m": 900000,
  "30m": 1800000,
  "1h": 3600000,
  "6h": 21600000,
  "12h": 43200000,
  "24h": day,
};
export function reportingRange(query, now = Date.now()) {
  const key = query.window || (query.days ? query.days + "d" : "7d");
  const midnight = Math.floor((now + ist) / day) * day - ist;
  let start,
    end = now;
  if (query.from !== undefined || query.to !== undefined) {
    if (![query.from, query.to].every((x) => /^\d{1,15}$/.test(String(x))))
      throw clientError("Enter the start and end of the period.");
    start = Number(query.from);
    end = Math.min(Number(query.to), now);
  } else if (Object.hasOwn(spans, key)) start = now - spans[key];
  else if (key === "today") start = midnight;
  else if (key === "yesterday") {
    start = midnight - day;
    end = midnight;
  } else if (key === "7d" || key === "30d")
    start = midnight - (Number(key.slice(0, -1)) - 1) * day;
  else if (["month", "lastmonth", "year"].includes(key)) {
    const date = new Date(now + ist),
      y = date.getUTCFullYear(),
      m = date.getUTCMonth();
    start =
      Date.UTC(y, key === "year" ? 0 : key === "lastmonth" ? m - 1 : m, 1) -
      ist;
    if (key === "lastmonth") end = Date.UTC(y, m, 1) - ist;
  } else throw clientError("Unknown report period.");
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    end <= start ||
    end - start > 367 * day
  )
    throw clientError("Select a period between one millisecond and one year.");
  const span = end - start;
  const step =
    span > 2 * day
      ? day
      : span > 6 * 3600000
        ? 3600000
        : span > 3600000
          ? 300000
          : span > 900000
            ? 60000
            : 10000;
  return { start, end, step };
}
export function electricalHistory(store, key, range) {
  const [device_id,relay_key,ct_key]=key.split("/");
  const {rows,totals}=aggregateCircuits(store,[{device_id,relay_key,ct_key}],range);
  return {...range,rows,totals};
}
export function mountElectricalHistory(router, base, store) {
  router.get(base + "/electrical", (req, res) => {
    const range = reportingRange(req.query, store.now());
    const k = path(req.channel),
      result = electricalHistory(store, k, range);
    const previousEnd = range.start,
      previousStart = previousEnd - (range.end - range.start);
    const previous = electricalHistory(store, k, {
      start: previousStart,
      end: previousEnd,
      step: range.step,
    }).totals;
    res.json({
      ...result,
      previous,
      ratedWatts: req.channel.ratedWatts ?? null,
      voltageMeasured: result.rows.some(r=>r.volts!=null),
      simulated: process.env.STAGE2_LOCAL_REVIEW === "true",
      timezone: "Asia/Kolkata",
    });
  });
}
