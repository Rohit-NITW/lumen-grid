export async function up({ context }) {
  await context.sequelize.query(
    "ALTER TABLE automation_delivery ADD COLUMN attempts integer NOT NULL DEFAULT 0",
  );
}
export async function down({ context }) {
  await context.sequelize.query(
    "ALTER TABLE automation_delivery DROP COLUMN attempts",
  );
}
