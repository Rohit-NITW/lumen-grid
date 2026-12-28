// Local review transport only. Two 12-bit ADC readings occupy exactly three bytes.
const sampleCount = 400;
const prefix = "u12be64:";
const wirePattern = /^u12be64:[A-Za-z0-9_-]{800}$/;

export function packReviewWaveform(frame) {
  if (frame.sampleCount !== sampleCount || frame.adcBits !== 12 ||
      frame.sampleRateHz !== 2000 || !Array.isArray(frame.samples) ||
      frame.samples.length !== sampleCount ||
      frame.samples.some(n => !Number.isInteger(n) || n < 0 || n > 4095))
    throw Error("Expected exactly 400 unsigned 12-bit review samples at 2000 Hz");
  const bytes = Buffer.alloc(600);
  for (let i = 0, offset = 0; i < sampleCount; i += 2, offset += 3) {
    const first = frame.samples[i], second = frame.samples[i + 1];
    bytes[offset] = first >> 4;
    bytes[offset + 1] = ((first & 15) << 4) | (second >> 8);
    bytes[offset + 2] = second & 255;
  }
  const {samples, ...metadata} = frame;
  return { ...metadata, reviewSamples: prefix + bytes.toString("base64url") };
}

export function unpackReviewWaveform(frame) {
  if (!frame || Array.isArray(frame.samples)) return frame;
  if (frame.sampleCount !== sampleCount || frame.adcBits !== 12 ||
      frame.sampleRateHz !== 2000 || typeof frame.reviewSamples !== "string" || !wirePattern.test(frame.reviewSamples))
    throw Error("Invalid packed review waveform");
  const bytes = Buffer.from(frame.reviewSamples.slice(prefix.length), "base64url");
  const samples = [];
  for (let i = 0; i < bytes.length; i += 3) {
    samples.push((bytes[i] << 4) | (bytes[i + 1] >> 4));
    samples.push(((bytes[i + 1] & 15) << 8) | bytes[i + 2]);
  }
  const {reviewSamples, ...metadata} = frame;
  return { ...metadata, samples };
}
