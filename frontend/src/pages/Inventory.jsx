import { useState } from "react";
import toast from "react-hot-toast";
import { api, errorMessage } from "../api";
import { useApp, useQuery } from "../context";
import { PageHeading, Button, QueryState } from "../components/UI";

export default function Inventory() {
  const catalog = useQuery("/admin/inventory");
  const { refresh } = useApp();
  const [kind, setKind] = useState("location");
  const [location, setLocation] = useState("");
  const [division, setDivision] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const divisions =
    catalog.data?.divisions.filter((d) => String(d.location_id) === location) ||
    [];

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = values.get("name").trim();
    const input =
      kind === "bulb"
        ? {
            bulb_name: name,
            bulb_code: values.get("code"),
            division_id: Number(division),
            wattage: Number(values.get("wattage")),
          }
        : { [kind + "_name"]: name, description: values.get("description") };
    if (kind === "division") input.location_id = Number(location);
    setSaving(true);
    setError("");
    try {
      const { data } = await api.post("/admin/inventory/" + kind + "s", input);
      form.reset();
      if (kind === "location") {
        setLocation(String(data.id));
        setDivision("");
      }
      if (kind === "division") setDivision(String(data.id));
      toast.success(
        kind === "bulb" ? `Added ${input.bulb_code}` : `Added ${name}`,
      );
      refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <PageHeading
        title="Manage inventory"
        subtitle="Add a location, a division within it, or a bulb assigned to that division."
      />
      <section className="panel inventory-panel">
        <div className="tabs" aria-label="Inventory type">
          {["location", "division", "bulb"].map((type) => (
            <button
              key={type}
              disabled={saving}
              className={kind === type ? "active" : ""}
              onClick={() => {
                setKind(type);
                setError("");
              }}
            >
              Add {type}
            </button>
          ))}
        </div>
        <QueryState query={catalog}>
          <form
            key={kind}
            className="auth-form inventory-form"
            onSubmit={submit}
          >
            {kind !== "location" && (
              <label>
                Location
                <select
                  required
                  value={location}
                  onChange={(e) => {
                    setLocation(e.target.value);
                    setDivision("");
                  }}
                >
                  <option value="">Select a location</option>
                  {catalog.data?.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.location_name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === "bulb" && (
              <label>
                Division
                <select
                  required
                  value={division}
                  disabled={!location}
                  onChange={(e) => setDivision(e.target.value)}
                >
                  <option value="">Select a division</option>
                  {divisions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.division_name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {kind[0].toUpperCase() + kind.slice(1)} name
              <input required name="name" minLength={2} maxLength={100} />
            </label>
            {kind === "bulb" ? (
              <>
                <label>
                  Firebase bulb ID
                  <input
                    name="code"
                    required
                    pattern="LG[0-9]{3,}"
                    maxLength={40}
                    placeholder="LG002"
                  />
                </label>
                <label>
                  Rated wattage (W)
                  <input
                    name="wattage"
                    type="number"
                    min="1"
                    max="100000"
                    required
                  />
                </label>
                <p className="helper">
                  Use the exact ID under devices in Firebase. Readings show “-”
                  until that bulb reports.
                </p>
              </>
            ) : (
              <label>
                Description (optional)
                <textarea name="description" maxLength={1000} rows={2} />
              </label>
            )}
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <Button disabled={saving}>
              {saving ? "Saving…" : "Add " + kind}
            </Button>
          </form>
        </QueryState>
      </section>
    </>
  );
}
