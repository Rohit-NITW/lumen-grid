import SimpleAutomation from "./SimpleAutomation";
import { useState, useEffect, useRef } from "react";
import toast from "react-hot-toast";
import {
  Clock,
  Sun,
  Sunrise,
  CloudRain,
  Play,
  Undo2,
  Redo2,
} from "lucide-react";
import { api, errorMessage } from "../api";
import { useApp, useQuery } from "../context";
import { readSolarFile } from "./solar-import";
import "./automation.css";
const hh = (m) =>
  String(Math.floor(m / 60)).padStart(2, "0") +
  ":" +
  String(m % 60).padStart(2, "0");
const mm = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
const make = () => ({
  start: { basis: "fixed", minute: 1140, offset: 0 },
  end: { basis: "fixed", minute: 360, offset: 0 },
  days: [0, 1, 2, 3, 4, 5, 6],
  from: null,
  to: null,
});
const copy = (x) => JSON.parse(JSON.stringify(x)),
  week = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const minuteOf = (p, solar) =>
  p.basis === "fixed"
    ? p.minute
    : ((solar?.[p.basis] ?? p.minute) + p.offset + 1440) % 1440;
function Track({ interval, solar, snap, onChange, zoom, now, disabled }) {
  const drag = useRef(null),
    track = useRef(null),
    [active, setActive] = useState(null);
  const a = minuteOf(interval.start, solar),
    b = minuteOf(interval.end, solar),
    pct = (n) => (n / 1440) * 100 + "%";
  const lim = (n) => Math.max(0, Math.min(1439, n)),
    shift = (v, n) =>
      v.basis === "fixed"
        ? { ...v, minute: (v.minute + n + 1440) % 1440 }
        : { ...v, offset: Math.max(-720, Math.min(720, v.offset + n)) };
  function down(e, side) {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(side);
    drag.current = {
      side,
      x: e.clientX,
      width: track.current.clientWidth,
      initial: copy(interval),
    };
  }
  function move(e) {
    const d = drag.current;
    if (!d) return;
    const n = Math.round((((e.clientX - d.x) / d.width) * 1440) / snap) * snap;
    onChange(
      {
        ...d.initial,
        start: d.side === "end" ? d.initial.start : shift(d.initial.start, n),
        end: d.side === "start" ? d.initial.end : shift(d.initial.end, n),
      },
      true,
    );
  }
  const events = (side) => ({
    onPointerDown: (e) => down(e, side),
    onPointerMove: move,
    onPointerUp: () => {
      drag.current = null;
      setActive(null);
    },
    onPointerCancel: () => {
      drag.current = null;
      setActive(null);
    },
  });
  const change = (side, m) => {
    const d = interval[side],
      delta = lim(m) - (side === "start" ? a : b);
    onChange({ ...interval, [side]: shift(d, delta) });
  };
  return (
    <div className="au-scroll">
      <div className="au-track" ref={track} style={{ width: zoom + "%" }}>
        {active && (
          <output className="au-tip">
            {hh(a)} – {hh(b)}
          </output>
        )}
        {[
          [0, "00"],
          [360, "06"],
          [720, "12"],
          [1080, "18"],
          [1440, "24"],
        ].map(([v, t]) => (
          <span key={v} className="au-hour" style={{ left: pct(v) }}>
            {t}
          </span>
        ))}
        {[
          [solar?.sunrise, "Sunrise"],
          [solar?.sunset, "Sunset"],
          [now, "Now"],
        ]
          .filter(([v]) => v != null)
          .map(([v, t]) => (
            <i
              key={t}
              className={"au-marker " + (t === "Now" ? "au-now" : "")}
              title={t + " " + hh(v)}
              style={{ left: pct(v) }}
            />
          ))}
        {(b < a
          ? [
              [0, b],
              [a, 1440],
            ]
          : [[a, b]]
        ).map(([l, h]) => (
          <button
            type="button"
            key={l}
            className="au-span"
            style={{ left: pct(l), width: pct(h - l) }}
            {...events("both")}
            disabled={disabled}
            title="Move the whole interval"
            aria-label="Move interval"
            onKeyDown={(e) => {
              if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                e.preventDefault();
                const n = e.key === "ArrowLeft" ? -snap : snap;
                onChange({
                  ...interval,
                  start: shift(interval.start, n),
                  end: shift(interval.end, n),
                });
              }
            }}
          />
        ))}
        {[
          ["start", a],
          ["end", b],
        ].map(([side, m]) => (
          <button
            key={side}
            type="button"
            className={"au-handle au-" + side}
            style={{ left: pct(m) }}
            role="slider"
            aria-label={side === "start" ? "Switch on time" : "Switch off time"}
            aria-valuemin={0}
            aria-valuemax={1439}
            aria-valuenow={m}
            aria-valuetext={hh(m)}
            title={hh(m)}
            disabled={disabled}
            {...events(side)}
            onKeyDown={(e) => {
              if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
                e.preventDefault();
                change(
                  side,
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? 1439
                      : m + (e.key === "ArrowLeft" ? -snap : snap),
                );
              }
            }}
          />
        ))}
      </div>
    </div>
  );
}
function Bound({ value, onChange, label, disabled }) {
  return (
    <label>
      {label}
      <div className="au-inline">
        <select
          disabled={disabled}
          value={value.basis}
          onChange={(e) => onChange({ ...value, basis: e.target.value })}
        >
          <option value="fixed">Clock time</option>
          <option value="sunrise">Sunrise</option>
          <option value="sunset">Sunset</option>
        </select>
        {value.basis === "fixed" ? (
          <input
            disabled={disabled}
            type="time"
            value={hh(value.minute)}
            onChange={(e) =>
              e.target.value &&
              onChange({ ...value, minute: mm(e.target.value) })
            }
          />
        ) : (
          <label>
            Offset (min)
            <input
              disabled={disabled}
              type="number"
              min="-720"
              max="720"
              value={value.offset}
              onChange={(e) =>
                onChange({ ...value, offset: Number(e.target.value) })
              }
            />
          </label>
        )}
      </div>
    </label>
  );
}
function Solar({ location, siteQuery, write, run }) {
  const info = siteQuery?.data || {},
    [edit, setEdit] = useState({}),
    [span, setSpan] = useState(7),
    [start, setStart] = useState(""),
    [manual, setManual] = useState({
      day: "",
      sunrise: "06:00",
      sunset: "18:00",
    });
  useEffect(() => {
    setEdit(info.site || {});
  }, [
    location,
    info.site?.latitude,
    info.site?.longitude,
    info.site?.timezone,
  ]);
  const all = info.rows || [],
    rows = all.filter((r) => !start || r.day >= start).slice(0, span);
  if (!location) return <p>Select a location to view its solar calendar.</p>;
  return (
    <div className="au-card">
      <h2>
        <Sun size={21} /> Solar calendar
      </h2>
      <form
        className="au-inline"
        onSubmit={(e) => {
          e.preventDefault();
          run(() =>
            api.put("/automation/sites/" + location, {
              latitude: Number(edit.latitude),
              longitude: Number(edit.longitude),
              timezone: edit.timezone || "Asia/Kolkata",
            }),
          );
        }}
      >
        {["latitude", "longitude", "timezone"].map((k) => (
          <label key={k}>
            {k}
            <input
              required
              disabled={!write}
              value={edit[k] ?? (k === "timezone" ? "Asia/Kolkata" : "")}
              onChange={(e) => setEdit({ ...edit, [k]: e.target.value })}
            />
          </label>
        ))}
        {write && <button>Save location</button>}
      </form>
      <div className="au-inline">
        <label>
          View
          <select
            aria-label="Solar calendar period"
            value={span}
            onChange={(e) => setSpan(+e.target.value)}
          >
            {[
              [1, "Day"],
              [7, "Week"],
              [31, "Month"],
              [365, "Year"],
            ].map(([v, s]) => (
              <option key={v} value={v}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          From date
          <input
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
      </div>
      <div className="au-table">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Sunrise</th>
              <th>Sunset</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.day}>
                <td>{d.day}</td>
                <td>{d.sunrise == null ? "—" : hh(d.sunrise)}</td>
                <td>{d.sunset == null ? "—" : hh(d.sunset)}</td>
                <td>{d.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p>No calendar entries for these settings.</p>}
      </div>
      {write && (
        <details>
          <summary>Correct or import solar times</summary>
          <form
            className="au-inline"
            onSubmit={(e) => {
              e.preventDefault();
              run(() =>
                api.post("/automation/sites/" + location + "/corrections", {
                  rows: [
                    {
                      day: manual.day,
                      sunrise: mm(manual.sunrise),
                      sunset: mm(manual.sunset),
                    },
                  ],
                }),
              );
            }}
          >
            {Object.keys(manual).map((k) => (
              <label key={k}>
                {k}
                <input
                  type={k === "day" ? "date" : "time"}
                  required
                  value={manual[k]}
                  onChange={(e) =>
                    setManual({ ...manual, [k]: e.target.value })
                  }
                />
              </label>
            ))}
            <button>Save correction</button>
          </form>
          <div className="au-inline">
            <a
              href="data:text/csv;charset=utf-8,Date%2CSunrise%2CSunset%0A2026-12-01%2C06%3A30%2C17%3A45"
              download="solar-template.csv"
            >
              Download template
            </a>
            <label>
              Import CSV or Excel
              <input
                type="file"
                accept=".csv,.xlsx"
                onChange={(e) => {
                  const f = e.target.files[0];
                  if (f)
                    run(async () =>
                      api.post(
                        "/automation/sites/" + location + "/corrections",
                        { rows: await readSolarFile(f) },
                      ),
                    );
                }}
              />
            </label>
            <button
              onClick={() =>
                run(() =>
                  api.post("/automation/sites/" + location + "/forecast"),
                )
              }
            >
              Import 7 days from Open-Meteo
            </button>
          </div>
        </details>
      )}
    </div>
  );
}
export default function Automation() {
  const {advanced}=useApp();
  return advanced ? <AdvancedAutomation/> : <SimpleAutomation/>;
}
function AdvancedAutomation() {
  const { user, selectedLocation, refresh } = useApp(),
    list = useQuery("/automation", {}, { poll: true }),
    sites = useQuery("/locations");
  const groups = (list.data?.groups || []).filter(
    (g) =>
      !selectedLocation || String(g.location_id) === String(selectedLocation),
  );
  const [id, setId] = useState(""),
    [tab, setTab] = useState("Schedule"),
    [policy, setPolicy] = useState({ intervals: [] }),
    [undo, setUndo] = useState([]),
    [redo, setRedo] = useState([]),
    [targets, setTargets] = useState([]),
    [snap, setSnap] = useState(1),
    [zoom, setZoom] = useState(100),
    [days, setDays] = useState(1),
    [preview, setPreview] = useState(null),
    [problem, setProblem] = useState(""),
    [duration, setDuration] = useState("30"),
    [custom, setCustom] = useState(45),
    [temp, setTemp] = useState(""),
    [rot, setRot] = useState("daily"),
    [min, setMin] = useState(1),
    [name, setName] = useState(""),
    [siteChoice, setSiteChoice] = useState(""),
    [busy, setBusy] = useState(false);
  const group = groups.find((g) => String(g.id) === id),
    location =
      selectedLocation ||
      (tab === "Solar calendar" ? siteChoice : null) ||
      group?.location_id ||
      sites.data?.data?.[0]?.id;
  const perms = user?.permissions || [],
    write = perms.includes("schedules"),
    control = perms.includes("switch");
  const solar = useQuery(location ? "/automation/sites/" + location : null),
    history = useQuery(
      group ? "/automation/groups/" + group.id + "/versions" : null,
    );
  const param = new URLSearchParams(window.location.search);
  useEffect(() => {
    if (groups.length && !groups.some((g) => String(g.id) === id)) {
      const target = groups.find(
        (g) =>
          String(g.id) === param.get("group") ||
          (param.get("device") === g.device_id &&
            param.get("relay") === g.relay_key),
      );
      setId(String((target || groups[0]).id));
    }
  }, [groups.map((g) => g.id).join(","), id]);
  useEffect(() => {
    setPolicy(copy(group?.draft?.payload || { intervals: [] }));
    setUndo([]);
    setRedo([]);
    setTargets(group ? [group.id] : []);
    setProblem("");
    setPreview(null);
  }, [id, group?.draft?.id]);
  useEffect(() => {
    if (!group) return;
    let keep = true;
    const t = setTimeout(async () => {
      try {
        const { data } = await api.post(
          "/automation/groups/" + group.id + "/preview",
          { policy, days },
        );
        if (keep) {
          setPreview(data);
          setProblem("");
        }
      } catch (e) {
        if (keep) {
          setPreview(null);
          setProblem(errorMessage(e));
        }
      }
    }, 300);
    return () => {
      keep = false;
      clearTimeout(t);
    };
  }, [group?.id, policy, days, solar.data?.site?.latitude]);
  function change(next) {
    setUndo((v) => [...v.slice(-39), policy]);
    setRedo([]);
    setPolicy(next);
  }
  function interval(index, v) {
    change({
      ...policy,
      intervals: policy.intervals.map((x, i) => (i === index ? v : x)),
    });
  }
  async function run(f) {
    if (busy) return;
    setBusy(true);
    try {
      await f();
      refresh();
      toast.success("Saved");
    } catch (e) {
      toast.error(e.response?.data?.message || e.message || "Unable to save");
    } finally {
      setBusy(false);
    }
  }
  const now = solar.data?.site?.timezone
    ? mm(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: solar.data.site.timezone,
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(new Date()),
      )
    : null;
  const choices = new Map();
  for (const g of groups)
    for (const [key, label] of [
      ["controller-" + g.device_id, "Controller · " + g.controller_name],
      ["division-" + g.division_id, "Division · " + g.division_name],
      ["type-" + g.controller_kind, "Installation · " + g.controller_kind],
    ]) {
      if (!choices.has(key)) choices.set(key, { label, ids: [] });
      choices.get(key).ids.push(g.id);
    }
  const controls = (
    <div className="au-targets">
      <strong>Apply to</strong>
      <button onClick={() => setTargets(groups.map((g) => g.id))}>
        Select all
      </button>
      {groups.length > 1 && (
        <label>
          Select by area or controller
          <select
            value=""
            onChange={(e) => {
              const c = choices.get(e.target.value);
              if (c) setTargets(c.ids);
            }}
          >
            <option value="">Choose groups</option>
            {[...choices].map(([key, c]) => (
              <option key={key} value={key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {groups.map((g) => (
        <label key={g.id}>
          <input
            type="checkbox"
            checked={targets.includes(g.id)}
            onChange={(e) =>
              setTargets(
                e.target.checked
                  ? [...targets, g.id]
                  : targets.filter((x) => x !== g.id),
              )
            }
          />
          {g.controller_name} · {g.name}
        </label>
      ))}
    </div>
  );
  const policyFrom = (p) => change(copy(p));
  return (
    <main className="au">
      <header>
        <h1>Automation</h1>
        <p>
          Set lighting times, preview energy use, and check controller receipt.
        </p>
      </header>
      <nav className="au-tabs">
        {[
          ["Schedule", Clock],
          ["Solar calendar", Sunrise],
          ["Overrides", CloudRain],
          ["Rotation", Play],
        ].map(([s, I]) => (
          <button key={s} aria-pressed={tab === s} onClick={() => setTab(s)}>
            <I size={17} />
            {s}
          </button>
        ))}
      </nav>
      {list.error && <p role="alert">{String(list.error)}</p>}
      {tab === "Solar calendar" ? (
        <>
          {!selectedLocation && (
            <label>
              Location
              <select
                value={location || ""}
                onChange={(e) => setSiteChoice(e.target.value)}
              >
                {sites.data?.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Solar
            location={location}
            siteQuery={solar}
            write={write}
            run={run}
          />
        </>
      ) : !groups.length ? (
        <p>No relay groups are registered for this location.</p>
      ) : (
        <>
          {tab === "Schedule" ? (
            <>
              <section className="au-card">
                <div className="au-inline">
                  <h2>Relay timelines</h2>
                  <label>
                    Snap (minutes)
                    <select
                      value={snap}
                      onChange={(e) => setSnap(+e.target.value)}
                    >
                      {[1, 5, 10, 15, 30].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Zoom
                    <select
                      value={zoom}
                      onChange={(e) => setZoom(+e.target.value)}
                    >
                      {[100, 200, 400].map((n) => (
                        <option key={n} value={n}>
                          {n}%
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {groups.map((g) => (
                  <div
                    key={g.id}
                    className={
                      "au-group " + (g.id === group?.id ? "selected" : "")
                    }
                  >
                    <button
                      className="au-name"
                      aria-pressed={g.id === group?.id}
                      onClick={() => setId(String(g.id))}
                    >
                      {g.controller_name} · <b>{g.name}</b> · {g.bulb_count}{" "}
                      bulbs
                    </button>
                    {(g.id === group?.id
                      ? policy
                      : g.draft?.payload
                    )?.intervals.map((i, j) => (
                      <Track
                        key={j}
                        interval={i}
                        solar={
                          g.location_id == location
                            ? solar.data?.rows?.[0]
                            : null
                        }
                        zoom={zoom}
                        snap={snap}
                        now={now}
                        disabled={!write || g.id !== group?.id}
                        onChange={(v) => interval(j, v)}
                      />
                    ))}
                    {!(g.id === group?.id ? policy : g.draft?.payload)
                      ?.intervals.length && (
                      <div className="au-empty">
                        No operating interval saved
                      </div>
                    )}
                  </div>
                ))}
              </section>
              {group && (
                <section className="au-card">
                  <h2>{group.name} schedule</h2>
                  <div className="au-inline">
                    <label>
                      Use template
                      <select
                        value=""
                        disabled={!write}
                        onChange={(e) => {
                          const t = list.data.templates[+e.target.value];
                          if (t) policyFrom(t.payload);
                        }}
                      >
                        <option value="">Choose a template</option>
                        {list.data?.templates?.map((t, i) => (
                          <option key={i} value={i}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {groups.some((g) => g.id !== group.id && g.draft) && (
                      <label>
                        Copy times from
                        <select
                          value=""
                          disabled={!write}
                          onChange={(e) => {
                            const source = groups.find(
                              (g) => String(g.id) === e.target.value,
                            );
                            if (source?.draft) policyFrom(source.draft.payload);
                          }}
                        >
                          <option value="">Choose a relay</option>
                          {groups
                            .filter((g) => g.id !== group.id && g.draft)
                            .map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.controller_name} · {g.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    <button
                      disabled={!write || !undo.length}
                      onClick={() => {
                        setRedo((r) => [...r, policy]);
                        setPolicy(undo.at(-1));
                        setUndo((u) => u.slice(0, -1));
                      }}
                    >
                      <Undo2 size={15} />
                      Undo
                    </button>
                    <button
                      disabled={!write || !redo.length}
                      onClick={() => {
                        setUndo((u) => [...u, policy]);
                        setPolicy(redo.at(-1));
                        setRedo((r) => r.slice(0, -1));
                      }}
                    >
                      <Redo2 size={15} />
                      Redo
                    </button>
                  </div>
                  {policy.intervals.map((i, j) => (
                    <div className="au-editor" key={j}>
                      <div className="au-inline">
                        {["start", "end"].map((side) => (
                          <Bound
                            key={side}
                            disabled={!write}
                            value={i[side]}
                            label={side === "start" ? "Turn on" : "Turn off"}
                            onChange={(v) => interval(j, { ...i, [side]: v })}
                          />
                        ))}
                        {write && (
                          <button
                            onClick={() =>
                              change({
                                intervals: policy.intervals.filter(
                                  (_, k) => j !== k,
                                ),
                              })
                            }
                          >
                            Delete interval
                          </button>
                        )}
                      </div>
                      <div className="au-inline">
                        {week.map((d, k) => (
                          <label key={d}>
                            <input
                              type="checkbox"
                              disabled={!write}
                              checked={i.days.includes(k)}
                              onChange={(e) =>
                                interval(j, {
                                  ...i,
                                  days: e.target.checked
                                    ? [...i.days, k]
                                    : i.days.filter((n) => n !== k),
                                })
                              }
                            />
                            {d}
                          </label>
                        ))}
                      </div>
                      <div className="au-inline">
                        {["from", "to"].map((k) => (
                          <label key={k}>
                            {k === "from"
                              ? "First date (optional)"
                              : "Last date (optional)"}
                            <input
                              disabled={!write}
                              type="date"
                              value={i[k] ?? ""}
                              onChange={(e) =>
                                interval(j, {
                                  ...i,
                                  [k]: e.target.value || null,
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                  {write && (
                    <button
                      onClick={() =>
                        change({ intervals: [...policy.intervals, make()] })
                      }
                    >
                      Add time
                    </button>
                  )}
                  <div className="au-inline">
                    <label>
                      Preview
                      <select
                        value={days}
                        onChange={(e) => setDays(+e.target.value)}
                      >
                        <option value={1}>Next 24 hours</option>
                        <option value={7}>Next seven days</option>
                      </select>
                    </label>
                    {preview && (
                      <b>
                        {preview.hours.toFixed(2)} h · {preview.kwh.toFixed(3)}{" "}
                        kWh estimated ·{" "}
                        {preview.cost == null
                          ? "—"
                          : "₹" + preview.cost.toFixed(2)}
                      </b>
                    )}
                  </div>
                  {preview?.spans?.length > 0 && (
                    <details>
                      <summary>
                        Preview time windows ({preview.spans.length})
                      </summary>
                      <ul>
                        {preview.spans.map(([a, b]) => (
                          <li key={a}>
                            {[a, b]
                              .map((x) =>
                                new Intl.DateTimeFormat("en-IN", {
                                  timeZone:
                                    solar.data?.site?.timezone ||
                                    "Asia/Kolkata",
                                  month: "short",
                                  day: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: false,
                                }).format(x),
                              )
                              .join(" → ")}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {preview?.skipped?.length > 0 && (
                    <p>Some days have no applicable solar or clock time.</p>
                  )}
                  {problem && <p role="alert">{problem}</p>}
                  {write && (
                    <>
                      {controls}
                      <div className="au-inline">
                        {[false, true].map((sync) => (
                          <button
                            className={sync ? "au-primary" : ""}
                            key={String(sync)}
                            disabled={!targets.length || !!problem || busy}
                            onClick={() =>
                              run(() =>
                                api.post("/automation/save", {
                                  groupIds: targets,
                                  policy,
                                  sync,
                                }),
                              )
                            }
                          >
                            {sync ? "Save and sync" : "Save draft"}
                          </button>
                        ))}
                      </div>
                      <details>
                        <summary>Templates and previous schedules</summary>
                        <label>
                          Save as template
                          <input
                            value={temp}
                            onChange={(e) => setTemp(e.target.value)}
                          />
                        </label>
                        <button
                          disabled={temp.trim().length < 2}
                          onClick={() =>
                            run(() =>
                              api.post("/automation/templates", {
                                name: temp,
                                policy,
                              }),
                            )
                          }
                        >
                          Save template
                        </button>
                        <label>
                          Restore to editor
                          <select
                            value=""
                            onChange={(e) => {
                              const v = history.data.find(
                                (v) => String(v.id) === e.target.value,
                              );
                              if (v) policyFrom(v.payload);
                            }}
                          >
                            <option value="">Choose a previous version</option>
                            {history.data?.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.id} ·{" "}
                                {new Date(v.created_at).toLocaleString()}
                              </option>
                            ))}
                          </select>
                        </label>
                      </details>
                    </>
                  )}
                  <p>
                    Controller status ·{" "}
                    {group.delivery?.receipt
                      ? "Stored on controller (" +
                        group.delivery.receipt.mode +
                        ")"
                      : group.delivery
                        ? "Waiting for controller receipt"
                        : "No schedule synchronized"}
                  </p>
                  {group.delivery?.last_error && (
                    <p>{group.delivery.last_error}</p>
                  )}
                </section>
              )}
            </>
          ) : tab === "Overrides" ? (
            <section className="au-card">
              <h2>Turn on lights early</h2>
              {controls}
              <div className="au-inline">
                <label>
                  Keep on for
                  <select
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                  >
                    {[
                      ["5", "5 min"],
                      ["15", "15 min"],
                      ["30", "30 min"],
                      ["60", "1 hour"],
                      ["120", "2 hours"],
                      ["sunset", "Until sunset"],
                      ["sunrise", "Until sunrise"],
                      ["next", "Until next scheduled change"],
                      ["cancel", "Until cancelled"],
                      ["custom", "Custom minutes"],
                    ].map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                {duration === "custom" && (
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    value={custom}
                    onChange={(e) => setCustom(+e.target.value)}
                  />
                )}
                <button
                  className="au-primary"
                  disabled={!control || !targets.length || busy}
                  onClick={() =>
                    run(() =>
                      api.post("/automation/overrides", {
                        groupIds: targets,
                        state: "ON",
                        duration:
                          duration === "custom"
                            ? custom
                            : /^\d+$/.test(duration)
                              ? +duration
                              : duration,
                      }),
                    )
                  }
                >
                  Turn on selected lights early
                </button>
              </div>
              {groups.flatMap((g) =>
                g.overrides.map((o) => (
                  <p key={o.id}>
                    {g.name} · {o.state} ·{" "}
                    {o.expires_at
                      ? Math.max(
                          0,
                          Math.ceil(
                            (Date.parse(o.expires_at) - Date.now()) / 60000,
                          ),
                        ) + " min remaining"
                      : "Until cancelled"}{" "}
                    {control && (
                      <button
                        onClick={() =>
                          run(() => api.delete("/automation/overrides/" + o.id))
                        }
                      >
                        Cancel override
                      </button>
                    )}
                  </p>
                )),
              )}
            </section>
          ) : (
            <section className="au-card">
              <h2>Relay rotation</h2>
              {controls}
              <div className="au-inline">
                <label>
                  Name
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  Selection
                  <select value={rot} onChange={(e) => setRot(e.target.value)}>
                    <option value="fixed">Fixed selection</option>
                    <option value="daily">Rotate daily</option>
                    <option value="hours">Lowest observed ON hours</option>
                  </select>
                </label>
                <label>
                  Minimum groups
                  <input
                    type="number"
                    min={1}
                    max={targets.length}
                    value={min}
                    onChange={(e) => setMin(+e.target.value)}
                  />
                </label>
                <button
                  disabled={!write || !name || !targets.length || busy}
                  onClick={() =>
                    run(() =>
                      api.post("/automation/rotations", {
                        name,
                        strategy: rot,
                        groupIds: targets,
                        target: min,
                      }),
                    )
                  }
                >
                  Save rotation
                </button>
              </div>
              {list.data?.rotations.map((t) => (
                <p key={t.id}>
                  {t.name} · {t.target} of {t.group_ids.length} groups{" "}
                  {write && (
                    <button
                      onClick={() =>
                        run(() => api.delete("/automation/rotations/" + t.id))
                      }
                    >
                      Remove
                    </button>
                  )}
                </p>
              ))}
            </section>
          )}
        </>
      )}
    </main>
  );
}
