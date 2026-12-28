import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleAlert,
  Clock3,
  Search,
} from "lucide-react";
import { useApp } from "../context";
import { Button } from "../components/UI";

export const emptyChoice = {
  location: "",
  division: "",
  device: "",
  group: "",
};
export const groupChoice = (g) => ({
  location: String(g.location_id),
  division: String(g.division_id),
  device: g.device_id,
  group: String(g.id),
});

const states = {
  calibrated: ["Calibrated", "good", CheckCircle2],
  recommended: ["Recalibration recommended", "warn", CircleAlert],
  required: ["Calibration required", "warn", CircleAlert],
  running: ["Calibration in progress", "busy", Clock3],
  review: ["Awaiting review", "busy", Clock3],
  shared: ["Shared current sensor", "neutral", Circle],
  missing: ["No sensor assigned", "neutral", Circle],
  failed: ["Calibration failed", "bad", CircleAlert],
};
function stateFor(group) {
  return states[group.calibration_state]
    ? group.calibration_state
    : !group.ct_key
      ? "missing"
      : group.sensor_shared
        ? "shared"
        : group.last_calibrated_at
          ? group.review_required || group.review_due
            ? "recommended"
            : "calibrated"
          : "required";
}
export function CalibrationStatus({ group }) {
  const { t } = useApp();
  const [label, tone, Icon] = states[stateFor(group)];
  return (
    <span className={"circuit-status " + tone}>
      <Icon size={15} aria-hidden="true" />
      {t(label)}
    </span>
  );
}
export function RelayName({ group }) {
  const { t } = useApp();
  const numeric = /^RLY(\d+)$/i.exec(group.relay_key);
  return <>{numeric ? t("Relay") + " " + numeric[1] : group.relay_key}</>;
}
export function OnlineStatus({ controller }) {
  const { t } = useApp();
  return (
    <span
      className={
        "circuit-presence " + (controller?.online === true ? "online" : "")
      }
    >
      <i />
      {t(
        controller?.online === true
          ? "Online"
          : controller?.online === false
            ? "Offline"
            : "Unconfirmed",
      )}
    </span>
  );
}

function controllerOptions(data) {
  const divisionsById = new Map(data.divisions.map((d) => [String(d.id), d]));
  const sitesById = new Map(
    data.locations.map((l) => [String(l.id), l.location_name]),
  );
  const byDevice = new Map();
  for (const g of data.groups) {
    if (!byDevice.has(g.device_id)) byDevice.set(g.device_id, []);
    byDevice.get(g.device_id).push(g);
  }
  return data.controllers.map((c) => {
    const groups = byDevice.get(c.device_id) || [];
    const ids = new Set(
      [c.division_id, ...groups.map((g) => g.division_id)]
        .filter((v) => v != null)
        .map(String),
    );
    const paths = [...ids].flatMap((id) => {
      const d = divisionsById.get(id);
      return d
        ? [
            {
              division: id,
              location: String(d.location_id),
              title: [
                sitesById.get(String(d.location_id)),
                d.division_name,
              ].join(" / "),
            },
          ]
        : [];
    });
    return { ...c, groups, paths };
  });
}
function controllerTitle(controller) {
  const label=controller.display_id || controller.device_id;
  return controller.name && controller.name !== label
    ? label + " · " + controller.name
    : label;
}
function ControllerLabel({ controller, place }) {
  const { t } = useApp();
  const c = controller;
  return (
    <>
      {controllerTitle(c)} · {place || t("No assigned division")} ·{" "}
      {c.groups.length} {t("Relays")} ·{" "}
      {c.supported_ct_count ?? t("Unverified")} {t("Sensors")} ·{" "}
      {t(c.online ? "Online" : c.online === false ? "Offline" : "Unconfirmed")}
    </>
  );
}

function RelayCards({ controller, choose }) {
  const { t, language } = useApp();
  const [search, setSearch] = useState(""),
    [status, setStatus] = useState("");
  const groups = controller.groups.filter(
    (g) =>
      (!status || stateFor(g) === status) &&
      [
        g.relay_key,
        g.name,
        g.ct_key,
        g.division_name,
        g.relay_key.replace(/^RLY/i, t("Relay") + " "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <section className="panel circuit-relays" aria-label={t("Relay channels")}>
      <header className="circuit-list-head">
        <div>
          <h2>{controllerTitle(controller)}</h2>
          <OnlineStatus controller={controller} />
        </div>
        <div className="circuit-filters">
          <label>
            {t("Search relays")}
            <input
              type="search"
              placeholder={t("Relay")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label>
            {t("Filter by calibration status")}
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t("All statuses")}</option>
              {Object.entries(states).map(([key, [label]]) => (
                <option key={key} value={key}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      {groups.length === 0 ? (
        <p role="status">
          {t(
            controller.groups.length
              ? "No matching relays"
              : "No relays configured",
          )}
        </p>
      ) : (
        <div className="circuit-card-grid">
          {groups.map((g) => {
            const state = stateFor(g);
            const unavailable = [
              "missing",
              "shared",
              "running",
              "review",
            ].includes(state);
            const hasProfile = g.has_calibration ?? !!g.last_calibrated_at;
            return (
              <article
                className="circuit-card"
                data-relay-card={g.id}
                key={g.id}
              >
                <div className="circuit-card-head">
                  <div>
                    <span className="circuit-relay-key">
                      <RelayName group={g} />
                    </span>
                    <h3>{g.name}</h3>
                  </div>
                  <CalibrationStatus group={g} />
                </div>
                {controller.paths.length > 1 && (
                  <small>
                    {g.location_name} / {g.division_name}
                  </small>
                )}
                <p className="circuit-load">
                  {g.bulb_count} {t("Connected bulbs").toLowerCase()}{" "}
                  <span>·</span> {Number(g.installed_watts)} W
                </p>
                <dl className="circuit-card-stats">
                  <div>
                    <dt>{t("Current sensor")}</dt>
                    <dd>{g.ct_key || t("Unassigned")}</dd>
                  </div>
                  <div>
                    <dt>{t("Operating status")}</dt>
                    <dd>
                      {t(
                        ["ON", "OFF"].includes(g.operating_state)
                          ? g.operating_state
                          : "Status unavailable",
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Last calibrated")}</dt>
                    <dd>
                      {g.last_calibrated_at
                        ? new Date(g.last_calibrated_at).toLocaleDateString(
                            language + "-IN",
                          )
                        : t(
                            hasProfile
                              ? "Date unavailable"
                              : "No saved calibration",
                          )}
                    </dd>
                  </div>
                </dl>
                <Button
                  variant={unavailable ? "secondary" : "primary"}
                  onClick={() => choose(groupChoice(g))}
                >
                  {t(
                    unavailable
                      ? "View circuit"
                      : hasProfile
                        ? "Recalibrate"
                        : "Calibrate",
                  )}
                  <ChevronRight size={17} aria-hidden="true" />
                </Button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function CalibrationPicker({ data, choice, choose }) {
  const { t } = useApp();
  const controllers = useMemo(() => controllerOptions(data), [data]);
  const [quick, setQuick] = useState(""),
    [siteText, setSiteText] = useState(""),
    [findSite, setFindSite] = useState(false);
  useEffect(() => {
    if (!choice.location && !choice.division && !choice.device) {
      setQuick("");
      setFindSite(false);
      setSiteText("");
    }
  }, [choice.location, choice.division, choice.device]);
  const candidate = controllers.find((c) => c.device_id === choice.device);
  const query = quick.trim().toLowerCase();
  const matches = query
    ? controllers.filter((c) =>
        [c.display_id,c.device_id, c.name].filter(Boolean).some((v) => v.toLowerCase().includes(query)),
      )
    : [];
  const single = matches.find((c) => [c.display_id,c.device_id].some(v=>v?.toLowerCase()===query));
  const scoped = controllers.filter((c) =>
    c.paths.some((p) => p.division === choice.division),
  );
  const divisions = data.divisions.filter(
    (d) => String(d.location_id) === choice.location,
  );
  const sites = data.locations.filter(
    (s) =>
      s.location_name.toLowerCase().includes(siteText.trim().toLowerCase()) ||
      String(s.id) === choice.location,
  );
  function pickController(c, path) {
    choose({
      ...emptyChoice,
      device: c.device_id,
      location: path?.location || "",
      division: path?.division || "",
    });
  }
  function directSearch(value) {
    setQuick(value);
    const match = controllers.find(
      (c) => [c.display_id,c.device_id].some(v=>v?.toLowerCase()===value.trim().toLowerCase()),
    );
    if (match && match.paths.length <= 1) pickController(match, match.paths[0]);
  }
  function select(next) {
    setQuick("");
    choose(next);
  }
  return (
    <>
      <section className="panel fleet-pick circuit-picker">
        <div className="circuit-pick-head">
          <h2>{t("Choose a circuit")}</h2>
          <div className="circuit-quick">
            <label htmlFor="calibration-controller-search">
              {t("Find a controller by ID or name")}
            </label>
            <div className="circuit-search-input">
              <Search size={17} aria-hidden="true" />
              <input
                id="calibration-controller-search"
                data-testid="calibration-controller-search"
                type="search"
                autoComplete="off"
                placeholder={t("Search all locations")}
                value={quick}
                onChange={(e) => directSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuick("");
                }}
              />
            </div>
            {query &&
              !(
                single?.device_id === choice.device && single.paths.length <= 1
              ) && (
                <div className="circuit-matches">
                  {single?.paths.length > 1 && (
                    <p>{t("Choose a division for this controller.")}</p>
                  )}
                  {!matches.length && (
                    <p role="status">{t("No matching controllers")}</p>
                  )}
                  {matches.flatMap((c) =>
                    (c.paths.length ? c.paths : [null]).map((p) => (
                      <button
                        type="button"
                        key={c.device_id + "/" + (p?.division || "")}
                        onClick={() => {
                          setQuick("");
                          pickController(c, p);
                        }}
                      >
                        <ControllerLabel controller={c} place={p?.title} />
                      </button>
                    )),
                  )}
                </div>
              )}
          </div>
        </div>
        <fieldset className="fleet-fields circuit-fields">
          <div className="circuit-field">
            <div className="circuit-field-label">
              <label htmlFor="calibration-location">{t("Location")}</label>
              <button
                type="button"
                className="circuit-search-toggle"
                aria-label={t("Search locations")}
                title={t("Search locations")}
                aria-expanded={findSite}
                onClick={() => {
                  setFindSite(!findSite);
                  setSiteText("");
                }}
              >
                <Search size={16} />
              </button>
            </div>
            {findSite && (
              <input
                aria-label={t("Find a location")}
                autoFocus
                type="search"
                value={siteText}
                onChange={(e) => setSiteText(e.target.value)}
                placeholder={t("Find a location")}
              />
            )}
            <select
              id="calibration-location"
              aria-label={t("Select location")}
              data-guide="location"
              data-guide-next={!choice.location ? "circuit" : undefined}
              value={choice.location}
              onChange={(e) => {
                select({ ...emptyChoice, location: e.target.value });
                setFindSite(false);
                setSiteText("");
              }}
            >
              <option value="">{t("Select location")}</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.location_name}
                </option>
              ))}
            </select>
          </div>
          <label>
            {t("Division")}
            <select
              aria-label={t("Division")}
              disabled={!choice.location}
              data-guide-next={
                choice.location && !choice.division ? "circuit" : undefined
              }
              value={choice.division}
              onChange={(e) =>
                select({
                  ...emptyChoice,
                  location: choice.location,
                  division: e.target.value,
                })
              }
            >
              <option value="">{t("Select division")}</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.division_name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Controller")}
            <select
              aria-label={t("Controller")}
              disabled={!choice.division}
              data-guide-next={
                choice.division && !choice.device ? "circuit" : undefined
              }
              value={choice.device}
              onChange={(e) =>
                select({ ...choice, device: e.target.value, group: "" })
              }
            >
              <option value="">{t("Select controller")}</option>
              {(choice.division ? scoped : candidate ? [candidate] : []).map(
                (c) => (
                  <option key={c.id} value={c.device_id}>
                    <ControllerLabel
                      controller={c}
                      place={
                        c.paths.find((p) => p.division === choice.division)
                          ?.title
                      }
                    />
                  </option>
                ),
              )}
            </select>
          </label>
          <label>
            {t("Relay")}
            <select
              aria-label={t("Relay")}
              disabled={!candidate?.groups.length}
              data-guide-next={
                choice.device && !choice.group ? "circuit" : undefined
              }
              value=""
              onChange={(e) => {
                const g = candidate?.groups.find(
                  (g) => String(g.id) === e.target.value,
                );
                if (g) select(groupChoice(g));
              }}
            >
              <option value="">{t("Select relay")}</option>
              {candidate?.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.relay_key} · {g.name}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
      </section>
      {candidate && (
        <RelayCards
          key={candidate.device_id}
          controller={candidate}
          choose={choose}
        />
      )}
    </>
  );
}
