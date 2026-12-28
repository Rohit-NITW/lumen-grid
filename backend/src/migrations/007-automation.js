// Scheduling metadata uses stable relational group IDs; device programs are immutable snapshots.
export async function up({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      `
    CREATE TABLE automation_sites(location_id integer PRIMARY KEY REFERENCES locations(id), latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90), longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180), timezone text NOT NULL);
    CREATE TABLE solar_corrections(location_id integer REFERENCES automation_sites, day date NOT NULL, sunrise integer CHECK(sunrise BETWEEN 0 AND 1439), sunset integer CHECK(sunset BETWEEN 0 AND 1439), source text NOT NULL, PRIMARY KEY(location_id,day));
    CREATE TABLE automation_versions(id serial PRIMARY KEY,group_id integer NOT NULL REFERENCES equipment_relays, payload jsonb NOT NULL, actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX automation_versions_group ON automation_versions(group_id,id DESC);
    CREATE TABLE automation_overrides(id serial PRIMARY KEY,group_id integer NOT NULL REFERENCES equipment_relays, kind text NOT NULL CHECK(kind IN ('manual','rain')), state text NOT NULL CHECK(state IN ('ON','OFF')), active_from timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, cancelled_at timestamptz, actor text NOT NULL);
    CREATE INDEX automation_override_current ON automation_overrides(group_id,active_from) WHERE cancelled_at IS NULL;
    CREATE SEQUENCE automation_generations;
    CREATE TABLE automation_delivery(group_id integer PRIMARY KEY REFERENCES equipment_relays, version_id integer REFERENCES automation_versions, generation bigint, fingerprint text, program jsonb, receipt jsonb, last_try timestamptz, last_error text);
    CREATE TABLE automation_templates(id serial PRIMARY KEY, name text NOT NULL UNIQUE, payload jsonb NOT NULL, actor text NOT NULL);
    CREATE TABLE automation_rotations(id serial PRIMARY KEY, name text NOT NULL, group_ids int[] NOT NULL, target integer NOT NULL CHECK(target>0), strategy text NOT NULL, actor text NOT NULL);
  `,
      { transaction },
    ),
  );
}
export async function down({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      "DROP TABLE automation_rotations,automation_templates,automation_delivery,automation_overrides,automation_versions,solar_corrections,automation_sites; DROP SEQUENCE automation_generations",
      { transaction },
    ),
  );
}
