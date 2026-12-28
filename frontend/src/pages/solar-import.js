// Read the Date/Sunrise/Sunset template. Excel workbooks use sheet 1; CSV uses ISO dates and HH:MM.
function normalize(rows) {
  const trim = (v) => String(v ?? "").trim();
  const header = rows.shift()?.map((v) => trim(v).toLowerCase());
  if (header?.join(",") !== "date,sunrise,sunset")
    throw Error("Use the columns Date, Sunrise and Sunset, in that order.");
  const time = (v) => {
    const x = trim(v);
    if (/^0\.\d+$/.test(x)) return Math.round(Number(x) * 1440) % 1440;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(x))
      throw Error("Enter times as HH:MM.");
    return Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
  };
  const data = rows
    .filter((r) => r.some((v) => trim(v) !== ""))
    .map((r) => {
      let day = trim(r[0]);
      if (/^\d{5}$/.test(day))
        day = new Date(Date.UTC(1899, 11, 30) + Number(day) * 86400000)
          .toISOString()
          .slice(0, 10);
      if (!/^\d{4}-\d\d-\d\d$/.test(day))
        throw Error("Enter dates as YYYY-MM-DD.");
      return { day, sunrise: time(r[1]), sunset: time(r[2]) };
    });
  if (
    !data.length ||
    data.length > 366 ||
    new Set(data.map((r) => r.day)).size !== data.length
  )
    throw Error("Use up to 366 different dates.");
  return data;
}
export async function readFirstSheet(file, { checkExtraColumns = false } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer()),
    view = new DataView(bytes.buffer);
  const u16 = (i) => view.getUint16(i, true),
    u32 = (i) => view.getUint32(i, true),
    decode = (s) => new TextDecoder().decode(s);
  if (bytes.length < 22) throw Error("Choose an ordinary .xlsx workbook.");
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50)
    end--;
  if (end < 0 || u32(end) !== 0x06054b50)
    throw Error("Choose an ordinary .xlsx workbook.");
  let offset = u32(end + 16);
  const entries = new Map();
  for (let i = 0; i < u16(end + 10) && i < 2048; i++) {
    if (u32(offset) !== 0x02014b50) throw Error("Invalid workbook directory.");
    const len = u16(offset + 28),
      name = decode(bytes.subarray(offset + 46, offset + 46 + len));
    entries.set(name, {
      method: u16(offset + 10),
      length: u32(offset + 20),
      position: u32(offset + 42),
      size: u32(offset + 24),
    });
    offset += 46 + len + u16(offset + 30) + u16(offset + 32);
  }
  async function xml(name) {
    const e = entries.get(name);
    if (!e) return null;
    if (e.size > 2_000_000 || ![0, 8].includes(e.method))
      throw Error("Workbook sheet too large or unsupported.");
    const a = e.position + 30 + u16(e.position + 26) + u16(e.position + 28),
      src = bytes.subarray(a, a + e.length);
    let data = src;
    if (e.method === 8) {
      const stream = new Blob([src])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
      data = new Uint8Array(e.size);
      let n = 0;
      for (;;) {
        const { done, value } = await stream.read();
        if (done) break;
        if (n + value.length > e.size) {
          await stream.cancel();
          throw Error("Invalid workbook size.");
        }
        data.set(value, n);
        n += value.length;
      }
    }
    const text = decode(data);
    if (text.includes("<!DOCTYPE"))
      throw Error("Unsupported workbook declarations.");
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.querySelector("parsererror"))
      throw Error("Unreadable workbook XML.");
    return doc;
  }
  let sheetPath = "xl/worksheets/sheet1.xml";
  const workbook = await xml("xl/workbook.xml");
  const first = workbook?.getElementsByTagName("sheet")[0];
  if (first) {
    const relations = await xml("xl/_rels/workbook.xml.rels");
    const id =
      first.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      ) || first.getAttribute("r:id");
    const relation = [
      ...(relations?.getElementsByTagName("Relationship") || []),
    ].find((r) => r.getAttribute("Id") === id);
    if (relation) {
      const target = relation.getAttribute("Target") || "";
      if (
        relation.getAttribute("TargetMode") === "External" ||
        !/^\/?(?:xl\/)?worksheets\/[a-zA-Z0-9._-]+\.xml$/.test(target)
      )
        throw Error("Choose a workbook with an ordinary first worksheet.");
      sheetPath = target.startsWith("/")
        ? target.slice(1)
        : target.startsWith("xl/")
          ? target
          : "xl/" + target;
    }
  }
  const sheet = await xml(sheetPath),
    strings = await xml("xl/sharedStrings.xml");
  if (!sheet)
    throw Error("Put the template in the first standard workbook sheet.");
  const shared = [...(strings?.getElementsByTagName("si") || [])].map(
    (n) => n.textContent,
  );
  return [...sheet.getElementsByTagName("row")].map((row) => {
    const cells = [];
    for (const cell of row.getElementsByTagName("c")) {
      const col = cell.getAttribute("r")?.match(/^([A-Z]+)\d+$/)?.[1];
      if (!col) continue;
      const withinTemplate = /^[ABC]$/.test(col);
      if (!withinTemplate && !checkExtraColumns) continue;
      let text =
        cell.getElementsByTagName("v")[0]?.textContent ??
        cell.getElementsByTagName("is")[0]?.textContent;
      if (cell.getAttribute("t") === "s") text = shared[Number(text)];
      if (withinTemplate) cells[col.charCodeAt(0) - 65] = text;
      else if (String(text ?? "").trim()) cells[3] = text;
    }
    return cells;
  });
}
export async function readSolarFile(file) {
  if (!file || file.size > 3000000)
    throw Error("Choose a CSV or XLSX file under 3 MB.");
  if (/\.xlsx$/i.test(file.name)) return normalize(await readFirstSheet(file));
  return normalize(
    (await file.text())
      .replace(/^\uFEFF/, "")
      .trim()
      .split(/\r?\n/)
      .map((line) =>
        line.split(",").map((s) => s.trim().replace(/^"|"$/g, "")),
      ),
  );
}
