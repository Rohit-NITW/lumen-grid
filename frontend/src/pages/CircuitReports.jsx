import { energyMethodLabels as methodLabels } from "../components/electrical-labels.js";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useApp, useQuery } from "../context";
import { number, currency, stamp, todayIST } from "../api";
import { PageHeading, QueryState } from "../components/UI";
import { HistoryRange } from "../components/HistoryRange";
import { exportRows } from "../components/report-export";
import "../components/electrical-report.css";

const periods = [
  ["1h", "Last hour"],
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["month", "Current month"],
  ["lastmonth", "Previous month"],
  ["year", "This year"],
];
const dimensions = [
  "organization_id",
  "location_id",
  "division_id",
  "device_id",
  "group_id",
];
const metrics = {
  kwh: "Energy (kWh)",
  cost: "Expenditure (INR)",
  onHours: "Operating duration (circuit-hours)",
  amps: "Average circuit current (A)",
  max: "Maximum current (A)",
  min: "Minimum current (A)",
  reference: "Healthy reference (A)",
  volts: "Meter voltage (V)",
  watts: "Time-weighted circuit power (W)",
  meterWatts: "Meter active power (W)",
  faults: "Abnormal readings",
  coveragePercent: "Data coverage (%)",
};
const fullDate = (time) =>
  new Date(time).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }) + " IST";
const matches = (id, filter) => !filter || String(id) === filter;
function groupMonth(rows, metric) {
  const months = new Map();
  for (const row of rows) {
    const month = new Date(row.time + 19800000).toISOString().slice(0, 7);
    const bucket = months.get(month) || {
      time: Date.parse(month + "-01T00:00:00+05:30"),
      total: 0,
      valid: false,
      missingTariff: false,
    };
    if (row[metric] != null) {
      bucket.total += row[metric];
      bucket.valid = true;
    }
    if (row.coverageMs && row.cost == null) bucket.missingTariff = true;
    months.set(month, bucket);
  }
  return [...months.values()].map((b) => ({
    time: b.time,
    [metric]:
      b.valid && !(metric === "cost" && b.missingTariff) ? b.total : null,
  }));
}

export default function CircuitReports() {
  const { t, selectedLocation, setSelectedLocation, user } = useApp(),
    [params, setParams] = useSearchParams();
  const period = params.get("window") || "7d";
  const [dates, setDates] = useState(() =>
    ["from", "to"].map((key, i) => {
      const raw = params.get(key),
        time = Number(raw) - (i ? 1 : 0);
      return raw &&
        Number.isSafeInteger(time) &&
        time >= 0 &&
        time < 8640000000000000 - 19800000
        ? new Date(time + 19800000).toISOString().slice(0, 10)
        : todayIST();
    }),
  );
  const [metric, setMetric] = useState("kwh"),
    [grouping, setGrouping] = useState("interval");
  const [exportData, setExportData] = useState("history"),
    [page, setPage] = useState(0);
  const values = dimensions.map((key) =>
    key === "location_id"
      ? String(
          user.access_location_id || params.get(key) || selectedLocation || "",
        )
      : params.get(key) || "",
  );
  const [org, site, division, device, groupId] = values;
  function changeFilter(key, value) {
    const next = new URLSearchParams(params);
    for (const dependent of dimensions.slice(dimensions.indexOf(key) + 1))
      next.delete(dependent);
    if (key === "location_id" || key === "organization_id")
      setSelectedLocation(key === "location_id" ? value : "");
    if (value) next.set(key, value);
    else next.delete(key);
    setPage(0);
    setParams(next, { replace: true });
  }
  function changePeriod(key) {
    const next = new URLSearchParams(params);
    next.set("window", key);
    next.delete("from");
    next.delete("to");
    setParams(next, { replace: true });
  }
  function changeDates(nextDates) {
    setDates(nextDates);
    if (nextDates.every(Boolean) && nextDates[0] <= nextDates[1]) {
      const next = new URLSearchParams(params);
      next.set("from", Date.parse(nextDates[0] + "T00:00:00+05:30"));
      next.set("to", Date.parse(nextDates[1] + "T00:00:00+05:30") + 86400000);
      setParams(next, { replace: true });
    }
  }
  const query = Object.fromEntries(
    dimensions.map((key, i) => [key, values[i]]).filter(([, value]) => value),
  );
  const valid =
    period !== "custom" || (dates.every(Boolean) && dates[0] <= dates[1]);
  if (period === "custom" && valid) {
    query.from = Date.parse(dates[0] + "T00:00:00+05:30");
    query.to = Date.parse(dates[1] + "T00:00:00+05:30") + 86400000;
  } else query.window = period;
  const equipment = useQuery("/equipment"),
    request = useQuery(valid ? "/analytics/circuits" : null, query, {
      poll: period === "live" ? 15000 : false,
    });
  const data = request.data,
    inventory = equipment.data;
  const locations = (inventory?.locations || []).filter((x) =>
    matches(x.organization_id, org),
  );
  const locationIds = new Set(locations.map((l) => l.id));
  const divisions = (inventory?.divisions || []).filter(
    (d) => locationIds.has(d.location_id) && matches(d.location_id, site),
  );
  const divisionIds = new Set(divisions.map((d) => d.id));
  const groups = (inventory?.groups || []).filter(
    (g) => divisionIds.has(g.division_id) && matches(g.division_id, division),
  );
  const devices = new Map(
    groups.map((g) => [g.device_id, g.controller_display_id || g.device_id]),
  );
  const filters = [
    [
      "Organisation",
      (inventory?.organizations || []).map((x) => [x.id, x.name]),
    ],
    ["Location", locations.map((x) => [x.id, x.location_name])],
    ["Division", divisions.map((x) => [x.id, x.division_name])],
    ["Controller", [...devices]],
    [
      "Relay",
      groups
        .filter((g) => matches(g.device_id, device))
        .map((g) => [
          g.id,
          (g.controller_display_id || g.device_id) +
            " / " +
            g.relay_key +
            " · " +
            g.name,
        ]),
    ],
  ];
  const additive = ["kwh", "cost", "onHours", "faults"].includes(metric);
  const chartRows =
    grouping === "month" && additive
      ? groupMonth(data?.rows || [], metric)
      : data?.rows || [];
  function download(format) {
    const source = data.simulated ? t("Simulation") : t("Device");
    const entries = Object.entries(metrics);
    const rows =
      exportData === "history"
        ? [
            [
              "Interval beginning (IST)",
              "Source",
              "Sites and circuits included",
              ...entries.map(([, name]) => t(name)),
              "Energy sources",
            ],
            ...data.rows.map((r) => [
              fullDate(r.time),
              source,
              data.scope.circuitCount,
              ...entries.map(([key]) => r[key]),
              r.methods.map((k) => t(methodLabels[k])).join(", "),
            ]),
          ]
        : [
            [
              "Location",
              "Division",
              "Controller",
              "Relay",
              "Circuit",
              "Source",
              "Energy (kWh)",
              "Expenditure (INR)",
              "Operating circuit-hours",
              "Coverage (%)",
              "Energy sources",
            ],
            ...data.circuits.map((c) => [
              c.location,
              c.division,
              c.controllerLabel,
              c.relay,
              c.name,
              source,
              c.kwh,
              c.cost,
              c.onHours,
              c.coveragePercent,
              c.methods.map((k) => t(methodLabels[k])).join(", "),
            ]),
          ];
    rows[0] = rows[0].map((label) => t(label));
    exportRows(
      rows,
      format,
      "LumenGrid-" +
        exportData +
        "-" +
        (data.simulated ? "simulation-" : "") +
        new Date(data.start + 19800000).toISOString().slice(0, 10) +
        "-to-" +
        new Date(data.end - 1 + 19800000).toISOString().slice(0, 10),
    );
  }
  return (
    <>
      <PageHeading
        title={t("Electrical reports")}
        subtitle={t(
          "Review electricity use, cost and measurement coverage for the selected circuits.",
        )}
      />
      <section className="panel fleet-report">
        <QueryState query={equipment}>
          <div className="report-filters">
            {filters.map(([label, options], i) => (
              <label key={label}>
                {t(label)}
                <select
                  aria-label={t(label)}
                  value={values[i]}
                  disabled={i === 1 && !!user.access_location_id}
                  onChange={(e) => changeFilter(dimensions[i], e.target.value)}
                >
                  <option value="">{t("All")}</option>
                  {options.map(([id, value]) => (
                    <option key={id} value={id}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </QueryState>
        <HistoryRange
          period={period}
          change={changePeriod}
          dates={dates}
          setDates={changeDates}
          extra={periods}
        />
        {!valid && <p role="alert">{t("Choose a valid date range.")}</p>}
        <QueryState query={request}>
          {data && (
            <>
              <p>
                {stamp(data.start)} – {stamp(data.end)} ·{" "}
                {data.scope.circuitCount} {t("circuits")} ·{" "}
                {data.totals.monitoredCircuits} {t("with readings")}
                {data.simulated && " · " + t("Simulation")}
              </p>
              <div className="report-stats">
                {[
                  [t("Energy"), number(data.totals.kwh, 4) + " kWh"],
                  [t("Expenditure"), currency(data.totals.cost)],
                  [
                    t("Operating duration"),
                    number(data.totals.onHours, 2) + " h",
                  ],
                  [
                    t("Data coverage"),
                    number(data.totals.coveragePercent, 1) + "%",
                  ],
                ].map(([name, value]) => (
                  <div key={name}>
                    <span>{name}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              <p>
                {t(
                  "Totals cover observed intervals. Missing time is excluded. Each independent circuit is counted once.",
                )}
              </p>
              {data.totals.methods.length > 0 && (
                <small>
                  {data.totals.methods
                    .map((k) => t(methodLabels[k]))
                    .join(" · ")}
                </small>
              )}
              <div className="report-filters">
                <label>
                  {t("Show")}
                  <select
                    aria-label={t("Show")}
                    value={metric}
                    onChange={(e) => setMetric(e.target.value)}
                  >
                    {Object.entries(metrics).map(([key, label]) => (
                      <option key={key} value={key}>
                        {t(label)}
                      </option>
                    ))}
                  </select>
                </label>
                {additive && (
                  <label>
                    {t("Group by")}
                    <select
                      aria-label={t("Group by")}
                      value={grouping}
                      onChange={(e) => setGrouping(e.target.value)}
                    >
                      <option value="interval">{t("Report interval")}</option>
                      <option value="month">{t("Month")}</option>
                    </select>
                  </label>
                )}
              </div>
              {chartRows.some((r) => r[metric] != null) ? (
                <div role="img" aria-label={t(metrics[metric])}>
                  <ResponsiveContainer height={260} width="100%">
                    <ComposedChart
                      data={chartRows}
                      margin={{ top: 12, right: 12, left: 2, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 4" vertical={false} />
                      <XAxis
                        dataKey="time"
                        tickFormatter={stamp}
                        minTickGap={42}
                      />
                      <YAxis width={54} />
                      <Tooltip
                        labelFormatter={fullDate}
                        formatter={(v) => [
                          number(v, metric === "kwh" ? 5 : 3),
                          t(metrics[metric]),
                        ]}
                      />
                      {additive ? (
                        <Bar
                          dataKey={metric}
                          fill="#157d70"
                          radius={[4, 4, 0, 0]}
                          isAnimationActive={false}
                        />
                      ) : (
                        <Line
                          dataKey={metric}
                          stroke="#1a648b"
                          strokeWidth={2}
                          dot={chartRows.length < 32}
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p>
                  {t("No readings for this measure in the selected period.")}
                </p>
              )}
              <div className="report-filters export-controls">
                <label>
                  {t("Download")}
                  <select
                    aria-label={t("Download")}
                    value={exportData}
                    onChange={(e) => setExportData(e.target.value)}
                  >
                    <option value="history">{t("Electrical history")}</option>
                    <option value="circuits">{t("Circuit totals")}</option>
                  </select>
                </label>
                {["csv", "xlsx", "pdf"].map((fmt) => (
                  <button
                    type="button"
                    className="button secondary"
                    key={fmt}
                    onClick={() => download(fmt)}
                  >
                    {fmt === "xlsx" ? "Excel" : fmt.toUpperCase()}
                  </button>
                ))}
              </div>
              <h2>{t("Circuit totals")}</h2>
              <div className="report-table">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Circuit",
                        "Location",
                        "Energy (kWh)",
                        "Expenditure (INR)",
                        "Data coverage (%)",
                      ].map((x) => (
                        <th key={x}>{t(x)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.circuits.slice(page * 25, page * 25 + 25).map((c) => (
                      <tr key={c.groupId}>
                        <td>
                          {groupId === String(c.groupId) && c.ct ? (
                            <Link
                              to={
                                "/gateways/" +
                                [c.device, c.relay, c.ct]
                                  .map(encodeURIComponent)
                                  .join("/")
                              }
                            >
                              {c.controllerLabel} / {c.relay} · {c.name}
                            </Link>
                          ) : (
                            <button
                              type="button"
                              className="link-button"
                              onClick={() =>
                                changeFilter("group_id", String(c.groupId))
                              }
                            >
                              {c.controllerLabel} / {c.relay} · {c.name}
                            </button>
                          )}
                        </td>
                        <td>
                          {c.location} / {c.division}
                        </td>
                        <td>{number(c.kwh, 5)}</td>
                        <td>{currency(c.cost)}</td>
                        <td>{number(c.coveragePercent, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.circuits.length > 25 && (
                <div className="report-filters">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={!page}
                    onClick={() => setPage(page - 1)}
                  >
                    {t("Previous")}
                  </button>
                  <span>
                    {page + 1} / {Math.ceil(data.circuits.length / 25)}
                  </span>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={(page + 1) * 25 >= data.circuits.length}
                    onClick={() => setPage(page + 1)}
                  >
                    {t("Next")}
                  </button>
                </div>
              )}
            </>
          )}
        </QueryState>
      </section>
    </>
  );
}
