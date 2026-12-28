import { useEffect, useRef, useState } from "react";
import { Check, FileSpreadsheet, ListPlus } from "lucide-react";
import { api, errorMessage } from "../api";
import { Button, Modal } from "../components/UI";
import { Field } from "./EquipmentForms";
import {
  BulbAssignment,
  RelaySummary,
  bulbPath,
  sameId,
} from "./BulbAssignment";
import { readBulbImport, validateBulbs } from "./bulb-import";
import { useBulbText } from "./bulb-language";

const issue = (e) => (e.response ? errorMessage(e) : e.message);
const bulbCount = (n, t) => n + " " + t(n === 1 ? "bulb" : "bulbs");
async function checkIds(codes, excludeId) {
  const { data } = await api.post("/equipment/bulbs/check-ids", {
    codes,
    ...(excludeId && { exclude_id: excludeId }),
  });
  if (data.duplicates.length)
    throw Error(
      "Already used: " +
        data.duplicates.slice(0, 12).join(", ") +
        ". Choose different IDs; also check the Recycle Bin.",
    );
}
const steps = [
  "Where are the bulbs?",
  "Bulb details",
  "Preview bulb IDs",
  "Confirm addition",
];
export function AddBulbWizard({ catalog, initial, bulk, done, onClose }) {
  const t = useBulbText();
  const [path, setPath] = useState(initial),
    [step, go] = useState(0),
    [method, setMethod] = useState("generate");
  const [count, setCount] = useState("1"),
    [watts, setWatts] = useState(""),
    [prefix, setPrefix] = useState("SL"),
    [start, setStart] = useState("");
  const [file, setFile] = useState(null),
    [rows, setRows] = useState([]),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const previousInputs = useRef(null);
  const stepHeading = useRef(null);
  useEffect(() => {
    if (step > 0) stepHeading.current?.focus();
  }, [step]);
  const group = catalog.groups.find((g) => sameId(g.id, path.group));
  const addedWatts =
    step >= 2
      ? rows.reduce((sum, r) => sum + (Number(r.wattage) || 0), 0)
      : step === 1 &&
          method === "generate" &&
          Number(watts) > 0 &&
          Number(count) > 0
        ? Number(watts) * Number(count)
        : null;
  function editRow(index, key, value) {
    setRows((old) =>
      old.map((r, i) =>
        i !== index
          ? r
          : {
              ...r,
              ...(key === "bulb_code" &&
                r.bulb_name === r.bulb_code && { bulb_name: value }),
              [key]: value,
            },
      ),
    );
    fail("");
  }
  async function advance(e) {
    e.preventDefault();
    if (busy) return;
    fail("");
    wait(true);
    try {
      if (!group)
        throw Error("Choose a location, division, controller and relay.");
      if (step === 1) {
        const signature =
          method === "import"
            ? file
            : JSON.stringify([watts, count, prefix, start]);
        if (!rows.length || previousInputs.current !== signature) {
          if (method === "import") setRows(await readBulbImport(file));
          else {
            if (!Number.isInteger(+watts) || +watts < 1 || +watts > 100000)
              throw Error("Enter whole watts between 1 and 100,000.");
            if (
              !Number.isInteger(+count) ||
              +count < 1 ||
              +count > (bulk ? 250 : 1)
            )
              throw Error("Check the quantity.");
            if (!/^[A-Za-z][A-Za-z0-9_-]{0,20}$/.test(prefix))
              throw Error(
                "Start the ID prefix with a letter and use up to 21 letters, numbers, hyphens or underscores.",
              );
            if (start && !/^\d{1,9}$/.test(start))
              throw Error("Enter a starting number with up to nine digits.");
            const { data } = await api.get("/equipment/suggest", {
              params: {
                prefix,
                count,
                start: start || undefined,
                width: Math.max(3, start.length),
              },
            });
            setRows(
              data.codes.map((id) => ({
                bulb_code: id,
                bulb_name: id,
                wattage: Number(watts),
              })),
            );
          }
          previousInputs.current = signature;
        }
      }
      if (step === 2) {
        const bulbs = validateBulbs(rows);
        await checkIds(bulbs.map((b) => b.bulb_code));
        setRows(bulbs);
      }
      if (step === 3) {
        await api.post("/equipment/groups/" + group.id + "/bulbs", {
          bulbs: validateBulbs(rows),
        });
        done(
          bulbCount(rows.length, t) + " added to " + group.name + ".",
          group.id,
        );
      } else go(step + 1);
    } catch (err) {
      fail(issue(err));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={t("Add Bulb")}
      onClose={() => {
        if (!busy) onClose();
      }}
      wide
    >
      <form className="eq-form mb-form" onSubmit={advance}>
        <div aria-live="polite">
          <small>
            {t("Step")} {step + 1} / {steps.length}
          </small>
          <h3 ref={stepHeading} tabIndex={-1}>
            {t(steps[step])}
          </h3>
        </div>
        <progress
          value={step + 1}
          max={steps.length}
          aria-label="Add bulb progress"
        />
        {step === 0 && (
          <>
            <p>{t("Choose where these bulbs are connected.")}</p>
            <BulbAssignment catalog={catalog} value={path} onChange={setPath} />
          </>
        )}
        {step === 1 && (
          <>
            {bulk && (
              <div className="mb-buttons" aria-label="Entry method">
                <Button
                  type="button"
                  variant={method === "generate" ? "primary" : "secondary"}
                  aria-pressed={method === "generate"}
                  onClick={() => {
                    setMethod("generate");
                    fail("");
                  }}
                >
                  <ListPlus size={17} />
                  {t("Enter details")}
                </Button>
                <Button
                  type="button"
                  variant={method === "import" ? "primary" : "secondary"}
                  aria-pressed={method === "import"}
                  onClick={() => {
                    setMethod("import");
                    fail("");
                  }}
                >
                  <FileSpreadsheet size={17} />
                  {t("Import CSV or Excel")}
                </Button>
              </div>
            )}
            {method === "generate" ? (
              <div className="mb-grid">
                <Field
                  title={t("Watts per bulb")}
                  type="number"
                  min="1"
                  max="100000"
                  step="1"
                  autoFocus
                  required
                  placeholder="W"
                  value={watts}
                  onChange={(e) => setWatts(e.target.value)}
                />
                {bulk && (
                  <Field
                    title={t("Quantity")}
                    type="number"
                    min="1"
                    max="250"
                    step="1"
                    required
                    value={count}
                    onChange={(e) => setCount(e.target.value)}
                  />
                )}
                <Field
                  title={t("ID prefix")}
                  required
                  maxLength="21"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                />
                <Field
                  title={t("Starting number (optional)")}
                  inputMode="numeric"
                  placeholder={t("Next available")}
                  maxLength="9"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </div>
            ) : (
              <div className="mb-upload">
                <p>
                  {t(
                    "Use the columns Bulb ID, Bulb name and Wattage. Import up to 250 rows for this relay. For Excel, use the first worksheet of an .xlsx file.",
                  )}
                </p>
                <Field
                  title={t("Choose a file")}
                  type="file"
                  accept=".csv,.xlsx"
                  onChange={(e) => {
                    setFile(e.target.files[0] || null);
                    fail("");
                  }}
                />
                {file && <span>{file.name}</span>}
                <a href="/bulb-import-template.csv" download>
                  {t("Download CSV template")}
                </a>
              </div>
            )}
          </>
        )}
        {step === 2 && (
          <>
            <p>
              {bulbCount(rows.length, t)} ·{" "}
              {t("Change any ID, name or wattage before continuing.")}
            </p>
            <div className="mb-preview">
              {rows.map((r, i) => (
                <fieldset key={i} className="mb-row-fields">
                  <legend>
                    {t("Bulb")} {i + 1}
                  </legend>
                  <Field
                    title={t("Bulb ID")}
                    value={r.bulb_code}
                    required
                    maxLength="40"
                    onChange={(e) => editRow(i, "bulb_code", e.target.value)}
                  />
                  <Field
                    title={t("Bulb name")}
                    value={r.bulb_name}
                    required
                    maxLength="100"
                    onChange={(e) => editRow(i, "bulb_name", e.target.value)}
                  />
                  <Field
                    title={t("Wattage")}
                    type="number"
                    step="1"
                    min="1"
                    max="100000"
                    required
                    value={r.wattage}
                    onChange={(e) => editRow(i, "wattage", e.target.value)}
                  />
                </fieldset>
              ))}
            </div>
          </>
        )}
        {step === 3 && (
          <>
            <p>
              <strong>
                {bulbCount(rows.length, t)} · {addedWatts} W
              </strong>
              <br />
              {[
                group.location_name,
                group.division_name,
                group.controller_name,
                group.name,
              ].join(" / ")}
            </p>
            <div className="mb-review-list">
              <ul>
                {rows.map((r) => (
                  <li key={r.bulb_code}>
                    {r.bulb_code} · {r.bulb_name} · {r.wattage} W
                  </li>
                ))}
              </ul>
            </div>
            <p>
              {t(
                "Saving registers these bulbs. The relay stays in its current state.",
              )}
            </p>
          </>
        )}
        {group && step !== 2 && (
          <RelaySummary
            key={group.id}
            group={group}
            addedWatts={addedWatts}
            showConnected={step === 0}
          />
        )}
        {error && (
          <p className="mb-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              fail("");
              step ? go(step - 1) : onClose();
            }}
          >
            {t(step ? "Back" : "Cancel")}
          </Button>
          <Button
            disabled={
              busy || !group || (step === 1 && method === "import" && !file)
            }
          >
            {step === 3 && <Check size={17} />}
            {busy
              ? "Please wait…"
              : t(
                  ["Next", "Preview bulb IDs", "Review addition", "Save bulbs"][
                    step
                  ],
                )}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}

export function BulbChangeDialog({ action, items, catalog, done, onClose }) {
  const t = useBulbText(),
    single = items.length === 1 && items[0],
    n = items.length;
  const [path, setPath] = useState(() => bulbPath(catalog, single?.group_id)),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const name = {
    edit: "Edit bulb details",
    move: "Move bulbs",
    archive: "Delete bulbs",
    restore: "Restore bulbs",
  }[action];
  const {
    device_id,
    location_name,
    division_name,
    name: groupName,
  } = catalog.groups.find((g) => sameId(g.id, path.group)) || {};
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    wait(true);
    fail("");
    try {
      const changes = {};
      if (action === "edit") {
        const watts = form.get("watts");
        if (watts && (!single || Number(watts) !== Number(single.wattage)))
          changes.wattage = Number(watts);
        if (single) {
          const row = validateBulbs([
            {
              bulb_code: form.get("code"),
              bulb_name: form.get("name"),
              wattage: watts,
            },
          ])[0];
          if (row.bulb_code !== single.bulb_code) {
            await checkIds([row.bulb_code], single.id);
            changes.bulb_code = row.bulb_code;
          }
          if (row.bulb_name !== single.bulb_name)
            changes.bulb_name = row.bulb_name;
        }
        if (!Object.keys(changes).length)
          throw Error("Enter a change before saving.");
      }
      if (action === "move") {
        if (!path.group) throw Error("Choose a destination relay.");
        if (items.every((b) => sameId(b.group_id, path.group)))
          throw Error(
            "These bulbs are already on this relay. Choose another relay.",
          );
        changes.group_id = Number(path.group);
      }
      await api.post("/equipment/bulbs/change", {
        items: items.map(({ id, revision }) => ({ id, revision })),
        action: action === "move" ? "edit" : action,
        ...(["edit", "move"].includes(action) && { changes }),
      });
      done(
        bulbCount(n, t) +
          {
            edit: " updated.",
            move: " moved to " + groupName + ".",
            archive: " moved to the Recycle Bin.",
            restore: " restored.",
          }[action],
      );
    } catch (err) {
      fail(issue(err));
    } finally {
      wait(false);
    }
  }
  const submitLabel =
    action === "archive"
      ? t("Delete") + " " + bulbCount(n, t)
      : t(
          {
            edit: "Save changes",
            move: "Move bulbs",
            restore: "Restore bulbs",
          }[action],
        );
  return (
    <Modal
      title={t(name)}
      onClose={() => {
        if (!busy) onClose();
      }}
      wide
    >
      <form className="eq-form mb-form" onSubmit={submit}>
        {action === "archive" ? (
          <>
            <h3>
              {t(
                "You are about to remove {count}. Would you like to continue?",
              ).replace("{count}", bulbCount(n, t))}
            </h3>
            <p>
              {t(
                "You can restore the bulbs from the Recycle Bin. Their readings and activity history stay available.",
              )}
            </p>
          </>
        ) : (
          <p>
            {t(
              action === "restore" ? "Return to active inventory" : "Selected",
            )}{" "}
            · {bulbCount(n, t)}
          </p>
        )}
        <details open={n === 1}>
          <summary>
            {n === 1 ? items[0].bulb_code : t("Selected bulb IDs")}
          </summary>
          <ul className="mb-review-list">
            {items.map((b) => (
              <li key={b.id}>
                {b.bulb_name} · {b.bulb_code} · {b.wattage} W
              </li>
            ))}
          </ul>
        </details>
        {action === "edit" && (
          <div className="mb-grid">
            {single && (
              <>
                <Field
                  title={t("Bulb ID")}
                  name="code"
                  required
                  maxLength="40"
                  defaultValue={single.bulb_code}
                />
                <Field
                  title={t("Bulb name")}
                  name="name"
                  required
                  maxLength="100"
                  defaultValue={single.bulb_name}
                />
              </>
            )}
            <Field
              title={t("Watts per bulb")}
              type="number"
              name="watts"
              min="1"
              max="100000"
              step="1"
              required
              defaultValue={single ? single.wattage : ""}
            />
          </div>
        )}
        {action === "move" && (
          <>
            <BulbAssignment catalog={catalog} value={path} onChange={setPath} />
            {path.group && (
              <p>
                {t("Destination")} ·{" "}
                {[location_name, division_name, device_id, groupName].join(
                  " / ",
                )}
              </p>
            )}
            <p>
              {t(
                "This changes the inventory assignment. A qualified installer must verify the physical connection.",
              )}
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="mb-error">
            {error}
          </p>
        )}
        <footer>
          <Button
            variant="secondary"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            className={action === "archive" ? "mb-danger" : ""}
            disabled={busy || (action === "move" && !path.group)}
          >
            {busy ? t("Saving…") : submitLabel}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
