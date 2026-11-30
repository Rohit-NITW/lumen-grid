export async function up({ context: q }) {
  await q.sequelize.transaction(async (transaction) => {
    await q.sequelize.query(
      `
      CREATE TABLE firebase_devices (
        bulb_id integer PRIMARY KEY REFERENCES bulbs(id) ON DELETE CASCADE,
        latest jsonb, cursor_key text, checked_at timestamptz NOT NULL,
        available boolean NOT NULL
      );
      CREATE TABLE firebase_samples (
        bulb_id integer NOT NULL REFERENCES bulbs(id) ON DELETE CASCADE,
        sample_key text NOT NULL, reading_timestamp timestamptz NOT NULL,
        meter numeric, interval_kwh numeric, reading jsonb NOT NULL,
        PRIMARY KEY (bulb_id, sample_key)
      );
      CREATE INDEX firebase_samples_time ON firebase_samples(bulb_id, reading_timestamp);
      CREATE VIEW firebase_energy AS
        SELECT bulb_id, sample_key AS id, reading_timestamp,
          COALESCE(interval_kwh, meter) AS raw_value,
          CASE WHEN interval_kwh IS NULL THEN 'CUMULATIVE' ELSE 'INTERVAL' END AS reading_type,
          COALESCE(interval_kwh, GREATEST(meter - lag(meter) OVER
            (PARTITION BY bulb_id ORDER BY reading_timestamp, sample_key), 0)) AS energy_consumed
        FROM firebase_samples WHERE meter IS NOT NULL OR interval_kwh IS NOT NULL
    `,
      { transaction },
    );
  });
}
export async function down({ context: q }) {
  await q.sequelize.query(
    "DROP VIEW firebase_energy; DROP TABLE firebase_samples; DROP TABLE firebase_devices",
  );
}
