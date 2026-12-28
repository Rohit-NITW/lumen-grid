import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CircleHelp,
  Download,
  Lightbulb,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import toast from "react-hot-toast";
import { api, errorMessage } from "../api";
import { useApp, useQuery } from "../context";
import {
  Breadcrumbs,
  Button,
  Empty,
  Pagination,
  QueryState,
} from "../components/UI";
import RelayControl from "../components/RelayControl";
import { relayEndpoint } from "../channel";
import { exportRows } from "../components/report-export";
import { Field } from "./EquipmentForms";
import { AddBulbWizard, BulbChangeDialog } from "./ManageBulbForms";
import { bulbPath, sameId } from "./BulbAssignment";
import { useBulbText } from "./bulb-language";
import "./equipment.css";
import "./manage-bulbs.css";

function stateOf(bulb) {
  if (!bulb.is_active) return ["Removed", "muted"];
  if (bulb.light_state === "OFF") return ["Light switched OFF", "off"];
  if (bulb.light_state === "ON") return ["Light switched ON", "on"];
  if (bulb.group_state === "OFF") return ["Circuit switched OFF", "off"];
  if (bulb.group_state === "ON") return ["Circuit switched ON", "on"];
  return ["Status unavailable", "muted"];
}
const limit = 30;
function InventoryRows({ filters, catalog, can, onDone, highlighted }) {
  const {config}=useApp();
  const t = useBulbText(),
    archived = filters.archived === "true";
  const [page, go] = useState(1),
    [picked, select] = useState([]),
    [dialog, open] = useState(null),
    [exporting, exportingNow] = useState(false);
  const listing = useQuery(
    "/equipment/bulbs",
    { ...filters, page, limit },
    { poll: 30000 },
  );
  const rows = listing.data?.rows || [],
    total = listing.data?.total || 0;
  const selected = rows.filter((b) => picked.includes(b.id)),
    all = !!rows.length && selected.length === rows.length;
  const bulk = can("inventory.bulk"),
    allowed = archived
      ? can("inventory.archive")
      : can("inventory.edit") || can("inventory.archive");
  const allCheck = useRef(null);
  useEffect(() => {
    if (allCheck.current)
      allCheck.current.indeterminate = selected.length > 0 && !all;
  }, [all, selected.length]);
  useEffect(() => {
    if (listing.data && page > 1 && !listing.data.rows.length) {
      select([]);
      go(Math.max(1, Math.ceil(total / limit)));
    }
  }, [listing.data, page, total]);
  function choose(b) {
    select((ids) =>
      ids.includes(b.id)
        ? ids.filter((id) => id !== b.id)
        : bulk
          ? [...ids, b.id]
          : [b.id],
    );
  }
  const action = (name, items) => open({ name, items });
  async function download() {
    if (exporting) return;
    exportingNow(true);
    try {
      const result = [
        [
          "Bulb ID",
          "Bulb name",
          "Location",
          "Division",
          "Controller",
          "Relay",
          "Wattage",
          "Status",
        ],
      ];
      const seen = new Set();
      let current = 1,
        count;
      do {
        const { data } = await api.get("/equipment/bulbs", {
          params: { ...filters, page: current, limit: 200 },
        });
        if (current === 1) count = data.total;
        for (const b of data.rows) {
          if (seen.has(b.id)) continue;
          seen.add(b.id);
          result.push([
            b.bulb_code,
            b.bulb_name,
            b.location_name,
            b.division_name,
            b.device_id,
            b.group_name,
            Number(b.wattage),
            t(stateOf(b)[0]),
          ]);
        }
        if (data.rows.length < 200) break;
        current++;
      } while ((current - 1) * 200 < count);
      exportRows(
        result,
        "csv",
        archived ? "lumengrid-recycle-bin" : "lumengrid-bulbs",
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      exportingNow(false);
    }
  }
  return (
    <section
      aria-label={t(archived ? "Recycle Bin" : "Active bulbs")}
      className={"panel mb-list " + (highlighted ? "mb-highlight" : "")}
      id="mb-list"
    >
      <div className="mb-section-heading">
        <h2>
          {t(archived ? "Recycle Bin" : "Active bulbs")}{" "}
          {listing.data && <small>({total})</small>}
        </h2>
        {!!total && (
          <Button variant="secondary" onClick={download} disabled={exporting}>
            <Download size={16} />
            {t(exporting ? "Exporting…" : "Export CSV")}
          </Button>
        )}
      </div>
      {selected.length > 0 && (
        <div className="mb-selection" aria-label="Selected bulb actions">
          <strong>
            {selected.length} {t("selected")}
          </strong>
          {!archived && can("inventory.edit") && (
            <>
              <Button
                variant="secondary"
                onClick={() => action("edit", selected)}
              >
                {t("Edit selected")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => action("move", selected)}
              >
                {t("Move selected")}
              </Button>
            </>
          )}
          {can("inventory.archive") && (
            <Button
              variant="secondary"
              onClick={() => action(archived ? "restore" : "archive", selected)}
            >
              {t(archived ? "Restore selected" : "Delete selected")}
            </Button>
          )}
          <button type="button" className="mb-link" onClick={() => select([])}>
            {t("Clear selection")}
          </button>
        </div>
      )}
      <QueryState query={listing}>
        {listing.data &&
          (rows.length ? (
            <>
              <div className="mb-table-wrap">
                <table className="mb-table">
                  <thead>
                    <tr>
                      {allowed && (
                        <th
                          className="mb-check"
                          data-title={t("Select all visible bulbs")}
                        >
                          {bulk && (
                            <input
                              type="checkbox"
                              ref={allCheck}
                              aria-label={t("Select all visible bulbs")}
                              checked={all}
                              onChange={() =>
                                select(all ? [] : rows.map((b) => b.id))
                              }
                            />
                          )}
                        </th>
                      )}
                      {[
                        "Bulb ID",
                        "Bulb name",
                        "Location",
                        "Controller",
                        "Relay",
                        "Wattage",
                        "Status",
                      ].map((k) => (
                        <th key={k}>{t(k)}</th>
                      ))}
                      {!archived && <th>{t("Switch")}</th>}
                      {allowed && <th>{t("Actions")}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((b) => {
                      const [state, tone] = stateOf(b);
                      return (
                        <tr
                          key={b.id}
                          className={picked.includes(b.id) ? "mb-picked" : ""}
                        >
                          {allowed && (
                            <td className="mb-check">
                              <input
                                aria-label={"Select " + b.bulb_code}
                                type="checkbox"
                                checked={picked.includes(b.id)}
                                onChange={() => choose(b)}
                              />
                            </td>
                          )}
                          <td data-label={t("Bulb ID")}>
                            <Link to={"/bulbs/" + b.id + "/overview"}>
                              {b.bulb_code}
                            </Link>
                          </td>
                          <td data-label={t("Bulb name")}>{b.bulb_name}</td>
                          <td data-label={t("Location")}>
                            {b.location_name}
                            <small>{b.division_name}</small>
                          </td>
                          <td data-label={t("Controller")}>
                            {b.controller_display_id || b.device_id || t("Unassigned")}
                          </td>
                          <td data-label={t("Relay")}>
                            {b.group_name || t("Unassigned")}
                            {b.relay_key && <small>{b.relay_key}</small>}
                          </td>
                          <td data-label={t("Wattage")}>{b.wattage} W</td>
                          <td data-label={t("Status")}>
                            <span className={"mb-status " + tone}>
                              <Lightbulb size={15} />
                              {t(state)}
                            </span>
                          </td>
                          {!archived && <td data-label={t("Switch")}><RelayControl compact endpoint={relayEndpoint(b,config)} name={b.bulb_name} bulbId={b.id}/></td>}
                          {allowed && (
                            <td data-label={t("Actions")}>
                              <div className="mb-buttons">
                                {!archived && can("inventory.edit") && (
                                  <button
                                    className="mb-link"
                                    onClick={() => action("edit", [b])}
                                  >
                                    {t("Edit")}
                                  </button>
                                )}
                                {can("inventory.archive") && (
                                  <button
                                    className="mb-link"
                                    onClick={() =>
                                      action(archived ? "restore" : "archive", [
                                        b,
                                      ])
                                    }
                                  >
                                    {t(archived ? "Restore" : "Delete")}
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pagination
                meta={{
                  page,
                  limit,
                  total,
                  pages: Math.max(1, Math.ceil(total / limit)),
                }}
                onPage={(p) => {
                  select([]);
                  go(p);
                }}
              />
            </>
          ) : (
            <Empty
              title={t(
                archived
                  ? "No removed bulbs match this view"
                  : "No bulbs match this view",
              )}
              text={t(
                archived
                  ? "Removed bulbs appear here for recovery."
                  : "Check the filters or add a bulb.",
              )}
            />
          ))}
      </QueryState>
      {dialog && (
        <BulbChangeDialog
          action={dialog.name}
          items={dialog.items}
          catalog={catalog}
          done={(message) => {
            open(null);
            select([]);
            onDone(message);
          }}
          onClose={() => open(null)}
        />
      )}
    </section>
  );
}
const guideText = {
  add: [
    "Choose Add Bulb. Pick its relay, then enter the watts and quantity. Review the IDs before saving.",
    "బల్బు జోడించండి ఎంచుకోండి. రిలే, వాట్స్, సంఖ్య ఇవ్వండి. సేవ్ చేసే ముందు ఐడీలను చూడండి.",
    "बल्ब जोड़ें चुनें। रिले, वाट और संख्या भरें। सहेजने से पहले आईडी जाँचें।",
  ],
  filters: [
    "Find bulbs by ID, location, controller or relay. Select Unassigned only to find bulbs that need a relay.",
    "ఐడీ, ప్రాంతం, కంట్రోలర్ లేదా రిలేతో వెతకండి. రిలే అవసరమైన బల్బుల కోసం కేటాయించని బల్బులు ఎంచుకోండి.",
    "आईडी, स्थान, कंट्रोलर या रिले से खोजें। बिना रिले के बल्ब देखने के लिए बिना असाइन किए बल्ब चुनें।",
  ],
  list: [
    "Select a bulb to edit, move or remove its record. Open a bulb ID to see its readings.",
    "వివరాలు మార్చడానికి లేదా తొలగించడానికి బల్బును ఎంచుకోండి. రీడింగుల కోసం ఐడీ తెరవండి.",
    "बदलने, स्थानांतरित करने या हटाने के लिए बल्ब चुनें। रीडिंग देखने के लिए आईडी खोलें।",
  ],
  bin: [
    "Open the Recycle Bin to find removed bulbs. Select Restore to return a bulb to the active list.",
    "తొలగించిన బల్బులను చూడటానికి రీసైకిల్ బిన్ తెరవండి. బల్బును తిరిగి చేర్చడానికి పునరుద్ధరించండి ఎంచుకోండి.",
    "हटाए गए बल्ब रीसायकल बिन में देखें। उन्हें सक्रिय सूची में लौटाने के लिए बहाल करें चुनें।",
  ],
};
export default function ManageBulbs() {
  const catalog = useQuery("/equipment", {}, { poll: 30000 });
  return (
    <QueryState query={catalog}>
      {catalog.data && <ManageInventory catalog={catalog.data} />}
    </QueryState>
  );
}
function ManageInventory({ catalog }) {
  const { user, selectedLocation, refresh, language } = useApp(),
    t = useBulbText();
  const [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(""),
    [term, searchFor] = useState(""),
    [tour, guide] = useState(null);
  const can = (key) =>
    user?.permissions?.includes(key) ?? user?.role === "MODERATOR";
  const groupId = params.get("group") || "",
    current = catalog.groups.find((g) => sameId(g.id, groupId));
  const device = current?.device_id || params.get("device") || "",
    archived = params.get("view") === "deleted";
  const defaultPath = bulbPath(
    catalog,
    groupId,
    device,
    params.get("location") ?? selectedLocation,
  );
  const location =
    current?.location_id ??
    params.get("location") ??
    (device ? defaultPath.location : selectedLocation);
  const divisions = catalog.divisions.filter(
    (d) => !location || sameId(d.location_id, location),
  );
  const groups = catalog.groups.filter(
    (g) =>
      (!location || sameId(g.location_id, location)) &&
      (!device || g.device_id === device),
  );
  const controllers = catalog.controllers.filter(
    (c) =>
      !location ||
      divisions.some((d) => sameId(d.id, c.division_id)) ||
      catalog.groups.some(
        (g) => g.device_id === c.device_id && sameId(g.location_id, location),
      ),
  );
  const filters = {
    location_id: location || undefined,
    group_id: groupId || undefined,
    device_id: device || undefined,
    archived: String(archived),
    unassigned: String(params.get("unassigned") === "1"),
    search: term,
  };
  const tourSteps = [
    ...(can("inventory.add") ? ["add"] : []),
    "filters",
    "list",
    "bin",
  ];
  const highlight = tourSteps[tour];
  useEffect(() => {
    const timeout = setTimeout(() => searchFor(search.trim()), 220);
    return () => clearTimeout(timeout);
  }, [search]);
  useEffect(() => {
    if (highlight)
      document
        .getElementById("mb-" + highlight)
        ?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [highlight]);
  function update(patch) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v == null) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  }
  function finish(message) {
    refresh();
    toast.success(message);
  }
  const dialogOpen = params.get("add") === "1" && can("inventory.add");
  return (
    <div className="manage-bulbs">
      <Breadcrumbs items={[{ name: t("Manage bulbs") }]} />
      <header className="mb-heading">
        <div>
          <h1>{t("Manage bulbs")}</h1>
        </div>
        <div className="mb-buttons">
          <Button variant="secondary" onClick={() => guide(0)}>
            <CircleHelp size={18} />
            {t("Show me how")}
          </Button>
          {can("inventory.add") && (
            <Button
              id="mb-add"
              className={highlight === "add" ? "mb-highlight" : ""}
              onClick={() => {
                guide(null);
                update({ add: "1" });
              }}
            >
              <Plus size={20} />
              {t("Add Lights")}
            </Button>
          )}
        </div>
      </header>
      {tour != null && (
        <aside className="mb-guide" aria-live="polite">
          <strong>
            {tour + 1} / {tourSteps.length}
          </strong>
          <p>
            {
              guideText[highlight][
                language === "te" ? 1 : language === "hi" ? 2 : 0
              ]
            }
          </p>
          <div className="mb-buttons">
            <Button variant="secondary" onClick={() => guide(null)}>
              {t("Close guide")}
            </Button>
            <Button
              onClick={() =>
                guide(tour === tourSteps.length - 1 ? null : tour + 1)
              }
            >
              {t(tour === tourSteps.length - 1 ? "Finish guide" : "Next")}
            </Button>
          </div>
        </aside>
      )}
      <div className="mb-buttons mb-tabs">
        <Button
          variant={!archived ? "primary" : "secondary"}
          aria-pressed={!archived}
          onClick={() => update({ view: null })}
        >
          <Lightbulb size={17} />
          {t("Active bulbs")}
        </Button>
        <Button
          id="mb-bin"
          className={highlight === "bin" ? "mb-highlight" : ""}
          variant={archived ? "primary" : "secondary"}
          aria-pressed={archived}
          onClick={() => update({ view: "deleted" })}
        >
          <Trash2 size={17} />
          {t("Recycle Bin")}
        </Button>
      </div>
      <section
        id="mb-filters"
        className={
          "panel mb-filters " + (highlight === "filters" ? "mb-highlight" : "")
        }
        aria-label="Bulb filters"
      >
        <label className="mb-search">
          <span>
            <Search size={16} />
            {t("Find bulbs")}
          </span>
          <input
            type="search"
            maxLength="100"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("ID, name, location or relay")}
          />
        </label>
        <div className="mb-filter-grid">
          <Field title={t("Location")}>
            <select
              value={location || ""}
              onChange={(e) =>
                update({ location: e.target.value, device: null, group: null })
              }
            >
              <option value="">{t("All locations")}</option>
              {catalog.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.location_name}
                </option>
              ))}
            </select>
          </Field>
          <Field title={t("Controller")}>
            <select
              value={device}
              onChange={(e) =>
                update({
                  device: e.target.value || null,
                  group: null,
                  unassigned: null,
                })
              }
            >
              <option value="">{t("All controllers")}</option>
              {controllers.map((c) => (
                <option value={c.device_id} key={c.id}>
                  {c.name} · {c.display_id || c.device_id}
                </option>
              ))}
            </select>
          </Field>
          <Field title={t("Relay")}>
            <select
              value={groupId}
              onChange={(e) =>
                update({ group: e.target.value || null, unassigned: null })
              }
            >
              <option value="">{t("All relays")}</option>
              {groups.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.name} · {g.controller_display_id || g.device_id} / {g.relay_key}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mb-buttons">
          <label className="mb-unassigned">
            <input
              type="checkbox"
              checked={params.get("unassigned") === "1"}
              onChange={(e) =>
                update({
                  unassigned: e.target.checked ? "1" : null,
                  device: null,
                  group: null,
                })
              }
            />
            {t("Unassigned only")}
          </label>
          <button
            className="mb-link"
            onClick={() => {
              setSearch("");
              searchFor("");
              update({
                location: "",
                device: null,
                group: null,
                unassigned: null,
              });
            }}
          >
            <RotateCcw size={15} />
            {t("Clear filters")}
          </button>
        </div>
      </section>
      {groupId && !current ? (
        <div className="notice" role="alert">
          <MapPin size={17} />
          {t(
            "This relay is unavailable. Choose another relay or clear your filters.",
          )}
        </div>
      ) : (
        <InventoryRows
          key={JSON.stringify(filters)}
          filters={filters}
          catalog={catalog}
          can={can}
          onDone={finish}
          highlighted={highlight === "list"}
        />
      )}
      {dialogOpen && (!groupId || current) && (
        <AddBulbWizard
          initial={defaultPath}
          catalog={catalog}
          bulk={can("inventory.bulk")}
          onClose={() => update({ add: null })}
          done={(message, id) => {
            update({
              add: null,
              group: String(id),
              unassigned: null,
              view: null,
            });
            setSearch("");
            searchFor("");
            finish(message);
          }}
        />
      )}
    </div>
  );
}
