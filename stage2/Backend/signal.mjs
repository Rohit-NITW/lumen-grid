function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

export function waveform(b) {
  const { samples, sampleRateHz: hz, adcBits: bits } = b;
  if (
    bits !== 12 ||
    hz !== 2000 ||
    !Array.isArray(samples) ||
    samples.length !== 400 ||
    samples.length !== b.sampleCount ||
    !samples.every((x) => Number.isInteger(x) && x >= 0 && x < 2 ** bits)
  ) {
    throw Error("Expected 400 unsigned 12-bit samples at 2000 Hz");
  }
  const offset = samples.reduce((a, b) => a + b) / samples.length;
  const rms = Math.sqrt(
    samples.reduce((s, x) => s + (x - offset) ** 2, 0) / samples.length,
  );
  // Median of ten mains-cycle RMS values attenuates isolated bursts while retaining
  // harmonics within each cycle. Keep whole-window RMS for instrument comparison.
  const cycles = [];
  for (let i = 0; i < samples.length; i += 40) {
    const cycle = samples.slice(i, i + 40);
    cycles.push(
      Math.sqrt(
        cycle.reduce((s, x) => s + (x - offset) ** 2, 0) / cycle.length,
      ),
    );
  }
  const filteredRms = median(cycles),
    mad = median(cycles.map((x) => Math.abs(x - filteredRms)));
  const clipped = samples.some((x) => x <= 1 || x >= 4094);
  const unstable =
    mad > Math.max(1, filteredRms * 0.2) ||
    Math.abs(rms - filteredRms) > Math.max(2, filteredRms * 0.25);
  return { offset, rms, filteredRms, cycleMad: mad, clipped, unstable };
}

export function calibrate(off, on, reference) {
  if (
    off.length !== 3 ||
    on.length !== 3 ||
    ![...off, ...on].every((x) => Number.isFinite(x) && x >= 0)
  )
    throw Error("Three valid OFF and ON cycles required");
  const low = Math.max(...off),
    high = Math.min(...on),
    span = high - low;
  if (span <= Math.max(2, Math.max(...on) - high, low - Math.min(...off)))
    throw Error(
      "Overlapping or unstable ADC bands; check sensor gain and repeat calibration",
    );
  if (reference != null && (!Number.isFinite(reference) || reference <= 0))
    throw Error("Reference current must be positive");
  const noise = median(off),
    baseline = median(on);
  return {
    noise,
    baseline,
    statistics: {
      meanOff: off.reduce((sum, v) => sum + v, 0) / off.length,
      meanOn: on.reduce((sum, v) => sum + v, 0) / on.length,
      medianOff: noise,
      medianOn: baseline,
      offRange: low - Math.min(...off),
      onRange: Math.max(...on) - high,
      separation: span,
      separationToSpread:
        span / Math.max(1, low - Math.min(...off), Math.max(...on) - high),
      quality:
        span > 3 * Math.max(1, low - Math.min(...off), Math.max(...on) - high)
          ? "High separation"
          : "Accepted separation",
    },
    offThreshold: low + span / 3,
    onThreshold: low + (span * 2) / 3,
    referenceAmps: reference ?? null,
    amperesPerCount:
      reference == null
        ? null
        : reference / Math.sqrt(baseline ** 2 - noise ** 2),
  };
}

export function classify(signal, profile, previous) {
  if (signal.clipped || signal.unstable || !profile)
    return { state: "UNKNOWN", amps: null };
  const rms = signal.filteredRms ?? signal.rms;
  const state =
    rms >= profile.onThreshold
      ? "ON"
      : rms <= profile.offThreshold
        ? "OFF"
        : (previous ?? "UNKNOWN");
  return {
    state,
    amps:
      profile.amperesPerCount == null
        ? null
        : Math.sqrt(Math.max(0, rms ** 2 - profile.noise ** 2)) *
          profile.amperesPerCount,
  };
}

export function reportedSignal(frame) {
  const s=frame.signal, nums=["offset","rms","filteredRms","cycleMad"];
  if (!s || Object.keys(s).length!==6 || frame.samples!==undefined || frame.reviewSamples!==undefined ||
      frame.adcBits!==12 || frame.sampleCount!==400 || frame.sampleRateHz!==2000 ||
      nums.some(k=>!Number.isFinite(s[k]) || s[k]<0 || s[k]>4095) ||
      typeof s.clipped!=="boolean" || typeof s.unstable!=="boolean")
    throw Error("Invalid device-computed CT signal");
  return Object.fromEntries([...nums,"clipped","unstable"].map(k=>[k,s[k]]));
}
