import { registerSchedulePolicies } from "./schedule-policies.js";
import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { permit } from "../middleware/access.js";
import { ApiError } from "../middleware/errors.js";
import { sequelize } from "../config/database.js";
import {
  query,
  exec,
  groupList,
  siteFor,
  correctionsFor,
  currentOverrides,
  recordManualOverride,
  buildPlan,
  savedGroups,
} from "../services/automation.js";
import {
  scheduleSchema,
  daySchema,
  dayAt,
  shift,
  windows,
  calendar,
  instant,
  solarDay,
  fixed,
} from "../services/automation-time.js";
export const automationRouter = Router();
const r = automationRouter,
  read = permit("monitor"),
  write = permit("schedules"),
  control = permit("switch");
r.use(authenticate);
const id = z.coerce.number().int().positive();
const ids = z
  .array(id)
  .min(1)
  .max(100)
  .refine((x) => new Set(x).size === x.length);
const date = z.string().refine((s) => !Number.isNaN(Date.parse(s)));
const time = z.number().int().min(0).max(1439);
const siteSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z
    .string()
    .min(1)
    .max(64)
    .refine((t) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: t });
        return true;
      } catch {
        return false;
      }
    }),
});
const correction = z
  .object({ day: daySchema, sunrise: time, sunset: time })
  .refine((x) => x.sunrise !== x.sunset);
const allDays = [0, 1, 2, 3, 4, 5, 6];
const defaults = [
  ["Normal streetlight", fixed(1080, 360)],
  [
    "Sunset to sunrise",
    {
      ...fixed(0, 0),
      start: { basis: "sunset", minute: 0, offset: 0 },
      end: { basis: "sunrise", minute: 0, offset: 0 },
    },
  ],
  ["High-mast economy", fixed(1080, 1320)],
  ["Full brightness", fixed(1080, 360)],
  ["Residential area", fixed(1110, 345)],
  ["Commercial area", fixed(1080, 1380)],
  ["Festival lighting", fixed(1020, 120)],
  ["Rainy weather", fixed(960, 360)],
].map(([name, interval]) => ({ name, payload: { intervals: [interval] } }));
const actor = (req) => req.user.email;
function invalid(message) {
  throw new ApiError(400, message);
}
async function groupBy(idVal) {
  const group = (await groupList()).find((g) => g.id === id.parse(idVal));
  if (!group) throw new ApiError(404, "Choose a registered relay group.");
  return group;
}
function validate(policy, site, corrections, from, to) {
  try {
    return windows(policy, site, corrections, from, to);
  } catch (e) {
    invalid(e.message);
  }
}
async function checked(group, policy) {
  const site = await siteFor(group.location_id),
    corrections = await correctionsFor(group.location_id),
    now = Date.now();
  validate(policy, site, corrections, now - 86400000, now + 366 * 86400000);
  for (const i of policy.intervals) {
    if (i.from && Date.parse(i.from) > now + 365 * 86400000) {
      const start = Date.parse(i.from) - 86400000;
      validate(policy, site, corrections, start, start + 366 * 86400000);
    }
  }
}
registerSchedulePolicies(r, { read, write });
r.get("/", read, async (req, res) => {
  const [groups, deliveries, versions, templates, rotations, overrides] =
    await Promise.all([
      groupList(),
      savedGroups(),
      query(
        "SELECT DISTINCT ON (group_id) id,group_id,payload,created_at FROM automation_versions ORDER BY group_id,id DESC",
      ),
      query("SELECT id,name,payload FROM automation_templates ORDER BY name"),
      query("SELECT * FROM automation_rotations ORDER BY id"),
      query(
        "SELECT * FROM automation_overrides WHERE cancelled_at IS NULL AND (expires_at IS NULL OR expires_at>now()) ORDER BY id DESC",
      ),
    ]);
  res.json({
    groups: groups.map((g) => ({
      ...g,
      draft: versions.find((v) => v.group_id === g.id) ?? null,
      delivery: deliveries.find((d) => d.group_id === g.id) ?? null,
      overrides: overrides.filter((o) => o.group_id === g.id),
    })),
    templates: [...defaults, ...templates],
    rotations,
  });
});
r.get("/sites/:id", read, async (req, res) => {
  const n = id.parse(req.params.id),
    site = await siteFor(n);
  const start = req.query.start
    ? daySchema.parse(req.query.start)
    : dayAt(Date.now(), site.timezone);
  const days = z.coerce
    .number()
    .int()
    .min(1)
    .max(365)
    .parse(req.query.days || 365);
  res.json({
    site,
    rows:
      site.latitude == null
        ? []
        : calendar(start, days, site, await correctionsFor(n)),
  });
});
r.put("/sites/:id", write, async (req, res) => {
  const n = id.parse(req.params.id),
    s = siteSchema.parse(req.body);
  if (!(await query("SELECT id FROM locations WHERE id=$1", [n])).length)
    throw new ApiError(404, "Location not found.");
  await exec(
    "INSERT INTO automation_sites VALUES($1,$2,$3,$4) ON CONFLICT(location_id) DO UPDATE SET latitude=$2,longitude=$3,timezone=$4",
    [n, s.latitude, s.longitude, s.timezone],
  );
  res.sendStatus(204);
});
async function saveSolar(n, rows, source) {
  if ((await siteFor(n)).latitude == null)
    invalid("Save the site coordinates first.");
  if (
    !rows.length ||
    rows.length > 366 ||
    new Set(rows.map((r) => r.day)).size !== rows.length
  )
    invalid("Use one row per date and at most 366 days.");
  await sequelize.transaction(async (transaction) => {
    for (const row of rows) {
      const x = correction.parse(row);
      await exec(
        "INSERT INTO solar_corrections VALUES($1,$2,$3,$4,$5) ON CONFLICT(location_id,day) DO UPDATE SET sunrise=$3,sunset=$4,source=$5 WHERE solar_corrections.source <> 'operator' OR excluded.source='operator'",
        [n, x.day, x.sunrise, x.sunset, source],
        transaction,
      );
    }
  });
}
r.post("/sites/:id/corrections", write, async (req, res) => {
  await saveSolar(
    id.parse(req.params.id),
    z.array(correction).min(1).max(366).parse(req.body.rows),
    "operator",
  );
  res.sendStatus(204);
});
r.post("/sites/:id/forecast", write, async (req, res) => {
  const n = id.parse(req.params.id),
    site = await siteFor(n);
  if (site.latitude == null) invalid("Save the site coordinates first.");
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  for (const [k, v] of Object.entries({
    latitude: site.latitude,
    longitude: site.longitude,
    timezone: site.timezone,
    daily: "sunrise,sunset",
    forecast_days: 7,
  }))
    url.searchParams.set(k, v);
  let data;
  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (!resp.ok) throw Error();
    data = (await resp.json()).daily;
  } catch {
    throw new ApiError(
      502,
      "Solar provider unavailable. Calculated sunrise and sunset remain available.",
    );
  }
  const readTime = (t) => {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(t))
      invalid("Provider returned an incomplete solar date.");
    return +t.slice(11, 13) * 60 + +t.slice(14, 16);
  };
  if (
    !Array.isArray(data?.time) ||
    !Array.isArray(data?.sunrise) ||
    !Array.isArray(data?.sunset)
  )
    throw new ApiError(502, "Solar provider returned an incomplete calendar.");
  const rows = data.time.map((day, i) => ({
    day,
    sunrise: readTime(data.sunrise[i]),
    sunset: readTime(data.sunset[i]),
  }));
  await saveSolar(n, rows, "Open-Meteo");
  res.json({ updated: rows.length });
});
r.get("/groups/:id/versions", read, async (req, res) =>
  res.json(
    await query(
      "SELECT id,payload,actor,created_at FROM automation_versions WHERE group_id=$1 ORDER BY id DESC LIMIT 100",
      [id.parse(req.params.id)],
    ),
  ),
);
r.post("/groups/:id/preview", read, async (req, res) => {
  const g = await groupBy(req.params.id),
    policy = scheduleSchema.parse(req.body.policy),
    days = z
      .number()
      .int()
      .min(1)
      .max(7)
      .parse(req.body.days ?? 1);
  const from = Date.now(),
    to = from + days * 86400000;
  const p = validate(
    policy,
    await siteFor(g.location_id),
    await correctionsFor(g.location_id),
    from,
    to,
  );
  const hours = p.spans.reduce((s, [a, b]) => s + (b - a) / 3600000, 0),
    kwh = (hours * g.watts) / 1000;
  const [rate] = await query(
    "SELECT unit_cost FROM electricity_rates WHERE effective_from<=now() ORDER BY effective_from DESC,id DESC LIMIT 1",
  );
  res.json({ ...p, hours, kwh, cost: rate ? kwh * rate.unit_cost : null });
});
r.post("/save", write, async (req, res) => {
  const groups = ids.parse(req.body.groupIds),
    policy = scheduleSchema.parse(req.body.policy),
    sync = z.boolean().parse(req.body.sync ?? false);
  const current = await groupList(),
    validatedSites = new Set();
  for (const n of groups) {
    const g = current.find((x) => x.id === n);
    if (!g) invalid("A selected group no longer exists.");
    if (!validatedSites.has(g.location_id)) {
      await checked(g, policy);
      validatedSites.add(g.location_id);
    }
  }
  const saved = await sequelize.transaction(async (transaction) => {
    const out = [];
    await query("SELECT pg_advisory_xact_lock(805013)", [], transaction);
    for (const n of [...groups].sort((a, b) => a - b)) {
      const [v] = await query(
        "INSERT INTO automation_versions(group_id,payload,actor) VALUES($1,$2::jsonb,$3) RETURNING id",
        [n, JSON.stringify(policy), actor(req)],
        transaction,
      );
      out.push(v.id);
      if (sync) {
        await exec("DELETE FROM automation_scope_policies WHERE group_id=$1", [n], transaction);
        await exec(
          "INSERT INTO automation_delivery(group_id,version_id) VALUES($1,$2) ON CONFLICT(group_id) DO UPDATE SET version_id=$2,fingerprint=NULL,receipt=NULL",
          [n, v.id],
          transaction,
        );
      }
    }
    return out;
  });
  res.status(201).json({ versions: saved, sync });
});
r.post("/templates", write, async (req, res) => {
  const name = z.string().trim().min(2).max(80).parse(req.body.name),
    policy = scheduleSchema.parse(req.body.policy);
  if (defaults.some((t) => t.name === name))
    invalid("Choose a new template name.");
  await exec(
    "INSERT INTO automation_templates(name,payload,actor) VALUES($1,$2::jsonb,$3) ON CONFLICT(name) DO UPDATE SET payload=$2,actor=$3",
    [name, JSON.stringify(policy), actor(req)],
  );
  res.sendStatus(204);
});
r.post("/overrides", control, async (req, res) => {
  const groupIds = ids.parse(req.body.groupIds),
    state = z.enum(["ON", "OFF"]).parse(req.body.state ?? "ON"),
    kind = z.enum(["rain","manual"]).parse(req.body.kind ?? "rain"),
    duration = z
      .union([
        z.number().int().min(1).max(10080),
        z.enum(["cancel", "sunrise", "sunset", "next"]),
      ])
      .parse(req.body.duration);
  const now = Date.now(),
    records = [];
  for (const n of groupIds) {
    const g = await groupBy(n),
      site = await siteFor(g.location_id);
    let end = null;
    if (typeof duration === "number") end = now + duration * 60000;
    else if (duration === "next") {
      const [v] = await savedGroups(n);
      if (!v?.payload?.intervals?.length) invalid("Save and sync a schedule for this group first.");
      end = windows(
        v.payload,
        site,
        await correctionsFor(g.location_id),
        now,
        now + 8 * 86400000,
      )
        .spans.flat()
        .find((t) => t > now + 1000 && t < now + 8 * 86400000);
      if (!end)
        invalid("No schedule change is available in the next seven days.");
    } else if (duration !== "cancel") {
      if (site.latitude == null)
        invalid("Save coordinates to use solar expiry.");
      const corr = await correctionsFor(g.location_id),
        today = dayAt(now, site.timezone);
      for (let n = 0; n < 3 && !end; n++) {
        const day = shift(today, n),
          m = solarDay(day, site, corr[day])[duration];
        const t = m == null ? null : instant(day, m, site.timezone);
        if (t > now) end = t;
      }
      if (!end) invalid("No upcoming solar event is available for this site.");
    }
    records.push([n, end ? new Date(end) : null]);
  }
  await sequelize.transaction(async (t) => {
    for (const [n, end] of records.sort((a,b)=>a[0]-b[0])) {
      if (kind==="manual") {await recordManualOverride(n,state,end,actor(req),t);continue;}
      await exec(
        "INSERT INTO automation_overrides(group_id,kind,state,expires_at,actor) VALUES($1,'rain',$2,$3,$4)",
        [n, state, end, actor(req)],
        t,
      );
    }
  });
  res.sendStatus(201);
});
r.delete("/overrides/:id", control, async (req, res) => {
  await exec(
    "UPDATE automation_overrides SET cancelled_at=now() WHERE id=$1 AND cancelled_at IS NULL",
    [id.parse(req.params.id)],
  );
  res.sendStatus(204);
});
r.post("/rotations", write, async (req, res) => {
  const groups = ids.parse(req.body.groupIds),
    target = z.number().int().min(1).max(groups.length).parse(req.body.target),
    strategy = z.enum(["fixed", "daily", "hours"]).parse(req.body.strategy);
  const name = z.string().trim().min(1).max(80).parse(req.body.name);
  const actual = await groupList();
  if (groups.some((n) => !actual.some((g) => g.id === n)))
    invalid("Unknown relay group.");
  await sequelize.transaction(async (transaction) => {
    await exec(
      "LOCK TABLE automation_rotations IN SHARE ROW EXCLUSIVE MODE",
      [],
      transaction,
    );
    if (
      (
        await query(
          "SELECT id FROM automation_rotations WHERE group_ids && $1::int[]",
          [groups],
          transaction,
        )
      ).length
    )
      invalid("A selected group already belongs to a rotation.");
    await exec(
      "INSERT INTO automation_rotations(name,group_ids,target,strategy,actor) VALUES($1,$2::int[],$3,$4,$5)",
      [name, groups, target, strategy, actor(req)],
      transaction,
    );
  });
  res.sendStatus(201);
});
r.delete("/rotations/:id", write, async (req, res) => {
  await exec("DELETE FROM automation_rotations WHERE id=$1", [
    id.parse(req.params.id),
  ]);
  res.sendStatus(204);
});
