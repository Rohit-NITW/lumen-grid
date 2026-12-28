import CircuitLoad from "../components/CircuitLoad";
import CircuitGuide from "../components/CircuitGuide";
import { Link, useParams, Navigate, useLocation } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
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
import ElectricalHistory from "../components/ElectricalHistory";
import RelayControl from "../components/RelayControl";
import CalibrationWizardButton from "../components/CalibrationWizard";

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

function CaptureSettings({ capture, canOperate, busy, perform }) {
  const request = capture?.requested,
    report = capture?.reported;
  const [normal, setNormal] = useState(
    request?.normalSeconds || report?.normalSeconds || 30,
  );
  const [fast, setFast] = useState(request?.diagnosticSeconds || 5);
  const [duration, setDuration] = useState(0);
  return (
    <section className="panel gateway-section">
      <div className="panel-heading">
        <h2>CT reporting and diagnostics</h2>
      </div>
      <div className="gateway-section-body">
        <p>
          Each ADC window contains 400 samples at 2 kHz. Change the interval
          between windows, or request faster reporting for a timed diagnostic
          session.
        </p>
        <dl className="gateway-definitions">
          <div>
            <dt>Controller confirmation</dt>
            <dd>
              {request
                ? report?.version === request.version
                  ? "Settings received"
                  : "Waiting for controller confirmation"
                : report
                  ? "Controller default"
                  : "Awaiting diagnostic heartbeat"}
            </dd>
          </div>
          <div>
            <dt>Reported interval</dt>
            <dd>{report ? report.effectiveSeconds + " seconds" : "—"}</dd>
          </div>
          <div>
            <dt>Pending windows / capacity</dt>
            <dd>{report ? report.queued + " / 128" : "—"}</dd>
          </div>
          <div>
            <dt>Dropped / invalid windows since boot</dt>
            <dd>
              {report ? report.dropped + " / " + report.invalidWindows : "—"}
            </dd>
          </div>
        </dl>
        {canOperate && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              perform("capture", {
                normalSeconds: Number(normal),
                diagnosticSeconds: Number(fast),
                minutes: Number(duration),
              });
            }}
          >
            <div className="gateway-steps">
              <label className="gateway-field">
                Normal interval (seconds, 61–300 enables local summaries on compatible firmware)
                <input
                  required
                  type="number"
                  min="5"
                  max="300"
                  value={normal}
                  onChange={(e) => setNormal(e.target.value)}
                />
              </label>
              <label className="gateway-field">
                Diagnostic interval (seconds)
                <input
                  required
                  type="number"
                  min="2"
                  max="10"
                  value={fast}
                  onChange={(e) => setFast(e.target.value)}
                />
              </label>
              <label className="gateway-field">
                Diagnostic duration (minutes)
                <input
                  required
                  type="number"
                  min="0"
                  max="10"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                />
              </label>
            </div>
            <small className="block-muted">
              Choose zero minutes to return to the normal interval. A timed
              request expires even if the gateway disconnects.
            </small>
            <Button type="submit" disabled={busy}>
              Apply reporting settings
            </Button>
          </form>
        )}
      </div>
    </section>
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

function snapshotConnection(ready, data) {
  return data.maintenance?.locked
    ? "Maintenance lock active"
    : ready
      ? "Controller and relay connected"
      : "Waiting for a compatible controller";
}
function Calibration({ data, canOperate, review, busy, perform, endpoint }) {
  const section = useRef(null);
  const [reference, setReference] = useState("");
  const [selected, setSelected] = useState("");
  const [inputError, setInputError] = useState("");
  const { session, profile, gateway, versions = [] } = data;
  const activeVersion = data.activeVersion || profile?.session;
  const running = session?.status === "running";
  const { advanced } = useApp();
  useEffect(() => {
    if (!running || !session.supervisionUntil || !data.ownsCalibration) return;
    const timer = setInterval(() => {
      if (!document.hidden && section.current?.closest("details")?.open)
        api.post(endpoint + "/supervise", {sessionId: session.id}, {timeout: 8000})
          .catch(e => setInputError(errorMessage(e)));
    }, 12000);
    return () => clearInterval(timer);
  }, [running, !!session?.supervisionUntil, data.ownsCalibration, session?.id, endpoint]);
  const [method, setMethod] = useState("guided"),
    [sampleSeconds, setSamples] = useState(60),
    [settle, setSettle] = useState(5);
  const [conversion, setConversion] = useState("reference"),
    [hardwareScale, setHardwareScale] = useState({});
  const physical =
    !!data.capabilities?.physical && !!data.capabilities?.canSwitch;
  const mode = physical ? method : "observed";
  const ready =
    !data.maintenance?.locked &&
    gateway.online &&
    (physical || (gateway.mode === "TEST" && gateway.output === "DISABLED"));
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
    const affected = (data.bulbs || [])
      .map((b) => b.bulb_name + " (" + b.bulb_code + ")")
      .join(", ");
    const prompt = physical
      ? "Start " +
        mode +
        " physical calibration on " +
        affected +
        "? Three OFF/ON cycles end with ON."
      : review
        ? "Start three OFF/ON cycles using the virtual bench load?"
        : "Begin CT-only calibration with an independently switched bench load? Observe each OFF and ON condition.";
    if (!window.confirm(prompt)) return;
    let scale;
    if (conversion === "profile") scale = { method: "profile", version };
    if (conversion === "hardware") {
      const keys = [
        "ctRatio",
        "burdenOhms",
        "voltsPerCount",
        "gain",
        "correction",
      ];
      if (
        keys.some((k) => !(Number(hardwareScale[k]) > 0)) ||
        !window.confirm(
          "Confirm these instrument parameters were verified for this exact sensor and ADC channel.",
        )
      ) {
        setInputError("Enter and verify every sensor parameter.");
        return;
      }
      scale = {
        method: "hardware",
        verified: true,
        ...Object.fromEntries(keys.map((k) => [k, Number(hardwareScale[k])])),
      };
    }
    perform("start", {
      mode,
      reviewProfile: true,
      ...(review && method === "virtual-auto" ? { reviewAuto: true } : {}),
      reference: scale ? null : amps,
      scale,
      confirmBench: true,
      ...(physical
        ? {
            groupVersion: data.group.version,
            confirmAffected: true,
            confirmAutomatic: method === "automatic" ? true : undefined,
            sampleSeconds: Number(sampleSeconds),
            stabilizationSeconds: Number(settle),
          }
        : {}),
    });
  }
  function collect() {
    const state = session.expect;
    if (session.mode === "guided") {
      perform("collect", {});
      return;
    }
    const message = review
      ? "Set the virtual load " + state + " and collect its waveform?"
      : "Confirm that you independently switched and observed the load " +
        state +
        ". Keep it there until capture completes.";
    if (window.confirm(message))
      perform("collect", { confirmObserved: true, observedState: state });
  }
  return (
    <section className="panel gateway-section" ref={section}>
      <div className="panel-heading">
        <div>
          <h2>CT calibration</h2>
          <p>
            Three OFF/ON cycles · {data.group?.name || "Independent bench load"}
          </p>
        </div>
        <span className="wattage-pill">
          {session?.status ||
            (profile ? "Profile saved" : "Awaiting calibration")}
        </span>
      </div>
      <div className="gateway-section-body">
        <p className="gateway-help">
          {snapshotConnection(ready, data)} · {(data.bulbs || []).length}{" "}
          connected lights · {quantity(data.group?.installed_watts, 0, "W")}
        </p>
        {!advanced && <CircuitGuide focus="Current sensor" />}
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
            : session?.status === "review"
              ? "Three OFF/ON cycles completed."
              : session?.status === "complete"
                ? "All six captures completed. The calibration profile is saved."
                : profile
                  ? "A saved calibration profile is active."
                  : "No active calibration profile."}
        </p>
        {session?.status === "review" && (
          <div className="notice calibration-review">
            <strong>Six captures passed. Review your result.</strong>
            <p>
              OFF and ON were distinct in all three cycles.{" "}
              {session.candidate?.referenceAmps
                ? "Reference current: " +
                  session.candidate.referenceAmps +
                  " A."
                : "This profile detects ON and OFF in relative units."}
            </p>
            {advanced && (
              <p>
                OFF threshold {number(session.candidate?.offThreshold, 2)} · ON
                threshold {number(session.candidate?.onThreshold, 2)} ADC
                counts.
              </p>
            )}
            {canOperate && (
              <div className="gateway-actions">
                <Button
                  disabled={busy}
                  onClick={() => perform("accept", { sessionId: session.id })}
                >
                  Save calibration profile
                </Button>
                <Button
                  disabled={busy}
                  variant="secondary"
                  onClick={() => perform("discard", { sessionId: session.id })}
                >
                  Discard result
                </Button>
              </div>
            )}
          </div>
        )}
        {session?.message && (
          <p role="status" className="gateway-info">
            {session.message}
          </p>
        )}
        {canOperate && (
          <>
            <p className="gateway-help">
              {review
                ? "Choose guided captures or let the simulator run three cycles. The virtual load supplies the readings."
                : "Independently switch the bench load and confirm each requested state. Keep it stable until the capture completes."}
            </p>
            {review && (
              <label className="gateway-field">
                Simulation method
                <select
                  value={method}
                  disabled={running}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  <option value="guided">Guide me through six captures</option>
                  <option value="virtual-auto">
                    Run all three simulated cycles
                  </option>
                </select>
              </label>
            )}
            {physical && (
              <label className="gateway-field">
                Switching method
                <select
                  disabled={running}
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  <option value="guided">Guide me through each switch</option>
                  <option disabled={!data.automaticAllowed} value="automatic">
                    Automatic · three physical cycles
                  </option>
                </select>
              </label>
            )}
            {physical && advanced && (
              <div className="gateway-actions">
                <label>
                  Sampling seconds
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={sampleSeconds}
                    onChange={(e) => setSamples(e.target.value)}
                  />
                </label>
                <label>
                  Settling seconds
                  <input
                    type="number"
                    min={2}
                    max={60}
                    value={settle}
                    onChange={(e) => setSettle(e.target.value)}
                  />
                </label>
              </div>
            )}
            {advanced && (
              <label className="gateway-field">
                Current conversion
                <select
                  disabled={running}
                  value={conversion}
                  onChange={(e) => setConversion(e.target.value)}
                >
                  <option value="reference">
                    Reference meter or relative detection
                  </option>
                  <option disabled={!version} value="profile">
                    Use selected saved channel profile
                  </option>
                  <option value="hardware">
                    Verified instrumentation parameters
                  </option>
                </select>
              </label>
            )}
            {advanced && conversion === "hardware" && (
              <div className="gateway-steps">
                {Object.entries({
                  ctRatio: "CT primary / secondary ratio",
                  burdenOhms: "Burden resistance (Ω)",
                  voltsPerCount: "ADC volts per count",
                  gain: "Signal conditioning gain",
                  correction: "Sensor correction factor",
                }).map(([key, label]) => (
                  <label className="gateway-field" key={key}>
                    {label}
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={hardwareScale[key] || ""}
                      onChange={(e) =>
                        setHardwareScale({
                          ...hardwareScale,
                          [key]: e.target.value,
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            )}
            <label className="gateway-field">
              Measured reference current (A, optional)
              <input
                type="number"
                step="any"
                min="0"
                placeholder="Meter reading"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                disabled={busy || running || conversion !== "reference"}
              />
            </label>
            <div className="gateway-actions">
              {!running && session?.status !== "review" && (
                <Button onClick={start} disabled={busy || !ready}>
                  Start calibration
                </Button>
              )}
              {running &&
                session.mode === "guided" &&
                gateway.output !== session.expect && (
                  <Button
                    disabled={busy || !ready || gateway.pending}
                    onClick={() =>
                      perform("relay", {
                        state: session.expect,
                        calibrationStep: true,
                        expectedMode: "LIVE",
                        groupVersion: data.group.version,
                        confirmAffected: true,
                      })
                    }
                  >
                    Turn {session.expect} for calibration
                  </Button>
                )}
              {running &&
                !session.reviewAuto &&
                (session.mode === "observed" ||
                  (session.mode === "guided" &&
                    gateway.output === session.expect)) && (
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
                {data.maintenance?.locked
                  ? "Calibration is on hold while the maintenance lock is active."
                  : "Waiting for a fresh gateway heartbeat in the selected calibration mode."}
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
          {advanced && profile?.statistics && (
            <dl className="gateway-definitions">
              <div>
                <dt>Calibration quality</dt>
                <dd>{profile.statistics.quality}</dd>
              </div>
              <div>
                <dt>Mean OFF / ON RMS</dt>
                <dd>
                  {quantity(profile.statistics.meanOff, 2, "counts")} /{" "}
                  {quantity(profile.statistics.meanOn, 2, "counts")}
                </dd>
              </div>
              <div>
                <dt>Separation between bands</dt>
                <dd>{quantity(profile.statistics.separation, 2, "counts")}</dd>
              </div>
              <div>
                <dt>Current conversion</dt>
                <dd>
                  {profile.amperesPerCount > 0
                    ? quantity(profile.amperesPerCount, 6, "A/count")
                    : "Relative load detection"}
                </dd>
              </div>
            </dl>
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
                      perform("restore", { version, expectedActiveVersion: data.activeVersion ?? null, groupVersion: data.group?.version });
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

function History({ endpoint }) {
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
  const { device, relay, ct } = useParams();
  const { config } = useApp();
  const { search, hash } = useLocation();
  if (!relay || !ct) {
    const channels = config?.stage2_channels?.filter(c => c.device === device) || [];
    const alias = config?.stage2_legacy_channel;
    const target = alias?.device === device ? channels.find(c => c.relay === alias.relay && c.ct === alias.ct) : null;
    if (target || channels.length === 1) {
      const {relay, ct} = target || channels[0];
      return <Navigate replace to={"/gateways/" + [device,relay,ct].map(encodeURIComponent).join("/") + search + hash} />;
    }
    return <Navigate replace to={"/controllers?controller=" + encodeURIComponent(device)} />;
  }
  const endpoint = "/stage2/channels/" + [device, relay, ct].map(encodeURIComponent).join("/");
  return <ChannelGateway key={endpoint} {...{ device, relay, ct, endpoint }} />;
}
function ChannelGateway({ device, relay, ct, endpoint }) {
  const { config, advanced, refresh, t } = useApp();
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
  const { gateway, rows, energy, capabilities } = data;
  const current = rows[0],
    location = division.data?.location;
  const unavailable = busy || overview.loading || !!overview.error;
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
  crumbs.push({ name: device });
  return (
    <div className="gateway-page">
      <Breadcrumbs items={crumbs} />
      <PageHeading
        title={advanced ? "Gateway & CT" : "Controller and current sensor"}
        subtitle={
          (bulb?.bulb_name || device) + " · " + [device, relay, ct].join(" / ")
        }
      >
        <Button variant="secondary" onClick={refresh}>
          <RefreshCw size={15} />
          Refresh
        </Button>
      </PageHeading>
      <RelayControl endpoint={endpoint} name={data.group?.name || bulb?.bulb_name}>
        {data.group?.id ? <Link className="button secondary" to={"/calibration?group=" + data.group.id}>{t("Calibrate Light")}</Link>
          : <CalibrationWizardButton endpoint={endpoint} bulb={bulb} location={division.data?.division_name} />}
      </RelayControl>
      {review && (
        <div className="notice">
          <Radio size={17} />
          <span>
            <strong>Local simulation.</strong> The switch operates a virtual lamp. Current and energy readings are simulated.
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
    <CircuitLoad load={data.load} />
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
              ? "Using the active current calibration"
              : data.profile?.referenceAmps == null
                ? "No measured reference current saved"
                : "Awaiting a valid calibrated capture"
          }
        />
        {advanced && <Stat
          label="Waveform RMS"
          icon={Activity}
          value={quantity(current?.rms, 2, "counts")}
          detail="DC offset removed"
        />}
      </div>
      {advanced && (
        <div className="gateway-grid">
          <SignalChart
            samples={data.raw?.samples}
            sampleRate={data.raw?.sampleRateHz}
          />
          <SignalChart trend rows={rows} />
        </div>
      )}
      {advanced && <details className="panel fleet-pick">
        <summary>Controller hardware and communication</summary>
        <dl className="gateway-details">
          <div><dt>Controller / relay / current sensor</dt><dd>{device} / {relay} / {ct}</dd></div>
          <div><dt>Hardware configuration version</dt><dd>{data.group?.configuration_version ?? "Unreported"}</dd></div>
          <div><dt>Hardware capability source</dt><dd>{data.group?.capability_source || "Unreported"}</dd></div>
          <div><dt>Firmware-reported operating mode</dt><dd>{gateway?.mode || "Unreported"}</dd></div>
          <div><dt>Reported relay output</dt><dd>{gateway?.output || "Unreported"}</dd></div>
          <div><dt>Firebase communication</dt><dd>{gateway?.transportAvailable ? "Connected" : "Unavailable"}</dd></div>
          <div><dt>Firmware build and GPIO configuration</dt><dd>Verify with the controller’s board commissioning record. The heartbeat does not publish pin assignments or a build ID.</dd></div>
        </dl>
        <p>Check the settings on the controller’s verified firmware image before commissioning a physical relay. The local simulation keeps physical output disabled.</p>
      </details>}
      {advanced && (
        <CaptureSettings
          capture={data.capture}
          canOperate={capabilities?.canCalibrate}
          busy={unavailable}
          perform={perform}
        />
      )}
      {actionError && (
        <div role="alert" className="form-error">
          {actionError}
        </div>
      )}
      <div className={"gateway-grid gateway-control-grid" + (advanced ? "" : " gateway-simple-grid")}>
        {advanced && <details className="panel"><summary>Advanced calibration settings</summary><Calibration
          data={data}
          endpoint={endpoint}
          canOperate={capabilities?.canCalibrate}
          review={review}
          busy={unavailable}
          perform={perform}
        /></details>}
        <div className="gateway-stack">
          <section className="panel gateway-section">
            <div className="panel-heading">
              <div>
                <h2>Relay channel</h2>
                <p>
                  {relay} · {gateway.mode || "Unknown mode"}
                </p>
              </div>
              <Radio size={18} />
            </div>
            <div className="gateway-section-body">
              <details><summary>Advanced Details</summary><dl className="gateway-details">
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
              </dl></details>
              {data.maintenance?.locked && (
                <p role="status">
                  Maintenance lock active · {data.maintenance.reason}
                </p>
              )}
              {data.bulbs?.length > 0 && (
                <details>
                  <summary>{data.bulbs.length} connected lights</summary>
                  <ul>
                    {data.bulbs.map((b) => (
                      <li key={b.id}>
                        {b.bulb_name} · {b.bulb_code} · {b.wattage} W
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {data.load && (
                <dl className="gateway-details">
                  <div>
                    <dt>Healthy group current</dt>
                    <dd>{quantity(data.load.healthyAmps, 3, "A")}</dd>
                  </div>
                  <div>
                    <dt>Expected current</dt>
                    <dd>{quantity(data.load.expectedAmps, 3, "A")}</dd>
                  </div>
                  <div>
                    <dt>Monitored load</dt>
                    <dd>{data.bulbs?.length === 1 ? "One light" : "Combined current for this circuit"}</dd>
                  </div>
                  {advanced && (
                    <>
                      <div>
                        <dt>Current deviation</dt>
                        <dd>{quantity(data.load.deviation, 3, "A")}</dd>
                      </div>
                    </>
                  )}
                </dl>
              )}
              {data.load?.count > 1 && (
                <p className="gateway-help">
                  One sensor measures this whole group. Estimated counts apply
                  to comparable lights with a calibrated baseline.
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
                      ? currency(energy.cost, 2)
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
      <section id="electrical-history">
        <ElectricalHistory
          deviceId={[device, relay, ct].join("-")}
          endpoint={endpoint}
        />
      </section>
      <details><summary>Advanced reading history</summary><History endpoint={endpoint} /></details>
    </div>
  );
}
