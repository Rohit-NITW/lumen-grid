export function formatHours(hours) {
  if (hours == null || !Number.isFinite(Number(hours))) return "—";
  const minutes = Math.round(Number(hours) * 60);
  const whole = Math.floor(minutes / 60),
    remainder = minutes % 60;
  const parts = [];
  if (whole) parts.push(whole + (whole === 1 ? " hour" : " hours"));
  if (remainder || !whole)
    parts.push(remainder + (remainder === 1 ? " minute" : " minutes"));
  return parts.join(" ");
}

export function energyChange(current, previous) {
  // Compare observed energy only when both periods have nearly complete, similar coverage.
  if (
    !(current?.coveragePercent >= 95 && previous?.coveragePercent >= 95) ||
    Math.abs(current.coveragePercent - previous.coveragePercent) > 2 ||
    current.kwh == null ||
    !(previous.kwh > 0)
  )
    return null;
  return 100 * (current.kwh / previous.kwh - 1);
}
