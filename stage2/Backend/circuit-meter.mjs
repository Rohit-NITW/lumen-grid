// An observation is paired with the same immutable waveform ID, circuit and capture time.
// A hardware adapter can supply these fields after verifying its meter and controller.
export function meterObservation(store, channel, id, time, reading) {
  if (!reading || !Number.isSafeInteger(time)) return;
  const {
    volts,
    factor = null,
    watts = null,
    intended = null,
    stable = false,
    source,
  } = reading;
  if (
    !["simulated-meter", "verified-meter", "configured"].includes(source) ||
    (source === "simulated-meter" && store.source !== "simulation") ||
    (source === "verified-meter" && store.source !== "physical") ||
    !Number.isFinite(volts) ||
    volts <= 0 ||
    volts > 1000 ||
    (factor !== null &&
      (!Number.isFinite(factor) || factor <= 0 || factor > 1)) ||
    (watts !== null && (!Number.isFinite(watts) || watts < 0)) ||
    (intended !== null && !["ON", "OFF"].includes(intended))
  )
    throw Error("Invalid circuit meter observation");
  store.run(
    "INSERT OR IGNORE INTO circuit_meter_samples(channel,id,time,volts,factor,watts,intended,stable,source,voltage_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    channel,
    id,
    time,
    volts,
    factor,
    watts,
    intended,
    Number(stable === true),
    source,
    reading.voltageAt ?? (source === "configured" ? null : time),
  );
}

export function circuitPower(amps, meter, configured, profile) {
  const linked =
    meter && ["simulated-meter", "verified-meter"].includes(meter.source)
      ? meter
      : null;
  const nominal =
    configured?.supply_voltage != null
      ? Number(configured.supply_voltage)
      : null;
  const volts = linked?.volts ?? nominal;
  const factor =
    linked?.factor ??
    (configured?.power_factor == null ? null : Number(configured.power_factor));
  const apparent =
    Number.isFinite(amps) && Number.isFinite(volts) ? volts * amps : null;
  return {
    volts,
    voltageSource: linked?.source ?? (nominal != null ? "configured" : null),
    voltageAt: linked?.time ?? configured?.electrical_configured_at ?? null,
    manualVolts: profile?.context?.referenceVoltage ?? null,
    manualVoltageAt: profile?.context?.voltageAt ?? null,
    factor,
    factorSource:
      linked?.factor != null
        ? linked.source
        : factor != null
          ? "configured"
          : null,
    apparentVA: apparent,
    activeWatts:
      linked?.watts ??
      (apparent != null && factor != null ? apparent * factor : null),
    powerSource:
      linked?.watts != null
        ? linked.source
        : apparent != null && factor != null
          ? "estimated"
          : null,
  };
}
