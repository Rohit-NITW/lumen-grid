// Keep the report and history views attached to the same interval view.
export async function up({ context: q }) {
  await q.sequelize.transaction(async transaction => {
    const [[{ definition }]] = await q.sequelize.query(
      "SELECT pg_get_viewdef('firebase_status_intervals'::regclass) AS definition", { transaction });
    await q.sequelize.query("CREATE VIEW firebase_status_intervals_v4 AS " + definition, { transaction });
    await q.sequelize.query(`
      CREATE OR REPLACE VIEW firebase_status_intervals AS
      WITH samples AS (
        SELECT s.*, s.reading->'event' AS event,
          (s.reading ? 'event' OR s.sample_key ~* '^s19c-') AS structured,
          s.reading->>'status' AS status, s.reading->>'simulated' AS simulated
        FROM firebase_samples s
        WHERE NOT EXISTS (SELECT 1 FROM firebase_samples m WHERE m.bulb_id=s.bulb_id
          AND (m.meter IS NOT NULL OR m.interval_kwh IS NOT NULL))
      ), timeline AS (
        SELECT s.*, lead(structured) OVER stream AS next_structured,
          lead(sample_key) OVER stream AS next_key, lead(reading_timestamp) OVER stream AS ended
        FROM samples s
        WINDOW stream AS (PARTITION BY bulb_id, simulated ORDER BY reading_timestamp, sample_key)
      ), events AS (
        SELECT s.*, (event->>'sequence')::bigint AS seq, (event->>'uptime')::bigint AS uptime,
          event->>'session' AS session
        FROM samples s WHERE structured AND event->>'knownTime'='true' AND simulated IS NOT NULL
      ), pairs AS (
        SELECT a.bulb_id, a.simulated, a.reading_timestamp AS started, z.reading_timestamp AS ended,
          z.sample_key AS end_key
        FROM events a JOIN events z ON z.bulb_id=a.bulb_id AND z.simulated=a.simulated
          AND z.session=a.session AND z.seq=a.seq+1
        WHERE a.status='ON' AND z.status='OFF' AND z.event->>'previous'='ON'
          AND z.uptime>a.uptime AND z.reading_timestamp>a.reading_timestamp
          AND abs(extract(epoch FROM z.reading_timestamp-a.reading_timestamp)*1000
            - (z.uptime-a.uptime))<=2000
      ), ranked AS (
        SELECT p.*, max(ended) OVER (PARTITION BY bulb_id, simulated ORDER BY started, end_key
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prior_end FROM pairs p
      )
      SELECT t.bulb_id, t.reading_timestamp AS started, coalesce(t.ended, now()) AS ended,
        CASE WHEN t.next_structured THEN NULL ELSE t.next_key END AS end_key,
        CASE WHEN t.status='OFF' THEN 0 ELSE b.wattage END AS watts,
        CASE WHEN t.status='OFF' OR (t.status='ON' AND NOT t.next_structured
          AND t.ended-t.reading_timestamp<=interval '10 seconds') THEN 'ESTIMATED' ELSE 'UNKNOWN' END AS reading_type
      FROM timeline t JOIN bulbs b ON b.id=t.bulb_id WHERE NOT t.structured
      AND NOT EXISTS (SELECT 1 FROM ranked r WHERE r.bulb_id=t.bulb_id
        AND r.simulated=t.simulated AND (r.prior_end IS NULL OR r.started>=r.prior_end)
        AND t.reading_timestamp < r.ended AND t.ended > r.started)
      UNION ALL
      SELECT r.bulb_id,r.started,r.ended,r.end_key,b.wattage,'ESTIMATED'
      FROM ranked r JOIN bulbs b ON b.id=r.bulb_id WHERE prior_end IS NULL OR started>=prior_end
    `, { transaction });
  });
}

export async function down({ context: q }) {
  await q.sequelize.transaction(async transaction => {
    const [[{ definition }]] = await q.sequelize.query(
      "SELECT pg_get_viewdef('firebase_status_intervals_v4'::regclass) AS definition", { transaction });
    await q.sequelize.query("CREATE OR REPLACE VIEW firebase_status_intervals AS " + definition, { transaction });
    await q.sequelize.query("DROP VIEW firebase_status_intervals_v4", { transaction });
  });
}
