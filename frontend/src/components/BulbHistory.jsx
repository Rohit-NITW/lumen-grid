import ElectricalHistory from "./ElectricalHistory";
import { formatHours, energyChange } from "./history-format";
import { number, currency } from "../api";

export function BulbChart({ endpoint, id }) {
  return <ElectricalHistory bulb endpoint={endpoint} deviceId={id} />;
}

export function Summaries({ today, week, month }) {
  return (
    <section className="panel electrical-report">
      <div className="panel-heading">
        <h2>Consumption summary</h2>
      </div>
      <div className="report-table">
        <table>
          <thead>
            <tr>
              {[
                "Period",
                "Metered kWh",
                "Estimated kWh",
                "Cost",
                "Average A",
                "Peak A",
                "Operating time",
                "Group incidents",
                "Energy change",
              ].map((n) => (
                <th key={n}>{n}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              [today, "Today"],
              [week, "Last 7 days"],
              [month, "Last 30 days"],
            ].map(([q, label]) => {
              const t = q?.data?.totals,
                delta = energyChange(t, q?.data?.previous);
              return (
                <tr key={label}>
                  <th>{label}</th>
                  {!t || q.error ? (
                    <td colSpan={8}>{q?.error || "Loading…"}</td>
                  ) : (
                    <>
                      <td>{number(t.metered, 4)}</td>
                      <td>{number(t.estimated, 4)}</td>
                      <td>{currency(t.cost)}</td>
                      <td>{number(t.amps, 3)}</td>
                      <td>{number(t.peak, 3)}</td>
                      <td>{formatHours(t.hours)}</td>
                      <td>{t.faults ?? "—"}</td>
                      <td>
                        {delta == null
                          ? "—"
                          : (delta > 0 ? "+" : "") + number(delta, 1) + "%"}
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
