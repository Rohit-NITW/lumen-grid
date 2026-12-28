import CircuitLoad from "../components/CircuitLoad";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Activity, Zap, Clock3, Gauge, MapPin, Radio } from "lucide-react";
import toast from "react-hot-toast";
import { useApp, useQuery } from "../context";
import { number, stamp } from "../api";
import { Breadcrumbs, Button, QueryState } from "../components/UI";
import { BulbChart, Summaries } from "../components/BulbHistory";
import { formatHours } from "../components/history-format";
import RelayControl from "../components/RelayControl";
import { remember } from "../components/RecentEquipment";
import { gatewayLink, relayEndpoint } from "../channel";
import { BulbDetail } from "./Explore";
import { BulbAction } from "./EquipmentForms";
import "./bulb-overview.css";

function SummaryTable({ endpoint, today }) {
  const week = useQuery(endpoint, { window: "7d" });
  const month = useQuery(endpoint, { window: "30d" });
  return <Summaries today={today} week={week} month={month} />;
}

function Reading({ icon: Icon, label, value, detail }) {
  return <div className="bulb-reading">
    <div><Icon size={18} aria-hidden="true" />{label}</div>
    <strong>{value}</strong>
    {detail && <small>{detail}</small>}
  </div>;
}

export default function BulbOverview() {
  const { id } = useParams();
  return <SelectedBulb key={id} id={id} />;
}

function SelectedBulb({ id }) {
  const { config, user, refresh, t } = useApp();
  const [history, setHistory] = useState(false);
  const [action, setAction] = useState(null);
  const [summary, setSummary] = useState(false);
  const catalog = useQuery(action === "edit" ? "/equipment" : null);
  const endpoint = "/bulbs/" + encodeURIComponent(id) + "/overview";
  const today = useQuery(endpoint, { window: "today" }, { poll: 15000 });
  const r = today.data;
  useEffect(()=>{if(r?.bulb) remember(user.id, "Bulb", r.bulb.bulb_name+" · "+r.bulb.bulb_code, "/bulbs/"+id+"/overview");},[r?.bulb?.bulb_name,r?.bulb?.bulb_code,id,user.id]);
  if (!r) return <QueryState query={today} />;
  const b = r.bulb, latest = r.latest;
  const gateway = b.is_active && gatewayLink(b, config);
  const control = gateway && relayEndpoint(b, config);
  const watts = latest?.watts ?? (latest?.status === "ON" ? b.wattage : latest?.status === "OFF" ? 0 : null);
  const location = [b.location_name, b.division_name].filter(Boolean).join(" / ");
  const group = b.group_id;
  const calibration = b.is_active && group && <Link className="button secondary" to={"/calibration?group=" + encodeURIComponent(group) + "&bulb=" + encodeURIComponent(b.id)}>{t("Calibrate Light")}</Link>;
  const lastSeen = latest?.recorded_at ? "Last reading " + stamp(latest.recorded_at) : "No readings yet";
  const reading = (value, digits, unit) => value == null ? "—" : number(value, digits) + " " + unit;

  return <div className="bulb-overview">
    <Breadcrumbs items={[
      { name: b.location_name, href: "/locations/" + b.location_id },
      { name: b.division_name, href: "/divisions/" + b.division_id },
      { name: b.wattage + " W bulbs", href: "/divisions/" + b.division_id + "/bulbs/" + b.wattage },
      { name: b.bulb_code },
    ]} />
    <header className="bulb-title">
      <div className="bulb-title-copy">
        <div className="eyebrow">{b.bulb_code} · {b.wattage} W</div>
        <h1>{b.bulb_name}</h1>
        <div className="bulb-address"><span><MapPin size={15}/>{location}</span>
          {b.device_id && <span><Radio size={15}/>{[b.device_id, b.relay_key, b.ct_key].filter(Boolean).join(" / ")}</span>}
        </div>
      </div>
    </header>
    {today.error && <div role="alert" className="notice">{today.error} <Button variant="secondary" onClick={refresh}>Retry readings</Button></div>}
    <div className="bulb-workbench">
    <section className="panel bulb-controls" aria-label="Light control">
      {control ? <RelayControl endpoint={control} bulbId={b.id} name={b.bulb_name}>
        {calibration}
      </RelayControl> : <div className="bulb-unavailable">
        <strong>{b.is_active ? "Control unavailable" : "Archived light"}</strong>
        <p>{b.is_active ? "This light needs an assigned, supported relay and monitoring channel." : "Restore this light in My Lights to use its controls."}</p>
        <Button variant="secondary" onClick={refresh}>Retry</Button>
        {calibration}
      </div>}
    </section>
    <section className="bulb-readings" aria-label="Important readings">
      <Reading icon={Activity} label={r.shared ? "Group current" : "Current"} value={reading(r.shared ? latest?.groupAmps : latest?.amps, 3, "A")} detail={lastSeen}/>
      <Reading icon={Zap} label={latest?.watts != null ? "Measured power" : "Estimated power"} value={reading(watts, 1, "W")} detail={r.shared ? "Individual load unavailable" : undefined}/>
      <Reading icon={Gauge} label="Today’s consumption" value={reading(r.totals.kwh, 3, "kWh")} detail={r.totals.estimated != null ? "Includes estimated energy" : undefined}/>
      <Reading icon={Clock3} label={r.shared ? "Today’s group operating time" : "Today’s operating time"} value={formatHours(r.shared ? r.totals.groupHours : r.totals.hours)}/>
    </section>
    </div>
    <CircuitLoad load={r.load} />
    <BulbChart endpoint={endpoint} id={b.bulb_code} />
    <section className="panel bulb-options">
      <h2>Additional options</h2>
      <div className="bulb-actions">
        {b.is_active && user.permissions?.includes("inventory.edit") && <Button variant="secondary" onClick={() => setAction("edit")}>Edit bulb</Button>}
        {group && <>
          <Link className="button secondary" to={"/automation?group=" + group}>Schedule</Link>
          <Link className="button secondary" to={"/alerts?tab=maintenance&group_id=" + group}>Maintenance</Link>
          <Link className="button secondary" to={"/alerts?group_id=" + group}>Alerts</Link>
        </>}
        <Button variant="secondary" onClick={() => setHistory(true)}>Report history</Button>
      </div>
      <details onToggle={e => setSummary(e.currentTarget.open)}><summary>Advanced details</summary>
        {summary && <>
          <p>{r.shared ? "Energy is allocated by installed wattage. The sensor measures the whole group. " : ""}
            {r.cutover ? "CT monitoring from " + stamp(r.cutover) + ". " : ""}Tariff ₹{number(r.tariff, 2)}/kWh.</p>
          <SummaryTable endpoint={endpoint} today={today}/>
          <div className="bulb-actions">
            <Link className="button secondary" to={"/equipment?bulb=" + b.id}>Equipment details</Link>
            {gateway && <Link className="button secondary" to={gateway}>Gateway details</Link>}
          </div>
        </>}
      </details>
      {b.is_active && user.permissions?.includes("inventory.archive") && <details><summary>More options</summary>
        <Button variant="secondary" className="bulb-delete" onClick={() => setAction("archive")}>Delete bulb</Button>
      </details>}
    </section>
    {action && <QueryState query={action === "edit" ? catalog : {}}>
      <BulbAction key={action} action={action} items={[b]} groups={catalog.data?.groups || []}
        done={message => {setAction(null); refresh(); toast.success(message);}}
        onClose={() => setAction(null)}/>
    </QueryState>}
    {history && <BulbDetail bulb={b} onClose={() => setHistory(false)}/>}
  </div>;
}
