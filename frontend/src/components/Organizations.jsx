import { useState } from "react";
import toast from "react-hot-toast";
import { useApp, useQuery } from "../context";
import { api, errorMessage } from "../api";
export default function Organizations() {
  const { refresh } = useApp(),
    groups = useQuery("/workspace/organizations"),
    sites = useQuery("/workspace/locations");
  const [chosen, setChosen] = useState(""),
    [name, setName] = useState(""),
    [site, setSite] = useState(""),
    [target, setTarget] = useState(""),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(null),
    [previous, setPrevious] = useState(null),
    [confirmDelete, setConfirmDelete] = useState(false);
  const orgs = groups.data?.organizations || [],
    places = sites.data?.locations || [],
    org = orgs.find((o) => o.id === +chosen),
    place = places.find((s) => s.id === +site);
  async function save(fn, text) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      refresh();
      toast.success(text);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel org-settings">
      <summary>Organizations and locations</summary>
      <p>
        Group sites in your workspace. Account permissions apply across this
        workspace.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(async () => {
            if (org)
              await api.put("/workspace/organizations/" + org.id, {
                name,
                revision,
              });
            else await api.post("/workspace/organizations", { name });
            setName("");
            setChosen("");
            setConfirmDelete(false);
          }, "Organization saved.");
        }}
      >
        <label>
          Organization
          <select
            aria-label="Organization to edit"
            value={chosen}
            onChange={(e) => {
              const selected = orgs.find((o) => o.id === +e.target.value);
              setChosen(e.target.value);
              setName(selected?.name || "");
              setRevision(selected?.revision || null);
              setConfirmDelete(false);
            }}
          >
            <option value="">Create organization</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Organization name
          <input
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button className="button secondary" disabled={busy || !name.trim()}>
          Save organization
        </button>
      </form>
      {org && !places.some((p) => p.organization_id === org.id) && (
        <div>
          {confirmDelete ? (
            <>
              <p>Remove {org.name} from the organization list?</p>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>{" "}
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  save(async () => {
                    await api.delete("/workspace/organizations/" + org.id, {
                      data: { revision },
                    });
                    setChosen("");
                    setName("");
                    setConfirmDelete(false);
                  }, "Empty organization removed.")
                }
              >
                Confirm removal
              </button>
            </>
          ) : (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              Remove empty organization
            </button>
          )}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (place)
            save(async () => {
              await api.put(
                "/workspace/locations/" + place.id + "/organization",
                {
                  organization: target ? +target : null,
                  previous,
                },
              );
              setPrevious(target ? +target : null);
            }, "Location assignment saved.");
        }}
      >
        <label>
          Location to assign
          <select
            required
            aria-label="Location to assign"
            value={site}
            onChange={(e) => {
              setSite(e.target.value);
              setPrevious(
                places.find((x) => x.id === +e.target.value)?.organization_id ??
                  null,
              );
              setTarget(
                String(
                  places.find((x) => x.id === +e.target.value)
                    ?.organization_id || "",
                ),
              );
            }}
          >
            <option value="">Select location</option>
            {places.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Assign to
          <select
            aria-label="Assigned organization"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">Unassigned</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <button className="button secondary" disabled={!place || busy}>
          Save location assignment
        </button>
      </form>
      {orgs.map((o) => (
        <p key={o.id}>
          <strong>{o.name}</strong> ·{" "}
          {places
            .filter((p) => p.organization_id === o.id)
            .map((p) => p.name)
            .join(", ") || "No locations assigned"}
        </p>
      ))}
      {(groups.error || sites.error) && (
        <p role="alert">{groups.error || sites.error}</p>
      )}
    </details>
  );
}
