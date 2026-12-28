// Store where the work was reported even when a controller is later renamed or moved.
export async function up({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      `
    ALTER TABLE service_tickets ADD COLUMN opened_location_id integer REFERENCES locations(id), ADD COLUMN equipment_at_open jsonb;
    CREATE VIEW service_ticket_addresses AS SELECT i.id AS incident_id, d.location_id,
      jsonb_build_object('location',l.location_name,'division',d.division_name,'circuit',r.name,
        'device',c.device_id,'label',c.display_id,'relay',r.relay_key,'affected',i.details->'load'->'estimatedFailed') AS equipment
      FROM equipment_incidents i JOIN equipment_relays r ON r.id=i.group_id JOIN divisions d ON d.id=r.division_id
      JOIN locations l ON l.id=d.location_id JOIN equipment_controllers c ON c.id=r.controller_id;
    UPDATE service_tickets t SET opened_location_id=a.location_id,equipment_at_open=a.equipment FROM service_ticket_addresses a WHERE a.incident_id=t.incident_id;
    CREATE FUNCTION record_ticket_address() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      SELECT a.location_id,a.equipment INTO STRICT NEW.opened_location_id,NEW.equipment_at_open FROM service_ticket_addresses a WHERE a.incident_id=NEW.incident_id;
      RETURN NEW;
    END $fn$;
    CREATE TRIGGER service_ticket_address BEFORE INSERT ON service_tickets FOR EACH ROW EXECUTE FUNCTION record_ticket_address();
    ALTER TABLE service_tickets ALTER COLUMN opened_location_id SET NOT NULL,ALTER COLUMN equipment_at_open SET NOT NULL;
    CREATE INDEX ticket_location_status ON service_tickets(opened_location_id,status,id DESC);
  `,
      { transaction },
    ),
  );
}
export async function down({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      `
    DROP TRIGGER service_ticket_address ON service_tickets; DROP FUNCTION record_ticket_address();
    DROP VIEW service_ticket_addresses;
    ALTER TABLE service_tickets DROP COLUMN equipment_at_open,DROP COLUMN opened_location_id;
  `,
      { transaction },
    ),
  );
}
