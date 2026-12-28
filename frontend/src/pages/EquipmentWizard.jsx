import CircuitGuide from "../components/CircuitGuide";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import { Button, Modal } from "../components/UI";
import { Field } from "./EquipmentForms";
const steps = [
  "Location",
  "Controller",
  "Installed hardware",
  "Relay groups",
  "Bulbs",
  "Current sensors",
  "Connection",
  "Calibration",
  "Review",
];
const empty = {
  location: "",
  division_id: "",
  device_id: "",
  name: "",
  kind: "Street",
  communication: "4G",
  relay_count: "",
  ct_count: "",
  capabilities: ["Current"],
  groups: [],
};
export function EquipmentWizard({ catalog, done, onClose, initialLocation }) {
  const [form, set] = useState({ ...empty, location: initialLocation || "" }),
    [step, go] = useState(0),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [draft, setDraft] = useState(null),
    [probe, setProbe] = useState(""),
    [create, newPlace] = useState(false),
    [added, setAdded] = useState(null);
  useEffect(() => {
    api
      .get("/equipment/draft")
      .then((r) => setDraft(r.data.body))
      .catch((e) => fail(errorMessage(e)));
  }, []);
  const update = (k, v) => set((f) => ({ ...f, [k]: v })),
    groups = form.groups,
    patchGroup = (i, k, v) =>
      set((f) => ({
        ...f,
        groups: f.groups.map((g, j) => (i === j ? { ...g, [k]: v } : g)),
      }));
  const locations = added
      ? [...catalog.locations, added.site]
      : catalog.locations,
    divisions = added ? [...catalog.divisions, added.div] : catalog.divisions;
  async function work(fn) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e.response ? errorMessage(e) : e.message);
    } finally {
      wait(false);
    }
  }
  async function advance() {
    if (step === 0 && !form.division_id)
      throw Error("Select a location and division.");
    if (
      step === 1 &&
      (!/^[A-Za-z0-9_-]{1,64}$/.test(form.device_id) || !form.name.trim())
    )
      throw Error("Enter the controller ID from its label and a name.");
    if (step === 2) {
      const n = Number(form.relay_count),
        ct = Number(form.ct_count);
      if (
        !Number.isInteger(n) ||
        n < 1 ||
        !form.relay_count ||
        !Number.isInteger(ct) ||
        ct < 0 ||
        form.ct_count === ""
      )
        throw Error("Enter the verified numbers of relays and sensors.");
      update(
        "groups",
        Array.from(
          { length: n },
          (_, i) =>
            groups[i] ?? {
              name: "Relay " + (i + 1),
              count: 0,
              wattage: 30,
              ct_key: "",
              bulbs: [],
            },
        ),
      );
    }
    if (step === 3 && groups.some((g) => !g.name.trim()))
      throw Error("Name each group.");
    if (step === 4) {
      const total = groups.reduce((s, g) => s + Number(g.count), 0);
      if (
        total > 250 ||
        groups.some(
          (g) =>
            !Number.isInteger(+g.count) ||
            +g.count < 0 ||
            +g.count > 250 ||
            (+g.count > 0 && (!Number.isInteger(+g.wattage) || +g.wattage < 1)),
        )
      )
        throw Error(
          "Check bulb counts and watts. Add up to 250 bulbs at once.",
        );
      const needed = groups.reduce(
        (s, g) => s + Math.max(0, Number(g.count) - g.bulbs.length),
        0,
      );
      const ids = needed
        ? (
            await api.get("/equipment/suggest", {
              params: { prefix: "LED", count: needed },
            })
          ).data.codes
        : [];
      update(
        "groups",
        groups.map((g) => ({
          ...g,
          bulbs: Array.from({ length: Number(g.count) }, (_, i) => {
            const code = g.bulbs[i]?.bulb_code ?? ids.shift();
            return {
              bulb_code: code,
              bulb_name: g.bulbs[i]?.bulb_name ?? code,
              wattage: Number(g.wattage),
            };
          }),
        })),
      );
    }
    if (step === 5) {
      const sensors = groups.map((g) => g.ct_key).filter(Boolean);
      if (new Set(sensors).size !== sensors.length)
        throw Error("Assign each sensor to one group.");
    }
    if (step < 8) {
      go(step + 1);
      return;
    }
    const body = {
      device_id: form.device_id,
      name: form.name,
      kind: form.kind,
      communication: form.communication,
      division_id: Number(form.division_id),
      ct_count: Number(form.ct_count),
      capabilities: form.capabilities,
      supported_relay_count: Number(form.relay_count), supported_ct_count: Number(form.ct_count), capabilities_verified: true,
      relays: groups.map((g) => ({
        name: g.name,
        ct_key: g.ct_key || null,
        bulbs: g.bulbs,
      })),
    };
    const { data } = await api.post("/equipment/controllers", body);
    done("Controller layout saved.", data.device_id);
  }
  return (
    <Modal title="Add controller" wide onClose={busy ? () => {} : onClose}>
      <div className="eq-form">
        <p className="eq-step">
          Step {step + 1} of 9 · {steps[step]}
        </p>
        <progress value={step + 1} max={9} aria-label="Setup progress" />
        {[1, 2, 3, 4, 5].includes(step) && (
          <CircuitGuide
            focus={
              [
                "",
                "Controller",
                "Controller",
                "Relay",
                "Lights",
                "Current sensor",
              ][step]
            }
          />
        )}
        {step === 0 && (
          <>
            {draft && (
              <Button
                variant="secondary"
                onClick={() => {
                  set({ ...empty, ...draft.form });
                  go(Math.min(8, Math.max(0, Number(draft.step) || 0)));
                  setDraft(null);
                }}
              >
                Continue saved setup
              </Button>
            )}
            <Field title="Location">
              <select
                value={form.location}
                onChange={(e) => {
                  update("location", e.target.value);
                  update("division_id", "");
                }}
              >
                <option value="">Choose location</option>
                {locations.map((l) => (
                  <option value={l.id} key={l.id}>
                    {l.location_name}
                  </option>
                ))}
              </select>
            </Field>
            <Field title="Division">
              <select
                value={form.division_id}
                onChange={(e) => update("division_id", e.target.value)}
              >
                <option value="">Choose division</option>
                {divisions
                  .filter((d) => +form.location === d.location_id)
                  .map((d) => (
                    <option value={d.id} key={d.id}>
                      {d.division_name}
                    </option>
                  ))}
              </select>
            </Field>
            <Button variant="secondary" onClick={() => newPlace(!create)}>
              Add location and division
            </Button>
            {create && (
              <form
                className="eq-grid"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  work(async () => {
                    const {
                      data: { site, division: div },
                    } = await api.post("/equipment/locations", {
                      name: f.get("site"),
                      division: f.get("division"),
                      municipality: f.get("municipality"),
                      zone: f.get("zone"),
                      ward: f.get("ward"),
                    });
                    setAdded({ site, div });
                    set((x) => ({
                      ...x,
                      location: String(site.id),
                      division_id: String(div.id),
                    }));
                    newPlace(false);
                  });
                }}
              >
                <Field title="Location name" name="site" required />
                <Field title="Division / block" name="division" required />
                {["municipality", "zone", "ward"].map((k) => (
                  <Field key={k} title={k + " (optional)"} name={k} />
                ))}
                <Button disabled={busy}>Create location</Button>
              </form>
            )}
          </>
        )}
        {step === 1 && (
          <>
            <Field
              title="Controller ID on its label"
              value={form.device_id}
              onChange={(e) => update("device_id", e.target.value)}
            />
            <Field
              title="Controller name"
              value={form.name}
              onChange={(e) => update("name", e.target.value)}
            />
            {[
              [
                "kind",
                "Lighting layout",
                ["Street", "High-mast", "Building", "Other"],
              ],
              ["communication", "Connection", ["4G", "Wi-Fi", "Ethernet"]],
            ].map(([k, title, options]) => (
              <Field title={title} key={k}>
                <select
                  value={form[k]}
                  onChange={(e) => update(k, e.target.value)}
                >
                  {options.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </Field>
            ))}
          </>
        )}
        {step === 2 && (
          <>
            <Field
              title="Installed relay count"
              type="number"
              min={1}
              max={64}
              value={form.relay_count}
              onChange={(e) => update("relay_count", e.target.value)}
            />
            <Field
              title="Installed current sensor count"
              type="number"
              min={0}
              max={64}
              value={form.ct_count}
              onChange={(e) => update("ct_count", e.target.value)}
            />
            <fieldset>
              <legend>Installed measurement capabilities</legend>
              {["Current", "Voltage", "Energy meter"].map((m) => (
                <label key={m}>
                  <input
                    type="checkbox"
                    checked={form.capabilities.includes(m)}
                    onChange={(e) =>
                      update(
                        "capabilities",
                        e.target.checked
                          ? [...form.capabilities, m]
                          : form.capabilities.filter((x) => x !== m),
                      )
                    }
                  />
                  {m}
                </label>
              ))}
            </fieldset>
          </>
        )}
        {step === 3 &&
          groups.map((g, i) => (
            <Field
              key={i}
              title={"Relay " + (i + 1) + " · street or group name"}
              value={g.name}
              onChange={(e) => patchGroup(i, "name", e.target.value)}
            />
          ))}
        {step === 4 &&
          groups.map((g, i) => (
            <fieldset key={i}>
              <legend>{g.name}</legend>
              <div className="eq-grid">
                <Field
                  title="Bulb count"
                  type="number"
                  min="0"
                  max="250"
                  value={g.count}
                  onChange={(e) => patchGroup(i, "count", e.target.value)}
                />
                <Field
                  title="Watts per bulb"
                  type="number"
                  min="1"
                  value={g.wattage}
                  onChange={(e) => patchGroup(i, "wattage", e.target.value)}
                />
              </div>
            </fieldset>
          ))}
        {step === 5 &&
          groups.map((g, i) => (
            <Field key={i} title={g.name}>
              <select
                value={g.ct_key}
                onChange={(e) => patchGroup(i, "ct_key", e.target.value)}
              >
                <option value="">No sensor assigned</option>
                {Array.from({ length: Number(form.ct_count) }, (_, j) => (
                  <option key={j}>CT{j + 1}</option>
                ))}
              </select>
            </Field>
          ))}
        {step === 6 && (
          <>
            <p>
              Check the latest gateway heartbeat. You can save an installed
              layout while its gateway is offline.
            </p>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                work(async () => {
                  const { data } = await api.get("/equipment/connection", {
                    params: { device_id: form.device_id },
                  });
                  setProbe(
                    data.message ??
                      (data.gateway?.online
                        ? "Gateway online · " +
                          data.gateway.mode +
                          " · output " +
                          data.gateway.output
                        : "Gateway offline or heartbeat unavailable."),
                  );
                })
              }
            >
              Check connection
            </Button>
            {probe && <p role="status">{probe}</p>}
          </>
        )}
        {step === 7 && (
          <>
            <p>
              Calibration uses a registered controller and a confirmed sensor
              mapping. Save this layout first. The gateway page shows the
              calibration options its firmware supports.
            </p>

          </>
        )}
        {step === 8 && (
          <>
            <p>
              <strong>
                {form.name} · {form.device_id}
              </strong>{" "}
              · {form.communication} · {form.kind}
            </p>
            {groups.map((g, i) => (
              <fieldset key={i}>
                <legend>
                  RLY{i + 1} · {g.name}
                </legend>
                <p>
                  {g.ct_key || "No sensor"} · {g.bulbs.length} bulbs
                </p>
                {g.bulbs.map((b, j) => (
                  <Field
                    key={j}
                    title={"Bulb " + (j + 1) + " ID"}
                    value={b.bulb_code}
                    onChange={(e) =>
                      patchGroup(
                        i,
                        "bulbs",
                        g.bulbs.map((x, n) =>
                          j === n ? { ...x, bulb_code: e.target.value } : x,
                        ),
                      )
                    }
                  />
                ))}
              </fieldset>
            ))}
          </>
        )}
        {error && (
          <p role="alert" className="eq-error">
            {error}
          </p>
        )}
        <footer>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {step > 0 && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => go(step - 1)}
            >
              Back
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              work(async () => {
                await api.put("/equipment/draft", { step, form });
                done("Setup saved. Use Add controller to continue.");
              })
            }
          >
            Save for later
          </Button>
          <Button disabled={busy} onClick={() => work(advance)}>
            {step === 8 ? "Finish setup" : "Next"}
          </Button>
        </footer>
      </div>
    </Modal>
  );
}
