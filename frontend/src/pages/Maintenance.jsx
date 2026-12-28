import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Wrench } from "lucide-react";
import { api, errorMessage, stamp, currency } from "../api";
import { useApp, useQuery } from "../context";
import { Button, Modal, PageHeading, QueryState } from "../components/UI";
const labels = {
  open: "Open",
  assigned: "Assigned",
  repairing: "Under repair",
  repaired: "Repaired",
  verified: "Verified",
  closed: "Closed",
};
const actions = {
  open: ["assign", "Assign technician"],
  assigned: ["start", "Start repair"],
  repairing: ["repair", "Mark repaired"],
  repaired: ["verify", "Verify operation"],
  verified: ["close", "Close ticket"],
};
function Ticket({ id, close }) {
  const { user, t, refresh } = useApp(),
    q = useQuery("/field/tickets/" + id);
  const [editing, edit] = useState(false),
    [pending, busy] = useState(false),
    [error, showError] = useState(""),
    [phase, setPhase] = useState("before");
  const item = q.data?.ticket,
    next = actions[item?.status],
    can = user.permissions?.includes("maintenance"),
    url = "/field/tickets/" + id;
  async function save(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    busy(true);
    showError("");
    try {
      const values = Object.fromEntries(
        [...f.entries()].filter(([, v]) => v !== ""),
      );
      if (values.cost !== undefined) values.cost = Number(values.cost);
      await api.post(url + "/action", {
        ...values,
        action: next[0],
        revision: item.revision,
      });
      edit(false);
      refresh();
    } catch (e) {
      showError(errorMessage(e));
    } finally {
      busy(false);
    }
  }
  async function upload(e) {
    const photo = e.target.files?.[0];
    e.target.value = "";
    if (!photo) return;
    if (photo.size > 2097152) {
      showError(t("Choose a photo up to 2 MB."));
      return;
    }
    busy(true);
    showError("");
    try {
      const image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(photo);
      });
      await api.post(url + "/photos", { phase, image });
      refresh();
    } catch (e) {
      showError(errorMessage(e));
    } finally {
      busy(false);
    }
  }
  return (
    <Modal title={t("Ticket") + " #" + id} onClose={close} wide>
      <QueryState query={q}>
        {item && (
          <>
            <h3>{t(item.message)}</h3>
            <p>
              {item.location_name} · {item.display_id || item.device_id} /{" "}
              {item.relay_key} · {item.circuit}
            </p>
            <dl className="gateway-details">
              {[
                ["Status", t(labels[item.status])],
                ["Detected", stamp(item.opened_at)],
                ["Technician", item.technician],
                ["Estimated affected lights", item.affected_estimate],
                ["Repair cost", item.cost == null ? null : currency(item.cost)],
                ["Replacement parts", item.components],
                ["Notes", item.notes],
                ["Verification", item.verification],
              ].map(([key, v]) => (
                <div key={key}>
                  <dt>{t(key)}</dt>
                  <dd>{v ?? "—"}</dd>
                </div>
              ))}
            </dl>
            <p>{t(item.suggested_action || "")}</p>
            {can &&
              next &&
              (editing ? (
                <form className="field-form" onSubmit={save}>
                  {next[0] === "assign" && (
                    <label>
                      {t("Technician")}
                      <input
                        required
                        maxLength={100}
                        name="technician"
                        defaultValue={item.technician || ""}
                      />
                    </label>
                  )}
                  {next[0] === "repair" && (
                    <>
                      <label>
                        {t("Repair cost")} (₹)
                        <input type="number" min="0" step=".01" name="cost" />
                      </label>
                      <label>
                        {t("Replacement parts")}
                        <input name="components" maxLength={2000} />
                      </label>
                    </>
                  )}
                  {next[0] === "verify" && (
                    <label>
                      {t("How did you check the repair?")}
                      <textarea required name="verification" maxLength={2000} />
                    </label>
                  )}
                  <label>
                    {t("Notes")}
                    <textarea name="notes" maxLength={2000} />
                  </label>
                  <div className="field-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={pending}
                      onClick={() => edit(false)}
                    >
                      {t("Cancel")}
                    </Button>
                    <Button disabled={pending}>
                      {t("Confirm")} · {t(next[1])}
                    </Button>
                  </div>
                </form>
              ) : (
                <Button onClick={() => edit(true)}>{t(next[1])}</Button>
              ))}
            <details>
              <summary>{t("Photos and work history")}</summary>
              {can && item.status !== "closed" && (
                <div className="field-form">
                  <label>
                    {t("Photo stage")}
                    <select
                      value={phase}
                      onChange={(e) => setPhase(e.target.value)}
                    >
                      <option value="before">{t("Before repair")}</option>
                      <option value="after">{t("After repair")}</option>
                    </select>
                  </label>
                  <label>
                    {t("Add a photo")}
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      disabled={pending}
                      onChange={upload}
                    />
                  </label>
                </div>
              )}
              <div className="field-actions">
                {q.data.photos.map((p) => (
                  <a
                    key={p.id}
                    target="_blank"
                    rel="noreferrer"
                    href={"/api" + url + "/photos/" + p.id}
                  >
                    <img
                      className="field-photo"
                      src={"/api" + url + "/photos/" + p.id}
                      alt={t(
                        p.phase === "before" ? "Before repair" : "After repair",
                      )}
                    />
                  </a>
                ))}
              </div>
              <ol className="field-job-history">
                <li>
                  {t("Detected")} · {stamp(item.opened_at)}
                </li>
                {q.data.events.map((e, i) => (
                  <li key={i}>
                    {stamp(e.recorded_at)} · {t(labels[e.status])} · {e.actor}{" "}
                    {e.details?.notes}
                  </li>
                ))}
              </ol>
            </details>
          </>
        )}
      </QueryState>
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
export default function Maintenance() {
  const { t, selectedLocation } = useApp(),
    [params, set] = useSearchParams(),
    status = params.get("status") || "pending",
    page = Number(params.get("page")) || 1,
    ticket = params.get("ticket");
  const q = useQuery(
    "/field/tickets",
    { location_id: selectedLocation || undefined, status, page },
    { poll: 30000 },
  );
  const update = (values) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(values))
      if (v) p.set(k, v);
      else p.delete(k);
    set(p);
  };
  return (
    <>
      <PageHeading
        title={t("Maintenance")}
        subtitle={t("Assign a repair, record the work, and check the lights.")}
      >
        <Link className="button secondary" to="/alerts?tab=maintenance">
          {t("Maintenance locks")}
        </Link>
      </PageHeading>
      <label className="field-actions">
        {t("Ticket status")}
        <select
          style={{ width: "auto" }}
          value={status}
          onChange={(e) => update({ status: e.target.value, page: 1 })}
        >
          {Object.entries({
            pending: "Pending maintenance",
            ...labels,
            all: "All",
          }).map(([k, l]) => (
            <option key={k} value={k}>
              {t(l)}
            </option>
          ))}
        </select>
      </label>
      <QueryState query={q}>
        {q.data && (
          <>
            {!q.data.total && (
              <p className="panel field-work-item">
                {t("No matching tickets")}
              </p>
            )}
            {q.data.rows.map((r) => (
              <article key={r.id} className="panel field-work-item">
                <small>
                  #{r.id} · {t(labels[r.status])} · {stamp(r.opened_at)}
                </small>
                <h2>{t(r.message)}</h2>
                <p>
                  {r.location_name} · {r.display_id || r.device_id} /{" "}
                  {r.relay_key} · {r.circuit}
                </p>
                <Button
                  variant="secondary"
                  onClick={() => update({ ticket: r.id })}
                >
                  <Wrench size={15} />
                  {t("Open ticket")}
                </Button>
              </article>
            ))}
            {q.data.total > 30 && (
              <div className="field-actions">
                <Button
                  disabled={page === 1}
                  onClick={() => update({ page: page - 1 })}
                >
                  {t("Previous")}
                </Button>
                <Button
                  disabled={page * 30 >= q.data.total}
                  onClick={() => update({ page: page + 1 })}
                >
                  {t("Next")}
                </Button>
              </div>
            )}
          </>
        )}
      </QueryState>
      {ticket && (
        <Ticket
          key={ticket}
          id={ticket}
          close={() => update({ ticket: null })}
        />
      )}
    </>
  );
}
