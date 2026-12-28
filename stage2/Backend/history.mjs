import { path, clientError } from "./storage.mjs";
function filters(query) {
  const out = {};
  for (const name of ["from", "to"]) {
    if (query[name] !== undefined) {
      if (
        !/^\d{1,16}$/.test(query[name]) ||
        !Number.isSafeInteger(Number(query[name]))
      )
        throw clientError("Invalid timestamp");
      out[name] = Number(query[name]);
    }
  }
  if (out.from >= out.to) throw clientError("Invalid date range");
  if (query.before) {
    const m = /^(\d{1,16}):([A-Za-z0-9_-]{1,128})$/.exec(query.before);
    if (!m) throw clientError("Invalid history cursor");
    out.before = Number(m[1]);
    out.beforeId = m[2];
  }
  return out;
}
export function mountHistory(app, route, storage, exportOptions = {}) {
  app.get(route + "/history", (req, res) => {
    const rows = storage.history(path(req.channel), filters(req.query), 121);
    const hasMore = rows.length > 120;
    if (hasMore) rows.pop();
    const last = rows.at(-1);
    res.json({ rows, nextCursor: hasMore ? last.time + ":" + last.id : null });
  });
  app.get(route + "/history.csv", async (req, res) => {
    const query = filters(req.query);
    const review = exportOptions.simulated === true;
    res.attachment(exportOptions.filename || "lumengrid-readings.csv");
    res.write(
      "Batch ID,Recorded time,Received time,ADC RMS counts,Output,Detected load,Current A" + (review ? ",Source" : "") + "\r\n",
    );
    let rows;
    do {
      rows = storage.history(path(req.channel), query, 256);
      for (const r of rows) {
        // Device-controlled IDs starting with punctuation must remain text in spreadsheet readers.
        const id = /^[-+=@]/.test(r.id) ? "'" + r.id : r.id;
        res.write(
          [
            JSON.stringify(id),
            r.timeKnown ? new Date(r.time).toISOString() : "",
            r.received ? new Date(r.received).toISOString() : "",
            r.rms,
            r.output,
            r.state,
            r.amps,
            ...(review ? ["Local simulation"] : []),
          ].join(",") + "\r\n",
        );
      }
      const last = rows.at(-1);
      if (last) {
        query.before = last.time;
        query.beforeId = last.id;
      }
      await new Promise((resolve) => setImmediate(resolve));
    } while (rows.length === 256 && !res.destroyed);
    res.end();
  });
}
