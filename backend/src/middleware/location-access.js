import { QueryTypes } from "sequelize";
import { sequelize } from "../config/database.js";
import { ApiError } from "./errors.js";

const select = (sql, bind) =>
  sequelize.query(sql, { bind, type: QueryTypes.SELECT });
const reject = () => {
  throw new ApiError(
    403,
    "This action is outside the account’s assigned location.",
  );
};
const hardware = "[-A-Za-z0-9_]+";
const exclusiveController = `SELECT c.id FROM equipment_controllers c JOIN divisions d ON d.id=c.division_id
  WHERE d.location_id=$1 AND NOT EXISTS (SELECT 1 FROM equipment_relays r JOIN divisions other ON other.id=r.division_id
    WHERE r.controller_id=c.id AND other.location_id<>$1)`;
const relations = {
  controller: exclusiveController + " AND c.id=ANY($2::int[])",
  sensor:
    "SELECT s.id FROM equipment_sensors s WHERE s.controller_id IN (" +
    exclusiveController +
    ") AND s.id=ANY($2::int[])",
  override:
    "SELECT o.id FROM automation_overrides o JOIN equipment_relays r ON r.id=o.group_id JOIN divisions d ON d.id=r.division_id WHERE d.location_id=$1 AND o.id=ANY($2::int[])",
  group:
    "SELECT r.id FROM equipment_relays r JOIN divisions d ON d.id=r.division_id WHERE d.location_id=$1 AND r.id=ANY($2::int[])",
  division:
    "SELECT id FROM divisions WHERE location_id=$1 AND id=ANY($2::int[])",
  bulb: "SELECT b.id FROM bulbs b JOIN divisions d ON d.id=b.division_id WHERE d.location_id=$1 AND b.id=ANY($2::int[])",
};
function localQuery(req, key, site) {
  const current = req.query;
  if (current[key] && String(current[key]) !== String(site)) reject();
  Object.defineProperty(req, "query", {
    configurable: true,
    value: { ...current, [key]: String(site) },
  });
}
function project(res, fn) {
  const json = res.json.bind(res);
  res.json = (value) => json(res.statusCode >= 400 ? value : fn(value));
}
export async function enforceLocation(req, res) {
  if (req.user.access_role !== "LOCATION_ADMIN") return;
  const site = req.user.access_location_id;
  if (!site) reject();
  const route = req.originalUrl.split("?")[0].replace(/\/$/, ""),
    get = req.method === "GET";
  const body = req.body || {};
  async function check(kind, ids) {
    const values = [...new Set(ids.map(Number))];
    if (
      !values.length ||
      !values.every(
        (x) => Number.isSafeInteger(x) && x > 0 && x <= 2147483647,
      ) ||
      (await select(relations[kind], [site, values])).length !== values.length
    )
      reject();
  }
  const checkSite = (id) => {
    if (Number(id) !== site) reject();
  };
  if (get && route === "/api/config") {
    const allowed = new Set(
      (
        await select(
          "SELECT c.device_id,r.relay_key,r.ct_key FROM equipment_relays r JOIN divisions d ON d.id=r.division_id JOIN equipment_controllers c ON c.id=r.controller_id WHERE d.location_id=$1",
          [site],
        )
      ).map((r) => [r.device_id, r.relay_key, r.ct_key].join("/")),
    );
    const inSite = (c) => c && allowed.has([c.device, c.relay, c.ct].join("/"));
    project(res, (v) => ({
      ...v,
      stage2_channels: v.stage2_channels.filter(inSite),
      stage2_legacy_channel: inSite(v.stage2_legacy_channel)
        ? v.stage2_legacy_channel
        : null,
    }));
    return;
  }
  if (
    route === "/api/auth/profile" ||
    (get && route === "/api/electricity/rate")
  )
    return;
  if (route.startsWith("/api/field/")) {
    localQuery(req, "location_id", site);
    return;
  }
  if (get && route === "/api/workspace/locations") {
    project(res, (v) => ({
      locations: v.locations.filter((l) => l.id === site),
    }));
    return;
  }
  if (get && ["/api/workspace/search", "/api/workspace/map"].includes(route)) {
    localQuery(req, "location", site);
    return;
  }
  if (get && route === "/api/equipment") {
    const exclusive = new Set(
      (await select(exclusiveController, [site])).map((c) => c.id),
    );
    project(res, (v) => {
      const divisions = v.divisions.filter((d) => d.location_id === site),
        ids = new Set(divisions.map((d) => d.id));
      const groups = v.groups.filter((g) => g.location_id === site),
        controllers = v.controllers.filter(
          (c) =>
            ids.has(c.division_id) ||
            groups.some((g) => g.controller_id === c.id),
        );
      const sensors = new Set(groups.map((g) => g.sensor_id)),
        locations = v.locations.filter((l) => l.id === site);
      return {
        divisions,
        groups,
        locations,
        controllers: controllers.map((c) => ({
          ...c,
          active_faults: exclusive.has(c.id) ? c.active_faults : undefined,
        })),
        sensors: v.sensors.filter(
          (s) => exclusive.has(s.controller_id) || sensors.has(s.id),
        ),
        organizations: v.organizations.filter((o) =>
          locations.some((l) => l.organization_id === o.id),
        ),
      };
    });
    return;
  }
  if (get && route === "/api/locations") {
    localQuery(req, "location_id", site);
    return;
  }
  if (
    get &&
    [
      "/api/monitoring/summary",
      "/api/electricity/cost-summary",
      "/api/analytics/circuits",
      "/api/analytics/consumption",
      "/api/analytics/cost",
      "/api/analytics/status-distribution",
      "/api/alerts",
      "/api/alerts/maintenance",
      "/api/equipment/bulbs",
    ].includes(route)
  ) {
    localQuery(req, "location_id", site);
    return;
  }
  if (
    get &&
    [
      "/api/equipment/calibration-history",
      "/api/equipment/calibration-history/export",
    ].includes(route)
  ) {
    localQuery(req, "location", site);
    return;
  }
  let m = route.match(
    /^\/api\/(?:locations|automation\/sites|workspace\/locations)\/(\d+)(?:\/(?:divisions|corrections|forecast|marker))?$/,
  );
  if (m) {
    checkSite(m[1]);
    return;
  }
  m = route.match(
    /^\/api\/divisions\/(\d+)(?:\/(?:wattages|bulbs)(?:\/\d+)?)?$/,
  );
  if (get && m) {
    await check("division", [m[1]]);
    return;
  }
  m = route.match(
    /^\/api\/(?:bulbs\/(\d+)\/(?:overview(?:\/history)?|status|energy)|equipment\/bulbs\/(\d+))$/,
  );
  if (get && m) {
    await check("bulb", [m[1] || m[2]]);
    return;
  }
  m = route.match(
    /^\/api\/(?:equipment|automation)\/groups\/(\d+)(?:\/(bulbs|versions|preview))?$/,
  );
  if (m) {
    await check("group", [m[1]]);
    if (body.division_id) await check("division", [body.division_id]);
    return;
  }
  if (route === "/api/equipment/bulbs/change" && req.method === "POST") {
    await check(
      "bulb",
      Array.isArray(body.items) ? body.items.map((i) => i.id) : [],
    );
    if (body.changes?.group_id) await check("group", [body.changes.group_id]);
    return;
  }
  if (
    get &&
    ["/api/equipment/probe", "/api/equipment/connection"].includes(route)
  ) {
    const matches = await select(
      exclusiveController + " AND c.device_id=$2 AND c.archived_at IS NULL",
      [site, req.query.device_id ?? null],
    );
    if (!matches.length) reject();
    return;
  }
  if (get && route === "/api/equipment/activity") return;
  if (get && route === "/api/equipment/suggest") return;
  if (req.method === "POST" && route === "/api/equipment/bulbs/check-ids") {
    if (body.exclude_id) await check("bulb", [body.exclude_id]);
    return;
  }
  if (req.method === "POST" && route === "/api/equipment/controllers") {
    await check("division", [
      body.division_id,
      ...(Array.isArray(body.relays)
        ? body.relays.map((r) => r?.division_id).filter(Boolean)
        : []),
    ]);
    const existing = await select(
      "SELECT id FROM equipment_controllers WHERE device_id=$1",
      [body.device_id ?? null],
    );
    if (existing.length) await check("controller", [existing[0].id]);
    return;
  }
  if (route === "/api/equipment/draft") return;
  if (get && route === "/api/equipment/controllers/archived") {
    const ids = new Set(
      (await select(exclusiveController, [site])).map((c) => c.id),
    );
    project(res, (v) => ({ rows: v.rows.filter((c) => ids.has(c.id)) }));
    return;
  }
  m = route.match(
    /^\/api\/equipment\/controllers\/(\d+)(?:\/(?:health|lifecycle|relays))?$/,
  );
  if (m) {
    await check("controller", [
      m[1],
      ...(body.replacement_id ? [body.replacement_id] : []),
    ]);
    if (body.division_id) await check("division", [body.division_id]);
    return;
  }
  m = route.match(/^\/api\/equipment\/sensors\/(\d+)$/);
  if (m) {
    await check("sensor", [m[1]]);
    return;
  }
  if (
    route === "/api/automation/policy" ||
    route === "/api/automation/policy/preview"
  ) {
    const target = get ? req.query : body;
    if (target.scope === "location") checkSite(target.id);
    else if (["division", "controller", "circuit"].includes(target.scope))
      await check(target.scope === "circuit" ? "group" : target.scope, [
        target.id,
      ]);
    else reject();
    return;
  }
  m = route.match(/^\/api\/automation\/overrides\/(\d+)$/);
  if (m) {
    await check("override", [m[1]]);
    return;
  }
  if (route === "/api/automation" && get) {
    project(res, (v) => ({
      ...v,
      groups: v.groups.filter((g) => Number(g.location_id) === site),
      rotations: [],
      templates: v.templates?.filter((t) => !t.id),
    }));
    return;
  }
  if (
    req.method === "POST" &&
    ["/api/automation/save", "/api/automation/overrides"].includes(route)
  ) {
    await check("group", Array.isArray(body.groupIds) ? body.groupIds : []);
    return;
  }
  if (req.method === "POST" && route === "/api/admin/inventory/divisions") {
    checkSite(body.location_id);
    return;
  }
  if (req.method === "POST" && route === "/api/admin/inventory/bulbs") {
    await check("division", [body.division_id]);
    const matched = await select(
      "SELECT id FROM equipment_controllers WHERE device_id=$1",
      [body.bulb_code ?? null],
    );
    if (matched.length) await check("controller", [matched[0].id]);
    return;
  }
  if (get && route === "/api/admin/inventory") {
    project(res, (v) => ({
      locations: v.locations.filter((l) => l.id === site),
      divisions: v.divisions.filter((d) => d.location_id === site),
    }));
    return;
  }
  m = route.match(
    new RegExp(
      "^/api/stage2/channels/(" +
        hardware +
        ")/(" +
        hardware +
        ")/(" +
        hardware +
        ")(?:/.*)?$",
    ),
  );
  const report = get && route === "/api/equipment/calibration-history/record";
  const maintenance = route.match(
    new RegExp(
      "^/api/alerts/maintenance/(" + hardware + ")/(" + hardware + ")$",
    ),
  );
  // Calibration details select the recorded location inside their SQL query.
  if (report) return;
  if (m || maintenance) {
    const device = m?.[1] || maintenance?.[1] || req.query.device,
      relay = m?.[2] || maintenance?.[2] || req.query.relay,
      ct = m?.[3] || req.query.sensor || null;
    const found = await select(
      "SELECT r.id FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id JOIN divisions d ON d.id=r.division_id WHERE d.location_id=$1 AND c.device_id=$2 AND r.relay_key=$3 AND ($4::text IS NULL OR r.ct_key=$4)",
      [site, device, relay, ct],
    );
    if (!found.length) reject();
    return;
  }
  m = route.match(/^\/api\/alerts\/(\d+)\/acknowledge$/);
  if (m && req.method === "POST") {
    const found = await select(
      "SELECT i.id FROM equipment_incidents i JOIN equipment_relays r ON r.id=i.group_id JOIN divisions d ON d.id=r.division_id WHERE i.id=$1 AND d.location_id=$2",
      [m[1], site],
    );
    if (!found.length) reject();
    return;
  }
  reject();
}
