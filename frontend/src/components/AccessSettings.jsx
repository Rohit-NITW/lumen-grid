import { useState } from "react";
import { useApp, useQuery } from "../context";
import { api, errorMessage } from "../api";
import { roleNames } from "../locale";
import { Pagination } from "./UI";
import toast from "react-hot-toast";
const names = {
  monitor: "View reports",
  switch: "Operate relays",
  calibration: "Calibrate sensors",
  schedules: "Change schedules",
  alerts: "Acknowledge alerts",
  maintenance: "Manage maintenance",
  "inventory.add": "Add bulbs",
  "inventory.edit": "Edit and move bulbs",
  "inventory.archive": "Archive and restore",
  "inventory.purge": "Permanent removal",
  "inventory.bulk": "Bulk changes",
  "controllers.manage": "Manage controllers",
  "users.manage": "Manage accounts",
  tariff: "Set tariff",
};
export default function AccessSettings() {
  const { user, refresh } = useApp(),
    [page, setPage] = useState(1),
    [editing, setEditing] = useState(null),
    [role, setRole] = useState("VIEWER"),
    [site,setSite]=useState(""),
    [denied, setDenied] = useState([]),
    [busy, setBusy] = useState(false);
  const accounts = useQuery("/admin/users", {
      status: "APPROVED",
      limit: 10,
      page,
    }),
    spec = useQuery("/admin/roles");
  const sites=useQuery("/workspace/locations");
  async function save() {
    setBusy(true);
    try {
      await api.put("/admin/users/" + editing.id + "/access", { role, denied, ...(role==="LOCATION_ADMIN"?{location_id:Number(site)}:{}) });
      setEditing(null);
      refresh();
      toast.success("Permissions saved.");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel settings-fold">
      <summary>Accounts and permissions</summary>
      {accounts.error && <p role="alert">{accounts.error}</p>}
      {editing ? (
        <div>
          <h3>{editing.full_name}</h3>
          <label>
            Role{" "}
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {spec.data?.roles.map((x) => (
                <option value={x} key={x}>
                  {roleNames[x]}
                </option>
              ))}
            </select>
          </label>
          {role==="LOCATION_ADMIN" && <label>Assigned location <select value={site} onChange={e=>setSite(e.target.value)}><option value="">Choose location</option>{sites.data?.locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
          <p>
            Roles set the available actions. Tick an action below to block it
            for this person.
          </p>
          <div className="permission-grid">
            {spec.data?.permissions
              .filter((k) => k !== "monitor")
              .map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={denied.includes(k)}
                    onChange={(e) =>
                      setDenied(
                        e.target.checked
                          ? [...denied, k]
                          : denied.filter((p) => p !== k),
                      )
                    }
                  />{" "}
                  {names[k] || k}
                </label>
              ))}
          </div>
          <button className="button primary" disabled={busy || (role==="LOCATION_ADMIN"&&!site)} onClick={save}>
            Save access
          </button>{" "}
          <button className="button secondary" onClick={() => setEditing(null)}>
            Cancel
          </button>
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Access</th>
                </tr>
              </thead>
              <tbody>
                {accounts.data?.data.map((a) => (
                  <tr key={a.id}>
                    <td>
                      {a.full_name}
                      <small className="block-muted">{a.email}</small>
                    </td>
                    <td>
                      {
                        roleNames[
                          a.access_role ||
                            (a.role === "MODERATOR" ? "SUPER_ADMIN" : "VIEWER")
                        ]
                      }
                    </td>
                    <td>
                      {a.id === user.id || a.role === "MODERATOR" ? (
                        "Protected"
                      ) : (
                        <button
                          onClick={() => {
                            setEditing(a);
                            setSite(a.access_location_id || "");
                            setRole(a.access_role || "VIEWER");
                            setDenied(a.denied_permissions || []);
                          }}
                        >
                          Edit permissions
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination meta={accounts.data?.pagination} onPage={setPage} />
        </>
      )}
    </details>
  );
}
