export async function up({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      `
    ALTER TABLE equipment_controllers
      ADD COLUMN display_id varchar(64), ADD COLUMN record_revision integer NOT NULL DEFAULT 1,
      ADD COLUMN disabled_at timestamptz, ADD COLUMN binding_uid varchar(128) UNIQUE,
      ADD COLUMN bound_at timestamptz, ADD COLUMN enrollment_pending boolean NOT NULL DEFAULT false, ADD COLUMN registry_pending boolean NOT NULL DEFAULT false,
      ADD COLUMN replaced_by integer REFERENCES equipment_controllers;
    UPDATE equipment_controllers SET display_id=device_id;
    ALTER TABLE equipment_controllers ALTER COLUMN display_id SET NOT NULL;
    CREATE TABLE equipment_controller_labels(label text PRIMARY KEY,
      controller_id integer NOT NULL REFERENCES equipment_controllers ON DELETE CASCADE);
    INSERT INTO equipment_controller_labels SELECT lower(device_id),id FROM equipment_controllers;
    CREATE FUNCTION set_controller_label() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP='INSERT' THEN NEW.display_id=coalesce(NEW.display_id,NEW.device_id);
      ELSE
        IF OLD.device_id IS DISTINCT FROM NEW.device_id THEN RAISE EXCEPTION 'The hardware address is permanent.'; END IF;
        NEW.record_revision=OLD.record_revision+1;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER equipment_controller_label BEFORE INSERT OR UPDATE ON equipment_controllers FOR EACH ROW EXECUTE FUNCTION set_controller_label();
    CREATE FUNCTION reserve_controller_labels() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE value text;
    BEGIN
      IF TG_OP='UPDATE' THEN
        DELETE FROM equipment_controller_labels WHERE controller_id=NEW.id AND label=lower(OLD.display_id)
          AND label<>lower(NEW.device_id) AND label<>lower(NEW.display_id);
      END IF;
      FOR value IN SELECT DISTINCT lower(x) FROM unnest(ARRAY[NEW.device_id,NEW.display_id]) x ORDER BY 1 LOOP
        INSERT INTO equipment_controller_labels VALUES(value,NEW.id) ON CONFLICT DO NOTHING;
        IF NOT EXISTS(SELECT 1 FROM equipment_controller_labels WHERE label=value AND controller_id=NEW.id) THEN
          RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Another controller already uses this label or hardware address.';
        END IF;
      END LOOP;
      RETURN NEW;
    END $$;
    CREATE TRIGGER reserve_controller_labels AFTER INSERT OR UPDATE OF display_id ON equipment_controllers
      FOR EACH ROW EXECUTE FUNCTION reserve_controller_labels();
    CREATE INDEX controller_registry_pending ON equipment_controllers(id) WHERE registry_pending;
    ALTER TABLE equipment_relays ADD COLUMN contactor_id varchar(100), ADD COLUMN bulb_type varchar(80),
      ADD COLUMN nominal_bulb_watts integer CHECK(nominal_bulb_watts>0),
      ADD COLUMN supply_voltage double precision CHECK(supply_voltage>0 AND supply_voltage<'Infinity'::float8),
      ADD COLUMN power_factor double precision CHECK(power_factor BETWEEN 0 AND 1),
      ADD COLUMN electrical_configured_at timestamptz, ADD COLUMN previous_group_id integer REFERENCES equipment_relays;
  `,
      { transaction },
    ),
  );
}
export async function down({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      `
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM equipment_controllers WHERE display_id<>device_id OR disabled_at IS NOT NULL OR
        binding_uid IS NOT NULL OR replaced_by IS NOT NULL OR registry_pending) OR EXISTS(SELECT 1 FROM equipment_relays
        WHERE coalesce(contactor_id,bulb_type) IS NOT NULL OR nominal_bulb_watts IS NOT NULL OR supply_voltage IS NOT NULL
        OR power_factor IS NOT NULL OR previous_group_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Preserve both stores and restore the pre-upgrade snapshot to roll back changed controller records.';
      END IF;
    END $$;
    DROP TRIGGER reserve_controller_labels ON equipment_controllers; DROP FUNCTION reserve_controller_labels();
    DROP TRIGGER equipment_controller_label ON equipment_controllers; DROP FUNCTION set_controller_label();
    DROP TABLE equipment_controller_labels;
    ALTER TABLE equipment_relays DROP COLUMN contactor_id,DROP COLUMN bulb_type,DROP COLUMN nominal_bulb_watts,
      DROP COLUMN supply_voltage,DROP COLUMN power_factor,DROP COLUMN electrical_configured_at,DROP COLUMN previous_group_id;
    ALTER TABLE equipment_controllers DROP COLUMN display_id,DROP COLUMN record_revision,DROP COLUMN disabled_at,
      DROP COLUMN binding_uid,DROP COLUMN bound_at,DROP COLUMN enrollment_pending,DROP COLUMN registry_pending,DROP COLUMN replaced_by;
  `,
      { transaction },
    ),
  );
}
