// One ordered pass per hardware circuit. Keeping its previous capture in memory avoids a
// disk-backed window sort and a second pass over the large waveform table on long reports.
export function readCircuitBuckets(store, channels, range) {
  if (!store || !channels.length) return [];
  const db = store.db,
    { start, end, step } = range;
  const scan =
    db.prepare(`SELECT t.id,t.time,t.state,t.amps,c.profile,i.kwh,i.cost
    FROM telemetry t INDEXED BY by_time
    CROSS JOIN captures c ON c.channel=t.channel AND c.id=t.id AND c.known=1
    LEFT JOIN intervals i ON i.channel=t.channel AND i.id=t.id
    WHERE t.channel=? AND t.time BETWEEN ? AND ? ORDER BY t.time,t.id`);
  const alerts = db.prepare(
    "SELECT id FROM alerts WHERE channel=? AND time>=? AND time<?",
  );
  const meters = db.prepare(
    "SELECT id,volts,watts,factor,source FROM circuit_meter_samples WHERE channel=? AND time BETWEEN ? AND ?",
  );
  const references = db.prepare(
    "SELECT version,json_extract(body,'$.referenceAmps') ref FROM profiles WHERE channel=?",
  );
  const output = [];
  for (const channel of channels) {
    const flags = new Set(alerts.all(channel, start, end).map((r) => r.id));
    const readings = new Map(
      meters.all(channel, start - 90000, end + 90000).map((r) => [r.id, r]),
    );
    const profileAmps = new Map(
      references.all(channel).map((r) => [r.version, r.ref]),
    );
    const bins = new Map();
    function bin(index) {
      let b = bins.get(index);
      if (!b) {
        b = empty();
        b.channel = channel;
        b.n = index;
        bins.set(index, b);
      }
      return b;
    }
    let previous = null,
      previousMeter = null;
    for (const row of scan.iterate(channel, start - 90000, end + 90000)) {
      const { id, time, state, amps } = row,
        meter = readings.get(id);
      if (time >= start && time < end) {
        const b = bin(Math.floor((time - start) / step));
        b.samples++;
        if (amps != null) {
          b.measured++;
          b.ampTotal += amps;
          if (b.low == null || amps < b.low) b.low = amps;
          if (b.high == null || amps > b.high) b.high = amps;
        }
        const ref = profileAmps.get(row.profile);
        if (ref != null) {
          b.referenceCount++;
          b.referenceTotal += ref;
        }
        if (state === "ON") b.onSamples++;
        if (flags.has(id)) b.faults++;
        if (
          meter?.source === "verified-meter" ||
          meter?.source === "simulated-meter"
        ) {
          b.voltageCount++;
          b.voltageTotal += meter.volts;
          if (meter.watts != null) {
            b.powerCount++;
            b.powerTotal += meter.watts;
          }
        }
      }
      if (
        row.kwh != null &&
        previous &&
        previous.time < end &&
        time > start &&
        time > previous.time
      ) {
        const elapsed = time - previous.time,
          last = Math.min(end, time);
        const method =
          previousMeter?.watts != null
            ? previousMeter.source
            : previousMeter?.factor != null && previous.amps != null
              ? "voltage-current-pf"
              : "rated-load";
        let first = Math.max(start, previous.time);
        while (first < last) {
          const n = Math.floor((first - start) / step),
            next = Math.min(last, start + (n + 1) * step);
          const ms = next - first,
            b = bin(n),
            fraction = ms / elapsed;
          b.coveredMs += ms;
          if (previous.state === "ON") b.onMs += ms;
          if (previous.state === "ON" || previous.state === "OFF")
            b.knownStateMs += ms;
          b.kwh += row.kwh * fraction;
          if (row.cost != null) b.cost += row.cost * fraction;
          else b.missingTariff = true;
          b.methods.add(method);
          first = next;
        }
      }
      previous = row;
      previousMeter = meter;
    }
    for (const b of bins.values()) {
      if (b.missingTariff) b.cost = null;
      b.methods = [...b.methods].join(",");
      output.push(b);
    }
  }
  return output;
}

function empty() {
  return {
    samples: 0,
    measured: 0,
    ampTotal: 0,
    referenceTotal: 0,
    referenceCount: 0,
    onSamples: 0,
    faults: 0,
    voltageCount: 0,
    voltageTotal: 0,
    powerCount: 0,
    powerTotal: 0,
    coveredMs: 0,
    onMs: 0,
    knownStateMs: 0,
    kwh: 0,
    cost: 0,
    missingTariff: false,
    methods: new Set(),
    low: null,
    high: null,
  };
}

function add(total, r) {
  for (const key of [
    "samples",
    "measured",
    "ampTotal",
    "referenceTotal",
    "referenceCount",
    "onSamples",
    "faults",
    "voltageCount",
    "voltageTotal",
    "powerCount",
    "powerTotal",
    "coveredMs",
    "onMs",
    "knownStateMs",
    "kwh",
    "cost",
  ])
    total[key] += r[key] ?? 0;
  if (r.low != null) total.low = Math.min(total.low ?? Infinity, r.low);
  if (r.high != null) total.high = Math.max(total.high ?? -Infinity, r.high);
  if (r.coveredMs && r.cost == null) total.missingTariff = true;
  if (r.methods)
    for (const method of r.methods.split(",")) total.methods.add(method);
}

function summarize(total, possibleMs) {
  const amps = total.measured ? total.ampTotal / total.measured : null;
  const reference = total.referenceCount
    ? total.referenceTotal / total.referenceCount
    : null;
  return {
    samples: total.samples,
    measured: total.measured,
    amps,
    min: total.low,
    max: total.high,
    peak: total.high,
    reference,
    deviation:
      reference > 0 && amps != null ? (amps / reference - 1) * 100 : null,
    faults: total.samples ? total.faults : null,
    onSamples: total.onSamples,
    coverage: total.coveredMs,
    coverageMs: total.coveredMs,
    coveragePercent: possibleMs
      ? Math.min(100, (100 * total.coveredMs) / possibleMs)
      : null,
    onHours: total.knownStateMs ? total.onMs / 3600000 : null,
    watts: total.coveredMs ? (total.kwh * 3600000000) / total.coveredMs : null,
    voltageCount: total.voltageCount,
    powerCount: total.powerCount,
    volts: total.voltageCount ? total.voltageTotal / total.voltageCount : null,
    meterWatts: total.powerCount ? total.powerTotal / total.powerCount : null,
    kwh: total.coveredMs ? total.kwh : null,
    cost: total.coveredMs && !total.missingTariff ? total.cost : null,
    methods: [...total.methods].sort(),
  };
}

export function aggregateCircuits(store, groups, range) {
  const channel = (g) =>
    g.ct_key && !g.sensor_shared
      ? [g.device_id, g.relay_key, g.ct_key].join("/")
      : null;
  const byChannel = new Map(
    groups.map((g) => [channel(g), empty()]).filter(([key]) => key != null),
  );
  const { start, end, step } = range;
  const bins = Array.from({ length: Math.ceil((end - start) / step) }, empty),
    total = empty();
  for (const r of readCircuitBuckets(store, [...byChannel.keys()], range)) {
    add(byChannel.get(r.channel), r);
    add(bins[r.n], r);
    add(total, r);
  }
  const rows = bins.map((b, i) => ({
    time: start + i * step,
    ...summarize(b, Math.min(step, end - start - i * step) * groups.length),
  }));
  const circuits = groups.map((g) => {
    const c = byChannel.get(channel(g));
    return {
      groupId: g.id,
      device: g.device_id,
      controllerLabel: g.controller_display_id || g.device_id,
      relay: g.relay_key,
      ct: g.ct_key,
      name: g.name,
      location: g.location_name,
      division: g.division_name,
      ...summarize(c || empty(), end - start),
    };
  });
  return {
    ...range,
    scope: { circuitCount: groups.length, independentCount: byChannel.size },
    rows,
    circuits,
    totals: {
      ...summarize(total, (end - start) * groups.length),
      monitoredCircuits: circuits.filter(
        (c) => c.samples > 0 || c.coverageMs > 0,
      ).length,
    },
  };
}
