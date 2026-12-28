// Pure protocol functions shared by the screen and its offline checks.
export const BASE = "relayStage1/LG001/RLY1";
export const SERVER_TIME = { ".sv": "timestamp" };
export function isOnline(connected, offsetReady, h, now) {
  return Boolean(connected && offsetReady && h && ["TEST","LIVE"].includes(h.mode) &&
    Number.isInteger(h.lastSeen) && Number.isInteger(h.heartbeatMs) &&
    h.heartbeatMs >= 5000 && h.heartbeatMs <= 60000 &&
    /^[a-f0-9]{8}-[a-f0-9]{8}-[a-f0-9]{8}$/.test(h.session) &&
    now >= h.lastSeen - 1500 && now - h.lastSeen < 3 * h.heartbeatMs);
}
export function matches(c, a) {
  return Boolean(c && a && c.commandId === a.commandId && c.session === a.session &&
    c.mode === a.mode && c.sequence === a.sequence && c.state === a.requestedState);
}
export function pending(h, c, a, now) {
  return Boolean(h && c && h.session === c.session && h.mode === c.mode &&
    c.expiresAt > now && !matches(c, a));
}
export function commandFor(h, prior, id, state, now) {
  if (!["ON","OFF"].includes(state) || !/^[-a-zA-Z0-9_]{20}$/.test(id)) throw Error("Invalid relay command.");
  if (!h) return {deviceId:"LG001", relay:"RLY1", commandId:id, state, mode:"WEB_ONLY", issuedAt:SERVER_TIME};
  if (!Number.isInteger(h.commandTimeoutMs) || h.commandTimeoutMs < 8000 || h.commandTimeoutMs > 60000)
    throw Error("Invalid device command timeout.");
  const sequence = prior && prior.session === h.session ? prior.sequence + 1 : 1;
  return {deviceId:"LG001", relay:"RLY1", state, commandId:id, issuedAt:SERVER_TIME,
    expiresAt:Math.floor(now + h.commandTimeoutMs - 1500), sequence, mode:h.mode, session:h.session};
}
export function outcome(c, a, now, currentSession) {
  if (!c) return {tone:"neutral", text:"Waiting for a command."};
  if (matches(c,a)) {
    if (a.result === "TEST_RECEIVED" && a.mode === "TEST" && a.appliedState === "DISABLED")
      return {tone:"ok",text:c.state+" command received by ESP32. Physical relay disabled."};
    if (a.result === "APPLIED" && a.mode === "LIVE" && a.appliedState === c.state)
      return {tone:"ok",text:"Relay "+c.state+" command acknowledged. GPIO readback "+a.appliedState+"."};
    if (a.result === "INTERRUPTED") return {tone:"bad",text:"Device restarted during processing. Previous output is unknown."};
    return {tone:"bad",text:"Device reported "+a.result+". Reported output "+a.appliedState+"."};
  }
  if (currentSession && currentSession !== c.session) return {tone:"warn",text:"Previous session. This command cannot run in the current session."};
  if (now >= c.expiresAt) return {tone:"warn",text:"Timed out waiting for a matching acknowledgement. Output is unconfirmed."};
  return {tone:"wait",text:"Waiting for device acknowledgement…"};
}
