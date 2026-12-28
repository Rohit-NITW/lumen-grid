// The CT estimator only charges intervals covered by two timed captures, at most 90 s apart.

const coverageMs = 90_000;
const dayMs = 86_400_000;
const istOffsetMs = 19_800_000;

export function ctReport(
  store,
  range,
  simulated = false,
  channel = "LG001/RLY1/CT1",
) {
  if (!store) return null;
  const first = store.one(
    "SELECT time FROM telemetry JOIN captures USING(channel,id) WHERE channel=? AND known=1 AND state IN ('ON','OFF') ORDER BY time,id LIMIT 1",
    channel,
  );
  if (!first) return null;
  const latest = store.one(
    "SELECT time,state,amps FROM telemetry JOIN captures USING(channel,id) WHERE channel=? AND known=1 ORDER BY time DESC,id DESC LIMIT 1",
    channel,
  );
  const from = Math.max(Date.parse(range.start), first.time);
  const to = Date.parse(range.end);
  let days = [];
  if (from < to) {
    // Each billable interval can cross at most one IST midnight. Aggregate in SQLite
    // so a year-long report transfers at most one row per day to the web process.
    days = store.all(
      `
      WITH timed AS (
        SELECT t.id,t.time,lag(t.time) OVER (ORDER BY t.time,t.id) AS started
        FROM telemetry t JOIN captures c USING(channel,id)
        WHERE t.channel=? AND c.known=1 AND t.time BETWEEN ? AND ?
      ), covered AS (
        SELECT max(s.started,?) AS start,min(s.time,?) AS end,
               i.kwh/(s.time-s.started) AS kwh_per_ms
        FROM timed s JOIN intervals i ON i.channel=? AND i.id=s.id
        WHERE s.started<? AND s.time>? AND s.time>s.started
      ), dated AS (
        SELECT *,CAST((start+?)/? AS INTEGER)*?-? AS midnight FROM covered
      ), portions AS (
        SELECT midnight, kwh_per_ms * (min(end,midnight+?)-start) AS units FROM dated
        UNION ALL
        SELECT midnight+?, kwh_per_ms * (end-midnight-?) FROM dated WHERE end>midnight+?
      )
      SELECT midnight,sum(units) AS units FROM portions GROUP BY midnight ORDER BY midnight`,
      channel,
      from - coverageMs,
      to + coverageMs,
      from,
      to,
      channel,
      to,
      from,
      istOffsetMs,
      dayMs,
      dayMs,
      istOffsetMs,
      dayMs,
      dayMs,
      dayMs,
      dayMs,
    );
  }
  return {
    cutover: new Date(first.time).toISOString(),
    reading: {
      recorded_at: new Date(latest.time).toISOString(),
      status: latest.state === "UNKNOWN" ? null : latest.state,
      amps: latest.amps,
      simulated,
      source: "CT",
      meter: null,
    },
    days: days.map(({ midnight, units }) => ({
      reading_timestamp: new Date(midnight).toISOString(),
      energy_consumed: units,
    })),
  };
}

export function ctReports(store, range, simulated) {
  if (!store) return [];
  return store
    .all("SELECT DISTINCT channel FROM captures")
    .flatMap(({ channel }) => {
      const [device, relay, ct] = channel.split("/");
      const result = ctReport(store, range, simulated, channel);
      return result ? [{ device, relay, ct, ...result }] : [];
    });
}
