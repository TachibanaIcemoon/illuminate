import { describe, expect, it } from "vitest";
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { addPDFHighlights, removeIlluminateHighlights } from "./pdf-annotations.js";

async function fixture(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([612, 792]);
  page.drawText("A paper with an existing external note.", { x: 40, y: 700, size: 14, font });
  page.node.addAnnot(document.context.register(document.context.obj({
    Type: "Annot", Subtype: "Text", Rect: [20, 20, 40, 40],
    T: PDFString.of("Another reader"), Contents: PDFString.of("Preserve me"),
  })));
  return document.save();
}

describe("PDF annotation round trips", () => {
  it("preserves existing notes and stores real PDF highlight quads", async () => {
    const original = await fixture();
    const result = await addPDFHighlights(original, [{ pageIndex: 0,
      rects: [{ left: 40, bottom: 698, right: 220, top: 714 }, { left: 40, bottom: 678, right: 130, top: 694 }],
      color: "green", text: "选中的原文",
    }]);
    expect(result.count).toBe(1);
    const reopened = await PDFDocument.load(result.bytes);
    expect(reopened.getPageCount()).toBe(1);
    const annotations = reopened.getPage(0).node.Annots()!;
    expect(annotations.size()).toBe(2);
    const highlight = reopened.context.lookup(annotations.get(1), PDFDict);
    expect(highlight.get(PDFName.of("Subtype"))?.toString()).toBe("/Highlight");
    expect(highlight.get(PDFName.of("QuadPoints"))?.toString()).toContain("40 714 220 714");
    expect((highlight.get(PDFName.of("Contents")) as PDFHexString).decodeText()).toBe("选中的原文");

    const cleaned = await removeIlluminateHighlights(result.bytes);
    expect(cleaned.count).toBe(1);
    const cleanDocument = await PDFDocument.load(cleaned.bytes);
    const remaining = cleanDocument.getPage(0).node.Annots()!;
    expect(remaining.size()).toBe(1);
    expect(cleanDocument.context.lookup(remaining.get(0), PDFDict).get(PDFName.of("Subtype"))?.toString()).toBe("/Text");
  });

  it("leaves an unchanged PDF byte-for-byte when there are no own highlights", async () => {
    const original = await fixture();
    const result = await removeIlluminateHighlights(original);
    expect(result.count).toBe(0);
    expect(result.bytes).toBe(original);
  });

  it("rejects invalid pages or degenerate rectangles without changing the source", async () => {
    const original = await fixture();
    await expect(addPDFHighlights(original, [{ pageIndex: 1, rects: [{ left: 0, bottom: 0, right: 10, top: 10 }] }]))
      .rejects.toThrow(/页码/);
    await expect(addPDFHighlights(original, [{ pageIndex: 0, rects: [{ left: 10, bottom: 0, right: 10, top: 1 }] }]))
      .rejects.toThrow(/坐标/);
    expect((await PDFDocument.load(original)).getPage(0).node.Annots()?.size()).toBe(1);
  });
});
