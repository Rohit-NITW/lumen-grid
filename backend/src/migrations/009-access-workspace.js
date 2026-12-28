export async function up({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      `
    ALTER TABLE users ADD COLUMN access_role text CHECK (access_role IN ('SUPER_ADMIN','ADMINISTRATOR','OPERATOR','TECHNICIAN','VIEWER')),
      ADD COLUMN denied_permissions text[] NOT NULL DEFAULT '{}';
    CREATE TABLE access_changes(id bigserial PRIMARY KEY, account_id integer NOT NULL REFERENCES users(id),
      editor_id integer NOT NULL REFERENCES users(id), changed_at timestamptz NOT NULL DEFAULT now(),
      previous jsonb NOT NULL, updated jsonb NOT NULL);
    CREATE TABLE location_markers(location_id integer PRIMARY KEY REFERENCES locations(id), latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
      longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180), updated_by integer REFERENCES users(id));
  `,
      { transaction },
    ),
  );
}
export async function down({ context: q }) {
  await q.sequelize.transaction((transaction) =>
    q.sequelize.query(
      "DROP TABLE location_markers, access_changes; ALTER TABLE users DROP COLUMN denied_permissions, DROP COLUMN access_role",
      { transaction },
    ),
  );
}
