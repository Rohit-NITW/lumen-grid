import { useState } from "react";
import { api, errorMessage } from "../api";
import { useApp, useQuery } from "../context";

const en = {
  title: "Lighting schedules",
  scope: "Apply at",
  location: "Location",
  division: "Division",
  controller: "Controller",
  circuit: "Relay circuit",
  target: "Choose equipment",
  mode: "Schedule mode",
  inherit: "Use parent schedule",
  manual: "Manual control",
  fixed: "Fixed times",
  solar: "Sunset to sunrise",
  custom: "Advanced schedule",
  start: "Switch ON",
  end: "Switch OFF",
  offsetOn: "Minutes from sunset",
  offsetOff: "Minutes from sunrise",
  week: "Operating days",
  preview: "Preview seven days",
  save: "Apply schedule",
  confirm: "Confirm schedule change",
  cancel: "Cancel",
  impact: "Circuits in scope",
  effective: "Current schedules",
  source: "Source",
  default: "Default",
  next: "Next event",
  tomorrow: "Tomorrow’s sunrise",
  sunset: "Sunset",
  hours: "Operating hours",
  day: "Date",
  override: "Manual override",
  duration: "Duration",
  until: "Until cancelled",
  event: "Until next scheduled event",
  minutes: "minutes",
  active: "Active override",
  set: "Apply override",
  stop: "End override",
  site: "Solar location settings",
  lat: "Latitude",
  lon: "Longitude",
  zone: "Time zone",
  saveSite: "Save location settings",
  review: "Review schedule before applying",
  overrides: "More specific schedules take priority.",
  ok: "Saved",
  current: "Current target",
  empty: "Select a target",
  noevents: "No upcoming event",
  ended: "Override ended",
  busy: "Loading",
  edit: "Edit",
  confirmOverride: "Confirm manual override",
  manualHelp:
    "Manual control holds the last accepted state until a command changes it.",
  inheritHelp:
    "The next available parent schedule applies. A circuit with no schedule uses manual control.",
  units:
    "Use a negative offset for earlier switching or a positive offset for later switching.",
};
const hi = {
  ...en,
  title: "प्रकाश समय-सारणी",
  scope: "लागू करने का स्तर",
  location: "स्थान",
  division: "विभाग",
  controller: "कंट्रोलर",
  circuit: "रिले सर्किट",
  target: "उपकरण चुनें",
  mode: "समय-सारणी मोड",
  inherit: "ऊपरी स्तर की समय-सारणी",
  manual: "मैनुअल नियंत्रण",
  fixed: "निश्चित समय",
  solar: "सूर्यास्त से सूर्योदय",
  custom: "उन्नत समय-सारणी",
  start: "चालू समय",
  end: "बंद समय",
  offsetOn: "सूर्यास्त से मिनट",
  offsetOff: "सूर्योदय से मिनट",
  week: "संचालन के दिन",
  preview: "सात दिनों का पूर्वावलोकन",
  save: "समय-सारणी लागू करें",
  confirm: "बदलाव की पुष्टि करें",
  cancel: "रद्द करें",
  impact: "चयनित सर्किट",
  effective: "वर्तमान समय-सारणी",
  source: "स्रोत",
  default: "डिफ़ॉल्ट",
  next: "अगली घटना",
  tomorrow: "कल का सूर्योदय",
  sunset: "सूर्यास्त",
  hours: "संचालन घंटे",
  day: "तिथि",
  override: "मैनुअल ओवरराइड",
  duration: "अवधि",
  until: "रद्द करने तक",
  event: "अगली निर्धारित घटना तक",
  minutes: "मिनट",
  active: "सक्रिय ओवरराइड",
  set: "ओवरराइड लागू करें",
  stop: "ओवरराइड समाप्त करें",
  site: "स्थान की सौर सेटिंग",
  lat: "अक्षांश",
  lon: "देशांतर",
  zone: "समय क्षेत्र",
  saveSite: "स्थान सेटिंग सहेजें",
  review: "लागू करने से पहले पूर्वावलोकन देखें",
  overrides: "अधिक विशिष्ट समय-सारणी को प्राथमिकता मिलती है।",
  ok: "सहेजा गया",
  current: "वर्तमान चयन",
  empty: "उपकरण चुनें",
  noevents: "कोई आगामी घटना नहीं",
  ended: "ओवरराइड समाप्त",
  busy: "लोड हो रहा है",
  confirmOverride: "मैनुअल ओवरराइड की पुष्टि करें",
  manualHelp: "अगले आदेश तक अंतिम स्थिति कायम रहेगी।",
  inheritHelp:
    "ऊपरी स्तर की समय-सारणी लागू होगी। कोई समय-सारणी न होने पर मैनुअल नियंत्रण लागू होगा।",
  units: "पहले के लिए ऋणात्मक और बाद के लिए धनात्मक मिनट दें।",
};
const te = {
  ...en,
  title: "దీపాల షెడ్యూల్",
  scope: "వర్తించే స్థాయి",
  location: "ప్రాంతం",
  division: "విభాగం",
  controller: "కంట్రోలర్",
  circuit: "రిలే సర్క్యూట్",
  target: "పరికరాన్ని ఎంచుకోండి",
  mode: "షెడ్యూల్ విధానం",
  inherit: "పై స్థాయి షెడ్యూల్",
  manual: "మాన్యువల్ నియంత్రణ",
  fixed: "నిర్దిష్ట సమయాలు",
  solar: "సూర్యాస్తమయం నుండి సూర్యోదయం",
  custom: "అధునాతన షెడ్యూల్",
  start: "ఆన్ సమయం",
  end: "ఆఫ్ సమయం",
  offsetOn: "సూర్యాస్తమయం నుండి నిమిషాలు",
  offsetOff: "సూర్యోదయం నుండి నిమిషాలు",
  week: "పని దినాలు",
  preview: "ఏడు రోజుల ప్రివ్యూ",
  save: "షెడ్యూల్ వర్తింపజేయండి",
  confirm: "మార్పును నిర్ధారించండి",
  cancel: "రద్దు",
  impact: "ఎంచుకున్న సర్క్యూట్లు",
  effective: "ప్రస్తుత షెడ్యూల్లు",
  source: "మూలం",
  default: "డిఫాల్ట్",
  next: "తదుపరి సంఘటన",
  tomorrow: "రేపటి సూర్యోదయం",
  sunset: "సూర్యాస్తమయం",
  hours: "పని గంటలు",
  day: "తేదీ",
  override: "మాన్యువల్ ఓవర్‌రైడ్",
  duration: "వ్యవధి",
  until: "రద్దు చేసే వరకు",
  event: "తదుపరి షెడ్యూల్ వరకు",
  minutes: "నిమిషాలు",
  active: "సక్రియ ఓవర్‌రైడ్",
  set: "ఓవర్‌రైడ్ వర్తింపజేయండి",
  stop: "ఓవర్‌రైడ్ ముగించండి",
  site: "ప్రాంత సౌర సెట్టింగులు",
  lat: "అక్షాంశం",
  lon: "రేఖాంశం",
  zone: "సమయ మండలం",
  saveSite: "ప్రాంత సెట్టింగులు సేవ్ చేయండి",
  review: "వర్తింపజేసే ముందు ప్రివ్యూ చూడండి",
  overrides: "దిగువ స్థాయి షెడ్యూల్‌కు ప్రాధాన్యత ఉంటుంది.",
  ok: "సేవ్ అయింది",
  current: "ప్రస్తుత ఎంపిక",
  empty: "పరికరాన్ని ఎంచుకోండి",
  noevents: "తదుపరి సంఘటన లేదు",
  ended: "ఓవర్‌రైడ్ ముగిసింది",
  busy: "లోడ్ అవుతోంది",
  confirmOverride: "మాన్యువల్ ఓవర్‌రైడ్ నిర్ధారించండి",
  manualHelp: "మరో ఆదేశం వచ్చే వరకు చివరి స్థితి కొనసాగుతుంది.",
  inheritHelp: "పై స్థాయి షెడ్యూల్ వర్తిస్తుంది. షెడ్యూల్ లేకపోతే మాన్యువల్ నియంత్రణ వర్తిస్తుంది.",
  units: "ముందుగా మార్చడానికి ఋణ, తరువాత మార్చడానికి ధన నిమిషాలు ఇవ్వండి.",
};
const clock = (m) =>
  m == null
    ? "—"
    : [Math.floor(m / 60), m % 60]
        .map((n) => String(n).padStart(2, "0"))
        .join(":");
const minuteOf = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

function Editor({ scope, id, targetName, info, groups, t, lang }) {
  const { user, refresh } = useApp(),
    canWrite = user?.permissions?.includes("schedules"),
    canSwitch = user?.permissions?.includes("switch");
  const row = info.explicit,
    interval = row?.payload?.intervals?.[0];
  const [form, setForm] = useState(() => ({
    mode: row?.mode ?? "inherit",
    onMinute: interval?.start.minute ?? 1080,
    offMinute: interval?.end.minute ?? 360,
    sunsetOffset: interval?.start.offset ?? -15,
    sunriseOffset: interval?.end.offset ?? 15,
    days: interval?.days ?? [0, 1, 2, 3, 4, 5, 6],
  }));
  const [sample, setSample] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [confirmation, setConfirmation] = useState(""),
    [feedback, setFeedback] = useState(""),
    [state, setState] = useState("ON"),
    [duration, setDuration] = useState("30");
  const change = (key, value) => {
    setForm({ ...form, [key]: value });
    setSample(null);
    setConfirmation("");
    setFeedback("");
  };
  const args = { scope, id, ...form };
  const fmt = (time) =>
    time
      ? new Intl.DateTimeFormat(lang, {
          timeZone: sample.site.timezone,
          dateStyle: "short",
          timeStyle: "short",
        }).format(time)
      : "—";
  async function action(name, overrideId) {
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      if (name === "preview")
        setSample((await api.post("/automation/policy/preview", args)).data);
      if (name === "save") {
        await api.put("/automation/policy", {
          ...args,
          revision: row?.revision ?? null,
        });
        setFeedback(t.ok);
        refresh();
      }
      if (name === "override") {
        await api.post("/automation/overrides", {
          kind: "manual",
          groupIds: [id],
          state,
          duration: ["next", "cancel"].includes(duration)
            ? duration
            : Number(duration),
        });
        setFeedback(t.ok);
        refresh();
      }
      if (name === "end") {
        await api.delete("/automation/overrides/" + overrideId);
        setFeedback(t.ended);
        refresh();
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setConfirmation("");
    }
  }
  const timed = ["fixed", "solar"].includes(form.mode),
    overrides = groups.find((g) => g.id === id)?.overrides ?? [];
  return (
    <>
      <section className="au-card">
        <h2>{targetName}</h2>
        <p>
          {t.impact} · {info.groups.length}. {t.overrides}
        </p>
        <label>
          {t.mode}
          <select
            value={form.mode}
            onChange={(e) => change("mode", e.target.value)}
          >
            {[
              "inherit",
              "manual",
              "fixed",
              "solar",
              ...(row?.mode === "custom" ? ["custom"] : []),
            ].map((k) => (
              <option value={k} key={k}>
                {t[k]}
              </option>
            ))}
          </select>
        </label>
        {form.mode === "manual" && <p>{t.manualHelp}</p>}
        {form.mode === "inherit" && <p>{t.inheritHelp}</p>}
        {form.mode === "fixed" && (
          <div className="au-inline">
            {[
              ["onMinute", "start"],
              ["offMinute", "end"],
            ].map(([key, label]) => (
              <label key={key}>
                {t[label]}
                <input
                  type="time"
                  value={clock(form[key])}
                  onChange={(e) =>
                    e.target.value && change(key, minuteOf(e.target.value))
                  }
                />
              </label>
            ))}
          </div>
        )}
        {form.mode === "solar" && (
          <>
            <div className="au-inline">
              {[
                ["sunsetOffset", "offsetOn"],
                ["sunriseOffset", "offsetOff"],
              ].map(([key, label]) => (
                <label key={key}>
                  {t[label]}
                  <input
                    type="number"
                    min="-720"
                    max="720"
                    value={form[key]}
                    onChange={(e) => change(key, Number(e.target.value))}
                  />
                </label>
              ))}
            </div>
            <p>{t.units}</p>
          </>
        )}
        {timed && (
          <fieldset className="au-inline">
            <legend>{t.week}</legend>
            {Array.from({ length: 7 }, (_, n) => (
              <label key={n}>
                <input
                  type="checkbox"
                  checked={form.days.includes(n)}
                  onChange={(e) =>
                    change(
                      "days",
                      e.target.checked
                        ? [...form.days, n]
                        : form.days.filter((d) => d !== n),
                    )
                  }
                />
                {new Intl.DateTimeFormat(lang, {
                  weekday: "short",
                  timeZone: "UTC",
                }).format(Date.UTC(2024, 0, 7 + n))}
              </label>
            ))}
          </fieldset>
        )}
        {form.mode !== "custom" && (
          <div className="au-inline">
            {timed && (
              <button
                disabled={busy || !form.days.length}
                onClick={() => action("preview")}
              >
                {t.preview}
              </button>
            )}
            {canWrite && (
              <button
                className="au-primary"
                disabled={busy || (timed && !sample)}
                onClick={() => setConfirmation("save")}
              >
                {t.save}
              </button>
            )}
          </div>
        )}
        {confirmation === "save" && (
          <div className="au-inline" role="group">
            <strong>
              {t.confirm} · {targetName} · {t[form.mode]}
            </strong>
            <button disabled={busy} onClick={() => action("save")}>
              {t.confirm}
            </button>
            <button onClick={() => setConfirmation("")}>{t.cancel}</button>
          </div>
        )}
      </section>
      {sample && (
        <section className="au-card">
          <h2>{t.preview}</h2>
          <p>
            {sample.site.timezone} · {t.next} ·{" "}
            {sample.next
              ? sample.next.state + " " + fmt(sample.next.at)
              : t.noevents}
          </p>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  {["day", "sunset", "start", "tomorrow", "end", "hours"].map(
                    (k) => (
                      <th key={k}>{t[k]}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {sample.days.map((d) => (
                  <tr key={d.day}>
                    <td>{d.day}</td>
                    <td>{clock(d.sunset)}</td>
                    <td>{fmt(d.intervals[0]?.on)}</td>
                    <td>{clock(d.sunriseTomorrow)}</td>
                    <td>{fmt(d.intervals[0]?.off)}</td>
                    <td>{d.intervals[0]?.hours.toFixed(2) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {scope === "circuit" && (
        <section className="au-card">
          <h2>{t.override}</h2>
          {overrides.map((o) => (
            <p key={o.id}>
              {t.active} · {o.state} ·{" "}
              {o.expires_at
                ? new Date(o.expires_at).toLocaleString(lang)
                : t.until}{" "}
              {canSwitch && (
                <button disabled={busy} onClick={() => action("end", o.id)}>
                  {t.stop}
                </button>
              )}
            </p>
          ))}
          {canSwitch && (
            <div className="au-inline">
              <select
                aria-label={t.override}
                value={state}
                onChange={(e) => {
                  setState(e.target.value);
                  setConfirmation("");
                }}
              >
                {["ON", "OFF"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <label>
                {t.duration}
                <select
                  value={duration}
                  onChange={(e) => {
                    setDuration(e.target.value);
                    setConfirmation("");
                  }}
                >
                  {["30", "60", "next", "cancel"].map((k) => (
                    <option key={k} value={k}>
                      {k === "next"
                        ? t.event
                        : k === "cancel"
                          ? t.until
                          : k + " " + t.minutes}
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={() => setConfirmation("override")}>
                {t.set}
              </button>
            </div>
          )}
          {confirmation === "override" && (
            <div className="au-inline">
              <button disabled={busy} onClick={() => action("override")}>
                {t.confirmOverride} · {state}
              </button>
              <button onClick={() => setConfirmation("")}>{t.cancel}</button>
            </div>
          )}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      <details className="au-card">
        <summary>
          {t.effective} · {info.groups.length}
        </summary>
        {info.groups.map((g) => (
          <p key={g.id}>
            {g.name} · {t[g.mode]} · {t.source} · {t[g.source || "default"]}
          </p>
        ))}
      </details>
    </>
  );
}
function SolarSite({ site, id, t }) {
  const { refresh } = useApp(),
    [lat, setLat] = useState(site.latitude ?? ""),
    [lon, setLon] = useState(site.longitude ?? ""),
    [zone, setZone] = useState(site.timezone),
    [message, setMessage] = useState("");
  return (
    <details className="au-card">
      <summary>{t.site}</summary>
      <form
        className="au-inline"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.put("/automation/sites/" + id, {
              latitude: Number(lat),
              longitude: Number(lon),
              timezone: zone,
            });
            setMessage(t.ok);
            refresh();
          } catch (err) {
            setMessage(errorMessage(err));
          }
        }}
      >
        {[
          [t.lat, lat, setLat, -90, 90],
          [t.lon, lon, setLon, -180, 180],
        ].map(([label, value, set, min, max]) => (
          <label key={label}>
            {label}
            <input
              required
              type="number"
              step="any"
              min={min}
              max={max}
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          </label>
        ))}
        <label>
          {t.zone}
          <input
            required
            value={zone}
            onChange={(e) => setZone(e.target.value)}
          />
        </label>
        <button>{t.saveSite}</button>
      </form>
      {message && <p role="status">{message}</p>}
    </details>
  );
}
export default function SimpleAutomation() {
  const { language, selectedLocation, user } = useApp(),
    t = { hi, te }[language] || en;
  const list = useQuery("/automation"),
    sites = useQuery("/locations"),
    [scope, setScope] = useState("location"),
    [chosen, setChosen] = useState("");
  const groups = (list.data?.groups || []).filter(
    (g) =>
      !selectedLocation || String(g.location_id) === String(selectedLocation),
  );
  const locations = sites.data?.data || [],
    column = {
      location: "location_id",
      division: "division_id",
      controller: "controller_id",
      circuit: "id",
    }[scope];
  const choices = new Map(
    groups.map((g) => [
      g[column],
      scope === "location"
        ? (locations.find((s) => s.id === g.location_id)?.name ??
          String(g.location_id))
        : scope === "division"
          ? g.division_name
          : scope === "controller"
            ? g.device_id + " · " + g.controller_name
            : g.device_id + " / " + g.relay_key + " · " + g.name,
    ]),
  );
  const id = choices.has(Number(chosen))
    ? Number(chosen)
    : choices.keys().next().value;
  const policy = useQuery(id ? "/automation/policy" : null, { scope, id }),
    siteId = groups.find((g) => g[column] === id)?.location_id,
    solar = useQuery(siteId ? "/automation/sites/" + siteId : null, {
      days: 1,
    });
  return (
    <main className="au">
      <h1>{t.title}</h1>
      <section className="au-card">
        <div className="au-inline">
          <label>
            {t.scope}
            <select
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                setChosen("");
              }}
            >
              {["location", "division", "controller", "circuit"].map((k) => (
                <option key={k} value={k}>
                  {t[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.target}
            <select
              value={id ?? ""}
              onChange={(e) => setChosen(e.target.value)}
            >
              {Array.from(choices, ([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>
      {policy.data?.scope === scope &&
        policy.data.id === id &&
        !policy.loading && (
          <Editor
            key={[scope, id, policy.data.explicit?.revision].join("/")}
            scope={scope}
            id={id}
            targetName={choices.get(id)}
            info={policy.data}
            groups={groups}
            t={t}
            lang={language}
          />
        )}
      {(list.error || policy.error) && (
        <p role="alert">{list.error || policy.error}</p>
      )}
      {user?.permissions?.includes("schedules") && solar.data?.site && (
        <SolarSite key={siteId} id={siteId} site={solar.data.site} t={t} />
      )}
    </main>
  );
}
