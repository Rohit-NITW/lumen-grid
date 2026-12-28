export async function up({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      `
    CREATE TABLE organizations(id serial PRIMARY KEY,name varchar(120) NOT NULL,revision integer NOT NULL DEFAULT 1 CHECK(revision>0));
    CREATE UNIQUE INDEX organization_name_unique ON organizations(lower(name));
    ALTER TABLE locations ADD COLUMN organization_id integer REFERENCES organizations(id);
    CREATE INDEX location_organization ON locations(organization_id);
  `,
      { transaction },
    ),
  );
}
export async function down({ context }) {
  await context.sequelize.transaction((transaction) =>
    context.sequelize.query(
      "ALTER TABLE locations DROP COLUMN organization_id; DROP TABLE organizations",
      { transaction },
    ),
  );
}
