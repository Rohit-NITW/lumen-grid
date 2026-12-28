import GroupSwitches from "../components/GroupSwitches";
import { gatewayLink } from "../channel";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Lightbulb, MapPin, Radio, TowerControl } from "lucide-react";
import toast from "react-hot-toast";
import { Button, PageHeading, QueryState, Modal } from "../components/UI";
import { useApp, useQuery } from "../context";
import { EquipmentWizard } from "./EquipmentWizard";
import {
  AddBulbs,
  BulbAction,
  ControllerEdit,
  GroupEdit,
} from "./EquipmentForms";
import "./equipment.css";

const can = (user, p) =>
  user?.permissions?.includes(p) ?? user?.role === "MODERATOR";
export function Equipment({ controllersOnly = false } = {}) {
  const [params, setParams] = useSearchParams(),
    { user, refresh, selectedLocation, advanced, config } = useApp();
  const catalog = useQuery("/equipment"),
    device = params.get("controller") ?? "",
    relay = params.get("relay") ?? "",
    archived = params.get("view") === "deleted";
  const [search, setSearch] = useState(""),
    [picked, setPicked] = useState([]),
    [dialog, open] = useState(null),
    [page, go] = useState(1);
  const all = catalog.data ?? {
    groups: [],
    controllers: [],
    locations: [],
    divisions: [],
  };
  const g = all.groups.find(
      (g) => g.device_id === device && g.relay_key === relay,
    ),
    c = all.controllers.find((c) => c.device_id === device);
  const groupList = all.groups.filter(
    (r) =>
      (!selectedLocation || r.location_id === +selectedLocation) &&
      (!device || r.device_id === device),
  );
  const rows = useQuery("/equipment/bulbs", {
    archived: String(archived),
    location_id: selectedLocation || undefined,
    group_id: g?.id,
    device_id: device || undefined,
    search,
    page,
    limit: 30,
  });
  const detail = useQuery(
    params.get("bulb")
      ? "/equipment/bulbs/" + encodeURIComponent(params.get("bulb"))
      : null,
  );
  const permissions = (p) => can(user, p);
  const navigate = (p) => {
    setPicked([]);
    go(1);
    setParams(p);
  };
  useEffect(() => {
    setPicked([]);
    go(1);
  }, [search, selectedLocation, device, relay, archived]);
  function done(message, deviceId) {
    toast.success(message);
    refresh();
    open(null);
    setPicked([]);
    if (deviceId) navigate({ controller: deviceId });
    else if (params.has("setup")) navigate({});
  }
  const action = (a, items) => open({ kind: "bulb", action: a, items });
  function groupButtons(group) {
    return (
      <div className="eq-actions">
        {permissions("inventory.add") && (
          <Button
            variant="secondary"
            onClick={() => open({ kind: "add", group })}
          >
            + Add bulb
          </Button>
        )}
        {permissions("inventory.add") && permissions("inventory.bulk") && (
          <Button
            variant="secondary"
            onClick={() => open({ kind: "multiple", group })}
          >
            + Add multiple bulbs
          </Button>
        )}
        {permissions("controllers.manage") && (
          <Button
            variant="secondary"
            onClick={() => open({ kind: "group", group })}
          >
            Edit group
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={() => {
            navigate({ controller: group.device_id, relay: group.relay_key });
            document.getElementById("eq-bulbs")?.scrollIntoView();
          }}
        >
          Manage bulbs
        </Button>
        {gatewayLink(group, config) && (
          <Link className="button primary" to={gatewayLink(group, config)}>
            Control and calibrate
          </Link>
        )}
        <Link className="button secondary" to={"/automation?group=" + group.id}>
          Schedule
        </Link>
      </div>
    );
  }
  const visibleControllers = all.controllers.filter(
    (c) =>
      (!device || device === c.device_id) &&
      (!selectedLocation ||
        groupList.some((g) => g.controller_id === c.id) ||
        all.divisions.some(
          (d) =>
            d.id === c.division_id &&
            d.location_id === Number(selectedLocation),
        )),
  );
  const openSetup = params.has("setup") && permissions("controllers.manage");
  const close = () => {
    open(null);
    if (params.has("setup")) navigate({});
  };
  return (
    <main className="equipment">
      <PageHeading
        title={
          archived
            ? "Recently deleted"
            : controllersOnly
              ? "Controllers"
              : "My lights"
        }
        subtitle={
          archived
            ? "Review archived bulb records and restore their assignments."
            : "Choose a controller to see its relay groups and connected bulbs."
        }
      />
      <nav className="eq-actions" aria-label="Equipment navigation">
        <Button variant="secondary" onClick={() => navigate({})}>
          All equipment
        </Button>
        <Button
          variant="secondary"
          onClick={() => navigate({ view: "deleted" })}
        >
          Recently deleted
        </Button>
        {permissions("controllers.manage") && (
          <Button onClick={() => navigate({ setup: "1" })}>
            Add controller
          </Button>
        )}
      </nav>
      {controllersOnly &&
        groupList.length > 0 &&
        permissions("switch") &&
        config?.stage2_enabled && (
          <GroupSwitches
            key={device + ":" + selectedLocation}
            groups={groupList}
            config={config}
          />
        )}
      <QueryState query={catalog}>
        {!archived && (
          <>
            {device && (
              <div className="eq-path">
                <button onClick={() => navigate({})}>Equipment</button>
                <span> / </span>
                <button onClick={() => navigate({ controller: device })}>
                  {c?.name || device}
                </button>
                {g && " / " + g.name}
              </div>
            )}
            {visibleControllers.length > 0 ? (
              <section aria-label="Controllers" className="eq-cards">
                {visibleControllers.map((ctrl) => (
                  <article key={ctrl.id} className="panel eq-controller">
                    <div className="eq-line">
                      {ctrl.kind === "High-mast" ? <TowerControl /> : <Radio />}
                      <button
                        className="eq-link"
                        onClick={() => navigate({ controller: ctrl.device_id })}
                      >
                        {ctrl.name}
                      </button>
                    </div>
                    <p>
                      {ctrl.device_id} · {ctrl.kind} · {ctrl.communication} ·{" "}
                      {
                        all.groups.filter((r) => r.controller_id === ctrl.id)
                          .length
                      }{" "}
                      relay groups
                    </p>
                    {device === ctrl.device_id &&
                      permissions("controllers.manage") && (
                        <div className="eq-actions">
                          <Button
                            variant="secondary"
                            onClick={() =>
                              open({ kind: "controller", controller: ctrl })
                            }
                          >
                            Edit controller
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() =>
                              open({ kind: "relay", controller: ctrl })
                            }
                          >
                            Add relay
                          </Button>
                        </div>
                      )}
                  </article>
                ))}
              </section>
            ) : (
              <p>No controllers in this location.</p>
            )}
            {c?.kind === "High-mast" && groupList.length > 0 && (
              <figure className="panel eq-mast">
                <figcaption>
                  <TowerControl aria-hidden="true" />{" "}
                  <strong>{c.name} · high-mast layout</strong>
                </figcaption>
                <div>
                  {groupList.map((r, i) => (
                    <button
                      key={r.id}
                      type="button"
                      style={{
                        "--mast-colour": [
                          "#2263c4",
                          "#006f66",
                          "#976115",
                          "#963d77",
                        ][i % 4],
                      }}
                      onClick={() =>
                        navigate({
                          controller: c.device_id,
                          relay: r.relay_key,
                        })
                      }
                    >
                      <strong>{r.name}</strong>
                      <span>
                        {r.bulb_count} bulbs · {r.relay_key}
                      </span>
                      <span className="eq-lamps" aria-hidden="true">
                        {Array.from(
                          { length: Math.min(16, r.bulb_count) },
                          (_, n) => (
                            <Lightbulb size={14} key={n} />
                          ),
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </figure>
            )}
            {device && (
              <section className="eq-cards" aria-label="Relay groups">
                {groupList
                  .filter((r) => !g || g.id === r.id)
                  .map((r) => (
                    <article className="panel eq-group" key={r.id}>
                      <div className="eq-line">
                        <Lightbulb />
                        <h2>{r.name}</h2>
                      </div>
                      <p>
                        {[
                          r.location_name,
                          r.division_name,
                          r.relay_key,
                          r.ct_key,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <dl>
                        <div>
                          <dt>Bulbs</dt>
                          <dd>{r.bulb_count}</dd>
                        </div>
                        <div>
                          <dt>Installed watts</dt>
                          <dd>{r.installed_watts} W</dd>
                        </div>
                        <div>
                          <dt>Expected current</dt>
                          <dd>
                            {r.expected_current == null
                              ? "—"
                              : Number(r.expected_current) + " A"}
                          </dd>
                        </div>
                      </dl>
                      <p>
                        {r.review_required
                          ? "Calibration needs review"
                          : "Calibration reviewed"}
                        {!gatewayLink(r, config) &&
                          " · Hardware controls unavailable"}
                      </p>
                      {advanced && (
                        <p>
                          Configuration version {r.version} · tolerance{" "}
                          {Number(r.tolerance_pct)}%
                        </p>
                      )}
                      {groupButtons(r)}
                    </article>
                  ))}
              </section>
            )}
          </>
        )}
      </QueryState>
      {(!controllersOnly || g || archived) && (
        <section id="eq-bulbs" className="panel eq-list">
          <div className="eq-list-head">
            <h2>
              {g ? g.name + " bulbs" : archived ? "Archived bulbs" : "Bulbs"}
            </h2>
            <label>
              Find bulbs
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Bulb, street, device or location"
              />
            </label>
          </div>
          {picked.length > 0 && (
            <div className="eq-actions">
              <strong>{picked.length} selected</strong>
              {!archived && permissions("inventory.edit") && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => action("edit", picked)}
                  >
                    Edit selected
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => action("move", picked)}
                  >
                    Move selected
                  </Button>
                </>
              )}
              {permissions("inventory.archive") && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    action(archived ? "restore" : "archive", picked)
                  }
                >
                  {archived ? "Restore" : "Delete"} selected
                </Button>
              )}
            </div>
          )}
          <QueryState query={rows}>
            <div className="eq-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Choose</th>
                    <th>Bulb</th>
                    <th>Assignment</th>
                    <th>Watts</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.data?.rows.map((b) => (
                    <tr key={b.id}>
                      <td>
                        {permissions("inventory.bulk") && (
                          <input
                            aria-label={"Select " + b.bulb_code}
                            type="checkbox"
                            checked={picked.some((x) => x.id === b.id)}
                            onChange={(e) =>
                              setPicked(
                                e.target.checked
                                  ? [...picked, b]
                                  : picked.filter((x) => x.id !== b.id),
                              )
                            }
                          />
                        )}
                      </td>
                      <td>
                        <button
                          className="eq-link"
                          onClick={() =>
                            setParams((p) => {
                              p.set("bulb", b.id);
                              return p;
                            })
                          }
                        >
                          {b.bulb_code}
                        </button>
                        <br />
                        {b.bulb_name}
                      </td>
                      <td>
                        {b.location_name} · {b.division_name}
                        <br />
                        {b.group_name || "Unassigned"}
                      </td>
                      <td>{b.wattage} W</td>
                      <td>
                        <div className="eq-actions">
                          {!archived && permissions("inventory.edit") && (
                            <Button
                              variant="secondary"
                              onClick={() => action("edit", [b])}
                            >
                              Edit
                            </Button>
                          )}
                          {permissions("inventory.archive") && (
                            <Button
                              variant="secondary"
                              onClick={() =>
                                action(archived ? "restore" : "archive", [b])
                              }
                            >
                              {archived ? "Restore" : "Delete"}
                            </Button>
                          )}
                          {archived &&
                            permissions("inventory.purge") &&
                            !b.hardware_id && (
                              <Button
                                variant="secondary"
                                onClick={() => action("purge", [b])}
                              >
                                Delete permanently
                              </Button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!rows.data?.total && <p>No matching bulbs.</p>}
            {rows.data?.total > 30 && (
              <div className="eq-actions">
                <Button
                  variant="secondary"
                  disabled={page === 1}
                  onClick={() => {
                    go(page - 1);
                    setPicked([]);
                  }}
                >
                  Previous
                </Button>
                <span>
                  Page {page} of {Math.ceil(rows.data.total / 30)}
                </span>
                <Button
                  variant="secondary"
                  disabled={page * 30 >= rows.data.total}
                  onClick={() => {
                    go(page + 1);
                    setPicked([]);
                  }}
                >
                  Next
                </Button>
              </div>
            )}
          </QueryState>
        </section>
      )}
      {params.has("bulb") && !dialog && (
        <Modal
          title={detail.data?.bulb_name || "Bulb details"}
          onClose={() =>
            setParams((p) => {
              p.delete("bulb");
              return p;
            })
          }
        >
          <QueryState query={detail}>
            {detail.data && (
              <div className="eq-form">
                <strong>
                  {detail.data.bulb_code} · {detail.data.wattage} W
                </strong>
                <p>
                  <MapPin size={16} /> {detail.data.location_name} /{" "}
                  {detail.data.division_name} /{" "}
                  {detail.data.group_name || "Unassigned"}
                </p>
                <p>
                  Controller {detail.data.device_id || "—"} · Relay{" "}
                  {detail.data.relay_key || "—"} · Sensor{" "}
                  {detail.data.ct_key || "—"}
                </p>
                <p>
                  Installed {detail.data.installation_date} · Expected current{" "}
                  {detail.data.expected_current == null
                    ? "—"
                    : Number(detail.data.expected_current) + " A"}
                </p>
                {detail.data.notes && <p>{detail.data.notes}</p>}
                <Link to={"/bulbs/" + detail.data.id + "/overview"}>
                  Individual bulb analytics
                </Link>
                {gatewayLink(detail.data, config) && (
                  <>
                    <Link to={gatewayLink(detail.data, config)}>
                      Group control and calibration
                    </Link>
                    <Link
                      to={
                        gatewayLink(detail.data, config) + "#electrical-report"
                      }
                    >
                      Group current and energy graphs
                    </Link>
                  </>
                )}
                {detail.data.group_id && (
                  <Link to={"/alerts?group_id=" + detail.data.group_id}>
                    Group fault history
                  </Link>
                )}
                <Link
                  to={
                    "/divisions/" +
                    detail.data.division_id +
                    "/bulbs/" +
                    detail.data.wattage
                  }
                >
                  Open bulb monitoring
                </Link>
                {permissions("inventory.edit") && detail.data.is_active && (
                  <Button onClick={() => action("edit", [detail.data])}>
                    Edit bulb
                  </Button>
                )}
              </div>
            )}
          </QueryState>
        </Modal>
      )}
      {openSetup && catalog.data && (
        <EquipmentWizard
          catalog={all}
          initialLocation={selectedLocation}
          done={done}
          onClose={close}
        />
      )}
      {["add", "multiple"].includes(dialog?.kind) && (
        <AddBulbs
          group={dialog.group}
          bulk={dialog.kind === "multiple"}
          done={done}
          onClose={close}
        />
      )}
      {dialog?.kind === "bulb" && (
        <BulbAction
          {...dialog}
          groups={all.groups}
          done={done}
          onClose={close}
        />
      )}
      {dialog?.kind === "group" && (
        <GroupEdit
          group={dialog.group}
          controllers={all.controllers}
          done={done}
          onClose={close}
        />
      )}
      {["controller", "relay"].includes(dialog?.kind) && (
        <ControllerEdit
          controller={dialog.controller}
          addRelay={dialog.kind === "relay"}
          divisions={all.divisions}
          done={done}
          onClose={close}
        />
      )}
    </main>
  );
}
export default Equipment;
