import { ControllerHealth, LifecycleAction, ControllerArchiveList } from "./ControllerLifecycle";
import FleetReview from "../components/FleetReview";
import ControllerSetup, {Sensors} from "./ControllerSetup";
import { api, errorMessage, stamp } from "../api";
import { remember } from "../components/RecentEquipment";
import GroupSwitches from "../components/GroupSwitches";
import RelayControl from "../components/RelayControl";
import { gatewayLink, relayEndpoint } from "../channel";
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
    { user, refresh, selectedLocation, advanced, config, t } = useApp();
  const catalog = useQuery("/equipment",{}, {poll:15000}),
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
    toast.success(t(message));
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
        <Link className="button secondary" to={"/manage-bulbs?group=" + group.id}>{t("View bulbs")}</Link>
        {permissions("inventory.add") && <Link className="button secondary" to={"/manage-bulbs?group="+group.id+"&add=1"}>+ {t("Add bulb")}</Link>}
        <Link className="button primary" to={"/calibration?group=" + group.id}>{t(group.has_calibration ? "Recalibrate" : "Calibrate")}</Link>
        {permissions("controllers.manage") && <Button variant="secondary" onClick={() => open({kind:"group",group})}>{t("Edit")}</Button>}
        {gatewayLink(group,config) && <Link className="button secondary" to={gatewayLink(group,config)+"#electrical-history"}>{t("View history")}</Link>}
        <Link className="button secondary" to={"/automation?group=" + group.id}>
          {t("Schedule")}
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
  useEffect(() => {
    if(c) remember(user.id, "Controller", c.name+" · "+c.device_id, "/controllers?controller="+encodeURIComponent(c.device_id));
  },[c?.id, c?.name, user.id]);
  useEffect(() => {
    if(params.has("configure") && g && permissions("controllers.manage")) {
      open({kind:"group",group:g});
      setParams({controller:device,relay},{replace:true});
    }
  },[g?.id,params.get("configure")]);
  const close = () => {
    open(null);
    if (params.has("setup")) navigate({});
  };
  return (
    <main className="equipment">
      <PageHeading
        title={t(
          archived
            ? "Recently deleted"
            : controllersOnly
              ? "Controllers"
              : "My lights"
        )}
        subtitle={t(
          archived
            ? "Review archived bulb records and restore their assignments."
            : "Choose a controller to see its relay groups and connected bulbs."
        )}
      />
      <nav className="eq-actions" aria-label={t("Equipment navigation")}>
        <Button variant="secondary" onClick={() => navigate({})}>
          {t("All equipment")}
        </Button>
        <Button
          variant="secondary"
          onClick={() => navigate({ view: "deleted" })}
        >
          {t("Recently deleted")}
        </Button>
        {permissions("controllers.manage") && (
          <Button data-guide="add-controller" onClick={() => navigate({ setup: "1" })}>
            + {t("Add controller")}
          </Button>
        )}
      </nav>
      {controllersOnly && permissions("controllers.manage") && <Button variant="secondary" onClick={()=>open({kind:"controller-archive-list"})}>{t("Archived controllers")}</Button>}
      {advanced && controllersOnly && permissions("controllers.manage") && <Link to="/controllers?setup=detailed">{t("Advanced setup and saved drafts")}</Link>}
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
        {controllersOnly && !archived && <FleetReview key={device} groups={groupList} device={device}/>}
        {!archived && (
          <>
            {device && (
              <div className="eq-path">
                <button onClick={() => navigate({})}>{t("Equipment")}</button>
                <span> / </span>
                <button onClick={() => navigate({ controller: device })}>
                  {c?.name || device}
                </button>
                {g && " / " + g.name}
              </div>
            )}
            {visibleControllers.length > 0 ? (
              <section aria-label={t("Controllers")} className="eq-cards">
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
                      {ctrl.display_id || ctrl.device_id} · {t(ctrl.kind)} · {t(ctrl.communication)} ·{" "}
                      {
                        all.groups.filter((r) => r.controller_id === ctrl.id)
                          .length
                      }{" "}
                      {t("relay groups")}
                    </p>
                    <p>{all.locations.find(l => l.id === all.divisions.find(d => d.id === ctrl.division_id)?.location_id)?.location_name} · {all.divisions.find(d => d.id === ctrl.division_id)?.division_name}</p>
                    <p><strong>{t(ctrl.disabled_at ? "Controller disabled" : ctrl.online === true ? "Online" : ctrl.online === false ? "Offline" : "Unconfirmed")}</strong> · {all.groups.filter(g => g.controller_id === ctrl.id).reduce((n,g)=>n+Number(g.bulb_count),0)} {t("Bulbs")} · {ctrl.active_faults ?? "—"} {t("Active faults")}</p>
                    <small>{t("Last connected")} · {ctrl.last_connected ? stamp(ctrl.last_connected) : t("No recent report")}</small>
                    {device === ctrl.device_id && <p><Button variant="secondary" onClick={()=>open({kind:"controller-health",controller:ctrl})}>{t("Controller health")}</Button></p>}
                    {device === ctrl.device_id &&
                      permissions("controllers.manage") && (
                        <div className="eq-actions">
                          <Button
                            variant="secondary"
                            onClick={() =>
                              open({ kind: "controller", controller: ctrl })
                            }
                          >
                            {t("Edit controller")}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() =>
                              open({ kind: "relay", controller: ctrl })
                            }
                          >
                            {t("Add relay")}
                          </Button>
                          <Button variant="secondary" onClick={()=>open({kind:"sensors", controller:ctrl})}>{t("Configure current sensors")}</Button>
                          {!ctrl.is_bound && !ctrl.disabled_at && <Button variant="secondary" onClick={()=>open({kind:"lifecycle",action:"bind",controller:ctrl})}>{t("Bind device")}</Button>}
                          {!ctrl.replaced_by && <Button variant="secondary" onClick={()=>open({kind:"lifecycle",action:ctrl.disabled_at?"enable":"disable",controller:ctrl})}>{t(ctrl.disabled_at?"Enable controller":"Disable controller")}</Button>}
                          {ctrl.is_bound && !ctrl.replaced_by && <Button variant="secondary" onClick={()=>open({kind:"lifecycle",action:"replace",controller:ctrl})}>{t("Replace controller")}</Button>}
                          {ctrl.registry_pending && <Button variant="secondary" onClick={()=>open({kind:"lifecycle",action:"retry",controller:ctrl})}>{t("Retry connection")}</Button>}
                          <Button variant="secondary" onClick={()=>open({kind:"archive-controller", controller:ctrl})}>{t("Archive controller")}</Button>
                        </div>
                      )}
                  </article>
                ))}
              </section>
            ) : (
              <p>{t("No controllers in this location.")}</p>
            )}
            {c?.kind === "High-mast" && groupList.length > 0 && (
              <figure className="panel eq-mast">
                <figcaption>
                  <TowerControl aria-hidden="true" />{" "}
                  <strong>{c.name} · {t("high-mast layout")}</strong>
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
                        {r.bulb_count} {t("bulbs")} · {r.relay_key}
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
            {device && <div className="eq-actions"><Link className="button secondary" to={"/manage-bulbs?device="+encodeURIComponent(device)}>{t("View connected bulbs")}</Link>
              <Link className="button secondary" to={"/calibration?device="+encodeURIComponent(device)}>{t("Calibrate Lights")}</Link></div>}
            {device && (
              <section className="eq-cards" aria-label={t("Relay groups")}>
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
                          <dt>{t("Bulbs")}</dt>
                          <dd>{r.bulb_count}</dd>
                        </div>
                        <div>
                          <dt>{t("Installed watts")}</dt>
                          <dd>{r.installed_watts} W</dd>
                        </div>
                        <div>
                          <dt>{t("Expected current")}</dt>
                          <dd>
                            {r.expected_current == null
                              ? "—"
                              : Number(r.expected_current) + " A"}
                          </dd>
                        </div>
                      </dl>
                      <p>
                        {r.review_required ? t("Recalibration recommended") : t(r.calibration_status || "Calibration status unavailable")}
                        {!gatewayLink(r, config) &&
                          " · " + t("Hardware controls unavailable")}
                      </p>
                      <dl><div><dt>{t("Contactor")}</dt><dd>{r.contactor_id || t("Not set")}</dd></div>
                        <div><dt>{t("Watts per bulb")}</dt><dd>{r.common_unit_watts!=null ? r.common_unit_watts+" W" : r.bulb_count ? t("Mixed wattages"):r.nominal_bulb_watts ? r.nominal_bulb_watts+" W":t("Not set")}</dd></div>
                        <div><dt>{t("Current")}</dt><dd>{r.latest_current_amps==null?t("Not reported"):Number(r.latest_current_amps).toFixed(3)+" A"}</dd></div>
                        <div><dt>{t("Schedule")}</dt><dd>{t(r.automation_status || "Manual")}</dd></div></dl>
                      <p>{t("Last calibrated")} · {r.last_calibrated_at ? stamp(r.last_calibrated_at) : t("No saved calibration")}</p>
                      {advanced && (
                        <p>
                          {t("Configuration version")} {r.version} · {t("tolerance")}{" "}
                          {Number(r.tolerance_pct)}%
                        </p>
                      )}
                      <RelayControl compact={!g} endpoint={relayEndpoint(r, config)} name={r.name} />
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
              {g ? g.name + " · " + t("Bulbs") : t(archived ? "Archived bulbs" : "Bulbs")}
            </h2>
            <label>
              {t("Find bulbs")}
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("Bulb, street, device or location")}
              />
            </label>
          </div>
          {picked.length > 0 && (
            <div className="eq-actions">
              <strong>{picked.length} {t("selected")}</strong>
              {!archived && permissions("inventory.edit") && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => action("edit", picked)}
                  >
                    {t("Edit selected")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => action("move", picked)}
                  >
                    {t("Move selected")}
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
                  {t(archived ? "Restore selected" : "Delete selected")}
                </Button>
              )}
            </div>
          )}
          <QueryState query={rows}>
            <div className="eq-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t("Choose")}</th>
                    <th>{t("Bulb")}</th>
                    <th>{t("Assignment")}</th>
                    <th>{t("Watts")}</th>
                    {!archived && <th>{t("Light switch")}</th>}
                    <th>{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.data?.rows.map((b) => (
                    <tr key={b.id}>
                      <td>
                        {permissions("inventory.bulk") && (
                          <input
                            aria-label={t("Select {id}",{id:b.bulb_code})}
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
                        {b.group_name || t("Unassigned")}
                      </td>
                      <td>{b.wattage} W</td>
                      {!archived && <td><RelayControl compact endpoint={relayEndpoint(b, config)} name={b.bulb_name} bulbId={b.id} /></td>}
                      <td>
                        <div className="eq-actions">
                          {!archived && permissions("inventory.edit") && (
                            <Button
                              variant="secondary"
                              onClick={() => action("edit", [b])}
                            >
                              {t("Edit")}
                            </Button>
                          )}
                          {permissions("inventory.archive") && (
                            <Button
                              variant="secondary"
                              onClick={() =>
                                action(archived ? "restore" : "archive", [b])
                              }
                            >
                              {t(archived ? "Restore" : "Delete")}
                            </Button>
                          )}
                          {archived &&
                            permissions("inventory.purge") &&
                            !b.hardware_id && (
                              <Button
                                variant="secondary"
                                onClick={() => action("purge", [b])}
                              >
                                {t("Delete permanently")}
                              </Button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!rows.data?.total && <p>{t("No matching bulbs.")}</p>}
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
                  {t("Previous")}
                </Button>
                <span>
                  {t("Page {page} of {total}",{page,total:Math.ceil(rows.data.total / 30)})}
                </span>
                <Button
                  variant="secondary"
                  disabled={page * 30 >= rows.data.total}
                  onClick={() => {
                    go(page + 1);
                    setPicked([]);
                  }}
                >
                  {t("Next")}
                </Button>
              </div>
            )}
          </QueryState>
        </section>
      )}
      {params.has("bulb") && !dialog && (
        <Modal
          title={detail.data?.bulb_name || t("Bulb details")}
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
                  {detail.data.group_name || t("Unassigned")}
                </p>
                <p>
                  {t("Controller")} {detail.data.device_id || "—"} · {t("Relay")}{" "}
                  {detail.data.relay_key || "—"} · {t("Current sensor")}{" "}
                  {detail.data.ct_key || "—"}
                </p>
                <p>
                  {t("Installed")} {detail.data.installation_date} · {t("Expected current")}{" "}
                  {detail.data.expected_current == null
                    ? "—"
                    : Number(detail.data.expected_current) + " A"}
                </p>
                {detail.data.notes && <p>{detail.data.notes}</p>}
                <Link to={"/bulbs/" + detail.data.id + "/overview"}>
                  {t("Individual bulb analytics")}
                </Link>
                {gatewayLink(detail.data, config) && (
                  <>
                    <Link to={gatewayLink(detail.data, config)}>
                      {t("Group control and calibration")}
                    </Link>
                    <Link
                      to={
                        gatewayLink(detail.data, config) + "#electrical-report"
                      }
                    >
                      {t("Group current and energy graphs")}
                    </Link>
                  </>
                )}
                {detail.data.group_id && (
                  <Link to={"/alerts?group_id=" + detail.data.group_id}>
                    {t("Group fault history")}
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
                  {t("Open bulb monitoring")}
                </Link>
                {permissions("inventory.edit") && detail.data.is_active && (
                  <Button onClick={() => action("edit", [detail.data])}>
                    {t("Edit bulb")}
                  </Button>
                )}
              </div>
            )}
          </QueryState>
        </Modal>
      )}
      {openSetup && catalog.data && params.get("setup") !== "detailed" && <ControllerSetup catalog={all} initialLocation={selectedLocation} done={done} onClose={close}/>}
      {dialog?.kind === "controller" && <ControllerSetup controller={dialog.controller} catalog={all} done={done} onClose={close}/>}
      {dialog?.kind==="controller-health" && <ControllerHealth controller={dialog.controller} close={close}/>}
      {dialog?.kind==="lifecycle" && <LifecycleAction {...dialog} catalog={all} done={done} close={close}/>}
      {dialog?.kind==="controller-archive-list" && <ControllerArchiveList close={close} restore={controller=>open({kind:"lifecycle",action:"restore",controller})}/>}
      {dialog?.kind === "sensors" && <Sensors controller={dialog.controller} catalog={all} done={done} onClose={close}/>}
      {dialog?.kind === "archive-controller" && <Modal title={t("Archive controller")} onClose={close}><p>{dialog.controller.name} · {dialog.controller.device_id}. {t("Active equipment assignments must be removed first.")}</p>
        <div className="eq-actions"><Button variant="secondary" onClick={close}>{t("Cancel")}</Button><Button onClick={async()=>{try {await api.delete("/equipment/controllers/"+dialog.controller.id); done("Controller archived.");navigate({});} catch(e){toast.error(t(errorMessage(e)));}}}>{t("Archive controller")}</Button></div></Modal>}
      {openSetup && catalog.data && params.get("setup") === "detailed" && (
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
          sensors={all.sensors}
          done={done}
          onClose={close}
        />
      )}
      {dialog?.kind === "relay" && (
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
