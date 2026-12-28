import { energyMethodLabels } from "./electrical-labels.js";
import { useRef, useState } from "react";
import {
  Bar,
  Line,
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { Activity, Download, Expand, Printer } from "lucide-react";
import toast from "react-hot-toast";
import { useApp, useQuery } from "../context";
import { currency, number, stamp, todayIST } from "../api";
import { exportRows, saveFile } from "./report-export";
import { HistoryRange, CurrentCurves } from "./HistoryRange";
import { formatHours, energyChange } from "./history-format";
const windows = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["month", "This month"],
  ["lastmonth", "Last month"],
  ["year", "This year"],
  ["15m", "15 minutes"],
  ["30m", "30 minutes"],
  ["1h", "1 hour"],
  ["6h", "6 hours"],
  ["12h", "12 hours"],
];
const metrics = {
  Current: [
    ["amps", "Average (A)"],
    ["max", "Maximum (A)"],
    ["min", "Minimum (A)"],
    ["reference", "Reference (A)"],
  ],
  Power: [["watts", "Interval average (W)"], ["meterWatts","Meter sample (W)"]],
  Units: [["kwh", "Energy (kWh)"]],
  Cost: [["cost", "Estimated ₹"]],
  Hours: [["onHours", "Observed ON hours"]],
  Deviation: [["deviation", "Current deviation %"]],
  Faults: [["faults", "Flagged samples"]],
  Savings: [["saved", "Estimated kWh saved"]],
  Voltage: [["volts","Meter sample (V)"]],
};
const colors = {
  amps: "#185cb1",
  max: "#ad4e19",
  min: "#168476",
  reference: "#865cc1",
  kwh: "#147967",
  estimated: "#147967",
  metered: "#2c67ba",
  cost: "#866029",
  onHours: "#6855a0",
  hours: "#6855a0",
  groupHours: "#1d6995",
  watts: "#ad4e19",
  estimatedWatts: "#ad4e19",
  measuredWatts: "#237abc",
  peak: "#ad4e19",
};
const dateInput = (s) => new Date(s + "T00:00:00+05:30").getTime();
function fmt(t) {
  return new Date(t).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export default function ElectricalHistory({
  deviceId,
  endpoint,
  bulb = false,
}) {
  const { refresh, t } = useApp();
  const focus =
    Number(new URLSearchParams(window.location.search).get("at")) || 0;
  const [period, setPeriod] = useState(focus ? "event" : "7d"),
    [dates, setDates] = useState([todayIST(), todayIST()]),
    [grouping, setGrouping] = useState("auto"),
    [curves, setCurves] = useState({}),
    [tab, setTab] = useState("Current"),
    [table, setTable] = useState(false),
    [baseline, setBase] = useState(
      () => localStorage.getItem("lighting-baseline-" + deviceId) || "",
    ),
    [drill, setDrill] = useState(null);
  const root = useRef(null),
    chart = useRef(null);
  const validDates =
    period !== "custom" ||
    (dates.every(Boolean) &&
      dates[0] <= dates[1] &&
      dates[0] <= todayIST() &&
      dateInput(dates[1]) - dateInput(dates[0]) <= 366 * 86400000);
  const query =
    drill ||
    (period === "event"
      ? { from: focus - 1800000, to: focus + 1800000 }
      : period === "custom" && validDates
        ? { from: dateInput(dates[0]), to: dateInput(dates[1]) + 86400000 }
        : { window: period });
  const request = useQuery(
    !validDates ? null : bulb ? endpoint : endpoint + "/electrical",
    bulb ? { ...query, grouping } : query,
    { poll: period === "live" ? 5000 : false },
  );
  const data = request.data;
  const shared = bulb && data?.shared;
  const availableMetrics = bulb
    ? {
        Current: metrics.Current.map(([k, n]) => [
          k,
          shared ? "Group " + n.toLowerCase() : n,
        ]),
        Units: [
          ["metered", "Metered (kWh)"],
          ["estimated", "Estimated (kWh)"],
        ],
        Cost: metrics.Cost,
        Hours: shared
          ? [
              ["groupHours", "Group operating time (h)"],
              ["hours", "Bulb operating time (h)"],
            ]
          : [["hours", "Operating time (h)"]],
        Power: [
          ["measuredWatts", "Measured (W)"],
          ["estimatedWatts", "Estimated (W)"],
          ...(shared ? [["groupMeterWatts","Group meter (W)"]] : []),
        ],
        Voltage: [["volts", "Measured (V)"],...(shared ? [["groupVolts","Group meter (V)"]] : [])],
        ...(shared
          ? {
              "Bulb readings": [
                ["individualAmps", "Bulb average (A)"],
                ["peak", "Bulb maximum (A)"],
              ],
            }
          : {}),
      }
    : metrics;
  const selected = availableMetrics[tab] || availableMetrics.Current;
  const cols =
    tab === "Current"
      ? selected.filter(([k]) => k === "amps" || curves[k])
      : selected;
  const simulated = !!data?.simulated || !!data?.rows?.some((r) => r.simulated);
  const titles = {
    Current: "Current",
    Units: "Electricity consumption",
    Cost: "Electricity cost",
    Hours: "Operating time",
  };
  const rows = (data?.rows || []).map((r) => ({
    ...r,
    ...(bulb
      ? {
          individualAmps: r.amps,
          amps: shared ? r.groupAmps : r.amps,
          max: shared ? r.groupMax : r.peak,
          min: shared ? r.groupMin : r.min,
        }
      : {}),
    saved:
      baseline !== "" && Number(baseline) >= 0 && r.kwh != null
        ? (Number(baseline) * r.coverageMs) / 3600000000 - r.kwh
        : null,
  }));
  const long = data?.step >= 86400000 || (bulb && grouping !== "auto"),
    name = deviceId + (simulated ? "-simulation" : "") + "-report";
  const valueText = (v, key) => {
    if (v == null) return "—";
    if (key === "cost") return currency(v);
    if (["onHours", "hours", "groupHours"].includes(key)) return formatHours(v);
    return number(v, key === "faults" ? 0 : key === "kwh" ? 5 : 3);
  };
  function download(type) {
    if (bulb) {
      const fields = Object.values(availableMetrics).flat();
      exportRows(
        [
          ["From (UTC)", "Until (UTC)", "Source", ...fields.map(([, n]) => n)],
          ...rows.map((r) => [
            new Date(r.time).toISOString(),
            new Date(r.end).toISOString(),
            r.simulated ? "Simulation" : "Device",
            ...fields.map(([k]) => r[k]),
          ]),
        ],
        type,
        name,
      );
      return;
    }
    const headers = [
      "Time (IST)",
      "Source",
      "Samples",
      "Average A",
      "Lowest A",
      "Peak A",
      "Reference A",
      "Interval average (W)",
      "Meter voltage (V)",
      "Meter active power (W)",
      "Energy sources",
      "Energy (kWh)",
      "Estimated cost (INR)",
      "Observed ON hours",
      "Observed hours",
      "Flagged samples",
    ];
    exportRows(
      [
        headers,
        ...rows.map((r) => [
          stamp(r.time),
          data.simulated ? "Simulation" : "Gateway",
          r.samples,
          r.amps,
          r.min,
          r.max,
          r.reference,
          r.watts,
          r.volts,
          r.meterWatts,
          r.methods?.join(", "),
          r.kwh,
          r.cost,
          r.onHours,
          r.coverageMs / 3600000,
          r.faults,
        ]),
      ],
      type,
      name,
    );
  }
  async function saveImage() {
    const svg = [
      ...(chart.current?.querySelectorAll("svg.recharts-surface") || []),
    ].sort(
      (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
    )[0];
    if (!svg) return;
    try {
      const clone = svg.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(svg.clientWidth));
      clone.setAttribute("height", String(svg.clientHeight));
      const canvas = document.createElement("canvas"),
        image = new Image();
      canvas.width = Math.ceil(svg.clientWidth * 2);
      canvas.height = Math.ceil(svg.clientHeight * 2);
      image.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(new XMLSerializer().serializeToString(clone));
      await image.decode();
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((b) => b && saveFile(name + ".png", b), "image/png");
    } catch {
      toast.error("The chart image could not be saved.");
    }
  }
  const delta = energyChange(data?.totals, data?.previous);
  return (
    <section
      className="panel electrical-report"
      id="electrical-report"
      ref={root}
    >
      <div className="panel-heading">
        <div>
          <h2>
            <Activity size={18} />{" "}
            {bulb ? "Bulb history" : "Electrical history"}
          </h2>
          <p>
            {deviceId} · India Standard Time{" "}
            {simulated && (
              <span className="history-source"> · Simulated history</span>
            )}
          </p>
        </div>
        <button
          className="icon-button"
          aria-label="Full screen report"
          onClick={() =>
            document.fullscreenElement
              ? document.exitFullscreen()
              : root.current
                  ?.requestFullscreen?.()
                  .catch(() => toast.error("Full screen unavailable."))
          }
        >
          <Expand size={18} />
        </button>
      </div>
      <div className="report-body">
        <HistoryRange
          period={period}
          dates={dates}
          setDates={setDates}
          change={(key) => {
            setDrill(null);
            setPeriod(key);
          }}
          extra={
            period === "event"
              ? [["event", "Around alert"], ...windows]
              : windows
          }
        />
        {drill && (
          <button className="button secondary" onClick={() => setDrill(null)}>
            Back to period
          </button>
        )}
        {!validDates && (
          <p role="alert">
            Choose an ordered date range of up to one year starting today or
            earlier.
          </p>
        )}
        {period === "live" && <small>Refreshing every 5 seconds.</small>}
        {request.error && (
          <p role="alert">
            {request.error}{" "}
            <button className="button secondary" onClick={refresh}>
              Retry
            </button>
          </p>
        )}
        {request.loading && <p>Loading report…</p>}
        {data && !request.error && !request.loading && validDates && (
          <>
            <div className="report-numbers">
              {[
                [
                  "Consumption",
                  data.totals.kwh == null
                    ? "—"
                    : number(data.totals.kwh, 4) + " kWh",
                ],
                ["Estimated cost", currency(data.totals.cost)],
                [
                  shared ? "Group operating time" : "Operating time",
                  formatHours(
                    bulb
                      ? shared
                        ? data.totals.groupHours
                        : data.totals.hours
                      : data.totals.onHours,
                  ),
                ],
                ["Data coverage", number(data.totals.coveragePercent, 1) + "%"],
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            {!bulb && data.totals.methods?.length>0 && (
              <p>{data.totals.methods.map(method=>t(energyMethodLabels[method])).join(" · ")}</p>
            )}
            <p>
              {delta == null
                ? "Energy comparison unavailable for this period."
                : number(Math.abs(delta), 1) +
                  "% " +
                  (delta < 0 ? "less" : "more") +
                  " energy than the preceding equal-length period. Previous coverage " +
                  number(data.previous.coveragePercent, 1) +
                  "%."}{" "}
              Gaps count as unknown time.
            </p>
            <div className="report-filters">
              <label>
                Graph{" "}
                <select value={tab} onChange={(e) => setTab(e.target.value)}>
                  {Object.keys(availableMetrics).map((v) => (
                    <option key={v} value={v}>
                      {titles[v] || v}
                    </option>
                  ))}
                </select>
              </label>
              {bulb && (
                <label>
                  Group by
                  <select
                    value={grouping}
                    onChange={(e) => setGrouping(e.target.value)}
                  >
                    {["auto", "daily", "weekly", "monthly"].map((v) => (
                      <option key={v} value={v}>
                        {v === "auto"
                          ? "Automatic"
                          : v[0].toUpperCase() + v.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                className="button secondary"
                onClick={() => setTable(!table)}
              >
                {table ? "Show graph" : "Show table"}
              </button>
            </div>
            {tab === "Current" && (
              <CurrentCurves value={curves} change={setCurves} />
            )}
            {tab === "Savings" && (
              <label>
                Baseline watts running continuously during observed time{" "}
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={baseline}
                  onChange={(e) => {
                    setBase(e.target.value);
                    localStorage.setItem(
                      "lighting-baseline-" + deviceId,
                      e.target.value,
                    );
                  }}
                />
              </label>
            )}
            {tab === "Voltage" && !bulb && !data.voltageMeasured ? (
              <p>
                No time-linked voltage measurements for this period.
              </p>
            ) : table ? (
              <div className="report-table">
                <table>
                  <thead>
                    <tr>
                      <th>Time (IST)</th>
                      {cols.map(([k, n]) => (
                        <th key={k}>{n}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.time}>
                        <td>{fmt(r.time)}</td>
                        {cols.map(([k]) => (
                          <td key={k}>{valueText(r[k], k)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : !rows.some((r) => cols.some(([k]) => r[k] != null)) ? (
              <p role="status">
                No readings for this graph in the selected period.
              </p>
            ) : (
              <>
                <div
                  className="report-chart"
                  ref={chart}
                  role="img"
                  aria-label={(titles[tab] || tab) + " history"}
                >
                  <ResponsiveContainer width="100%" height={270}>
                    <ComposedChart
                      data={rows}
                      onClick={(s) => {
                        if (
                          long &&
                          (!bulb || grouping === "auto") &&
                          s?.activeLabel != null
                        ) {
                          const from = Number(s.activeLabel);
                          setDrill({
                            from,
                            to: Math.min(from + 86400000, data.end),
                          });
                        }
                      }}
                    >
                      <CartesianGrid stroke="#ccd6e1" strokeDasharray="3 5" />
                      <XAxis
                        dataKey="time"
                        tickFormatter={(t) =>
                          long
                            ? new Date(t).toLocaleDateString("en-IN", {
                                timeZone: "Asia/Kolkata",
                                day: "numeric",
                                month: "short",
                              })
                            : fmt(t).split(",").at(-1)
                        }
                        minTickGap={35}
                      />
                      <YAxis width={66} domain={["auto", "auto"]} />
                      <Tooltip
                        labelFormatter={fmt}
                        formatter={(v, n, item) => [
                          valueText(v, item.dataKey),
                          n,
                        ]}
                      />
                      <Legend />
                      {cols.map(([k, n]) =>
                        [
                          "Units",
                          "Cost",
                          "Hours",
                          "Faults",
                          "Savings",
                        ].includes(tab) ? (
                          <Bar
                            key={k}
                            dataKey={k}
                            name={n}
                            fill={colors[k] || "#185cb1"}
                            isAnimationActive={false}
                          />
                        ) : (
                          <Line
                            key={k}
                            type="linear"
                            dataKey={k}
                            name={n}
                            stroke={colors[k] || "#185cb1"}
                            strokeWidth={k === "amps" ? 2.5 : 1.8}
                            strokeDasharray={
                              k === "reference" ? "5 4" : undefined
                            }
                            dot={rows.length < 32 ? { r: 2 } : false}
                            connectNulls={false}
                            isAnimationActive={false}
                          />
                        ),
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
                {long && (!bulb || grouping === "auto") && (
                  <small>
                    Select a day in the graph to see its hourly readings.
                  </small>
                )}
              </>
            )}
            <div className="report-filters export-controls">
              <button
                className="button secondary"
                onClick={() => download("csv")}
              >
                <Download size={15} /> CSV
              </button>
              <button
                className="button secondary"
                onClick={() => download("xlsx")}
              >
                Excel
              </button>
              <button
                className="button secondary"
                onClick={() => download("pdf")}
              >
                <Printer size={15} /> Download PDF
              </button>
              {!table && cols.length > 0 && (
                <button className="button secondary" onClick={saveImage}>
                  Chart image
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
