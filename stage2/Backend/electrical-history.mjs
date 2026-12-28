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
    end = Number(query.to);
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
  const { start, end, step } = range;
  const samples = store.all(
    `SELECT CAST((t.time-?)/? AS INTEGER) AS n,count(*) AS samples,
    count(t.amps) AS measured,avg(t.amps) AS amps,min(t.amps) AS low,max(t.amps) AS high,
    avg(json_extract(p.body,'$.referenceAmps')) AS reference,
    SUM(CASE WHEN t.state='ON' THEN 1 ELSE 0 END) AS onSamples,
    sum(CASE WHEN a.message IS NULL THEN 0 ELSE 1 END) AS faults
    FROM telemetry t JOIN captures c USING(channel,id)
    LEFT JOIN profiles p ON p.channel=t.channel AND p.version=c.profile
    LEFT JOIN alerts a USING(channel,id)
    WHERE t.channel=? AND c.known=1 AND t.time>=? AND t.time<? GROUP BY n`,
    start,
    step,
    key,
    start,
    end,
  );
  // Only intervals accepted by the storage engine (same boot, two timed captures, <=90 s).
  // Split before summing so an interval crossing a report or IST day boundary is counted once.
  const durations = store.all(
    `WITH RECURSIVE timed AS (
      SELECT id,time,lag(time) OVER (ORDER BY time,id) AS prev
      FROM telemetry JOIN captures USING(channel,id) WHERE channel=? AND known=1 AND time BETWEEN ? AND ?
    ), covered AS (
      SELECT max(prev,?) AS first,min(t.time,?) AS last,t.time-prev AS elapsed,i.kwh,i.cost
      FROM timed t JOIN intervals i ON i.channel=? AND i.id=t.id
      WHERE prev<? AND t.time>? AND t.time>prev),
    parts(first,last,elapsed,kwh,cost,n) AS (
      SELECT first,last,elapsed,kwh,cost,CAST((first-?)/? AS INTEGER) FROM covered
      UNION ALL SELECT first,last,elapsed,kwh,cost,n+1 FROM parts WHERE ?+(n+1)*?<last
    ), clipped AS (SELECT *,min(last,?+(n+1)*?)-max(first,?+n*?) AS ms FROM parts)
    SELECT n,sum(ms) AS coveredMs,sum(CASE WHEN kwh>0 THEN ms ELSE 0 END) AS onMs,
      sum(kwh*ms/elapsed) AS kwh, CASE WHEN count(cost)=count(*) THEN sum(cost*ms/elapsed) END AS cost
      FROM clipped WHERE ms>0 GROUP BY n`,
    key,
    start - 90000,
    end + 90000,
    start,
    end,
    key,
    end,
    start,
    start,
    step,
    start,
    step,
    start,
    step,
    start,
    step,
  );
  const bySample = new Map(samples.map((r) => [r.n, r])),
    byDuration = new Map(durations.map((r) => [r.n, r]));
  const rows = [];
  for (let i = 0; start + i * step < end; i++) {
    const s = bySample.get(i),
      d = byDuration.get(i);
    rows.push({
      time: start + i * step,
      samples: s?.samples || 0,
      measured: s?.measured || 0,
      amps: s?.amps ?? null,
      min: s?.low ?? null,
      max: s?.high ?? null,
      reference: s?.reference ?? null,
      deviation:
        s?.reference > 0 && s.amps != null
          ? (s.amps / s.reference - 1) * 100
          : null,
      faults: s?.faults || 0,
      onSamples: s?.onSamples || 0,
      coverageMs: d?.coveredMs || 0,
      onHours: d ? d.onMs / 3600000 : null,
      watts: d ? (d.kwh * 3600000000) / d.coveredMs : null,
      kwh: d?.kwh ?? null,
      cost: d?.cost ?? null,
    });
  }
  const sum = (field) => {
    const known = rows.filter((x) => x[field] != null);
    return known.length ? known.reduce((a, x) => a + x[field], 0) : null;
  };
  const coverage = rows.reduce((a, x) => a + x.coverageMs, 0),
    n = rows.reduce((a, x) => a + x.measured, 0);
  return {
    ...range,
    rows,
    totals: {
      kwh: sum("kwh"),
      cost: rows.some((r) => r.coverageMs && r.cost == null)
        ? null
        : sum("cost"),
      onHours: sum("onHours"),
      coverage,
      coveragePercent: (100 * coverage) / (end - start),
      samples: sum("samples"),
      amps: n
        ? rows.reduce((a, r) => a + (r.amps ?? 0) * r.measured, 0) / n
        : null,
      peak: n
        ? Math.max(...rows.filter((r) => r.max != null).map((r) => r.max))
        : null,
      faults: sum("faults"),
    },
  };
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
      voltageMeasured: false,
      simulated: process.env.STAGE2_LOCAL_REVIEW === "true",
      timezone: "Asia/Kolkata",
    });
  });
}
