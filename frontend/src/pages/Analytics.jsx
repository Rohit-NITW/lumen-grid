import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { useApp, useQuery } from "../context";
import {
  QueryState,
  PageHeading,
  Filters,
  RateBar,
  Metrics,
} from "../components/UI";
import { TrendChart, StatusChart, ConsumptionBar } from "../components/Charts";
export default function Analytics() {
  const {
      range,
      t,
      user,
      config,
      selectedLocation: location,
      setSelectedLocation: setLocation,
    } = useApp(),
    [division, setDivision] = useState("");
  useEffect(() => setDivision(""), [location]);
  const query = useQuery(
    "/analytics/consumption",
    { ...range, location_id: location, division_id: division },
    { poll: true },
  );
  const sites = useQuery("/locations", range),
    divisions = useQuery(
      location ? `/locations/${location}/divisions` : null,
      range,
    );
  return (
    <>
      <PageHeading
        eyebrow="MEASURE. UNDERSTAND. OPTIMIZE."
        title={t("Electricity Usage")}
        subtitle={
          config?.stage2_enabled
            ? "Energy and cost include rated-power estimates from observed ON time. Matched groups use calibrated CT captures and earlier device reports. Shared group energy is counted once. Bulb shares use the currently registered watts."
            : "Consumption includes rated-power estimates for bulbs reporting ON/OFF status. Gateway events use verified ON-to-OFF pairs. Older readings use intervals up to 10 seconds."
        }
      >
        <Link
          className="button secondary"
          to={
            "/reports?" +
            new URLSearchParams({
              window: "custom",
              from: Date.parse(range.from + "T00:00:00+05:30"),
              to: Date.parse(range.to + "T00:00:00+05:30") + 86400000,
              ...(location ? { location_id: location } : {}),
              ...(division ? { division_id: division } : {}),
            })
          }
        >
          {t("Open circuit report")}
        </Link>
      </PageHeading>
      <Filters />
      <div className="analytics-filters">
        <div className="select-wrap">
          <select
            aria-label="Filter analytics by location"
            value={location}
            onChange={(e) => {
              setLocation(e.target.value);
              setDivision("");
            }}
          >
            {!user.access_location_id && (
              <option value="">{t("All locations")}</option>
            )}
            {sites.data?.data.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </div>
        <div className="select-wrap">
          <select
            aria-label="Filter analytics by division"
            value={division}
            onChange={(e) => setDivision(e.target.value)}
            disabled={!location}
          >
            <option value="">All divisions</option>
            {divisions.data?.data.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </div>
        <span>Dates use IST · Costs use the current tariff</span>
      </div>
      <QueryState query={query}>
        {query.data && (
          <>
            <RateBar rate={query.data.rate} />
            <Metrics summary={query.data.summary} />
            <div className="analytics-grid">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>Daily energy consumption</h2>
                    <p>Recorded and estimated kWh over the selected period</p>
                  </div>
                  <span className="chart-unit">kWh</span>
                </div>
                <TrendChart data={query.data.daily} />
              </section>
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>Daily electricity cost</h2>
                    <p>Daily consumption × current unit cost</p>
                  </div>
                  <span className="chart-unit">INR</span>
                </div>
                <TrendChart data={query.data.daily} cost />
              </section>
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>Consumption by location</h2>
                    <p>Comparison across all locations</p>
                  </div>
                </div>
                <ConsumptionBar data={query.data.locations} />
              </section>
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>Consumption by division</h2>
                    <p>
                      {location
                        ? "Divisions in the selected location"
                        : "Top 7 divisions by consumption"}
                    </p>
                  </div>
                </div>
                <ConsumptionBar
                  data={[...query.data.divisions]
                    .sort((a, b) => b.units_consumed - a.units_consumed)
                    .slice(0, 7)}
                  horizontal
                />
              </section>
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>Consumption by wattage</h2>
                    <p>Energy across wattage categories</p>
                  </div>
                </div>
                <ConsumptionBar data={query.data.wattages} />
              </section>
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>On vs off distribution</h2>
                    <p>Current states in the selected scope</p>
                  </div>
                </div>
                <StatusChart summary={query.data.summary} />
              </section>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
