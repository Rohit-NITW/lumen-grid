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
  Brush,
} from "recharts";
import { Activity, Download, Expand, Printer } from "lucide-react";
import toast from "react-hot-toast";
import { useQuery } from "../context";
import { currency, number, stamp, todayIST } from "../api";
import { exportRows, saveFile } from "./report-export";
const windows = [
  ["live", "Live"],
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["month", "This month"],
  ["lastmonth", "Last month"],
  ["year", "This year"],
  ["15m", "15 minutes"],
  ["30m", "30 minutes"],
  ["1h", "1 hour"],
  ["6h", "6 hours"],
  ["12h", "12 hours"],
  ["24h", "24 hours"],
  ["custom", "Custom"],
];
const metrics = {
  Current: [
    ["amps", "Average A"],
    ["max", "Peak A"],
    ["min", "Lowest A"],
    ["reference", "Reference A"],
  ],
  Power: [["watts", "Estimated average W"]],
  Units: [["kwh", "Estimated kWh"]],
  Cost: [["cost", "Estimated ₹"]],
  Hours: [["onHours", "Observed ON hours"]],
  Deviation: [["deviation", "Current deviation %"]],
  Faults: [["faults", "Flagged samples"]],
  Savings: [["saved", "Estimated kWh saved"]],
  Voltage: [],
};
const colors = ["#185cb1", "#b45219", "#096b64", "#9363ca"];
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
  deviceId = "LG001",
  endpoint = "/stage2/LG001",
}) {
  const focus =
    Number(new URLSearchParams(window.location.search).get("at")) || 0;
  const [period, setPeriod] = useState(focus ? "event" : "7d"),
    [dates, setDates] = useState([todayIST(), todayIST()]),
    [tab, setTab] = useState("Current"),
    [table, setTable] = useState(false),
    [baseline, setBase] = useState(
      () => localStorage.getItem("lighting-baseline-" + deviceId) || "",
    ),
    [drill, setDrill] = useState(null);
  const root = useRef(null),
    chart = useRef(null);
  const validDates = dates.every(Boolean) && dates[0] <= dates[1];
  const query =
    drill ||
    (period === "event"
      ? { from: focus - 1800000, to: focus + 1800000 }
      : period === "custom" && validDates
        ? { from: dateInput(dates[0]), to: dateInput(dates[1]) + 86400000 }
        : { window: period });
  const request = useQuery(
    period === "custom" && !validDates ? null : endpoint + "/electrical",
    query,
    { poll: period === "live" ? 8000 : false },
  );
  const data = request.data,
    cols = metrics[tab];
  const rows = (data?.rows || []).map((r) => ({
    ...r,
    saved:
      baseline !== "" && Number(baseline) >= 0 && r.kwh != null
        ? (Number(baseline) * r.coverageMs) / 3600000000 - r.kwh
        : null,
  }));
  const long = data?.step >= 86400000,
    name = deviceId + (data?.simulated ? "-simulation" : "") + "-report";
  function download(type) {
    const headers = [
      "Time (IST)",
      "Source",
      "Samples",
      "Average A",
      "Lowest A",
      "Peak A",
      "Reference A",
      "Rated power estimate (W)",
      "Estimated kWh",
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
  const prev = data?.previous?.kwh,
    delta =
      prev > 0 && data?.totals.kwh != null
        ? (data.totals.kwh / prev - 1) * 100
        : null;
  return (
    <section
      className="panel electrical-report"
      id="electrical-report"
      ref={root}
    >
      <div className="panel-heading">
        <div>
          <h2>
            <Activity size={18} /> Electrical history
          </h2>
          <p>{deviceId} · India Standard Time</p>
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
        <div className="report-filters">
          <label>
            Time period{" "}
            <select
              value={period}
              onChange={(e) => {
                setDrill(null);
                setPeriod(e.target.value);
              }}
            >
              {period === "event" && (
                <option value="event">Around alert</option>
              )}
              {windows.map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {["live", "7d", "30d"].map((k) => (
            <button
              key={k}
              className={
                "button secondary " + (!drill && period === k ? "selected" : "")
              }
              onClick={() => {
                setDrill(null);
                setPeriod(k);
              }}
            >
              {windows.find((x) => x[0] === k)[1]}
            </button>
          ))}
          {drill && (
            <button className="button secondary" onClick={() => setDrill(null)}>
              Back to period
            </button>
          )}
        </div>
        {period === "custom" && (
          <div className="report-filters">
            {["From", "Through"].map((n, i) => (
              <label key={n}>
                {n}{" "}
                <input
                  type="date"
                  value={dates[i]}
                  onChange={(e) =>
                    setDates(
                      dates.map((d, j) => (j === i ? e.target.value : d)),
                    )
                  }
                />
              </label>
            ))}
            {!validDates && (
              <span role="alert">Choose a valid date range.</span>
            )}
          </div>
        )}
        {request.error && <p role="alert">{request.error}</p>}
        {request.loading && <p>Loading report…</p>}
        {data && !request.error && !request.loading && validDates && (
          <>
            <div className="report-numbers">
              {[
                ["Estimated units", number(data.totals.kwh, 5) + " kWh"],
                ["Estimated cost", currency(data.totals.cost, 4)],
                ["Time ON", number(data.totals.onHours, 3) + " h"],
                ["Data coverage", number(data.totals.coveragePercent, 1) + "%"],
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <p>
              {delta == null
                ? "Comparison unavailable for the preceding period."
                : number(Math.abs(delta), 1) +
                  "% " +
                  (delta < 0 ? "less" : "more") +
                  " energy than the preceding equal-length period. Previous coverage " +
                  number(data.previous.coveragePercent, 1) +
                  "%."}{" "}
              Missing intervals are excluded.
            </p>
            <div className="report-filters">
              <label>
                Show{" "}
                <select value={tab} onChange={(e) => setTab(e.target.value)}>
                  {Object.keys(metrics).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <button
                className="button secondary"
                onClick={() => setTable(!table)}
              >
                {table ? "Show graph" : "Show table"}
              </button>
            </div>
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
            {tab === "Voltage" ? (
              <p>
                Voltage is unavailable. This channel provides current samples
                only.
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
                          <td key={k}>{number(r[k], 4)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <>
                <div className="report-chart" ref={chart}>
                  <ResponsiveContainer width="100%" height={270}>
                    <ComposedChart
                      data={rows}
                      onClick={(s) => {
                        if (long && s?.activeLabel != null) {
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
                        formatter={(v, n) => [number(v, 5), n]}
                      />
                      <Legend />
                      {cols.map(([k, n], i) =>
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
                            fill={colors[i]}
                            isAnimationActive={false}
                          />
                        ) : (
                          <Line
                            key={k}
                            type="linear"
                            dataKey={k}
                            name={n}
                            stroke={colors[i]}
                            dot={rows.length < 32}
                            connectNulls={false}
                            isAnimationActive={false}
                          />
                        ),
                      )}
                      {rows.length > 2 && (
                        <Brush dataKey="time" tickFormatter={fmt} height={20} />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
                {long && (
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
                onClick={() => window.print()}
              >
                <Printer size={15} /> Print / PDF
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
