import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Brush,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, Expand } from "lucide-react";
import { useApp, useQuery } from "../context";
import { number, currency, stamp, todayIST } from "../api";
import {
  Breadcrumbs,
  Button,
  PageHeading,
  QueryState,
  Status,
} from "../components/UI";
import { exportRows } from "../components/report-export";
import { gatewayLink } from "../channel";
import { BulbDetail } from "./Explore";
import { BulbAction } from "./EquipmentForms";
import toast from "react-hot-toast";

const windows = [
  ["live", "Live · last 5 minutes"],
  ["1h", "Last 1 hour"],
  ["24h", "Last 24 hours"],
  ["today", "Today"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["custom", "Custom"],
];
const metrics = {
  Current: [
    ["amps", "Bulb average (A)"],
    ["peak", "Bulb peak (A)"],
    ["groupAmps", "Shared CT average (A)"],
  ],
  Voltage: [["volts", "Reported bulb voltage (V)"]],
  Power: [
    ["measuredWatts", "Reported bulb power (W)"],
    ["estimatedWatts", "Estimated bulb power (W)"],
  ],
  Units: [
    ["metered", "Reported metered energy (kWh)"],
    ["estimated", "Estimated energy (kWh)"],
  ],
  Cost: [["cost", "Cost at current tariff (₹)"]],
  Hours: [
    ["hours", "Bulb ON time (h)"],
    ["groupHours", "Shared group ON time (h)"],
  ],
};
const format = (n, unit, digits) =>
  n == null ? "–" : number(n, digits) + " " + unit;
const isoTime = (t) => new Date(t).toISOString();
function comparison(now, prior) {
  if (now == null || prior == null || prior <= 0) return "–";
  const pct = (100 * (now - prior)) / prior;
  return (pct > 0 ? "+" : "") + number(pct, 1) + "%";
}
function Summaries({ today, week, month }) {
  return (
    <section className="panel electrical-report">
      <div className="panel-heading">
        <div>
          <h2>Consumption summary</h2>
          <p>
            Indian calendar days through the current time. Comparison uses the
            same elapsed time in the preceding period.
          </p>
        </div>
      </div>
      <div className="report-table">
        <table>
          <thead>
            <tr>
              {[
                "Period",
                "Metered kWh",
                "Estimated kWh",
                "Cost at current tariff",
                "Average A",
                "Peak A",
                "Bulb ON hours",
                "Group incidents",
                "Change in total kWh",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              [today, "Today", "yesterday"],
              [week, "Last 7 days", "prior 7 days"],
              [month, "Last 30 days", "prior 30 days"],
            ].map(([q, label, prev]) => {
              const t = q.data?.totals;
              return (
                <tr key={label}>
                  <th>{label}</th>
                  {!t || q.error ? (
                    <td colSpan={8}>{q.error || "Loading…"}</td>
                  ) : (
                    <>
                      <td>{number(t.metered, 6)}</td>
                      <td>{number(t.estimated, 6)}</td>
                      <td>{currency(t.cost, 4)}</td>
                      <td>{number(t.amps, 3)}</td>
                      <td>{number(t.peak, 3)}</td>
                      <td>{number(t.hours, 3)}</td>
                      <td>{t.faults ?? "–"}</td>
                      <td>
                        {comparison(t.kwh, q.data.previous.kwh)}{" "}
                        <small>vs {prev}</small>
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
function BulbChart({ endpoint, id }) {
  const [period, setPeriod] = useState("24h"),
    [grouping, setGrouping] = useState("auto"),
    [metric, setMetric] = useState("Units"),
    [dates, setDates] = useState([todayIST(), todayIST()]),
    [table, setTable] = useState(false);
  const report = useRef(null);
  const custom = period === "custom";
  const from = Date.parse(dates[0] + "T00:00:00+05:30"),
    to = Date.parse(dates[1] + "T00:00:00+05:30") + 86400000;
  const valid = !custom || (from < to && to - from <= 366 * 86400000);
  const q = useQuery(
    valid ? endpoint : null,
    custom ? { from, to, grouping } : { window: period, grouping },
    { poll: custom ? false : period === "live" ? 5000 : 30000 },
  );
  const rows = q.data?.rows || [],
    cols = metrics[metric];
  const has = rows.some((r) => cols.some(([k]) => r[k] != null));
  function download(type) {
    const fields = Object.values(metrics).flat();
    exportRows(
      [
        [
          "From (UTC)",
          "Until (UTC)",
          "Includes simulated samples",
          ...fields.map(([, n]) => n),
        ],
        ...rows.map((r) => [
          isoTime(r.time),
          isoTime(r.end),
          r.simulated ? "Yes" : "No",
          ...fields.map(([f]) => r[f]),
        ]),
      ],
      type,
      id + "-bulb-report",
    );
  }
  return (
    <section className="panel electrical-report" ref={report}>
      <div className="panel-heading">
        <div>
          <h2>Bulb history</h2>
          <p>India Standard Time</p>
        </div>
        <Button
          variant="secondary"
          aria-label="Full screen history"
          onClick={() =>
            document.fullscreenElement
              ? document.exitFullscreen()
              : report.current?.requestFullscreen?.()
          }
        >
          {" "}
          <Expand size={16} />{" "}
        </Button>
      </div>
      <div className="report-body">
        {period === "live" && (
          <p role="status">
            Refreshing every 5 seconds. Gaps indicate missing reports.
          </p>
        )}
        <div className="report-filters">
          <label>
            Time period{" "}
            <select
              aria-label="Time period"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {windows.map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Group by{" "}
            <select
              aria-label="Group by"
              value={grouping}
              onChange={(e) => setGrouping(e.target.value)}
            >
              {["auto", "daily", "weekly", "monthly"].map((v) => (
                <option value={v} key={v}>
                  {v === "auto" ? "Automatic" : v[0].toUpperCase() + v.slice(1)}
                </option>
              ))}
            </select>
          </label>
          {custom &&
            dates.map((d, i) => (
              <label key={i}>
                {["From", "Through"][i]}{" "}
                <input
                  type="date"
                  value={d}
                  onChange={(e) =>
                    setDates(
                      dates.map((v, j) => (i === j ? e.target.value : v)),
                    )
                  }
                />
              </label>
            ))}
        </div>
        {!valid && (
          <p role="alert">Select an ordered range of up to 366 days.</p>
        )}
        <div className="report-filters" role="group" aria-label="Graph metric">
          {Object.keys(metrics).map((m) => (
            <Button
              key={m}
              variant={m === metric ? "primary" : "secondary"}
              aria-pressed={metric === m}
              onClick={() => setMetric(m)}
            >
              {m}
            </Button>
          ))}
        </div>
        {valid && (
          <QueryState query={q}>
            {q.data && (
              <>
                {table ? (
                  <div className="report-table">
                    <table>
                      <thead>
                        <tr>
                          <th>From (IST)</th>
                          {cols.map(([k, n]) => (
                            <th key={k}>{n}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.time}>
                            <td>{stamp(r.time)}</td>
                            {cols.map(([k]) => (
                              <td key={k}>{number(r[k], 6)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : has ? (
                  <div
                    className="report-chart"
                    role="img"
                    aria-label={metric + " history"}
                  >
                    <ResponsiveContainer width="100%" height={275}>
                      <LineChart data={rows}>
                        <CartesianGrid strokeDasharray="3 5" />
                        <XAxis
                          dataKey="time"
                          tickFormatter={stamp}
                          minTickGap={48}
                        />
                        <YAxis width={52} domain={["auto", "auto"]} />
                        <Tooltip labelFormatter={stamp} />
                        <Legend />
                        {cols.map(
                          ([k, n], i) =>
                            rows.some((r) => r[k] != null) && (
                              <Line
                                key={k}
                                dataKey={k}
                                name={n}
                                type="linear"
                                stroke={["#2668cb", "#c06418", "#0c816a"][i]}
                                dot={rows.length < 35}
                                isAnimationActive={false}
                                connectNulls={false}
                              />
                            ),
                        )}
                        {rows.length > 2 && (
                          <Brush
                            dataKey="time"
                            tickFormatter={stamp}
                            height={22}
                          />
                        )}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p role="status">
                    No {metric.toLowerCase()} observations for this bulb in the
                    selected period.
                  </p>
                )}
                <div className="report-filters">
                  <Button variant="secondary" onClick={() => setTable(!table)}>
                    {table ? "Show graph" : "Show table"}
                  </Button>
                  <Button variant="secondary" onClick={() => download("csv")}>
                    <Download size={15} /> CSV
                  </Button>
                  <Button variant="secondary" onClick={() => download("xlsx")}>
                    Excel
                  </Button>
                  <Button variant="secondary" onClick={() => window.print()}>
                    Print / PDF
                  </Button>
                </div>
              </>
            )}
          </QueryState>
        )}
      </div>
    </section>
  );
}

export default function BulbOverview() {
  const { id } = useParams(),
    { config, user, refresh } = useApp(),
    [history, setHistory] = useState(false),
    [action, setAction] = useState(null);
  const catalog = useQuery(action === "edit" ? "/equipment" : null);
  const endpoint = "/bulbs/" + encodeURIComponent(id) + "/overview";
  const today = useQuery(endpoint, { window: "today" }, { poll: true }),
    week = useQuery(endpoint, { window: "7d" }),
    month = useQuery(endpoint, { window: "30d" });
  const r = today.data,
    b = r?.bulb,
    latest = r?.latest;
  const watts =
    latest?.watts ??
    (latest?.status === "ON" ? b.wattage : latest?.status === "OFF" ? 0 : null);
  const gateway = gatewayLink(b, config);
  return (
    <QueryState query={today}>
      {b && (
        <>
          <Breadcrumbs
            items={[
              { name: b.location_name, href: "/locations/" + b.location_id },
              { name: b.division_name, href: "/divisions/" + b.division_id },
              {
                name: b.wattage + " W bulbs",
                href: "/divisions/" + b.division_id + "/bulbs/" + b.wattage,
              },
              { name: b.bulb_code },
            ]}
          />
          <PageHeading
            title={b.bulb_name}
            eyebrow={b.bulb_code}
            subtitle={[b.location_name, b.division_name, b.group_name]
              .filter(Boolean)
              .join(" / ")}
          >
            <Button variant="secondary" onClick={() => setHistory(true)}>
              Report history
            </Button>
          </PageHeading>
          <section className="panel electrical-report">
            <div className="panel-heading">
              <div>
                <h2>Latest reading</h2>
                <p>
                  {latest?.recorded_at
                    ? stamp(latest.recorded_at)
                    : "Awaiting the first reading"}
                  {latest?.simulated ? " · Simulated" : ""}
                </p>
              </div>
            </div>
            <div className="report-body">
              <div className="report-numbers">
                {[
                  ["Bulb status", <Status value={latest?.status} />],
                  ["Bulb current", format(latest?.amps, "A", 3)],
                  [
                    latest?.watts != null
                      ? "Reported bulb power"
                      : "Estimated bulb power",
                    format(watts, "W", 2),
                  ],
                  ["Today's bulb ON time", format(r.totals.hours, "h", 3)],
                  ["Today's units", format(r.totals.kwh, "kWh", 6)],
                  ["Today's cost", currency(r.totals.cost, 4)],
                ].map(([l, v]) => (
                  <div key={l}>
                    <small>{l}</small>
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>
              {r.shared && (
                <p>
                  <strong>Shared CT · {b.bulb_count} bulbs.</strong> Group state{" "}
                  {latest?.groupStatus || "unknown"} · Group current{" "}
                  {format(latest?.groupAmps, "A", 3)}. Individual state, current
                  and operating time are unknown during shared monitoring.
                  Estimated bulb energy uses its {number(r.share * 100, 1)}%
                  share of the current installed watts.
                </p>
              )}
              <p>
                {r.cutover
                  ? "CT estimates start " +
                    stamp(r.cutover) +
                    ". Earlier device readings retain their original source. "
                  : ""}
                Metered energy uses device-reported kWh. Estimates use rated
                watts and observed ON time. Cost uses ₹{number(r.tariff, 2)} per
                kWh. Missing values display as a dash.
              </p>
              <div className="report-filters">
                <Link
                  className="button secondary"
                  to={"/equipment?bulb=" + b.id}
                >
                  Equipment details
                </Link>
                {b.is_active &&
                  user.permissions?.includes("inventory.edit") && (
                    <Button
                      variant="secondary"
                      onClick={() => setAction("edit")}
                    >
                      Edit bulb
                    </Button>
                  )}
                {b.is_active &&
                  user.permissions?.includes("inventory.archive") && (
                    <Button
                      variant="secondary"
                      onClick={() => setAction("archive")}
                    >
                      Delete bulb
                    </Button>
                  )}
                {b.group_id && (
                  <>
                    <Link
                      className="button secondary"
                      to={"/automation?group=" + b.group_id}
                    >
                      Group schedule
                    </Link>
                    <Link
                      className="button secondary"
                      to={"/alerts?group_id=" + b.group_id}
                    >
                      Group alerts
                    </Link>
                    <Link
                      className="button secondary"
                      to={"/alerts?tab=maintenance&group_id=" + b.group_id}
                    >
                      Group maintenance
                    </Link>
                  </>
                )}
                {gateway && (
                  <Link className="button secondary" to={gateway}>
                    Gateway controls
                  </Link>
                )}
              </div>
            </div>
          </section>
          <Summaries today={today} week={week} month={month} />
          <BulbChart endpoint={endpoint} id={b.bulb_code} />
          {action && (
            <QueryState query={action === "edit" ? catalog : {}}>
              <BulbAction
                key={action}
                action={action}
                items={[b]}
                groups={catalog.data?.groups || []}
                done={(message) => {
                  setAction(null);
                  refresh();
                  toast.success(message);
                }}
                onClose={() => setAction(null)}
              />
            </QueryState>
          )}
          {history && <BulbDetail bulb={b} onClose={() => setHistory(false)} />}
        </>
      )}
    </QueryState>
  );
}
