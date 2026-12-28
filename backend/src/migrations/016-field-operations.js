const roles = "'SUPER_ADMIN','ADMINISTRATOR','OPERATOR','TECHNICIAN','VIEWER'";
export async function up({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      `
    ALTER TABLE users DROP CONSTRAINT users_access_role_check,
      ADD COLUMN access_location_id integer REFERENCES locations(id),
      ADD CONSTRAINT users_access_role_check CHECK(access_role IN (${roles},'LOCATION_ADMIN')),
      ADD CONSTRAINT users_site_role CHECK ((access_role IS NOT DISTINCT FROM 'LOCATION_ADMIN') = (access_location_id IS NOT NULL));
    CREATE TABLE service_tickets (
      id bigserial PRIMARY KEY, incident_id bigint UNIQUE NOT NULL REFERENCES equipment_incidents(id),
      status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','assigned','repairing','repaired','verified','closed')),
      technician text, cost numeric(14,2) CHECK(cost>=0), components text, notes text, verification text,
      revision integer NOT NULL DEFAULT 1, changed_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX service_tickets_pending ON service_tickets(status,id DESC);
    CREATE TABLE ticket_events (
      id bigserial PRIMARY KEY,ticket_id bigint NOT NULL REFERENCES service_tickets(id),status text NOT NULL,
      actor_id integer REFERENCES users(id),recorded_at timestamptz NOT NULL DEFAULT now(),details jsonb NOT NULL DEFAULT '{}');
    CREATE INDEX ticket_event_history ON ticket_events(ticket_id,id);
    CREATE TABLE ticket_photos (
      id bigserial PRIMARY KEY,ticket_id bigint NOT NULL REFERENCES service_tickets(id),
      phase text NOT NULL CHECK(phase IN ('before','after')),mime text NOT NULL,data bytea NOT NULL,
      actor_id integer REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
    CREATE FUNCTION create_field_ticket() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN INSERT INTO service_tickets(incident_id) VALUES(NEW.id) ON CONFLICT DO NOTHING; RETURN NEW; END $fn$;
    CREATE TRIGGER incident_service_ticket AFTER INSERT ON equipment_incidents FOR EACH ROW EXECUTE FUNCTION create_field_ticket();
    INSERT INTO service_tickets(incident_id) SELECT id FROM equipment_incidents WHERE recovered_at IS NULL;
    CREATE TABLE field_markers(
      id bigserial PRIMARY KEY,kind text NOT NULL CHECK(kind IN('controller','circuit','pole')),
      controller_id integer REFERENCES equipment_controllers(id),group_id integer REFERENCES equipment_relays(id),bulb_id integer REFERENCES bulbs(id),
      latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
      actor_id integer REFERENCES users(id),changed_at timestamptz NOT NULL DEFAULT now(),
      CHECK((kind='controller' AND controller_id IS NOT NULL AND group_id IS NULL AND bulb_id IS NULL) OR
        (kind='circuit' AND controller_id IS NULL AND group_id IS NOT NULL AND bulb_id IS NULL) OR
        (kind='pole' AND controller_id IS NULL AND group_id IS NULL AND bulb_id IS NOT NULL)),
      UNIQUE(controller_id), UNIQUE(group_id), UNIQUE(bulb_id));
  `,
      { transaction },
    ),
  );
}
export async function down({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      `
    UPDATE users SET access_role='VIEWER',access_location_id=NULL WHERE access_role='LOCATION_ADMIN';
    DROP TRIGGER incident_service_ticket ON equipment_incidents; DROP FUNCTION create_field_ticket();
    DROP TABLE field_markers,ticket_photos,ticket_events,service_tickets;
    ALTER TABLE users DROP CONSTRAINT users_site_role,DROP CONSTRAINT users_access_role_check,DROP COLUMN access_location_id,
      ADD CONSTRAINT users_access_role_check CHECK(access_role IN (${roles}));
  `,
      { transaction },
    ),
  );
}
