// Stage 1 API-key identities have no declared relay map or modem capability.
export async function up({ context: q }) {
  await q.sequelize.transaction(async (transaction) =>
    q.sequelize.query(
      `
    ALTER TABLE equipment_controllers ALTER COLUMN division_id DROP NOT NULL, ALTER COLUMN device_id TYPE varchar(80);
    INSERT INTO equipment_controllers(device_id,name,division_id,kind,communication,ct_count)
      SELECT c.id,c.name,min(b.division_id),'Other','Unreported',0 FROM controllers c LEFT JOIN bulbs b ON b.controller_id=c.id GROUP BY c.id
      ON CONFLICT(device_id) DO NOTHING;
    CREATE FUNCTION equipment_legacy_controller_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO equipment_controllers(device_id,name,kind,communication,ct_count)
       VALUES(NEW.id,NEW.name,'Other','Unreported',0) ON CONFLICT(device_id) DO NOTHING; RETURN NEW; END $$;
    CREATE TRIGGER equipment_legacy_controller AFTER INSERT ON controllers FOR EACH ROW EXECUTE FUNCTION equipment_legacy_controller_insert();
    CREATE FUNCTION equipment_legacy_controller_division() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN UPDATE equipment_controllers SET division_id=NEW.division_id WHERE device_id=NEW.controller_id AND division_id IS NULL;RETURN NEW;END $$;
    CREATE TRIGGER equipment_legacy_division AFTER INSERT OR UPDATE OF controller_id,division_id ON bulbs FOR EACH ROW
      WHEN (NEW.controller_id IS NOT NULL) EXECUTE FUNCTION equipment_legacy_controller_division();
  `,
      { transaction },
    ),
  );
}
export async function down({ context: q }) {
  // Imported unassigned controller rows may subsequently have acquired groups. Retain user data.
  await q.sequelize.transaction(async (transaction) =>
    q.sequelize.query(
      `
   DROP TRIGGER equipment_legacy_division ON bulbs; DROP FUNCTION equipment_legacy_controller_division();
   DROP TRIGGER equipment_legacy_controller ON controllers; DROP FUNCTION equipment_legacy_controller_insert();
 `,
      { transaction },
    ),
  );
}
