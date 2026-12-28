import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api";
import { gatewayLink } from "../channel";

function apiPath(group, config) {
  const link = gatewayLink(group, config);
  if (!link) return null;
  return link === "/gateways/LG001"
    ? "/stage2/LG001"
    : link.replace("/gateways/", "/stage2/channels/");
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export default function GroupSwitches({ groups, config }) {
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
          const endpoint = apiPath(group, config);
          if (!endpoint)
            return {
              group,
              issue: "Channel is outside the configured gateway list",
            };
          try {
            const { data } = await api.get(endpoint);
            const ready =
              data.capabilities.canSwitch &&
              data.gateway.online &&
              !data.gateway.pending &&
              ((data.gateway.mode === "TEST" &&
                data.gateway.output === "DISABLED") ||
                data.capabilities.physical) &&
              !(state === "ON" && data.maintenance.locked) &&
              data.session?.status !== "running";
            return {
              group,
              endpoint,
              mode: data.gateway.mode,
              version: data.group.version,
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
              const { data: read } = await api.get(item.endpoint);
              if (
                read.gateway.commandId === data.commandId &&
                read.gateway.ackResult
              ) {
                status =
                  read.gateway.ackResult === "TEST_RECEIVED"
                    ? "Test acknowledged · output disabled"
                    : "Controller response · " + read.gateway.ackResult;
                break;
              }
            }
            if (status === "Sent · receipt pending")
              status = "Sent · acknowledgement unconfirmed";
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
      <summary>Switch several groups</summary>
      <p>
        Select streets or lighting groups. Each controller reports its own
        result.
      </p>
      {config?.stage2_local_review && (
        <p>
          In this demo, acknowledged TEST requests change the selected groups’
          virtual lamps. Their CT waveforms respond while relay outputs stay
          disabled.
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
          Select all shown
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
          Select high-masts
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
          Requested state{" "}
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
          Delay between groups{" "}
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
                {n} seconds
              </option>
            ))}
          </select>
        </label>
        <button
          className="button secondary"
          disabled={!targets.length || busy}
          onClick={prepare}
        >
          Review groups
        </button>
      </div>
      {preview && (
        <div>
          <strong>Review {preview.state} for these groups</strong>
          <ul>
            {preview.checked.map((i) => (
              <li key={i.group.id}>
                {i.group.name} ·{" "}
                {i.issue ||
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
            Confirm group requests
          </button>
        </div>
      )}
      {busy && (
        <button
          onClick={() => {
            cancelled.current = true;
          }}
        >
          Stop remaining requests
        </button>
      )}
      {results.length > 0 && (
        <ul aria-live="polite">
          {results.map((r) => (
            <li key={r.id}>
              {r.name} · {r.status}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
