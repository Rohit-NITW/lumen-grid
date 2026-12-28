// Group-scoped notifications, maintenance lock, and the observation history for debouncing.
export async function up({ context: q }) {
  await q.sequelize.transaction(async (transaction) =>
    q.sequelize.query(
      `
    CREATE TABLE equipment_maintenance (
      group_id INTEGER PRIMARY KEY REFERENCES equipment_relays(id),
      locked BOOLEAN NOT NULL, reason TEXT NOT NULL, technician TEXT, changed_by INTEGER REFERENCES users(id),
      changed_at TIMESTAMPTZ NOT NULL DEFAULT now(), generation BIGINT NOT NULL DEFAULT 1
    );
    CREATE TABLE equipment_service_history (
      id BIGSERIAL PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES equipment_relays(id),
      locked BOOLEAN NOT NULL, reason TEXT NOT NULL, technician TEXT,
      actor INTEGER REFERENCES users(id), recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE equipment_fault_state (
      group_id INTEGER PRIMARY KEY REFERENCES equipment_relays(id), state JSONB NOT NULL DEFAULT '{}'
    );
    CREATE TABLE equipment_incidents (
      id BIGSERIAL PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES equipment_relays(id),
      code TEXT NOT NULL, priority TEXT NOT NULL, message TEXT NOT NULL, details JSONB NOT NULL,
      opened_at TIMESTAMPTZ NOT NULL, last_at TIMESTAMPTZ NOT NULL,
      acknowledged_at TIMESTAMPTZ, acknowledged_by INTEGER REFERENCES users(id), recovered_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX incident_open_type ON equipment_incidents(group_id,code) WHERE recovered_at IS NULL;
    CREATE INDEX incident_by_time ON equipment_incidents(opened_at DESC);
  `,
      { transaction },
    ),
  );
}
export async function down({ context: q }) {
  await q.sequelize.query(
    "DROP TABLE equipment_incidents,equipment_fault_state,equipment_service_history,equipment_maintenance",
  );
}
