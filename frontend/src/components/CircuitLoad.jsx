import "./electrical-report.css";

import { useApp } from "../context";
import { stamp } from "../api";

export default function CircuitLoad({ load }) {
  const { t, language } = useApp();
  if (!load) return null;
  const n = (v, unit = "", digits = 3) =>
    v == null
      ? "—"
      : Number(v).toLocaleString(language + "-IN", {
          maximumFractionDigits: digits,
        }) + unit;
  const power = load.power || {};
  const sourceNames = {
    configured: "Configured",
    "simulated-meter": "Simulated meter",
    "verified-meter": "Meter reading",
    estimated: "Estimated",
  };
  return (
    <section className="panel circuit-load-report">
      <h2>{t("Circuit readings")}</h2>
      <dl>
        <div>
          <dt>{t("Measured group current")}</dt>
          <dd>{n(load.actualAmps, " A")}</dd>
        </div>
        <div>
          <dt>{t("Estimated reference current per bulb")}</dt>
          <dd>{n(load.calibratedAverage, " A")}</dd>
        </div>
        <div>
          <dt>{t("Installed lights")}</dt>
          <dd>{n(load.count)}</dd>
        </div>
        {load.estimatedOperating != null && (
          <>
            <div>
              <dt>{t("Estimated working lights")}</dt>
              <dd>{n(load.estimatedOperating)}</dd>
            </div>
            <div>
              <dt>{t("Possible failed lights")}</dt>
              <dd>{n(load.estimatedFailed)}</dd>
            </div>
          </>
        )}
        {load.reductionPercent != null && (
          <div>
            <dt>{t("Current reduction")}</dt>
            <dd>{n(load.reductionPercent, "%", 1)}</dd>
          </div>
        )}
      </dl>
      {load.confidence && <p>{t(load.confidence)}</p>}
      <details>
        <summary>{t("Voltage and power")}</summary>
        <dl>
          <div>
            <dt>{t("Supply voltage")}</dt>
            <dd>
              {n(power.volts, " V", 1)}{" "}
              {power.volts != null && t(sourceNames[power.voltageSource])}
            </dd>
          </div>
          {power.voltageAt && (
            <div>
              <dt>{t("Voltage recorded")}</dt>
              <dd>{stamp(power.voltageAt)}</dd>
            </div>
          )}
          {power.manualVolts != null && (
            <div>
              <dt>{t("Manually measured voltage")}</dt>
              <dd>
                {n(power.manualVolts, " V", 1)} · {stamp(power.manualVoltageAt)}
              </dd>
            </div>
          )}
          <div>
            <dt>{t("Power factor")}</dt>
            <dd>
              {n(power.factor)}{" "}
              {power.factor != null && t(sourceNames[power.factorSource])}
            </dd>
          </div>
          <div>
            <dt>{t("Apparent power")}</dt>
            <dd>{n(power.apparentVA, " VA", 1)}</dd>
          </div>
          <div>
            <dt>{t("Active power")}</dt>
            <dd>
              {n(power.activeWatts, " W", 1)}{" "}
              {power.powerSource && t(sourceNames[power.powerSource])}
            </dd>
          </div>
        </dl>
      </details>
    </section>
  );
}
