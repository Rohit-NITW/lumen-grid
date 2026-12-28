import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Clock3, SlidersHorizontal } from "lucide-react";
import { useApp, useQuery } from "../context";
import { relayEndpoint } from "../channel";
import { Button, PageHeading, QueryState } from "../components/UI";
import { Wizard } from "../components/CalibrationWizard";
import { CalibrationHistory } from "../components/CalibrationHistory";
import { CalibrationHelpButton } from "../components/PortalGuide";
import {
  CalibrationPicker,
  emptyChoice,
  groupChoice,
} from "./CalibrationPicker";
import { CircuitReview, assignmentPath } from "./CalibrationCircuitReview";
import "./fleet.css";
import "./calibration-selection.css";

function controllerChoice(data, params) {
  const device = data.controllers.find(
    (c) => c.device_id === params.get("device"),
  );
  const registered = new Set(
    data.groups
      .filter((g) => g.device_id === device?.device_id)
      .map((g) => String(g.division_id)),
  );
  if (device?.division_id != null) registered.add(String(device.division_id));
  const requestedDivision =
    params.get("division") ||
    (device && registered.size === 1 ? [...registered][0] : "");
  const division = data.divisions.find(
    (d) =>
      String(d.id) === requestedDivision &&
      (!device || registered.has(requestedDivision)),
  );
  const location = data.locations.find(
    (l) =>
      String(l.id) ===
      String(division?.location_id || params.get("location") || ""),
  );
  return {
    location: location ? String(location.id) : "",
    division: division ? String(division.id) : "",
    device: device?.device_id || "",
    group: "",
  };
}

function Selector({ data }) {
  const { user, config, refresh, t } = useApp();
  const [params, setParams] = useSearchParams();
  const lockKey = "candela-active-calibration-" + user.id;
  const [locked, setLocked] = useState(() => {
    const saved = sessionStorage.getItem(lockKey);
    const active = data.groups.find((g) => String(g.id) === saved);
    return ["running", "review"].includes(active?.latest_attempt_status)
      ? saved
      : "";
  });
  useEffect(() => {
    if (!locked) sessionStorage.removeItem(lockKey);
  }, [lockKey, locked]);
  const requested = params.get("group");
  const target = locked || requested;
  const group = data.groups.find(
    (g) =>
      String(g.id) === target &&
      (locked ||
        [
          ["device", g.device_id],
          ["relay", g.relay_key],
          ["ct", g.ct_key],
          ["sensor", g.ct_key],
          ["circuit", g.circuit_id],
          ["division", g.division_id],
          ["location", g.location_id],
        ].every(
          ([key, expected]) =>
            !params.has(key) || params.get(key) === String(expected),
        )),
  );
  const choice = group ? groupChoice(group) : controllerChoice(data, params);
  const controller = data.controllers.find(
    (c) => c.device_id === choice.device,
  );
  const history =
    !locked && (!target || !!group) && params.get("tab") === "history";
  function navigate(next, tab = "new") {
    if (locked) return;
    const search = new URLSearchParams();
    if (next.group) search.set("group", next.group);
    else
      for (const key of ["location", "division", "device"])
        if (next[key]) search.set(key, next[key]);
    if (tab === "history") search.set("tab", "history");
    if (params.has("guide")) search.set("guide", params.get("guide"));
    setParams(search, { replace: true });
  }
  function changeRelay() {
    navigate({ ...choice, group: "" });
  }
  function changeController() {
    navigate({ ...choice, device: "", group: "" });
  }
  const endpoint = relayEndpoint(group, config);
  const unavailable =
    group &&
    (!group.ct_key
      ? "No current sensor assigned to this circuit."
      : group.sensor_shared
        ? "This sensor monitors multiple relays. Independent calibration is unavailable."
        : !endpoint
          ? "This circuit has no commissioned measurement channel."
          : null);
  return (
    <>
      <div
        className="circuit-tabs"
        role="tablist"
        aria-label={t("Calibration")}
        onKeyDown={(event) => {
          if (
            locked ||
            !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
          )
            return;
          const tab =
            event.key === "Home"
              ? "new"
              : event.key === "End"
                ? "history"
                : history
                  ? "new"
                  : "history";
          event.preventDefault();
          navigate(choice, tab);
          event.currentTarget.querySelector("#circuit-tab-" + tab)?.focus();
        }}
      >
        <button
          type="button"
          role="tab"
          id="circuit-tab-new"
          aria-selected={!history}
          aria-controls="circuit-tab-content"
          tabIndex={history ? -1 : 0}
          onClick={() => {
            if (history) navigate(choice);
          }}
        >
          <SlidersHorizontal size={17} />
          {t("New Calibration")}
        </button>
        <button
          type="button"
          role="tab"
          id="circuit-tab-history"
          aria-selected={history}
          aria-controls="circuit-tab-content"
          tabIndex={history ? 0 : -1}
          disabled={!!locked}
          onClick={() => {
            if (!history) navigate(choice, "history");
          }}
        >
          <Clock3 size={17} />
          {t("Calibration History")}
        </button>
      </div>
      <div
        role="tabpanel"
        id="circuit-tab-content"
        aria-labelledby={history ? "circuit-tab-history" : "circuit-tab-new"}
        className="circuit-tab-content"
      >
        {history ? (
          <CalibrationHistory
            key={group?.id || "all"}
            data={data}
            initialGroup={group || null}
            onRecalibrate={(g) => navigate(groupChoice(g))}
          />
        ) : target && !group ? (
          <section className="panel fleet-pick" role="alert">
            <h2>{t("This circuit is no longer available.")}</h2>
            <p>{t("Select a different circuit to continue.")}</p>
            <Button
              variant="secondary"
              onClick={() => {
                if (locked) {
                  sessionStorage.removeItem(lockKey);
                  setLocked("");
                }
                setParams({}, { replace: true });
              }}
            >
              {t("Clear selection")}
            </Button>
          </section>
        ) : !group ? (
          <CalibrationPicker data={data} choice={choice} choose={navigate} />
        ) : (
          <div className="fleet-target-layout">
            <CircuitReview
              key={group.id}
              {...{ group, controller, changeRelay, changeController }}
              locked={!!locked}
            />
            {unavailable ? (
              <section
                className="panel fleet-pick circuit-blocked"
                role="status"
              >
                <h2>{t("Calibration")}</h2>
                <p>{t(unavailable)}</p>
                {user.permissions?.includes("controllers.manage") && (
                  <Link className="button secondary" to={assignmentPath(group)}>
                    {t("Configure current sensor")}
                  </Link>
                )}
              </section>
            ) : (
              <Wizard
                embedded
                key={[group.id, endpoint].join("/")}
                endpoint={endpoint}
                controllerName={controller?.name}
                location={group.division_name}
                bulb={
                  params.get("bulb") ? { id: params.get("bulb") } : undefined
                }
                onLock={() => {
                  sessionStorage.setItem(lockKey, String(group.id));
                  setLocked(String(group.id));
                }}
                onUnlock={() => {
                  if (sessionStorage.getItem(lockKey) === String(group.id)) {
                    sessionStorage.removeItem(lockKey);
                    setLocked("");
                    refresh();
                  }
                }}
                onClose={() => navigate(emptyChoice)}
                onAnotherRelay={changeRelay}
                onChangeController={changeController}
                onViewHistory={() => navigate(choice, "history")}
              />
            )}
          </div>
        )}
      </div>
    </>
  );
}

export default function CalibrateLights() {
  const { t } = useApp();
  const catalog = useQuery("/equipment", {}, { poll: 15000 });
  return (
    <div className="fleet-page circuit-page">
      <PageHeading
        title={t("Calibration")}
        subtitle={t("Choose a controller and relay to calibrate your lights.")}
      >
        <CalibrationHelpButton />
      </PageHeading>
      <QueryState query={catalog}>
        {catalog.data && <Selector data={catalog.data} />}
      </QueryState>
    </div>
  );
}
