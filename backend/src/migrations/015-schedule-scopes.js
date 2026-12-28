export async function up({ context }) {
  await context.sequelize.query(`CREATE TABLE automation_scope_policies (
    id bigserial PRIMARY KEY, location_id integer UNIQUE REFERENCES locations(id),
    division_id integer UNIQUE REFERENCES divisions(id), controller_id integer UNIQUE REFERENCES equipment_controllers(id),
    group_id integer UNIQUE REFERENCES equipment_relays(id), mode text NOT NULL CHECK(mode IN ('manual','fixed','solar')),
    payload jsonb NOT NULL, actor text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK(num_nonnulls(location_id,division_id,controller_id,group_id)=1))`);
}
export async function down({ context }) {
  await context.sequelize.query("DROP TABLE automation_scope_policies");
}
