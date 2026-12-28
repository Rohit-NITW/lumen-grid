import { QueryTypes, Op } from "sequelize";
import { z } from "zod";
import Decimal from "decimal.js";
import { sequelize, ElectricityRate } from "../models/index.js";
import { ctReport } from "./ct-report.js";
import { getStage2Storage } from "./stage2-store.js";
import { config } from "../config/env.js";
import { ApiError } from "../middleware/errors.js";
export const money = (units, rate) => units == null ? null :
  new Decimal(units || 0)
    .mul(rate || 0)
    .toDecimalPlaces(2)
    .toNumber();
export function dateKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.")
  .refine(
    (s) =>
      !Number.isNaN(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
    "Invalid calendar date.",
  );
export function rangeFor(query = {}) {
  const today = dateKey();
  const lastWeek = new Date(`${today}T00:00:00+05:30`);
  lastWeek.setUTCDate(lastWeek.getUTCDate() - 6);
  const from = day.parse(query.from || dateKey(lastWeek));
  const to = day.parse(query.to || today);
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000);
  if (start >= end || end - start > 366 * 86400000)
    throw new ApiError(
      400,
      "Choose an ordered date range of at most 366 days.",
    );
  return {
    from,
    to,
    start: start.toISOString(),
    end: end.toISOString(),
    timezone: "Asia/Kolkata",
  };
}
export async function currentRate() {
  const rate = await ElectricityRate.findOne({
    where: { effective_from: { [Op.lte]: new Date() } },
    order: [
      ["effective_from", "DESC"],
      ["id", "DESC"],
    ],
  });
  if (!rate)
    throw new ApiError(
      503,
      "No electricity rate is configured. Ask an administrator to add one.",
    );
  return { ...rate.toJSON(), unit_cost: Number(rate.unit_cost) };
}
// Pre-aggregate both one-to-many histories before joining to bulbs to avoid multiplying consumption.
export const energySource = config.demo ? "energy_readings" : "firebase_report_energy";
const latestStatus = config.demo
  ? `SELECT DISTINCT ON (bulb_id) bulb_id, status, recorded_at, NULL::jsonb AS reading, true AS available
     FROM bulb_status ORDER BY bulb_id, recorded_at DESC, id DESC`
  : `SELECT bulb_id, latest->>'status' AS status, (latest->>'recorded_at')::timestamptz AS recorded_at,
     latest AS reading, available FROM firebase_devices WHERE available`;
// LG001 switches to CT estimates at its first classified, timed capture. Clip
// older event pairs at that instant so the same ON time is never billed twice.
function reportFor(range) {
  const ct = ctReport(getStage2Storage(), range,
    process.env.STAGE2_LOCAL_REVIEW === "true" && !config.production);
  let latest = latestStatus;
  let source = `SELECT bulb_id,reading_timestamp,energy_consumed FROM ${energySource}`;
  const params = {};
  if (ct) {
    Object.assign(params, { ctCutover: ct.cutover, ctLatest: JSON.stringify(ct.reading), ctDays: JSON.stringify(ct.days) });
    const before = config.demo
      ? "SELECT bulb_id, reading_timestamp, energy_consumed FROM energy_readings JOIN ct_device ON ct_device.id=bulb_id WHERE reading_timestamp < CAST(:ctCutover AS timestamptz)"
      : `SELECT e.bulb_id,e.reading_timestamp,e.energy_consumed FROM firebase_energy e JOIN ct_device d ON d.id=e.bulb_id
             WHERE e.reading_timestamp < CAST(:ctCutover AS timestamptz)
         UNION ALL
         SELECT i.bulb_id, greatest(i.started, day.at AT TIME ZONE 'Asia/Kolkata'),
           i.watts * extract(epoch FROM least(i.ended, CAST(:ctCutover AS timestamptz),
                 (day.at + interval '1 day') AT TIME ZONE 'Asia/Kolkata')
             - greatest(i.started, day.at AT TIME ZONE 'Asia/Kolkata')) / 3600000
           FROM firebase_status_intervals i JOIN ct_device d ON d.id=i.bulb_id
           CROSS JOIN LATERAL generate_series(date_trunc('day', greatest(i.started, CAST(:start AS timestamptz)) AT TIME ZONE 'Asia/Kolkata'),
             date_trunc('day', (least(i.ended, CAST(:ctCutover AS timestamptz), CAST(:end AS timestamptz)) - interval '1 microsecond') AT TIME ZONE 'Asia/Kolkata'),
             interval '1 day') day(at)
           WHERE i.reading_type='ESTIMATED' AND i.started<least(CAST(:ctCutover AS timestamptz),CAST(:end AS timestamptz))
             AND i.ended>CAST(:start AS timestamptz) AND i.ended>i.started`;
    source += ` WHERE bulb_id NOT IN (SELECT id FROM ct_device) UNION ALL ${before}
      UNION ALL SELECT d.id,j.reading_timestamp,j.energy_consumed FROM ct_device d
        CROSS JOIN jsonb_to_recordset(CAST(:ctDays AS jsonb)) j(reading_timestamp timestamptz,energy_consumed numeric)`;
    latest = `SELECT l.* FROM (${latestStatus}) l WHERE l.bulb_id NOT IN (SELECT id FROM ct_device)
       UNION ALL SELECT d.id, CAST(:ctLatest AS jsonb)->>'status',
          (CAST(:ctLatest AS jsonb)->>'recorded_at')::timestamptz, CAST(:ctLatest AS jsonb),true FROM ct_device d`;
  }
  const cte = `WITH ct_device AS (SELECT id FROM bulbs WHERE bulb_code='LG001' AND is_active),
    latest_status AS (${latest}), source AS (${source}), energy AS (
    SELECT bulb_id, SUM(energy_consumed) AS units FROM source
    WHERE reading_timestamp >= :start AND reading_timestamp < :end GROUP BY bulb_id
  ), inventory AS (
    SELECT b.*, d.location_id,d.division_name,l.location_name,s.status,s.recorded_at,s.reading,
      ${config.demo ? (ct ? "CASE WHEN b.id IN (SELECT id FROM ct_device) THEN e.units ELSE COALESCE(e.units,0) END" : "COALESCE(e.units,0)") : "CASE WHEN s.reading IS NOT NULL THEN e.units END"} AS units
    FROM bulbs b JOIN divisions d ON d.id=b.division_id JOIN locations l ON l.id=d.location_id
    LEFT JOIN latest_status s ON s.bulb_id=b.id LEFT JOIN energy e ON e.bulb_id=b.id WHERE b.is_active
  )`;
  return {cte,params};
}
const aggregates = `COUNT(i.id)::int AS total_bulbs, COUNT(i.id) FILTER (WHERE i.status='ON')::int AS bulbs_on,
  COUNT(i.id) FILTER (WHERE i.status='OFF')::int AS bulbs_off, COUNT(i.id) FILTER (WHERE i.status IS NULL)::int AS bulbs_unknown,
  ${config.demo ? "COALESCE(SUM(i.units),0)" : "SUM(i.units)"} AS units_consumed, MAX(i.recorded_at) AS last_updated`;
const asNumber = value => value == null ? null : Number(value);
export async function summaryData(query = {}, filters = {}, report) {
  const range = rangeFor(query),
    rate = await currentRate();
  const {cte, params} = report ?? reportFor(range);
  const replacements = { ...range, ...filters, ...params };
  const where = [
    filters.locationId ? "i.location_id = :locationId" : "TRUE",
    filters.divisionId ? "i.division_id = :divisionId" : "TRUE",
    filters.wattage ? "i.wattage = :wattage" : "TRUE",
  ].join(" AND ");
  const [row] = await sequelize.query(
    `${cte} SELECT ${aggregates}, COUNT(DISTINCT i.location_id)::int AS total_locations, COUNT(DISTINCT i.division_id)::int AS total_divisions FROM inventory i WHERE ${where}`,
    { replacements, type: QueryTypes.SELECT },
  );
  return {
    ...row,
    total_cost: money(row.units_consumed, rate.unit_cost),
    units_consumed: asNumber(row.units_consumed),
    rate,
    range,
  };
}
export async function groupedData(kind, query = {}, filters = {}, report) {
  const range = rangeFor(query),
    rate = await currentRate();
  const {cte, params} = report ?? reportFor(range);
  let sql;
  if (kind === "locations")
    sql = `SELECT l.id, l.location_name AS name, l.description, (SELECT COUNT(*)::int FROM divisions d WHERE d.location_id=l.id) AS total_divisions, ${aggregates} FROM locations l LEFT JOIN inventory i ON i.location_id=l.id GROUP BY l.id ORDER BY l.id`;
  else if (kind === "divisions")
    sql = `SELECT d.id, d.division_name AS name, d.location_id, d.description, ${aggregates} FROM divisions d LEFT JOIN inventory i ON i.division_id=d.id WHERE (:locationId IS NULL OR d.location_id=:locationId) GROUP BY d.id ORDER BY d.id`;
  else
    sql = `SELECT i.wattage AS id, i.wattage, CONCAT(i.wattage,'W') AS name, ${aggregates} FROM inventory i WHERE (:divisionId IS NULL OR i.division_id=:divisionId) AND (:locationId IS NULL OR i.location_id=:locationId) GROUP BY i.wattage ORDER BY i.wattage`;
  const rows = await sequelize.query(`${cte} ${sql}`, {
    replacements: {
      ...range, ...params,
      locationId: filters.locationId || null,
      divisionId: filters.divisionId || null,
    },
    type: QueryTypes.SELECT,
  });
  return {
    data: rows.map((r) => ({
      ...r,
      units_consumed: asNumber(r.units_consumed),
      total_cost: money(r.units_consumed, rate.unit_cost),
    })),
    range,
    rate,
  };
}
export async function bulbRows({
  divisionId,
  wattage,
  query,
  page,
  limit,
  offset,
}) {
  const range = rangeFor(query),
    rate = await currentRate();
  const {cte, params} = reportFor(range);
  const replacements = {
    ...range, ...params,
    divisionId,
    wattage: wattage || null,
    search: `%${String(query.search || "").replace(/[\\%_]/g, "\\$&")}%`,
    status: query.status || null,
    limit,
    offset,
  };
  if (query.status && !["ON", "OFF", "UNKNOWN"].includes(query.status))
    throw new ApiError(400, "Invalid status filter.");
  const where = `WHERE i.division_id=:divisionId AND (:wattage IS NULL OR i.wattage=:wattage)
    AND (:status IS NULL OR COALESCE(i.status,'UNKNOWN')=:status) AND (i.bulb_name ILIKE :search OR i.bulb_code ILIKE :search)`;
  const [count] = await sequelize.query(
    `${cte} SELECT COUNT(*)::int AS total FROM inventory i ${where}`,
    { replacements, type: QueryTypes.SELECT },
  );
  const rows = await sequelize.query(
    `${cte} SELECT i.id, i.bulb_name, i.bulb_code, i.wattage, i.reading, i.status, i.units AS units_consumed, i.recorded_at AS last_updated, i.controller_id FROM inventory i ${where} ORDER BY i.bulb_code LIMIT :limit OFFSET :offset`,
    { replacements, type: QueryTypes.SELECT },
  );
  return {
    data: rows.map((r) => ({
      ...r,
      total_cost: money(r.units_consumed, rate.unit_cost),
      units_consumed: asNumber(r.units_consumed),
    })),
    pagination: {
      page,
      limit,
      total: count.total,
      pages: Math.max(1, Math.ceil(count.total / limit)),
    },
    range,
    rate,
  };
}
export async function analytics(query) {
  const range = rangeFor(query),
    rate = await currentRate();
  const parseFilter = (v) =>
    v === undefined || v === ""
      ? null
      : z.coerce.number().int().positive().parse(v);
  const filters = {
    locationId: parseFilter(query.location_id),
    divisionId: parseFilter(query.division_id),
  };
  const report = reportFor(range);
  const [locations, divisions, wattages, summary] = await Promise.all([
    groupedData("locations", query, {}, report),
    groupedData("divisions", query, filters, report),
    groupedData("wattages", query, filters, report),
    summaryData(query, filters, report),
  ]);
  const daily = await sequelize.query(
    `${report.cte} SELECT (e.reading_timestamp AT TIME ZONE 'Asia/Kolkata')::date AS date, SUM(e.energy_consumed) AS units_consumed
    FROM source e JOIN bulbs b ON b.id=e.bulb_id JOIN divisions d ON d.id=b.division_id
    ${config.demo ? "" : "JOIN latest_status fd ON fd.bulb_id=b.id AND fd.available AND fd.reading IS NOT NULL"}
    WHERE b.is_active=true AND e.reading_timestamp >= :start AND e.reading_timestamp < :end
      AND (:locationId IS NULL OR d.location_id=:locationId) AND (:divisionId IS NULL OR b.division_id=:divisionId)
    GROUP BY 1 ORDER BY 1`,
    { replacements: { ...range, ...filters, ...report.params }, type: QueryTypes.SELECT },
  );
  const mapped = new Map(daily.map((d) => [d.date, d.units_consumed]));
  const filled = [];
  for (
    let date = new Date(range.start);
    date < new Date(range.end);
    date = new Date(date.getTime() + 86400000)
  ) {
    const key = dateKey(date);
    const units = mapped.get(key) ?? (config.demo ? 0 : null);
    filled.push({
      date: key,
      units_consumed: asNumber(units),
      total_cost: money(units, rate.unit_cost),
    });
  }
  return {
    locations: locations.data,
    divisions: divisions.data,
    wattages: wattages.data,
    daily: filled,
    summary,
    range,
    rate,
  };
}
