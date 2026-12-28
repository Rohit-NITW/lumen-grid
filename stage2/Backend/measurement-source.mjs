// Bind each acquisition database to one source before reading active profiles or resuming sessions.
export function bindMeasurementSource(store, source) {
  if (!["simulation", "physical"].includes(source)) throw Error("Invalid acquisition source");
  store.tx(() => {
    store.db.exec("CREATE TABLE IF NOT EXISTS acquisition_source(id INTEGER PRIMARY KEY CHECK(id=1),source TEXT NOT NULL CHECK(source IN ('simulation','physical')))");
    const bound = store.one("SELECT source FROM acquisition_source WHERE id=1");
    if (bound?.source === source) return;
    const mismatch = () => Error("Use separate acquisition databases for simulation and physical equipment. Check STAGE2_STORE_PATH or STORE_PATH.");
    if (bound) throw mismatch();
    // Upgrade an existing review store only on positive evidence of simulation.
    const synthetic = store.one(`SELECT 1 FROM profiles WHERE json_extract(body,'$.source') IN ('simulated','synthetic-review-fixture')
      UNION ALL SELECT 1 FROM calibration WHERE json_extract(body,'$.simulated')=1 LIMIT 1`);
    const legacy = store.one("SELECT 1 FROM profiles UNION ALL SELECT 1 FROM telemetry UNION ALL SELECT 1 FROM calibration LIMIT 1");
    if ((synthetic && source === "physical") || (legacy && !synthetic && source === "simulation")) throw mismatch();
    store.run("INSERT INTO acquisition_source VALUES(1,?)", source);
  });
}
