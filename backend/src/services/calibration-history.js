import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { ApiError } from "../middleware/errors.js";
import { select } from "./equipment.js";
import { getStage2Storage } from "./stage2-store.js";

const hardwareKey = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const idFilter = z.coerce.number().int().positive();
const query = z
  .object({
    location: idFilter.optional(),
    division: idFilter.optional(),
    device: hardwareKey.optional(),
    relay: hardwareKey.optional(),
    sensor: hardwareKey.optional(),
    date: z.iso.date().optional(),
    status: z
      .enum(["complete", "failed", "cancelled", "expired", "running", "review"])
      .optional(),
    page: idFilter.max(10000000).default(1),
    limit: idFilter.max(200).default(30),
  })
  .strict();
const target = z
  .object({
    device: hardwareKey,
    relay: hardwareKey,
    sensor: hardwareKey,
    id: hardwareKey,
  })
  .strict();

async function equipmentScope({ device, relay }) {
  // The same authenticated monitoring directory scopes list, export and detail.
  // Include former sensor assignments under their permanent controller/relay identity.
  return select(
    `SELECT c.device_id,r.relay_key,r.id AS group_id,r.ct_key AS mapped_sensor,r.version,
       c.name AS controller_name,r.name AS relay_name,d.id AS division_id,d.division_name,
       l.id AS location_id,l.location_name,c.archived_at
     FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id
     JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id
     WHERE ($1::text IS NULL OR c.device_id=$1) AND ($2::text IS NULL OR r.relay_key=$2)`,
    [device ?? null, relay ?? null],
  );
}

// Profiles from previous releases are complete records even if their original
// session row was replaced. A retained profile must appear only once.
const historySql = `WITH registry AS (
    SELECT key AS prefix,value AS g FROM json_each($scope)
  ), records(channel,id,status,body,isProfile) AS (
    SELECT channel,version,'complete',body,1 FROM profiles
    UNION ALL
    SELECT h.channel,h.id,json_extract(h.body,'$.status'),h.body,0 FROM calibration_attempts h
      WHERE NOT EXISTS(SELECT 1 FROM profiles p WHERE p.channel=h.channel AND p.version=h.id)
    UNION ALL
    SELECT channel,json_extract(body,'$.id'),CASE WHEN json_extract(body,'$.expires') <= $now THEN 'expired' ELSE 'running' END,body,0
      FROM calibration WHERE json_extract(body,'$.status')='running'
  ), matched AS (
    SELECT r.*,g,substr(r.channel,length(prefix)+2) AS sensor,a.version AS activeVersion,
      coalesce(json_extract(r.body,'$.completedAt'),json_extract(r.body,'$.finishedAt'),json_extract(r.body,'$.started')) AS at,
      coalesce(json_extract(r.body,'$.context.locationId'),json_extract(g,'$.location_id')) AS locationId,
      coalesce(json_extract(r.body,'$.context.divisionId'),json_extract(g,'$.division_id')) AS divisionId
    FROM registry JOIN records r ON r.channel GLOB prefix||'/*'
    LEFT JOIN active a ON a.channel=r.channel
    WHERE (json_extract(r.body,'$.context.relayId') IS NULL OR
       CAST(json_extract(r.body,'$.context.relayId') AS TEXT)=CAST(json_extract(g,'$.group_id') AS TEXT))
  )`;

export function historyStatement(store, scope, filters = {}, detail = false) {
  const groups = Object.fromEntries(
    scope.map((group) => [group.device_id + "/" + group.relay_key, group]),
  );
  const clauses = [];
  const bind = { $scope: JSON.stringify(groups), $now: store.now() };
  for (const [name, field] of Object.entries({
    location: "locationId",
    division: "divisionId",
    sensor: "sensor",
    status: "status",
    id: "id",
  })) {
    if (filters[name] == null) continue;
    clauses.push(field + " = $" + name);
    bind["$" + name] = filters[name];
  }
  if (filters.date) {
    bind.$start = Date.parse(filters.date + "T00:00:00+05:30");
    bind.$end = bind.$start + 86400000;
    clauses.push("at >= $start AND at < $end");
  }
  const columns = `channel,id,status,isProfile,at,activeVersion,locationId,divisionId,sensor,
    json_extract(g,'$.group_id') AS groupId,json_extract(g,'$.version') AS groupVersion,
    json_extract(g,'$.device_id') AS device,json_extract(g,'$.relay_key') AS relay,
    json_extract(g,'$.mapped_sensor') AS mappedSensor,json_extract(g,'$.archived_at') AS archivedAt,
    coalesce(json_extract(body,'$.context.locationName'),json_extract(g,'$.location_name')) AS locationName,
    coalesce(json_extract(body,'$.context.divisionName'),json_extract(g,'$.division_name')) AS divisionName,
    coalesce(json_extract(body,'$.context.controllerName'),json_extract(g,'$.controller_name')) AS controllerName,
    coalesce(json_extract(body,'$.context.relayName'),json_extract(g,'$.relay_name')) AS relayName,
    json_extract(body,'$.context.locationId') IS NOT NULL AS recordedLocation,
    coalesce(json_extract(body,'$.referenceAmps'),json_extract(body,'$.reference')) AS referenceAmps,
    coalesce(json_extract(body,'$.source'), CASE json_extract(body,'$.simulated') WHEN 1 THEN 'simulated'
      WHEN 0 THEN (CASE json_extract(body,'$.mode') WHEN 'observed' THEN 'operator-observed' ELSE 'reported-relay-output' END) END) AS source`;
  let sql =
    historySql +
    " SELECT " +
    columns +
    (detail ? ",body" : "") +
    " FROM matched";
  if (clauses.length) sql += " WHERE " + clauses.join(" AND ");
  sql += " ORDER BY at DESC,channel,id DESC";
  if (filters.limit) {
    bind.$limit = filters.limit + 1;
    bind.$offset = ((filters.page ?? 1) - 1) * filters.limit;
    sql += " LIMIT $limit OFFSET $offset";
  }
  return { statement: store.db.prepare(sql), bind };
}

function activeStore() {
  const store = getStage2Storage();
  if (!store)
    throw new ApiError(
      503,
      "The calibration service is offline. Try again when it reconnects.",
    );
  return store;
}

export function mountCalibrationHistory(router) {
  router.get("/calibration-history", async (req, res) => {
    const filters = query.parse(req.query);
    const { statement, bind } = historyStatement(
      activeStore(),
      await equipmentScope(filters),
      filters,
    );
    const rows = statement.all(bind);
    res
      .set("Cache-Control", "private, no-store")
      .json({
        rows: rows.slice(0, filters.limit),
        more: rows.length > filters.limit,
        page: filters.page,
      });
  });
  router.get("/calibration-history/export", async (req, res) => {
    const { page, limit, ...filters } = query.parse(req.query);
    const { statement, bind } = historyStatement(
      activeStore(),
      await equipmentScope(filters),
      filters,
    );
    const csv = (cell) => {
      const text = String(cell ?? "");
      const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    function* lines() {
      yield "\uFEFFDate (UTC),Location,Division,Controller,Relay,Sensor,Status,Reference (A),Source,Record ID\r\n";
      for (const r of statement.iterate(bind))
        yield [
          r.at ? new Date(r.at).toISOString() : "",
          r.locationName,
          r.divisionName,
          r.device,
          r.relay,
          r.sensor,
          r.status,
          r.referenceAmps,
          r.source,
          r.id,
        ]
          .map(csv)
          .join(",") + "\r\n";
    }
    res
      .set("Cache-Control", "private, no-store")
      .attachment("calibration-history.csv")
      .type("text/csv");
    await pipeline(Readable.from(lines()), res);
  });
  router.get("/calibration-history/record", async (req, res) => {
    const { device, relay, sensor, id } = target.parse(req.query);
    const { statement, bind } = historyStatement(
      activeStore(),
      await equipmentScope({ device, relay }),
      { sensor, id, ...(req.user.access_location_id ? {location:req.user.access_location_id} : {}) },
      true,
    );
    const found = statement.get(bind);
    if (!found)
      throw new ApiError(404, "This calibration record is unavailable.");
    const { body, ...record } = found;
    const details = JSON.parse(body);
    const attempt = found.isProfile
      ? null
      : {
          operator: details.operator,
          referenceAmps: details.reference,
          started: details.started,
          finishedAt: details.finishedAt,
          mode: details.mode,
          message: details.message,
          offReadings: details.off,
          onReadings: details.on,
          observations: details.observations,
          context: details.context,
          groupVersion: details.groupVersion,
          candidate: details.candidate,
        };
    res
      .set("Cache-Control", "private, no-store")
      .json({ record, profile: found.isProfile ? details : null, attempt });
  });
}
