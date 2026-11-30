async function changeRoles(q, oldManager, oldReader, manager, reader) {
  await q.sequelize.transaction(async (transaction) => {
    const options = { transaction };
    await q.removeConstraint("users", "users_role_check", options);
    await q.sequelize.query(
      "UPDATE users SET role = CASE WHEN role = :oldManager THEN :manager ELSE :reader END WHERE role IN (:oldManager, :oldReader)",
      { transaction, replacements: { oldManager, oldReader, manager, reader } },
    );
    await q.sequelize.query(
      `ALTER TABLE users ALTER COLUMN role SET DEFAULT '${reader}'`,
      options,
    );
    await q.addConstraint("users", {
      fields: ["role"],
      type: "check",
      name: "users_role_check",
      where: { role: [manager, reader] },
      transaction,
    });
  });
}
export const up = ({ context }) =>
  changeRoles(context, "ADMIN", "USER", "MODERATOR", "ADMIN");
export const down = ({ context }) =>
  changeRoles(context, "MODERATOR", "ADMIN", "ADMIN", "USER");
