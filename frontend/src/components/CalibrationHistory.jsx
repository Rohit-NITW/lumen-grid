import { useState } from "react";
import { Download, History } from "lucide-react";
import { api, errorMessage } from "../api";
import { relayEndpoint } from "../channel";
import { useApp, useQuery } from "../context";
import { Button, Modal, QueryState } from "./UI";
import { saveFile } from "./report-export";
import "./calibration-history.css";

const collection = "/equipment/calibration-history";
const states = {
  complete: "Completed",
  failed: "Failed",
  cancelled: "Stopped",
  expired: "Timed out",
  running: "In progress",
  review: "Awaiting review",
};
const sources = {
  simulated: "Local simulation",
  "synthetic-review-fixture": "Local simulation",
  "operator-observed": "Independent test load",
  "reported-relay-output": "Commissioned live circuit",
};
const empty = {
  location: "",
  division: "",
  device: "",
  relay: "",
  sensor: "",
  date: "",
  status: "",
};
const options = (filters) =>
  Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== ""),
  );
function initial(group) {
  return !group
    ? { ...empty }
    : {
        ...empty,
        location: String(group.location_id),
        division: String(group.division_id),
        device: group.device_id,
        relay: group.relay_key,
        sensor: group.ct_key || "",
      };
}
const formattedTime = (ms, language) =>
  ms
    ? new Date(ms).toLocaleString(language + "-IN", {
        timeZone: "Asia/Kolkata",
      })
    : "—";
const amperes = (n, language) =>
  n == null
    ? "—"
    : Number(n).toLocaleString(language + "-IN", { maximumFractionDigits: 6 }) +
      " A";
function SelectFilter({ label, value, change, children }) {
  const { t } = useApp();
  return (
    <label>
      {t(label)}
      <select aria-label={t(label)} value={value} onChange={(e) => change(e.target.value)}>
        <option value="">{t("All")}</option>
        {children}
      </select>
    </label>
  );
}
function KeyFilter({ label, id, value, change, keys }) {
  const { t } = useApp();
  return (
    <label>
      {t(label)}
      <input
        aria-label={t(label)}
        list={id}
        value={value}
        placeholder={t("All")}
        onChange={(e) => change(e.target.value)}
      />
      <datalist id={id}>
        {[...new Set(keys)]
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
          .map((key) => (
            <option key={key} value={key} />
          ))}
      </datalist>
    </label>
  );
}

function RecordDetails({ row, group, onClose, onRecalibrate }) {
  const { t, language, user, config, refresh } = useApp();
  const [pending, setPending] = useState(false),
    [notice, setNotice] = useState(""),
    [error, setError] = useState("");
  const report = useQuery(collection + "/record", {
    device: row.device,
    relay: row.relay,
    sensor: row.sensor,
    id: row.id,
  });
  const endpoint =
    row.mappedSensor === row.sensor && !row.archivedAt
      ? relayEndpoint(group, config)
      : null;
  const canAct = user.permissions?.includes("calibration") && !!endpoint;
  const snapshot = useQuery(canAct ? endpoint + "/calibration" : null);
  const { profile, attempt, record } = report.data || {};
  const entry = profile || attempt;
  const restoreAllowed =
    profile &&
    snapshot.data?.canRestore &&
    snapshot.data.activeVersion !== row.id &&
    !["running", "review"].includes(snapshot.data.session?.status);
  async function restore() {
    if (
      pending ||
      !restoreAllowed ||
      !window.confirm(t("Restore this saved calibration for the circuit?"))
    )
      return;
    setError("");
    setPending(true);
    try {
      await api.post(endpoint + "/restore", {
        version: row.id,
        expectedActiveVersion: snapshot.data.activeVersion,
        groupVersion: snapshot.data.group.version,
      });
      setNotice("Profile restored");
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  function download() {
    saveFile(
      [row.device, row.relay, row.sensor, row.id].join("-") + ".json",
      new Blob([JSON.stringify(report.data, null, 2)], {
        type: "application/json;charset=utf-8",
      }),
    );
  }
  return (
    <Modal title={t("Calibration details")} onClose={onClose} wide>
      <QueryState query={report}>
        {entry && (
          <>
            <p className="cal-hist-lead">
              <strong>
                {row.device} · {row.relay} · {row.sensor}
              </strong>{" "}
              {t(states[record.status])}
            </p>
            <dl className="cal-hist-details">
              {[
                ["Location", record.locationName],
                ["Division", record.divisionName],
                ["Controller", record.controllerName],
                ["Relay", record.relayName],
                ["Calibration date (IST)", formattedTime(record.at, language)],
                ["Reference current", amperes(record.referenceAmps, language)],
                [
                  "Detected ON current",
                  amperes(profile?.detectedAmps, language),
                ],
                [
                  "Calibration quality",
                  t((profile || attempt?.candidate)?.statistics?.quality) ||
                    "—",
                ],
                ["Measurement source", sources[record.source] ? t(sources[record.source]) : (record.source || "—")],
                ["Connected lights", entry.context?.bulbs?.length ?? "—"],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{t(label)}</dt>
                  <dd>{value || "—"}</dd>
                </div>
              ))}
            </dl>
            {!record.recordedLocation && (
              <p className="muted">
                {t(
                  "This older record uses the circuit’s current location and division.",
                )}
              </p>
            )}
            {attempt?.message && <p role="status">{t(attempt.message)}</p>}
            <details>
              <summary>{t("Advanced Details")}</summary>
              <dl className="cal-hist-details">
                {[
                  ["Record ID", record.id],
                  ["Operator", entry.operator],
                  ["Equipment version", entry.groupVersion],
                  ["Circuit", entry.context?.circuitId],
                  ["OFF readings", entry.offReadings?.join(", ")],
                  ["ON readings", entry.onReadings?.join(", ")],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{t(label)}</dt>
                    <dd>{value ?? "—"}</dd>
                  </div>
                ))}
              </dl>
            </details>
            <div className="cal-hist-actions">
              <Button variant="secondary" onClick={download}>
                <Download size={16} />
                {t("Download calibration report")}
              </Button>
              {canAct && snapshot.data?.canCalibrate && (
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => onRecalibrate(group)}
                >
                  {t("Recalibrate")}
                </Button>
              )}
              {restoreAllowed && (
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={restore}
                >
                  {t("Restore profile")}
                </Button>
              )}
            </div>
            {canAct && snapshot.error && (
              <p role="alert">
                {t(snapshot.error)}{" "}
                <Button variant="secondary" onClick={refresh}>
                  {t("Retry")}
                </Button>
              </p>
            )}
            {notice && <p role="status">{t(notice)}</p>}
            {error && <p role="alert">{t(error)}</p>}
          </>
        )}
      </QueryState>
    </Modal>
  );
}

export function CalibrationHistory({ data, initialGroup, onRecalibrate }) {
  const { t, language } = useApp();
  const [filters, setFilters] = useState(() => initial(initialGroup)),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState(null);
  const [exporting, setExporting] = useState(false),
    [problem, setProblem] = useState("");
  const filtered = options(filters);
  const list = useQuery(collection, { ...filtered, page });
  const divisions = data.divisions.filter(
    (d) => !filters.location || String(d.location_id) === filters.location,
  );
  const groups = data.groups.filter(
    (g) =>
      (!filters.location || String(g.location_id) === filters.location) &&
      (!filters.division || String(g.division_id) === filters.division),
  );
  const relays = groups.filter(
    (g) => !filters.device || g.device_id === filters.device,
  );
  function update(changes) {
    setSelected(null);
    setPage(1);
    setFilters((prev) => ({ ...prev, ...changes }));
    setProblem("");
  }
  async function exportCsv() {
    if (exporting) return;
    setProblem("");
    setExporting(true);
    try {
      const result = await api.get(collection + "/export", {
        params: filtered,
        responseType: "blob",
        timeout: 60000,
      });
      saveFile("calibration-history.csv", result.data);
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setExporting(false);
    }
  }
  return (
    <section className="panel cal-hist" aria-label={t("Calibration History")}>
      <div className="cal-hist-heading">
        <h2>
          <History size={21} />
          {t("Calibration History")}
        </h2>
        <Button
          variant="secondary"
          disabled={exporting || !list.data?.rows.length || list.loading}
          onClick={exportCsv}
        >
          <Download size={16} />
          {t(exporting ? "Exporting…" : "Export CSV")}
        </Button>
      </div>
      <div className="cal-hist-filters">
        <SelectFilter
          label="Location"
          value={filters.location}
          change={(location) =>
            update({
              location,
              division: "",
              device: "",
              relay: "",
              sensor: "",
            })
          }
        >
          {data.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.location_name}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter
          label="Division"
          value={filters.division}
          change={(division) =>
            update({ division, device: "", relay: "", sensor: "" })
          }
        >
          {divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.division_name}
            </option>
          ))}
        </SelectFilter>
        <KeyFilter
          label="Controller"
          id="cal-hist-device"
          value={filters.device}
          change={(device) => update({ device, relay: "", sensor: "" })}
          keys={groups.map((g) => g.device_id)}
        />
        <KeyFilter
          label="Relay"
          id="cal-hist-relay"
          value={filters.relay}
          change={(relay) => update({ relay, sensor: "" })}
          keys={relays.map((g) => g.relay_key)}
        />
        <KeyFilter
          label="Current sensor"
          id="cal-hist-sensor"
          value={filters.sensor}
          change={(sensor) => update({ sensor })}
          keys={relays
            .filter((g) => !filters.relay || g.relay_key === filters.relay)
            .map((g) => g.ct_key)}
        />
        <label>
          {t("Calibration date (IST)")}
          <input
            aria-label={t("Calibration date (IST)")}
            type="date"
            value={filters.date}
            onChange={(e) => update({ date: e.target.value })}
          />
        </label>
        <SelectFilter
          label="Calibration status"
          value={filters.status}
          change={(status) => update({ status })}
        >
          {Object.entries(states).map(([key, label]) => (
            <option key={key} value={key}>
              {t(label)}
            </option>
          ))}
        </SelectFilter>
        {Object.keys(filtered).length > 0 && (
          <Button variant="secondary" onClick={() => update(empty)}>
            {t("Clear filters")}
          </Button>
        )}
      </div>
      {problem && <p role="alert">{t(problem)}</p>}
      <QueryState query={list}>
        {!list.data?.rows.length ? (
          <p role="status">
            {t("No calibration records match these filters.")}
          </p>
        ) : (
          <div className="cal-hist-table">
            <table>
              <thead>
                <tr>
                  {[
                    "Calibration date (IST)",
                    "Controller / relay",
                    "Current sensor",
                    "Reference current",
                    "Calibration status",
                    "Details",
                  ].map((label) => (
                    <th scope="col" key={label}>
                      {t(label)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.data.rows.map((row) => (
                  <tr key={row.channel + "/" + row.id}>
                    <td>{formattedTime(row.at, language)}</td>
                    <td>
                      <strong>
                        {row.device} / {row.relay}
                      </strong>
                      <small>{row.relayName}</small>
                    </td>
                    <td>{row.sensor}</td>
                    <td>{amperes(row.referenceAmps, language)}</td>
                    <td>
                      <span className={"cal-hist-state state-" + row.status}>
                        {t(states[row.status])}
                      </span>
                      {!!row.isProfile && row.id === row.activeVersion && (
                        <small>{t("Active profile")}</small>
                      )}
                    </td>
                    <td>
                      <Button
                        variant="secondary"
                        onClick={() => setSelected(row)}
                      >
                        {t("View details")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(page > 1 || list.data?.more) && (
          <div className="cal-hist-actions">
            <Button
              variant="secondary"
              disabled={page === 1}
              onClick={() => setPage((v) => v - 1)}
            >
              {t("Previous")}
            </Button>
            <Button
              variant="secondary"
              disabled={!list.data?.more}
              onClick={() => setPage((v) => v + 1)}
            >
              {t("Next")}
            </Button>
          </div>
        )}
      </QueryState>
      {selected && (
        <RecordDetails
          key={selected.channel + "/" + selected.id}
          row={selected}
          group={data.groups.find(
            (g) => String(g.id) === String(selected.groupId),
          )}
          onClose={() => setSelected(null)}
          onRecalibrate={(group) => {
            setSelected(null);
            onRecalibrate(group);
          }}
        />
      )}
    </section>
  );
}
