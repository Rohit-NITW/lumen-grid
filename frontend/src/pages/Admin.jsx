import { useState } from "react";
import {
  ShieldCheck,
  UserRoundCheck,
  UserRoundX,
  Clock3,
  Check,
  X,
  History,
} from "lucide-react";
import toast from "react-hot-toast";
import { useApp, useQuery } from "../context";
import { api, errorMessage, stamp, number } from "../api";
import {
  PageHeading,
  QueryState,
  Button,
  Modal,
  Status,
  Empty,
  Pagination,
} from "../components/UI";
export default function Admin() {
  const [tab, setTab] = useState("PENDING"),
    [page, setPage] = useState(1),
    [decision, setDecision] = useState(null),
    [remarks, setRemarks] = useState(""),
    [busy, setBusy] = useState(false);
  const { refresh } = useApp();
  const pending = useQuery("/admin/requests", { limit: 1 }, { poll: true }),
    approved = useQuery("/admin/users", { status: "APPROVED", limit: 1 }),
    rejected = useQuery("/admin/users", { status: "REJECTED", limit: 1 });
  const history = tab === "history",
    query = useQuery(
      history ? "/admin/history" : "/admin/users",
      { ...(history ? {} : { status: tab }), page, limit: 10 },
      { poll: true },
    );
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.put(`/admin/users/${decision.user.id}/${decision.action}`, {
        remarks,
      });
      toast.success(
        `Registration ${decision.action === "approve" ? "approved" : "rejected"}`,
      );
      setDecision(null);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        eyebrow="ACCESS MANAGEMENT"
        title="User approvals"
        subtitle="Review registration requests and manage access to your workspace."
      >
        <span className="admin-badge">
          <ShieldCheck size={17} />
          Administrator
        </span>
      </PageHeading>
      <div className="admin-metrics">
        {[
          {
            name: "Pending review",
            data: pending,
            icon: Clock3,
            color: "amber",
          },
          {
            name: "Approved users",
            data: approved,
            icon: UserRoundCheck,
            color: "green",
          },
          {
            name: "Rejected requests",
            data: rejected,
            icon: UserRoundX,
            color: "violet",
          },
        ].map((m) => (
          <div className="admin-metric panel" key={m.name}>
            <span className={`metric-icon ${m.color}`}>
              <m.icon size={21} />
            </span>
            <div>
              <span>{m.name}</span>
              <strong>
                {m.data.error
                  ? "—"
                  : m.data.data
                    ? number(m.data.data.pagination.total)
                    : "…"}
              </strong>
            </div>
          </div>
        ))}
      </div>
      <section className="panel admin-table">
        <div className="tabs" role="tablist" aria-label="Registration status">
          {[
            ["PENDING", "Pending requests"],
            ["APPROVED", "Approved"],
            ["REJECTED", "Rejected"],
            ["history", "Approval history"],
          ].map(([value, label]) => (
            <button
              key={value}
              role="tab"
              aria-selected={tab === value}
              className={tab === value ? "active" : ""}
              onClick={() => {
                setTab(value);
                setPage(1);
              }}
            >
              {value === "history" && <History size={15} />} {label}
            </button>
          ))}
        </div>
        <QueryState query={query}>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {history ? (
                    <>
                      <th>Applicant</th>
                      <th>Decision</th>
                      <th>Administrator</th>
                      <th>Remarks</th>
                      <th>Reviewed at</th>
                    </>
                  ) : (
                    <>
                      <th>Applicant</th>
                      <th>Designation</th>
                      <th>Contact number</th>
                      <th>Registered</th>
                      <th>Status</th>
                      {tab === "PENDING" && <th>Review</th>}
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {query.data?.data.map((row) =>
                  history ? (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.applicant?.full_name}</strong>
                        <small className="block-muted">
                          {row.applicant?.email}
                        </small>
                      </td>
                      <td>
                        <Status value={row.action} />
                      </td>
                      <td>{row.administrator?.full_name}</td>
                      <td className="remarks-cell">{row.remarks || "—"}</td>
                      <td className="timestamp">{stamp(row.action_date)}</td>
                    </tr>
                  ) : (
                    <tr key={row.id}>
                      <td>
                        <div className="applicant">
                          <span className="avatar small">
                            {row.full_name
                              .split(" ")
                              .map((s) => s[0])
                              .slice(0, 2)
                              .join("")}
                          </span>
                          <div>
                            <strong>{row.full_name}</strong>
                            <small className="block-muted">{row.email}</small>
                          </div>
                        </div>
                      </td>
                      <td>{row.designation}</td>
                      <td>{row.contact_number}</td>
                      <td className="timestamp">{stamp(row.created_at)}</td>
                      <td>
                        <Status value={row.approval_status} />
                      </td>
                      {tab === "PENDING" && (
                        <td>
                          <div className="decision-actions">
                            <Button
                              variant="accept"
                              onClick={() => {
                                setRemarks("");
                                setDecision({ user: row, action: "approve" });
                              }}
                            >
                              <Check size={15} />
                              Accept
                            </Button>
                            <Button
                              variant="reject"
                              onClick={() => {
                                setRemarks("");
                                setDecision({ user: row, action: "reject" });
                              }}
                            >
                              <X size={15} />
                              Reject
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
          {query.data && !query.data.data.length && (
            <Empty
              title={
                tab === "PENDING" ? "You’re all caught up" : "No records yet"
              }
              text={
                tab === "PENDING"
                  ? "New registration requests will appear here for review."
                  : "Records will appear as requests are reviewed."
              }
            />
          )}
          <Pagination meta={query.data?.pagination} onPage={setPage} />
        </QueryState>
      </section>
      <div className="monitoring-note">
        <ShieldCheck size={16} />
        Every approval decision is recorded with the administrator and
        timestamp.
      </div>
      {decision && (
        <Modal
          title={`${decision.action === "approve" ? "Approve" : "Reject"} registration`}
          onClose={() => {
            if (!busy) setDecision(null);
          }}
        >
          <form onSubmit={submit}>
            <p className="modal-description">
              {decision.action === "approve"
                ? "Grant monitoring access to"
                : "Reject the registration request from"}{" "}
              <strong>{decision.user.full_name}</strong> ({decision.user.email}
              ).
            </p>
            <label>
              Remarks <span className="optional">(optional)</span>
              <textarea
                maxLength={1000}
                rows={3}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Add a note to the approval history…"
              />
            </label>
            <div className="modal-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setDecision(null)}
              >
                Cancel
              </Button>
              <Button
                variant={decision.action === "approve" ? "primary" : "danger"}
                disabled={busy}
              >
                {busy
                  ? "Saving…"
                  : decision.action === "approve"
                    ? "Approve access"
                    : "Reject request"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
