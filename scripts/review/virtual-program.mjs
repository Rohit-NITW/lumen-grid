import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
export function readReceiverState(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
export function writeReceiverState(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
export function storeReceiverProgram(file, program, prior, channel, nowMs) {
  const p = program,
    seconds = nowMs / 1000;
  if (
    !(
      p?.schema === 1 ||
      (p?.schema === 2 && p.count === 0 && p.locked === false)
    ) ||
    p.mode !== "TEST" ||
    p.deviceId !== channel.device ||
    p.relayId !== channel.relay ||
    !Number.isSafeInteger(p.generation) ||
    p.generation < 1 ||
    p.generation < (prior?.generation ?? 0) ||
    !Number.isSafeInteger(p.start) ||
    !Number.isSafeInteger(p.end) ||
    p.start > seconds ||
    p.end <= seconds ||
    p.end - p.start > 8 * 86400 ||
    !Number.isSafeInteger(p.count) ||
    p.count < 0 ||
    p.count > 120 ||
    typeof p.locked !== "boolean" ||
    (p.locked && p.count)
  )
    return false;
  const spans = p.spans ?? [];
  if (
    !Array.isArray(spans) ||
    spans.length !== p.count ||
    spans.some(
      (span, i) =>
        !Array.isArray(span) ||
        span.length !== 2 ||
        !span.every(Number.isSafeInteger) ||
        span[0] >= span[1] ||
        span[0] < p.start ||
        span[1] > p.end ||
        (i > 0 && span[0] < spans[i - 1][1]),
    )
  )
    return false;
  if (p.generation === prior?.generation) {
    if (!isDeepStrictEqual(prior, p))
      throw Error("Conflicting stored schedule generation");
    return true;
  }
  writeReceiverState(file, p);
  return true;
}
