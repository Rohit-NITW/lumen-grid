import { useState } from "react";
import { useApp, useQuery } from "../context";
import { api, errorMessage, stamp } from "../api";
import { Button, Modal, QueryState } from "../components/UI";

export function ControllerHealth({ controller, close }) {
  const { t, advanced } = useApp();
  const view = useQuery(
    "/equipment/controllers/" + controller.id + "/health",
    {},
    { poll: 20000 },
  );
  const record = view.data,
    details = record?.latest?.details || {};
  const lastUpload = Math.max(
    0,
    ...(record?.channels || []).map((g) => Number(g.last_upload_at) || 0),
  );
  const stats = [
    ["Last connected", record?.last_connected && stamp(record.last_connected)],
    ["Last successful upload", lastUpload ? stamp(lastUpload) : null],
    ["Firmware version", details.firmwareVersion],
    ["Hardware model", controller.hardware_model],
    ["Hardware version", details.hardwareVersion],
    [
      "Uptime",
      Number.isFinite(details.uptimeSeconds)
        ? Math.floor(details.uptimeSeconds / 60) + " " + t("minutes")
        : null,
    ],
    [
      "Signal strength",
      Number.isFinite(details.signalDbm) ? details.signalDbm + " dBm" : null,
    ],
    ["Readings waiting to upload", record?.latest?.capture?.queued],
    ["Restart reason", details.resetReason],
    ["Watchdog resets", details.watchdogResets],
  ];
  return (
    <Modal title={t("Controller health")} onClose={close} wide>
      <QueryState query={view}>
        {record && (
          <div className="fleet-pick">
            <h3>
              {controller.display_id} · {controller.name}
            </h3>
            <p>
              {t(
                controller.disabled_at
                  ? "Controller disabled"
                  : record.online === true
                    ? "Online"
                    : record.online === false
                      ? "Offline"
                      : "Unconfirmed",
              )}
            </p>
            <dl className="gateway-details">
              {stats.slice(0, 5).map(([k, v]) => (
                <div key={k}>
                  <dt>{t(k)}</dt>
                  <dd>{v ?? t("Not reported")}</dd>
                </div>
              ))}
            </dl>
            {advanced && (
              <details>
                <summary>{t("Advanced Details")}</summary>
                <dl className="gateway-details">
                  {stats.slice(5).map(([k, v]) => (
                    <div key={k}>
                      <dt>{t(k)}</dt>
                      <dd>{v ?? t("Not reported")}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            <h3>{t("Relay channels")}</h3>
            {record.channels.map((g) => (
              <p key={g.id}>
                <strong>
                  {g.relay_key} · {g.name}
                </strong>
                <br />
                {g.ct_key || t("No sensor assigned")} ·{" "}
                {t(g.calibration_status)} · {t("Schedule")} ·{" "}
                {t(
                  !g.generation
                    ? "Manual"
                    : Number(g.receipt?.generation) === Number(g.generation)
                      ? "Received"
                      : "Waiting for controller",
                )}
                <br />
                {t("Last reading")} ·{" "}
                {g.last_reading_at
                  ? stamp(g.last_reading_at)
                  : t("Not reported")}
              </p>
            ))}
          </div>
        )}
      </QueryState>
    </Modal>
  );
}

const names = {
  bind: "Bind device",
  disable: "Disable controller",
  enable: "Enable controller",
  replace: "Replace controller",
  restore: "Restore controller",
  retry: "Retry connection",
};
export function LifecycleAction({ action, controller, catalog, done, close }) {
  const { t } = useApp(),
    [target, setTarget] = useState(""),
    [account, setAccount] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const replacement = catalog.controllers.find((c) => String(c.id) === target);
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/equipment/controllers/" + controller.id + "/lifecycle", {
        action,
        confirm: true,
        revision: controller.record_revision,
        ...(action === "replace"
          ? {
              replacement_id: replacement.id,
              replacement_revision: replacement.record_revision,
            }
          : {}),
        ...(action === "bind" && account.trim()
          ? { device_account: account.trim() }
          : {}),
      });
      done(
        "Controller updated",
        action === "replace" ? replacement.device_id : controller.device_id,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const copy = {
    bind: "Verify the hardware label and the device account supplied by the installer.",
    disable:
      "New requests will stop. An already stored offline schedule may continue until it expires.",
    enable:
      "This allows approved requests again. Check any active schedule first.",
    replace:
      "Active lights move to matching channels on the replacement. Both units are disabled for review. Calibrate the new unit before normal service.",
    restore:
      "Restore this record to the directory. It stays disabled until you enable it.",
    retry: "Try sending the saved device access change again.",
  };
  return (
    <Modal title={t(names[action])} onClose={busy ? () => {} : close}>
      <form className="eq-form" onSubmit={submit}>
        <p>
          <strong>
            {controller.display_id} · {controller.name}
          </strong>
          <br />
          {t(copy[action])}
        </p>
        {action === "bind" && (
          <label>
            {t("Device account ID (if newly provisioned)")}
            <input
              maxLength={128}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
          </label>
        )}
        {action === "replace" && (
          <label>
            {t("Replacement controller")}
            <select
              required
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">{t("Select controller")}</option>
              {catalog.controllers
                .filter(
                  (c) => c.id !== controller.id && c.is_bound && !c.replaced_by,
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.display_id} · {c.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {error && (
          <p role="alert" className="form-error">
            {t(error)}
          </p>
        )}
        <footer>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={close}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="submit"
            disabled={busy || (action === "replace" && !replacement)}
          >
            {t(names[action])}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
export function ControllerArchiveList({ close, restore }) {
  const { t } = useApp(),
    list = useQuery("/equipment/controllers/archived");
  return (
    <Modal title={t("Archived controllers")} onClose={close}>
      <QueryState query={list}>
        {list.data?.rows.length ? (
          list.data.rows.map((c) => (
            <div key={c.id} className="fleet-line">
              <strong>
                {c.display_id} · {c.name}
              </strong>
              <Button variant="secondary" onClick={() => restore(c)}>
                {t("Restore")}
              </Button>
            </div>
          ))
        ) : (
          <p>{t("No archived controllers")}</p>
        )}
      </QueryState>
    </Modal>
  );
}
