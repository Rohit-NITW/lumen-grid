import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  Download,
  IndianRupee,
  Radio,
  RefreshCw,
  Zap,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, currency, errorMessage, number } from "../api";
import { useApp, useQuery } from "../context";
import {
  Breadcrumbs,
  Button,
  Loader,
  PageHeading,
  Status,
} from "../components/UI";
import "./gateway.css";

const endpoint = "/stage2/LG001";
const clockFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const dateFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const clock = (time) =>
  Number.isFinite(time) ? clockFormat.format(time) : "—";
const recordedAt = (time) =>
  Number.isFinite(time)
    ? dateFormat.format(time) + " · " + clock(time) + " IST"
    : "—";
const quantity = (value, digits, unit) =>
  Number.isFinite(value) ? number(value, digits) + " " + unit : "—";

function Stat({ label, value, detail, icon: Icon }) {
  return (
    <div className="panel gateway-stat">
      <span className="gateway-stat-label">
        <Icon size={16} />
        {label}
      </span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

function SignalChart({ trend, samples = [], sampleRate, rows = [] }) {
  const data = trend
    ? rows
        .filter((row) => row.timeKnown && Number.isFinite(row.rms))
        .slice()
        .reverse()
        .map((row) => ({ x: row.time, value: row.rms }))
    : samples.map((value, index) => ({
        x: sampleRate ? (1000 * index) / sampleRate : index,
        value,
      }));
  const xLabel = trend
    ? clock
    : (value) => (sampleRate ? number(value, 1) + " ms" : "#" + value);
  const title = trend ? "RMS history" : "Raw ADC waveform";
  return (
    <section className="panel gateway-chart">
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          <p>
            {trend
              ? "Recent timestamped captures · IST"
              : "Latest capture · " + samples.length + " samples"}
          </p>
        </div>
        <span className="chart-unit">ADC counts</span>
      </div>
      {data.length ? (
        <div
          className="gateway-plot"
          role="img"
          aria-label={title + ", " + data.length + " points"}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              margin={{ top: 12, right: 18, left: 0, bottom: 4 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="#e5eaf2"
                strokeDasharray="3 4"
              />
              <XAxis
                dataKey="x"
                type="number"
                domain={["dataMin", "dataMax"]}
                tickFormatter={xLabel}
                minTickGap={42}
                tick={{ fontSize: 10, fill: "#60718b" }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                domain={["auto", "auto"]}
                width={46}
                tick={{ fontSize: 10, fill: "#60718b" }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                labelFormatter={trend ? recordedAt : xLabel}
                formatter={(v) => [number(v, trend ? 2 : 0), "ADC counts"]}
              />
              <Line
                type="linear"
                dataKey="value"
                stroke={trend ? "#7253bc" : "#2563eb"}
                strokeWidth={2}
                dot={data.length === 1}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="gateway-empty">
          {trend
            ? "Awaiting timestamped RMS readings."
            : "No retained waveform is available."}
        </p>
      )}
    </section>
  );
}

function Calibration({ data, canOperate, review, busy, perform }) {
  const [reference, setReference] = useState("");
  const [selected, setSelected] = useState("");
  const [inputError, setInputError] = useState("");
  const { session, profile, gateway, versions = [] } = data;
  const activeVersion = data.activeVersion || profile?.session;
  const running = session?.status === "running";
  const ready =
    gateway.online && gateway.mode === "TEST" && gateway.output === "DISABLED";
  const onCount = session?.on?.length || 0,
    offCount = session?.off?.length || 0;
  const version = versions.some((v) => v.version === selected)
    ? selected
    : (activeVersion ?? versions[0]?.version ?? "");
  const captures =
    (running ? session.observations : profile?.observations)?.filter(
      (item) => item.batchId,
    ) || [];

  function start() {
    const amps = reference.trim() === "" ? null : Number(reference);
    if (amps !== null && (!Number.isFinite(amps) || amps <= 0)) {
      setInputError(
        "Enter a positive reference current or leave the field empty.",
      );
      return;
    }
    setInputError("");
    const message = review
      ? "Start three OFF/ON cycles using the virtual bench load?"
      : "Begin CT-only calibration on a safely and independently switched bench load? Confirm you can observe each OFF and ON condition.";
    if (window.confirm(message))
      perform("start", {
        mode: "observed",
        confirmBench: true,
        reference: amps,
      });
  }
  function collect() {
    const state = session.expect;
    const message = review
      ? "Set the virtual load " + state + " and collect its waveform?"
      : "Confirm that you independently switched and observed the load " +
        state +
        ". Keep it there until capture completes.";
    if (window.confirm(message))
      perform("collect", { confirmObserved: true, observedState: state });
  }
  return (
    <section className="panel gateway-section">
      <div className="panel-heading">
        <div>
          <h2>CT calibration</h2>
          <p>Three OFF/ON cycles · independent bench load</p>
        </div>
        <span className="wattage-pill">
          {session?.status ||
            (profile ? "Profile saved" : "Awaiting calibration")}
        </span>
      </div>
      <div className="gateway-section-body">
        <ol aria-label="Calibration capture progress" className="gateway-steps">
          {[0, 1, 2].map((cycle) => (
            <li key={cycle}>
              <strong>Cycle {cycle + 1}</strong>
              {[
                ["OFF", offCount],
                ["ON", onCount],
              ].map(([state, count]) => (
                <span key={state} className={count > cycle ? "captured" : ""}>
                  {count > cycle && <Check size={12} />}
                  {state}
                  {count > cycle && " captured"}
                </span>
              ))}
            </li>
          ))}
        </ol>
        <p className="gateway-info" role="status">
          {running
            ? (session.armed ? "Collecting a stable " : "Ready for ") +
              session.expect +
              " waveform · " +
              (offCount + onCount) +
              " of 6 captured."
            : session?.status === "complete"
              ? "All six captures completed. The calibration profile is saved."
              : profile
                ? "A saved calibration profile is active."
                : "No active calibration profile."}
        </p>
        {session?.message && (
          <p role="status" className="gateway-info">
            {session.message}
          </p>
        )}
        {canOperate && (
          <>
            <p className="gateway-help">
              {review
                ? "Select Collect waveform and confirm each requested state. The virtual load follows your confirmation."
                : "Independently switch the bench load and confirm each requested state. Keep it stable until the capture completes."}
            </p>
            <label className="gateway-field">
              Measured reference current (A, optional)
              <input
                type="number"
                step="any"
                min="0"
                placeholder="Meter reading"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                disabled={busy || running}
              />
            </label>
            <div className="gateway-actions">
              {!running && (
                <Button onClick={start} disabled={busy || !ready}>
                  Start calibration
                </Button>
              )}
              {running && session.mode === "observed" && (
                <Button
                  onClick={collect}
                  disabled={busy || !!session.armed || !ready}
                >
                  Collect waveform
                </Button>
              )}
              {running && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => perform("stop", {})}
                >
                  Stop calibration
                </Button>
              )}
            </div>
            {!ready && (
              <p className="gateway-help">
                CT-only calibration requires a fresh TEST heartbeat with relay
                output disabled.
              </p>
            )}
            {inputError && (
              <p role="alert" className="form-error">
                {inputError}
              </p>
            )}
          </>
        )}
        <div className="gateway-profile">
          <h3>Saved profiles</h3>
          {profile ? (
            <p>
              Active profile <strong>{activeVersion || "Legacy"}</strong> · OFF
              ≤ {number(profile.offThreshold, 2)} / ON ≥{" "}
              {number(profile.onThreshold, 2)} counts · reference{" "}
              {quantity(profile.referenceAmps, 3, "A")}
            </p>
          ) : (
            <p>No profile has been saved yet.</p>
          )}
          {captures.length > 0 && (
            <details>
              <summary>Confirmed bench captures ({captures.length})</summary>
              <ol>
                {captures.map((item) => (
                  <li key={item.batchId}>
                    {item.state} · {recordedAt(item.capturedAt)} ·{" "}
                    <code>{item.batchId}</code>
                  </li>
                ))}
              </ol>
            </details>
          )}
          {versions.length > 0 && (
            <div className="gateway-actions">
              <label className="gateway-field">
                Profile version
                <select
                  value={version}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  {versions.map((v) => (
                    <option key={v.version} value={v.version}>
                      {v.version}
                      {v.version === activeVersion ? " (active)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              {canOperate && (
                <Button
                  variant="secondary"
                  disabled={
                    busy || running || !version || version === activeVersion
                  }
                  onClick={() => {
                    if (
                      window.confirm(
                        "Restore calibration profile " + version + "?",
                      )
                    )
                      perform("restore", { version });
                  }}
                >
                  Restore selected profile
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function History() {
  const [cursors, setCursors] = useState([null]);
  const cursor = cursors.at(-1);
  const history = useQuery(
    endpoint + "/history",
    cursor ? { before: cursor } : {},
    { poll: cursor ? false : 5000 },
  );
  const rows = history.data?.rows || [];
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Reading history</h2>
          <p>Newest captures first · all times in IST</p>
        </div>
        <a
          href={"/api" + endpoint + "/history.csv"}
          download
          className="button secondary"
        >
          <Download size={15} />
          Export history CSV
        </a>
      </div>
      {history.error && (
        <p className="form-error" role="alert">
          {history.error}
        </p>
      )}
      <div className="table-scroll gateway-history">
        <table>
          <thead>
            <tr>
              <th>Capture time</th>
              <th>Detected load</th>
              <th>Current (A)</th>
              <th>RMS (counts)</th>
              <th>Relay output</th>
              <th>Waveform ID</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  {row.timeKnown
                    ? recordedAt(row.time)
                    : "Received " + recordedAt(row.received)}
                  {!row.timeKnown && (
                    <small className="block-muted">Gateway clock unknown</small>
                  )}
                </td>
                <td>
                  <Status value={row.state} />
                </td>
                <td>{number(row.amps, 4)}</td>
                <td>{number(row.rms, 2)}</td>
                <td>{row.output ?? "—"}</td>
                <td>
                  <code>{row.id}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <p className="gateway-empty">
          {history.loading ? "Loading captures…" : "No captures found."}
        </p>
      )}
      <div className="pagination">
        <span>Page {cursors.length}</span>
        <div>
          <Button
            variant="secondary"
            disabled={cursors.length === 1 || history.loading}
            onClick={() => setCursors((c) => c.slice(0, -1))}
          >
            Newer
          </Button>
          <Button
            variant="secondary"
            disabled={
              !history.data?.nextCursor || history.loading || !!history.error
            }
            onClick={() => setCursors((c) => [...c, history.data.nextCursor])}
          >
            Older
          </Button>
        </div>
      </div>
    </section>
  );
}

export default function Gateway() {
  const { config, user, refresh } = useApp();
  const overview = useQuery(
    config?.stage2_enabled ? endpoint : null,
    {},
    { poll: 3000 },
  );
  const data = overview.data,
    bulb = data?.bulb;
  const division = useQuery(
    bulb?.division_id ? "/divisions/" + bulb.division_id : null,
  );
  const [busy, setBusy] = useState(false),
    [actionError, setActionError] = useState("");
  async function perform(action, body) {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      await api.post(endpoint + "/" + action, body);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      refresh();
      setBusy(false);
    }
  }
  if (!config?.stage2_enabled)
    return (
      <div className="panel gateway-empty">
        Gateway monitoring is disabled for this workspace.
      </div>
    );
  if (!data && overview.loading)
    return <Loader text="Loading gateway and CT readings…" />;
  if (!data)
    return (
      <div className="error-panel">
        <h2>Gateway unavailable</h2>
        <p>{overview.error || "No gateway information is available."}</p>
        <Button onClick={refresh}>Retry</Button>
      </div>
    );
  const { gateway, session, rows, energy, capabilities } = data;
  const current = rows[0],
    location = division.data?.location;
  const canOperate =
    user.role === "MODERATOR" && capabilities?.canOperate === true;
  const unavailable = busy || overview.loading || !!overview.error;
  const ready =
    gateway.online && gateway.mode === "TEST" && gateway.output === "DISABLED";
  const review = config.stage2_local_review === true;
  const crumbs = [{ name: "Locations", href: "/locations" }];
  if (location)
    crumbs.push({
      name: location.location_name,
      href: "/locations/" + division.data.location_id,
    });
  if (division.data)
    crumbs.push({
      name: division.data.division_name,
      href: "/divisions/" + bulb.division_id,
    });
  if (bulb?.division_id && bulb.wattage)
    crumbs.push({
      name: bulb.wattage + "W bulbs",
      href: "/divisions/" + bulb.division_id + "/bulbs/" + bulb.wattage,
    });
  crumbs.push({ name: "LG001" });
  return (
    <div className="gateway-page">
      <Breadcrumbs items={crumbs} />
      <PageHeading
        title="Gateway & CT"
        subtitle={(bulb?.bulb_name || "LG001") + " · LG001 / RLY1 / CT1"}
      >
        <Button variant="secondary" onClick={refresh}>
          <RefreshCw size={15} />
          Refresh
        </Button>
      </PageHeading>
      {review && (
        <div className="notice">
          <Radio size={17} />
          <span>
            <strong>Local simulation.</strong> A virtual gateway supplies the
            waveforms and acknowledges relay tests.
          </span>
        </div>
      )}
      {gateway.transportAvailable === false && (
        <p className="form-error" role="status">
          Firebase gateway status is unavailable. Stored CT captures are shown
          below.
        </p>
      )}
      {overview.error && (
        <p role="alert" className="form-error">
          {overview.error} Showing the last available gateway data.
        </p>
      )}
      <div className="gateway-stats">
        <Stat
          label="Gateway"
          icon={Radio}
          value={
            gateway.transportAvailable === false
              ? "Unknown"
              : gateway.online
                ? "Online"
                : "Offline"
          }
          detail={"Last heartbeat · " + recordedAt(gateway.lastSeen)}
        />
        <Stat
          label="Detected load"
          icon={Zap}
          value={current?.state || "Unknown"}
          detail={
            "CT capture · " +
            (current?.timeKnown ? recordedAt(current.time) : "Time unknown")
          }
        />
        <Stat
          label="Calibrated current"
          icon={Activity}
          value={quantity(current?.amps, 4, "A")}
          detail={
            Number.isFinite(current?.amps)
              ? "Using the saved reference current"
              : data.profile?.referenceAmps == null
                ? "No measured reference current saved"
                : "Awaiting a valid calibrated capture"
          }
        />
        <Stat
          label="Waveform RMS"
          icon={Activity}
          value={quantity(current?.rms, 2, "counts")}
          detail="DC offset removed"
        />
      </div>
      <div className="gateway-grid">
        <SignalChart
          samples={data.raw?.samples}
          sampleRate={data.raw?.sampleRateHz}
        />
        <SignalChart trend rows={rows} />
      </div>
      {actionError && (
        <div role="alert" className="form-error">
          {actionError}
        </div>
      )}
      <div className="gateway-grid gateway-control-grid">
        <Calibration
          data={data}
          canOperate={canOperate}
          review={review}
          busy={unavailable}
          perform={perform}
        />
        <div className="gateway-stack">
          <section className="panel gateway-section">
            <div className="panel-heading">
              <div>
                <h2>Relay channel</h2>
                <p>RLY1 · {gateway.mode || "Unknown mode"}</p>
              </div>
              <Radio size={18} />
            </div>
            <div className="gateway-section-body">
              <dl className="gateway-details">
                <div>
                  <dt>Commanded state</dt>
                  <dd>{gateway.commanded ?? "—"}</dd>
                </div>
                <div>
                  <dt>Reported output</dt>
                  <dd>
                    {gateway.output === "DISABLED"
                      ? "Disabled"
                      : (gateway.output ?? "—")}
                  </dd>
                </div>
                <div>
                  <dt>Command response</dt>
                  <dd>
                    {gateway.pending
                      ? "Pending"
                      : gateway.matched
                        ? gateway.ackResult || "Acknowledged"
                        : gateway.commanded
                          ? "No matching receipt"
                          : "—"}
                  </dd>
                </div>
                {gateway.commandId && (
                  <div>
                    <dt>Command ID</dt>
                    <dd>{gateway.commandId}</dd>
                  </div>
                )}
                {gateway.ackAt && (
                  <div>
                    <dt>Acknowledged at</dt>
                    <dd>{recordedAt(gateway.ackAt)}</dd>
                  </div>
                )}
              </dl>
              {canOperate ? (
                <>
                  <div className="gateway-actions">
                    {["ON", "OFF"].map((state) => (
                      <Button
                        variant="secondary"
                        key={state}
                        disabled={
                          unavailable ||
                          !ready ||
                          gateway.pending ||
                          session?.status === "running"
                        }
                        onClick={() => perform("relay", { state })}
                      >
                        Test {state} command
                      </Button>
                    ))}
                  </div>
                  <p className="gateway-help">
                    TEST commands request an acknowledgement with physical
                    output disabled.
                  </p>
                </>
              ) : (
                <p className="gateway-help">
                  Read-only access. Assigned moderators can run relay tests and
                  calibration.
                </p>
              )}
            </div>
          </section>
          <section className="panel gateway-section">
            <div className="panel-heading">
              <div>
                <h2>Estimated energy & cost</h2>
                <p>Recorded CT coverage · all time</p>
              </div>
              <IndianRupee size={18} />
            </div>
            <div className="gateway-section-body">
              <dl className="gateway-details">
                <div>
                  <dt>Estimated consumption</dt>
                  <dd>{quantity(energy.kwh, 6, "kWh")}</dd>
                </div>
                <div>
                  <dt>Estimated cost</dt>
                  <dd>
                    {Number.isFinite(energy.cost)
                      ? currency(energy.cost, 4)
                      : "—"}
                  </dd>
                </div>
              </dl>
              <p className="gateway-help">
                Rated power × observed ON hours ÷ 1,000. Gaps in coverage are
                excluded. These are estimates for this channel.
              </p>
            </div>
          </section>
          <section className="panel gateway-section">
            <div className="panel-heading">
              <h2>Gateway alerts</h2>
              <AlertTriangle size={18} />
            </div>
            <div className="gateway-section-body">
              {data.alerts.length ? (
                <ul className="gateway-alerts">
                  {data.alerts.map((alert, i) => (
                    <li key={i}>
                      <strong>{alert.message}</strong>
                      <small>{recordedAt(alert.time)}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="gateway-help">
                  No recorded relay or current alerts.
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
      <History />
    </div>
  );
}
