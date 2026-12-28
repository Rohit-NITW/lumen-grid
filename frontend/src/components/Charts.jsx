import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
} from "recharts";
import { number, currency, shortDate } from "../api";
import { Empty } from "./UI";
const colors = [
  "#2563eb",
  "#10b981",
  "#8b5cf6",
  "#f59e0b",
  "#06b6d4",
  "#6366f1",
  "#94a3b8",
];
export function TrendChart({ data = [], cost = false, small = false }) {
  if (!data.some(row => row.units_consumed != null)) return <Empty title="No energy readings in this period" />;
  return (
    <div
      className={`chart-wrap ${small ? "small" : ""}`}
      aria-label={
        cost ? "Daily electricity cost chart" : "Daily energy consumption chart"
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          margin={{ top: 18, right: 14, left: -20, bottom: 0 }}
        >
          <defs>
            <linearGradient
              id={cost ? "costFill" : "energyFill"}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop
                offset="0%"
                stopColor={cost ? "#8b5cf6" : "#2563eb"}
                stopOpacity={0.19}
              />
              <stop
                offset="100%"
                stopColor={cost ? "#8b5cf6" : "#2563eb"}
                stopOpacity={0.01}
              />
            </linearGradient>
          </defs>
          <CartesianGrid
            vertical={false}
            stroke="#eef0f4"
            strokeDasharray="3 4"
          />
          <XAxis
            dataKey="date"
            tickFormatter={shortDate}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: "#8792a4" }}
            minTickGap={25}
            dy={10}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: "#8792a4" }}
            tickFormatter={(v) =>
              cost
                ? `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`
                : number(v)
            }
          />
          <Tooltip
            labelFormatter={shortDate}
            formatter={(v) => [
              cost ? currency(v) : `${number(v, 2)} kWh`,
              cost ? "Electricity cost" : "Energy consumed",
            ]}
            contentStyle={{
              borderRadius: 10,
              border: "1px solid #e5e9ef",
              fontSize: 13,
            }}
          />
          <Area
            type="monotone"
            dataKey={cost ? "total_cost" : "units_consumed"}
            stroke={cost ? "#8b5cf6" : "#2563eb"}
            strokeWidth={2.5}
            fill={`url(#${cost ? "costFill" : "energyFill"})`}
            activeDot={{ r: 5, stroke: "#fff", strokeWidth: 3 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
export function StatusChart({ summary }) {
  const s = summary || {};
  const total = s.total_bulbs || 0;
  const data = [
    { name: "On", value: s.bulbs_on || 0, color: "#13b981" },
    { name: "Off", value: s.bulbs_off || 0, color: "#dfe5ee" },
    ...(s.possible ? [{ name:"Possible fault", value:s.possible, color:"#bc6128" }] : []),
    ...(s.bulbs_unknown
      ? [{ name: "Unknown", value: s.bulbs_unknown, color: "#8895a4" }]
      : []),
  ];
  return (
    <div className="status-chart">
      <div className="donut">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={
                total
                  ? data
                  : [{ name: "No bulbs", value: 1, color: "#edf0f5" }]
              }
              dataKey="value"
              innerRadius="74%"
              outerRadius="93%"
              startAngle={90}
              endAngle={-270}
              paddingAngle={total ? 3 : 0}
              stroke="none"
              cornerRadius={5}
            >
              {(total ? data : [{ color: "#edf0f5" }]).map((d, i) => (
                <Cell key={i} fill={d.color} />
              ))}
            </Pie>
            <Tooltip
              formatter={(v) => [`${v} bulbs`]}
              contentStyle={{ borderRadius: 10, fontSize: 13 }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-center">
          <strong>
            {total ? Math.round(((s.bulbs_on || 0) / total) * 100) : 0}
            <span>%</span>
          </strong>
          <small>lights are on</small>
        </div>
      </div>
      <div className="donut-legend">
        {data.map((d) => (
          <div key={d.name}>
            <span>
              <i style={{ background: d.color }} />
              {d.name}
            </span>
            <strong>{number(d.value)}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}
export function ConsumptionBar({ data = [], horizontal = false }) {
  if (!data.length) return <Empty title="No consumption records" />;
  const margin = horizontal
    ? { left: 12, right: 20, bottom: 0, top: 5 }
    : { left: -15, right: 10, bottom: 12, top: 15 };
  return (
    <div className="chart-wrap" aria-label="Energy consumption comparison">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout={horizontal ? "vertical" : "horizontal"}
          margin={margin}
        >
          <CartesianGrid
            horizontal={!horizontal}
            vertical={horizontal}
            stroke="#eef0f4"
            strokeDasharray="3 4"
          />
          {horizontal ? (
            <>
              <XAxis
                type="number"
                tick={{ fontSize: 12, fill: "#8792a4" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={120}
                tick={{ fontSize: 12, fill: "#65738a" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(s) =>
                  s.length > 18 ? `${s.slice(0, 16)}…` : s
                }
              />
            </>
          ) : (
            <>
              <XAxis
                dataKey="name"
                tick={{ fontSize: 12, fill: "#65738a" }}
                axisLine={false}
                tickLine={false}
                minTickGap={0}
                interval={0}
                tickFormatter={(s) =>
                  s.length > 15 ? `${s.slice(0, 13)}…` : s
                }
              />
              <YAxis
                tick={{ fontSize: 12, fill: "#8792a4" }}
                axisLine={false}
                tickLine={false}
              />
            </>
          )}
          <Tooltip
            formatter={(v) => [`${number(v, 2)} kWh`, "Consumption"]}
            contentStyle={{ borderRadius: 10, fontSize: 13 }}
          />
          <Bar
            dataKey="units_consumed"
            maxBarSize={horizontal ? 20 : 40}
            radius={horizontal ? [0, 4, 4, 0] : [5, 5, 0, 0]}
          >
            {data.map((d, i) => (
              <Cell key={i} fill={colors[i % colors.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
