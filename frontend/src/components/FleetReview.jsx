import { useState } from "react";
import { Link } from "react-router-dom";
import { useApp, useQuery } from "../context";
import { Button, QueryState } from "./UI";
import { gatewayLink } from "../channel";
import { stamp } from "../api";
export default function FleetReview({ groups, device }) {
  const { t, config } = useApp(),
    [open, setOpen] = useState(false),
    [page, go] = useState(1);
  const activity = useQuery(open ? "/equipment/activity" : null, {
    page,
    device_id: device || undefined,
  });
  const review = groups.filter(
    (g) =>
      !g.ct_key ||
      g.sensor_shared ||
      g.review_required ||
      g.review_due ||
      !g.bulb_count,
  );
  return (
    <div className="panel fleet-pick">
      <details>
        <summary>
          {t("Equipment needing review")} ({review.length})
        </summary>
        <p>
          <Link to="/manage-bulbs?unassigned=1">
            {t("Find unassigned bulbs")}
          </Link>
        </p>
        <ul>
          {review.map((g) => (
            <li key={g.id}>
              <Link to={"/calibration?group=" + g.id}>
                {g.device_id} / {g.relay_key} · {g.name}
              </Link>{" "}
              —{" "}
              {!g.ct_key
                ? t("Missing current sensor")
                : g.sensor_shared
                  ? t("Shared current sensor")
                  : !g.bulb_count
                    ? t("No bulbs assigned")
                    : g.review_due
                      ? t("Periodic calibration review due")
                      : t("Recalibration recommended")}
            </li>
          ))}
        </ul>
      </details>
      {device && (
        <details>
          <summary>
            {t("View history")} · {device}
          </summary>
          <ul>
            {groups.map((group) => {
              const link = gatewayLink(group, config);
              const label = group.relay_key + " · " + group.name;
              return (
                <li key={group.id}>
                  {link ? (
                    <Link to={link + "#electrical-history"}>{label}</Link>
                  ) : (
                    label
                  )}
                  {group.last_calibrated_at &&
                    " · " +
                      t("Last calibrated") +
                      " " +
                      stamp(group.last_calibrated_at)}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{t("Activity history")}</summary>
        {open && (
          <QueryState query={activity}>
            <ol>
              {activity.data?.rows.map((r) => (
                <li key={r.id}>
                  {stamp(r.created_at)} · {r.actor || "System"} · {r.action}{" "}
                  {r.device_id || ""}
                  {r.bulb_id ? " · Bulb #" + r.bulb_id : ""}
                </li>
              ))}
            </ol>
            {activity.data?.rows.length === 0 && (
              <p>No equipment changes recorded.</p>
            )}
            <div className="eq-actions">
              {page > 1 && (
                <Button variant="secondary" onClick={() => go(page - 1)}>
                  Previous
                </Button>
              )}
              {activity.data?.more && (
                <Button variant="secondary" onClick={() => go(page + 1)}>
                  Next
                </Button>
              )}
            </div>
          </QueryState>
        )}
      </details>
    </div>
  );
}
