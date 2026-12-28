import { useState } from "react";
import { useQuery } from "../context";
import { Button, QueryState } from "../components/UI";
import { Field } from "./EquipmentForms";
import { useBulbText } from "./bulb-language";

export const sameId = (a, b) =>
  a != null && b != null && String(a) === String(b);
export function bulbPath(catalog, groupId, device, site) {
  const group = catalog.groups.find((g) => sameId(g.id, groupId));
  const controller = catalog.controllers.find(
    (c) => c.device_id === (group?.device_id || device),
  );
  const divisionId = group?.division_id || controller?.division_id;
  const division = catalog.divisions.find((d) => sameId(d.id, divisionId));
  return {
    location: String(group?.location_id || division?.location_id || site || ""),
    division: String(divisionId || ""),
    controller: controller?.device_id || "",
    group: String(group?.id || ""),
  };
}
export function BulbAssignment({ catalog, value, onChange }) {
  const t = useBulbText();
  const divisions = catalog.divisions.filter((d) =>
    sameId(d.location_id, value.location),
  );
  const groups = catalog.groups.filter((g) =>
    sameId(g.division_id, value.division),
  );
  const controllers = catalog.controllers.filter(
    (c) =>
      sameId(c.division_id, value.division) ||
      groups.some((g) => g.device_id === c.device_id),
  );
  const relays = groups.filter((g) => g.device_id === value.controller);
  return (
    <div className="mb-grid">
      <Field title={t("Location")}>
        <select
          required
          value={value.location}
          onChange={(e) =>
            onChange({
              location: e.target.value,
              division: "",
              controller: "",
              group: "",
            })
          }
        >
          <option value="">{t("Choose a location")}</option>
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
          disabled={!value.location}
          value={value.division}
          onChange={(e) =>
            onChange({
              ...value,
              division: e.target.value,
              controller: "",
              group: "",
            })
          }
        >
          <option value="">{t("Choose a division")}</option>
          {divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.division_name}
            </option>
          ))}
        </select>
      </Field>
      <Field title={t("Controller")}>
        <select
          required
          disabled={!value.division}
          value={value.controller}
          onChange={(e) =>
            onChange({ ...value, controller: e.target.value, group: "" })
          }
        >
          <option value="">{t("Choose a controller")}</option>
          {controllers.map((c) => (
            <option key={c.id} value={c.device_id}>
              {c.name} · {c.device_id}
            </option>
          ))}
        </select>
      </Field>
      <Field title={t("Relay")}>
        <select
          required
          disabled={!value.controller}
          value={value.group}
          onChange={(e) => onChange({ ...value, group: e.target.value })}
        >
          <option value="">{t("Choose a relay")}</option>
          {relays.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} · {g.relay_key}
            </option>
          ))}
        </select>
      </Field>
      {value.controller && !relays.length && (
        <p className="mb-hint">
          This controller has no relay assigned to this division.
        </p>
      )}
    </div>
  );
}
function Connected({ group }) {
  const t = useBulbText();
  const [page, setPage] = useState(1);
  const listing = useQuery("/equipment/bulbs", {
    group_id: group.id,
    page,
    limit: 10,
  });
  return (
    <QueryState query={listing}>
      {listing.data && (
        <>
          <ul className="mb-members">
            {listing.data.rows.map((b) => (
              <li key={b.id}>
                {b.bulb_name} · {b.bulb_code} · {b.wattage} W
              </li>
            ))}
          </ul>
          {listing.data.total > 10 && (
            <div className="mb-buttons">
              <Button
                type="button"
                variant="secondary"
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                {t("Back")}
              </Button>
              <span>
                {page} / {Math.ceil(listing.data.total / 10)}
              </span>
              <Button
                type="button"
                variant="secondary"
                disabled={page * 10 >= listing.data.total}
                onClick={() => setPage((p) => p + 1)}
              >
                {t("Next")}
              </Button>
            </div>
          )}
        </>
      )}
    </QueryState>
  );
}
export function RelaySummary({ group, addedWatts, showConnected = false }) {
  const [expanded, setExpanded] = useState(showConnected),
    t = useBulbText();
  if (!group) return null;
  const status = t(
    group.calibration_status ||
      (group.review_required
        ? "Recalibration recommended"
        : "Calibration not verified"),
  );
  return (
    <section className="mb-summary" aria-label="Relay summary">
      <strong>
        {group.controller_name} / {group.name}
      </strong>
      <dl>
        <div>
          <dt>{t("Connected bulbs")}</dt>
          <dd>{group.bulb_count}</dd>
        </div>
        <div>
          <dt>{t("Current sensor")}</dt>
          <dd>{group.ct_key || t("Unassigned")}</dd>
        </div>
        <div>
          <dt>{t("Existing load")}</dt>
          <dd>{Number(group.installed_watts)} W</dd>
        </div>
        {addedWatts != null && (
          <div>
            <dt>{t("After addition")}</dt>
            <dd>{Number(group.installed_watts) + addedWatts} W</dd>
          </div>
        )}
      </dl>
      <p>
        {t("Calibration")} · {status}
      </p>
      {Number(group.bulb_count) > 0 && (
        <details
          open={expanded}
          onToggle={(e) => setExpanded(e.currentTarget.open)}
        >
          <summary>
            {t("Connected bulbs")} ({group.bulb_count})
          </summary>
          {expanded && <Connected key={group.id} group={group} />}
        </details>
      )}
    </section>
  );
}
