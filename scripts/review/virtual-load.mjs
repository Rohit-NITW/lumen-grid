// Models the bench load only. The virtual receiver always reports DISABLED as its relay output.
export function virtualLampState({
  calibration,
  program,
  manual,
  now,
  background,
}) {
  if (calibration?.status === "running" && calibration.mode === "observed")
    return calibration.expect === "ON";
  if (program?.locked) return false;
  if (manual && manual.generation === (program?.generation || 0))
    return manual.on;
  const seconds = now / 1000;
  if (program && program.start <= seconds && seconds < program.end)
    return (program.spans || []).some(
      ([begin, end]) => begin <= seconds && seconds < end,
    );
  return background;
}
