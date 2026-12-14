import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownText } from "../components/MarkdownText";
import {
  buildSearchMatchSnippets,
  calculateFitWidthScale,
  clampPageNumber,
  clampPdfZoom,
  consumePendingPdfSelectionAction,
  convertClientRectsToPdfRects,
  convertPdfQuadPointsToViewportRects,
  detectAcademicSectionsFromPages,
  enqueuePendingPdfSelectionAction,
  findPdfTextMatches,
  findPdfTextItemMatches,
  normalizeRotation,
  normalizeBookmarkPageIndexes,
  parsePageCitationsInText,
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

describe("Academic section detection helpers", () => {
  it("detects canonical English academic sections across numbered and inline abstract styles", () => {
    const sections = detectAcademicSectionsFromPages([
      {
        pageNumber: 1,
        text: "Selective Catalytic Oxidation of HMF\nAbstract: We report a high-yield catalytic system.\n1. Introduction\nBiomass valorization is critical.",
      },
      {
        pageNumber: 2,
        text: "II. EXPERIMENTAL SECTION\nCatalysts were synthesized via impregnation.",
      },
      {
        pageNumber: 4,
        text: "3. Results and Discussion\nTable 1 summarizes conversion and selectivity.",
      },
      {
        pageNumber: 7,
        text: "4. Conclusions\nHigh FDCA yield was achieved.\nSupporting Information\n Crystallographic tables.\nAcknowledgments\nSupported by NSFC.\nReferences\n[1] Smith et al.",
      },
    ]);

    expect(sections).toEqual([
      { id: "abstract", title: "Abstract", pageNumber: 1 },
      { id: "introduction", title: "Introduction", pageNumber: 1 },
      { id: "experimental", title: "Experimental", pageNumber: 2 },
      { id: "results-and-discussion", title: "Results and Discussion", pageNumber: 4 },
      { id: "conclusion", title: "Conclusions", pageNumber: 7 },
      { id: "supporting-information", title: "Supporting Information", pageNumber: 7 },
      { id: "acknowledgments", title: "Acknowledgments", pageNumber: 7 },
      { id: "references", title: "References", pageNumber: 7 },
    ]);
  });

  it("detects canonical Chinese academic sections including spaced CJK headings", () => {
    const sections = detectAcademicSectionsFromPages([
      {
        pageNumber: 1,
        text: "5-羟甲基糠醛选择性氧化研究\n摘 要：本文构建了双金属催化体系。\n1 引 言\n生物质高效转化具有重要意义。",
      },
      {
        pageNumber: 2,
        text: "二、材料与方法\n所有试剂均为分析纯。",
      },
      {
        pageNumber: 3,
        text: "3 实 验 部 分\n反应在高压釜中进行。",
      },
      {
        pageNumber: 5,
        text: "4 结果与讨论\n转化率达到 98.4%。",
      },
      {
        pageNumber: 8,
        text: "5 结 论\n实现了温和条件下的高效催化。\n参 考 文 献\n[1] 张三等.",
      },
    ]);

    expect(sections).toEqual([
      { id: "abstract", title: "摘要", pageNumber: 1 },
      { id: "introduction", title: "引言", pageNumber: 1 },
      { id: "materials-and-methods", title: "材料与方法", pageNumber: 2 },
      { id: "experimental", title: "实验部分", pageNumber: 3 },
      { id: "results-and-discussion", title: "结果与讨论", pageNumber: 5 },
      { id: "conclusion", title: "结论", pageNumber: 8 },
      { id: "references", title: "参考文献", pageNumber: 8 },
    ]);
  });

  it("ignores mid-sentence occurrences and deduplicates repeated canonical headings", () => {
    const sections = detectAcademicSectionsFromPages([
      {
        pageNumber: 1,
        text: [
          "As discussed in the introduction, these experimental results and discussion align with prior methods.",
          "In conclusion, see the Supporting Information and references for background.",
          "本文在引言和实验部分提到的结论详见参考文献。",
          "Background",
        ].join("\n"),
      },
      {
        pageNumber: 2,
        text: "Methods\nCatalyst preparation.",
      },
      {
        pageNumber: 3,
        text: "Results\nKinetic curves.\nDiscussion\nMechanistic insight.",
      },
      {
        pageNumber: 4,
        text: "Conclusion\nSummary of findings.\nConclusions\nRepeated running header.",
      },
    ]);

    expect(sections).toEqual([
      { id: "background", title: "Background", pageNumber: 1 },
      { id: "methods", title: "Methods", pageNumber: 2 },
      { id: "results", title: "Results", pageNumber: 3 },
      { id: "discussion", title: "Discussion", pageNumber: 3 },
      { id: "conclusion", title: "Conclusion", pageNumber: 4 },
    ]);
  });
});

describe("Search match snippet helpers", () => {
  it("extracts clean +-42 character contextual snippets with ellipses when truncated", () => {
    const prefix = "A".repeat(50);
    const suffix = "B".repeat(50);
    const pages = [
      {
        pageNumber: 2,
        text: `${prefix} yield of 94.2% ${suffix}`,
      },
      {
        pageNumber: 5,
        text: "Short yield summary and second YIELD check.",
      },
    ];

    const snippets = buildSearchMatchSnippets(pages, "yield");
    expect(snippets).toHaveLength(3);
    expect(snippets[0].pageNumber).toBe(2);
    expect(snippets[0].matchIndexOnPage).toBe(0);
    expect(snippets[0].snippet.startsWith("…")).toBe(true);
    expect(snippets[0].snippet.endsWith("…")).toBe(true);
    expect(snippets[0].snippet).toContain("yield of 94.2%");

    expect(snippets[1]).toEqual({
      pageNumber: 5,
      matchIndexOnPage: 0,
      snippet: "Short yield summary and second YIELD check.",
    });
    expect(snippets[2]).toEqual({
      pageNumber: 5,
      matchIndexOnPage: 1,
      snippet: "Short yield summary and second YIELD check.",
    });
  });

  it("respects maxSnippets and returns empty for blank queries", () => {
    const pages = [{ pageNumber: 1, text: "catalyst one, catalyst two, catalyst three" }];
    expect(buildSearchMatchSnippets(pages, "catalyst", 2)).toHaveLength(2);
    expect(buildSearchMatchSnippets(pages, "   ")).toEqual([]);
    expect(buildSearchMatchSnippets(pages, "catalyst", 0)).toEqual([]);
  });
});

describe("Page citation parser helpers", () => {
  it("parses single, spaced, ranged, parenthesized, and comma-grouped page citations", () => {
    const text =
      "Key findings appear in [p.2], [p. 12], [p.3-5], [p.3–5], (p.4), and [p.2, p.7].";
    const parsed = parsePageCitationsInText(text);

    expect(parsed).toEqual([
      { start: 23, end: 28, raw: "[p.2]", pageNumber: 2 },
      { start: 30, end: 37, raw: "[p. 12]", pageNumber: 12 },
      { start: 39, end: 46, raw: "[p.3-5]", pageNumber: 3 },
      { start: 48, end: 55, raw: "[p.3–5]", pageNumber: 3 },
      { start: 57, end: 62, raw: "(p.4)", pageNumber: 4 },
      { start: 68, end: 72, raw: "[p.2", pageNumber: 2 },
      { start: 74, end: 78, raw: "p.7]", pageNumber: 7 },
    ]);

    for (const item of parsed) {
      expect(text.slice(item.start, item.end)).toBe(item.raw);
    }
  });

  it("ignores non-page tokens, zero pages, and markdown links", () => {
    const text =
      "Peak [P1] and (p2) or p.5 in prose, [p.0], and [p.2](https://example.org/paper.pdf) stay untouched.";
    expect(parsePageCitationsInText(text)).toEqual([]);
  });
});

describe("Pending selection action queue", () => {
  it("consumes queued selection action once for the matching paper", () => {
    enqueuePendingPdfSelectionAction({
      paperId: "paper-1",
      pageNumber: 4,
      text: "96% conversion at 80 C",
      action: "quote-to-note",
    });

    expect(consumePendingPdfSelectionAction("other-paper")).toBeNull();
    const consumed = consumePendingPdfSelectionAction("paper-1");
    expect(consumed).toMatchObject({
      paperId: "paper-1",
      pageNumber: 4,
      text: "96% conversion at 80 C",
      action: "quote-to-note",
    });
    expect(consumePendingPdfSelectionAction("paper-1")).toBeNull();
  });
});

describe("MarkdownText clickable page citation pills", () => {
  it("keeps rendering unchanged when onPageCitationClick is omitted", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownText, {
        text: "Yield reached **94.2% [p.4]** and `[p.2]` (p.7).",
      }),
    );
    expect(html).not.toContain("markdown-page-cite");
    expect(html).toContain("<strong>94.2% [p.4]</strong>");
    expect(html).toContain("<code>[p.2]</code>");
  });

  it("renders clickable buttons for [p.X], [p.X-Y], [p.X, p.Y], and (p.X) outside code spans", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownText, {
        text: "Evidence in [p.2, p.7], **94% [p.3-5]**, `(p.9)`, and (p.4).",
        onPageCitationClick: () => {},
      }),
    );
    expect(html).toContain(
      '<button type="button" class="markdown-page-cite" title="跳转至论文第 2 页">[p.2]</button>',
    );
    expect(html).toContain(
      '<button type="button" class="markdown-page-cite" title="跳转至论文第 7 页">[p.7]</button>',
    );
    expect(html).toContain(
      '<button type="button" class="markdown-page-cite" title="跳转至论文第 3 页">[p.3-5]</button>',
    );
    expect(html).toContain(
      '<button type="button" class="markdown-page-cite" title="跳转至论文第 4 页">[p.4]</button>',
    );
    expect(html).toContain("<code>(p.9)</code>");
    expect(html).not.toContain('title="跳转至论文第 9 页"');
  });
});
