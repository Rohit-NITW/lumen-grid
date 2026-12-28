import EquipmentPins from "../components/EquipmentPins";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Link } from "react-router-dom";
import { useApp, useQuery } from "../context";
import { api, errorMessage } from "../api";
import toast from "react-hot-toast";
const colors = {
  Maintenance: "#a75215",
  Fault: "#ad2c35",
  Offline: "#584f63",
  "Override pending": "#966215",
  "Active override ON": "#8735aa",
  "Active override OFF": "#50207d",
  "Mixed automation": "#3c6082",
  "Scheduled OFF": "#21419b",
  "Scheduled ON": "#16767a",
  "Schedule pending": "#886329",
  "Mixed load": "#3965a4",
  "Load ON": "#09835b",
  "Load OFF": "#67778a",
  Unknown: "#64728a", Online:"#00845b", "Position only":"#64728a",
};
const loadText = (c) => (c.load === "MIXED" ? "Mixed" : (c.load ?? "Unknown"));
function controlText(c) {
  return [
    c.relay,
    c.status,
    c.overrideKind,
    c.status === "Override pending" ? c.requestedState : null,
    c.mode,
  ]
    .filter(Boolean)
    .join(" · ");
}
export default function SiteMap() {
  const { selectedLocation, user, refresh, t } = useApp(),
    area = useRef(null);
  const list = useQuery(
    "/workspace/map",
    { location: selectedLocation || undefined },
    { poll: true },
  );
  const pins=useQuery("/field/pins",{location_id:selectedLocation||undefined});
  const [selectedPin,choosePin]=useState(null);
  const sites = useQuery("/workspace/locations");
  const [tiles, setTiles] = useState(false),
    [site, setSite] = useState(""),
    [lat, setLat] = useState(""),
    [lng, setLng] = useState(""),
    [saving, setSaving] = useState(false);
  const place = site || selectedLocation || "";
  const [choice, setChoice] = useState(null);
  useEffect(() => {
    if (!area.current) return;
    const map = L.map(area.current, { scrollWheelZoom: false }).setView(
      [21, 78],
      4,
    );
    if (tiles)
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        referrerPolicy: "origin",
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
    const points = (list.data?.markers || []).filter(
        (x) => x.latitude != null && x.longitude != null,
      ),
      by = new Map();
    for (const p of points) {
      const key = [p.latitude, p.longitude].join(",");
      by.set(key, [...(by.get(key) || []), p]);
    }
    for (const group of by.values()) {
      const first = group[0],
        pos = [first.latitude, first.longitude];
      const state =
        Object.keys(colors).find((status) =>
          group.some((p) => p.status === status),
        ) || "Unknown";
      const label = document.createElement("span");
      label.textContent =
        first.location +
        " · " +
        state +
        " · " +
        group.length +
        " controller(s) · Sensed load " +
        [...new Set(group.map(loadText))].join(" / ") +
        (group.some((g) => (g.controls || []).some((r) => r.mode === "TEST"))
          ? " · TEST plan present"
          : "");
      L.circleMarker(pos, {
        radius: 10,
        color: colors[state],
        fillColor: colors[state],
        fillOpacity: 0.9,
      })
        .addTo(map)
        .bindTooltip(label)
        .on("click", () =>
          setChoice([first.latitude, first.longitude].join(",")),
        );
    }
    const extra=pins.data?.markers || [];
    for(const p of extra){
      const label=document.createElement("span");label.textContent=[p.name,t(p.kind),t(p.status)].join(" · ");
      L.circleMarker([p.latitude,p.longitude],{radius:p.kind==="pole"?5:8,color:colors[p.status]||colors.Unknown,fillColor:p.kind==="pole"?"#fff":colors[p.status]||colors.Unknown,fillOpacity:1}).addTo(map).bindTooltip(label).on("click",()=>choosePin(p));
    }
    if (points.length+extra.length)
      map.fitBounds(
        L.latLngBounds([...points,...extra].map((p) => [p.latitude, p.longitude])).pad(0.2),
        { maxZoom: 15 },
      );
    return () => map.remove();
  }, [list.data, pins.data, tiles,t("Position only")]);
  useEffect(() => {setChoice(null);choosePin(null);}, [selectedLocation]);
  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.put("/workspace/locations/" + place + "/marker", {
        latitude: Number(lat),
        longitude: Number(lng),
      });
      refresh();
      toast.success("Map pin saved.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="panel map-panel">
      <div className="panel-heading">
        <div>
          <h2>{t("Map")}</h2>
          <p>Controller locations · select a pin for its lighting groups.</p>
        </div>
        <label>
          <input
            type="checkbox"
            checked={tiles}
            onChange={(e) => setTiles(e.target.checked)}
          />{" "}
          Show OpenStreetMap streets
        </label>
      </div>
      <p>
        Scheduled and active override markers show the program acknowledged by
        the gateway. Sensed load comes from the latest CT readings.
      </p>
      <div className="location-map" ref={area} />
      <EquipmentPins pins={pins.data?.markers||[]} selected={selectedPin} choose={choosePin}/>
      {list.error && <p role="alert">{list.error}</p>}
      <div className="map-directory">
        {(list.data?.markers || [])
          .filter(
            (c) => !choice || [c.latitude, c.longitude].join(",") === choice,
          )
          .map((c) => (
            <Link
              style={{ display: "grid", gap: 2 }}
              key={c.device_id + "-" + c.location_id}
              to={"/equipment?controller=" + encodeURIComponent(c.device_id)}
            >
              <strong>
                <span aria-hidden="true" style={{ color: colors[c.status] }}>
                  ●{" "}
                </span>
                {c.name} · {c.status}
              </strong>
              <span>
                {c.location} · {c.relays} groups · Sensed load {loadText(c)}
              </span>
              {(c.controls || [])
                .filter((r) => r.status)
                .map((r) => (
                  <small key={r.relay}>{controlText(r)}</small>
                ))}
              {c.latitude == null ? " · Pin needed" : ""}
            </Link>
          ))}
        {choice && (
          <button onClick={() => setChoice(null)}>All controllers</button>
        )}
      </div>
      {user.permissions?.includes("controllers.manage") && (
        <details>
          <summary>Set a location pin</summary>
          <form onSubmit={save} className="report-filters">
            <label>
              Location
              <select
                required
                value={place}
                onChange={(e) => setSite(e.target.value)}
              >
                <option value="">Choose location</option>
                {sites.data?.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Latitude
              <input
                type="number"
                step="any"
                min="-90"
                max="90"
                value={lat}
                required
                onChange={(e) => setLat(e.target.value)}
              />
            </label>
            <label>
              Longitude
              <input
                type="number"
                step="any"
                min="-180"
                max="180"
                required
                value={lng}
                onChange={(e) => setLng(e.target.value)}
              />
            </label>
            <button disabled={saving} className="button primary">
              Save pin
            </button>
          </form>
        </details>
      )}
    </section>
  );
}
