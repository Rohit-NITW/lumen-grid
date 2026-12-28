import { useEffect, useRef, useState } from "react";
import { CheckCircle2, SlidersHorizontal } from "lucide-react";
import { useApp } from "../context";
import { saveFile } from "./report-export";
import { api, errorMessage } from "../api";
import { Button, Modal } from "./UI";
import "./calibration.css";

const modeNames = {
  simulation: "Local simulation",
  observed: "Independent test load",
  live: "Commissioned live circuit",
};

function referenceAmps(value, unit) {
  const match = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*(mA|A)?\s*$/i.exec(value);
  if (!match) return null;
  const amps = Number(match[1]) / ((match[2] || unit).toLowerCase() === "ma" ? 1000 : 1);
  return Number.isFinite(amps) && amps > 0 ? amps : null;
}

export default function CalibrationWizardButton({ endpoint, bulb, location }) {
  const {t} = useApp();
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="secondary" disabled={!endpoint} onClick={() => setOpen(true)}>
      <SlidersHorizontal size={18} /> {t("Calibrate Light")}
    </Button>
    {open && <Wizard key={endpoint} {...{ endpoint, bulb, location }} onClose={() => setOpen(false)} />}
  </>;
}
export function Wizard({ endpoint, bulb, location, onClose, embedded = false, onLock, onUnlock,
  controllerName, onAnotherRelay, onChangeController, onViewHistory }) {
  const { t, advanced, language } = useApp();
  const locale = language + "-IN";
  const current = value => Number.isFinite(value) ? value.toLocaleString(locale,{maximumFractionDigits:6}) + " A" : t("Unavailable");
  const [step, setStep] = useState(embedded ? 3 : 1), [snapshot, setSnapshot] = useState(null);
  const [reading, setReading] = useState(""), [unit, setUnit] = useState("A");
  const [voltage, setVoltage] = useState("");
  const validVoltage = voltage === "" || (Number(voltage) > 0 && Number(voltage) <= 1000);
  const [error, setError] = useState(""), [fetchError, setFetchError] = useState("");
  const [revision, setRevision] = useState(0), [busy, setBusy] = useState(false);
  const [previous, setPrevious] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const busyRef = useRef(false), resumed = useRef(false), confirmedVersion = useRef(null);
  const poll = useRef(null), pending = useRef(null), awaitingSession = useRef(false);
  useEffect(() => () => pending.current?.abort(), [endpoint]);
  const refresh = () => setRevision(v => v + 1);
  const session = snapshot?.session;
  const running = session?.status === "running";
  useEffect(() => {
    const controller = new AbortController();
    poll.current = controller;
    let timer;
    async function load() {
      try {
        const { data } = await api.get(endpoint + "/calibration", { signal: controller.signal, timeout: 8000 });
        if (controller.signal.aborted) return;
        if (embedded && !resumed.current) confirmedVersion.current = data.group?.version;
        if (embedded && ["running", "review"].includes(data.session?.status)) onLock?.();
        else if (embedded && !busyRef.current) onUnlock?.();
        setSnapshot(data);
        setFetchError("");
        if (["running", "review"].includes(data.session?.status)) setStep(4);
        if (awaitingSession.current && !data.session) {
          setError("The calibration session could not be found. Review this circuit and try again.");
          setStep(embedded ? 3 : 2);
        }
        awaitingSession.current = false;
        resumed.current = true;
      } catch (e) {
        if (!controller.signal.aborted) setFetchError(errorMessage(e));
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, document.hidden ? 9000 : 2200);
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [endpoint, revision]);
  useEffect(() => {
    if (!running || !session.supervisionUntil || !snapshot.owned) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (!document.hidden) api.post(endpoint + "/supervise", { sessionId: session.id }, {timeout: 8000, signal: controller.signal})
        .catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); });
    }, 12000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [endpoint, running, session?.id, !!session?.supervisionUntil, snapshot?.owned]);
  async function act(action, body = {}) {
    if (busyRef.current) return false;
    // A read begun before a command must not unlock the picker or paint a stale result.
    poll.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await api.post(endpoint + "/" + action, body, { timeout: 12000, signal: controller.signal });
      return !controller.signal.aborted;
    } catch (e) {
      if (!controller.signal.aborted) setError(errorMessage(e));
      return false;
    } finally {
      busyRef.current = false;
      pending.current = null;
      if (!controller.signal.aborted) { setBusy(false); refresh(); }
    }
  }
  const mode = snapshot?.mode, group = snapshot?.group, lights = snapshot?.bulbs || [];
  const name = bulb?.bulb_name || group?.name || t("Light");
  const sessionIssue = session?.status === "review" ? "A previous calibration is waiting for review." :
    running ? "Calibration is already running on this circuit." : null;
  const wrongBulb = bulb?.id != null && !lights.some(b => Number(b.id) === Number(bulb.id));
  const membershipChanged = [2, 3, 5].includes(step) && confirmedVersion.current !== group?.version;
  const blocked = fetchError || (wrongBulb ? "This light has moved to another circuit. Reopen its page." : "") || snapshot?.reason || sessionIssue ||
    (membershipChanged ? "The circuit changed. Go back and confirm the connected lights again." : "");
  const amps = referenceAmps(reading, unit);
  const deviceLabel = [snapshot?.channel.device, controllerName || group?.controller_name].filter(Boolean).join(" · ");
  const relayLabel = [snapshot?.channel.relay, group?.name].filter(Boolean).join(" · ");
  async function start() {
    if (busyRef.current || blocked || !amps || step !== 5) return;
    onLock?.();
    if (await act("start", {
      mode: mode === "live" ? "automatic" : "observed",
      operatorWizard: true, reference: amps, groupVersion: group.version, ...(voltage !== "" ? { referenceVoltage: Number(voltage) } : {}),
      confirmAffected: true, ...(mode === "live" ? { confirmAutomatic: true } : { confirmBench: true }),
      ...(mode === "simulation" ? { reviewAuto: true } : {}),
    })) {
      awaitingSession.current = true;
      setSnapshot(s => s && {...s, session: null});
      setStep(4);
    }
  }
  function reset() {
    confirmedVersion.current = group?.version; setReading(""); setUnit("A"); setVoltage(""); setStep(embedded ? 3 : 1); setPrevious(""); setShowDetails(false); setError("");
  }
  async function close() {
    if (busyRef.current) return;
    if (running && session.supervisionUntil && snapshot.owned && !(await act("stop"))) return;
    onClose();
  }
  const captured = (session?.off?.length || 0) + (session?.on?.length || 0);
  const completed = step === 4 && session?.status === "complete";
  const progress = completed ? 100 : Math.round(captured / 6 * 100);
  const saved = snapshot?.profile;
  const result = session?.id === snapshot?.activeVersion ? saved : snapshot?.completedProfile;
  const updatedAt = saved?.completedAt ?? saved?.observations?.at(-1)?.capturedAt;
  const unsuccessful = step === 4 && ["failed", "cancelled", "expired"].includes(session?.status);
  const stage = running ? t("Measuring light " + session.expect) : t(completed ? "Calibration Successful" : "Checking controller");
  const eta = running && captured > 0 ? Math.max(1, Math.round((Date.now() - session.started) / captured * (6 - captured) / 1000)) : null;
  const flow = <>
    <div className="calibration-flow">
      {!snapshot ? <><p role="status">{t(fetchError || "Checking the gateway…")}</p>{fetchError && <Button variant="secondary" onClick={refresh}>{t("Retry")}</Button>}</> : <>
        <div className="calibration-context"><strong>{name}</strong><span>{t(modeNames[mode])}</span></div>
        {step === 1 && <>
          <h3>{t("Confirm your light")}</h3>
          <dl className="calibration-facts">
            <div><dt>{t("Location")}</dt><dd>{location || group?.division_name || t("Unavailable")}</dd></div>
            <div><dt>{t("Controller and relay")}</dt><dd>{snapshot.channel.device} · {snapshot.channel.relay}</dd></div>
            <div><dt>{t("Connected lights")}</dt><dd>{lights.length}</dd></div>
            <div><dt>{t("Rated power")}</dt><dd>{bulb?.wattage ?? group?.installed_watts ?? "—"} W</dd></div>
            <div><dt>{t("Gateway")}</dt><dd>{t(snapshot.online ? "Connected" : "Device offline")}</dd></div>
          </dl>
          <Button onClick={() => { confirmedVersion.current = group?.version; setStep(2); }}>{t("Continue")}</Button>
        </>}
        {step === 2 && <>
          <h3>{t("Check device")}</h3>
          <p role="status">{t(blocked || "✓ Gateway connected. The current sensor is ready.")}</p>
          {mode === "observed" && <p>{t("Switch an approved test load independently when prompted. The relay output stays disabled.")}</p>}
          {blocked && <Button variant="secondary" onClick={membershipChanged ? reset : refresh}>{t(membershipChanged ? "Confirm light again" : "Retry")}</Button>}
          {sessionIssue && <Button onClick={() => setStep(4)}>{t("View current calibration")}</Button>}
          <Button disabled={!!blocked} onClick={() => setStep(3)}>{t("Continue")}</Button>
        </>}
        {step === 3 && <>
          <h3>{t("Measured current")}</h3>
          <label htmlFor="calibration-reading">{t("Enter the measured current when all connected lights are ON.")}</label>
          <div className="calibration-reference">
            <input id="calibration-reading" inputMode="decimal" placeholder={t("Meter reading")} autoComplete="off"
              value={reading} onChange={e => setReading(e.target.value)} />
            <select aria-label={t("Current unit")} value={unit} onChange={e => setUnit(e.target.value)}>
              <option>A</option><option>mA</option>
            </select>
          </div>
          <label htmlFor="calibration-voltage">{t("Measured supply voltage (optional)")}</label>
          <input id="calibration-voltage" type="number" inputMode="decimal" step="any" min="0.001" max="1000" value={voltage} placeholder="V" onChange={e=>setVoltage(e.target.value)}/>
          {!validVoltage && <small role="alert">{t("Enter a positive voltage up to 1000 V.")}</small>}
          <p>{lights.length > 1 ? t("Use the combined, steady ON current for all {count} lights on this sensor.",{count:lights.length}) : t("Use a steady reading from your meter.")}
            {mode === "simulation" && " " + t("For this simulation you can enter a test value.")}</p>
          {amps && <p>{t("Reference current")} · {current(amps)}</p>}
          {!!blocked && <p role="alert">{t(blocked)}</p>}
          <Button disabled={busy || !!blocked || !amps || !validVoltage} onClick={() => setStep(5)}>
            {t(mode === "observed" ? "Start Guided Calibration" : embedded ? "Start Calibration" : "Start Automatic Calibration")}
          </Button>
          {!amps && <small>{t("Enter a positive current in A or mA to continue.")}</small>}
          {embedded && membershipChanged && <Button variant="secondary" onClick={reset}>{t("Confirm updated circuit")}</Button>}
          {!embedded && <Button variant="secondary" onClick={() => setStep(1)}>{t("Back")}</Button>}
        </>}
        {step === 5 && <>
          <h3 aria-live="polite">{t("Confirm calibration")}</h3>
          <dl className="calibration-facts" data-confirm-circuit>
            <div><dt>{t("Controller")}</dt><dd>{deviceLabel}</dd></div>
            <div><dt>{t("Relay")}</dt><dd>{relayLabel}</dd></div>
            <div><dt>{t("Affected lights")}</dt><dd>{lights.length}</dd></div>
            <div><dt>{t("Current sensor")}</dt><dd>{snapshot.channel.ct}</dd></div>
            <div><dt>{t("Reference current")}</dt><dd>{current(amps)}</dd></div>
          </dl>
          {voltage && <p>{t("Manually measured voltage")} · {voltage} V</p>}
          <p>{t(mode === "observed" ? "I will switch the approved test load independently." : mode === "live" ? "I can supervise all three cycles. The final measured state will be ON." : "Run three OFF/ON cycles on these virtual lights.")}</p>
          <details className="calibration-affected" open={bulb?.id != null || undefined}>
            <summary>{t("Affected lights")} ({lights.length})</summary>
            <ul>{lights.map(b => <li key={b.id}>{b.bulb_name} · {b.bulb_code} · {b.wattage} W</li>)}</ul>
          </details>
          {!!blocked && <p role="alert">{t(blocked)}</p>}
          <div className="calibration-actions">
            <Button variant="secondary" disabled={busy} onClick={() => setStep(3)}>{t("Back")}</Button>
            <Button disabled={busy || !!blocked || !amps || !validVoltage} onClick={start}>{t(busy ? "Checking controller" : "Confirm and start")}</Button>
          </div>
        </>}
        {step === 4 && <>
          {completed && <CheckCircle2 className="calibration-success" size={46} aria-hidden="true" />}
          <h3 aria-live="polite">{unsuccessful ? t(session.status === "cancelled" ? "Calibration stopped" : "Calibration could not finish") : session?.status === "review" ? t("Review calibration") : stage}</h3>
          {(running || completed || !session) && <>
            <div className="calibration-progress"><progress value={progress} max="100" aria-label={t("Calibration progress")} /><strong>{progress}%</strong></div>
            {running && <dl className="calibration-facts">
              <div><dt>{t("Controller and relay")}</dt><dd>{snapshot.channel.device} · {snapshot.channel.relay}</dd></div>
              <div><dt>{t("Measured light state")}</dt><dd>{t(snapshot.lightState || "Awaiting reading")}</dd></div>
            </dl>}
            <ol className="calibration-stages" aria-label={t("Calibration stages")}>
              {[
                ["Checking controller", !!session],
                ["Measuring light OFF", completed || session?.off?.length === 3],
                ["Measuring light ON", completed || session?.on?.length === 3],
                ["Checking accuracy", completed],
                ["Saving calibration", completed],
              ].map(([label, done]) => <li key={label} data-done={done}>
                <span aria-hidden="true">{done ? "✓" : "○"}</span> {t(label)}
                {done && <span className="sr-only"> {t("completed")}</span>}
              </li>)}
            </ol>
            {running ? <>
              <p>{t("Cycle {cycle} of 3 · {count} of 6 measurements complete",{cycle:Math.min(3,Math.floor(captured/2)+1),count:captured})}{eta ? " · " + t("About {seconds} seconds left",{seconds:eta}) : ""}</p>
              {mode === "observed" && !session.armed && <Button disabled={busy || !snapshot.owned || !!fetchError}
                onClick={() => act("collect", {confirmObserved: true, observedState: session.expect})}>{t("I have switched the light {state}",{state:session.expect})}</Button>}
              {mode === "live" && <p>{t("Keep this window open to supervise. Closing it stops the cycle. A command already accepted can still finish.")}</p>}
              {snapshot.canCalibrate && <Button variant="secondary" disabled={busy} onClick={() => act("stop")}>{t("Stop Calibration")}</Button>}
            </> : completed && <>
              <dl className="calibration-facts" data-calibration-result>
                <div><dt>{t("Controller")}</dt><dd>{deviceLabel}</dd></div>
                <div><dt>{t("Relay")}</dt><dd>{relayLabel}</dd></div>
                <div><dt>{t("Connected lights")}</dt><dd>{result?.context?.bulbs?.length ?? t("Unavailable")}</dd></div>
                <div><dt>{t("Reference current")}</dt><dd>{current(result?.referenceAmps)}</dd></div>
                <div><dt>{t("Calibrated current")}</dt><dd>{current(result?.detectedAmps)}</dd></div>
                <div><dt>{t("Saved")}</dt><dd>{result?.completedAt ? new Date(result.completedAt).toLocaleString(locale) : t("Date unavailable")}</dd></div>
                <div><dt>{t("Calibration quality")}</dt><dd>{t(result?.statistics?.quality || "Unavailable")}</dd></div>
              </dl>
              <div className="calibration-actions">
                <Button onClick={close}>{t("Done")}</Button>
                {onAnotherRelay && <Button variant="secondary" onClick={onAnotherRelay}>{t("Calibrate Another Relay")}</Button>}
                <Button variant="secondary" onClick={reset}>{t("Recalibrate")}</Button>
                {onViewHistory && <Button variant="secondary" onClick={onViewHistory}>{t("View History")}</Button>}
                {onChangeController && <Button variant="secondary" onClick={onChangeController}>{t("Change Controller")}</Button>}
              </div>
            </>}
          </>}
          {unsuccessful && <><p>{t(session.message)}</p><Button onClick={reset}>{t("Calibrate Again")}</Button></>}
          {session?.status === "review" && <>
            <p>{t("Six measurements passed. The previous profile stays active until you save.")}</p>
            <Button disabled={busy || !snapshot.owned} onClick={() => act("accept", {sessionId: session.id})}>{t("Save calibration profile")}</Button>
            <Button variant="secondary" disabled={busy || !snapshot.owned || !snapshot.canCalibrate} onClick={() => act("discard", {sessionId: session.id})}>{t("Discard result")}</Button>
          </>}
        </>}
        {saved && <details className="saved-calibration"><summary>{t("Previous calibration")}</summary>
          <p>{group?.name} · {snapshot.channel.device} / {snapshot.channel.relay} / {snapshot.channel.ct}</p>
          <p>{current(saved.referenceAmps)} · {updatedAt ? new Date(updatedAt).toLocaleString(locale) : t("Date unavailable")} · {snapshot.activeVersion}</p>
          {snapshot.versions.length > 0 && <label>{t("Previous calibration")}<select value={previous || snapshot.activeVersion || ""} onChange={e=>setPrevious(e.target.value)}>
            {snapshot.versions.map(v=><option key={v.version} value={v.version}>{v.completedAt ? new Date(v.completedAt).toLocaleString(locale) + " · " : ""}{v.version}</option>)}</select></label>}
          <Button variant="secondary" onClick={async () => {try {
            const version = previous || snapshot.activeVersion;
            const {data} = await api.get(endpoint+"/calibration/report", {params:{version}});
            saveFile([snapshot.channel.device,snapshot.channel.relay,snapshot.channel.ct,version].join("-")+".json",new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
          } catch(e){setError(errorMessage(e));}}}>{t("Download calibration report")}</Button>
        </details>}
        {(saved || session) && (advanced || snapshot.canRestore) && <details open={showDetails} onToggle={e => setShowDetails(e.currentTarget.open)}>
          <summary>{t("Advanced Details")}</summary>
          {session?.message && <p>{t(session.message)}</p>}
          {advanced && saved && <p>{t("ON threshold")} {saved.onThreshold?.toFixed(2)} · {t("OFF threshold")} {saved.offThreshold?.toFixed(2)} {t("ADC counts")} · {t(saved.statistics?.quality)}</p>}
          {advanced && (session?.observations || []).filter(o => o.batchId).map(o => <p key={o.batchId}>{o.state} · <code>{o.batchId}</code> · {new Date(o.capturedAt).toLocaleTimeString(locale)}</p>)}
          {!!snapshot.versions.length && <label>{t("Saved profiles")}<select value={previous || snapshot.activeVersion || ""} onChange={e => setPrevious(e.target.value)}>
            {snapshot.versions.map(v => <option key={v.version} value={v.version}>{v.version}{v.version === snapshot.activeVersion ? " ("+t("active")+")" : ""}</option>)}
          </select></label>}
          {snapshot.canRestore && previous && previous !== snapshot.activeVersion && <Button variant="secondary" disabled={busy || running}
            onClick={() => { if (window.confirm(t("Restore this saved calibration for the circuit?"))) act("restore", {version: previous, expectedActiveVersion:snapshot.activeVersion, groupVersion:snapshot.group.version}); }}>{t("Restore profile")}</Button>}
        </details>}
      </>}
      {fetchError && snapshot && step !== 2 && <div role="alert">{t(fetchError)} <Button variant="secondary" onClick={refresh}>{t("Retry")}</Button></div>}
      {error && <p role="alert" className="form-error">{t(error)}</p>}
    </div>
  </>;
  return embedded ? <section className="panel fleet-cal-form" aria-label={t("Calibrate Lights")}>{flow}</section> :
    <Modal title={t("Calibrate Light")} onClose={close}>{flow}</Modal>;
}
