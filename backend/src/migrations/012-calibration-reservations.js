export async function up({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      `
    ALTER TABLE equipment_relays ADD COLUMN calibration_session text, ADD COLUMN calibration_until timestamptz;
    CREATE FUNCTION guard_running_calibration() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='INSERT' THEN
          IF EXISTS(SELECT 1 FROM equipment_relays p WHERE p.controller_id=NEW.controller_id AND p.ct_key=NEW.ct_key AND p.calibration_until>now()) THEN
            RAISE EXCEPTION USING ERRCODE='55006', MESSAGE='Stop the active calibration before assigning its sensor.';
          END IF;
          RETURN NEW;
        END IF;
        IF OLD.calibration_until>now() OR
           (NEW.ct_key IS DISTINCT FROM OLD.ct_key AND EXISTS(SELECT 1 FROM equipment_relays p WHERE p.controller_id=OLD.controller_id
             AND p.ct_key IN (NEW.ct_key,OLD.ct_key) AND p.calibration_until>now())) THEN
          RAISE EXCEPTION USING ERRCODE='55006', MESSAGE='Stop the active calibration before changing this equipment.';
        END IF;
        RETURN NEW;
      END $$;
    CREATE TRIGGER calibration_mapping_lock BEFORE INSERT OR UPDATE OF ct_key,version,division_id ON equipment_relays
      FOR EACH ROW EXECUTE FUNCTION guard_running_calibration();
  `,
      { transaction },
    ),
  );
}
export async function down({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      `
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM equipment_relays WHERE calibration_until>now()) THEN
      RAISE EXCEPTION 'Stop calibration before rolling back.'; END IF; END $$;
    DROP TRIGGER calibration_mapping_lock ON equipment_relays; DROP FUNCTION guard_running_calibration();
    ALTER TABLE equipment_relays DROP COLUMN calibration_session,DROP COLUMN calibration_until;
  `,
      { transaction },
    ),
  );
}
