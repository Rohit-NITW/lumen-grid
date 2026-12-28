import FleetDashboard from "../components/FleetDashboard";
import RecentEquipment from "../components/RecentEquipment";
import PlacesActions from "../components/PlacesActions";
import { Link } from "react-router-dom";
import { useState } from "react";
import {
  Building2,
  MapPin,
  Layers3,
  Lightbulb,
  Search,
  RefreshCw,
  Zap,
  Radio,
} from "lucide-react";
import { useApp, useQuery } from "../context";
import { number, currency, stamp } from "../api";
import {
  QueryState,
  PageHeading,
  Button,
  Filters,
  RateBar,
  Metrics,
  SectionHeading,
  Empty,
} from "../components/UI";
import { TrendChart, StatusChart, ConsumptionBar } from "../components/Charts";
export function LocationCards({ locations = [] }) {
  if (!locations.length)
    return (
      <Empty
        title="No locations found"
        text="Locations will appear when they are added to your database."
      />
    );
  return (
    <div className="location-grid">
      {locations.map((location, i) => (
        <Link
          to={`/locations/${location.id}`}
          key={location.id}
          className="location-card"
        >
          <div className="location-card-top">
            <div className={`location-icon location-${i % 4}`}>
              <Building2 size={23} />
            </div>
            <span className="location-type">
              {number(location.total_divisions)} divisions
            </span>
          </div>
          <h3>{location.name}</h3>
          <p>{location.description}</p>
          <div className="location-bulbs">
            <Lightbulb size={15} />
            <span>{number(location.total_bulbs)} light points</span>
            <span className="location-on">
              <i />
              {number(location.bulbs_on)} on
            </span>
          </div>
          <div className="location-card-bottom">
            <div>
              <span>Consumption</span>
              <strong>
                {number(location.units_consumed, 2)}
                <small> kWh</small>
              </strong>
            </div>
            <div>
              <span>Electricity cost</span>
              <strong>{currency(location.total_cost)}</strong>
            </div>
          </div>
          <span className="card-open">View divisions</span>
        </Link>
      ))}
    </div>
  );
}
export default function Dashboard({ locationsOnly = false }) {
  const { range, refresh, config, selectedLocation, t } = useApp(),
    [search, setSearch] = useState("");
  const query = useQuery(
    "/analytics/consumption",
    { ...range, location_id: selectedLocation },
    { poll: true },
  );
  const health = useQuery(
    !locationsOnly ? "/field/overview" : null,
    { location_id: selectedLocation || undefined },
    { poll: 30000 },
  );
  const useCircuits = !!config?.stage2_enabled && !locationsOnly;
  const report = useQuery(
    useCircuits ? "/analytics/circuits" : null,
    {
      window: "custom",
      from: Date.parse(range.from + "T00:00:00+05:30"),
      to: Date.parse(range.to + "T00:00:00+05:30") + 86400000,
      location_id: selectedLocation || undefined,
    },
    { poll: 120000 },
  );
  const daily = new Map(),
    sites = new Map();
  for (const row of report.data?.rows || []) {
    const date = new Date(row.time + 19800000).toISOString().slice(0, 10);
    if (!daily.has(date)) daily.set(date, null);
    if (row.kwh != null) daily.set(date, (daily.get(date) || 0) + row.kwh);
  }
  for (const c of report.data?.circuits || []) {
    const totals = sites.get(c.location) || {
      kwh: null,
      cost: null,
      missingCost: false,
    };
    if (c.kwh != null) {
      totals.kwh = (totals.kwh || 0) + c.kwh;
      if (c.cost == null) totals.missingCost = true;
      else totals.cost = (totals.cost || 0) + c.cost;
    }
    sites.set(c.location, totals);
  }
  const locations = (query.data?.locations || []).map((l) =>
    useCircuits
      ? {
          ...l,
          total_bulbs: health.data?.bySite?.[l.id]?.lights ?? l.total_bulbs,
          bulbs_on: health.data?.bySite?.[l.id]?.on,
          units_consumed: sites.get(l.name)?.kwh,
          total_cost: sites.get(l.name)?.missingCost
            ? null
            : sites.get(l.name)?.cost,
        }
      : l,
  );
  const trend = useCircuits
    ? Array.from(daily, ([date, units_consumed]) => ({ date, units_consumed }))
    : query.data?.daily;
  return (
    <>
      <PageHeading
        eyebrow="LIGHTING OPERATIONS"
        title={t(locationsOnly ? "Your locations" : "Home")}
        subtitle={
          locationsOnly
            ? "Explore every site in your lighting network."
            : t("Check lights, power use and jobs that need attention.")
        }
      >
        {!locationsOnly && config?.stage2_enabled && (
          <Link className="button secondary" to="/calibration">
            <Radio size={15} />
            {t("Calibration")}
          </Link>
        )}
        <Button variant="secondary" onClick={refresh}>
          <RefreshCw size={15} />
          Refresh
        </Button>
      </PageHeading>
      {locationsOnly ? <PlacesActions /> : <RecentEquipment />}
      <div className="home-quick">
        <Link to="/manage-bulbs" className="button primary">
          <Lightbulb size={16} />
          {t("Bulbs")}
        </Link>
        <Link to="/map" className="button secondary">
          <MapPin size={16} />
          {t("Map")}
        </Link>
        <Link to="/locations" className="button secondary">
          {t("Locations")}
        </Link>
      </div>
      {!locationsOnly && <FleetDashboard health={health} />}
      <Filters />
      <QueryState query={query}>
        {query.data && (
          <>
            <RateBar rate={query.data.rate} />
            {!locationsOnly && (
              <>
                <div className={useCircuits ? "" : "dashboard-charts"}>
                  <section className="panel trend-panel">
                    <div className="panel-heading">
                      <div>
                        <h2>{t("Energy consumption")}</h2>
                        <p>{t("Selected period")} · kWh</p>
                      </div>
                      <span className="legend-tag">
                        <i />
                        Energy · kWh
                      </span>
                    </div>
                    {useCircuits ? (
                      <QueryState query={report}>
                        <TrendChart data={trend} />
                      </QueryState>
                    ) : (
                      <TrendChart data={trend} />
                    )}
                    <div className="chart-footer">
                      <span>
                        <span className="neutral-dot" />
                        Selected period
                      </span>
                      <strong>
                        {number(
                          useCircuits
                            ? report.data?.totals.kwh
                            : query.data.summary.units_consumed,
                          2,
                        )}{" "}
                        kWh
                      </strong>
                    </div>
                  </section>
                  {!useCircuits && (
                    <section className="panel distribution-panel">
                      <div className="panel-heading">
                        <div>
                          <h2>{t("Lighting status")}</h2>
                          <p>Latest reported bulb states</p>
                        </div>
                        <Radio size={18} />
                      </div>
                      <StatusChart summary={query.data.summary} />
                      <div className="status-total">
                        {number(query.data.summary.total_bulbs)} total light
                        points
                      </div>
                    </section>
                  )}
                </div>
                <section className="panel field-work-item">
                  <h2>{t("Energy by location")}</h2>
                  <ConsumptionBar horizontal data={locations} />
                </section>
              </>
            )}
            <SectionHeading
              title={locationsOnly ? "All locations" : "Your locations"}
              subtitle={`${query.data.locations.length} locations connected to your workspace`}
            >
              <div className="search-box">
                <Search size={16} />
                <input
                  aria-label="Search locations"
                  placeholder="Search locations…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </SectionHeading>
            <LocationCards
              locations={locations.filter(
                (l) =>
                  (!selectedLocation || l.id === Number(selectedLocation)) &&
                  l.name.toLowerCase().includes(search.toLowerCase()),
              )}
            />
            <div className="monitoring-note">
              <Radio size={15} />
              <span>
                Refreshes every 30 seconds · Last controller report:{" "}
                {stamp(query.data.summary.last_updated)}
              </span>
              <span>Read-only monitoring</span>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
