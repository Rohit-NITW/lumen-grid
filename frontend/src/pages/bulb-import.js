import { readFirstSheet } from "./solar-import.js";

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
export function validateBulbs(rows) {
  if (rows.length < 1 || rows.length > 250)
    throw Error("Use between 1 and 250 bulbs per batch.");
  const ids = new Map();
  const errors = [];
  const bulbs = rows.map((row, index) => {
    const bulb_code = String(row.bulb_code ?? "").trim();
    const bulb_name = String(row.bulb_name ?? "").trim();
    const wattage = Number(row.wattage);
    const at = row.line ?? index + 1;
    if (!idPattern.test(bulb_code))
      errors.push(
        "Row " +
          at +
          ": enter a bulb ID of 1–40 letters, numbers, hyphens or underscores, starting with a letter or number.",
      );
    else if (ids.has(bulb_code))
      errors.push(
        "Row " +
          at +
          ": " +
          bulb_code +
          " repeats row " +
          ids.get(bulb_code) +
          ".",
      );
    if (!bulb_name || bulb_name.length > 100)
      errors.push("Row " + at + ": enter a name between 1 and 100 characters.");
    if (!Number.isInteger(wattage) || wattage < 1 || wattage > 100000)
      errors.push("Row " + at + ": enter whole watts from 1 to 100,000.");
    ids.set(bulb_code, at);
    return { bulb_code, bulb_name, wattage };
  });
  if (errors.length)
    throw Error(
      errors.slice(0, 8).join("\n") +
        (errors.length > 8
          ? "\n" + (errors.length - 8) + " additional errors."
          : ""),
    );
  return bulbs;
}

export function csvRows(input) {
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows = [];
  let row = [],
    field = "",
    quoted = false,
    closed = false;
  function endField() {
    row.push(field);
    field = "";
    closed = false;
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === ",") endField();
    else if (ch === "\n") {
      endField();
      rows.push(row);
      row = [];
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (ch === '"' || (closed && ch.trim()))
      throw Error("Invalid CSV quotes in row " + (rows.length + 1) + ".");
    else field += ch;
  }
  if (quoted)
    throw Error(
      "Unclosed quotation mark in CSV row " + (rows.length + 1) + ".",
    );
  endField();
  rows.push(row);
  return rows;
}

export async function readBulbImport(file) {
  if (!file || !/\.(csv|xlsx)$/i.test(file.name) || file.size > 3_000_000)
    throw Error("Choose a .csv or .xlsx file under 3 MB.");
  const input = /\.xlsx$/i.test(file.name)
    ? await readFirstSheet(file, { checkExtraColumns: true })
    : csvRows(await file.text());
  const fields = (input[0] ?? []).map((s) =>
    String(s ?? "")
      .trim()
      .toLowerCase()
      .replace(/[_\s]+/g, ""),
  );
  const keys = [
    ["bulbid", "bulbcode", "id"],
    ["bulbname", "name"],
    ["wattage", "watts"],
  ];
  const columns = keys.map((names) =>
    fields.findIndex((name) => names.includes(name)),
  );
  if (fields.length !== 3 || columns.includes(-1))
    throw Error(
      "Use three columns: Bulb ID, Bulb name, Wattage. Excel reads the first sheet.",
    );
  const records = input
    .slice(1)
    .map((row, i) => {
      if (!row.some((s) => String(s ?? "").trim())) return null;
      if (row.slice(3).some((s) => String(s ?? "").trim()))
        throw Error("Row " + (i + 2) + " contains extra columns.");
      return {
        line: i + 2,
        bulb_code: row[columns[0]],
        bulb_name: row[columns[1]],
        wattage: row[columns[2]],
      };
    })
    .filter(Boolean);
  return validateBulbs(records);
}
