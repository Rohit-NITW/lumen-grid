// Render Unicode labels using browser fonts and package pages as an ordinary PDF.
const encode = (text) => new TextEncoder().encode(text);
export function tablePdf(rows, title) {
  const [header, ...data] = rows;
  const panels = [];
  for (let index = 1; index < header.length; index += 5) {
    const columns = [
      0,
      ...Array.from(
        { length: Math.min(5, header.length - index) },
        (_, i) => index + i,
      ),
    ];
    for (let offset = 0; offset < Math.max(data.length, 1); offset += 24)
      panels.push({ columns, offset });
  }
  if (!panels.length) panels.push({ columns: [0], offset: 0 });
  const chunks = [],
    offsets = [0];
  let length = 0;
  function write(value) {
    const bytes = typeof value === "string" ? encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  }
  function object(id, body) {
    offsets[id] = length;
    write(id + " 0 obj\n");
    body();
    write("\nendobj\n");
  }
  write("%PDF-1.4\n");
  object(1, () => write("<< /Type /Catalog /Pages 2 0 R >>"));
  object(2, () =>
    write(
      "<< /Type /Pages /Count " +
        panels.length +
        " /Kids [" +
        panels.map((_, i) => 3 + 3 * i + " 0 R").join(" ") +
        "] >>",
    ),
  );
  for (const [page, { columns, offset }] of panels.entries()) {
    const canvas = document.createElement("canvas");
    canvas.width = 1300;
    canvas.height = 920;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 1300, 920);
    ctx.fillStyle = "#154c49";
    ctx.font = "bold 29px sans-serif";
    ctx.fillText(title.replaceAll("-", " "), 40, 50, 1220);
    ctx.font = "17px sans-serif";
    ctx.fillStyle = "#415461";
    ctx.fillText("LumenGrid  ·  " + (page + 1) + " / " + panels.length, 40, 80);
    let y = 117;
    function draw(row, headerRow) {
      ctx.fillStyle = headerRow ? "#d9eeea" : "#f2f5f7";
      ctx.fillRect(40, y - 21, 1220, 29);
      ctx.fillStyle = "#162f3b";
      ctx.font = (headerRow ? "bold " : "") + "16px sans-serif";
      const width = 1220 / columns.length;
      columns.forEach((c, i) => {
        const value = row[c],
          v =
            value == null
              ? "—"
              : typeof value === "number"
                ? value.toLocaleString("en-IN", { maximumFractionDigits: 6 })
                : String(value);
        ctx.fillText(v, 47 + i * width, y, width - 14);
      });
      y += 31;
    }
    draw(header, true);
    for (const row of data.slice(offset, offset + 24)) draw(row, false);
    const binary = atob(canvas.toDataURL("image/jpeg", 0.89).split(",")[1]);
    const picture = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const id = 3 + page * 3;
    object(id, () =>
      write(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 596] /Resources << /XObject << /Grid " +
          (id + 2) +
          " 0 R >> >> /Contents " +
          (id + 1) +
          " 0 R >>",
      ),
    );
    const drawImage = "q 842 0 0 596 0 0 cm /Grid Do Q\n";
    object(id + 1, () =>
      write(
        "<< /Length " +
          drawImage.length +
          " >>\nstream\n" +
          drawImage +
          "endstream",
      ),
    );
    object(id + 2, () => {
      write(
        "<< /Type /XObject /Subtype /Image /Width 1300 /Height 920 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
          picture.length +
          " >>\nstream\n",
      );
      write(picture);
      write("\nendstream");
    });
    canvas.width = 0;
  }
  const start = length;
  write("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
  for (const n of offsets.slice(1))
    write(String(n).padStart(10, "0") + " 00000 n \n");
  write(
    "trailer\n<< /Size " +
      offsets.length +
      " /Root 1 0 R >>\nstartxref\n" +
      start +
      "\n%%EOF\n",
  );
  return new Blob(chunks, { type: "application/pdf" });
}
