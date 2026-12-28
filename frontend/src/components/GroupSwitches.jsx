import { useEffect, useRef, useState } from "react";
import { useApp } from "../context";
import { api, errorMessage } from "../api";
import { relayEndpoint } from "../channel";
import { relayStatus } from "./RelayControl";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export default function GroupSwitches({ groups, config }) {
  const { t } = useApp();
  const [selected, setSelected] = useState([]),
    [preview, setPreview] = useState(null),
    [results, setResults] = useState([]),
    [state, setState] = useState("OFF"),
    [seconds, setSeconds] = useState(2),
    [busy, setBusy] = useState(false);
  const cancelled = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelled.current = true;
    };
  }, []);
  const targets = groups.filter((g) => selected.includes(g.id));
  const active = useRef(false);
  async function prepare() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setResults([]);
    try {
      const checked = await Promise.all(
        targets.map(async (group) => {
          const endpoint = relayEndpoint(group, config);
          if (!endpoint)
            return {
              group,
              issue: "Channel is outside the configured gateway list",
            };
          try {
            const { data } = await api.get(endpoint + "/control");
            const ready =
              data.canSwitch &&
              !data.calibrating &&
              !["switching", "measuring"].includes(data.feedback.phase) &&
              !(state === "ON" && data.locked);
            return {
              group,
              endpoint,
              mode: data.mode,
              version: data.groupVersion,
              session: data.session,
              previousCommand: data.feedback.commandId,
              bulbs: data.bulbs,
              issue: ready
                ? null
                : "Unavailable, locked or waiting for a command",
            };
          } catch (e) {
            return { group, issue: errorMessage(e) };
          }
        }),
      );
      if (mounted.current) setPreview({ state, seconds, checked });
    } finally {
      active.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function submit() {
    if (active.current || !preview) return;
    const plan = preview;
    active.current = true;
    cancelled.current = false;
    setBusy(true);
    setPreview(null);
    setResults([]);
    try {
      for (const [index, item] of plan.checked.entries()) {
        if (index) await delay(plan.seconds * 1000);
        if (cancelled.current) break;
        let status = item.issue;
        if (!status)
          try {
            const { data } = await api.post(item.endpoint + "/relay", {
              state: plan.state,
              groupVersion: item.version,
              confirmAffected: true,
              expectedMode: item.mode,
              previousCommand: item.previousCommand,
              gatewaySession: item.session,
            });
            status = "Sent · receipt pending";
            const mark = (label) => {
              if (mounted.current)
                setResults((prev) => [
                  ...prev.filter((r) => r.id !== item.group.id),
                  { id: item.group.id, name: item.group.name, status: label },
                ]);
            };
            mark(status);
            const deadline = Date.now() + 60000;
            while (Date.now() < deadline && !cancelled.current) {
              await delay(2000);
              const { data: read } = await api.get(item.endpoint + "/control");
              if (
                read.feedback.commandId === data.commandId &&
                !["switching", "measuring"].includes(read.feedback.phase)
              ) {
                status = relayStatus(read.feedback, read.bulbs.length > 1);
                break;
              }
            }
            if (status === "Sent · receipt pending")
              status = "Unable to confirm current. Check this group.";
          } catch (e) {
            status = errorMessage(e);
          }
        if (mounted.current)
          setResults((prev) => [
            ...prev.filter((r) => r.id !== item.group.id),
            { id: item.group.id, name: item.group.name, status },
          ]);
      }
    } finally {
      active.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <details className="panel bulk-switch">
      <summary>{t("Switch several groups")}</summary>
      <p>
        {t("Select streets or lighting groups. Each controller reports its own result.")}
      </p>
      {config?.stage2_local_review && (
        <p>
          {t("In this demo, acknowledged TEST requests change the selected groups’ virtual lamps. Their CT waveforms respond while relay outputs stay disabled.")}
        </p>
      )}
      <div className="eq-actions">
        <button
          disabled={busy}
          onClick={() => {
            setSelected(groups.map((g) => g.id));
            setPreview(null);
          }}
        >
          {t("Select all shown")}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            setSelected(
              groups.filter((g) => g.kind === "High-mast").map((g) => g.id),
            );
            setPreview(null);
          }}
        >
          {t("Select high-masts")}
        </button>
      </div>
      {groups.map((g) => (
        <label key={g.id}>
          <input
            type="checkbox"
            checked={selected.includes(g.id)}
            disabled={busy}
            onChange={(e) => {
              setSelected((v) =>
                e.target.checked ? [...v, g.id] : v.filter((i) => i !== g.id),
              );
              setPreview(null);
            }}
          />{" "}
          {g.name} · {g.controller_name} · {g.division_name}
        </label>
      ))}
      <div className="eq-actions">
        <label>
          {t("Requested state")}{" "}
          <select
            disabled={busy}
            value={state}
            onChange={(e) => {
              setState(e.target.value);
              setPreview(null);
            }}
          >
            <option>OFF</option>
            <option>ON</option>
          </select>
        </label>
        <label>
          {t("Delay between groups")}{" "}
          <select
            disabled={busy}
            value={seconds}
            onChange={(e) => {
              setSeconds(+e.target.value);
              setPreview(null);
            }}
          >
            {[0, 2, 5, 10, 30].map((n) => (
              <option value={n} key={n}>
                {t("{seconds} seconds",{seconds:n})}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button secondary"
          disabled={!targets.length || busy}
          onClick={prepare}
        >
          {t("Review groups")}
        </button>
      </div>
      {preview && (
        <div>
          <strong>{t("Review {state} for these groups",{state:preview.state})}</strong>
          <ul>
            {preview.checked.map((i) => (
              <li key={i.group.id}>
                {i.group.name} ·{" "}
                {t(i.issue) ||
                  i.mode +
                    " · " +
                    i.bulbs
                      .map((b) => b.bulb_name + " (" + b.bulb_code + ")")
                      .join(", ")}
              </li>
            ))}
          </ul>
          <button
            className="button primary"
            disabled={!preview.checked.some((i) => !i.issue) || busy}
            onClick={submit}
          >
            {t("Confirm group requests")}
          </button>
        </div>
      )}
      {busy && (
        <button
          onClick={() => {
            cancelled.current = true;
          }}
        >
          {t("Stop remaining requests")}
        </button>
      )}
      {results.length > 0 && (
        <ul aria-live="polite">
          {results.map((r) => (
            <li key={r.id}>
              {r.name} · {t(r.status)}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
