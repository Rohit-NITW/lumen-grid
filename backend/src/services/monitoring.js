import { QueryTypes, Op } from "sequelize";
import { z } from "zod";
import Decimal from "decimal.js";
import { sequelize, ElectricityRate } from "../models/index.js";
import { ctReports } from "./ct-report.js";
import { getStage2Storage } from "./stage2-store.js";
import { config } from "../config/env.js";
import { ApiError } from "../middleware/errors.js";
export const money = (units, rate) =>
  units == null
    ? null
    : new Decimal(units || 0)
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
export const energySource = config.demo
  ? "energy_readings"
  : "firebase_report_energy";
const latestStatus = config.demo
  ? `SELECT DISTINCT ON (bulb_id) bulb_id, status, recorded_at, NULL::jsonb AS reading, true AS available
     FROM bulb_status ORDER BY bulb_id, recorded_at DESC, id DESC`
  : `SELECT bulb_id, latest->>'status' AS status, (latest->>'recorded_at')::timestamptz AS recorded_at,
     latest AS reading, available FROM firebase_devices WHERE available`;
// The registered CT measures the whole group. Count its energy once and allocate the
// displayed share by installed watts. A shared CT cannot identify an individual ON state.
function reportFor(range) {
  const reports = ctReports(
    getStage2Storage(),
    range,
    process.env.STAGE2_LOCAL_REVIEW === "true" && !config.production,
  );
  const ct = reports.length > 0,
    params = ct ? { ctReports: JSON.stringify(reports) } : {};
  let source = `SELECT bulb_id,reading_timestamp,energy_consumed FROM ${energySource}`,
    latest = latestStatus;
  const ctTables = ct
    ? `channels AS (SELECT r.id AS group_id,j.cutover,j.reading,j.days,t.bulb_count,t.installed_watts
    FROM jsonb_to_recordset(CAST(:ctReports AS jsonb)) j(device text,relay text,ct text,cutover timestamptz,reading jsonb,days jsonb)
    JOIN equipment_controllers c ON c.device_id=j.device
    JOIN equipment_relays r ON r.controller_id=c.id AND r.relay_key=j.relay AND r.ct_key=j.ct
    JOIN equipment_group_totals t ON t.group_id=r.id WHERE NOT EXISTS(SELECT 1 FROM equipment_relays peer
      WHERE peer.controller_id=r.controller_id AND peer.ct_key=r.ct_key AND peer.id<>r.id)),
    ct_members AS (SELECT b.id,b.wattage,g.* FROM channels g JOIN bulbs b ON b.group_id=g.group_id AND b.is_active),`
    : "";
  if (ct) {
    const before = config.demo
      ? "SELECT e.bulb_id,e.reading_timestamp,e.energy_consumed FROM energy_readings e JOIN ct_members d ON d.id=e.bulb_id WHERE e.reading_timestamp<d.cutover"
      : `SELECT e.bulb_id,e.reading_timestamp,e.energy_consumed FROM firebase_energy e JOIN ct_members d ON d.id=e.bulb_id WHERE e.reading_timestamp<d.cutover
        UNION ALL SELECT i.bulb_id,greatest(i.started,day.at AT TIME ZONE 'Asia/Kolkata'),
          i.watts*extract(epoch FROM least(i.ended,d.cutover,(day.at+interval '1 day') AT TIME ZONE 'Asia/Kolkata')-greatest(i.started,day.at AT TIME ZONE 'Asia/Kolkata'))/3600000
        FROM firebase_status_intervals i JOIN ct_members d ON d.id=i.bulb_id
        CROSS JOIN LATERAL generate_series(date_trunc('day',greatest(i.started,CAST(:start AS timestamptz)) AT TIME ZONE 'Asia/Kolkata'),
          date_trunc('day',(least(i.ended,d.cutover,CAST(:end AS timestamptz))-interval '1 microsecond') AT TIME ZONE 'Asia/Kolkata'),interval '1 day') day(at)
        WHERE i.reading_type='ESTIMATED' AND i.started<least(d.cutover,CAST(:end AS timestamptz)) AND i.ended>CAST(:start AS timestamptz) AND i.ended>i.started`;
    source += ` WHERE bulb_id NOT IN (SELECT id FROM ct_members) UNION ALL ${before}
      UNION ALL SELECT d.id,j.reading_timestamp,j.energy_consumed*d.wattage/nullif(d.installed_watts,0) FROM ct_members d
        CROSS JOIN jsonb_to_recordset(d.days) j(reading_timestamp timestamptz,energy_consumed numeric)`;
    latest = `SELECT l.* FROM (${latestStatus}) l WHERE l.bulb_id NOT IN (SELECT id FROM ct_members)
      UNION ALL SELECT id, CASE WHEN bulb_count=1 THEN reading->>'status' END,(reading->>'recorded_at')::timestamptz,
        CASE WHEN bulb_count>1 THEN reading||jsonb_build_object('scope','group','group_status',reading->'status','group_amps',reading->'amps','status',null,'amps',null,'allocation','current-installed-watts') ELSE reading END,true FROM ct_members`;
  }
  const cte = `WITH ${ctTables} latest_status AS (${latest}),source AS (${source}),
    energy AS (SELECT bulb_id,SUM(energy_consumed) AS units FROM source WHERE reading_timestamp >= :start AND reading_timestamp < :end GROUP BY bulb_id),
    inventory AS (SELECT b.*,d.location_id,d.division_name,l.location_name,s.status,s.recorded_at,s.reading,
      ${config.demo ? (ct ? "CASE WHEN b.id IN (SELECT id FROM ct_members) THEN e.units ELSE COALESCE(e.units,0) END" : "COALESCE(e.units,0)") : "CASE WHEN s.reading IS NOT NULL THEN e.units END"} AS units
    FROM bulbs b JOIN divisions d ON d.id=b.division_id JOIN locations l ON l.id=d.location_id
    LEFT JOIN latest_status s ON s.bulb_id=b.id LEFT JOIN energy e ON e.bulb_id=b.id WHERE b.is_active)`;
  return { cte, params };
}
const aggregates = `COUNT(i.id)::int AS total_bulbs, COUNT(i.id) FILTER (WHERE i.status='ON')::int AS bulbs_on,
  COUNT(i.id) FILTER (WHERE i.status='OFF')::int AS bulbs_off, COUNT(i.id) FILTER (WHERE i.status IS NULL)::int AS bulbs_unknown,
  ${config.demo ? "COALESCE(SUM(i.units),0)" : "SUM(i.units)"} AS units_consumed, MAX(i.recorded_at) AS last_updated`;
const asNumber = (value) => (value == null ? null : Number(value));
function queryFilters(q) {
  const parse = (v) =>
    v == null || v === "" ? null : z.coerce.number().int().positive().parse(v);
  return { locationId: parse(q.location_id), divisionId: parse(q.division_id) };
}
export async function summaryData(query = {}, filters = {}, report) {
  const range = rangeFor(query),
    rate = await currentRate();
  const { cte, params } = report ?? reportFor(range);
  filters = { ...queryFilters(query), ...filters };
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
  const { cte, params } = report ?? reportFor(range);
  filters = { ...queryFilters(query), ...filters };
  let sql;
  if (kind === "locations")
    sql = `SELECT l.id, l.location_name AS name, l.description, (SELECT COUNT(*)::int FROM divisions d WHERE d.location_id=l.id AND (:divisionId IS NULL OR d.id=:divisionId)) AS total_divisions, ${aggregates} FROM locations l LEFT JOIN inventory i ON i.location_id=l.id AND (:divisionId IS NULL OR i.division_id=:divisionId) WHERE (:locationId IS NULL OR l.id=:locationId) AND (:divisionId IS NULL OR EXISTS(SELECT 1 FROM divisions d WHERE d.id=:divisionId AND d.location_id=l.id)) GROUP BY l.id ORDER BY l.id`;
  else if (kind === "divisions")
    sql = `SELECT d.id, d.division_name AS name, d.location_id, d.description, ${aggregates} FROM divisions d LEFT JOIN inventory i ON i.division_id=d.id WHERE (:locationId IS NULL OR d.location_id=:locationId) AND (:divisionId IS NULL OR d.id=:divisionId) GROUP BY d.id ORDER BY d.id`;
  else
    sql = `SELECT i.wattage AS id, i.wattage, CONCAT(i.wattage,'W') AS name, ${aggregates} FROM inventory i WHERE (:divisionId IS NULL OR i.division_id=:divisionId) AND (:locationId IS NULL OR i.location_id=:locationId) GROUP BY i.wattage ORDER BY i.wattage`;
  const rows = await sequelize.query(`${cte} ${sql}`, {
    replacements: {
      ...range,
      ...params,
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
  const { cte, params } = reportFor(range);
  const replacements = {
    ...range,
    ...params,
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
    `${cte} SELECT i.id, i.bulb_name, i.bulb_code, i.hardware_id, i.group_id, i.wattage, i.reading, i.status, i.units AS units_consumed, i.recorded_at AS last_updated, i.controller_id,c.device_id,r.relay_key,r.ct_key FROM inventory i LEFT JOIN equipment_relays r ON r.id=i.group_id LEFT JOIN equipment_controllers c ON c.id=r.controller_id ${where} ORDER BY i.bulb_code LIMIT :limit OFFSET :offset`,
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
  const filters = queryFilters(query);
  const report = reportFor(range);
  const [locations, divisions, wattages, summary] = await Promise.all([
    groupedData("locations", query, filters, report),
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
    {
      replacements: { ...range, ...filters, ...report.params },
      type: QueryTypes.SELECT,
    },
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
