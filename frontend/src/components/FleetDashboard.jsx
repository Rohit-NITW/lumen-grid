import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  Bolt,
  Clock3,
  Cpu,
  Lamp,
  Lightbulb,
  MapPin,
  Radio,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import { useApp, useQuery } from "../context";
import { StatusChart } from "./Charts";
import { Modal, Button, QueryState } from "./UI";
import { currency, number } from "../api";
const metrics = [
  ["lights", "Installed lights", Lightbulb],
  ["on", "Lights on", Lamp],
  ["off", "Lights switched off", Lightbulb],
  ["possible", "Possible faulty lights", TriangleAlert],
  ["unknown", "Lights with unknown status", Activity],
  ["controllers", "Controllers", Cpu],
  ["online", "Online controllers", Radio],
  ["offline", "Offline controllers", Radio],
  ["monitored", "Monitored circuits", Activity],
  ["alerts", "Active faults", TriangleAlert, "/alerts"],
  ["maintenance", "Pending maintenance", Wrench, "/maintenance"],
  ["events", "Switch times in the next day", Clock3],
];
function List({ code, close, site }) {
  const { t } = useApp();
  const [page, setPage] = useState(1);
  const info = useQuery("/field/overview", {
    location_id: site,
    filter: code,
    page,
  });
  const device = ["controllers", "online", "offline"].includes(code);
  return (
    <Modal
      title={t(metrics.find(([key]) => key === code)[1])}
      onClose={close}
      wide
    >
      <QueryState query={info}>
        {info.data && (
          <>
            {!info.data.recordCount && <p>{t("No matching records")}</p>}
            <ul className="field-results">
              {info.data.records.map((r, i) => (
                <li key={r.id || "site" + i}>
                  <Link
                    to={
                      device
                        ? "/controllers?controller=" +
                          encodeURIComponent(r.device_id)
                        : r.id
                          ? "/controllers?controller=" +
                            encodeURIComponent(r.device_id) +
                            "&relay=" +
                            encodeURIComponent(r.relay_key)
                          : "/manage-bulbs?unassigned=1"
                    }
                  >
                    {device
                      ? (r.display_id || r.device_id) + " · " + r.name
                      : [
                          r.name || t("Unassigned lights"),
                          r.location_name,
                          r.division_name,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                  </Link>
                  <span>
                    {device
                      ? t(
                          r.online === true
                            ? "Online"
                            : r.online === false
                              ? "Offline"
                              : "Unconfirmed",
                        )
                      : code === "events"
                        ? r.events
                            .map((x) =>
                              new Date(x * 1000).toLocaleTimeString("en-IN", {
                                timeZone: "Asia/Kolkata",
                                hour: "2-digit",
                                minute: "2-digit",
                              }),
                            )
                            .join(", ")
                        : code === "monitored"
                          ? r.ct_key
                          : r[code]}
                  </span>
                </li>
              ))}
            </ul>
            {info.data.recordCount > 25 && (
              <div className="field-actions">
                <Button
                  variant="secondary"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t("Previous")}
                </Button>
                <Button
                  variant="secondary"
                  disabled={page * 25 >= info.data.recordCount}
                  onClick={() => setPage(page + 1)}
                >
                  {t("Next")}
                </Button>
              </div>
            )}
          </>
        )}
      </QueryState>
    </Modal>
  );
}
export default function FleetDashboard({ health }) {
  const { t, selectedLocation } = useApp(),
    [detail, open] = useState("");
  const location_id = selectedLocation || undefined;
  const today = useQuery(
    "/analytics/circuits",
    { window: "today", summary_only: 1, location_id },
    { poll: 60000 },
  );
  const month = useQuery(
    "/analytics/circuits",
    { window: "month", summary_only: 1, location_id },
    { poll: 120000 },
  );
  const target = (window) =>
    "/reports?" +
    new URLSearchParams({ window, ...(location_id ? { location_id } : {}) });
  return (
    <>
      <QueryState query={health}>
        {health.data && (
          <>
            <div className="field-metrics">
              {metrics.map(([key, label, Icon, path]) => {
                const children = (
                  <>
                    <Icon size={18} />
                    <span>{t(label)}</span>
                    <strong>{health.data.totals[key]}</strong>
                  </>
                );
                return path ? (
                  <Link key={key} to={path}>
                    {children}
                  </Link>
                ) : (
                  <button type="button" key={key} onClick={() => open(key)}>
                    {children}
                  </button>
                );
              })}
            </div>
            <div className="field-energy">
              {[
                [today, "today", "Today’s energy"],
                [month, "month", "Energy this month"],
                [month, "month", "Estimated cost this month"],
              ].map(([q, window, title], i) => {
                const totals = q.data?.totals,
                  val = i === 2 ? totals?.cost : totals?.kwh;
                return (
                  <Link key={title} to={target(window)}>
                    <Bolt size={19} />
                    <span>{t(title)}</span>
                    <strong>
                      {val == null
                        ? t(q.loading ? "Loading…" : "Unavailable")
                        : i === 2
                          ? currency(val)
                          : number(val, 3) + " kWh"}
                    </strong>
                  </Link>
                );
              })}
            </div>
            <section className="panel field-work-item">
              <h2>{t("Lighting status")}</h2>
              <StatusChart
                summary={{
                  total_bulbs: health.data.totals.lights,
                  bulbs_on: health.data.totals.on,
                  bulbs_off: health.data.totals.off,
                  bulbs_unknown: health.data.totals.unknown,
                  possible: health.data.totals.possible,
                }}
              />
            </section>
            <div className="field-small-charts">
              <section className="panel">
                <h2>{t("Controller availability")}</h2>
                {[
                  ["online", "Online"],
                  ["offline", "Offline"],
                  ["unconfirmed", "Unconfirmed"],
                ].map(([k, l]) => (
                  <div key={k} className="field-bar">
                    <span>{t(l)}</span>
                    <meter
                      min="0"
                      max={health.data.totals.controllers || 1}
                      value={health.data.totals[k]}
                    />
                    <b>{health.data.totals[k]}</b>
                  </div>
                ))}
              </section>
              <section className="panel">
                <h2>{t("Fault history")}</h2>
                {health.data.faultHistory.length ? (
                  <div className="field-timeline">
                    {health.data.faultHistory.map((d) => (
                      <Link
                        to={"/alerts?status=all&day=" + d.day}
                        title={d.day + " · " + d.n}
                        aria-label={d.day + " · " + d.n}
                        key={d.day}
                      >
                        <i
                          style={{
                            height: Math.max(
                              5,
                              (50 * d.n) /
                                Math.max(
                                  ...health.data.faultHistory.map((x) => x.n),
                                ),
                            ),
                          }}
                        />
                        <small>{d.day.slice(-2)}</small>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p>{t("No faults in the last 30 days")}</p>
                )}
              </section>
            </div>
          </>
        )}
      </QueryState>
      {detail && (
        <List
          key={detail}
          code={detail}
          close={() => open("")}
          site={location_id}
        />
      )}
    </>
  );
}
