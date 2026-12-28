import { useState } from "react";
import { Link } from "react-router-dom";
import { useApp, useQuery } from "../context";
import { api, errorMessage } from "../api";
import { Button } from "./UI";
export const pinHref = (p) =>
  p.kind === "pole"
    ? "/bulbs/" + p.id + "/overview"
    : "/controllers?" +
      new URLSearchParams({
        controller: p.device_id,
        ...(p.relay_key ? { relay: p.relay_key } : {}),
      });
export default function EquipmentPins({ pins, selected, choose }) {
  const { t, user, refresh, selectedLocation } = useApp(),
    [kind, setKind] = useState("controller"),
    [text, setText] = useState(""),
    [id, setId] = useState(""),
    [open, toggle] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const catalog = useQuery(open && kind !== "pole" ? "/equipment" : null);
  const bulbs = useQuery(open && kind === "pole" ? "/equipment/bulbs" : null, {
    limit: 25,
    search: text,
    location_id: selectedLocation || undefined,
  });
  const groups = (catalog.data?.groups || []).filter(
    (r) => !selectedLocation || r.location_id === Number(selectedLocation),
  );
  const options =
    kind === "pole"
      ? (bulbs.data?.rows || []).map((b) => ({
          id: b.id,
          name: b.bulb_code + " · " + b.bulb_name,
        }))
      : kind === "circuit"
        ? groups.map((g) => ({
            id: g.id,
            name: [g.device_id, g.relay_key, g.name].join(" · "),
          }))
        : (catalog.data?.controllers || [])
            .filter(
              (c) =>
                !selectedLocation ||
                groups.some((g) => g.controller_id === c.id),
            )
            .map((c) => ({
              id: c.id,
              name: [c.display_id || c.device_id, c.name].join(" · "),
            }));
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api.put("/field/pins/" + kind + "/" + id, {
        latitude: Number(form.get("latitude")),
        longitude: Number(form.get("longitude")),
      });
      toggle(false);
      refresh();
    } catch (x) {
      setError(errorMessage(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="field-work-item">
      <div className="field-actions">
        <h3>{t("Equipment pins")}</h3>
        {user.permissions?.includes("controllers.manage") && (
          <Button variant="secondary" onClick={() => toggle(!open)}>
            {t(open ? "Cancel" : "Set equipment position")}
          </Button>
        )}
      </div>
      {selected && (
        <p>
          <Link to={pinHref(selected)}>{selected.name}</Link> ·{" "}
          {t(selected.kind)} · {t(selected.status)}{" "}
          <button onClick={() => choose(null)}>{t("Close")}</button>
        </p>
      )}
      {open && (
        <form className="field-form" onSubmit={save}>
          <label>
            {t("Equipment")}
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setText("");
                setId("");
              }}
            >
              {["controller", "circuit", "pole"].map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Search")}
            <input
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setId("");
              }}
            />
          </label>
          <label>
            {t("Choose equipment")}
            <select required value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">{t("Choose equipment")}</option>
              {options
                .filter(
                  (o) =>
                    o.name.toLowerCase().includes(text.toLowerCase()) ||
                    kind === "pole",
                )
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </select>
          </label>
          {["latitude", "longitude"].map((k, i) => (
            <label key={k}>
              {t(i ? "Longitude" : "Latitude")}
              <input
                required
                type="number"
                step="any"
                min={i ? -180 : -90}
                max={i ? 180 : 90}
                name={k}
              />
            </label>
          ))}
          <Button disabled={!id || busy}>{t("Save position")}</Button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {!pins.length && !open && (
        <p>{t("Add a position to see equipment on the map.")}</p>
      )}
    </div>
  );
}
