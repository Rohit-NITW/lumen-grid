// Models the bench load only. The virtual receiver always reports DISABLED as its relay output.
export function virtualLampState({
  calibration,
  program,
  manual,
  now,
  background,
  lastKnown=false,
}) {
  if (calibration?.status === "running" && calibration.mode === "observed")
    return calibration.expect === "ON";
  if (program?.locked) return false;
  if (manual && manual.generation === (program?.generation || 0))
    return manual.on;
  if (program?.schema===2) return lastKnown;
  const seconds = now / 1000;
  if (program && program.start <= seconds && seconds < program.end)
    return (program.spans || []).some(
      ([begin, end]) => begin <= seconds && seconds < end,
    );
  if (program && seconds >= program.end) return false;
  if (program) return lastKnown;
  return background;
}
