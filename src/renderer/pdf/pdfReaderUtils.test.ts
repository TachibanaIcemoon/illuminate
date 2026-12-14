import { describe, expect, it } from "vitest";
import {
  calculateFitWidthScale,
  clampPageNumber,
  clampPdfZoom,
  convertClientRectsToPdfRects,
  convertPdfQuadPointsToViewportRects,
  findPdfTextMatches,
  findPdfTextItemMatches,
  normalizeRotation,
  normalizeBookmarkPageIndexes,
  stepPdfZoom,
  stepSearchMatchIndex,
  toggleBookmarkPageIndex,
} from "./pdfReaderUtils";

describe("PDF page helpers", () => {
  it("keeps page numbers inside the document", () => {
    expect(clampPageNumber(-4, 12)).toBe(1);
    expect(clampPageNumber(7.9, 12)).toBe(7);
    expect(clampPageNumber(99, 12)).toBe(12);
    expect(clampPageNumber(Number.NaN, 0)).toBe(1);
  });

  it("normalizes rotation in both directions", () => {
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(-90)).toBe(270);
  });
});

describe("PDF zoom helpers", () => {
  it("clamps and rounds zoom values", () => {
    expect(clampPdfZoom(0.1)).toBe(0.4);
    expect(clampPdfZoom(1.234)).toBe(1.23);
    expect(clampPdfZoom(8)).toBe(3);
  });

  it("steps zoom without leaving the supported range", () => {
    expect(stepPdfZoom(1, 1)).toBe(1.15);
    expect(stepPdfZoom(0.4, -1)).toBe(0.4);
    expect(stepPdfZoom(3, 1)).toBe(3);
  });

  it("calculates a fit-width scale with workspace padding", () => {
    expect(calculateFitWidthScale(840, 800, 40)).toBe(1);
    expect(calculateFitWidthScale(440, 800, 40)).toBe(0.5);
    expect(calculateFitWidthScale(0, 800)).toBe(1);
  });

  it("fits fractional PDF widths without rounding up past the reserved scrollbar", () => {
    const width = 583.2;
    const available = 516 - 40;
    const scale = calculateFitWidthScale(516, width);
    expect(scale * width).toBeCloseTo(available);
    expect(Math.floor(scale * width)).toBeLessThanOrEqual(available);
    expect(stepPdfZoom(scale, 1)).toBe(0.97);
  });
});

describe("PDF highlight coordinate helpers", () => {
  it("subtracts the page origin and converts CSS selection pixels to PDF points", () => {
    const result = convertClientRectsToPdfRects(
      [{ left: 120, top: 70, right: 220, bottom: 90 }],
      { left: 100, top: 50, right: 700, bottom: 850 },
      {
        width: 600,
        height: 800,
        convertToPdfPoint: (x, y) => [x, 800 - y],
      },
    );

    expect(result).toEqual([{ left: 20, bottom: 760, right: 120, top: 780 }]);
  });

  it("corrects rounded CSS dimensions and handles a rotated viewport", () => {
    const result = convertClientRectsToPdfRects(
      [{ left: 15, top: 25, right: 65, bottom: 45 }],
      { left: 5, top: 5, right: 305, bottom: 405 },
      {
        width: 600,
        height: 800,
        // A 90-degree inverse viewport transform: visual y becomes PDF x.
        convertToPdfPoint: (x, y) => [y, x],
      },
    );

    expect(result).toEqual([{ left: 40, bottom: 20, right: 80, top: 120 }]);
  });

  it("clips selections to the page and removes duplicate or empty rectangles", () => {
    const viewport = {
      width: 100,
      height: 100,
      convertToPdfPoint: (x: number, y: number): [number, number] => [x, 100 - y],
    };
    expect(
      convertClientRectsToPdfRects(
        [
          { left: -10, top: 10, right: 20, bottom: 30 },
          { left: -10, top: 10, right: 20, bottom: 30 },
          { left: 40, top: 40, right: 40.1, bottom: 60 },
        ],
        { left: 0, top: 0, right: 100, bottom: 100 },
        viewport,
      ),
    ).toEqual([{ left: 0, bottom: 70, right: 20, top: 90 }]);
  });

  it("maps persisted PDF QuadPoints into viewport rectangles", () => {
    expect(
      convertPdfQuadPointsToViewportRects(
        [10, 90, 60, 90, 10, 70, 60, 70],
        { convertToViewportPoint: (x, y) => [x * 2, (100 - y) * 2] },
      ),
    ).toEqual([{ left: 20, top: 20, width: 100, height: 40 }]);
  });
});

describe("PDF text search helpers", () => {
  it("finds case-insensitive matches across pages", () => {
    const matches = findPdfTextMatches(
      ["Protein folding and PROTEIN dynamics", "蛋白质 folding"],
      "protein",
    );

    expect(matches).toEqual([
      { pageNumber: 1, start: 0, length: 7 },
      { pageNumber: 1, start: 20, length: 7 },
    ]);
  });

  it("normalizes full-width text and ignores an empty query", () => {
    expect(findPdfTextMatches(["ＡＢＣ results"], "abc")).toHaveLength(1);
    expect(findPdfTextMatches(["protein\n\n folding"], "protein folding")).toHaveLength(1);
    expect(findPdfTextMatches(["anything"], "   ")).toEqual([]);
  });

  it("steps through matches with wrap-around", () => {
    expect(stepSearchMatchIndex(-1, 1, 3)).toBe(0);
    expect(stepSearchMatchIndex(2, 1, 3)).toBe(0);
    expect(stepSearchMatchIndex(0, -1, 3)).toBe(2);
    expect(stepSearchMatchIndex(0, 1, 0)).toBe(-1);
  });

  it("maps a normalized match back to exact text item offsets", () => {
    expect(
      findPdfTextItemMatches(["Protein folding", " and dynamics"], "folding and"),
    ).toEqual([
      {
        start: 8,
        length: 11,
        segments: [
          { itemIndex: 0, startOffset: 8, endOffset: 15 },
          { itemIndex: 1, startOffset: 1, endOffset: 4 },
        ],
      },
    ]);
  });

  it("keeps original UTF-16 offsets after compatibility normalization", () => {
    expect(findPdfTextItemMatches(["Result: ＡＢＣ"], "abc")[0]?.segments).toEqual([
      { itemIndex: 0, startOffset: 8, endOffset: 11 },
    ]);
    expect(findPdfTextItemMatches(["Cafe\u0301"], "café")[0]?.segments).toEqual([
      { itemIndex: 0, startOffset: 0, endOffset: 5 },
    ]);
  });
});

describe("PDF bookmark helpers", () => {
  it("deduplicates, sorts and drops invalid page indexes", () => {
    expect(normalizeBookmarkPageIndexes([3, 1, 3, -1, 8, 2.9], 5)).toEqual([
      1, 2, 3,
    ]);
  });

  it("toggles a zero-based page index", () => {
    expect(toggleBookmarkPageIndex([0, 2], 1, 4)).toEqual([0, 1, 2]);
    expect(toggleBookmarkPageIndex([0, 1, 2], 1, 4)).toEqual([0, 2]);
    expect(toggleBookmarkPageIndex([0], 9, 4)).toEqual([0]);
  });
});
