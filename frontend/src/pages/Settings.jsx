import { useState } from "react";
import { UserRound, ShieldCheck, Pencil, Zap, Clock3 } from "lucide-react";
import { useApp, useQuery } from "../context";
import { currency, stamp } from "../api";
import {
  PageHeading,
  QueryState,
  Button,
  RateEditor,
  Pagination,
  Status,
} from "../components/UI";
export default function Settings() {
  const { user, config } = useApp(),
    [editing, setEditing] = useState(false),
    [page, setPage] = useState(1);
  const rate = useQuery("/electricity/rate"),
    history = useQuery(
      user.role === "ADMIN" ? "/electricity/rate-history" : null,
      { page, limit: 8 },
    );
  return (
    <>
      <PageHeading
        eyebrow="WORKSPACE PREFERENCES"
        title="Settings"
        subtitle="Your account details and electricity cost configuration."
      />
      <div className="settings-grid">
        <section className="panel settings-panel">
          <div className="panel-heading">
            <div>
              <h2>
                <UserRound size={19} />
                Your profile
              </h2>
              <p>Account information</p>
            </div>
            <Status value={user.approval_status} />
          </div>
          <dl className="profile-details">
            {[
              ["Full name", user.full_name],
              ["Email address", user.email],
              ["Designation", user.designation],
              ["Contact number", user.contact_number],
              [
                "Role",
                user.role === "ADMIN" ? "Administrator" : "Monitoring user",
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="panel settings-panel">
          <div className="panel-heading">
            <div>
              <h2>
                <Zap size={19} />
                Electricity tariff
              </h2>
              <p>Current rate applied throughout the workspace</p>
            </div>
          </div>
          <QueryState query={rate}>
            {rate.data && (
              <div className="settings-tariff">
                <strong>
                  {currency(rate.data.unit_cost)}
                  <small> / kWh</small>
                </strong>
                <p>Effective from {stamp(rate.data.effective_from)}</p>
                {user.role === "ADMIN" ? (
                  <Button variant="secondary" onClick={() => setEditing(true)}>
                    <Pencil size={15} />
                    Edit unit cost
                  </Button>
                ) : (
                  <span className="helper">
                    <ShieldCheck size={15} />
                    Managed by your administrator
                  </span>
                )}
              </div>
            )}
          </QueryState>
          <div className="settings-note">
            Costs are estimates at the current configured rate. Historical rate
            changes are retained for audit.
          </div>
        </section>
      </div>
      {user.role === "ADMIN" && (
        <section className="panel rate-history">
          <div className="panel-heading">
            <div>
              <h2>Rate history</h2>
              <p>
                Every tariff change, with its administrator and effective date
              </p>
            </div>
            <Clock3 size={19} />
          </div>
          <QueryState query={history}>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Unit cost</th>
                    <th>Effective from</th>
                    <th>Updated by</th>
                    <th>Recorded at</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data?.data.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{currency(r.unit_cost)} / kWh</strong>
                      </td>
                      <td>{stamp(r.effective_from)}</td>
                      <td>{r.administrator?.full_name}</td>
                      <td>{stamp(r.updated_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={history.data?.pagination} onPage={setPage} />
          </QueryState>
        </section>
      )}
      <div className="settings-bottom">
        <h3>Monitoring preferences</h3>
        <p>
          Readings refresh every 30 seconds while the page is visible. Reporting
          timezone: India Standard Time (IST). Currency: Indian rupee (INR).
        </p>
        {config?.demo && (
          <p className="helper">
            This is a demo workspace with sample records. Connect provisioned
            controllers to begin collecting hardware measurements.
          </p>
        )}
      </div>
      {editing && (
        <RateEditor rate={rate.data} onClose={() => setEditing(false)} />
      )}
    </>
  );
}
