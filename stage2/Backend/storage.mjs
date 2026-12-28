import { meterObservation } from "./circuit-meter.mjs";
import { bindMeasurementSource } from "./measurement-source.mjs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { calibrate, classify, waveform, reportedSignal } from "./signal.mjs";

export const validKey = (x) =>
  typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
export const path = (c) => [c.device, c.relay, c.ct].join("/");
const readJSON = (x) => JSON.parse(x?.body || "null");
function clientError(message, status = 400) {
  return Object.assign(Error(message), { status });
}
export { clientError };

export class Storage {
  constructor(file, now = Date.now, { source, recover = true } = {}) {
    this.source = source;
    this.filePath = file;
    this.now = now;
    this.upgraded = new Set();
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS telemetry(channel TEXT,id TEXT,time INTEGER,rms REAL,state TEXT,amps REAL,body TEXT,PRIMARY KEY(channel,id));
      CREATE INDEX IF NOT EXISTS by_time ON telemetry(channel,time,id);
      CREATE INDEX IF NOT EXISTS expiring_waveforms ON telemetry(time) WHERE body IS NOT NULL;
      CREATE TABLE IF NOT EXISTS intervals(channel TEXT,id TEXT,time INTEGER,kwh REAL,cost REAL,PRIMARY KEY(channel,id));
      CREATE TABLE IF NOT EXISTS alerts(channel TEXT,id TEXT,time INTEGER,message TEXT,PRIMARY KEY(channel,id));
      CREATE TABLE IF NOT EXISTS review_faults(channel TEXT PRIMARY KEY,fault TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS relay_history(channel TEXT,command_id TEXT,issued INTEGER,actor TEXT,state TEXT,mode TEXT,ack TEXT,ack_at INTEGER,PRIMARY KEY(channel,command_id));
      CREATE INDEX IF NOT EXISTS relay_history_time ON relay_history(channel,issued);
      CREATE TABLE IF NOT EXISTS calibration(channel TEXT PRIMARY KEY,body TEXT);
      CREATE TABLE IF NOT EXISTS profiles(channel TEXT,version TEXT,body TEXT,PRIMARY KEY(channel,version));
      CREATE TABLE IF NOT EXISTS active(channel TEXT PRIMARY KEY,version TEXT);
      CREATE TABLE IF NOT EXISTS sensor_calibration_versions(device TEXT NOT NULL,sensor TEXT NOT NULL,version TEXT NOT NULL,body TEXT NOT NULL,
        PRIMARY KEY(device,sensor,version));
      CREATE TABLE IF NOT EXISTS circuit_reference_versions(channel TEXT NOT NULL,version TEXT NOT NULL,body TEXT NOT NULL,
        PRIMARY KEY(channel,version));
      CREATE TABLE IF NOT EXISTS circuit_meter_samples(channel TEXT NOT NULL,id TEXT NOT NULL,time INTEGER NOT NULL,volts REAL NOT NULL,factor REAL,watts REAL,intended TEXT,stable INTEGER NOT NULL,source TEXT NOT NULL,voltage_at INTEGER,PRIMARY KEY(channel,id));
      CREATE INDEX IF NOT EXISTS meter_by_time ON circuit_meter_samples(channel,time);
      CREATE TABLE IF NOT EXISTS captures(channel TEXT,id TEXT,hash TEXT,received INTEGER,known INTEGER,boot TEXT,watts REAL,tariff REAL,profile TEXT,signal TEXT,output TEXT,PRIMARY KEY(channel,id));
      CREATE INDEX IF NOT EXISTS recent_gateway_boots ON captures(channel,received,boot) WHERE known=1;
      CREATE TABLE IF NOT EXISTS profile_changes(channel TEXT,changed INTEGER,version TEXT);
      CREATE INDEX IF NOT EXISTS profile_change_time ON profile_changes(channel,changed);
      INSERT INTO profile_changes SELECT channel,0,version FROM active WHERE channel NOT IN(SELECT channel FROM profile_changes);`);
    // A calibration row is replaced as each new session starts. Preserve terminal
    // attempts, including cancellations and failures, in the same SQLite write.
    this.db.exec(`CREATE TABLE IF NOT EXISTS calibration_attempts(
        channel TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(channel,id));
      CREATE TRIGGER IF NOT EXISTS journal_calibration_attempt AFTER INSERT ON calibration
      WHEN json_extract(NEW.body,'$.id') IS NOT NULL AND json_extract(NEW.body,'$.status') <> 'running'
      BEGIN
        INSERT OR REPLACE INTO calibration_attempts(channel,id,body)
          VALUES(NEW.channel,json_extract(NEW.body,'$.id'),NEW.body);
      END;
      INSERT OR IGNORE INTO calibration_attempts
        SELECT channel,json_extract(body,'$.id'),body FROM calibration
        WHERE json_extract(body,'$.id') IS NOT NULL AND json_extract(body,'$.status') <> 'running';`);
    if (source) {
      try { bindMeasurementSource(this, source); }
      catch (error) { this.db.close(); throw error; }
    }
    if (!recover) return;
    // A process restart invalidates an automatic command coordinator's intent.
    for (const row of this.all("SELECT channel,body FROM calibration")) {
      const s = readJSON(row);
      if (s.status === "running" && s.mode === "automatic")
        this.fail(
          row.channel,
          s,
          "Backend restarted; verify relay output and start a new session.",
        );
    }
  }
  one(sql, ...args) {
    return this.db.prepare(sql).get(...args);
  }
  all(sql, ...args) {
    return this.db.prepare(sql).all(...args);
  }
  run(sql, ...args) {
    return this.db.prepare(sql).run(...args);
  }
  tx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  close() {
    this.db.close();
  }
  session(k) {
    const s = readJSON(
      this.one("SELECT body FROM calibration WHERE channel=?", k),
    );
    if (s?.status === "running" && s.expires <= this.now()) {
      s.status = "expired";
      s.message = "Calibration timed out. Check the connection and start again.";
      s.armed = null;
      this.save(k, s);
    }
    return s;
  }
  save(k, s) {
    if (["complete", "failed", "cancelled", "expired"].includes(s.status) && !s.finishedAt)
      s.finishedAt = this.now();
    this.run(
      "INSERT OR REPLACE INTO calibration VALUES(?,?)",
      k,
      JSON.stringify(s),
    );
  }
  fail(k, s, message) {
    s.status = "failed";
    s.armed = null;
    s.message = message;
    this.save(k, s);
  }
  commitProfile(k, version, profile) {
    const [device,relay,ct]=k.split("/");
    const context=profile.context;
    const bulbs = context?.bulbs || [];
    const common = bulbs.length && bulbs.every(b => b.type && b.type === bulbs[0].type && Number(b.watts) === Number(bulbs[0].watts));
    const offsets = (profile.observations || []).map(o=>o.offset).filter(Number.isFinite);
    const tolerance = (context?.tolerancePct ?? 15) / 100;
    const sensor = profile.amperesPerCount == null ? null : {
      version, device, ct, sensorId:context?.sensorId ?? null, amperesPerCount:profile.amperesPerCount,
      adcOffset:offsets.length ? offsets.reduce((a,b)=>a+b,0)/offsets.length : null,
      noiseRmsCounts:profile.noise, repeatabilityCounts:profile.statistics?.onRange ?? null,
      minimumResolvableChangeAmps:profile.amperesPerCount*Math.max(0.5,(profile.statistics?.offRange ?? 0)/2,(profile.statistics?.onRange ?? 0)/2),
      absoluteAccuracyAmps:null, method:profile.conversion, referenceAmps:profile.referenceAmps, completedAt:profile.completedAt,
      operator:profile.operator, hardwareConfigurationVersion:context?.hardwareConfigurationVersion ?? null,
    };
    const circuit = {version,device,relay,ct,circuitId:context?.circuitId ?? null,bulbs:context?.bulbs ?? [],
      installedBulbs:bulbs.length, commonWatts:common ? Number(bulbs[0].watts) : null,
      healthyCurrentPerBulb:common && profile.referenceAmps > 0 ? profile.referenceAmps/bulbs.length : null,
      referenceVoltage:context?.referenceVoltage ?? null, voltageAt:context?.voltageAt ?? null,
      expectedRangeAmps:profile.referenceAmps>0 ? [profile.referenceAmps*(1-tolerance),profile.referenceAmps*(1+tolerance)] : null,
      referenceAmps:profile.referenceAmps,groupVersion:profile.groupVersion,
      offThreshold:profile.offThreshold,onThreshold:profile.onThreshold,sensorVersion:sensor?.version ?? null};
    profile.sensorCalibration = sensor;
    profile.circuitReference = circuit;
    this.db.exec("SAVEPOINT save_calibration_profile");
    try {
      if(sensor) this.run("INSERT INTO sensor_calibration_versions VALUES(?,?,?,?)",device,ct,version,JSON.stringify(sensor));
      this.run("INSERT INTO circuit_reference_versions VALUES(?,?,?)",k,version,JSON.stringify(circuit));
      this.run("INSERT INTO profiles VALUES(?,?,?)",k,version,JSON.stringify(profile));
      this.activate(k,version);
      this.db.exec("RELEASE save_calibration_profile");
    } catch(error) {
      this.db.exec("ROLLBACK TO save_calibration_profile; RELEASE save_calibration_profile");
      throw error;
    }
  }
  activate(k, version) {
    this.run("INSERT OR REPLACE INTO active VALUES(?,?)", k, version);
    this.run(
      "INSERT INTO profile_changes VALUES(?,?,?)",
      k,
      this.now(),
      version,
    );
  }
  profile(k) {
    return readJSON(
      this.one(
        "SELECT p.body FROM profiles p JOIN active a USING(channel,version) WHERE channel=?",
        k,
      ),
    );
  }
  activeTargets() {
    // Re-read through session() so an expired record cannot keep an operator locked out.
    return this.all("SELECT channel FROM calibration WHERE json_extract(body,'$.status')='running'")
      .map(({channel}) => ({ channel, session: this.session(channel) }))
      .filter(({session}) => session?.status === "running");
  }
  conflictingTarget(k, operator) {
    const [device, relay, ct] = k.split("/");
    return this.activeTargets().find(({channel,session}) => {
      if (channel === k) return false;
      const [otherDevice, otherRelay, otherCt] = channel.split("/");
      return (operator != null && session.operator === operator) ||
        (otherDevice === device && (otherRelay === relay || otherCt === ct));
    });
  }
  start(k, options, uid, gateway) {
    return this.tx(() => this.startExclusive(k, options, uid, gateway));
  }
  startExclusive(k, options, uid, gateway) {
    if (this.conflictingTarget(k, uid))
      throw clientError("Stop the other active calibration before starting this circuit.", 409);
    if (["running", "review"].includes(this.session(k)?.status))
      throw clientError("Calibration already active", 409);
    const observed = options.mode === "observed";
    if (
      observed &&
      (gateway.output !== "DISABLED" || options.confirmBench !== true)
    )
      throw clientError(
        "CT-only calibration requires an approved independently switched bench load and inhibited output",
        409,
      );
    if (!gateway.online || gateway.mode !== (observed ? "TEST" : "LIVE"))
      throw clientError(
        "A fresh gateway heartbeat in the selected calibration mode is required",
        409,
      );
    if (
      options.mode &&
      !["automatic", "guided", "observed"].includes(options.mode)
    )
      throw clientError("Unknown calibration mode");
    const reference = options.reference ?? null;
    if (reference !== null && (!Number.isFinite(reference) || reference <= 0))
      throw clientError("Enter a positive true RMS reference current");
    this.save(k, {
      id: randomUUID(),
      operator: uid,
      context: options.context ?? null,
      mode: options.mode || "guided",
      reviewProfile: options.reviewProfile === true,
      reviewAuto: options.reviewAuto === true,
      simulated: this.source ? this.source === "simulation" : options.simulated === true,
      ...(options.supervised ? { supervisionUntil: this.now() + 45000 } : {}),
      observations: [],
      gatewaySession: gateway.session,
      started: this.now(),
      expires: this.now() + 1800000,
      expect: "OFF",
      status: "running",
      reference,
      scale: options.scale || null,
      groupVersion: options.groupVersion ?? null,
      stabilizationMs: (options.stabilizationSeconds ?? 5) * 1000,
      sampleMs: (options.sampleSeconds ?? 0) * 1000,
      off: [],
      on: [],
      armed: null,
    });
  }
  collect(k, gateway, confirmation) {
    const s = this.session(k);
    if (s?.status !== "running" || s.mode === "automatic" || s.armed)
      throw clientError(
        "Guided calibration must be waiting for a capture",
        409,
      );
    const observed = s.mode === "observed";
    if (
      observed &&
      (confirmation?.observedState !== s.expect ||
        confirmation?.confirmObserved !== true)
    )
      throw clientError(
        "Confirm the actual bench load state before collecting this window",
        409,
      );
    if (
      !gateway.online ||
      gateway.mode !== (observed ? "TEST" : "LIVE") ||
      gateway.session !== s.gatewaySession ||
      gateway.output !== (observed ? "DISABLED" : s.expect) ||
      (!observed && gateway.pending)
    )
      throw clientError(
        "Wait for a fresh gateway report showing the requested output",
        409,
      );
    if (observed)
      s.observations.push({
        state: s.expect,
        confirmedAt: this.now(),
        operator: s.operator,
      });
    s.armed = this.now() + (s.stabilizationMs ?? 5000);
    s.windows = [];
    s.message = null;
    this.save(k, s);
  }
  capture(k, b, signal, timeKnown) {
    const s = this.session(k);
    if (
      !timeKnown ||
      s?.status !== "running" ||
      !s.armed ||
      (!b.bootId || !s.gatewaySession?.startsWith(b.bootId + "-")) ||
      b.timestamp < s.armed ||
      b.timestamp > this.now() ||
      this.now() - b.timestamp > 90000 ||
      b.output !== (s.mode === "observed" ? "DISABLED" : s.expect)
    )
      return;
    if (signal.clipped || signal.unstable) {
      s.windows = [];
      s.message =
        "Window rejected for clipping or unstable RMS; waiting for a clean window";
      this.save(k, s);
      return;
    }
    if (s.sampleMs > 0) {
      s.windows ||= [];
      const previous = s.windows.at(-1);
      if (previous && b.timestamp <= previous.time) return;
      if (previous && b.timestamp - previous.time > 90000) s.windows = [];
      s.windows.push({ time: b.timestamp, rms: signal.filteredRms });
      if (
        s.windows.length < 3 ||
        b.timestamp - s.windows[0].time < s.sampleMs
      ) {
        s.message =
          "Sampling " +
          s.expect +
          " load · " +
          Math.max(
            0,
            Math.ceil((s.sampleMs - b.timestamp + s.windows[0].time) / 1000),
          ) +
          " seconds remaining";
        this.save(k, s);
        return;
      }
    }
    const rms = s.windows?.length
      ? s.windows.map((w) => w.rms).sort((a, b) => a - b)[
          Math.floor(s.windows.length / 2)
        ]
      : signal.filteredRms;
    if (
      s.windows?.some((w) => Math.abs(w.rms - rms) > Math.max(2, rms * 0.25))
    ) {
      s.windows = [];
      s.message =
        "RMS varied across the collection interval. Hold the load steady for a new interval.";
      this.save(k, s);
      return;
    }
    s.message = null;
    if (s.mode === "observed") {
      const observation = s.observations.at(-1);
      if (!observation || observation.state !== s.expect || observation.batchId)
        return;
      observation.batchId = b.batchId;
      observation.capturedAt = b.timestamp;
      observation.filteredRms = rms;
      observation.offset = Number.isFinite(signal.offset) ? signal.offset : null;
    } else {
      s.observations.push({
        state: s.expect, batchId: b.batchId, capturedAt: b.timestamp,
        filteredRms: rms, offset: Number.isFinite(signal.offset) ? signal.offset : null, commandId: s.commandId ?? s.armCommand ?? null,
      });
    }
    (s.expect === "ON" ? s.on : s.off).push(rms);
    s.windows = [];
    s.expect = s.expect === "ON" ? "OFF" : "ON";
    s.armed = null;
    if (s.on.length === 3) {
      try {
        const profile = calibrate(s.off, s.on, s.reference);
        profile.context = s.context ?? null;
        profile.operator = s.operator;
        profile.profileVersion = s.id;
        profile.offReadings = s.off;
        profile.onReadings = s.on;
        profile.source =
          s.simulated ? "simulated" : s.mode === "observed" ? "operator-observed" : "reported-relay-output";
        profile.session = s.id;
        profile.groupVersion = s.groupVersion ?? null;
        if (s.scale) {
          profile.conversion = s.scale.method;
          profile.amperesPerCount = s.scale.factor;
          profile.scaleDetails = s.scale;
        } else
          profile.conversion =
            s.reference == null ? "relative" : "verified-reference";
        profile.observations = s.observations;
        profile.completedAt = this.now();
        const lastRms = s.observations.at(-1).filteredRms;
        profile.detectedAmps = profile.amperesPerCount == null ? null :
          Math.sqrt(Math.max(0, lastRms ** 2 - profile.noise ** 2)) * profile.amperesPerCount;
        if (s.reviewProfile) {
          s.candidate = profile;
          s.status = "review";
        } else {
          this.commitProfile(k,s.id,profile);
          s.status = "complete";
        }
      } catch (e) {
        s.status = "failed";
        s.message = e.message;
      }
    }
    this.save(k, s);
  }
  upgradeLegacy(c) {
    const k = path(c);
    if (this.upgraded.has(k)) return;
    this.tx(() => {
      // Milestone rows have derived energy but no receipt or rate snapshot.
      // Recover rates from a priced ON interval when available. Historical
      // classifications and totals are preserved until a new neighbour arrives.
      const legacyRows = this.db
        .prepare(
          `
        WITH ordered AS (
          SELECT id,time,rms,state,lead(id) OVER stream AS next_id,
            lead(time) OVER stream AS next_time,json_extract(body,'$.output') AS output
          FROM telemetry WHERE channel=? WINDOW stream AS (ORDER BY time,id)
        )
        SELECT t.*,i.kwh,i.cost FROM ordered t LEFT JOIN intervals i ON i.channel=? AND i.id=t.next_id
        WHERE NOT EXISTS (SELECT 1 FROM captures c WHERE c.channel=? AND c.id=t.id)
      `,
        )
        .iterate(k, k, k);
      for (const r of legacyRows) {
        const duration = r.next_time - r.time;
        const priced = r.state === "ON" && duration > 0 && r.kwh > 0;
        const watts = priced
          ? (r.kwh * 3600000000) / duration
          : (c.ratedWatts ?? null);
        const tariff = priced
          ? r.cost == null
            ? null
            : r.cost / r.kwh
          : (c.tariff ?? null);
        const boot =
          /^([a-f0-9]{8}-[a-f0-9]{8})-[a-f0-9]{8}-[0-9]+$/i.exec(r.id)?.[1] ??
          null;
        this.run(
          "INSERT INTO captures VALUES(?,?,NULL,NULL,1,?,?,?,NULL,NULL,?)",
          k,
          r.id,
          boot,
          watts,
          tariff,
          r.output,
        );
      }
    });
    this.upgraded.add(k);
  }
  ingest(c, b) {
    const k = path(c),
      now = this.now();
    if (
      !b ||
      b.deviceId !== c.device ||
      b.relayId !== c.relay ||
      b.ctId !== c.ct ||
      !validKey(b.batchId) ||
      !["OFF", "ON", "DISABLED"].includes(b.output)
    )
      throw clientError("Invalid gateway or channel");
    const legacy =
      b.timeKnown === undefined &&
      b.bootId === undefined &&
      b.sequence === undefined &&
      b.uptimeMs === undefined;
    if (
      !legacy &&
      (typeof b.timeKnown !== "boolean" ||
        !/^([0-9a-f]{8}-){1}[0-9a-f]{8}$/i.test(b.bootId) ||
        !Number.isSafeInteger(b.sequence) ||
        b.sequence < 1 ||
        b.sequence > 0xffffffff ||
        b.batchId !==
          b.bootId + "-" + b.sequence.toString(16).padStart(8, "0") ||
        !Number.isSafeInteger(b.uptimeMs) ||
        b.uptimeMs < 0)
    )
      throw clientError("Invalid batch identity");
    const known = legacy || b.timeKnown;
    if (
      !Number.isSafeInteger(b.timestamp) ||
      (known
        ? b.timestamp < 1700000000000 || b.timestamp > now + 5000
        : b.timestamp !== 0)
    )
      throw clientError("Invalid acquisition time");
    const summary=b.signal===undefined ? null : reportedSignal(b);
    const digest = createHash("sha256")
      .update(JSON.stringify(b, Object.keys(b).sort()) + (summary ? JSON.stringify(summary) : ""))
      .digest("hex");
    this.upgradeLegacy(c);
    const existing = this.one(
      "SELECT hash,received FROM captures WHERE channel=? AND id=?",
      k,
      b.batchId,
    );
    if (existing && existing.hash === null) {
      const original = this.one(
        "SELECT time,rms,body FROM telemetry WHERE channel=? AND id=?",
        k,
        b.batchId,
      );
      const stored = readJSON(original),
        measured = waveform(b);
      if (
        !known ||
        original.time !== b.timestamp ||
        Math.abs(original.rms - measured.rms) > 1e-8 ||
        (stored &&
          (stored.output !== b.output ||
            JSON.stringify(stored.samples) !== JSON.stringify(b.samples)))
      ) {
        throw clientError("Payload differs from stored milestone reading", 409);
      }
      // Bind the previously unreceipted row to its first matching replay.
      this.run(
        "UPDATE captures SET hash=?,received=? WHERE channel=? AND id=?",
        digest,
        now,
        k,
        b.batchId,
      );
      return now;
    }
    if (existing) {
      if (existing.hash !== digest)
        throw clientError("Conflicting batch ID", 409);
      return existing.received;
    }
    const signal = summary ?? waveform(b);
    return this.tx(() => {
      // A milestone database may already contain the snapshot without an acknowledgement.
      if (
        !this.one(
          "SELECT id FROM telemetry WHERE channel=? AND id=?",
          k,
          b.batchId,
        )
      ) {
        if (!summary) this.capture(k, b, signal, known);
        this.run(
          "INSERT INTO telemetry VALUES(?,?,?,?,?,?,?)",
          k,
          b.batchId,
          known ? b.timestamp : now,
          signal.rms,
          "UNKNOWN",
          null,
          JSON.stringify({
            ...signal,
            output: b.output,
            sampleRateHz: b.sampleRateHz,
            sampleCount: b.sampleCount,
            samples: b.samples,
          }),
        );
      }
      const version = known
        ? this.one(
            "SELECT version FROM profile_changes WHERE channel=? AND changed<=? ORDER BY changed DESC,rowid DESC LIMIT 1",
            k,
            b.timestamp,
          )?.version
        : null;
      this.run(
        "INSERT INTO captures VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        k,
        b.batchId,
        digest,
        now,
        Number(known),
        b.bootId ??
          /^([a-f0-9]{8}-[a-f0-9]{8})-[a-f0-9]{8}-[0-9]+$/i.exec(
            b.batchId,
          )?.[1] ??
          null,
        c.ratedWatts ?? null,
        c.tariff ?? null,
        version ?? null,
        JSON.stringify(signal),
        b.output,
      );
      if (known && c.supplyVoltage > 0) meterObservation(this,k,b.batchId,b.timestamp,{
        volts:c.supplyVoltage,factor:c.powerFactor,voltageAt:c.voltageAt,source:"configured"
      });
      this.reconcile(k, b.batchId);
      return now;
    });
  }
  reconcile(k, id) {
    let row = this.one(
      "SELECT * FROM telemetry WHERE channel=? AND id=?",
      k,
      id,
    );
    const preceding = this.one(
      `SELECT t.*,c.known,c.boot,c.watts,c.tariff FROM telemetry t LEFT JOIN captures c USING(channel,id)
      WHERE channel=? AND (time,id)<(?,?) AND coalesce(c.known,1)=1 ORDER BY time DESC,id DESC LIMIT 1`,
      k,
      row.time,
      row.id,
    );
    let previous = preceding;
    for (let i = 0; row; i++) {
      const meta = this.one(
        "SELECT * FROM captures WHERE channel=? AND id=?",
        k,
        row.id,
      );
      if (!meta) break;
      const elapsed = previous ? row.time - previous.time : null;
      const continuous =
        meta.known &&
        elapsed !== null &&
        elapsed >= 0 &&
        elapsed <= 90000 &&
        meta.boot === (previous.boot ?? null);
      const profile = meta.profile
        ? readJSON(
            this.one(
              "SELECT body FROM profiles WHERE channel=? AND version=?",
              k,
              meta.profile,
            ),
          )
        : null;
      const signal = JSON.parse(meta.signal);
      const result = signal
        ? classify(signal, profile, continuous ? previous.state : null)
        : { state: row.state, amps: row.amps };
      this.run(
        "UPDATE telemetry SET state=?,amps=? WHERE channel=? AND id=?",
        result.state,
        result.amps,
        k,
        row.id,
      );
      this.run("DELETE FROM intervals WHERE channel=? AND id=?", k, row.id);
      if (continuous && elapsed > 0) {
        const meter = this.one("SELECT volts,factor,watts FROM circuit_meter_samples WHERE channel=? AND id=?",k,previous.id);
        let watts=meter?.watts ?? null;
        if(watts==null && meter?.factor!=null && previous.amps!=null) watts=meter.volts*previous.amps*meter.factor;
        if(watts==null && previous.watts>0 && ["ON","OFF"].includes(previous.state))
          watts=previous.state==="ON" ? previous.watts : 0;
        if(watts!=null) {
          const kwh=watts*elapsed/3600000000;
          this.run("INSERT INTO intervals VALUES(?,?,?,?,?)",k,row.id,row.time,kwh,
            previous.tariff==null ? null : kwh*previous.tariff);
        }
      }
      if (signal) {
        this.run("DELETE FROM alerts WHERE channel=? AND id=?", k, row.id);
        const fault = signal.clipped
          ? "ADC clipping"
          : signal.unstable
            ? "Unstable waveform"
            : meta.output === "ON" && result.state === "OFF"
              ? "Relay ON with low current"
              : meta.output === "OFF" && result.state === "ON"
                ? "Current detected with relay OFF"
                : null;
        if (fault)
          this.run(
            "INSERT INTO alerts VALUES(?,?,?,?)",
            k,
            row.id,
            row.time,
            fault,
          );
      }
      if (!meta.known || (i >= 1 && result.state === row.state)) break;
      previous = { ...row, ...meta, state: result.state, amps:result.amps };
      row = this.one(
        `SELECT t.* FROM telemetry t LEFT JOIN captures c USING(channel,id) WHERE channel=?
        AND (time,id)>(?,?) AND coalesce(c.known,1)=1 ORDER BY time,id LIMIT 1`,
        k,
        row.time,
        row.id,
      );
    }
  }
  releaseRaw() {
    const now=this.now();
    if(now < (this.nextPrune ?? 0)) return;
    this.nextPrune=now+60000;
    this.run(
      "UPDATE telemetry SET body=NULL WHERE body IS NOT NULL AND time<?",
      now - 86400000,
    );
  }
  history(k, query = {}, limit = 120) {
    const {
      from = 0,
      to = 8640000000000000,
      before = 8640000000000000,
      beforeId = "~",
    } = query;
    return this.all(
      `SELECT t.id,time,rms,state,amps,c.output,coalesce(c.known,1) AS timeKnown,c.received
       FROM telemetry t LEFT JOIN captures c USING(channel,id) WHERE channel=? AND time>=? AND time<? AND (time,id)<(?,?) ORDER BY time DESC,id DESC LIMIT ?`,
      k,
      from,
      to,
      before,
      beforeId,
      limit,
    );
  }
  latestObservation(k) {
    const sample=this.one(`SELECT t.id,t.time,t.rms,t.state,t.amps,c.output,c.boot,c.known,c.known AS timeKnown,c.received,c.signal
      FROM telemetry t JOIN captures c USING(channel,id) WHERE t.channel=? ORDER BY t.time DESC,t.id DESC LIMIT 1`,k);
    if(sample?.signal) sample.signal=JSON.parse(sample.signal);
    return sample;
  }
  overview(k) {
    return {
      rows: this.history(k),
      raw: readJSON(
        this.one(
          "SELECT body FROM telemetry WHERE channel=? ORDER BY time DESC,id DESC LIMIT 1",
          k,
        ),
      ),
      energy: this.one(
        "SELECT sum(kwh) AS kwh,CASE WHEN count(cost)=count(*) THEN sum(cost) END AS cost FROM intervals WHERE channel=?",
        k,
      ),
      alerts: this.all(
        "SELECT time,message FROM alerts WHERE channel=? ORDER BY time DESC,id DESC LIMIT 10",
        k,
      ),
      session: this.session(k),
      profile: this.profile(k),
      versions: this.all(
        "SELECT version FROM profiles WHERE channel=? ORDER BY rowid DESC",
        k,
      ),
    };
  }
}
