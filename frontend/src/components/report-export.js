import { tablePdf } from "./pdf-table.js";
import { strToU8, zipSync } from "fflate";
function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
export function saveFile(name, blob) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportRows(rows, format, name) {
  if (format === "pdf") return saveFile(name+".pdf",tablePdf(rows,name));
  if (format === "csv") {
    const encoded = rows
      .map((row) =>
        row
          .map((x) =>
            x == null
              ? ""
              : typeof x === "number"
                ? x
                : '"' +
                  String(x)
                    .replace(/^[=+\-@]/, "'$&")
                    .replaceAll('"', '""') +
                  '"',
          )
          .join(","),
      )
      .join("\r\n");
    return saveFile(
      name + ".csv",
      new Blob(["\uFEFF", encoded], { type: "text/csv;charset=utf-8" }),
    );
  }
  const ns = "http://schemas.openxmlformats.org",
    main = ns + "/spreadsheetml/2006/main",
    rel = ns + "/officeDocument/2006/relationships";
  function column(index) {
    let s = "";
    for (let n = index + 1; n; n = Math.floor((n - 1) / 26))
      s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }
  const data = rows
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map((x, j) => {
            const ref = column(j) + (i + 1);
            if (x == null) return '<c r="' + ref + '"/>';
            return typeof x === "number"
              ? '<c r="' + ref + '"><v>' + x + "</v></c>"
              : '<c r="' +
                  ref +
                  '" t="inlineStr"><is><t>' +
                  escapeXml(x) +
                  "</t></is></c>";
          })
          .join("") +
        "</row>",
    )
    .join("");
  const files = {
    "[Content_Types].xml":
      '<Types xmlns="' +
      ns +
      '/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels":
      '<Relationships xmlns="' +
      ns +
      '/package/2006/relationships"><Relationship Id="rId1" Type="' +
      rel +
      '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":
      '<workbook xmlns="' +
      main +
      '" xmlns:r="' +
      rel +
      '"><sheets><sheet name="Electrical report" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships xmlns="' +
      ns +
      '/package/2006/relationships"><Relationship Id="rId1" Type="' +
      rel +
      '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml":
      '<worksheet xmlns="' +
      main +
      '"><sheetData>' +
      data +
      "</sheetData></worksheet>",
  };
  const zipped = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([key, val]) => [key, strToU8(val)]),
    ),
  );
  saveFile(
    name + ".xlsx",
    new Blob([zipped], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
}
