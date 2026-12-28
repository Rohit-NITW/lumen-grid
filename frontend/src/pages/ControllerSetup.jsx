import { useState } from "react";
import { Button, Modal } from "../components/UI";
import { Field } from "./EquipmentForms";
import { useApp } from "../context";
import { api, errorMessage } from "../api";

export default function ControllerSetup({
  catalog,
  controller,
  initialLocation,
  done,
  onClose,
}) {
  const { t } = useApp();
  const division = catalog.divisions.find(
    (d) => d.id === controller?.division_id,
  );
  const [site, setSite] = useState(
    String(division?.location_id || initialLocation || ""),
  );
  const [div, setDiv] = useState(String(division?.id || ""));
  const [device, setDevice] = useState(controller?.device_id || "");
  const [model, setModel] = useState(controller?.hardware_model || "");
  const [relays, setRelays] = useState(
    String(controller?.supported_relay_count ?? ""),
  );
  const [sensors, setSensors] = useState(
    String(controller?.supported_ct_count ?? ""),
  );
  const [verified, verify] = useState(false),
    [busy, wait] = useState(false),
    [message, show] = useState("");
  async function check() {
    if (!device.trim()) return;
    wait(true);
    try {
      const { data } = await api.get("/equipment/probe", {
        params: { device_id: device.trim() },
      });
      const caps = data.capabilities || data;
      if (Array.isArray(caps.relayKeys) && Array.isArray(caps.ctKeys)) {
        setRelays(String(caps.relayKeys.length));
        setSensors(String(caps.ctKeys.length));
        setModel(caps.hardwareModel || model);
      }
      show(
        data.message ||
          (data.online
            ? "Controller connected."
            : "No fresh controller report."),
      );
    } catch (e) {
      show(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const changed =
      relays !== String(controller?.supported_relay_count ?? "") ||
      sensors !== String(controller?.supported_ct_count ?? "");
    const body = {
      name: values.get("name"),
      division_id: Number(div),
      hardware_model: model,
      description: values.get("description") || "",
      kind: values.get("kind"),
      communication: values.get("communication"),
    };
    const label = String(values.get("display_id") || "").trim();
    if (label) body.display_id=label;
    if (controller) body.record_revision=controller.record_revision;
    if (controller && Number(div)!==controller.division_id && !window.confirm(t("Move this controller and its connected lights to the selected division?"))) return;
    if (changed) {
      if (!verified || relays === "" || sensors === "") {
        show(
          "Confirm both channel counts against a verified hardware record, or leave both blank.",
        );
        return;
      }
      Object.assign(body, {
        supported_relay_count: Number(relays),
        supported_ct_count: Number(sensors),
        capabilities_verified: true,
      });
    }
    wait(true);
    try {
      if (controller)
        await api.patch("/equipment/controllers/" + controller.id, body);
      else
        await api.post("/equipment/controllers", {
          ...body,
          device_id: device.trim(),
        });
      done(t("Controller saved"), device.trim());
    } catch (e) {
      show(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={t(controller ? "Edit controller" : "Add controller")}
      onClose={busy ? () => {} : onClose}
      wide
    >
      <form className="eq-form" onSubmit={submit}>
        <div className="fleet-fields">
          <Field title={t("Location")}>
            <select
              required
              value={site}
              onChange={(e) => {
                setSite(e.target.value);
                setDiv("");
              }}
            >
              <option value="">{t("Select location")}</option>
              {catalog.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.location_name}
                </option>
              ))}
            </select>
          </Field>
          <Field title={t("Division")}>
            <select
              required
              disabled={!site}
              value={div}
              onChange={(e) => setDiv(e.target.value)}
            >
              <option value="">{t("Select division")}</option>
              {catalog.divisions
                .filter((d) => String(d.location_id) === site)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.division_name}
                  </option>
                ))}
            </select>
          </Field>
          <Field
            title={t(controller ? "Permanent hardware ID" : "Controller ID")}
            required
            pattern="[A-Za-z0-9_\-]+"
            maxLength={64}
            readOnly={!!controller}
            value={device}
            onChange={(e) => {
              setDevice(e.target.value);
              setRelays("");
              setSensors("");
              verify(false);
              show("");
            }}
          />
          <Field title={t("Display ID")} name="display_id" maxLength={64} required={!!controller}
            defaultValue={controller?.display_id || ""} placeholder={device || t("Controller ID")} />
          <Field
            title={t("Controller name")}
            name="name"
            required
            maxLength={100}
            defaultValue={controller?.name}
          />
          <Field
            title={t("Hardware model")}
            maxLength={100}
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
          <Field
            title={t("Description")}
            name="description"
            defaultValue={controller?.description}
          />
        </div>
        <details>
          <summary>
            {t("Lighting layout")} / {t("Communication")}
          </summary>
          <div className="fleet-fields">
            <Field title={t("Lighting layout")}>
              <select name="kind" defaultValue={controller?.kind || "Street"}>
                {["Street", "High-mast", "Building", "Other"].map((x) => (
                  <option key={x} value={x}>
                    {t(x)}
                  </option>
                ))}
              </select>
            </Field>
            <Field title={t("Communication")}>
              <select
                name="communication"
                defaultValue={controller?.communication || "Unreported"}
              >
                {["Unreported", "4G", "Wi-Fi", "Ethernet"].map((x) => (
                  <option key={x} value={x}>
                    {t(x)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </details>
        <Button
          type="button"
          variant="secondary"
          disabled={busy || !device.trim()}
          onClick={check}
        >
          {t("Check connection")}
        </Button>
        <div className="fleet-fields">
          <Field
            title={t("Supported relays")}
            type="number"
            min="0"
            step="1"
            value={relays}
            onChange={(e) => setRelays(e.target.value)}
          />
          <Field
            title={t("Supported current sensors")}
            type="number"
            min="0"
            step="1"
            value={sensors}
            onChange={(e) => setSensors(e.target.value)}
          />
        </div>
        <p>{t("Leave unknown counts empty until the hardware is verified.")}</p>
        <label className="fleet-check">
          <input
            type="checkbox"
            checked={verified}
            onChange={(e) => verify(e.target.checked)}
          />
          {t(
            "I verified these channel counts against the controller hardware.",
          )}
        </label>
        {message && <p role="status">{t(message)}</p>}
        <footer>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={busy}
          >
            {t("Cancel")}
          </Button>
          <Button disabled={busy}>{t("Save controller")}</Button>
        </footer>
      </form>
    </Modal>
  );
}
export function Sensors({ catalog, controller, done, onClose }) {
  const { t } = useApp();
  const sensors =
    catalog.sensors?.filter((s) => s.controller_id === controller.id) || [];
  const [err, show] = useState(""),
    [busy, wait] = useState(false);
  return (
    <Modal
      title={t("Current sensors") + " · " + controller.device_id}
      onClose={onClose}
    >
      {sensors.map((s) => (
        <form
          key={s.id}
          className="fleet-line"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = new FormData(e.currentTarget).get("name");
            wait(true);
            try {
              await api.patch("/equipment/sensors/" + s.id, { name });
              done(t("Sensor name saved."), controller.device_id);
            } catch (x) {
              show(errorMessage(x));
            } finally {
              wait(false);
            }
          }}
        >
          <Field title={s.ct_key} name="name" required defaultValue={s.name} />
          <Button disabled={busy}>{t("Save")}</Button>
        </form>
      ))}
      {!sensors.length && (
        <p>
          {t(
            "No verified current sensors. Check the controller hardware record.",
          )}
        </p>
      )}
      <p>{t("Use Edit on a relay card to assign its current sensor.")}</p>
      {err && <p role="alert">{t(err)}</p>}
    </Modal>
  );
}
