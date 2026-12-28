import { Router } from "express";
import { mapControl, mapStatus } from "../services/map-automation.js";
import { QueryTypes } from "sequelize";
import { z } from "zod";
import { sequelize, Location } from "../models/index.js";
import { authenticate } from "../middleware/auth.js";
import { permit } from "../middleware/access.js";
import { getStage2Storage } from "../services/stage2-store.js";
import { ApiError } from "../middleware/errors.js";
export const workspaceRouter = Router();
workspaceRouter.use(authenticate, permit("monitor"));
const select = (sql, bind = []) =>
  sequelize.query(sql, { bind, type: QueryTypes.SELECT });
workspaceRouter.get("/locations", async (_req, res) => {
  const locations = await select(
    "SELECT l.id,l.location_name AS name,l.organization_id,m.latitude,m.longitude FROM locations l LEFT JOIN location_markers m ON m.location_id=l.id ORDER BY l.location_name,l.id",
  );
  res.json({ locations });
});
workspaceRouter.put(
  "/locations/:id/marker",
  permit("controllers.manage"),
  async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const v = z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .strict()
      .parse(req.body);
    if (!(await Location.findByPk(id)))
      throw new ApiError(404, "Location not found.");
    await sequelize.query(
      "INSERT INTO location_markers(location_id,latitude,longitude,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(location_id) DO UPDATE SET latitude=EXCLUDED.latitude,longitude=EXCLUDED.longitude,updated_by=EXCLUDED.updated_by",
      { bind: [id, v.latitude, v.longitude, req.user.id] },
    );
    res.sendStatus(204);
  },
);
workspaceRouter.get("/search", async (req, res) => {
  const term = z.string().trim().min(1).max(100).parse(req.query.q);
  const location = req.query.location
    ? z.coerce.number().int().positive().parse(req.query.location)
    : null;
  const rows = await select(
    `WITH matches AS (
    SELECT l.location_name AS name,'Location' AS kind,'/locations/'||l.id AS href,l.id AS location_id,l.location_name AS terms FROM locations l
    UNION ALL SELECT d.division_name,'Street / division','/divisions/'||d.id,d.location_id,d.division_name FROM divisions d
    UNION ALL SELECT concat_ws(' · ',c.display_id,c.name),'Controller','/controllers?controller='||c.device_id,d.location_id,concat_ws(' ',c.device_id,c.display_id,c.name,c.kind) FROM equipment_controllers c JOIN divisions d ON d.id=c.division_id WHERE c.archived_at IS NULL
    UNION ALL SELECT r.name,'Relay group','/controllers?controller='||c.device_id||'&relay='||r.relay_key,d.location_id,concat_ws(' ',c.device_id,c.display_id,r.name,r.relay_key)
      FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id JOIN divisions d ON d.id=r.division_id WHERE c.archived_at IS NULL
    UNION ALL SELECT b.bulb_code||' · '||b.bulb_name,'Bulb','/bulbs/'||b.id||'/overview',d.location_id,concat_ws(' ',b.bulb_code,b.hardware_id,b.bulb_name)
      FROM bulbs b JOIN divisions d ON d.id=b.division_id WHERE b.is_active)
    SELECT name,kind,href FROM matches WHERE ($2::integer IS NULL OR location_id=$2) AND strpos(lower(terms),lower($1))>0
    ORDER BY CASE WHEN kind='Bulb' AND lower(split_part(name,' · ',1))=lower($1) THEN 0 WHEN lower(terms)=lower($1) THEN 1 ELSE 2 END,name,kind LIMIT 20`,
    [term, location],
  );
  res.json({ results: rows });
});
workspaceRouter.get("/map", async (req, res) => {
  const location = req.query.location
    ? z.coerce.number().int().positive().parse(req.query.location)
    : null;
  const markers = await select(
    `WITH sites AS (
    SELECT c.id AS controller_id,d.location_id FROM equipment_controllers c JOIN divisions d ON d.id=c.division_id WHERE c.archived_at IS NULL
    UNION SELECT r.controller_id,d.location_id FROM equipment_relays r JOIN divisions d ON d.id=r.division_id
  ) SELECT c.device_id,c.name,l.id AS location_id,l.location_name AS location,m.latitude,m.longitude,
    count(r.id)::int AS relays,
    bool_or(coalesce(lock.locked,false)) AS maintenance,
    bool_or(EXISTS(SELECT 1 FROM equipment_incidents i WHERE i.group_id=r.id AND i.recovered_at IS NULL AND i.code='offline')) AS offline,
    bool_or(EXISTS(SELECT 1 FROM equipment_incidents i WHERE i.group_id=r.id AND i.recovered_at IS NULL AND i.code NOT IN('offline','configuration'))) AS fault,
    coalesce(jsonb_agg(jsonb_build_object('relay',r.relay_key,'device',c.device_id,
      'program',ad.program,'receipt',ad.receipt,'generation',ad.generation,'last_try',ad.last_try,
      'version_id',ad.version_id,'fingerprint',ad.fingerprint,'override',active_override.item,'locked',coalesce(lock.locked,false),
      'last_cancel',(SELECT max(o.cancelled_at) FROM automation_overrides o WHERE o.group_id=r.id),
      'saved',EXISTS(SELECT 1 FROM automation_versions v WHERE v.group_id=r.id)) ORDER BY r.relay_key)
      FILTER(WHERE r.id IS NOT NULL),'[]'::jsonb) AS controls,
    coalesce(array_agg(c.device_id||'/'||r.relay_key||'/'||r.ct_key) FILTER(WHERE r.ct_key IS NOT NULL),ARRAY[]::text[]) AS ct_channels
    FROM sites s JOIN equipment_controllers c ON c.id=s.controller_id JOIN locations l ON l.id=s.location_id
    LEFT JOIN location_markers m ON m.location_id=l.id
    LEFT JOIN equipment_relays r ON r.controller_id=c.id AND r.division_id IN(SELECT id FROM divisions WHERE location_id=l.id)
    LEFT JOIN equipment_maintenance lock ON lock.group_id=r.id
    LEFT JOIN automation_delivery ad ON ad.group_id=r.id
    LEFT JOIN LATERAL (SELECT jsonb_build_object('kind',o.kind,'state',o.state,'active_from',o.active_from) AS item
      FROM automation_overrides o WHERE o.group_id=r.id AND o.cancelled_at IS NULL AND o.active_from<=now()
      AND (o.expires_at IS NULL OR o.expires_at>now()) ORDER BY CASE WHEN o.kind='manual' THEN 0 ELSE 1 END,o.id DESC LIMIT 1) active_override ON true
    WHERE c.archived_at IS NULL AND ($1::integer IS NULL OR l.id=$1) GROUP BY c.id,l.id,m.latitude,m.longitude ORDER BY l.location_name,c.name`,
    [location],
  );
  const store = getStage2Storage(),
    now = Date.now();
  for (const m of markers) {
    const samples = m.ct_channels
      .map((key) =>
        store?.one(
          "SELECT t.time,t.state FROM telemetry t JOIN captures c USING(channel,id) WHERE channel=? AND c.known=1 ORDER BY time DESC,id DESC LIMIT 1",
          key,
        ),
      )
      .filter(Boolean);
    const fresh = samples.filter(
      (s) =>
        now - s.time >= -5000 &&
        now - s.time <= 90000 &&
        ["ON", "OFF"].includes(s.state),
    );
    m.load_updated_at = samples.length
      ? new Date(Math.max(...samples.map((s) => s.time))).toISOString()
      : null;
    m.load =
      fresh.length === m.relays && fresh.length
        ? fresh.every((s) => s.state === fresh[0].state)
          ? fresh[0].state
          : "MIXED"
        : null;
    m.override_requested = m.controls.some((r) => r.override);
    m.schedule_saved = m.controls.some((r) => r.saved);
    m.controls = m.controls.map((r) => mapControl(r, now));
    m.status = mapStatus(m);
  }
  res.json({ markers });
});

// Organizations group locations inside this shared portal. Existing user roles apply workspace-wide.
workspaceRouter.get("/organizations", async (_req, res) => {
  res.json({
    organizations: await select(
      "SELECT id,name,revision FROM organizations ORDER BY lower(name),id",
    ),
  });
});
const organizationName = z.string().trim().min(1).max(120);
async function nameChange(sql, params) {
  try {
    return await select(sql, params);
  } catch (e) {
    if (e.original?.code === "23505")
      throw new ApiError(409, "An organization with that name already exists.");
    throw e;
  }
}
workspaceRouter.post(
  "/organizations",
  permit("controllers.manage"),
  async (req, res) => {
    const { name } = z
      .object({ name: organizationName })
      .strict()
      .parse(req.body);
    const [row] = await nameChange(
      "INSERT INTO organizations(name) VALUES($1) RETURNING id,name,revision",
      [name],
    );
    res.status(201).json(row);
  },
);
workspaceRouter.put(
  "/organizations/:id",
  permit("controllers.manage"),
  async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { name, revision } = z
      .object({ name: organizationName, revision: z.number().int().positive() })
      .strict()
      .parse(req.body);
    const [row] = await nameChange(
      "UPDATE organizations SET name=$2,revision=revision+1 WHERE id=$1 AND revision=$3 RETURNING id,name,revision",
      [id, name, revision],
    );
    if (!row)
      throw new ApiError(
        409,
        "This organization changed. Refresh and try again.",
      );
    res.json(row);
  },
);
workspaceRouter.delete(
  "/organizations/:id",
  permit("controllers.manage"),
  async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { revision } = z
      .object({ revision: z.number().int().positive() })
      .strict()
      .parse(req.body);
    try {
      const [deleted] = await select(
        "DELETE FROM organizations o WHERE o.id=$1 AND o.revision=$2 AND NOT EXISTS(SELECT 1 FROM locations WHERE organization_id=o.id) RETURNING id",
        [id, revision],
      );
      if (!deleted)
        throw new ApiError(
          409,
          "Refresh this organization and reassign its locations before removing it.",
        );
    } catch (error) {
      if (error.original?.code === "23503")
        throw new ApiError(
          409,
          "Reassign this organization's locations before removing it.",
        );
      throw error;
    }
    res.sendStatus(204);
  },
);
workspaceRouter.put(
  "/locations/:id/organization",
  permit("controllers.manage"),
  async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id),
      ref = z.number().int().positive().nullable();
    const { organization, previous } = z
      .object({ organization: ref, previous: ref })
      .strict()
      .parse(req.body);
    let changed;
    try {
      changed = await select(
        `UPDATE locations SET organization_id=$2 WHERE id=$1 AND organization_id IS NOT DISTINCT FROM $3::integer
    AND ($2::integer IS NULL OR EXISTS(SELECT 1 FROM organizations WHERE id=$2)) RETURNING id`,
        [id, organization, previous],
      );
    } catch (error) {
      if (error.original?.code === "23503")
        throw new ApiError(
          409,
          "This organization changed. Refresh and select it again.",
        );
      throw error;
    }
    if (!changed.length)
      throw new ApiError(
        409,
        "This assignment changed. Refresh and select the location again.",
      );
    res.sendStatus(204);
  },
);
