import "./history.css";
import { useApp } from "../context";

const primary = [
  ["live", "Live"],
  ["24h", "Last 24 hours"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["custom", "Custom"],
];

export function HistoryRange({ period, change, dates, setDates, extra }) {
  const { t }=useApp();
  return (
    <div className="history-range">
      <div className="history-periods" role="group" aria-label="Time period">
        {primary.map(([key, name]) => (
          <button
            type="button"
            key={key}
            aria-pressed={period === key}
            onClick={() => change(key)}
          >
            {t(name)}
          </button>
        ))}
        <select
          aria-label="More time periods"
          value={extra.some(([k]) => k === period) ? period : ""}
          onChange={(e) => change(e.target.value)}
        >
          <option value="" disabled>
            {t("More periods")}
          </option>
          {extra.map(([k, n]) => (
            <option key={k} value={k}>
              {t(n)}
            </option>
          ))}
        </select>
      </div>
      {period === "custom" && (
        <div className="report-filters">
          {["From", "Through"].map((name, idx) => (
            <label key={name}>
              {t(name)}
              <input
                type="date"
                value={dates[idx]}
                onChange={(e) =>
                  setDates(
                    dates.map((v, i) => (idx === i ? e.target.value : v)),
                  )
                }
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function CurrentCurves({ value, change }) {
  return (
    <fieldset className="history-curves">
      <legend>Additional current lines</legend>
      {[
        ["min", "Minimum"],
        ["max", "Maximum"],
        ["reference", "Reference"],
      ].map(([k, n]) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={!!value[k]}
            onChange={(e) => change({ ...value, [k]: e.target.checked })}
          />
          {n}
        </label>
      ))}
    </fieldset>
  );
}
