import { describe, expect, it } from "vitest";
import { inspectPDF } from "./pdf-inspector.js";

function minimalPDF(withInfo = true): Uint8Array {
  const objects = [
    "1 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n",
    "2 0 obj\n<</Type /Pages /Kids [3 0 R] /Count 1>>\nendobj\n",
    "3 0 obj\n<</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]>>\nendobj\n",
    ...(withInfo ? ["4 0 obj\n<</Title (A test paper)>>\nendobj\n"] : []),
  ];
  let source = "%PDF-1.4\n";
  const offsets = objects.map((object) => {
    const offset = Buffer.byteLength(source, "ascii");
    source += object;
    return offset;
  });
  const xrefOffset = Buffer.byteLength(source, "ascii");
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  source += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  source += `trailer\n<</Size ${objects.length + 1} /Root 1 0 R${withInfo ? " /Info 4 0 R" : ""}>>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(source, "ascii");
}

describe("inspectPDF", () => {
  it("reads page count and metadata title with pdfjs", async () => {
    await expect(inspectPDF(minimalPDF())).resolves.toEqual({
      pageCount: 1,
      title: "A test paper",
    });
  });

  it("accepts a valid PDF without an /Info dictionary", async () => {
    await expect(inspectPDF(minimalPDF(false))).resolves.toEqual({ pageCount: 1 });
  });

  it("rejects non-PDF bytes", async () => {
    await expect(inspectPDF(Buffer.from("not a pdf"))).rejects.toBeInstanceOf(Error);
  });
});
