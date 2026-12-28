// Mappings and historical versions retain their existing relay and bulb primary keys.
export async function up({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      `
    ALTER TABLE equipment_controllers
      DROP CONSTRAINT equipment_controllers_ct_count_check,
      ADD CHECK (ct_count >= 0),
      ADD COLUMN hardware_model varchar(120),
      ADD COLUMN description text,
      ADD COLUMN supported_relay_count integer CHECK (supported_relay_count >= 0),
      ADD COLUMN supported_ct_count integer CHECK (supported_ct_count >= 0),
      ADD COLUMN capability_source text NOT NULL DEFAULT 'unknown' CHECK(capability_source IN ('unknown','technician','firmware','simulation')),
      ADD COLUMN verified_relay_keys text[], ADD COLUMN verified_ct_keys text[],
      ADD COLUMN archived_at timestamptz,
      ADD COLUMN configuration_version integer NOT NULL DEFAULT 1;
    CREATE TABLE equipment_sensors (
      id serial PRIMARY KEY, controller_id integer NOT NULL REFERENCES equipment_controllers ON DELETE CASCADE,
      ct_key varchar(64) NOT NULL, name varchar(100) NOT NULL, UNIQUE(controller_id,ct_key));
    INSERT INTO equipment_sensors(controller_id,ct_key,name)
      SELECT c.id,'CT'||n,'Current sensor '||n FROM equipment_controllers c CROSS JOIN LATERAL generate_series(1,c.ct_count) n;
    INSERT INTO equipment_sensors(controller_id,ct_key,name)
      SELECT DISTINCT controller_id,ct_key,ct_key FROM equipment_relays WHERE ct_key IS NOT NULL ON CONFLICT DO NOTHING;
    ALTER TABLE equipment_relays DROP CONSTRAINT equipment_relays_controller_id_ct_key_key,
      ADD FOREIGN KEY(controller_id,ct_key) REFERENCES equipment_sensors(controller_id,ct_key);
    CREATE INDEX equipment_sensor_usage ON equipment_relays(controller_id,ct_key);
    CREATE TABLE equipment_circuits(id bigserial PRIMARY KEY,group_id integer NOT NULL UNIQUE REFERENCES equipment_relays ON DELETE CASCADE);
    INSERT INTO equipment_circuits(group_id) SELECT id FROM equipment_relays ORDER BY id;
    CREATE FUNCTION equipment_circuit_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO equipment_circuits(group_id) VALUES(NEW.id); RETURN NEW; END $$;
    CREATE TRIGGER mapped_circuit AFTER INSERT ON equipment_relays FOR EACH ROW EXECUTE FUNCTION equipment_circuit_insert();
    CREATE FUNCTION equipment_declared_sensors() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.verified_ct_keys IS NULL THEN
          INSERT INTO equipment_sensors(controller_id,ct_key,name)
            SELECT NEW.id,'CT'||n,'Current sensor '||n FROM generate_series(1,NEW.ct_count) n ON CONFLICT DO NOTHING;
        ELSE
          INSERT INTO equipment_sensors(controller_id,ct_key,name)
            SELECT NEW.id,k,k FROM unnest(NEW.verified_ct_keys) k ON CONFLICT DO NOTHING;
        END IF;
        RETURN NEW;
      END $$;
    CREATE TRIGGER declared_sensors AFTER INSERT OR UPDATE OF ct_count,verified_ct_keys ON equipment_controllers
      FOR EACH ROW EXECUTE FUNCTION equipment_declared_sensors();
    CREATE INDEX active_controller_division ON equipment_controllers(division_id) WHERE archived_at IS NULL;
  `,
      { transaction },
    ),
  );
}
export async function down({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      `
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM equipment_relays WHERE ct_key IS NOT NULL GROUP BY controller_id,ct_key HAVING count(*)>1)
         OR EXISTS(SELECT 1 FROM equipment_controllers WHERE ct_count>64 OR capability_source<>'unknown' OR archived_at IS NOT NULL
                   OR hardware_model IS NOT NULL OR description IS NOT NULL) THEN
        RAISE EXCEPTION 'New capability or mapping data exists. Preserve both stores and restore the pre-upgrade backup for rollback.';
      END IF;
    END $$;
    DROP TRIGGER mapped_circuit ON equipment_relays; DROP FUNCTION equipment_circuit_insert();
    DROP TRIGGER declared_sensors ON equipment_controllers; DROP FUNCTION equipment_declared_sensors();
    ALTER TABLE equipment_relays DROP CONSTRAINT equipment_relays_controller_id_ct_key_fkey, ADD UNIQUE(controller_id,ct_key);
    DROP TABLE equipment_sensors,equipment_circuits;
    DROP INDEX active_controller_division,equipment_sensor_usage;
    ALTER TABLE equipment_controllers DROP CONSTRAINT equipment_controllers_ct_count_check,
      ADD CHECK (ct_count BETWEEN 0 AND 64), DROP COLUMN hardware_model,DROP COLUMN description,
      DROP COLUMN supported_relay_count,DROP COLUMN supported_ct_count,DROP COLUMN capability_source,DROP COLUMN verified_relay_keys,
      DROP COLUMN verified_ct_keys,DROP COLUMN archived_at,DROP COLUMN configuration_version;
  `,
      { transaction },
    ),
  );
}
