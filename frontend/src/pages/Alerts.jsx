import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {gatewayLink} from "../channel";
import { useApp, useQuery } from "../context";
import { api, errorMessage, stamp, number } from "../api";
import { Button, PageHeading, QueryState } from "../components/UI";
import "./gateway.css";

export default function Alerts() {
  const { user, refresh, selectedLocation, config } = useApp(),
    [search] = useSearchParams();
  const [tab, setTab] = useState(
      search.get("tab") === "maintenance" ? "maintenance" : ["active","acknowledged","resolved","all"].includes(search.get("status")) ? search.get("status") : "active",
    ),
    [page, setPage] = useState(1),
    [edit, setEdit] = useState(null),
    [note, setNote] = useState(""),
    [tech, setTech] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const location = selectedLocation || undefined;
  const alerts = useQuery(
    tab === "maintenance" ? null : "/alerts",
    {
      status: tab,
      page,
      location_id: location,
      group_id: search.get("group_id") || undefined, day:search.get("day") || undefined,
    },
    { poll: 10000 },
  );
  const maintenance = useQuery(
    tab === "maintenance" ? "/alerts/maintenance" : null,
    { location_id: location },
    { poll: 10000 },
  );
  const permits = (k) =>
    user?.permissions?.includes(k) ?? user?.role === "MODERATOR";
  async function run(fn) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      setEdit(null);
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="gateway-page">
      <PageHeading
        title="Alerts"
        subtitle="Review current problems, recovered equipment and maintenance work."
      />
      <div className="gateway-actions" aria-label="Alert filters">
        <Link className="button secondary" to="/maintenance">Maintenance tickets</Link>
        {["active", "acknowledged", "resolved", "all", "maintenance"].map(
          (key) => (
            <Button
              key={key}
              variant={tab === key ? "primary" : "secondary"}
              onClick={() => {
                setTab(key);
                setPage(1);
                setError("");
              }}
            >
              {key[0].toUpperCase() + key.slice(1)}
            </Button>
          ),
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {tab !== "maintenance" ? (
        <QueryState query={alerts}>
          {!alerts.data?.data.length && (
            <section className="panel gateway-empty">
              No matching alerts.
            </section>
          )}
          {alerts.data?.data.map((a) => (
            <article key={a.id} className="panel gateway-section">
              <div className="panel-heading">
                <div>
                  <h2>{a.message}</h2>
                  <p>
                    {a.location_name} / {a.group_name} · {a.device_id} /{" "}
                    {a.relay_key} / {a.ct_key || "No CT"}
                  </p>
                </div>
                <span className="wattage-pill">
                  {a.recovered_at
                    ? "Recovered"
                    : a.acknowledged_at
                      ? "Acknowledged"
                      : a.priority}
                </span>
              </div>
              <div className="gateway-section-body">
                <p>
                  {a.details.cause}. {a.details.action}
                </p>
                <p className="gateway-help">
                  Started {stamp(a.opened_at)} · Last seen {stamp(a.last_at)} ·
                  Duration{" "}
                  {Math.max(
                    0,
                    Math.round(
                      ((a.recovered_at
                        ? new Date(a.recovered_at)
                        : Date.now()) -
                        new Date(a.opened_at)) /
                        1000,
                    ),
                  )}{" "}
                  s
                </p>
                <p className="gateway-help">
                  Expected {number(a.details.load?.expectedAmps, 3)} A ·
                  Observed {number(a.details.load?.actualAmps, 3)} A · Deviation{" "}
                  {number(a.details.load?.deviation, 3)} A
                </p>
                <div className="gateway-actions">
                  {gatewayLink(a,config) && (
                    <Link
                      className="button secondary"
                      to={
                        gatewayLink(a,config) + "?at=" +
                        Date.parse(a.opened_at) +
                        "#electrical-history"
                      }
                    >
                      View graph at alert
                    </Link>
                  )}
                  {!a.recovered_at &&
                    !a.acknowledged_at &&
                    permits("alerts") && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          run(() =>
                            api.post("/alerts/" + a.id + "/acknowledge", {}),
                          )
                        }
                      >
                        Acknowledge
                      </Button>
                    )}
                  {permits("maintenance") && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setTab("maintenance");
                        setEdit(a.group_id);
                        setNote("");
                        setTech("");
                      }}
                    >
                      Assign maintenance
                    </Button>
                  )}
                </div>
              </div>
            </article>
          ))}
          {alerts.data?.total > 50 && (
            <div className="gateway-actions">
              <Button disabled={page < 2} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span>Page {page}</span>
              <Button
                disabled={page * 50 >= alerts.data.total}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </QueryState>
      ) : (
        <QueryState query={maintenance}>
          <section className="notice">
            The maintenance lock blocks new ON requests. Confirm controller
            acknowledgement and arrange physical isolation with a qualified
            technician before work.
          </section>
          {maintenance.data?.data
            .filter(
              (m) =>
                !search.get("group_id") ||
                String(m.group_id) === search.get("group_id"),
            )
            .map((m) => (
              <section className="panel gateway-section" key={m.group_id}>
                <div className="panel-heading">
                  <div>
                    <h2>{m.group_name}</h2>
                    <p>
                      {m.location_name} · {m.device_id} / {m.relay_key}
                    </p>
                  </div>
                  <strong>
                    {m.locked ? "Maintenance lock active" : "Available"}
                  </strong>
                </div>
                <div className="gateway-section-body">
                  {m.confirmation && (
                    <p role="status">
                      {m.confirmation} · Last request {stamp(m.last_try)} · Last
                      receipt {stamp(m.lastReceipt)}
                    </p>
                  )}
                  {m.reason && (
                    <p>
                      {m.reason} · {m.technician || "Unassigned"} ·{" "}
                      {stamp(m.changed_at)}
                    </p>
                  )}
                  {edit === m.group_id && permits("maintenance") ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        run(() =>
                          api.put(
                            "/alerts/maintenance/" +
                              m.device_id +
                              "/" +
                              m.relay_key,
                            {
                              locked: !m.locked,
                              reason: note,
                              technician: tech,
                            },
                          ),
                        );
                      }}
                    >
                      <label className="gateway-field">
                        Technician
                        <input
                          value={tech}
                          onChange={(e) => setTech(e.target.value)}
                          maxLength={100}
                        />
                      </label>
                      <label className="gateway-field">
                        Maintenance or repair notes
                        <input
                          required
                          minLength={2}
                          maxLength={500}
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                        />
                      </label>
                      <div className="gateway-actions">
                        <Button disabled={busy}>
                          {m.locked ? "Release lock and save" : "Lock and save"}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setEdit(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : (
                    permits("maintenance") && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setEdit(m.group_id);
                          setNote("");
                          setTech(m.technician || "");
                        }}
                      >
                        {m.locked
                          ? "Release maintenance lock"
                          : "Assign maintenance"}
                      </Button>
                    )
                  )}
                </div>
              </section>
            ))}
          <section className="panel gateway-section">
            <div className="panel-heading">
              <h2>Service history</h2>
            </div>
            <div className="gateway-section-body">
              {maintenance.data?.history.length
                ? maintenance.data.history
                    .filter(
                      (r) =>
                        !search.get("group_id") ||
                        String(r.group_id) === search.get("group_id"),
                    )
                    .map((r, i) => (
                      <p key={i}>
                        {stamp(r.recorded_at)} · {r.group_name} ·{" "}
                        {r.locked ? "Locked" : "Released"} ·{" "}
                        {r.technician || "Unassigned"} · {r.reason}
                      </p>
                    ))
                : "No service entries."}
            </div>
          </section>
        </QueryState>
      )}
    </div>
  );
}
