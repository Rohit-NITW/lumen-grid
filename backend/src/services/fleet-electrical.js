import { Worker } from "node:worker_threads";
import { z } from "zod";
import { select } from "./equipment.js";
import { getStage2Storage } from "./stage2-store.js";
import { reportingRange } from "../../../stage2/Backend/electrical-history.mjs";
import { aggregateCircuits } from "../../../stage2/Backend/electrical-buckets.mjs";

const fields = {
  organization_id: "l.organization_id",
  location_id: "l.id",
  division_id: "d.id",
  device_id: "c.device_id",
  group_id: "r.id",
};
const results = new Map(),
  waiting = [];
let active = 0;
function schedule(job) {
  if (active >= 2)
    return new Promise((resolve) => waiting.push(resolve)).then(() =>
      schedule(job),
    );
  active++;
  return job().finally(() => {
    active--;
    waiting.shift()?.();
  });
}
function reportWorker(file, groups, range, summary) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./fleet-report-worker.js", import.meta.url),
      {
        workerData: { file, groups, range, summary },
        execArgv: [],
      },
    );
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0) reject(Error("Electrical report worker stopped."));
    });
  });
}
export async function circuitAnalytics(query) {
  const store = getStage2Storage();
  const range = reportingRange(query, store ? store.now() : Date.now());
  const clauses = ["c.archived_at IS NULL"],
    bind = [];
  for (const [key, column] of Object.entries(fields)) {
    if (query[key] == null || query[key] === "") continue;
    const value =
      key === "device_id"
        ? z
            .string()
            .regex(/^[A-Za-z0-9_-]{1,64}$/)
            .parse(query[key])
        : z.coerce.number().int().min(1).max(2147483647).parse(query[key]);
    bind.push(value);
    clauses.push(column + "=$" + bind.length);
  }
  const groups = await select(
    `SELECT r.id,r.relay_key,r.ct_key,r.name,c.device_id,c.display_id AS controller_display_id,
    l.location_name,d.division_name,EXISTS(SELECT 1 FROM equipment_relays other WHERE other.controller_id=c.id
    AND other.ct_key=r.ct_key AND other.id<>r.id) AS sensor_shared
    FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id
    JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id
    WHERE ${clauses.join(" AND ")} ORDER BY l.location_name,d.division_name,c.display_id,r.relay_key`,
    bind,
  );
  const summary = query.summary_only === "1" || query.summary_only === "true";
  const coarse = summary ? { ...range, step: range.end - range.start } : range;
  // Keep one result per selection, time bucket and exact visible directory. Read-only workers isolate
  // historical scans from capture ingestion. Profile and directory changes are reflected on refresh.
  const now = Date.now();
  const key = JSON.stringify([
    store?.filePath,
    store?.source,
    groups,
    summary,
    query.window,
    query.from,
    query.to,
    query.from == null ? Math.floor(range.end / 30000) : range.end,
  ]);
  for (const [k, v] of results) if (v.expires < now) results.delete(k);
  if (!results.has(key)) {
    let operation;
    if (store?.filePath && store.filePath !== ":memory:")
      operation = schedule(() =>
        reportWorker(store.filePath, groups, coarse, summary),
      );
    else operation = Promise.resolve(aggregateCircuits(store, groups, coarse));
    const value = operation
      .then((r) => ({
        ...r,
        ...range,
        ...(summary ? { rows: [], circuits: [] } : {}),
        simulated: store?.source === "simulation",
        timezone: "Asia/Kolkata",
      }))
      .catch((error) => {
        results.delete(key);
        throw error;
      });
    results.set(key, { value, expires: now + 30000 });
    if (results.size > 64) results.delete(results.keys().next().value);
    return value;
  }
  return results.get(key).value;
}
