import { QueryTypes } from "sequelize";
import { sequelize } from "../models/index.js";
import { config } from "../config/env.js";
import { ApiError } from "../middleware/errors.js";
import { resolveGroup } from "./equipment.js";
import { circuitReading } from "./controller-directory.js";
import { groupLoad } from "./circuit-estimate.js";
import { currentRate } from "./monitoring.js";
import { getStage2Storage } from "./stage2-store.js";
import {
  electricalHistory,
  reportingRange,
} from "../../../stage2/Backend/electrical-history.mjs";

const day = 86400000,
  ist = 19800000;
const select = (sql, bind) =>
  sequelize.query(sql, { bind, type: QueryTypes.SELECT });
const sum = (values) => {
  const known = values.filter((n) => n != null);
  return known.length ? known.reduce((a, b) => a + Number(b), 0) : null;
};
const weighted = (sum, n) => (n > 0 ? sum / n : null);

// All display buckets are clipped to the request. Weeks start on Monday in India.
export function reportBins(start, end, step, grouping) {
  const bins = [];
  let at = start;
  while (at < end) {
    let next;
    if (grouping === "monthly") {
      const local = new Date(at + ist);
      next = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - ist;
    } else if (grouping === "weekly") {
      const midnight = Math.floor((at + ist) / day) * day - ist;
      next = midnight + (7 - ((new Date(at + ist).getUTCDay() + 6) % 7)) * day;
    } else {
      const width = grouping === "daily" ? day : step;
      next = (Math.floor((at + ist) / width) + 1) * width - ist;
    }
    bins.push({ time: at, end: Math.min(next, end) });
    at = next;
  }
  return bins;
}

const baseBins = `WITH buckets AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS t(idx int,a timestamptz,b timestamptz))`;

async function legacySeries(bulb, bins, cutoff, available) {
  if (!available) return [];
  const periods = bins
    .map((v, idx) => ({
      idx,
      a: new Date(v.time).toISOString(),
      b: new Date(Math.min(v.end, cutoff)).toISOString(),
    }))
    .filter((b) => b.a < b.b);
  if (!periods.length) return [];
  const params = [bulb.id, JSON.stringify(periods)];
  if (config.demo)
    return select(
      baseBins +
        ` SELECT idx,sum(e.energy_consumed)::float8 AS metered_kwh, count(e.id)::int AS samples,true AS simulated
      FROM buckets JOIN energy_readings e ON e.bulb_id=$1 AND e.reading_timestamp>=a AND e.reading_timestamp<b GROUP BY idx`,
      params,
    );
  return select(
    baseBins +
      `,
    samples AS (SELECT idx, count(*)::int AS samples,
      SUM((reading->>'amps')::float8) AS amp_sum,count(reading->>'amps')::int AS amp_n,
      min((reading->>'amps')::float8) AS low,max((reading->>'amps')::float8) AS peak, sum((reading->>'volts')::float8) AS volt_sum,count(reading->>'volts')::int AS volt_n,
      sum((reading->>'watts')::float8) AS watt_sum,count(reading->>'watts')::int AS watt_n,
      bool_or(reading->>'simulated'='true') AS simulated
      FROM buckets JOIN firebase_samples s ON s.bulb_id=$1 AND s.reading_timestamp>=a AND s.reading_timestamp<b GROUP BY idx),
    metered AS (SELECT idx,sum(energy_consumed)::float8 AS metered_kwh FROM buckets JOIN firebase_energy e
      ON e.bulb_id=$1 AND e.reading_timestamp>=a AND e.reading_timestamp<b GROUP BY idx),
    estimated AS (SELECT idx,sum(i.watts*extract(epoch FROM least(i.ended,b)-greatest(i.started,a))/3600000)::float8 AS estimated_kwh,
      sum(extract(epoch FROM least(i.ended,b)-greatest(i.started,a))*1000)::float8 AS covered_ms,
      sum(CASE WHEN i.watts>0 THEN extract(epoch FROM least(i.ended,b)-greatest(i.started,a))/3600 ELSE 0 END)::float8 AS hours
      FROM buckets JOIN firebase_status_intervals i ON i.bulb_id=$1 AND i.reading_type='ESTIMATED'
      AND i.ended>i.started AND i.ended>a AND i.started<b GROUP BY idx)
    SELECT idx,samples,amp_sum,amp_n,low,peak,volt_sum,volt_n,watt_sum,watt_n,simulated,metered_kwh,estimated_kwh,hours,covered_ms
      FROM buckets LEFT JOIN samples USING(idx) LEFT JOIN metered USING(idx) LEFT JOIN estimated USING(idx)`,
    params,
  );
}

// Read the covered CT intervals once per contiguous regular block. Clip the first/last
// partial buckets independently, so a cutover inside a calendar bucket cannot shift the graph.
function ctSeries(store, channel, bins, cutover) {
  const result = new Map();
  if (!store || !Number.isFinite(cutover)) return result;
  const valid = bins
    .map((b, idx) => ({ start: Math.max(cutover, b.time), end: b.end, idx }))
    .filter((b) => b.start < b.end);
  let i = 0;
  while (i < valid.length) {
    const first = valid[i],
      step = first.end - first.start;
    let last = i;
    while (
      last + 1 < valid.length &&
      valid[last + 1].end - valid[last + 1].start === step
    )
      last++;
    const report = electricalHistory(store, channel, {
      start: first.start,
      end: valid[last].end,
      step,
    });
    report.rows.forEach((row, k) => result.set(valid[i + k].idx, row));
    i = last + 1;
  }
  return result;
}

export function combineBin(bin, legacy = {}, ct, share, shared, tariff) {
  const ctEnergy = ct?.kwh != null && share != null ? ct.kwh * share : null;
  const estimated = sum([legacy.estimated_kwh, ctEnergy]),
    metered = legacy.metered_kwh ?? null;
  const kwh = sum([estimated, metered]);
  const coveredMs = (legacy.covered_ms ?? 0) + (ct?.coverageMs ?? 0);
  const measured = Number(legacy.amp_n || 0) + (shared ? 0 : ct?.measured || 0);
  const ampSum =
    Number(legacy.amp_sum || 0) +
    (shared ? 0 : (ct?.amps || 0) * (ct?.measured || 0));
  const individualPeaks = [legacy.peak, shared ? null : ct?.max].filter(
    (v) => v != null,
  );
  const lows = [legacy.low, shared ? null : ct?.min].filter((v) => v != null);
  return {
    ...bin,
    coveredMs: Math.min(coveredMs, bin.end - bin.time),
    min: lows.length ? Math.min(...lows) : null,
    groupMin: shared ? (ct?.min ?? null) : null,
    groupMax: shared ? (ct?.max ?? null) : null,
    reference: ct?.reference ?? null,
    samples: Number(legacy.samples || 0) + (ct?.samples || 0),
    measured,
    ampSum,
    amps: weighted(ampSum, measured),
    peak: individualPeaks.length ? Math.max(...individualPeaks) : null,
    groupAmps: shared ? (ct?.amps ?? null) : null,
    volts: weighted(Number(legacy.volt_sum || 0)+(shared ? 0 : (ct?.volts || 0)*(ct?.voltageCount || 0)),
      Number(legacy.volt_n || 0)+(shared ? 0 : ct?.voltageCount || 0)),
    groupVolts:shared ? ct?.volts ?? null : null,
    measuredWatts:weighted(Number(legacy.watt_sum || 0)+(shared ? 0 : (ct?.meterWatts || 0)*(ct?.powerCount || 0)),
      Number(legacy.watt_n || 0)+(shared ? 0 : ct?.powerCount || 0)),
    groupMeterWatts:shared ? ct?.meterWatts ?? null : null,
    estimatedWatts:
      estimated != null && coveredMs > 0
        ? (estimated * 3600000000) / coveredMs
        : null,
    metered,
    estimated,
    kwh,
    cost: ctEnergy!=null && ct && Object.hasOwn(ct,"cost")
      ? ct.cost==null ? null : ct.cost*share+((legacy.estimated_kwh || 0)+(legacy.metered_kwh || 0))*tariff
      : kwh == null ? null : kwh * tariff,
    hours: sum([legacy.hours, shared ? null : ct?.onHours]),
    groupHours: shared ? (ct?.onHours ?? null) : null,
    simulated:
      !!legacy.simulated ||
      (!!ct?.samples && process.env.STAGE2_LOCAL_REVIEW === "true"),
  };
}

function totals(rows, faultCount) {
  const n = sum(rows.map((r) => r.measured));
  const peaks = rows.map((r) => r.peak).filter((v) => v != null);
  return {
    coveragePercent:
      (100 * (sum(rows.map((r) => r.coveredMs)) || 0)) /
      (rows.at(-1).end - rows[0].time),
    kwh: sum(rows.map((r) => r.kwh)),
    cost: rows.some(r=>r.kwh!=null && r.cost==null) ? null : sum(rows.map((r) => r.cost)),
    hours: sum(rows.map((r) => r.hours)),
    groupHours: sum(rows.map((r) => r.groupHours)),
    amps: weighted(sum(rows.map((r) => r.ampSum)), n),
    peak: peaks.length ? Math.max(...peaks) : null,
    metered: sum(rows.map((r) => r.metered)),
    estimated: sum(rows.map((r) => r.estimated)),
    faults: faultCount,
    samples: sum(rows.map((r) => r.samples)),
  };
}

export async function bulbOverview(id, query) {
  const range = reportingRange(query);
  const grouping = query.grouping || "auto";
  if (!["auto", "daily", "weekly", "monthly"].includes(grouping))
    throw new ApiError(400, "Unknown graph interval.");
  const [bulb] = await select(
    `SELECT b.*,r.name AS group_name,r.relay_key,r.ct_key,c.device_id,d.location_id,d.division_name,l.location_name,
    t.bulb_count,t.installed_watts,f.available,f.latest,
    EXISTS(SELECT 1 FROM equipment_relays peer WHERE peer.controller_id=r.controller_id AND peer.ct_key=r.ct_key AND peer.id<>r.id) AS sensor_shared FROM bulbs b JOIN divisions d ON d.id=b.division_id JOIN locations l ON l.id=d.location_id
    LEFT JOIN equipment_relays r ON r.id=b.group_id LEFT JOIN equipment_controllers c ON c.id=r.controller_id
    LEFT JOIN equipment_group_totals t ON t.group_id=r.id LEFT JOIN firebase_devices f ON f.bulb_id=b.id WHERE b.id=$1`,
    [id],
  );
  if (!bulb) throw new ApiError(404, "Bulb not found.");
  const store = bulb.ct_key && !bulb.sensor_shared && bulb.is_active ? getStage2Storage() : null;
  const channel = [bulb.device_id, bulb.relay_key, bulb.ct_key].join("/");
  const first = store?.one(
    "SELECT min(time) AS time FROM telemetry JOIN captures USING(channel,id) WHERE channel=? AND known=1 AND state IN ('ON','OFF')",
    channel,
  )?.time;
  const cutover = first ?? Infinity,
    shared = first != null && Number(bulb.bulb_count) > 1;
  const share =
    Number(bulb.installed_watts) > 0
      ? Number(bulb.wattage) / Number(bulb.installed_watts)
      : null;
  let latest = bulb.available ? bulb.latest : null;
  if (first != null) {
    const r = store.one(
      "SELECT time,state,amps FROM telemetry JOIN captures USING(channel,id) WHERE channel=? AND known=1 ORDER BY time DESC,id DESC LIMIT 1",
      channel,
    );
    latest = {
      status: shared ? null : r.state,
      amps: shared ? null : r.amps,
      groupStatus: shared ? r.state : null,
      groupAmps: shared ? r.amps : null,
      recorded_at: r.time,
      source: "CT",
      simulated: process.env.STAGE2_LOCAL_REVIEW === "true",
    };
  } else if (config.demo) {
    const [r] = await select(
      "SELECT status,recorded_at FROM bulb_status WHERE bulb_id=$1 ORDER BY recorded_at DESC,id DESC LIMIT 1",
      [id],
    );
    latest = r ? { ...r, simulated: true } : null;
  }
  const tariff = (await currentRate()).unit_cost;
  async function period(start, end, step, groupBy) {
    const bins = reportBins(start, end, step, groupBy);
    const legacy = await legacySeries(
      bulb,
      bins,
      cutover,
      config.demo || bulb.available,
    );
    const past = new Map(legacy.map((r) => [r.idx, r]));
    const ct = ctSeries(store, channel, bins, cutover);
    const rows = bins.map((b, i) =>
      combineBin(b, past.get(i), ct.get(i), share, shared, tariff),
    );
    let faults = null;
    if (bulb.group_id) {
      const [r] = await select(
        "SELECT count(*)::int AS count FROM equipment_incidents WHERE group_id=$1 AND opened_at >= $2 AND opened_at < $3",
        [bulb.group_id, new Date(start), new Date(end)],
      );
      faults =
        r.count || rows.some((v) => v.samples || v.kwh != null)
          ? r.count
          : null;
    }
    return { rows, totals: totals(rows, faults) };
  }
  const hasCalendarWindow = ["today", "7d", "30d"].includes(query.window);
  const priorSpan = hasCalendarWindow
    ? (query.window === "today" ? 1 : Number(query.window.slice(0, -1))) * day
    : range.end - range.start;
  const [now, previous] = await Promise.all([
    period(range.start, range.end, range.step, grouping),
    period(
      range.start - priorSpan,
      range.end - priorSpan,
      range.end - range.start,
      "auto",
    ),
  ]);
  const { latest: ignored, ...metadata } = bulb;
  let load=null;
  if(store && bulb.group_id) {
    const mapped=await resolveGroup(bulb.device_id,bulb.relay_key);
    if(mapped) load=circuitReading(mapped.group)?.load ?? groupLoad(mapped.group,mapped.bulbs,null,store.profile(channel));
  }
  return {
    load,
    ...now,
    previous: previous.totals,
    start: range.start,
    end: range.end,
    step: range.step,
    bulb: metadata,
    latest,
    cutover: first ?? null,
    shared,
    share: first != null ? share : null,
    tariff,
  };
}
