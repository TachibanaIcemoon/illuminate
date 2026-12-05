import { randomUUID } from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import type { PDFHighlight } from "../src/shared/ipc.js";
import { APP_NAME } from "../src/shared/brand.js";
import { LEGACY_DOCUMENT_BRAND, isApplicationBrand } from "../src/shared/legacy-format.js";

export interface PDFEditResult { bytes: Uint8Array; count: number }

const palette = {
  yellow: [1, 0.83, 0.2],
  green: [0.29, 0.8, 0.54],
  pink: [0.97, 0.48, 0.65],
} as const;

export async function addPDFHighlights(bytes: Uint8Array, highlights: readonly PDFHighlight[]): Promise<PDFEditResult> {
  if (!Array.isArray(highlights) || highlights.length < 1 || highlights.length > 500) {
    throw new Error("请选择需要高亮的原文。");
  }
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  for (const highlight of highlights) {
    validateHighlight(highlight, document.getPageCount());
    const page = document.getPage(highlight.pageIndex);
    const rects = highlight.rects;
    type HighlightRect = PDFHighlight["rects"][number];
    const rectangle = [Math.min(...rects.map((rect: HighlightRect) => rect.left)), Math.min(...rects.map((rect: HighlightRect) => rect.bottom)),
      Math.max(...rects.map((rect: HighlightRect) => rect.right)), Math.max(...rects.map((rect: HighlightRect) => rect.top))];
    const quads = rects.flatMap((rect: HighlightRect) => [rect.left, rect.top, rect.right, rect.top, rect.left, rect.bottom, rect.right, rect.bottom]);
    const color: NonNullable<PDFHighlight["color"]> = highlight.color ?? "yellow";
    const annotation = document.context.obj({
      Type: "Annot", Subtype: "Highlight", Rect: rectangle, QuadPoints: quads,
      C: [...palette[color]], CA: 0.35, F: 4,
      T: PDFHexString.fromText(APP_NAME), NM: PDFString.of(APP_NAME + "-" + randomUUID()),
      Contents: PDFHexString.fromText(highlight.text?.slice(0, 20_000) ?? ""),
    });
    page.node.addAnnot(document.context.register(annotation));
  }
  return { bytes: await document.save(), count: highlights.length };
}

export async function removeIlluminateHighlights(bytes: Uint8Array): Promise<PDFEditResult> {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  let count = 0;
  for (const page of document.getPages()) {
    const annotations = page.node.Annots();
    if (!(annotations instanceof PDFArray)) continue;
    for (let index = annotations.size() - 1; index >= 0; index -= 1) {
      const annotation = document.context.lookup(annotations.get(index));
      if (!(annotation instanceof PDFDict) || annotation.get(PDFName.of("Subtype"))?.toString() !== "/Highlight") continue;
      const name = pdfText(annotation.get(PDFName.of("NM")));
      const author = pdfText(annotation.get(PDFName.of("T")));
      if (name.startsWith(APP_NAME + "-") || name.startsWith(LEGACY_DOCUMENT_BRAND + "-") || isApplicationBrand(author)) {
        annotations.remove(index);
        count += 1;
      }
    }
  }
  return { bytes: count ? await document.save() : bytes, count };
}

function pdfText(value: unknown): string {
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : "";
}

function validateHighlight(value: PDFHighlight, pageCount: number): void {
  if (!value || !Number.isInteger(value.pageIndex) || value.pageIndex < 0 || value.pageIndex >= pageCount ||
    !Array.isArray(value.rects) || value.rects.length < 1 || value.rects.length > 2_000) {
    throw new Error("高亮页码或选区无效。");
  }
  if (value.color !== undefined && !(value.color in palette)) throw new Error("请选择有效的高亮颜色。");
  for (const rectangle of value.rects) {
    if (!rectangle || ![rectangle.left, rectangle.bottom, rectangle.right, rectangle.top].every((coordinate) =>
      typeof coordinate === "number" && Number.isFinite(coordinate) && Math.abs(coordinate) < 1_000_000,
    ) || rectangle.left >= rectangle.right || rectangle.bottom >= rectangle.top) {
      throw new Error("高亮选区坐标无效。");
    }
  }
}
