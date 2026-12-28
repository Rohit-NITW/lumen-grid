import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Zap,
  X,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertCircle,
  Search,
  Check,
  CalendarDays,
  Pencil,
  MapPin,
  Lightbulb,
  IndianRupee,
  Activity,
  ChevronDown,
} from "lucide-react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { useApp, useQuery } from "../context";
import {
  api,
  currency,
  number,
  errorMessage,
  presetRange,
  shortDate,
} from "../api";
export function Brand({ light = false }) {
  return (
    <div className={`brand ${light ? "light" : ""}`}>
      <span className="brand-icon">
        <Zap size={23} fill="currentColor" strokeWidth={1.5} />
      </span>
      <span>
        Candela <span className="brand-weight">Technologies</span>
        <small>LIGHTING INTELLIGENCE</small>
      </span>
    </div>
  );
}
export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}) {
  return (
    <button className={`button ${variant} ${className}`} {...props}>
      {children}
    </button>
  );
}
export function Status({ value }) {
  if (!value || value === "UNKNOWN")
    return <span aria-label="No reported status">-</span>;
  return (
    <span className={`status ${String(value).toLowerCase()}`}>
      <i />
      {value === "ON"
        ? "On"
        : value === "OFF"
          ? "Off"
          : value === "PENDING"
            ? "Pending"
            : value === "APPROVED"
              ? "Approved"
              : value === "REJECTED"
                ? "Rejected"
                : "Unknown"}
    </span>
  );
}
export function Loader({ text = "Loading your workspace…" }) {
  return (
    <div className="loader" role="status">
      <RefreshCw className="spin" size={25} />
      <span>{text}</span>
    </div>
  );
}
export function Empty({
  title = "No records to display",
  text = "Try a different filter or date range.",
}) {
  return (
    <div className="empty">
      <Search size={32} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
export function QueryState({ query, children }) {
  const { refresh } = useApp();
  if (query.loading) return <Loader />;
  if (query.error)
    return (
      <div className="error-panel" role="alert">
        <AlertCircle />
        <h3>We couldn’t load this view</h3>
        <p>{query.error}</p>
        <Button variant="secondary" onClick={refresh}>
          Try again
        </Button>
      </div>
    );
  return children;
}
export function Modal({ title, children, onClose, wide = false }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prior = document.activeElement;
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    (
      ref.current?.querySelector("input, textarea, select") || ref.current
    )?.focus();
    const key = (e) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") {
        const items = [
          ...ref.current.querySelectorAll(
            'button:not(:disabled), input:not(:disabled), select, textarea, a[href], [tabindex="0"]',
          ),
        ];
        if (!items.length) return;
        const first = items[0],
          last = items.at(-1);
        if (
          e.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === ref.current)
        ) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = old;
      document.removeEventListener("keydown", key);
      prior?.focus();
    };
  }, []);
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`modal ${wide ? "wide" : ""}`}
      >
        <div className="modal-heading">
          <h2>{title}</h2>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </section>
    </div>,
    document.body,
  );
}
export function Pagination({ meta, onPage }) {
  if (!meta) return null;
  return (
    <div className="pagination">
      <span>
        {meta.total === 0
          ? "0 records"
          : `${(meta.page - 1) * meta.limit + 1}–${Math.min(meta.page * meta.limit, meta.total)} of ${number(meta.total)} records`}
      </span>
      <div>
        <button
          className="icon-button"
          aria-label="Previous page"
          disabled={meta.page <= 1}
          onClick={() => onPage(meta.page - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <span>
          Page {meta.page} of {meta.pages}
        </span>
        <button
          className="icon-button"
          aria-label="Next page"
          disabled={meta.page >= meta.pages}
          onClick={() => onPage(meta.page + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}
export function PageHeading({ eyebrow, title, subtitle, children }) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {children && <div className="heading-actions">{children}</div>}
    </div>
  );
}
export function Breadcrumbs({ items }) {
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      <Link to="/">Overview</Link>
      {items.map((item, i) => (
        <span key={i}>
          <ChevronRight size={14} />
          {item.href ? (
            <Link to={item.href}>{item.name}</Link>
          ) : (
            <span aria-current="page">{item.name}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
export function Filters() {
  const { period, setPeriod, range, setRange } = useApp();
  const [custom, setCustom] = useState(false),
    [draft, setDraft] = useState(range);
  return (
    <div className="filter-toolbar">
      <div className="segmented" aria-label="Date range">
        {[
          ["1", "Today"],
          ["7", "Last 7 days"],
          ["30", "Last 30 days"],
        ].map(([v, l]) => (
          <button
            key={v}
            className={period === v ? "active" : ""}
            onClick={() => {
              setPeriod(v);
              setRange(presetRange(Number(v)));
            }}
          >
            {l}
          </button>
        ))}
        <button
          className={period === "custom" ? "active" : ""}
          onClick={() => {
            setDraft(range);
            setCustom(true);
          }}
        >
          Custom
          <ChevronDown size={13} />
        </button>
      </div>
      <div className="date-label">
        <CalendarDays size={15} />
        {shortDate(range.from)} – {shortDate(range.to)}
        <span>IST</span>
      </div>
      {custom && (
        <Modal title="Choose a date range" onClose={() => setCustom(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                draft.from > draft.to ||
                (new Date(draft.to) - new Date(draft.from)) / 86400000 >= 366
              )
                return toast.error(
                  "Choose an ordered range of up to 366 days.",
                );
              setRange(draft);
              setPeriod("custom");
              setCustom(false);
            }}
          >
            <div className="field-grid">
              <label>
                From
                <input
                  required
                  type="date"
                  value={draft.from}
                  onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                />
              </label>
              <label>
                To
                <input
                  required
                  type="date"
                  value={draft.to}
                  onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                />
              </label>
            </div>
            <p className="helper">
              All reporting dates use India Standard Time (IST).
            </p>
            <div className="modal-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCustom(false)}
              >
                Cancel
              </Button>
              <Button>Apply dates</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
export function RateEditor({ rate, onClose }) {
  const [value, setValue] = useState(String(rate?.unit_cost ?? "")),
    [saving, setSaving] = useState(false);
  const { refresh } = useApp();
  return (
    <Modal title="Edit electricity unit cost" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          try {
            await api.put("/electricity/rate", { unit_cost: Number(value) });
            toast.success("Electricity rate updated");
            refresh();
            onClose();
          } catch (e) {
            toast.error(errorMessage(e));
          } finally {
            setSaving(false);
          }
        }}
      >
        <p className="modal-description">
          Legacy bulb estimates use the current rate. Circuit reports retain the rate recorded for each interval.
          Previous rates remain in the audit history.
        </p>
        <label>
          Cost per kWh (₹)
          <input
            autoFocus
            required
            type="number"
            min="0"
            max="10000"
            step="0.0001"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <div className="notice">
          <IndianRupee size={17} />
          Consumption × unit cost = electricity cost
        </div>
        <div className="modal-actions">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button disabled={saving}>{saving ? "Saving…" : "Save rate"}</Button>
        </div>
      </form>
    </Modal>
  );
}
export function RateBar({ rate }) {
  const { user, config } = useApp();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className="rate-bar">
        <div>
          <span className="rate-icon">
            <Zap size={16} />
          </span>
          <span>
            Electricity unit cost{" "}
            <strong>
              {currency(rate?.unit_cost)}
              <small> / kWh</small>
            </strong>
          </span>
          {user.permissions?.includes("tariff") && (
            <button className="text-button" onClick={() => setEditing(true)}>
              <Pencil size={13} />
              Edit
            </button>
          )}
        </div>
        <span className="rate-note">
          {config?.stage2_enabled
            ? "Circuit reports use the rate recorded for each interval"
            : "Costs use the current tariff"}
        </span>
      </div>
      {editing && <RateEditor rate={rate} onClose={() => setEditing(false)} />}
    </>
  );
}
export function Metrics({ summary: s }) {
  if (!s) return null;
  const metrics = [
    {
      label: "Energy consumed",
      value: number(s.units_consumed, 2),
      unit: "kWh",
      icon: Zap,
      note: "Includes rated-power estimates",
      tone: "blue",
    },
    {
      label: "Electricity cost",
      value: currency(s.total_cost),
      icon: IndianRupee,
      note: `At ${currency(s.rate?.unit_cost)} / kWh`,
      tone: "violet",
    },
    {
      label: "Total light points",
      value: number(s.total_bulbs),
      unit: "bulbs",
      icon: Lightbulb,
      note: `${number(s.total_divisions)} divisions monitored`,
      tone: "amber",
    },
    {
      label: "Currently on",
      value: number(s.bulbs_on),
      unit: "bulbs",
      icon: Activity,
      note: `${number(s.bulbs_off)} off${s.bulbs_unknown ? ` · ${s.bulbs_unknown} unknown` : ""}`,
      tone: "green",
    },
  ];
  return (
    <div className="metrics">
      {metrics.map((m) => (
        <div className="metric" key={m.label}>
          <div className="metric-head">
            <span>{m.label}</span>
            <span className={`metric-icon ${m.tone}`}>
              <m.icon size={18} />
            </span>
          </div>
          <div className="metric-value">
            {m.value}
            <small>{m.unit}</small>
          </div>
          <div className="metric-foot">
            <span className={`tiny-line ${m.tone}`} />
            {m.note}
          </div>
        </div>
      ))}
    </div>
  );
}
export function SectionHeading({ title, subtitle, children }) {
  return (
    <div className="section-heading">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}
