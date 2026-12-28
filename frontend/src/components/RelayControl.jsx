import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Lightbulb } from "lucide-react";
import { Button, Modal } from "./UI";
import { useApp } from "../context";
import { api, errorMessage, number, stamp } from "../api";
import { relayStore } from "./relay-store";
import "./relay-control.css";

export function relayStatus(feedback, shared) {
  const load = shared ? "Group" : "Light";
  switch (feedback?.phase) {
    case "confirmed":
      return feedback.observed === "OFF" ? (shared ? "Group switched OFF" : "Light switched OFF") : load + " is ON";
    case "switching":
      return "Switching " + feedback.requested + "...";
    case "measuring":
      return "Checking current...";
    case "offline":
      return "Device offline";
    case "timeout":
      return "Unable to reach the device. Please try again.";
    case "contactor-mismatch":
      return "The contactor did not reach the requested position.";
    case "no-load":
      return "Light may need inspection";
    case "unexpected-load":
      return "Current still detected. Inspection required.";
    case "rejected":
      return "The device did not accept the request.";
    case "unverified":
      return "Current could not be verified.";
    default:
      return "Light state unknown";
  }
}

function switchProblem(data, mapped, state) {
  if (!mapped)
    return "This light’s relay assignment changed. Refresh the page.";
  if (!data.online) return "Check the gateway connection, then retry.";
  if (data.calibrating) return "Stop calibration to use the switch.";
  if (!data.enabled)
    return "Current monitoring only. Relay control needs commissioning.";
  if (!data.assigned)
    return "An authorized operator is required to switch this light.";
  if (!data.bulbs.length) return "No lights are assigned.";
  if (data.locked && state === "OFF")
    return "Maintenance lock prevents switching ON.";
  return "";
}

export default function RelayControl({
  endpoint,
  name = "Light",
  bulbId,
  compact = false,
  children,
}) {
  const {t} = useApp();
  const store = useMemo(() => relayStore(endpoint), [endpoint]);
  const { data, error, sending, issue } = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
  );
  const [proposal, setProposal] = useState(null),
    [choose, setChoose] = useState(false);
  const [changingFault, setChangingFault] = useState(false),
    [faultError, setFaultError] = useState("");
  async function changeFault(fault) {
    setChangingFault(true);
    setFaultError("");
    try {
      await api.post(endpoint + "/simulation/fault", { fault });
      await store.read();
    } catch (e) {
      setFaultError(errorMessage(e));
    } finally {
      setChangingFault(false);
    }
  }
  const feedback = data?.feedback,
    shared = data?.bulbs?.length > 1;
  const mapped =
    bulbId == null ||
    data?.bulbs.some((bulb) => Number(bulb.id) === Number(bulbId));
  const acknowledged =
    feedback?.ackResult === "APPLIED" ||
    (data?.simulated && feedback?.ackResult === "TEST_RECEIVED");
  const failure = ["unexpected-load", "no-load", "rejected","contactor-mismatch"].includes(
    feedback?.phase,
  );
  const measuring = ["switching", "measuring"].includes(feedback?.phase);
  const state =
    feedback?.reported ||
    (acknowledged && feedback.requested
      ? feedback.requested
      : feedback?.observed);
  const next = state === "ON" ? "OFF" : "ON";
  let tone = "attention";
  if (sending || measuring || data?.calibrating) tone = "busy";
  else if (failure) tone = "fault";
  else if (mapped && data?.online && feedback.phase === "confirmed")
    tone = state === "ON" ? "working" : "off";

  let reason = "",
    status = "Checking device...";
  if (!endpoint) {
    status = "Control unavailable";
    reason = "No relay is assigned for control.";
  } else if (error) {
    status = "Connection unavailable";
    reason = "Check the connection and retry.";
  } else if (data) {
    reason = switchProblem(data, mapped, state);
    status = mapped ? relayStatus(feedback, shared) : "Control unavailable";
    if (data.calibrating) status = "Calibration in progress";
    if (sending) status = "Switching " + sending + "...";
  }
  const unavailable = !data?.canSwitch || !!reason || !!sending || measuring;
  useEffect(() => {
    setProposal(null);
    setChoose(false);
  }, [
    endpoint,
    bulbId,
    data?.groupVersion,
    data?.session,
    feedback?.commandId,
  ]);
  function request(state) {
    setChoose(false);
    if (unavailable || (state === "ON" && data.locked)) return;
    const body = {
      state,
      expectedMode: data.mode,
      groupVersion: data.groupVersion,
      gatewaySession: data.session,
      previousCommand: feedback.commandId,
      confirmAffected: true,
      ...(bulbId == null ? {} : { bulbId: Number(bulbId) }),
    };
    if (shared) setProposal(body);
    else store.submit(body);
  }
  return (
    <div
      className={"light-control" + (compact ? " compact" : "")}
      data-tone={tone}
    >
      {!compact && data && (
        <span className="light-connection" data-online={data.online}>
          {t(data.online ? "Connected" : "Offline")}
          {data.simulated && " · " + t("Simulation")}
        </span>
      )}
      {!compact && (
        <Lightbulb
          className="light-control-icon"
          data-lit={feedback?.observed === "ON"}
          size={48}
          aria-hidden="true"
        />
      )}
      <button
        type="button"
        role="switch"
        aria-label={t("{name} ON/OFF switch",{name})}
        aria-checked={state === "ON"}
        className="light-switch"
        data-state={state || "unknown"}
        onClick={() => (state ? request(next) : setChoose(true))}
        disabled={unavailable}
      >
        <span className="light-switch-off">OFF</span>
        <span className="light-switch-on">ON</span>
        <span className="light-switch-knob" aria-hidden="true" />
      </button>
      <div className="light-control-info" aria-live="polite">
        <strong className="light-control-status">{t(status)}</strong>
        {feedback?.amps != null && mapped && (
          <span>
            {t(shared ? "Group current" : "Current")} · {number(feedback.amps, 3)}{" "}
            A
          </span>
        )}
        {reason && <small>{t(reason)}</small>}
        {issue && <small role="alert">{t(issue)}</small>}
      </div>
      {endpoint &&
        (error ||
          (!data?.online && data) ||
          feedback?.phase === "unverified" ||
          feedback?.phase === "timeout") && (
          <Button variant="secondary" onClick={store.read}>
            {t("Retry connection")}
          </Button>
        )}
      {shared && (
        <small>
          {t("This switch controls {count} connected lights.",{count:data.bulbs.length})}
        </small>
      )}
      {children}
      {!compact && data && (
        <details className="light-control-audit">
          <summary>{t("Advanced relay details")}</summary>
          <p>
            {data.channel.device} · {data.channel.relay} · {data.channel.ct}
          </p>
          <dl className="gateway-details">
            {[
              ["Requested state",feedback?.requested],["Reported relay output",feedback?.reported],
              ["Contactor feedback",feedback?.contactorState],["Detected electrical load",feedback?.observed],
              ["Confirmed operating state",feedback?.phase==="confirmed" ? feedback.observed : null],
            ].map(([label,value])=><div key={label}><dt>{t(label)}</dt><dd>{t(value || "Not reported")}</dd></div>)}
          </dl>
          {data.simulated && data.assigned && (
            <label>
              {t("Simulated load")}{" "}
              <select
                value={data.simulationFault}
                disabled={changingFault || data.calibrating}
                onChange={(e) => changeFault(e.target.value)}
              >
                <option value="normal">{t("Working normally")}</option>
                {data.bulbs.length > 2 && <option value="partial">{t("Two lights fail")}</option>}
                <option value="open">{t("Light fails to turn ON")}</option>
                <option value="stuck">{t("Current stays ON")}</option>
              </select>
            </label>
          )}
          {faultError && <p role="alert">{t(faultError)}</p>}
          {data.history.length ? (
            <ul>
              {data.history.map((entry) => (
                <li key={entry.command_id}>
                  {stamp(entry.issued)} · {entry.state} · {entry.actor} ·{" "}
                  {entry.command_id} · {entry.ack || "No receipt recorded"}
                  {entry.ack_at ? " · " + stamp(entry.ack_at) : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("No manual commands recorded.")}</p>
          )}
        </details>
      )}
      {choose && data && (
        <Modal title={t("Choose a light state")} onClose={() => setChoose(false)}>
          <p>{t("There is no confirmed state yet. Choose the position you want.")}</p>
          <div className="gateway-actions">
            <Button
              variant="secondary"
              disabled={unavailable}
              onClick={() => request("OFF")}
            >
              {t("Switch OFF")}
            </Button>
            <Button
              disabled={unavailable || data.locked}
              onClick={() => request("ON")}
            >
              {t("Switch ON")}
            </Button>
          </div>
        </Modal>
      )}
      {proposal && data && (
        <Modal
          title={
            t("Switch {count} lights {state}?",{count:data.bulbs.length,state:proposal.state})
          }
          onClose={() => setProposal(null)}
        >
          <p>{t("These lights share one relay and will switch together.")}</p>
          <ul>
            {data.bulbs.map((b) => (
              <li key={b.id}>
                {b.bulb_name} · {b.bulb_code}
              </li>
            ))}
          </ul>
          <div className="gateway-actions">
            <Button variant="secondary" onClick={() => setProposal(null)}>
              {t("Cancel")}
            </Button>
            <Button
              disabled={unavailable}
              onClick={() => {
                setProposal(null);
                store.submit(proposal);
              }}
            >
              {t("Confirm {state}",{state:proposal.state})}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
