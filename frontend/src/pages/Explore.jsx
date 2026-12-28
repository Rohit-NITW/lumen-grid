import RelayControl from "../components/RelayControl";
import { relayEndpoint } from "../channel";
import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import {
  Layers3,
  Lightbulb,
  Zap,
  Search,
  Download,
  RefreshCw,
  Radio,
  Clock3,
  ChevronDown,
} from "lucide-react";
import toast from "react-hot-toast";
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
  Breadcrumbs,
  Status,
  Pagination,
  Modal,
} from "../components/UI";
export function LocationPage() {
  const { id } = useParams(),
    { range } = useApp();
  const detail = useQuery(`/locations/${id}`, range, { poll: true }),
    divisions = useQuery(`/locations/${id}/divisions`, range, { poll: true });
  const [search, setSearch] = useState("");
  const data = detail.data;
  return (
    <>
      <Breadcrumbs items={[{ name: data?.location_name || "Location" }]} />
      <PageHeading
        title={data?.location_name || "Location"}
        subtitle={
          data?.description || "Lighting divisions across this location"
        }
      />
      <Filters />
      <QueryState
        query={{
          loading: detail.loading || divisions.loading,
          error: detail.error || divisions.error,
        }}
      >
        {data && (
          <>
            <RateBar rate={data.summary.rate} />
            <Metrics summary={data.summary} />
            <SectionHeading
              title="Divisions"
              subtitle="Choose a division to explore its lighting network."
            >
              <div className="search-box">
                <Search size={16} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search divisions…"
                  aria-label="Search divisions"
                />
              </div>
            </SectionHeading>
            <div className="division-grid">
              {divisions.data?.data
                .filter((d) =>
                  d.name.toLowerCase().includes(search.toLowerCase()),
                )
                .map((d) => (
                  <Link
                    to={`/divisions/${d.id}`}
                    className="division-card"
                    key={d.id}
                  >
                    <div className="division-card-head">
                      <span className="division-icon">
                        <Layers3 size={21} />
                      </span>
                      <span className="quiet-label">
                        {number(d.total_bulbs)} bulbs
                      </span>
                    </div>
                    <h3>{d.name}</h3>
                    <div className="division-status">
                      <span>
                        <i className="green-dot" />
                        {d.bulbs_on} on
                      </span>
                      <span>
                        <i className="gray-dot" />
                        {d.bulbs_off} off
                      </span>
                    </div>
                    <div className="card-measures">
                      <div>
                        <span>Consumption</span>
                        <strong>
                          {number(d.units_consumed, 2)} <small>kWh</small>
                        </strong>
                      </div>
                      <div>
                        <span>Cost</span>
                        <strong>{currency(d.total_cost)}</strong>
                      </div>
                    </div>
                    <span className="card-open">View wattage categories</span>
                  </Link>
                ))}
            </div>
            {!divisions.data?.data.some((d) =>
              d.name.toLowerCase().includes(search.toLowerCase()),
            ) && <Empty title="No divisions found" />}
          </>
        )}
      </QueryState>
    </>
  );
}
export function DivisionPage() {
  const { id } = useParams(),
    { range } = useApp();
  const detail = useQuery(`/divisions/${id}`, range, { poll: true }),
    wattages = useQuery(`/divisions/${id}/wattages`, range, { poll: true });
  const data = detail.data;
  return (
    <>
      <Breadcrumbs
        items={[
          {
            name: data?.location?.location_name || "Location",
            href: data ? `/locations/${data.location_id}` : undefined,
          },
          { name: data?.division_name || "Division" },
        ]}
      />
      <PageHeading
        title={data?.division_name || "Division"}
        subtitle="Explore energy consumption by bulb wattage."
      />
      <Filters />
      <QueryState
        query={{
          loading: detail.loading || wattages.loading,
          error: detail.error || wattages.error,
        }}
      >
        {data && (
          <>
            <RateBar rate={data.summary.rate} />
            <Metrics summary={data.summary} />
            <SectionHeading
              title="Wattage categories"
              subtitle="Select a category to inspect individual bulbs."
            />
            <div className="wattage-grid">
              {wattages.data?.data.map((w) => (
                <Link
                  to={`/divisions/${id}/bulbs/${w.wattage}`}
                  className="wattage-card"
                  key={w.wattage}
                >
                  <div className="wattage-top">
                    <span className="wattage-icon">
                      <Lightbulb size={24} />
                    </span>
                    <span>{w.total_bulbs} bulbs</span>
                  </div>
                  <h3>
                    {w.wattage}
                    <small>W</small>
                  </h3>
                  <div className="wattage-distribution">
                    <span
                      style={{
                        width: `${w.total_bulbs ? (w.bulbs_on / w.total_bulbs) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <div className="division-status">
                    <span>
                      <i className="green-dot" />
                      {w.bulbs_on} on
                    </span>
                    <span>
                      <i className="gray-dot" />
                      {w.bulbs_off} off
                    </span>
                  </div>
                  <div className="wattage-energy">
                    <span>
                      Consumption
                      <strong>
                        {number(w.units_consumed, 2)} <small>kWh</small>
                      </strong>
                    </span>
                    <span>
                      Electricity cost<strong>{currency(w.total_cost)}</strong>
                    </span>
                  </div>
                  <span className="card-open">Monitor bulbs</span>
                </Link>
              ))}
            </div>
            {!wattages.data?.data.length && (
              <Empty title="No bulbs in this division" />
            )}
          </>
        )}
      </QueryState>
    </>
  );
}
export function BulbDetail({ bulb, onClose }) {
  const { range, config } = useApp();
  const [page, setPage] = useState(1);
  const energy = useQuery(
      `/bulbs/${bulb.id}/energy`,
      {
        ...range,
        page,
        limit: 8,
      },
      { poll: true },
    ),
    status = useQuery(`/bulbs/${bulb.id}/status`, {}, { poll: true });
  return (
    <Modal
      title={`${bulb.bulb_code} · ${bulb.hardware_id && config?.stage2_enabled ? "Device report history" : "Reading history"}`}
      onClose={onClose}
      wide
    >
      <p className="modal-description">
        {bulb.bulb_name} · {bulb.wattage}W ·{" "}
        {config?.demo
          ? bulb.controller_id
          : bulb.hardware_id
            ? "Firebase device " + bulb.hardware_id
            : "Group lighting point"}
      </p>
      {bulb.hardware_id && config?.stage2_enabled && (
        <section aria-label="Single-channel gateway">
          <Link
            className="button secondary"
            to={"/controllers?controller=" + encodeURIComponent(bulb.hardware_id)}
            onClick={onClose}
          >
            <Radio size={16} />
            View controller
          </Link>
        </section>
      )}
      {bulb.hardware_id &&
        !config?.stage2_enabled &&
        config?.stage2_console && (
          <a
            className="button secondary"
            href={config.stage2_console}
            target="_blank"
            rel="noreferrer"
          >
            Open existing gateway console
          </a>
        )}
      <QueryState query={status}>
        {bulb.hardware_id && config?.stage2_enabled && (
          <h3 className="gateway-source-heading">Latest device report</h3>
        )}
        {status.data?.unavailable && (
          <p role="status">Firebase readings are temporarily unavailable.</p>
        )}
        {status.data && (
          <div className="reading-summary">
            <Status value={status.data.latest?.status} />
            {!config?.demo && (
              <>
                <span>
                  Current (A){" "}
                  <strong>{number(status.data.latest?.amps, 3)}</strong>
                </span>
                <span>
                  Voltage (V){" "}
                  <strong>{number(status.data.latest?.volts, 2)}</strong>
                </span>
                <span>
                  Power (W){" "}
                  <strong>{number(status.data.latest?.watts, 2)}</strong>
                </span>
                <span>
                  Last reported{" "}
                  <strong>{stamp(status.data.latest?.recorded_at)}</strong>
                </span>
                {status.data.latest?.simulated && (
                  <span className="demo-tag">Simulated reading</span>
                )}
              </>
            )}
            <span>
              Lifetime meter reading:{" "}
              <strong>
                {number(status.data.latest?.units_consumed, 3)}{" "}
                {status.data.latest?.units_consumed != null && "kWh"}
              </strong>
            </span>
            <span>
              Meter total at current rate:{" "}
              <strong>{currency(status.data.latest?.total_cost)}</strong>
            </span>
          </div>
        )}
      </QueryState>
      <QueryState query={energy}>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Reported at</th>
                {!config?.demo && (
                  <>
                    <th>Status</th>
                    <th>Current (A)</th>
                  </>
                )}
                <th>Meter (kWh)</th>
                <th>Increment (kWh)</th>
                <th>Cost</th>
              </tr>
            </thead>
            <tbody>
              {energy.data?.data.map((r) => (
                <tr key={r.id}>
                  <td>{stamp(r.reading_timestamp)}</td>
                  {!config?.demo && (
                    <>
                      <td>
                        <Status value={r.reading?.status} />{" "}
                        {r.reading?.simulated && (
                          <small className="block-muted">Simulated</small>
                        )}
                      </td>
                      <td>{number(r.reading?.amps, 3)}</td>
                    </>
                  )}
                  <td>
                    {number(r.raw_value, 3)}{" "}
                    <span className="quiet-label">
                      {r.reading_type?.toLowerCase()}
                    </span>
                  </td>
                  <td>{number(r.energy_consumed, 8)}</td>
                  <td>{currency(r.total_cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!energy.data?.data.length && (
          <Empty title="No readings in this period" />
        )}
        <Pagination meta={energy.data?.pagination} onPage={setPage} />
      </QueryState>
      <p className="helper">
        Status-based estimates use rated watts × observed ON hours ÷ 1,000.
        Gateway events count completed ON-to-OFF pairs. Older periodic ON
        readings count gaps up to 10 seconds. Costs use the current rate.
      </p>
    </Modal>
  );
}
export function BulbsPage() {
  const { id, wattage } = useParams(),
    { range, refresh, config } = useApp();
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [debounced, setDebounced] = useState(""),
    [status, setStatus] = useState(""),
    [selected, setSelected] = useState(null);
  useEffect(() => {
    const timeout = setTimeout(() => {
      setDebounced(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(timeout);
  }, [search]);
  useEffect(() => setPage(1), [range, status, id, wattage]);
  const division = useQuery(`/divisions/${id}`, range),
    query = useQuery(
      `/divisions/${id}/bulbs/${wattage}`,
      { ...range, search: debounced, status, page, limit: 15 },
      { poll: true },
    );
  const data = division.data;
  function exportPage() {
    const escape = (s) => `"${String(s ?? "-").replaceAll('"', '""')}"`;
    const rows = [
      [
        "Bulb ID",
        "Name",
        "Wattage",
        "Status",
        "Current A",
        "Simulated",
        "Energy allocation",
        "kWh",
        "Cost INR",
        "Last updated",
      ],
      ...query.data.data.map((b) => [
        b.bulb_code,
        b.bulb_name,
        b.wattage,
        b.status,
        b.reading?.amps,
        b.reading?.simulated,
        b.reading?.allocation,
        b.units_consumed,
        b.total_cost,
        b.last_updated,
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob(
        ["\uFEFF" + rows.map((row) => row.map(escape).join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8;" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `candela-technologies-${wattage}W-page-${page}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Current page exported");
  }
  return (
    <>
      <Breadcrumbs
        items={[
          {
            name: data?.location?.location_name || "Location",
            href: data ? `/locations/${data.location_id}` : undefined,
          },
          { name: data?.division_name || "Division", href: `/divisions/${id}` },
          { name: `${wattage}W bulbs` },
        ]}
      />
      <PageHeading
        title={`${wattage}W bulb monitoring`}
        subtitle={`${data?.division_name || "Lighting division"} · Individual light points and energy consumption`}
      >
        <Button variant="secondary" onClick={refresh}>
          <RefreshCw size={15} />
          Refresh
        </Button>
      </PageHeading>
      <Filters />
      <QueryState query={{ loading: division.loading, error: division.error }}>
        {data && <RateBar rate={data.summary.rate} />}
      </QueryState>
      <section className="panel bulbs-panel">
        <div className="table-toolbar">
          <div>
            <h2>Individual bulbs</h2>
            <p>Select a bulb for readings and calibration.</p>
          </div>
          <div className="table-actions">
            <div className="search-box">
              <Search size={16} />
              <input
                aria-label="Search bulbs"
                placeholder="Search ID or name…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="select-wrap">
              <select
                aria-label="Filter bulb status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="ON">On</option>
                <option value="OFF">Off</option>
                <option value="UNKNOWN">Unknown</option>
              </select>
              <ChevronDown size={14} />
            </div>
            <Button
              variant="secondary"
              disabled={!query.data?.data.length || query.loading}
              onClick={exportPage}
            >
              <Download size={15} />
              Export page
            </Button>
          </div>
        </div>
        <QueryState query={query}>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Bulb ID</th>
                  <th>Bulb name</th>
                  <th>Wattage</th>
                  <th>Light switch</th>
                  <th>Current status</th>
                  {!config?.demo && <th>Current (A)</th>}
                  <th>Units consumed</th>
                  <th>Electricity cost</th>
                  <th>Last reported</th>
                  <th>History</th>
                </tr>
              </thead>
              <tbody>
                {query.data?.data.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link
                        className="bulb-id"
                        to={"/bulbs/" + b.id + "/overview"}
                      >
                        <Lightbulb size={15} />
                        {b.bulb_code}
                      </Link>
                    </td>
                    <td>{b.bulb_name}</td>
                    <td>
                      <span className="wattage-pill">{b.wattage}W</span>
                    </td>
                    <td><RelayControl compact endpoint={relayEndpoint(b, config)} name={b.bulb_name} bulbId={b.id} /></td>
                    <td>
                      <Status value={b.status} />
                      {b.reading?.scope === "group" && (
                        <small className="block-muted">
                          Shared sensor · individual state unknown
                        </small>
                      )}
                      {b.reading?.simulated && (
                        <small className="block-muted">Simulated</small>
                      )}
                    </td>
                    {!config?.demo && (
                      <td className="numeric">{number(b.reading?.amps, 3)}</td>
                    )}
                    <td className="numeric">
                      {number(b.units_consumed, 6)}{" "}
                      {b.units_consumed != null && <small>kWh</small>}
                      {b.reading?.scope === "group" && (
                        <small className="block-muted">
                          Estimated share by installed watts
                        </small>
                      )}
                    </td>
                    <td className="numeric">{currency(b.total_cost)}</td>
                    <td className="timestamp">
                      {stamp(b.last_updated)}
                      {b.last_updated &&
                        Date.now() - new Date(b.last_updated).getTime() >
                          300000 && (
                          <span className="stale-label">No recent report</span>
                        )}
                    </td>
                    <td>
                      <Button
                        variant="secondary"
                        onClick={() => setSelected(b)}
                        aria-label={"Report history for " + b.bulb_code}
                      >
                        Report history
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {query.data && !query.data.data.length && (
            <Empty title="No matching bulbs" />
          )}
          <Pagination meta={query.data?.pagination} onPage={setPage} />
        </QueryState>
      </section>
      <div className="monitoring-note">
        <Radio size={15} />
        Status refreshes every 30 seconds. Energy and cost include estimates
        from rated wattage and reported ON time.
      </div>
      {selected && (
        <BulbDetail bulb={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
