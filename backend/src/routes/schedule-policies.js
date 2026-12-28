import { z } from "zod";
import { sequelize } from "../config/database.js";
import { ApiError } from "../middleware/errors.js";
import {
  query,
  exec,
  groupList,
  savedGroups,
  siteFor,
  correctionsFor,
} from "../services/automation.js";
import {
  calendar,
  dayAt,
  shift,
  instant,
  windows,
  fixed,
} from "../services/automation-time.js";

const targetSchema = z.object({
  scope: z.enum(["location", "division", "controller", "circuit"]),
  id: z.coerce.number().int().positive(),
});
const columns = {
  location: "location_id",
  division: "division_id",
  controller: "controller_id",
  circuit: "group_id",
};
const setting = z.object({
  mode: z.enum(["inherit", "manual", "fixed", "solar"]),
  onMinute: z.number().int().min(0).max(1439).default(1080),
  offMinute: z.number().int().min(0).max(1439).default(360),
  sunsetOffset: z.number().int().min(-720).max(720).default(-15),
  sunriseOffset: z.number().int().min(-720).max(720).default(15),
  days: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .default([0, 1, 2, 3, 4, 5, 6]),
});
function payload(value) {
  if (value.mode === "manual" || value.mode === "inherit")
    return { intervals: [] };
  const interval = fixed(value.onMinute, value.offMinute, [
    ...new Set(value.days),
  ]);
  if (value.mode === "solar") {
    interval.start = { basis: "sunset", minute: 0, offset: value.sunsetOffset };
    interval.end = { basis: "sunrise", minute: 0, offset: value.sunriseOffset };
  }
  return { intervals: [interval] };
}
async function target(input) {
  const { scope, id } = targetSchema.parse(input),
    column = columns[scope];
  const groups = (await groupList()).filter(
    (g) => Number(scope === "circuit" ? g.id : g[column]) === id,
  );
  if (!groups.length)
    throw new ApiError(
      404,
      "No active relay groups were found for this schedule target.",
    );
  return { scope, id, column, groups };
}
async function current(t, transaction) {
  const [row] = await query(
    `SELECT mode,payload,updated_at::text AS revision FROM automation_scope_policies WHERE ${t.column}=$1`,
    [t.id],
    transaction,
  );
  if (row || t.scope !== "circuit") return row ?? null;
  const [custom] = await query(
    "SELECT 'custom' AS mode,v.payload,concat('v',v.id) AS revision FROM automation_delivery d JOIN automation_versions v ON v.id=d.version_id WHERE d.group_id=$1",
    [t.id],
    transaction,
  );
  return custom ?? null;
}
function spans(policy, site, corr, from, to) {
  try {
    return windows(policy, site, corr, from, to);
  } catch (e) {
    throw new ApiError(400, e.message);
  }
}
export function registerSchedulePolicies(r, { read, write }) {
  r.get("/policy", read, async (req, res) => {
    const t = await target(req.query),
      explicit = await current(t);
    const byId = new Map(
      (await savedGroups()).map((row) => [row.group_id, row]),
    );
    res.json({
      scope: t.scope,
      id: t.id,
      explicit,
      groups: t.groups.map((g) => ({
        id: g.id,
        name: g.name,
        mode: byId.get(g.id)?.policy_mode ?? "manual",
        source: byId.get(g.id)?.policy_scope ?? null,
      })),
    });
  });
  r.post("/policy/preview", read, async (req, res) => {
    const t = await target(req.body),
      choice = setting.parse(req.body),
      policy = payload(choice);
    const site = await siteFor(t.groups[0].location_id),
      corr = await correctionsFor(t.groups[0].location_id);
    const now = Date.now(),
      today = dayAt(now, site.timezone),
      dates = Array.from({ length: 7 }, (_, n) => shift(today, n));
    const from = instant(shift(today, -2), 0, site.timezone),
      to = instant(shift(today, 9), 0, site.timezone);
    const { spans: all, skipped } = spans(policy, site, corr, from, to);
    const next = all
      .flatMap(([a, b]) => [
        { at: a, state: "ON" },
        { at: b, state: "OFF" },
      ])
      .find((v) => v.at > now && v.at < to);
    const sun = site.latitude == null ? [] : calendar(today, 8, site, corr);
    res.json({
      site,
      skipped,
      next,
      days: dates.map((day, n) => ({
        day,
        sunset: sun[n]?.sunset ?? null,
        sunriseTomorrow: sun[n + 1]?.sunrise ?? null,
        intervals: all
          .filter(([a]) => dayAt(a, site.timezone) === day)
          .map(([on, off]) => ({ on, off, hours: (off - on) / 3600000 })),
      })),
    });
  });
  r.put("/policy", write, async (req, res) => {
    const t = await target(req.body),
      choice = setting.parse(req.body),
      policy = payload(choice);
    const revision = z.string().max(100).nullable().parse(req.body.revision);
    if (choice.mode === "solar" || choice.mode === "fixed") {
      for (const locationId of new Set(t.groups.map((g) => g.location_id))) {
        const site = await siteFor(locationId),
          corrections = await correctionsFor(locationId);
        spans(
          policy,
          site,
          corrections,
          Date.now() - 86400000,
          Date.now() + 366 * 86400000,
        );
      }
    }
    await sequelize.transaction(async (tx) => {
      await query("SELECT pg_advisory_xact_lock(805013)", [], tx);
      const before = await current(t, tx);
      if ((before?.revision ?? null) !== revision)
        throw new ApiError(
          409,
          "This schedule changed. Refresh and review it again.",
        );
      if (choice.mode === "inherit")
        await exec(
          `DELETE FROM automation_scope_policies WHERE ${t.column}=$1`,
          [t.id],
          tx,
        );
      else
        await exec(
          `INSERT INTO automation_scope_policies(${t.column},mode,payload,actor) VALUES($1,$2,$3::jsonb,$4)
          ON CONFLICT(${t.column}) DO UPDATE SET mode=EXCLUDED.mode,payload=EXCLUDED.payload,actor=EXCLUDED.actor,updated_at=clock_timestamp()`,
          [t.id, choice.mode, JSON.stringify(policy), req.user.email],
          tx,
        );
      if (t.scope === "circuit")
        await exec(
          "UPDATE automation_delivery SET version_id=NULL WHERE group_id=$1",
          [t.id],
          tx,
        );
      await exec(
        "INSERT INTO equipment_activity(actor_id,action,group_id,details) VALUES($1,'schedule_policy',$2,$3::jsonb)",
        [
          req.user.id,
          t.scope === "circuit" ? t.id : null,
          JSON.stringify({
            scope: t.scope,
            target: t.id,
            previous: before?.mode ?? "inherit",
            mode: choice.mode,
            policy,
          }),
        ],
        tx,
      );
    });
    res.sendStatus(204);
  });
}
