import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Lightbulb, Pencil } from "lucide-react";
import { useApp, useQuery } from "../context";
import { Button, Modal, QueryState } from "../components/UI";
import {
  CalibrationStatus,
  OnlineStatus,
  RelayName,
} from "./CalibrationPicker";

function bulbState(b) {
  if (b.light_state === "ON") return "Light switched ON";
  if (b.light_state === "OFF") return "Light switched OFF";
  if (b.group_state === "ON") return "Circuit switched ON";
  if (b.group_state === "OFF") return "Circuit switched OFF";
  return "Status unavailable";
}
function ConnectedBulbs({ group, close }) {
  const { t } = useApp();
  const [page, setPage] = useState(1);
  const limit = 25;
  const list = useQuery(
    "/equipment/bulbs",
    { group_id: group.id, limit, page },
    { poll: 15000 },
  );
  return (
    <Modal title={t("View Connected Bulbs")} onClose={close} wide>
      <p>
        {group.device_id} · {group.relay_key} · {group.name}
      </p>
      <QueryState query={list}>
        {list.data?.rows.length === 0 ? (
          <p>{t("No connected bulbs")}</p>
        ) : (
          <div className="circuit-bulb-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "Bulb ID",
                    "Bulb name",
                    "Wattage",
                    "Operating status",
                    "Location",
                  ].map((s) => (
                    <th key={s} scope="col">
                      {t(s)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.data?.rows.map((b) => (
                  <tr key={b.id}>
                    <th scope="row">{b.bulb_code}</th>
                    <td>{b.bulb_name}</td>
                    <td>{Number(b.wattage)} W</td>
                    <td>{t(bulbState(b))}</td>
                    <td>
                      {b.location_name} / {b.division_name}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data?.total > limit && (
          <div className="circuit-action-row">
            <Button
              variant="secondary"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t("Previous")}
            </Button>
            <span>
              {page} / {Math.ceil(list.data.total / limit)}
            </span>
            <Button
              variant="secondary"
              disabled={page * limit >= list.data.total}
              onClick={() => setPage(page + 1)}
            >
              {t("Next")}
            </Button>
          </div>
        )}
      </QueryState>
      <div className="modal-actions">
        <Button variant="secondary" onClick={close}>
          {t("Done")}
        </Button>
      </div>
    </Modal>
  );
}
export function assignmentPath(group) {
  return (
    "/controllers?" +
    new URLSearchParams({
      controller: group.device_id,
      relay: group.relay_key,
      configure: "1",
    })
  );
}
export function CircuitReview({
  group,
  controller,
  locked,
  changeRelay,
  changeController,
}) {
  const { language, user, t } = useApp();
  const [bulbsOpen, setBulbsOpen] = useState(false);
  const navigate = useNavigate();
  return (
    <section className="panel fleet-pick circuit-review">
      <header>
        <div className="circuit-review-location">
          {group.location_name} / {group.division_name}
        </div>
        <h2>{group.name}</h2>
        <div className="circuit-review-identity">
          {group.controller_display_id || group.device_id} · <RelayName group={group} /> · {group.relay_key}
        </div>
        <div className="circuit-review-status">
          <OnlineStatus controller={controller} />
          <CalibrationStatus group={group} />
        </div>
      </header>
      <dl className="circuit-review-stats">
        <div>
          <dt>{t("Connected bulbs")}</dt>
          <dd>{group.bulb_count}</dd>
        </div>
        <div>
          <dt>{t("Total rated power")}</dt>
          <dd>{Number(group.installed_watts)} W</dd>
        </div>
        <div><dt>{t("Watts per light")}</dt><dd>{group.common_unit_watts ? Number(group.common_unit_watts) + " W" : t("See connected lights")}</dd></div>
        <div><dt>{t("Configured supply voltage")}</dt><dd>{group.supply_voltage ? Number(group.supply_voltage) + " V" : t("Unavailable")}</dd></div>
        <div>
          <dt>{t("Current sensor")}</dt>
          <dd>{group.ct_key || t("Unassigned")}</dd>
        </div>
      </dl>
      {Number(group.bulb_count) > 1 && (
        <p>{t("This calibration measures all connected lights together.")}</p>
      )}
      <Button variant="secondary" onClick={() => setBulbsOpen(true)}>
        <Lightbulb size={16} />
        {t("View Connected Bulbs")}
      </Button>
      <dl className="circuit-previous">
        <div>
          <dt>{t("Last calibrated")}</dt>
          <dd>
            {group.last_calibrated_at
              ? new Date(group.last_calibrated_at).toLocaleString(
                  language + "-IN",
                )
              : t(
                  group.has_calibration
                    ? "Date unavailable"
                    : "No saved calibration",
                )}
          </dd>
        </div>
        {group.previous_reference_amps != null && (
          <div>
            <dt>{t("Reference current")}</dt>
            <dd>
              {Number(group.previous_reference_amps).toLocaleString(
                language + "-IN",
                { maximumFractionDigits: 6 },
              )}{" "}
              A
            </dd>
          </div>
        )}
      </dl>
      {group.review_required && group.has_calibration && (
        <p className="circuit-reminder">
          {t("Recalibration recommended – connected lights have changed.")}
        </p>
      )}
      {group.review_due && (
        <p className="circuit-reminder">
          {t("Periodic calibration review due")}
        </p>
      )}
      <div className="circuit-action-row">
        <Button
          data-guide="change-circuit"
          variant="secondary"
          disabled={locked}
          onClick={changeRelay}
        >
          {t("Change relay")}
        </Button>
        <Button
          variant="secondary"
          disabled={locked}
          onClick={changeController}
        >
          {t("Change controller")}
        </Button>
      </div>
      {user.permissions?.includes("controllers.manage") && (
        <button
          className="circuit-edit"
          disabled={locked}
          onClick={() => navigate(assignmentPath(group))}
        >
          <Pencil size={14} />
          {t("Edit assignment")}
        </button>
      )}
      {bulbsOpen && (
        <ConnectedBulbs group={group} close={() => setBulbsOpen(false)} />
      )}
    </section>
  );
}
