import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { aggregateCircuits } from "../../../stage2/Backend/electrical-buckets.mjs";
const db = new DatabaseSync(workerData.file, { readOnly: true });
try {
  db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN");
  const result = aggregateCircuits({ db }, workerData.groups, workerData.range);
  if (workerData.summary) {
    result.rows = [];
    result.circuits = [];
  }
  parentPort.postMessage(result);
} finally {
  db.close();
}
