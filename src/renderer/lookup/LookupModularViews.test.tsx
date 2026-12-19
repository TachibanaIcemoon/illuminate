import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  anonymizeText,
  getBlindReviewState,
  setBlindReviewState,
} from "../../shared/anonymize";
import type { LookupZoteroSyncItemInput } from "../../shared/literature/advancedLookupContracts";
import {
  formatAcademicCitation,
  formatAcademicCitationBatch,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import type {
  PublicBibliographyVerifyResponse,
  PublicLookupPaperItem,
} from "../../shared/literature/publicLookupTypes";
import type { Paper } from "../../shared/models";
import { PreviewReaderWorkspace } from "../modules/preview/reader";
import {
  LookupCitationsView,
  type LookupCitationsViewProps,
} from "./LookupCitationsView";
import {
  CITATION_STYLES,
  CITATION_STYLE_LABELS,
  DEFAULT_INLINE_CITATION_POLISH_OPTIONS,
  type InlineCitationPolishOptions,
  type InlineCitationPolishResult,
} from "./lookupViewTypes";
import {
  comparisonRowToCitationInput,
  type PaperComparisonRow,
} from "./paperLookupEngine";

function makeComparisonRow(
  overrides: Partial<PaperComparisonRow> & {
    readonly paperId: string;
    readonly title: string;
  },
): PaperComparisonRow {
  return {
    authors: ["Lin Chen", "Elena Rostova"],
    authorsLabel: "Lin Chen, Elena Rostova",
    year: 2025,
    journal: "ACS Catalysis",
    doi: "10.1021/acscatal.5c01042",
    volume: "15",
    issue: "4",
    pages: "2140-2151",
    keyConcepts: ["HMF 选择性氧化", "Pd/C"],
    detectedMetrics: ["94.2% yield [p.2]"],
    detectedMetricItems: [
      {
        category: "yield",
        expression: "94.2% yield",
        pageNumber: 2,
        label: "94.2% yield [p.2]",
      },
    ],
    coreSummary: "Bifunctional Pd/C achieves 94.2% yield of DFF at 80 C.",
    coreSummaryPage: 2,
    bookmarkPages: [2],
    bookmarksAndNotes: "OA 全文已校验",
    indexedPageCount: 3,
    sourceType: "paper",
    ...overrides,
  };
}

function makePublicLookupItem(
  overrides: Partial<PublicLookupPaperItem> & {
    readonly id: string;
    readonly title: string;
  },
): PublicLookupPaperItem {
  return {
    authors: ["Yuxuan Wang", "Haruto Sato"],
    year: 2024,
    journal: "Nature Communications",
    doi: "10.1038/s41467-024-54457-x",
    isOpenAccess: true,
    fullTextSnippets: [],
    matchedSources: ["openalex", "crossref"],
    matchedQueries: ["HMF selective oxidation DFF"],
    relevanceScore: 0.95,
    ...overrides,
  };
}

function buildPolishResultForRows(
  rows: readonly PaperComparisonRow[],
  style: CitationStyle,
  summaryBadgeText = "已自动升级 1 篇预印本 · ISO-4 缩写 1 条 · 化学式/LaTeX 净化 2 处",
): InlineCitationPolishResult {
  if (rows.length === 0) {
    return {
      formattedText: "",
      perRowCitations: [],
      upgradedPreprintsCount: 0,
      iso4NormalizedCount: 0,
      latexCleanedCount: 0,
      summaryBadgeText: "",
    };
  }
  const inputs = rows.map((row) => comparisonRowToCitationInput(row));
  return {
    formattedText: formatAcademicCitationBatch(inputs, style),
    perRowCitations: inputs.map((inp, idx) =>
      formatAcademicCitation(inp, style, idx + 1),
    ),
    upgradedPreprintsCount: 1,
    iso4NormalizedCount: 1,
    latexCleanedCount: 2,
    summaryBadgeText,
  };
}

function buildBaseCitationsViewProps(
  overrides: Partial<LookupCitationsViewProps> = {},
): LookupCitationsViewProps {
  const rows = overrides.matrixRows ?? [
    makeComparisonRow({
      paperId: "paper-hmf-1",
      title: "Selective Aerobic Oxidation of HMF to DFF over Pd/C Catalyst",
      venueMetrics: {
        sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）",
        displayName: "ACS Catalysis",
        twoYearMeanCitedness: 11.42,
        hIndex: 268,
      },
    }),
  ];
  const style = overrides.citationStyle ?? "gbt7714";
  const scrubFn =
    overrides.scrub ??
    ((val: string) =>
      getBlindReviewState().enabled ? anonymizeText(val) : val);

  return {
    bibTextareaRef: createRef<HTMLTextAreaElement>(),
    bibFileInputRef: createRef<HTMLInputElement>(),
    scrub: scrubFn,
    citationStyle: style,
    onCitationStyleChange: vi.fn(),
    citationPolishOptions: DEFAULT_INLINE_CITATION_POLISH_OPTIONS,
    onToggleCitationPolishOption: vi.fn(),
    citationPolishResult:
      overrides.citationPolishResult ?? buildPolishResultForRows(rows, style),
    matrixRows: rows,
    onCopyAllCitations: vi.fn(),
    onDownloadCitations: vi.fn(),
    onExportPrismaReview: vi.fn(),
    onOpenInLiterature: vi.fn(),
    onFeedback: vi.fn(),
    zoteroSyncItems: [
      {
        doi: "10.1021/acscatal.5c01042",
        title: "Selective Aerobic Oxidation of HMF to DFF over Pd/C Catalyst",
        authors: ["Lin Chen", "Elena Rostova"],
        journal: "ACS Catalysis",
        year: 2025,
      },
    ],
    bibRawInput: "",
    onBibRawInputChange: vi.fn(),
    bibVerifying: false,
    bibVerifyResponse: null,
    onClearBibVerify: vi.fn(),
    onRunBibVerify: vi.fn(),
    onBibFilePicked: vi.fn(),
    onMergeDiscoveredPaper: vi.fn(),
    onFetchPublicPdfAndRead: vi.fn(),
    ...overrides,
  };
}

describe("LookupCitationsView modular Stage 4 SSR contract", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. renders all 6 citation styles, updates download extension & formatted preview per style, includes PRISMA export button, and emits zero <kbd> tags", () => {
    const expectedDownloadLabels: Readonly<Record<CitationStyle, string>> = {
      gbt7714: "下载引文文件 (.txt)",
      acs: "下载引文文件 (.txt)",
      apa: "下载引文文件 (.txt)",
      bibtex: "下载引文文件 (.bib)",
      ris: "下载引文文件 (.ris)",
      csljson: "下载引文文件 (CSL-JSON (.json))",
    };

    for (const style of CITATION_STYLES) {
      const html = renderToStaticMarkup(
        createElement(
          LookupCitationsView,
          buildBaseCitationsViewProps({ citationStyle: style }),
        ),
      );

      expect(html).toContain('aria-label="标准引文格式切换与导出"');
      expect(html).toContain('aria-label="引文格式标准"');
      expect(html).toContain('data-testid="paper-lookup-export-prisma"');
      expect(html).toContain("导出 PRISMA 检索综述初稿 (.md)");
      expect(html).toContain('class="paper-lookup-citation-preview"');
      expect(html).toContain('aria-label="格式化标准引文预览"');
      expect(html).toContain('data-active="true"');
      expect(html).toContain('aria-pressed="true"');
      expect(html).toContain(expectedDownloadLabels[style]);

      for (const candidateStyle of CITATION_STYLES) {
        expect(html).toContain(CITATION_STYLE_LABELS[candidateStyle]);
      }

      if (style === "bibtex") {
        expect(html).toContain("@article{");
      } else if (style === "ris") {
        expect(html).toContain("TY  - JOUR");
      } else if (style === "csljson") {
        expect(html).toContain("article-journal");
      } else {
        expect(html).toContain("10.1021/acscatal.5c01042");
      }

      expect(html.toLowerCase()).not.toContain("<kbd");
    }
  });

  it("2. renders the Minimalist Native Inline Citation Polish Bar with 3 switches, summary badge visibility rules, and empty-matrix guidance", () => {
    const allOnOptions: InlineCitationPolishOptions = {
      autoUpgradePreprints: true,
      useIso4Abbrev: true,
      cleanLatexAndFormulas: false,
    };
    const htmlWithRows = renderToStaticMarkup(
      createElement(
        LookupCitationsView,
        buildBaseCitationsViewProps({ citationPolishOptions: allOnOptions }),
      ),
    );

    expect(htmlWithRows).toContain('class="paper-lookup-inline-polish-bar"');
    expect(htmlWithRows).toContain('data-testid="paper-lookup-inline-bib-polish"');
    expect(htmlWithRows).toContain('aria-label="题录后台自动净化选项"');
    expect(htmlWithRows).toContain('data-testid="paper-lookup-polish-preprint" checked=""');
    expect(htmlWithRows).toContain("自动升级预印本为正式期刊");
    expect(htmlWithRows).toContain('data-testid="paper-lookup-polish-iso4" checked=""');
    expect(htmlWithRows).toContain("ISO-4 期刊标准缩写");
    expect(htmlWithRows).toContain('data-testid="paper-lookup-polish-latex"');
    expect(htmlWithRows).not.toContain('data-testid="paper-lookup-polish-latex" checked=""');
    expect(htmlWithRows).toContain("化学式与 LaTeX 编码净化");
    expect(htmlWithRows).toContain(
      'class="paper-lookup-badge paper-lookup-badge--doi" data-testid="paper-lookup-polish-summary"',
    );
    expect(htmlWithRows).toContain(
      "已自动升级 1 篇预印本 · ISO-4 缩写 1 条 · 化学式/LaTeX 净化 2 处",
    );
    expect(htmlWithRows.toLowerCase()).not.toContain("<kbd");

    const busyNoSummaryHtml = renderToStaticMarkup(
      createElement(
        LookupCitationsView,
        buildBaseCitationsViewProps({
          bibVerifying: true,
          bibRawInput: "10.1021/acscatal.5c01042",
          citationPolishResult: buildPolishResultForRows(
            [makeComparisonRow({ paperId: "p-clean", title: "Clean Metadata Row" })],
            "gbt7714",
            "",
          ),
        }),
      ),
    );
    expect(busyNoSummaryHtml).toContain("正在逐条核验…");
    expect(busyNoSummaryHtml).not.toContain('data-testid="paper-lookup-polish-summary"');
    expect(busyNoSummaryHtml.toLowerCase()).not.toContain("<kbd");

    const emptyHtml = renderToStaticMarkup(
      createElement(
        LookupCitationsView,
        buildBaseCitationsViewProps({
          matrixRows: [],
          citationPolishResult: buildPolishResultForRows([], "gbt7714"),
        }),
      ),
    );
    expect(emptyHtml).toContain("尚未勾选需要生成引文的论文");
    expect(emptyHtml).toContain('data-testid="paper-lookup-inline-bib-polish"');
    expect(emptyHtml).not.toContain('data-testid="paper-lookup-polish-summary"');
    expect(emptyHtml.toLowerCase()).not.toContain("<kbd");
  });

  it("3. renders metadata completeness audit rows, retraction & venue badges, embedded Zotero Dry-Run sync card, and batch .bib verifier verdicts", () => {
    const completeRow = makeComparisonRow({
      paperId: "row-complete",
      title: "Selective Aerobic Oxidation of HMF to DFF over Pd/C",
      venueMetrics: {
        sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）",
        twoYearMeanCitedness: 12.5,
        hIndex: 280,
      },
    });
    const incompleteRetractedRow = makeComparisonRow({
      paperId: "row-incomplete",
      title: "Retracted Peroxide Oxidation Draft Without DOI",
      journal: undefined,
      doi: undefined,
      isRetracted: true,
    });

    const zoteroItems: LookupZoteroSyncItemInput[] = [
      {
        doi: "10.1021/acscatal.5c01042",
        title: completeRow.title,
        authors: completeRow.authors,
        journal: completeRow.journal,
        year: completeRow.year,
      },
      {
        title: incompleteRetractedRow.title,
        authors: incompleteRetractedRow.authors,
        isRetracted: true,
      },
    ];

    const verifyResponse: PublicBibliographyVerifyResponse = {
      totalCount: 3,
      verifiedCount: 1,
      mismatchCount: 1,
      notFoundCount: 1,
      retractedCount: 0,
      openAccessCount: 1,
      durationMs: 318,
      results: [
        {
          index: 0,
          candidate: {
            rawText: "10.1038/s41467-024-54457-x",
            parsedDoi: "10.1038/s41467-024-54457-x",
          },
          verdict: "verified",
          verdictLabel: "已核验真引文 ✓",
          issues: [],
          matchedPaper: makePublicLookupItem({
            id: "ver-1",
            title: "Photocatalytic HMF Oxidation to DFF on Ru-CeO2 Nanosheets",
            isOpenAccess: true,
          }),
        },
        {
          index: 1,
          candidate: {
            rawText: "[2] Wrong Year Entry (2019). J. Catal.",
            parsedTitle: "Wrong Year Entry",
            parsedYear: 2019,
          },
          verdict: "metadata_mismatch",
          verdictLabel: "年份/期刊元数据不符",
          issues: ["年份不符：稿件写为 2019，官方题录为 2024"],
          matchedPaper: makePublicLookupItem({
            id: "ver-2",
            title: "Verified Official Entry in Journal of Catalysis",
            journal: "Journal of Catalysis",
            doi: "10.1016/j.jcat.2024.115408",
            isOpenAccess: false,
          }),
        },
        {
          index: 2,
          candidate: {
            rawText:
              "[3] Hallucinated Author (2026). Perpetual Catalyst. doi:10.9999/fake.2026",
            parsedDoi: "10.9999/fake.2026",
          },
          verdict: "unverified_not_found",
          verdictLabel: "未检出（疑似 AI 幻觉引文）",
          issues: ["Crossref / OpenAlex / PubMed 均未检出该 DOI"],
        },
      ],
    };

    const html = renderToStaticMarkup(
      createElement(
        LookupCitationsView,
        buildBaseCitationsViewProps({
          matrixRows: [completeRow, incompleteRetractedRow],
          zoteroSyncItems: zoteroItems,
          bibRawInput:
            "10.1038/s41467-024-54457-x\n10.9999/fake.2026",
          bibVerifyResponse: verifyResponse,
        }),
      ),
    );

    // Audit list & badges
    expect(html).toContain("题录元数据完整性核查（已选 2 篇，缺失字段绝不编造）");
    expect(html).toContain("元数据完整 ✓");
    expect(html).toContain("待补充：期刊 / DOI");
    expect(html).toContain("在 Literature 核验补全 DOI");
    expect(html).toContain("⚠️ 已撤稿");
    expect(html).toContain("2yr 篇均被引 12.50");
    expect(html).toContain("OpenAlex 公开统计（非 JIF）");

    // Embedded LookupZoteroSyncCard
    expect(html).toContain('data-testid="paper-lookup-zotero-sync-card"');
    expect(html).toContain("待同步 2 篇");
    expect(html).toContain("⚠️ 含撤稿预警 1 篇");
    expect(html).toContain('data-testid="paper-lookup-zotero-preview-btn"');

    // Batch Bibliography Verifier selectors & verdicts
    expect(html).toContain('data-testid="paper-lookup-bib-verifier"');
    expect(html).toContain('aria-label="批量引文核验打假与 OA 补全器"');
    expect(html).toContain('aria-label="上传引文文件 (.bib/.ris/.txt)"');
    expect(html).toContain('data-testid="paper-lookup-bib-verify-btn"');
    expect(html).toContain('aria-label="批量引文核验输入框"');
    expect(html).toContain('aria-label="批量引文核验统计汇总"');
    expect(html).toContain("清空输入");
    expect(html).toContain("已核验真引文 1");
    expect(html).toContain("元数据不符预警 1");
    expect(html).toContain("未检出疑似幻觉 1");
    expect(html).toContain('data-verdict="verified"');
    expect(html).toContain('data-verdict="metadata_mismatch"');
    expect(html).toContain('data-verdict="unverified_not_found"');
    expect(html).toContain("采纳官方题录并加入当前列表");
    expect(html).toContain("获取公开 PDF");
    expect(html).toContain("年份不符：稿件写为 2019，官方题录为 2024");
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("4. enforces blind-review scrubbing across formatted preview, audit rows, Zotero card, and batch .bib verifier with zero <kbd> tags", () => {
    const customTerms = ["复旦课题组", "Fudan Catalysis Lab", "Zhang San"];
    setBlindReviewState({
      enabled: true,
      customTerms,
    });

    const sensitiveRow = makeComparisonRow({
      paperId: "blind-row-1",
      title:
        "HMF Selective Oxidation to DFF by 复旦课题组 and Fudan Catalysis Lab (Zhang San, 复旦大学 / Fudan University)",
      authors: ["Zhang San", "Elena Rostova"],
      authorsLabel: "Zhang San, Elena Rostova",
      journal: "ACS Catalysis",
      doi: "10.1021/acscatal.6c00101",
      editorialAlerts: [
        {
          kind: "erratum",
          source: "crossref",
          label: "Corrigendum filed by Zhang San at Fudan University",
        },
      ],
    });

    const verifyResponse: PublicBibliographyVerifyResponse = {
      totalCount: 1,
      verifiedCount: 1,
      mismatchCount: 0,
      notFoundCount: 0,
      retractedCount: 0,
      openAccessCount: 1,
      durationMs: 142,
      results: [
        {
          index: 0,
          candidate: {
            rawText:
              "[1] Zhang San (复旦课题组, 复旦大学化学系). HMF Oxidation at Fudan Catalysis Lab, Fudan University. doi:10.1021/acscatal.6c00101",
            parsedDoi: "10.1021/acscatal.6c00101",
          },
          verdict: "verified",
          verdictLabel: "已核验真引文 (复旦课题组核查)",
          issues: [
            "机构备注：Peking University 与 Fudan Catalysis Lab 联合署名",
          ],
          matchedPaper: makePublicLookupItem({
            id: "blind-ver-1",
            title:
              "Official Record: Fudan University & 复旦课题组 HMF Oxidation to DFF",
            authors: ["Zhang San", "Haruto Sato"],
            journal: "北京大学学报 · ACS Catalysis Joint Issue",
            doi: "10.1021/acscatal.6c00101",
          }),
        },
      ],
    };

    const html = renderToStaticMarkup(
      createElement(
        LookupCitationsView,
        buildBaseCitationsViewProps({
          matrixRows: [sensitiveRow],
          bibRawInput:
            "@article{zhangsan2026, author={Zhang San}, note={复旦课题组, Fudan University}}",
          bibVerifyResponse: verifyResponse,
        }),
      ),
    );

    const forbidden = [
      ...customTerms,
      "复旦大学",
      "Fudan University",
      "Peking University",
      "北京大学",
    ];
    for (const term of forbidden) {
      expect(html).not.toContain(term);
      expect(html.toLowerCase()).not.toContain(term.toLowerCase());
    }

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Scientific identifiers and chemical names remain intact
    expect(html).toContain("HMF");
    expect(html).toContain("DFF");
    expect(html).toContain("10.1021/acscatal.6c00101");
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("5. renders empty-state 1-click web/local quick-load buttons, EndNote (.enw) export button, and audit formula subscripts", () => {
    const emptyWithQuickLoadHtml = renderToStaticMarkup(
      createElement(
        LookupCitationsView,
        buildBaseCitationsViewProps({
          matrixRows: [],
          citationPolishResult: buildPolishResultForRows([], "gbt7714"),
          availableWebItemsCount: 12,
          availableLocalPapersCount: 5,
          onQuickLoadWebItems: vi.fn(),
          onQuickLoadLocalPapers: vi.fn(),
          onDownloadEndNoteEnw: vi.fn(),
        }),
      ),
    );

    expect(emptyWithQuickLoadHtml).toContain("尚未勾选需要生成引文的论文");
    expect(emptyWithQuickLoadHtml).toContain('data-testid="paper-lookup-citations-load-web"');
    expect(emptyWithQuickLoadHtml).toContain("一键载入当前检索结果（8 篇）");
    expect(emptyWithQuickLoadHtml).toContain('data-testid="paper-lookup-citations-load-local"');
    expect(emptyWithQuickLoadHtml).toContain("一键载入本地资料库论文（5 篇）");
    expect(emptyWithQuickLoadHtml).toContain(
      'data-testid="paper-lookup-export-endnote" class="paper-lookup-action-btn" disabled=""',
    );
    expect(emptyWithQuickLoadHtml).toContain("导出 EndNote (.enw)");
    expect(emptyWithQuickLoadHtml.toLowerCase()).not.toContain("<kbd");

    const formulaRows = [
      makeComparisonRow({
        paperId: "sci-row-1",
        title: "Photocatalytic CO2 Reduction over TiO2/CeO2 Heterojunctions",
      }),
    ];
    const populatedWithEndNoteHtml = renderToStaticMarkup(
      createElement(
        LookupCitationsView,
        buildBaseCitationsViewProps({
          matrixRows: formulaRows,
          citationPolishResult: buildPolishResultForRows(formulaRows, "acs"),
          onDownloadEndNoteEnw: vi.fn(),
        }),
      ),
    );

    expect(populatedWithEndNoteHtml).toContain('data-testid="paper-lookup-export-endnote"');
    expect(populatedWithEndNoteHtml).not.toContain(
      'data-testid="paper-lookup-export-endnote" class="paper-lookup-action-btn" disabled=""',
    );
    expect(populatedWithEndNoteHtml).toMatch(/CO(?:2|<\/span><sub>2<\/sub>|<sub>2<\/sub>)/);
    expect(populatedWithEndNoteHtml).not.toContain('data-testid="paper-lookup-citations-load-web"');
    expect(populatedWithEndNoteHtml.toLowerCase()).not.toContain("<kbd");
  });

  it("6. renders universal PreviewReaderWorkspace linkage bar for local PDFs and DOI papers with 1-click /lookup jump", () => {
    const basePaper: Paper = {
      id: "local-pdf-1",
      filename: "catalyst-draft.pdf",
      title: "Local Imported Catalyst Manuscript",
      pageCount: 14,
      addedAt: 0,
      lastPage: 0,
      isFavorite: false,
      bookmarks: [],
      messages: [],
      notes: "",
      reports: {},
    };

    const localHtml = renderToStaticMarkup(
      createElement(PreviewReaderWorkspace, {
        papers: [basePaper],
        selectedPaper: basePaper,
        desktopAvailable: false,
        hideProjectBar: true,
        onImport: vi.fn(),
        onPageChange: vi.fn(),
        onToggleBookmark: vi.fn(),
      }),
    );

    expect(localHtml).toContain('class="preview-linkage-bar"');
    expect(localHtml).toContain("本地 PDF 精读 · 14 页");
    expect(localHtml).toContain('data-testid="preview-linkage-split-btn"');
    expect(localHtml).toContain('data-testid="preview-open-in-lookup-btn"');
    expect(localHtml).toContain("在查阅台追踪引文与题录 (/lookup)");
    expect(localHtml).not.toContain("在 Literature 中查看引文与指标");
    expect(localHtml.toLowerCase()).not.toContain("<kbd");

    const doiPaper: Paper = { ...basePaper, id: "doi-pdf-1", doi: "10.1021/acscatal.5c01042" };
    const linkedHtml = renderToStaticMarkup(
      createElement(PreviewReaderWorkspace, {
        papers: [doiPaper],
        selectedPaper: doiPaper,
        desktopAvailable: false,
        hideProjectBar: true,
        onImport: vi.fn(),
        onPageChange: vi.fn(),
        onToggleBookmark: vi.fn(),
      }),
    );

    expect(linkedHtml).toContain("DOI: 10.1021/acscatal.5c01042");
    expect(linkedHtml).toContain('data-testid="preview-open-in-lookup-btn"');
    expect(linkedHtml).toContain("在 Literature 中查看引文与指标");
    expect(linkedHtml.toLowerCase()).not.toContain("<kbd");
  });
});
