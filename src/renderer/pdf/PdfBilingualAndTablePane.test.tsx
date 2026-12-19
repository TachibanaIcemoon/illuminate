import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  setBlindReviewState,
} from "../../shared/anonymize";
import type { PdfPositionedTextAtom } from "../../shared/literature/advancedLookupContracts";
import { consumeLiteratureDesignHandoff } from "../../shared/literature/designHandoff";
import { consumeLiteratureSpectrumHandoff } from "../../shared/literature/siSpectrumFingerprints";
import type { Paper } from "../../shared/models";
import {
  BILINGUAL_ALIGN_SPLIT_ID,
  matchSyncedSelectionToParagraphBlock,
  PdfBilingualAndTablePane,
  type PdfBilingualAndTablePaneProps,
  TABLE_OCSR_SPLIT_ID,
} from "./PdfBilingualAndTablePane";
import {
  clearBilingualTranslationCache,
  segmentPlainPageTextIntoParagraphBlocks,
} from "./pdfBilingualAlign";

function findElementByTestId(node: ReactNode, testId: string): ReactElement<Record<string, unknown>> | null {
  if (!isValidElement(node)) return null;
  const props = node.props as Record<string, unknown>;
  if (props["data-testid"] === testId) {
    return node as ReactElement<Record<string, unknown>>;
  }
  const children = props.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElementByTestId(child, testId);
      if (found) return found;
    }
  } else if (children) {
    return findElementByTestId(children as ReactNode, testId);
  }
  return null;
}

function renderAndCaptureVNode(props: PdfBilingualAndTablePaneProps): {
  html: string;
  vnode: ReactElement;
} {
  let captured!: ReactElement;
  function CaptureHarness() {
    captured = PdfBilingualAndTablePane(props);
    return captured;
  }
  const html = renderToStaticMarkup(createElement(CaptureHarness));
  return { html, vnode: captured };
}

function makeMockPaper(overrides: Partial<Paper> = {}): Paper {
  return {
    id: "paper-hmf-bilingual-01",
    filename: "hmf-oxidation-2026.pdf",
    title: "Selective Aerobic Oxidation of HMF to DFF over Au-Pd/TiO2",
    pageCount: 8,
    addedAt: 790_000_000,
    lastPage: 1,
    isFavorite: false,
    bookmarks: [],
    messages: [],
    notes: "",
    reports: {},
    doi: "10.1021/acscatal.6c00101",
    authors: ["Alice Smith", "Bob Chen"],
    journal: "ACS Catalysis",
    year: 2026,
    ...overrides,
  };
}

describe("PdfBilingualAndTablePane", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
    clearBilingualTranslationCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setBlindReviewState({ enabled: false, customTerms: [] });
    clearBilingualTranslationCache();
  });

  it("1. renders 'bilingual' mode with multi-paragraph plain text segmentation, offline glossary Chinese structural translations, role badges, anchored scientific term pills, and AI translate button", () => {
    expect(BILINGUAL_ALIGN_SPLIT_ID).toBe("__bilingual_align__");
    expect(TABLE_OCSR_SPLIT_ID).toBe("__table_ocsr__");

    const academicPageText = [
      "Selective Aerobic Oxidation of 5-Hydroxymethylfurfural (HMF) over Au-Pd/TiO2 Catalysts",
      "",
      "Abstract: Herein, we report the selective oxidation of 5-hydroxymethylfurfural (HMF) into 2,5-diformylfuran (DFF) in MeCN under mild reaction conditions [1, 2].",
      "",
      "2. Experimental Section",
      "",
      "General procedure for catalytic evaluation: HMF (1.0 mmol) and Au-Pd/TiO2 (25 mg) were stirred in MeCN (5 mL) at 80 °C for 4 h, purified by column chromatography, and characterized by 1H NMR and HRMS.",
      "",
      "3. Results and Discussion",
      "",
      "As summarized in Table 1, the catalytic performance was evaluated in detail, affording DFF in 94.5% isolated yield with 98.2% selectivity and high turnover frequency (TOF).",
      "",
      "Figure 1: Time-course conversion profile of HMF over bimetallic Au-Pd/TiO2 nanoparticles.",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "bilingual",
        pageNumber: 1,
        paper: makeMockPaper(),
        positionedAtoms: [],
        plainPageText: academicPageText,
        onHighlightAnchor: vi.fn(),
        projectId: "proj-pdf-qa",
      }),
    );

    expect(html).toContain('data-testid="pdf-bilingual-pane"');
    expect(html).toContain('data-testid="pdf-bilingual-ai-translate-btn"');
    expect(html).toContain("AI 深度学术精译本页");
    expect(html).toContain("离线术语锚定精读");
    expect(html).toContain("展开英文原文");

    // Multi-paragraph segmentation & structural role classification badges
    expect(html).toContain('data-testid="pdf-bilingual-block-0"');
    expect(html).toContain('data-testid="pdf-bilingual-block-1"');
    expect(html).toContain('data-testid="pdf-bilingual-block-2"');
    expect(html).toContain('data-testid="pdf-bilingual-block-3"');
    expect(html).toContain('data-testid="pdf-bilingual-block-4"');
    expect(html).toContain("论文标题");
    expect(html).toContain("摘要");
    expect(html).toContain("章节标题");
    expect(html).toContain("实验方法");
    expect(html).toContain("结果讨论");
    expect(html).toContain("图表题注");

    // Offline glossary structural Chinese translations & preserved metrics/citations
    expect(html).toContain("本文中，我们报道了");
    expect(html).toContain("5-羟甲基糠醛 (HMF)");
    expect(html).toContain("2,5-二甲醛基呋喃 (DFF)");
    expect(html).toContain("[1, 2]");
    expect(html).toContain("2. 实验与方法");
    expect(html).toContain("3. 结果与讨论");
    expect(html).toContain("94.5%");
    expect(html).toContain("98.2%");
    expect(html).toContain("图 1：");

    // Anchored scientific terminology pills across all 4 categories
    expect(html).toContain("pdf-term-pill--catalyst");
    expect(html).toContain("pdf-term-pill--chemical");
    expect(html).toContain("pdf-term-pill--metric");
    expect(html).toContain("pdf-term-pill--method");
    expect(html).toContain("Au-Pd/TiO2 · 金-钯/二氧化钛双金属催化剂");
    expect(html).toContain("HMF · 5-羟甲基糠醛");
    expect(html).toContain("DFF · 2,5-二甲醛基呋喃");
    expect(html).toContain("MeCN · 乙腈");
    expect(html).toContain("1H NMR · 核磁共振氢谱");
    expect(html).toContain("isolated yield · 分离收率");
  });

  it("2. segments 2-column positioned PdfPositionedTextAtom[] items in reading order with vertical page-position ratios", () => {
    const twoColumnAtoms: PdfPositionedTextAtom[] = [
      // Top full-width banner (spans across splitX ~ 300)
      {
        str: "Bimetallic Pd(OAc)2 and Au-Pd/TiO2 Systems for Selective HMF Valorization",
        x: 54,
        y: 735,
        width: 490,
        height: 16,
      },
      {
        str: "Abstract: In this work, we investigate aerobic oxidation of HMF to FDCA and DFF in H2O.",
        x: 54,
        y: 702,
        width: 490,
        height: 10.5,
      },
      // Left column: Experimental paragraph (x = 54..274)
      {
        str: "Experimental Section",
        x: 54,
        y: 640,
        width: 120,
        height: 12,
      },
      {
        str: "HMF (2.0 mmol) and Pd(OAc)2 (5 mol%) were stirred in MeCN (10 mL) at 80 °C.",
        x: 54,
        y: 616,
        width: 222,
        height: 10,
      },
      {
        str: "The product was purified by recrystallization and analyzed by HPLC.",
        x: 54,
        y: 602,
        width: 218,
        height: 10,
      },
      // Right column: Results paragraph (x = 318..540)
      {
        str: "Results and Discussion",
        x: 318,
        y: 640,
        width: 132,
        height: 12,
      },
      {
        str: "Table 1 summarizes the catalytic activity, where conversion reached 99.1% with 95.4% selectivity.",
        x: 318,
        y: 616,
        width: 224,
        height: 10,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "bilingual",
        pageNumber: 1,
        paper: makeMockPaper(),
        positionedAtoms: twoColumnAtoms,
        plainPageText: "",
        onHighlightAnchor: vi.fn(),
        pageHeightPt: 792,
      }),
    );

    expect(html).toContain('data-testid="pdf-bilingual-pane"');
    expect(html).toContain("页位 ");
    expect(html).toContain("Pd(OAc)2 · 醋酸钯");
    expect(html).toContain("HPLC · 高效液相色谱");
    expect(html).toContain("FDCA · 2,5-呋喃二甲酸");

    // Verify reading order: Experimental (left column) appears before Results (right column)
    const expIdx = html.indexOf("实验与方法");
    const resIdx = html.indexOf("结果与讨论");
    expect(expIdx).toBeGreaterThan(-1);
    expect(resIdx).toBeGreaterThan(expIdx);
  });

  it("3. scrubs Chinese/English university names and custom author/lab sensitive strings in 'bilingual' mode when blind-review mode is active", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["Prof. Zhang Wei", "KeyLab-Secret-702"],
    });

    const sensitiveAcademicText = [
      "Abstract: Researchers at 清华大学化学系 and Stanford University led by Prof. Zhang Wei in KeyLab-Secret-702 developed an Au-Pd/TiO2 catalyst.",
      "",
      "Herein, we report selective oxidation of HMF to DFF in MeCN at 80 °C in 96.0% yield, conducted at 复旦大学化学与分子工程学院 and University of Oxford.",
    ].join("\n");

    const scrubbedHtml = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "bilingual",
        pageNumber: 2,
        paper: makeMockPaper({
          title: "Confidential Study from 清华大学化学系 by Prof. Zhang Wei",
        }),
        positionedAtoms: [],
        plainPageText: sensitiveAcademicText,
        onHighlightAnchor: vi.fn(),
      }),
    );

    expect(scrubbedHtml).toContain('data-testid="pdf-bilingual-pane"');
    expect(scrubbedHtml).not.toContain("清华大学");
    expect(scrubbedHtml).not.toContain("复旦大学");
    expect(scrubbedHtml).not.toContain("Stanford University");
    expect(scrubbedHtml).not.toContain("University of Oxford");
    expect(scrubbedHtml).not.toContain("Prof. Zhang Wei");
    expect(scrubbedHtml).not.toContain("KeyLab-Secret-702");

    expect(scrubbedHtml).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(scrubbedHtml).toContain(ANONYMIZED_INSTITUTION_EN);
    expect(scrubbedHtml).toContain(ANONYMIZED_CUSTOM_TERM);

    // Core scientific terms and metrics remain intact under blind review
    expect(scrubbedHtml).toContain("Au-Pd/TiO2 · 金-钯/二氧化钛双金属催化剂");
    expect(scrubbedHtml).toContain("HMF · 5-羟甲基糠醛");
    expect(scrubbedHtml).toContain("DFF · 2,5-二甲醛基呋喃");
    expect(scrubbedHtml).toContain("96.0%");
  });

  it("4. renders graceful empty and atom-extraction loading states in 'bilingual' mode with disabled AI button", () => {
    const loadingHtml = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "bilingual",
        pageNumber: 3,
        paper: makeMockPaper(),
        positionedAtoms: [],
        plainPageText: "   ",
        onHighlightAnchor: vi.fn(),
        isExtractingAtoms: true,
      }),
    );

    expect(loadingHtml).toContain('data-testid="pdf-bilingual-pane"');
    expect(loadingHtml).toContain("正在提取第 3 页双栏版式与术语…");
    expect(loadingHtml).toMatch(
      /data-testid="pdf-bilingual-ai-translate-btn"[^>]*disabled/,
    );

    const emptyHtml = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "bilingual",
        pageNumber: 3,
        paper: makeMockPaper(),
        positionedAtoms: [],
        plainPageText: "",
        onHighlightAnchor: vi.fn(),
        isExtractingAtoms: false,
      }),
    );

    expect(emptyHtml).toContain("第 3 页暂无可分段的英文文本");
  });

  it("5. renders 'table-ocsr' mode from positioned atoms, reconstructs multi-column screening table (Entry / Catalyst / Solvent / Temp / Yield), recognizes HMF / DFF / Pd(OAc)2 with verbatim SMILES, and exposes CSV + /design + /draw action buttons", () => {
    const screeningTableAtoms: PdfPositionedTextAtom[] = [
      // Caption row
      {
        str: "Table 1. Catalytic oxidation of HMF to DFF under various conditions",
        x: 60,
        y: 680,
        width: 390,
        height: 11,
      },
      // Header row: Entry | Catalyst | Solvent | Temp (°C) | Yield (%)
      { str: "Entry", x: 60, y: 652, width: 34, height: 10 },
      { str: "Catalyst", x: 130, y: 652, width: 60, height: 10 },
      { str: "Solvent", x: 240, y: 652, width: 52, height: 10 },
      { str: "Temp (°C)", x: 340, y: 652, width: 62, height: 10 },
      { str: "Yield (%)", x: 440, y: 652, width: 56, height: 10 },
      // Row 1: 1 | Pd(OAc)2 | MeCN | 80 | 94%
      { str: "1", x: 60, y: 632, width: 12, height: 10 },
      { str: "Pd(OAc)2", x: 130, y: 632, width: 54, height: 10 },
      { str: "MeCN", x: 240, y: 632, width: 36, height: 10 },
      { str: "80", x: 340, y: 632, width: 18, height: 10 },
      { str: "94%", x: 440, y: 632, width: 26, height: 10 },
      // Row 2: 2 | Au-Pd/TiO2 | DMF | 100 | 97%
      { str: "2", x: 60, y: 614, width: 12, height: 10 },
      { str: "Au-Pd/TiO2", x: 130, y: 614, width: 66, height: 10 },
      { str: "DMF", x: 240, y: 614, width: 30, height: 10 },
      { str: "100", x: 340, y: 614, width: 24, height: 10 },
      { str: "97%", x: 440, y: 614, width: 26, height: 10 },
      // Row 3 (intentionally omits Solvent cell to verify empty-cell column alignment): 3 | CuBr2 | [empty] | 60 | 68%
      { str: "3", x: 60, y: 596, width: 12, height: 10 },
      { str: "CuBr2", x: 130, y: 596, width: 38, height: 10 },
      { str: "60", x: 340, y: 596, width: 18, height: 10 },
      { str: "68%", x: 440, y: 596, width: 26, height: 10 },
    ];

    const html = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "table-ocsr",
        pageNumber: 4,
        paper: makeMockPaper(),
        positionedAtoms: screeningTableAtoms,
        plainPageText:
          "Substrate 5-hydroxymethylfurfural (HMF) was oxidized to 2,5-diformylfuran (DFF) using Pd(OAc)2 in MeCN.",
        onHighlightAnchor: vi.fn(),
        projectId: "proj-pdf-qa",
      }),
    );

    expect(html).toContain('data-testid="pdf-table-ocsr-pane"');
    expect(html).toContain("重构表格 1");
    expect(html).toContain('data-testid="pdf-ocsr-table-card-0"');
    expect(html).toContain("3 行 × 5 列");

    // Reconstructed table headers & cells
    expect(html).toContain("<th>Entry</th>");
    expect(html).toContain("<th>Catalyst</th>");
    expect(html).toContain("<th>Solvent</th>");
    expect(html).toContain("<th>Temp (°C)</th>");
    expect(html).toContain("<th>Yield (%)</th>");
    expect(html).toContain("<td><span>Pd(OAc)</span><sub>2</sub></td>");
    expect(html).toContain("<td><span>Au-Pd/TiO</span><sub>2</sub></td>");
    expect(html).toContain("<td><span>CuBr</span><sub>2</sub></td>");
    expect(html).toContain("<td></td>");
    expect(html).toContain("<td>94%</td>");
    expect(html).toContain("<td>97%</td>");

    // Reaction SMILES inferred from caption ("oxidation of HMF to DFF")
    expect(html).toContain("Entry 1:");
    expect(html).toContain("OCC1=CC=C(C=O)O1&gt;&gt;O=CC1=CC=C(C=O)O1");

    // Verbatim chemical structure recognition (HMF, DFF, Pd(OAc)2, MeCN)
    expect(html).toContain('data-testid="pdf-ocsr-chemical-card-0"');
    expect(html).toContain("5-Hydroxymethylfurfural (HMF)");
    expect(html).toContain("OCC1=CC=C(C=O)O1");
    expect(html).toContain("<span>C</span><sub>6</sub><span>H</span><sub>6</sub><span>O</span><sub>3</sub>");
    expect(html).toContain("2,5-Diformylfuran (DFF)");
    expect(html).toContain("O=CC1=CC=C(C=O)O1");
    expect(html).toContain("<span>C</span><sub>6</sub><span>H</span><sub>4</sub><span>O</span><sub>3</sub>");
    expect(html).toContain("Pd(OAc)2");
    expect(html).toContain("CC(=O)O[Pd]OC(C)=O");
    expect(html).toContain("<span>C</span><sub>4</sub><span>H</span><sub>6</sub><span>O</span><sub>4</sub><span>Pd</span>");
    expect(html).toContain("MeCN");
    expect(html).toContain("CC#N");

    // CSV download + /design + /draw action buttons
    expect(html).toContain('data-testid="pdf-table-download-csv-0"');
    expect(html).toContain("下载表格 CSV");
    expect(html).toContain('data-testid="pdf-table-handoff-design-0"');
    expect(html).toContain("将表格条件送入 /design 实验设计");
    expect(html).toContain('data-testid="pdf-chem-handoff-draw-0"');
    expect(html).toContain("送入 /draw 绘图");
  });

  it("6. reconstructs plain-text screening tables when positionedAtoms are empty and handles empty table-ocsr pages cleanly", () => {
    const plainTablePage = [
      "Table 2. Solvent and Catalyst Screening for HMF Oxidation to DFF",
      "| Entry | Catalyst | Solvent | Temp | Yield |",
      "| 1 | Pd(OAc)2 | MeCN | 80 °C | 92% |",
      "| 2 | TEMPO | Toluene | 70 °C | 88% |",
    ].join("\n");

    const plainHtml = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "table-ocsr",
        pageNumber: 5,
        paper: makeMockPaper(),
        positionedAtoms: [],
        plainPageText: plainTablePage,
        onHighlightAnchor: vi.fn(),
      }),
    );

    expect(plainHtml).toContain('data-testid="pdf-table-ocsr-pane"');
    expect(plainHtml).toContain('data-testid="pdf-ocsr-table-card-0"');
    expect(plainHtml).toContain("2 行 × 5 列");
    expect(plainHtml).toContain("CC(=O)O[Pd]OC(C)=O");
    expect(plainHtml).toContain("CC1(C)CCCC(C)(C)N1[O]");
    expect(plainHtml).toContain('data-testid="pdf-table-download-csv-0"');
    expect(plainHtml).toContain('data-testid="pdf-table-handoff-design-0"');
    expect(plainHtml).toContain('data-testid="pdf-chem-handoff-draw-0"');

    const emptyHtml = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "table-ocsr",
        pageNumber: 6,
        paper: makeMockPaper(),
        positionedAtoms: [],
        plainPageText: "",
        onHighlightAnchor: vi.fn(),
        isExtractingAtoms: false,
      }),
    );

    expect(emptyHtml).toContain("第 6 页未检出多列对齐表格");
    expect(emptyHtml).toContain("第 6 页暂未识别到已知化学物名称或缩写");
  });

  it("7. supports bilingual active block anchoring (click + Enter/Space + data-active) and inline '复制译文' clipboard copy with stopPropagation and '已复制 ✓' feedback", () => {
    const pageText = [
      "Abstract: Herein, we report selective aerobic oxidation of HMF to DFF over Au-Pd/TiO2 in MeCN.",
      "",
      "The reaction afforded DFF in 94.2% yield with 98.5% selectivity at 80 °C.",
    ].join("\n");

    const expectedBlocks = segmentPlainPageTextIntoParagraphBlocks({
      pageNumber: 1,
      pageText,
    });
    expect(expectedBlocks).toHaveLength(2);

    const onHighlightAnchor = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const { html, vnode } = renderAndCaptureVNode({
      mode: "bilingual",
      pageNumber: 1,
      paper: makeMockPaper(),
      positionedAtoms: [],
      plainPageText: pageText,
      onHighlightAnchor,
    });

    expect(html).toContain('data-testid="pdf-bilingual-copy-0"');
    expect(html).toContain('data-testid="pdf-bilingual-copy-1"');
    expect(html).toContain("复制译文");
    expect(html).not.toContain('data-active="true"');

    // 1. Clicking "复制译文" calls stopPropagation(), writes "${zh}\n(${en})", and does NOT trigger onHighlightAnchor
    const copyBtn0 = findElementByTestId(vnode, "pdf-bilingual-copy-0");
    expect(copyBtn0).not.toBeNull();
    const stopPropagation = vi.fn();
    (copyBtn0!.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation,
    });
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onHighlightAnchor).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(
      `${expectedBlocks[0].translatedZhText}\n(${expectedBlocks[0].sourceText})`,
    );

    // 2. Clicking or pressing Enter / Space on paragraph block invokes onHighlightAnchor with searchAnchorSnippet || sourceText.slice(0, 64)
    const block0 = findElementByTestId(vnode, "pdf-bilingual-block-0");
    const block1 = findElementByTestId(vnode, "pdf-bilingual-block-1");
    expect(block0).not.toBeNull();
    expect(block1).not.toBeNull();

    const expectedAnchor0 = (
      expectedBlocks[0].searchAnchorSnippet ||
      expectedBlocks[0].sourceText.slice(0, 64)
    ).trim();
    const expectedAnchor1 = (
      expectedBlocks[1].searchAnchorSnippet ||
      expectedBlocks[1].sourceText.slice(0, 64)
    ).trim();

    (block0!.props.onClick as () => void)();
    expect(onHighlightAnchor).toHaveBeenLastCalledWith(expectedAnchor0, {
      pdfYTopRatio: expectedBlocks[0].pdfYTopRatio,
    });

    const preventEnter = vi.fn();
    const selfTarget = {};
    (
      block1!.props.onKeyDown as (e: {
        key: string;
        preventDefault: () => void;
        target: object;
        currentTarget: object;
      }) => void
    )({
      key: "Enter",
      preventDefault: preventEnter,
      target: selfTarget,
      currentTarget: selfTarget,
    });
    expect(preventEnter).toHaveBeenCalledTimes(1);
    expect(onHighlightAnchor).toHaveBeenLastCalledWith(expectedAnchor1, {
      pdfYTopRatio: expectedBlocks[1].pdfYTopRatio,
    });

    const preventSpace = vi.fn();
    (
      block0!.props.onKeyDown as (e: {
        key: string;
        preventDefault: () => void;
        target: object;
        currentTarget: object;
      }) => void
    )({
      key: " ",
      preventDefault: preventSpace,
      target: selfTarget,
      currentTarget: selfTarget,
    });
    expect(preventSpace).toHaveBeenCalledTimes(1);
    expect(onHighlightAnchor).toHaveBeenLastCalledWith(expectedAnchor0, {
      pdfYTopRatio: expectedBlocks[0].pdfYTopRatio,
    });

    // 3. Verify active block data-active="true" & copied feedback "已复制 ✓" render cleanly
    const activeCopiedHtml = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "bilingual",
        pageNumber: 1,
        paper: makeMockPaper(),
        positionedAtoms: [],
        plainPageText: pageText,
        onHighlightAnchor,
        initialActiveBlockId: expectedBlocks[0].id,
        initialCopiedBlockId: expectedBlocks[0].id,
      }),
    );
    expect(activeCopiedHtml).toContain('data-active="true"');
    expect(activeCopiedHtml).toContain("已同步高亮左栏原文");
    expect(activeCopiedHtml).toContain("已复制 ✓");
  });

  it("8. renders inline Mod-10 verified CAS pills ('pdf-ocsr-verified-cas'), hands off footnote-annotated table cells to /design cleanly, and enforces zero <kbd> tags & < 980 lines", () => {
    consumeLiteratureDesignHandoff();

    const tableWithFootnotesAndCas = [
      "Table 1. Catalytic oxidation of HMF (CAS: 67-47-0) and 4-methylbenzaldehyde (CAS: 104-87-0) to DFF; control 4-chloroacetophenone (CAS: 99-91-9)",
      "| Entry | Catalyst | Solvent | Temp (°C) | Time (h) | Yield (%) | Sel. (%) |",
      "| 1 | Pd(OAc)2 | MeCN | 80ᵃ | 4ᵇ | 94.2ᵃ | 96ᵇ |",
      "| 2 | Au-Pd/TiO2 | DMF | 100 | 6 | 92% (89%) | >99 |",
      "| 3 | TEMPO | Toluene | 70 | 8 | 88.5% [c] | 95 |",
    ].join("\n");

    const { html, vnode } = renderAndCaptureVNode({
      mode: "table-ocsr",
      pageNumber: 4,
      paper: makeMockPaper(),
      positionedAtoms: [],
      plainPageText: tableWithFootnotesAndCas,
      onHighlightAnchor: vi.fn(),
      projectId: "proj-cas-qa",
    });

    // Verified Mod-10 CAS badges rendered inline on dictionary & ±48-char context compounds
    expect(html).toContain('data-testid="pdf-ocsr-verified-cas"');
    expect(html).toContain('title="CAS Registry Mod-10 校验通过"');
    expect(html).toContain("CAS 67-47-0 ✓");
    expect(html).toContain("CAS 104-87-0 ✓");
    expect(html).toContain("CAS 823-82-5 ✓");
    expect(html).toContain("CAS 3375-31-3 ✓");
    expect(html).toContain("CAS 75-05-8 ✓");

    // Invalid Mod-10 checksum lookalike 99-91-9 MUST NEVER render as a verified CAS pill
    expect(html).not.toContain("CAS 99-91-9 ✓");
    const chemGridHtml = html.slice(html.indexOf("pdf-chem-grid"));
    expect(chemGridHtml).toContain("4-Chloroacetophenone");
    expect(chemGridHtml).not.toContain("99-91-9");

    // Trigger /design handoff on footnote-annotated table cells and verify clean yield extraction
    const designBtn = findElementByTestId(vnode, "pdf-table-handoff-design-0");
    expect(designBtn).not.toBeNull();
    (designBtn!.props.onClick as () => void)();

    const handoff = consumeLiteratureDesignHandoff();
    expect(handoff).toBeDefined();
    const yields = handoff!.extractedConditions
      .map((c) => c.yieldOrSelectivity)
      .filter(Boolean);
    expect(yields).toContain("94.2% yield");
    expect(yields).toContain("92% yield");
    expect(yields).toContain("88.5% yield");

    // Zero <kbd> tags in rendered output and source file, plus strict < 980 line budget
    expect(html.toLowerCase()).not.toContain("<kbd");
    const paneSourcePath = fileURLToPath(
      new URL("./PdfBilingualAndTablePane.tsx", import.meta.url),
    );
    const paneSource = readFileSync(paneSourcePath, "utf8");
    expect(paneSource.toLowerCase()).not.toContain("<kbd");
    expect(paneSource.split(/\r?\n/).length).toBeLessThan(980);
  });

  it("9. synchronizes left-pane PDF selections (syncedPdfSelection) to the best matching right-hand bilingual block with data-synced-from-pdf='true', data-active='true', and yRatio tie-breaking", () => {
    const positionedAtoms: PdfPositionedTextAtom[] = [
      {
        str: "Selective Oxidation over Au-Pd/TiO2 Bimetallic Catalysts",
        x: 54,
        y: 730,
        width: 460,
        height: 15,
      },
      {
        str: "Abstract: Herein, we report selective aerobic oxidation of HMF with H2O2 in MeCN.",
        x: 54,
        y: 670,
        width: 460,
        height: 11,
      },
      {
        str: "In control runs, magnetic Fe3O4 and Au-Pd/TiO2 delivered 96.4% isolated yield at 80 °C.",
        x: 54,
        y: 260,
        width: 460,
        height: 11,
      },
    ];

    // 1. Substring + token match on paragraph 2 (bottom block, y = 260 on 792pt page => yTopRatio ~ 0.66)
    const { vnode } = renderAndCaptureVNode({
      mode: "bilingual",
      pageNumber: 2,
      paper: makeMockPaper(),
      positionedAtoms,
      plainPageText: "",
      pageHeightPt: 792,
      onHighlightAnchor: vi.fn(),
      syncedPdfSelection: {
        text: "Au-Pd/TiO2",
        yRatio: 0.67,
        revision: 1,
      },
    });

    const block0 = findElementByTestId(vnode, "pdf-bilingual-block-0");
    const block1 = findElementByTestId(vnode, "pdf-bilingual-block-1");
    const block2 = findElementByTestId(vnode, "pdf-bilingual-block-2");
    expect(block0).not.toBeNull();
    expect(block1).not.toBeNull();
    expect(block2).not.toBeNull();

    // Even though 'Au-Pd/TiO2' appears in BOTH block 0 (top) and block 2 (yRatio ~ 0.67), yRatio selects block 2!
    expect(block0!.props["data-active"]).toBeUndefined();
    expect(block0!.props["data-synced-from-pdf"]).toBeUndefined();
    expect(block1!.props["data-active"]).toBeUndefined();
    expect(block2!.props["data-active"]).toBe("true");
    expect(block2!.props["data-synced-from-pdf"]).toBe("true");

    // 2. Selecting 'Au-Pd/TiO2' near top of page (yRatio ~ 0.08) selects block 0 instead
    const topRender = renderAndCaptureVNode({
      mode: "bilingual",
      pageNumber: 2,
      paper: makeMockPaper(),
      positionedAtoms,
      plainPageText: "",
      pageHeightPt: 792,
      onHighlightAnchor: vi.fn(),
      syncedPdfSelection: {
        text: "Au-Pd/TiO2",
        yRatio: 0.08,
        revision: 2,
      },
    });
    const topBlock0 = findElementByTestId(topRender.vnode, "pdf-bilingual-block-0");
    const topBlock2 = findElementByTestId(topRender.vnode, "pdf-bilingual-block-2");
    expect(topBlock0!.props["data-active"]).toBe("true");
    expect(topBlock0!.props["data-synced-from-pdf"]).toBe("true");
    expect(topBlock2!.props["data-active"]).toBeUndefined();

    // 3. Unrelated selection text returns null without false positive highlight
    const blocks = segmentPlainPageTextIntoParagraphBlocks({
      pageNumber: 2,
      pageText: "Herein, we report selective oxidation of HMF to DFF in MeCN.",
    });
    expect(
      matchSyncedSelectionToParagraphBlock(blocks, {
        text: "cosmological redshift gravitational lensing supernova",
        yRatio: 0.15,
        revision: 3,
      }),
    ).toBeNull();
  });

  it("10. renders chemical formula, isotope, and inverse-unit <sub>/<sup> typography (TiO2, H2O2, Fe3O4, 13C NMR, cm-1) in bilingual paragraphs", () => {
    const formulaText =
      "Catalytic decomposition of H2O2 over magnetic Fe3O4 and Au-Pd/TiO2 was monitored by 13C NMR and FT-IR at 1678 cm-1.";

    const html = renderToStaticMarkup(
      createElement(PdfBilingualAndTablePane, {
        mode: "bilingual",
        pageNumber: 3,
        paper: makeMockPaper(),
        positionedAtoms: [],
        plainPageText: formulaText,
        onHighlightAnchor: vi.fn(),
        initialShowSourceInline: true,
      }),
    );

    expect(html).toContain("TiO</span><sub>2</sub>");
    expect(html).toContain("<sub>2</sub><span>O</span><sub>2</sub>");
    expect(html).toContain("Fe</span><sub>3</sub><span>O</span><sub>4</sub>");
    expect(html).toContain("<sup>13</sup><span>C NMR");
    expect(html).toMatch(/cm<\/span><sup>[−-]1<\/sup>/);
  });

  it("11. extracts SI NMR/HRMS/IR/HPLC spectral fingerprints in 'table-ocsr' mode, renders 'pdf-ocsr-si-fingerprints' without empty-page messages, and hands off to /spectrum", () => {
    consumeLiteratureSpectrumHandoff();
    const dispatchedEvents: CustomEvent[] = [];
    vi.stubGlobal("window", {
      dispatchEvent: (evt: Event) => {
        dispatchedEvents.push(evt as CustomEvent);
        return true;
      },
    });

    const siCharacterizationPage = [
      "Product 3a: Pale yellow solid (93% yield).",
      "1H NMR (400 MHz, CDCl3): δ 9.84 (s, 2H), 7.42 (d, J = 3.6 Hz, 2H).",
      "13C NMR (101 MHz, CDCl3): δ 179.2, 154.1, 119.3.",
      "FT-IR (ATR): νmax 3120, 1678, 1516 cm-1.",
      "HPLC (Chiralpak AD-H, hexane/i-PrOH = 90:10, 254 nm): tR = 8.42 min (98% ee).",
      "HRMS (ESI-TOF) m/z: [M + Na]+ calcd for C6H4O3Na 147.0053; found 147.0056.",
    ].join("\n");

    const { html, vnode } = renderAndCaptureVNode({
      mode: "table-ocsr",
      pageNumber: 7,
      paper: makeMockPaper({ id: "paper-si-hmf-07" }),
      positionedAtoms: [],
      plainPageText: siCharacterizationPage,
      onHighlightAnchor: vi.fn(),
      projectId: "proj-si-spectrum",
    });

    // Top stat pill shows SI fingerprint count & empty-page messages are suppressed
    expect(html).toContain("SI 谱图指纹 1");
    expect(html).not.toContain("未检出多列对齐表格");
    expect(html).not.toContain("暂未识别到已知化学物名称或缩写");

    // SI spectral fingerprint card & modality summary pills
    expect(html).toContain('data-testid="pdf-ocsr-si-fingerprints"');
    expect(html).toContain('data-testid="pdf-ocsr-handoff-spectrum"');
    expect(html).toContain("送入 /spectrum 逐峰核验");
    expect(html).toContain("Product 3a");
    expect(html).toContain("1H NMR");
    expect(html).toContain("2 峰 · CDCl3");
    expect(html).toContain("13C NMR");
    expect(html).toContain("3 峰 · CDCl3");
    expect(html).toContain("HRMS");
    expect(html).toContain("found 147.0056");
    expect(html).toContain("IR");
    expect(html).toContain("1678");
    expect(html).toContain("HPLC tR");
    expect(html).toContain("8.42 min");

    // Trigger 1-click /spectrum handoff
    const handoffBtn = findElementByTestId(vnode, "pdf-ocsr-handoff-spectrum");
    expect(handoffBtn).not.toBeNull();
    (handoffBtn!.props.onClick as () => void)();

    const handoffPayload = consumeLiteratureSpectrumHandoff();
    expect(handoffPayload).toBeDefined();
    expect(handoffPayload!.projectId).toBe("proj-si-spectrum");
    expect(handoffPayload!.fingerprints).toHaveLength(1);
    expect(handoffPayload!.fingerprints[0]!.compoundName).toBe("Product 3a");
    expect(handoffPayload!.fingerprints[0]!.pageNumber).toBe(7);
    expect(handoffPayload!.fingerprints[0]!.h1Nmr?.shifts).toHaveLength(2);
    expect(handoffPayload!.fingerprints[0]!.c13Nmr?.shiftsPpm).toEqual([179.2, 154.1, 119.3]);
    expect(handoffPayload!.fingerprints[0]!.hrms?.foundMz).toBe(147.0056);

    const routeEvt = dispatchedEvents.find((e) => e.type === "illuminate:skill-route-navigate");
    expect(routeEvt).toBeDefined();
    expect(routeEvt!.detail).toEqual({
      skillId: "spectrum",
      subpageId: "peak-integration",
    });
  });
});
