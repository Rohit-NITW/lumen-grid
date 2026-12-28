import { z } from "zod";
import SunCalc from "../vendor/suncalc/suncalc-1.9.0.cjs";
const dayMs = 86400000,
  minute = 60000;
const validDay = (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export const daySchema = z
  .string()
  .refine(validDay, "Use a valid calendar date.");
const boundary = z
  .object({
    basis: z.enum(["fixed", "sunrise", "sunset"]),
    minute: z.number().int().min(0).max(1439),
    offset: z.number().int().min(-720).max(720).default(0),
  })
  .strict();
const interval = z
  .object({
    start: boundary,
    end: boundary,
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    from: daySchema.nullable().default(null),
    to: daySchema.nullable().default(null),
  })
  .strict()
  .refine(
    (i) => !i.from || !i.to || i.from <= i.to,
    "The last date must follow the first.",
  );
export const scheduleSchema = z
  .object({ intervals: z.array(interval).max(12) })
  .strict();
const formatters = new Map();
function parts(ts, timezone) {
  if (!formatters.has(timezone))
    formatters.set(
      timezone,
      new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
    );
  return Object.fromEntries(
    formatters
      .get(timezone)
      .formatToParts(ts)
      .map((p) => [p.type, p.value]),
  );
}
export function dayAt(t, z) {
  const p = parts(t, z);
  return p.year + "-" + p.month + "-" + p.day;
}
export function shift(day, n) {
  return new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);
}
function localMinutes(t, z) {
  const p = parts(t, z);
  return Number(p.hour) * 60 + Number(p.minute);
}
function offsetAt(t, z) {
  const p = parts(t, z);
  return (
    Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) -
    Math.floor(t / minute) * minute
  );
}
export function instant(day, minutes, z) {
  const target = Date.parse(day) + minutes * minute;
  const offsets = new Set([
    offsetAt(target - dayMs, z),
    offsetAt(target, z),
    offsetAt(target + dayMs, z),
  ]);
  const valid = [...offsets]
    .map((offset) => target - offset)
    .filter((t) => t + offsetAt(t, z) === target);
  return valid.length ? Math.min(...valid) : null; // Spring gaps have no instant; fall overlaps take first occurrence.
}
export function solarDay(day, site, correction) {
  const noon=instant(day,720,site.timezone);
  const times=noon==null ? {} : SunCalc.getTimes(new Date(noon),site.latitude,site.longitude);
  const minuteAt = value => value && Number.isFinite(+value) ? localMinutes(+value,site.timezone) : null;
  return {day, sunrise:correction?.sunrise ?? minuteAt(times.sunrise), sunset:correction?.sunset ?? minuteAt(times.sunset),
    source:correction?.source ?? "calculated"};

}
export function calendar(first, count, site, corrections = {}) {
  return Array.from({ length: count }, (_, n) => {
    const d = shift(first, n);
    return solarDay(d, site, corrections[d]);
  });
}
function point(boundary, day, site, corrections) {
  let m = boundary.minute;
  if (boundary.basis !== "fixed") {
    if (site.latitude == null || site.longitude == null)
      throw Error("Save location coordinates before using sunrise or sunset.");
    m = solarDay(day, site, corrections[day])[boundary.basis];
    if (m == null) return null;
  }
  const time = instant(day, m, site.timezone);
  return time == null ? null : time + boundary.offset * minute;
}
export function windows(schedule, site, corrections, from, to) {
  const out = [],
    skipped = new Set();
  for (
    let day = shift(dayAt(from, site.timezone), -2),
      last = shift(dayAt(to, site.timezone), 1);
    day <= last;
    day = shift(day, 1)
  ) {
    for (const [index, i] of schedule.intervals.entries()) {
      if (
        !i.days.includes(new Date(day).getUTCDay()) ||
        (i.from && day < i.from) ||
        (i.to && day > i.to)
      )
        continue;
      const a = point(i.start, day, site, corrections);
      let b = point(i.end, day, site, corrections);
      if (a != null && b != null && a === b)
        throw Error(
          "Choose different start and end times (interval " +
            (index + 1) +
            ").",
        );
      if (a != null && b != null && b < a)
        b = point(i.end, shift(day, 1), site, corrections);
      if (a == null || b == null) {
        skipped.add(day);
        continue;
      }
      if (a < to && b > from) out.push([Math.max(a, from), Math.min(b, to)]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  for (let n = 1; n < out.length; n++)
    if (out[n][0] < out[n - 1][1])
      throw Error(
        "Overlapping intervals on " + dayAt(out[n][0], site.timezone),
      );
  return { spans: out, skipped: [...skipped] };
}
export function fixed(start, end, days = [0, 1, 2, 3, 4, 5, 6]) {
  return {
    start: { basis: "fixed", minute: start, offset: 0 },
    end: { basis: "fixed", minute: end, offset: 0 },
    days,
    from: null,
    to: null,
  };
}
export function layer(spans, from, to, overrides, locked) {
  if (locked) return [];
  const active = overrides.filter((o) => o.end > from && o.start < to);
  const edges = [
    ...new Set([
      from,
      to,
      ...spans.flat(),
      ...active.flatMap((o) => [Math.max(from, o.start), Math.min(to, o.end)]),
    ]),
  ].sort((a, b) => a - b);
  const result = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const t = edges[i],
      v = active.find((o) => o.start <= t && t < o.end);
    const on = v ? v.state === "ON" : spans.some(([a, b]) => a <= t && b > t);
    if (on) {
      if (result.at(-1)?.[1] === t) result.at(-1)[1] = edges[i + 1];
      else result.push([t, edges[i + 1]]);
    }
  }
  return result;
}
