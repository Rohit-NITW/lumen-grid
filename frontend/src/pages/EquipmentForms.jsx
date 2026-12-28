import { cloneElement, useEffect, useId, useState } from "react";
import { useApp } from "../context";
import { api, errorMessage } from "../api";
import { Button, Modal } from "../components/UI";
export function Field({ title, children, ...props }) {
  const labelId = useId();
  const { t } = useApp();
  return (
    <label>
      <span id={labelId}>{t(title)}</span>
      {children ? (
        cloneElement(children, { "aria-labelledby": labelId })
      ) : (
        <input {...props} aria-labelledby={labelId} />
      )}
    </label>
  );
}
export function GroupChoice({ groups, ...props }) {
  return (
    <select {...props}>
      <option value="">Choose a relay</option>
      {groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.location_name} · {g.controller_name} · {g.name} ({g.relay_key})
        </option>
      ))}
    </select>
  );
}
function RowForm({ title, onClose, children, onSubmit, submit = "Save" }) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  return (
    <Modal title={t(title)} onClose={busy ? () => {} : onClose} wide>
      <form
        className="eq-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          setBusy(true);
          setErr("");
          try {
            await onSubmit(form);
          } catch (x) {
            setErr(x.response ? errorMessage(x) : x.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {children}
        {err && (
          <p role="alert" className="eq-error">
            {t(err)}
          </p>
        )}
        <footer>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button disabled={busy}>{t(busy ? "Saving…" : submit)}</Button>
        </footer>
      </form>
    </Modal>
  );
}
export function AddBulbs({ group, bulk, done, onClose }) {
  const [count, setCount] = useState(bulk ? 2 : 1),
    [prefix, setPrefix] = useState("LED"),
    [start, setStart] = useState(""),
    [rows, setRows] = useState([]),
    [err, setErr] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    setRows([]);
    setErr("");
    api
      .get("/equipment/suggest", {
        signal: ctrl.signal,
        params: {
          count,
          prefix,
          start: start || undefined,
          width: Math.max(3, start.length),
        },
      })
      .then(({ data }) =>
        setRows(
          data.codes.map((code) => ({ bulb_code: code, bulb_name: code })),
        ),
      )
      .catch((e) => {
        if (!ctrl.signal.aborted) setErr(errorMessage(e));
      });
    return () => ctrl.abort();
  }, [count, prefix, start]);
  function update(i, key, val) {
    setRows((x) => x.map((r, j) => (j === i ? { ...r, [key]: val } : r)));
  }
  return (
    <RowForm
      title={bulk ? "Add multiple bulbs" : "Add a bulb"}
      onClose={onClose}
      submit={bulk ? "Add bulbs" : "Add bulb"}
      onSubmit={async (f) => {
        if (!rows.length) throw new Error("Wait for the suggested IDs.");
        const optional = Object.fromEntries(
          ["bulb_type", "manufacturer", "installation_date", "notes"].flatMap(
            (k) => (f.get(k) ? [[k, f.get(k)]] : []),
          ),
        );
        await api.post("/equipment/groups/" + group.id + "/bulbs", {
          bulbs: rows.map((r) => ({
            ...r,
            ...optional,
            wattage: Number(f.get("watts")),
            expected_current: f.get("amps") ? Number(f.get("amps")) : null,
          })),
        });
        done("Bulbs added.");
      }}
    >
      <p>
        {group.location_name} / {group.controller_name} / {group.name}
      </p>
      {bulk && (
        <div className="eq-grid">
          <Field
            title="Number of bulbs"
            type="number"
            value={count}
            min="1"
            max="250"
            required
            onChange={(e) => setCount(e.target.value)}
          />
          <Field
            title="ID prefix"
            required
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
          />
          <Field
            title="Starting number"
            value={start}
            placeholder="Next available"
            onChange={(e) => setStart(e.target.value)}
          />
        </div>
      )}
      <Field
        title="Watts per bulb"
        name="watts"
        required
        min="1"
        max="100000"
        type="number"
        defaultValue="30"
      />
      {err && <p role="alert">{err}</p>}
      <div className="eq-preview">
        {rows.map((r, i) => (
          <div className="eq-grid" key={i}>
            <Field
              title="Bulb ID"
              required
              maxLength={40}
              value={r.bulb_code}
              onChange={(e) => update(i, "bulb_code", e.target.value)}
            />
            <Field
              title="Bulb name"
              required
              maxLength={100}
              value={r.bulb_name}
              onChange={(e) => update(i, "bulb_name", e.target.value)}
            />
          </div>
        ))}
      </div>
      <details>
        <summary>Installation details</summary>
        <div className="eq-grid">
          <Field title="Bulb type" name="bulb_type" />
          <Field title="Manufacturer" name="manufacturer" />
          <Field
            title="Installation date"
            type="date"
            name="installation_date"
          />
          <Field
            title="Expected current per bulb (A)"
            type="number"
            step="any"
            min="0.000001"
            name="amps"
          />
          <Field title="Notes" name="notes" />
        </div>
      </details>
    </RowForm>
  );
}
export function BulbAction({ action, items, groups, done, onClose }) {
  const single = items.length === 1 ? items[0] : null,
    [dest, setDest] = useState(single?.group_id ?? "");
  const change = async (data) =>
    api.post("/equipment/bulbs/change", {
      items: items.map(({ id, revision }) => ({ id, revision })),
      ...data,
    });
  const affected = [
    ...new Set(
      items.map(
        (b) => b.location_name + " / " + (b.group_name || "Unassigned"),
      ),
    ),
  ].join(", ");
  return (
    <RowForm
      title={
        {
          edit: "Edit bulb details",
          move: "Move bulbs",
          archive: "Do you want to remove this bulb?",
          restore: "Restore bulbs",
          purge: "Permanently delete bulb",
        }[action]
      }
      submit={
        {
          edit: "Save changes",
          move: "Move",
          archive: "Delete bulb",
          restore: "Restore",
          purge: "Permanently delete",
        }[action]
      }
      onClose={onClose}
      onSubmit={async (f) => {
        let edits = {};
        if (action === "edit") {
          for (const k of [
            "bulb_code",
            "bulb_name",
            "wattage",
            "bulb_type",
            "manufacturer",
            "installation_date",
            "expected_current",
            "notes",
          ]) {
            const v = f.get(k);
            if (v === null || (!v && !single)) continue;
            if (!v && k === "installation_date") continue;
            edits[k] =
              v === ""
                ? null
                : ["wattage", "expected_current"].includes(k)
                  ? Number(v)
                  : v;
          }
          if (dest && Number(dest) !== single?.group_id)
            edits.group_id = Number(dest);
        }
        if (action === "move") edits = { group_id: Number(dest) };
        await change({
          action: action === "move" ? "edit" : action,
          ...(["edit", "move"].includes(action) ? { changes: edits } : {}),
          ...(action === "purge" ? { confirm: f.get("confirm") } : {}),
        });
        done("Inventory updated.");
      }}
    >
      <p>{items.map((i) => i.bulb_code + " · " + i.bulb_name).join(", ")}</p>
      <p>Current assignment · {affected}</p>
      {action === "edit" && (
        <div className="eq-grid">
          {single && (
            <>
              <Field
                title="Bulb ID"
                name="bulb_code"
                required
                defaultValue={single.bulb_code}
              />
              <Field
                title="Bulb name"
                name="bulb_name"
                required
                defaultValue={single.bulb_name}
              />
            </>
          )}
          <Field
            title="Rated watts"
            type="number"
            min="1"
            name="wattage"
            required={!!single}
            defaultValue={single?.wattage}
          />
          <Field
            title="Expected current (A)"
            type="number"
            name="expected_current"
            step="any"
            min="0.000001"
            defaultValue={single?.expected_current}
          />
          <Field
            title="Type"
            name="bulb_type"
            defaultValue={single?.bulb_type}
          />
          <Field
            title="Manufacturer"
            name="manufacturer"
            defaultValue={single?.manufacturer}
          />
          <Field
            title="Installation date"
            type="date"
            name="installation_date"
            defaultValue={single?.installation_date}
          />
          <Field title="Notes" name="notes" defaultValue={single?.notes} />
        </div>
      )}
      {["move", "edit"].includes(action) && (
        <>
          <Field title="New relay group">
            <GroupChoice
              groups={groups}
              value={dest}
              required={action === "move"}
              onChange={(e) => setDest(e.target.value)}
            />
          </Field>
          {dest && Number(dest) !== single?.group_id && (
            <p>
              New assignment · {groups.find((g) => g.id === Number(dest))?.name}
              . The website updates the inventory. A qualified installer must
              verify the actual wiring.
            </p>
          )}
        </>
      )}
      {action === "archive" && (
        <p>
          Recover this bulb in Recently deleted. Its reading history is
          retained.
        </p>
      )}
      {action === "purge" && (
        <Field
          title={"Type " + single.bulb_code + " to confirm permanent removal"}
          name="confirm"
          required
        />
      )}
    </RowForm>
  );
}
export function GroupEdit({ group, controllers, sensors = [], done, onClose }) {
  const { t,advanced } = useApp();
  const c = controllers.find((x) => x.id === group.controller_id);
  return (
    <RowForm
      title="Edit relay group"
      onClose={onClose}
      onSubmit={async (f) => {
        const sensor = f.get("ct") || null;
        if (sensor !== (group.ct_key || null) && !window.confirm(
          t("Change the permanent current sensor assignment?") + "\n" +
          [group.device_id || c.device_id, group.relay_key, (group.ct_key || t("Unassigned")) + " → " + (sensor || t("Unassigned"))].join(" · ")
        )) return;
        await api.patch("/equipment/groups/" + group.id, {
          version: group.version,
          name: f.get("name"),
          ...(advanced ? {expected_override: f.get("expected")
            ? Number(f.get("expected"))
            : null,
          tolerance_pct: Number(f.get("tolerance"))} : {}),
          ct_key: sensor,
          contactor_id: String(f.get("contactor") || "").trim() || null,
          bulb_type: String(f.get("lampType") || "").trim() || null,
          nominal_bulb_watts: f.get("lampWatts") ? Number(f.get("lampWatts")) : null,
          supply_voltage: f.get("loadVolts") ? Number(f.get("loadVolts")) : null,
          power_factor: f.get("factor") ? Number(f.get("factor")) : null,
        });
        done("Group saved.");
      }}
    >
      <Field
        title="Group or street name"
        name="name"
        required
        defaultValue={group.name}
      />
      <Field title="Current sensor">
        <select name="ct" defaultValue={group.ct_key || ""}>
          <option value="">{t("Unassigned")}</option>
          {sensors.filter(s => s.controller_id === c.id).map(s => <option key={s.id} value={s.ct_key}>{s.ct_key} · {s.name}</option>)}
        </select>
      </Field>
      <Field title="Contactor ID" name="contactor" maxLength={100} defaultValue={group.contactor_id || ""}/>
      <Field title="Bulb type" name="lampType" maxLength={80} defaultValue={group.bulb_type || ""}/>
      <Field title="Rated watts per bulb" name="lampWatts" type="number" min="1" max="100000" defaultValue={group.nominal_bulb_watts ?? ""}/>
      <Field title="Lighting supply voltage (V)" name="loadVolts" type="number" step="any" min="0.001" defaultValue={group.supply_voltage ?? ""}/>
      <Field title="Power factor (if known)" name="factor" type="number" step="any" min="0" max="1" defaultValue={group.power_factor ?? ""}/>
      <p>{t("Supply voltage applies to the lights. The contactor coil has its own rating.")}</p>
      {advanced && <><Field
        title="Healthy group current override (A)"
        name="expected"
        type="number"
        min="0.000001"
        step="any"
        defaultValue={group.expected_override}
      />
      <Field
        title="Current tolerance (%)"
        name="tolerance"
        type="number"
        min="0.01"
        max="100"
        step="any"
        required
        defaultValue={group.tolerance_pct}
      /></>}
    </RowForm>
  );
}
export function ControllerEdit({
  controller: c,
  addRelay,
  divisions,
  done,
  onClose,
}) {
  const {t}= useApp();
  return (
    <RowForm
      title={addRelay ? t("Add relay to {name}",{name:c.name}) : "Edit controller"}
      onClose={onClose}
      onSubmit={async (f) => {
        if (addRelay)
          await api.post("/equipment/controllers/" + c.id + "/relays", {
            name: f.get("name"),
            division_id: Number(f.get("division")),
            ct_count: c.supported_ct_count ?? c.ct_count,
            ct_key: f.get("ct") || null,
          });
        else
          await api.patch("/equipment/controllers/" + c.id, {
            name: f.get("name"),
            communication: f.get("communication"),
            kind: f.get("kind"),
          });
        done("Controller saved.");
      }}
    >
      <Field
        title={addRelay ? "Group name" : "Controller name"}
        name="name"
        required
        defaultValue={addRelay ? "" : c.name}
      />
      {addRelay ? (
        <>
          <Field title="Division">
            <select name="division" defaultValue={c.division_id}>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.division_name}
                </option>
              ))}
            </select>
          </Field>
          <p>{t("Verified relay capacity")} · {c.supported_relay_count ?? t("Unknown")}. {t("Verified current sensors")} · {c.supported_ct_count ?? t("Unknown")}.</p>
          <Field title="Sensor ID (optional)" name="ct" placeholder={t("Sensor ID")} />
        </>
      ) : (
        <>
          <Field title="Lighting layout">
            <select name="kind" defaultValue={c.kind}>
              {["Street", "High-mast", "Building", "Other"].map((x) => (
                <option key={x} value={x}>{t(x)}</option>
              ))}
            </select>
          </Field>
          <Field title="Communication">
            <select name="communication" defaultValue={c.communication}>
              {["4G", "Wi-Fi", "Ethernet", "Unreported"].map((x) => (
                <option key={x} value={x}>{t(x)}</option>
              ))}
            </select>
          </Field>
        </>
      )}
    </RowForm>
  );
}
