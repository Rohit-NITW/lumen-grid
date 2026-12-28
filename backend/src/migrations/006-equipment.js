export async function up({ context: q }) {
  await q.sequelize.transaction(async (transaction) =>
    q.sequelize.query(
      `
    ALTER TABLE locations ADD COLUMN municipality text, ADD COLUMN zone text, ADD COLUMN ward text;
    CREATE TABLE equipment_controllers(
      id serial PRIMARY KEY, device_id varchar(64) NOT NULL UNIQUE, name varchar(100) NOT NULL,
      division_id integer NOT NULL REFERENCES divisions, kind text NOT NULL DEFAULT 'Street',
      communication text NOT NULL DEFAULT '4G', ct_count integer NOT NULL CHECK(ct_count BETWEEN 0 AND 64),
      capabilities jsonb NOT NULL DEFAULT '[]'
    );
    CREATE TABLE equipment_relays(
      id serial PRIMARY KEY,controller_id integer NOT NULL REFERENCES equipment_controllers,
      relay_key varchar(64) NOT NULL,ct_key varchar(64),name varchar(100) NOT NULL,
      division_id integer NOT NULL REFERENCES divisions,
      expected_override numeric CHECK(expected_override>0),tolerance_pct numeric NOT NULL DEFAULT 15 CHECK(tolerance_pct>0 AND tolerance_pct<=100),
      review_required boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1,
      UNIQUE(controller_id,relay_key),UNIQUE(controller_id,ct_key)
    );
    ALTER TABLE bulbs ADD COLUMN hardware_id varchar(80) UNIQUE,
      ADD COLUMN group_id integer REFERENCES equipment_relays,
      ADD COLUMN expected_current numeric CHECK(expected_current>0), ADD COLUMN bulb_type varchar(80),
      ADD COLUMN manufacturer varchar(100), ADD COLUMN notes text, ADD COLUMN archived_at timestamptz,
      ADD COLUMN revision integer NOT NULL DEFAULT 1;
    UPDATE bulbs SET hardware_id=bulb_code;
    CREATE INDEX equipment_bulbs_by_group ON bulbs(group_id,is_active);
    CREATE INDEX equipment_bulbs_by_division ON bulbs(division_id,is_active);
    CREATE TABLE equipment_activity(id bigserial PRIMARY KEY, actor_id integer REFERENCES users,
      action text NOT NULL, bulb_id integer, group_id integer,details jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE equipment_drafts(user_id integer PRIMARY KEY REFERENCES users, body jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE FUNCTION legacy_lg001_group(division integer) RETURNS integer LANGUAGE plpgsql AS $$
      DECLARE controller integer; mapped integer;
      BEGIN
        INSERT INTO equipment_controllers(device_id,name,division_id,ct_count)
          VALUES ('LG001','LG001',division,1) ON CONFLICT(device_id) DO NOTHING;
        SELECT id INTO controller FROM equipment_controllers WHERE device_id='LG001';
        INSERT INTO equipment_relays(controller_id,relay_key,ct_key,name,division_id)
          VALUES(controller,'RLY1','CT1','Relay 1',division) ON CONFLICT(controller_id,relay_key) DO NOTHING;
        SELECT id INTO mapped FROM equipment_relays WHERE controller_id=controller AND relay_key='RLY1' AND division_id=division;
        RETURN mapped;
      END $$;
    UPDATE bulbs SET group_id=legacy_lg001_group(division_id) WHERE hardware_id='LG001';
    CREATE FUNCTION equipment_identity() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='INSERT' THEN
          IF NEW.group_id IS NULL AND NEW.hardware_id IS NULL THEN NEW.hardware_id=NEW.bulb_code; END IF;
          IF NEW.hardware_id='LG001' AND NEW.group_id IS NULL THEN NEW.group_id=legacy_lg001_group(NEW.division_id); END IF;
        ELSE
          IF NEW.hardware_id IS DISTINCT FROM OLD.hardware_id THEN RAISE EXCEPTION 'Hardware identity is immutable'; END IF;
          NEW.revision=OLD.revision+1;
        END IF;
        RETURN NEW;
      END $$;
    CREATE TRIGGER equipment_identity_guard BEFORE INSERT OR UPDATE ON bulbs FOR EACH ROW EXECUTE FUNCTION equipment_identity();
    CREATE VIEW equipment_group_totals AS
      SELECT r.id AS group_id,count(b.id)::int AS bulb_count,coalesce(sum(b.wattage),0)::integer AS installed_watts,
        coalesce(r.expected_override,CASE WHEN count(b.id)>0 AND count(b.expected_current)=count(b.id) THEN sum(b.expected_current) END) AS expected_current
      FROM equipment_relays r LEFT JOIN bulbs b ON b.group_id=r.id AND b.is_active GROUP BY r.id;
  `,
      { transaction },
    ),
  );
}
export async function down({ context: q }) {
  await q.sequelize.transaction(async (transaction) =>
    q.sequelize.query(
      `
    DROP VIEW equipment_group_totals; DROP TRIGGER equipment_identity_guard ON bulbs;
    DROP FUNCTION equipment_identity(); DROP FUNCTION legacy_lg001_group(integer);
    DROP TABLE equipment_drafts,equipment_activity;
    ALTER TABLE bulbs DROP COLUMN revision,DROP COLUMN archived_at,DROP COLUMN notes,DROP COLUMN manufacturer,DROP COLUMN bulb_type,DROP COLUMN expected_current,DROP COLUMN group_id,DROP COLUMN hardware_id;
    DROP TABLE equipment_relays,equipment_controllers; ALTER TABLE locations DROP COLUMN municipality,DROP COLUMN zone,DROP COLUMN ward;
  `,
      { transaction },
    ),
  );
}
