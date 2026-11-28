import { DataTypes as D, literal } from "sequelize";
export async function up({ context: q }) {
  const id = () => ({
    type: D.INTEGER,
    primaryKey: true,
    autoIncrement: true,
    allowNull: false,
  });
  const s = (n = 255) => ({ type: D.STRING(n), allowNull: false });
  const dt = () => ({ type: D.DATE, allowNull: false });
  const dec = () => ({ type: D.DECIMAL(18, 6), allowNull: false });
  const fk = (table) => ({
    type: D.INTEGER,
    allowNull: false,
    references: { model: table, key: "id" },
    onDelete: "RESTRICT",
    onUpdate: "CASCADE",
  });
  await q.sequelize.transaction(async (transaction) => {
    const o = { transaction };
    await q.createTable(
      "users",
      {
        id: id(),
        full_name: s(100),
        email: { ...s(), unique: true },
        password_hash: s(),
        designation: s(100),
        contact_number: s(25),
        role: { ...s(10), defaultValue: "USER" },
        approval_status: { ...s(10), defaultValue: "PENDING" },
        created_at: dt(),
        updated_at: dt(),
      },
      o,
    );
    await q.createTable(
      "approval_history",
      {
        id: id(),
        user_id: fk("users"),
        admin_id: fk("users"),
        action: s(10),
        remarks: { type: D.TEXT },
        action_date: dt(),
      },
      o,
    );
    await q.createTable(
      "locations",
      {
        id: id(),
        location_name: s(100),
        description: { type: D.TEXT },
        created_at: dt(),
      },
      o,
    );
    await q.createTable(
      "divisions",
      {
        id: id(),
        location_id: fk("locations"),
        division_name: s(100),
        description: { type: D.TEXT },
      },
      o,
    );
    await q.createTable(
      "controllers",
      {
        id: { ...s(80), primaryKey: true },
        name: s(100),
        api_key_hash: s(64),
        enabled: { type: D.BOOLEAN, allowNull: false, defaultValue: true },
      },
      o,
    );
    await q.createTable(
      "bulbs",
      {
        id: id(),
        division_id: fk("divisions"),
        controller_id: {
          type: D.STRING(80),
          references: { model: "controllers", key: "id" },
          onDelete: "RESTRICT",
        },
        bulb_name: s(100),
        bulb_code: { ...s(40), unique: true },
        wattage: { type: D.INTEGER, allowNull: false },
        installation_date: { type: D.DATEONLY, allowNull: false },
        is_active: { type: D.BOOLEAN, allowNull: false, defaultValue: true },
        reading_mode: { ...s(12), defaultValue: "CUMULATIVE" },
      },
      o,
    );
    await q.createTable(
      "bulb_status",
      {
        id: id(),
        bulb_id: fk("bulbs"),
        status: s(3),
        units_consumed: dec(),
        recorded_at: dt(),
      },
      o,
    );
    await q.createTable(
      "electricity_rates",
      {
        id: id(),
        unit_cost: { type: D.DECIMAL(12, 4), allowNull: false },
        effective_from: dt(),
        updated_by: fk("users"),
        updated_at: dt(),
      },
      o,
    );
    await q.createTable(
      "energy_readings",
      {
        id: id(),
        bulb_id: fk("bulbs"),
        energy_consumed: dec(),
        raw_value: dec(),
        reading_type: s(12),
        reading_timestamp: dt(),
        external_id: { type: D.STRING(100) },
      },
      o,
    );
    const constraints = [
      ["users", "role", ["ADMIN", "USER"]],
      ["users", "approval_status", ["PENDING", "APPROVED", "REJECTED"]],
      ["approval_history", "action", ["APPROVED", "REJECTED"]],
      ["bulb_status", "status", ["ON", "OFF"]],
      ["bulbs", "reading_mode", ["CUMULATIVE", "INTERVAL"]],
      ["energy_readings", "reading_type", ["CUMULATIVE", "INTERVAL"]],
    ];
    for (const [table, field, values] of constraints)
      await q.addConstraint(table, {
        fields: [field],
        type: "check",
        where: { [field]: values },
        name: `${table}_${field}_check`,
        ...o,
      });
    for (const [table, field] of [
      ["bulbs", "wattage"],
      ["electricity_rates", "unit_cost"],
      ["bulb_status", "units_consumed"],
      ["energy_readings", "energy_consumed"],
      ["energy_readings", "raw_value"],
    ]) {
      await q.addConstraint(table, {
        fields: [field],
        type: "check",
        where: literal(`"${field}" >= 0`),
        name: `${table}_${field}_nonnegative`,
        ...o,
      });
    }
    await q.addIndex("divisions", ["location_id"], o);
    await q.addIndex("bulbs", ["division_id", "wattage"], o);
    await q.addIndex("bulbs", ["controller_id"], o);
    await q.addIndex("bulb_status", ["bulb_id", "recorded_at"], {
      ...o,
      unique: true,
    });
    await q.addIndex("energy_readings", ["bulb_id", "reading_timestamp"], {
      ...o,
      unique: true,
    });
    await q.addIndex("energy_readings", ["bulb_id", "external_id"], {
      ...o,
      unique: true,
    });
    await q.addIndex("energy_readings", ["reading_timestamp", "bulb_id"], o);
    await q.addIndex("users", ["approval_status"], o);
    await q.addIndex("approval_history", ["user_id", "action_date"], o);
    await q.addIndex("electricity_rates", ["effective_from"], o);
  });
}
export async function down({ context: q }) {
  await q.sequelize.transaction(async (transaction) => {
    for (const table of [
      "energy_readings",
      "electricity_rates",
      "bulb_status",
      "bulbs",
      "controllers",
      "divisions",
      "locations",
      "approval_history",
      "users",
    ])
      await q.dropTable(table, { transaction });
  });
}
