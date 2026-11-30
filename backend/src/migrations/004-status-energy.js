// The gateway repeats ON reports approximately every 2–2.5 seconds.
// Allow jitter up to 10 seconds before treating a missing ON report as a gap.
export async function up({ context: q }) {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`
      CREATE VIEW firebase_status_intervals AS
      WITH events AS (
        SELECT s.bulb_id, s.sample_key, s.reading_timestamp AS started,
          s.reading->>'status' AS status,
          lead(s.reading_timestamp) OVER stream AS ended,
          lead(s.sample_key) OVER stream AS end_key
        FROM firebase_samples s
        WHERE NOT EXISTS (SELECT 1 FROM firebase_samples m WHERE m.bulb_id=s.bulb_id
          AND (m.meter IS NOT NULL OR m.interval_kwh IS NOT NULL))
        WINDOW stream AS (PARTITION BY s.bulb_id ORDER BY s.reading_timestamp, s.sample_key)
      )
      SELECT e.bulb_id, e.started, coalesce(e.ended, now()) AS ended, e.end_key,
        CASE WHEN e.status='OFF' THEN 0 ELSE b.wattage END AS watts,
        CASE WHEN e.status='OFF' OR (e.status='ON' AND e.ended-e.started <= interval '10 seconds')
          THEN 'ESTIMATED' ELSE 'UNKNOWN' END AS reading_type
      FROM events e JOIN bulbs b ON b.id=e.bulb_id;

      CREATE VIEW firebase_report_energy AS
      SELECT bulb_id, reading_timestamp, energy_consumed FROM firebase_energy
      UNION ALL
      SELECT i.bulb_id, greatest(i.started, day.local_day AT TIME ZONE 'Asia/Kolkata'),
        i.watts * extract(epoch FROM
          least(i.ended, (day.local_day + interval '1 day') AT TIME ZONE 'Asia/Kolkata')
          - greatest(i.started, day.local_day AT TIME ZONE 'Asia/Kolkata')) / 3600000
      FROM firebase_status_intervals i
      CROSS JOIN LATERAL generate_series(
        date_trunc('day', i.started AT TIME ZONE 'Asia/Kolkata'),
        date_trunc('day', (i.ended - interval '1 microsecond') AT TIME ZONE 'Asia/Kolkata'),
        interval '1 day') AS day(local_day)
      WHERE i.reading_type='ESTIMATED' AND i.ended>i.started;

      CREATE VIEW firebase_history_energy AS
      SELECT * FROM firebase_energy
      UNION ALL
      SELECT bulb_id, end_key, ended, NULL::numeric, reading_type,
        CASE WHEN reading_type='ESTIMATED' THEN watts * extract(epoch FROM ended-started) / 3600000 END
      FROM firebase_status_intervals WHERE end_key IS NOT NULL;
    `, { transaction });
  });
}
export async function down({ context: q }) {
  await q.sequelize.query("DROP VIEW firebase_history_energy, firebase_report_energy; DROP VIEW firebase_status_intervals");
}
