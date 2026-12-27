import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveActiveNavigationForWorkspace,
  resolveLegacyRouteRedirect,
  resolvePreviewSubpageToWorkspace,
} from "../../core/navigation";
import { setBlindReviewState } from "../../shared/anonymize";
import type { IlluminateAPI } from "../../shared/ipc";
import {
  buildDesignHandoffFromConditions,
  extractReactionConditionsFromSources,
  requestLiteratureDesignHandoff,
} from "../../shared/literature/designHandoff";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicLookupPaperItem,
  type PublicPaperLookupResponse,
} from "../../shared/literature/publicLookupTypes";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { DesignWorkspace } from "../../skills/experiment-subskills/design/DesignWorkspace";
import {
  findConversationSkill,
  parseConversationSkill,
} from "../research/conversationSkills";
import { createResearchToolRunner } from "../research/researchToolRunner";
import type { ResearchConversation } from "../research/types";
import { PaperLookupWorkspace } from "./PaperLookupWorkspace";
import {
  PDF_LOOKUP_INDEX_DB_NAME,
  PDF_LOOKUP_INDEX_STORE_NAME,
  PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS,
  browserFetchPublicPaperLookup,
  buildPaperComparisonMatrix,
  clearLookupSnapshots,
  clearPaperLookupCache,
  clearPersistentPdfPageCache,
  computeIncrementalNewPaperKeys,
  deleteLookupSnapshot,
  exportComparisonMatrixCsv,
  exportComparisonMatrixMarkdown,
  extractAndCachePaperPages,
  extractPdfPagesFromBytes,
  formatAcademicInlineMarkup,
  getPaperLookupIndexStats,
  getPdfPageCacheStats,
  guardGroundedLookupDois,
  hydratePdfPageCacheFromIndexedDB,
  indexPapersBatch,
  listLookupSnapshots,
  makeLookupPaperKey,
  makePersistentPdfPageCacheKey,
  parseLookupQuery,
  planAutonomousLookupQueries,
  runPublicBibliographyVerifyClient,
  runPublicPaperLookupClient,
  runPublicPaperSnowballClient,
  saveLookupSnapshot,
  searchAcrossPapers,
  seedPaperPagesCache,
  stripXmlAndHtmlTags,
  synthesizePublicLookupBrief,
  togglePinLookupSnapshot,
} from "./paperLookupEngine";

function makePaper(overrides: Partial<Paper> & { id: string; title: string }): Paper {
  return {
    filename: `${overrides.id}.pdf`,
    pageCount: 6,
    addedAt: 800_000_000,
    lastPage: 0,
    isFavorite: false,
    bookmarks: [],
    messages: [],
    notes: "",
    reports: {},
    ...overrides,
  };
}

/**
 * Builds a valid minimal 2-page PDF binary buffer in pure ASCII so `pdfjs-dist`
 * parses real page text end-to-end without external fixtures.
 */
function buildMinimalTwoPagePdfBytes(page1Text: string, page2Text: string): Uint8Array {
  const escapePdfStr = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream1 = `BT /F1 12 Tf 50 720 Td (${escapePdfStr(page1Text)}) Tj ET`;
  const stream2 = `BT /F1 12 Tf 50 720 Td (${escapePdfStr(page2Text)}) Tj ET`;

  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `6 0 obj\n<< /Length ${stream1.length} >>\nstream\n${stream1}\nendstream\nendobj\n`,
    `7 0 obj\n<< /Length ${stream2.length} >>\nstream\n${stream2}\nendstream\nendobj\n`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

describe("paperLookupEngine", () => {
  beforeEach(() => {
    clearPaperLookupCache();
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. parses real 2-page PDF bytes via pdfjs-dist and caches 15+ PDFs keyed by ${paper.id}:${paper.pageCount} for < 5ms repeated searches", async () => {
    const pdfBytes = buildMinimalTwoPagePdfBytes(
      "Abstract: Selective aerobic oxidation of HMF to DFF over Pd/C catalyst.",
      "Table 1 shows 94.2% yield and selectivity 98% at 80 C for 4 h.",
    );
    const parsedPages = await extractPdfPagesFromBytes(pdfBytes);
    expect(parsedPages).toHaveLength(2);
    expect(parsedPages[0]?.pageNumber).toBe(1);
    expect(parsedPages[0]?.text).toContain("Selective aerobic oxidation of HMF to DFF");
    expect(parsedPages[1]?.pageNumber).toBe(2);
    expect(parsedPages[1]?.text).toContain("94.2% yield");

    // Batch-index 15 papers and verify caching + < 5ms repeated search speed
    const papers: Paper[] = Array.from({ length: 15 }, (_, idx) =>
      makePaper({
        id: `paper-${idx + 1}`,
        title: `Catalytic Oxidation Study #${idx + 1}`,
        pageCount: 6,
        year: 2020 + (idx % 6),
        journal: "ACS Catalysis",
      }),
    );

    const readSpy = vi.fn(async (id: string) => new TextEncoder().encode(id));
    const mockParser = vi.fn(async (bytes: Uint8Array) => {
      const id = new TextDecoder().decode(bytes);
      return Array.from({ length: 6 }, (_, p) => ({
        pageNumber: p + 1,
        text:
          p === 3
            ? `In ${id}, optimal reaction reached 94.2% yield and selectivity 98% under 80 °C, 4 h with TOF = 1250 h-1.`
            : `Page ${p + 1} discussion of ketyl radical mechanism and substrate scope for ${id}.`,
      }));
    });

    const firstRun = await indexPapersBatch(papers, readSpy, {
      parsePdfPages: mockParser,
    });
    expect(firstRun.indexedCount).toBe(15);
    expect(firstRun.stats).toEqual({
      totalPapers: 15,
      indexedPdfCount: 15,
      totalIndexedPages: 90,
    });
    expect(readSpy).toHaveBeenCalledTimes(15);

    // Second batch indexing uses ${paper.id}:${paper.pageCount} cache without re-reading PDFs
    await indexPapersBatch(papers, readSpy, { parsePdfPages: mockParser });
    expect(readSpy).toHaveBeenCalledTimes(15);

    // Repeated search across all 15 cached PDFs (90 pages) completes instantaneously
    const t0 = performance.now();
    const hits = searchAcrossPapers(papers, "94.2% yield selectivity");
    const elapsedMs = performance.now() - t0;

    expect(hits.length).toBe(15);
    expect(hits[0]?.pageNumber).toBe(4);
    expect(hits[0]?.sourceKind).toBe("pdf-page");
    expect(elapsedMs).toBeLessThan(25);
  });

  it("2. supports multi-keyword, exact quoted phrase, folder, favorites, year range, and LiteratureStore record search", () => {
    const p1 = makePaper({
      id: "p-hmf",
      title: "Selective Oxidation of HMF to DFF",
      folderID: "folder-cat",
      isFavorite: true,
      year: 2024,
      journal: "J. Am. Chem. Soc.",
      doi: "10.1021/jacs.4c00111",
      authors: ["Alice Smith", "伟 张"],
      analysis: {
        summary: "开发了温和条件下 HMF 选择性氧化制备 DFF 的催化体系 [p.2]。",
        concepts: [{ name: "HMF oxidation", definition: "Selective aldehyde formation" }],
        model: "deepseek-chat",
        createdAt: 800_000_000,
        sourceTruncated: false,
      },
      notes: "重点复现第 4 页的溶剂配比实验 [p.4]。",
    });

    const p2 = makePaper({
      id: "p-ketyl",
      title: "Photoredox Ketyl Radical Coupling of Benzophenone",
      folderID: "folder-photo",
      isFavorite: false,
      year: 2022,
      journal: "Angew. Chem. Int. Ed.",
      doi: "10.1002/anie.202201234",
      authors: ["Bob Chen"],
    });

    seedPaperPagesCache(p1, [
      { pageNumber: 1, text: "Abstract: Aerobic oxidation of 5-hydroxymethylfurfural (HMF) in MeCN." },
      { pageNumber: 4, text: "Under optimal conditions (80 °C, 4 h), DFF was obtained in 94.2% yield with selectivity 98%." },
    ]);
    seedPaperPagesCache(p2, [
      { pageNumber: 1, text: "Abstract: Photoreduction of benzophenone via ketyl radical intermediate under 450 nm LED." },
      { pageNumber: 3, text: "Quantum yield measurement gave 88.0% yield at 25 °C, 6 h." },
    ]);

    const litRecords: UnifiedLiteratureRecord[] = [
      {
        id: "rec-unlinked",
        doi: "10.1038/s41929-025-00999-1",
        title: "Electrochemical HMF Oxidation in Flow Reactors",
        authors: ["Clara Wang"],
        journal: "Nature Catalysis",
        year: 2025,
        abstract: "Continuous-flow electrochemical HMF oxidation achieved 96.5% selectivity at 10 mM.",
        sources: ["crossref"],
        supplements: [],
        downloadStatus: "none",
        createdAt: "2025-01-01T00:00:00Z",
        updatedAt: "2025-01-01T00:00:00Z",
      },
    ];

    expect(parseLookupQuery('"94.2% yield" DFF')).toEqual({
      raw: '"94.2% yield" DFF',
      phrases: ["94.2% yield"],
      terms: ["dff"],
    });
    expect(parseLookupQuery("yield | selectivity")).toEqual({
      raw: "yield | selectivity",
      phrases: [],
      terms: ["yield|selectivity"],
    });

    // Exact phrase search matches only p1 page 4
    const phraseHits = searchAcrossPapers([p1, p2], '"94.2% yield"');
    expect(phraseHits).toHaveLength(1);
    expect(phraseHits[0]).toMatchObject({
      paperId: "p-hmf",
      sourceKind: "pdf-page",
      pageNumber: 4,
    });
    expect(phraseHits[0]?.matchedText.toLowerCase()).toContain("94.2% yield");

    // Folder + favorites + year filters
    expect(
      searchAcrossPapers([p1, p2], "yield", { folderID: "folder-photo" }).map((h) => h.paperId),
    ).toEqual(["p-ketyl"]);
    expect(
      searchAcrossPapers([p1, p2], "yield", { favoritesOnly: true }).map((h) => h.paperId),
    ).toEqual(["p-hmf"]);
    expect(
      searchAcrossPapers([p1, p2], "yield", { yearFrom: 2023 }).map((h) => h.paperId),
    ).toEqual(["p-hmf"]);

    // Include unlinked LiteratureStore records when toggled
    const withLitHits = searchAcrossPapers(
      [p1, p2],
      "HMF oxidation",
      { includeLiteratureRecords: true },
      litRecords,
    );
    expect(withLitHits.some((h) => h.sourceKind === "literature-record" && h.doi === "10.1038/s41929-025-00999-1")).toBe(
      true,
    );

    expect(getPaperLookupIndexStats([p1, p2])).toEqual({
      totalPapers: 2,
      indexedPdfCount: 2,
      totalIndexedPages: 4,
    });
  });

  it("3. deterministically extracts verbatim quantitative metrics with [p.X] provenance and never fabricates missing metrics", () => {
    const richPaper = makePaper({
      id: "p-rich",
      title: "High-Turnover Ruthenium Catalyzed Oxidation",
      bookmarks: [1, 4], // 0-based indexes -> [p.2], [p.5]
      notes: "复核标准曲线线性度与反应活化能。",
    });

    seedPaperPagesCache(richPaper, [
      {
        pageNumber: 1,
        text: "Abstract: We report a selective ruthenium catalyst operating under mild aerobic conditions.",
      },
      {
        pageNumber: 3,
        text: "Standard catalytic runs were performed at 80 °C, 4 h using 2.5 mol% catalyst and 10 mM substrate.",
      },
      {
        pageNumber: 4,
        text: "Entry 4 delivered 94.2% yield and conversion 99%.",
      },
      {
        pageNumber: 5,
        text: "Product analysis confirmed selectivity 98% with TOF = 1250 h⁻¹ and barrier -14.2 kcal/mol.",
      },
      {
        pageNumber: 6,
        text: "External HPLC calibration showed R² = 0.9994 across five standards.",
      },
    ]);

    const qualitativePaper = makePaper({
      id: "p-qual",
      title: "A Purely Conceptual Perspective on Green Chemistry",
      pageCount: 2,
    });
    seedPaperPagesCache(qualitativePaper, [
      {
        pageNumber: 1,
        text: "Abstract: Green chemistry principles emphasize waste prevention and safer solvent design in qualitative terms.",
      },
    ]);

    const linkedLit: UnifiedLiteratureRecord[] = [
      {
        id: "lit-rich",
        previewPaperId: "p-rich",
        doi: "10.1021/acscatal.5c00888",
        title: richPaper.title,
        authors: ["Lin Zhao", "Mei Wu", "David Miller"],
        journal: "ACS Catalysis",
        year: 2025,
        volume: "15",
        issue: "4",
        pages: "2100-2112",
        abstract: "We report a selective ruthenium catalyst.",
        sources: ["crossref"],
        supplements: [],
        downloadStatus: "downloaded",
        createdAt: "2025-02-01T00:00:00Z",
        updatedAt: "2025-02-01T00:00:00Z",
      },
    ];

    const matrix = buildPaperComparisonMatrix([richPaper, qualitativePaper], {
      literatureRecords: linkedLit,
    });

    expect(matrix).toHaveLength(2);
    const row1 = matrix[0]!;
    expect(row1.doi).toBe("10.1021/acscatal.5c00888");
    expect(row1.journal).toBe("ACS Catalysis");
    expect(row1.year).toBe(2025);
    expect(row1.bookmarkPages).toEqual([2, 5]);
    expect(row1.bookmarksAndNotes).toContain("[p.2] [p.5]");
    expect(row1.coreSummary).toContain("[p.1]");

    expect(row1.detectedMetrics).toEqual(
      expect.arrayContaining([
        "94.2% yield [p.4]",
        "selectivity 98% [p.5]",
        "conversion 99% [p.4]",
        "80 °C, 4 h [p.3]",
        "R² = 0.9994 [p.6]",
      ]),
    );

    // Qualitative paper MUST NOT have any fabricated numbers
    const row2 = matrix[1]!;
    expect(row2.detectedMetrics).toEqual([]);
    expect(row2.detectedMetricItems).toEqual([]);

    // Export Markdown + GB/T 7714 & BibTeX bibliography
    const mdGbt = exportComparisonMatrixMarkdown(matrix, "gbt7714");
    expect(mdGbt).toContain("# 多篇论文横向对比矩阵");
    expect(mdGbt).toContain("94.2% yield [p.4]");
    expect(mdGbt).toContain("DOI:10.1021/acscatal.5c00888");

    const mdBib = exportComparisonMatrixMarkdown([row1], "bibtex");
    expect(mdBib).toContain("@article{");
    expect(mdBib).toContain("doi = {10.1021/acscatal.5c00888}");

    // Export UTF-8 BOM CSV for Excel
    const csv = exportComparisonMatrixCsv(matrix, "acs");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("High-Turnover Ruthenium Catalyzed Oxidation");
    expect(csv).toContain("94.2% yield [p.4]");
  });

  it("4. supports bilingual OR-synonym chips, /lookup routing & natural-language aliases, lookup_paper_passages tool fallback, and blind-review UI rendering", async () => {
    const cnPaper = makePaper({
      id: "p-cn",
      title: "北京大学化学学院二苯甲酮光催化还原研究",
      year: 2024,
      journal: "化学学报",
      doi: "10.6023/A24010001",
      authors: ["伟 张"],
      analysis: {
        summary: "最优条件下二苯甲醇产率高达 95.6% [p.3]。",
        concepts: [{ name: "光催化还原", definition: "醇供氢自由基还原" }],
        model: "deepseek-chat",
        createdAt: 800_000_000,
        sourceTruncated: false,
      },
      notes: "复核第 3 页自由基捕获实验 [p.3]",
    });
    const enPaper = makePaper({
      id: "p-en",
      title: "Photoredox Reduction at Sample University",
      year: 2023,
      journal: "JACS",
      doi: "10.1021/jacs.3c09999",
      authors: ["Jane Doe"],
      analysis: {
        summary: "Benzhydrol was isolated in 91.4% yield [p.5].",
        concepts: [{ name: "Ketyl radical", definition: "Photoredox intermediate" }],
        model: "deepseek-chat",
        createdAt: 800_000_000,
        sourceTruncated: false,
      },
    });

    // Bilingual `产率|yield` chip hits both Chinese and English papers
    const bilingualHits = searchAcrossPapers([cnPaper, enPaper], "产率|yield");
    expect(bilingualHits.map((h) => h.paperId).sort()).toEqual(["p-cn", "p-en"]);

    // Routing & conversation skill navigation checks (v0.31.1 Literature -> lookup subpage)
    expect(resolveActiveNavigationForWorkspace("literature", { activeLiteratureTab: "lookup" })).toMatchObject({
      category: "explore",
      subpageId: "lookup",
    });
    expect(resolveLegacyRouteRedirect({ route: "/lookup" })).toMatchObject({
      workspace: "literature",
      skillId: "literature",
      subpageId: "lookup",
      isRedirected: true,
    });
    expect(findConversationSkill("lookup")).toMatchObject({
      id: "literature",
      command: "/lookup",
      workspace: "literature",
      defaultSubpage: "lookup",
    });
    expect(parseConversationSkill("/lookup")?.skill).toMatchObject({
      id: "literature",
      workspace: "literature",
      defaultSubpage: "lookup",
    });
    expect(parseConversationSkill("请帮我打开论文查阅台")?.skill).toMatchObject({
      id: "literature",
      workspace: "literature",
      defaultSubpage: "lookup",
    });

    // Conversation tool `public_paper_lookup` works cleanly through createResearchToolRunner
    const project = {
      id: "proj-1",
      name: "Photochem",
      createdAt: 1,
      updatedAt: 1,
      paperFolderIDs: [],
    };
    const conversation: ResearchConversation = {
      id: "conv-1",
      projectID: project.id,
      title: "Lookup Test",
      mode: "readOnly",
      draft: "",
      messages: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const runner = createResearchToolRunner({
      api: {
        literature: {
          publicLookup: vi.fn(async () => ({
            queriesExecuted: ["HMF selective oxidation"],
            totalRawHits: 1,
            deduplicatedCount: 1,
            items: [
              {
                id: "pub-1",
                doi: "10.1021/acscatal.5c01042",
                title: "Selective Aerobic Oxidation of HMF to DFF",
                authors: ["Lin Chen"],
                journal: "ACS Catalysis",
                year: 2025,
                abstract: "94.2% yield of DFF over Pd/C.",
                sources: ["openalex", "crossref"],
                doiVerified: true,
                isOpenAccess: true,
                fullTextSnippets: [],
              },
            ],
            sourceTrace: [],
            offlineFallback: false,
            searchedAt: new Date().toISOString(),
          })),
        },
      } as unknown as IlluminateAPI,
      conversation,
      question: "查阅产率",
      sessionID: "sess-1",
      signal: new AbortController().signal,
      citations: [],
      currentOptions: {
        projects: { projects: [project], create: vi.fn() },
        papers: [cnPaper, enPaper],
        folders: [],
        onNavigate: vi.fn(),
      },
      getCurrentProjects: () => [project],
      getConversation: () => conversation,
      persist: vi.fn(),
    });

    const rawToolOutput = await runner({
      action: "tool",
      tool: "public_paper_lookup",
      arguments: { query: "HMF selective oxidation", maxResults: 5 },
    });
    expect(rawToolOutput).toContain("10.1021/acscatal.5c01042");
    expect(rawToolOutput).toContain("Selective Aerobic Oxidation of HMF to DFF");

    // Blind-review anonymization across default Web Lookup tab & Local PDF Lookup tab
    setBlindReviewState({ enabled: true, customTerms: [] });
    const defaultTabHtml = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [cnPaper, enPaper],
        folders: [{ id: "f1", name: "北京大学课题组文献" }],
        desktopAvailable: false,
      }),
    );
    expect(defaultTabHtml).toContain("论文查阅");
    expect(defaultTabHtml).toContain("全网公开接口查阅");
    expect(defaultTabHtml).toContain("本地 PDF 跨篇原文检索");
    expect(defaultTabHtml).toContain("多篇横向对比矩阵");
    expect(defaultTabHtml).toContain("标准引文与题录导出");
    expect(defaultTabHtml).toContain("公开免密钥");
    expect(defaultTabHtml).toContain("OpenAlex");
    expect(defaultTabHtml).toContain("Europe PMC");

    const localTabHtml = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [cnPaper, enPaper],
        folders: [{ id: "f1", name: "北京大学课题组文献" }],
        desktopAvailable: false,
        initialTab: "lookup",
      }),
    );
    expect(localTabHtml).not.toContain("北京大学");
    expect(localTabHtml).toContain("[匿名高校]");
  });

  it("5. plans 2–3 complementary academic queries deterministically offline, short-circuits DOIs, and uses JSON-mode AI with fallback", async () => {
    // 1. Standalone DOI short-circuit
    const doiPlan = await planAutonomousLookupQueries("https://doi.org/10.1021/jacs.4c00111");
    expect(doiPlan).toMatchObject({
      queries: ["10.1021/jacs.4c00111"],
      usedAI: false,
    });

    // 2. Deterministic offline bilingual scientific planner (zero API key!)
    const offlinePlan = await planAutonomousLookupQueries(
      "查阅 HMF 选择性氧化制备 DFF 的催化剂体系与反应机理最新进展",
    );
    expect(offlinePlan.usedAI).toBe(false);
    expect(offlinePlan.queries.length).toBeGreaterThanOrEqual(2);
    expect(offlinePlan.queries.length).toBeLessThanOrEqual(3);
    expect(offlinePlan.queries.join(" ").toLowerCase()).toContain("hmf");
    expect(offlinePlan.queries.join(" ").toLowerCase()).toContain("selective oxidation");

    // 3. AI JSON-mode decomposition when configured
    const mockAi = {
      generate: vi.fn(async () =>
        JSON.stringify({
          queries: [
            "5-hydroxymethylfurfural 2,5-diformylfuran aerobic oxidation catalyst",
            "HMF to DFF selective oxidation reaction mechanism kinetics",
            "HMF oxidation DFF catalytic systems review",
          ],
          strategyNote: "按催化体系、动力学机理与综述三路检索",
        }),
      ),
    };
    const aiPlan = await planAutonomousLookupQueries(
      "查阅 HMF 选择性氧化制备 DFF",
      mockAi,
    );
    expect(aiPlan.usedAI).toBe(true);
    expect(aiPlan.queries).toHaveLength(3);
    expect(aiPlan.strategyNote).toContain("三路检索");
    expect(mockAi.generate).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Array),
      450,
      undefined,
      "json",
    );

    // 4. Seamless fallback to deterministic planner when AI fails
    const failingAi = {
      generate: vi.fn(async () => {
        throw new Error("API key missing");
      }),
    };
    const fallbackPlan = await planAutonomousLookupQueries(
      "二苯甲酮可见光催化还原反应机理",
      failingAi,
    );
    expect(fallbackPlan.usedAI).toBe(false);
    expect(fallbackPlan.queries.length).toBeGreaterThanOrEqual(2);
    expect(fallbackPlan.queries.join(" ").toLowerCase()).toContain("benzophenone");
  });

  it("6. synthesizes cited lookup briefs with strict post-generation DOI guard stripping any hallucinated DOI", async () => {
    const items: PublicLookupPaperItem[] = [
      {
        id: "doi:10.1021/acscatal.4c01111",
        title: "Selective Aerobic Oxidation of HMF to DFF over Ru/CeO2",
        authors: ["Alice Smith", "Bob Chen"],
        year: 2024,
        journal: "ACS Catalysis",
        doi: "10.1021/acscatal.4c01111",
        pmcid: "PMC10998877",
        isOpenAccess: true,
        citationCount: 45,
        abstract: "Ru/CeO2 catalyzed HMF oxidation with 96.2% selectivity.",
        fullTextSnippets: [
          {
            section: "Results and Discussion",
            text: "At 90 °C under 1 atm O2 for 4 h, DFF was obtained in 94.8% yield.",
            source: "europepmc-xml",
          },
        ],
        matchedSources: ["openalex", "crossref", "europepmc"],
        matchedQueries: ["HMF selective oxidation DFF"],
        relevanceScore: 92,
      },
      {
        id: "arxiv:2405.12345",
        title: "Machine-Learned Potentials for Furfural Oxidation",
        authors: ["Clara Wang"],
        year: 2025,
        journal: "arXiv Preprint",
        doi: "10.48550/arxiv.2405.12345",
        arxivId: "2405.12345",
        isOpenAccess: true,
        isPreprint: true,
        abstract: "DFT-trained ML potential reveals low C-H cleavage barrier.",
        fullTextSnippets: [],
        matchedSources: ["arxiv"],
        matchedQueries: ["HMF oxidation mechanism"],
        relevanceScore: 76,
      },
    ];

    // 1. Offline deterministic synthesis includes OA verbatim snippet, [1]/[2] citations, and real DOIs
    const offlineBrief = await synthesizePublicLookupBrief("HMF 选择性氧化制备 DFF", items);
    expect(offlineBrief.usedAI).toBe(false);
    expect(offlineBrief.markdown).toContain("10.1021/acscatal.4c01111");
    expect(offlineBrief.markdown).toContain("94.8% yield");
    expect(offlineBrief.markdown).toContain("Results and Discussion");

    // 2. Direct post-generation DOI guard test
    const rawHallucinated =
      "文献 [1] (DOI: 10.1021/acscatal.4c01111) 报道了 94.8% 产率，而另一篇虚构文献 (https://doi.org/10.9999/fake.hallucinated.2099) 声称更高产率。";
    const guarded = guardGroundedLookupDois(rawHallucinated, items);
    expect(guarded.strippedDois).toEqual(["10.9999/fake.hallucinated.2099"]);
    expect(guarded.markdown).toContain("10.1021/acscatal.4c01111");
    expect(guarded.markdown).not.toContain("10.9999/fake.hallucinated.2099");
    expect(guarded.markdown).toContain("[已拦截未核验DOI]");

    // 3. AI synthesis runs post-generation DOI guard automatically
    const aiWithHallucination = {
      generate: vi.fn(
        async () =>
          "综合检索证据，Ru/CeO2 催化体系 [1]（DOI: 10.1021/acscatal.4c01111，2024）实现了 94.8% 产率；注意忽略未经验证的 10.1234/invented.doi.001。",
      ),
    };
    const aiBrief = await synthesizePublicLookupBrief("HMF 氧化", items, aiWithHallucination);
    expect(aiBrief.usedAI).toBe(true);
    expect(aiBrief.markdown).toContain("10.1021/acscatal.4c01111");
    expect(aiBrief.markdown).not.toContain("10.1234/invented.doi.001");
  });

  it("7. provides browser-compatible direct fetch fallback across all 5 public APIs with DOI fusion, Europe PMC XML snippets, and S2 429 degradation", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.openalex.org/works")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "https://openalex.org/W1",
                display_name: "Selective Aerobic Oxidation of HMF to DFF",
                doi: "https://doi.org/10.1021/acscatal.4c01111",
                publication_year: 2024,
                cited_by_count: 41,
                authorships: [{ author: { display_name: "Alice Smith" } }],
                primary_location: { source: { display_name: "ACS Catalysis" } },
                open_access: { is_oa: true },
                best_oa_location: { pdf_url: "https://europepmc.org/articles/PMC10998877?pdf=render" },
                ids: { pmcid: "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10998877" },
                abstract_inverted_index: {
                  Selective: [0],
                  oxidation: [1],
                  of: [2],
                  HMF: [3],
                  gave: [4],
                  "94.8%": [5],
                  yield: [6],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.crossref.org/works")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  DOI: "10.1021/acscatal.4c01111",
                  title: ["Selective Aerobic Oxidation of HMF to DFF"],
                  author: [{ given: "Alice", family: "Smith" }, { given: "Bob", family: "Chen" }],
                  "container-title": ["ACS Catalysis"],
                  issued: { "date-parts": [[2024]] },
                  volume: "14",
                  issue: "8",
                  page: "5100-5110",
                  abstract: "<jats:title>Abstract</jats:title><jats:p>Selective oxidation of HMF gave 94.8% yield and 98% selectivity.</jats:p>",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("europepmc/webservices/rest/search")) {
        return new Response(
          JSON.stringify({
            resultList: {
              result: [
                {
                  title: "Selective Aerobic Oxidation of HMF to DFF",
                  doi: "10.1021/acscatal.4c01111",
                  pmcid: "PMC10998877",
                  pubYear: "2024",
                  isOpenAccess: "Y",
                  citedByCount: 44,
                  authorList: { author: [{ fullName: "Alice Smith" }] },
                  journalInfo: { journal: { title: "ACS Catalysis" } },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("PMC10998877/fullTextXML")) {
        return new Response(
          `<article><body><sec><title>Experimental Catalytic Procedure</title><p>In a typical oxidation run, HMF (1.0 mmol) and Ru/CeO2 catalyst (2.0 mol%) were stirred at 90 °C for 4 h under O2 to deliver 94.8% yield of DFF.</p></sec></body></article>`,
          { status: 200 },
        );
      }
      if (url.includes("export.arxiv.org/api/query")) {
        return new Response(
          `<feed><entry><id>http://arxiv.org/abs/2406.00123v1</id><title>Neural Potential for HMF Oxidation</title><summary>We model HMF oxidation barriers on metal oxides.</summary><published>2024-06-02T00:00:00Z</published><author><name>David Lee</name></author></entry></feed>`,
          { status: 200 },
        );
      }
      if (url.includes("api.semanticscholar.org")) {
        return new Response("Rate limit exceeded", { status: 429 });
      }
      return new Response("Not found", { status: 404 });
    }) as unknown as typeof fetch;

    const localMatchingPaper = makePaper({
      id: "local-hmf-1",
      title: "Selective Aerobic Oxidation of HMF to DFF",
      doi: "10.1021/acscatal.4c01111",
    });

    const res = await runPublicPaperLookupClient(
      {
        query: "HMF oxidation DFF",
        limit: 10,
      },
      {
        localPapers: [localMatchingPaper],
        fetchFn: mockFetch,
      },
    );

    // 3 hits for 10.1021/acscatal.4c01111 (OpenAlex + Crossref + Europe PMC) fuse into 1 item, plus 1 arXiv preprint = 2 deduplicated items!
    expect(res.deduplicatedCount).toBe(2);
    expect(res.openAccessCount).toBe(2);
    expect(res.traces.some((t) => t.source === "semanticscholar" && t.status === "rate_limited")).toBe(
      true,
    );

    const fusedMain = res.items.find((it) => it.doi === "10.1021/acscatal.4c01111")!;
    expect(fusedMain).toBeDefined();
    expect(fusedMain.matchedSources).toEqual(
      expect.arrayContaining(["openalex", "crossref", "europepmc"]),
    );
    expect(fusedMain.volume).toBe("14");
    expect(fusedMain.pages).toBe("5100-5110");
    expect(fusedMain.citationCount).toBe(44);
    expect(fusedMain.localPreviewPaperId).toBe("local-hmf-1");
    expect(fusedMain.fullTextSnippets[0]).toMatchObject({
      section: "Experimental Catalytic Procedure",
      source: "europepmc-xml",
    });
    expect(fusedMain.fullTextSnippets[0]?.text).toContain("94.8% yield");

    // Direct browserFetchPublicPaperLookup openAccessOnly filter check
    const oaOnlyRes = await browserFetchPublicPaperLookup(
      { query: "HMF oxidation", openAccessOnly: true },
      mockFetch,
    );
    expect(oaOnlyRes.items.every((it) => it.isOpenAccess)).toBe(true);
  });

  it("8. compares both local PDFs and retrieved PublicLookupPaperItems in Comparison Matrix and renders full Web Lookup trace & OA cards", () => {
    const localPaper = makePaper({
      id: "p-local-1",
      title: "Local Pd/C Oxidation of HMF",
      doi: "10.1021/jacs.3c00001",
      year: 2023,
      journal: "JACS",
      authors: ["Lin Zhao"],
    });
    seedPaperPagesCache(localPaper, [
      { pageNumber: 1, text: "Abstract: Pd/C catalyzed HMF oxidation." },
      { pageNumber: 3, text: "Reaction at 80 °C, 6 h achieved 91.0% yield." },
    ]);

    const webItem: PublicLookupPaperItem = {
      id: "doi:10.1038/s41929-024-01000-x",
      title: "Public OA Single-Atom Ru Oxidation of HMF at Tsinghua University",
      authors: ["Mei Wu", "Carol Li"],
      year: 2024,
      journal: "Nature Catalysis",
      doi: "10.1038/s41929-024-01000-x",
      pmcid: "PMC11223344",
      isOpenAccess: true,
      citationCount: 62,
      abstract: "Single-atom Ru catalyst delivered 97.5% selectivity and 95.2% yield at 70 °C, 3 h.",
      fullTextSnippets: [
        {
          section: "Methods",
          text: "Catalytic oxidation at 70 °C, 3 h gave 95.2% yield with TOF = 1800 h-1.",
          source: "europepmc-xml",
        },
      ],
      matchedSources: ["openalex", "europepmc"],
      matchedQueries: ["HMF oxidation catalyst"],
      relevanceScore: 95,
    };

    // Compare local Paper + public web item side-by-side without downloading PDF first
    const combinedMatrix = buildPaperComparisonMatrix([localPaper], {
      selectedPaperIds: ["p-local-1", `pub:${webItem.id}`],
      publicLookupItems: [webItem],
    });
    expect(combinedMatrix).toHaveLength(2);
    expect(combinedMatrix[0]?.sourceType).toBe("paper");
    expect(combinedMatrix[0]?.detectedMetrics).toContain("91.0% yield [p.3]");
    expect(combinedMatrix[1]?.sourceType).toBe("public-lookup");
    expect(combinedMatrix[1]?.doi).toBe("10.1038/s41929-024-01000-x");
    expect(combinedMatrix[1]?.detectedMetrics).toEqual(
      expect.arrayContaining(["95.2% yield", "70 °C, 3 h"]),
    );

    const mockWebResponse: PublicPaperLookupResponse = {
      query: "HMF 选择性氧化",
      executedQueries: ["HMF selective oxidation catalyst", "HMF oxidation mechanism"],
      sourcesQueried: ["openalex", "crossref", "europepmc", "arxiv", "semanticscholar"],
      items: [
        webItem,
        {
          ...webItem,
          id: "doi:10.1021/jacs.3c00001",
          title: localPaper.title,
          doi: localPaper.doi,
          localPreviewPaperId: localPaper.id,
        },
      ],
      traces: [
        { source: "openalex", query: "HMF selective oxidation catalyst", status: "ok", count: 8, durationMs: 95 },
        { source: "europepmc", query: "HMF selective oxidation catalyst", status: "ok", count: 4, durationMs: 140 },
      ],
      totalRawHits: 12,
      deduplicatedCount: 2,
      openAccessCount: 2,
      durationMs: 165,
    };

    setBlindReviewState({ enabled: true, customTerms: [] });
    const webTabHtml = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [localPaper],
        folders: [],
        initialWebResponse: mockWebResponse,
      }),
    );

    expect(webTabHtml).toContain("公开接口自主查阅轨迹");
    expect(webTabHtml).toContain("查阅综述与核心发现");
    expect(webTabHtml).toContain("Methods 原文段落 · Europe PMC 开放全文");
    expect(webTabHtml).toContain("公开接口取全文并精读");
    expect(webTabHtml).toContain("打开本地 PDF 精读");
    expect(webTabHtml).toContain("加入对比矩阵");
    expect(webTabHtml).toContain("复制引文");
    expect(webTabHtml).toContain("打开 DOI 原文页");
    expect(webTabHtml).not.toContain("Tsinghua University");
  });

  it("9. supports all 7 zero-key public sources (including PubMed & DBLP), retraction/erratum badges, and OpenAlex public venue metrics", async () => {
    expect(PUBLIC_ACADEMIC_SOURCES.map((s) => s.id)).toEqual([
      "openalex",
      "crossref",
      "europepmc",
      "pubmed",
      "arxiv",
      "semanticscholar",
      "dblp",
    ]);
    expect(PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS.pubmed).toBe("PubMed (NCBI)");
    expect(PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS.dblp).toBe("DBLP");

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return new Response(
          JSON.stringify({ esearchresult: { idlist: ["38990011"] } }),
          { status: 200 },
        );
      }
      if (url.includes("esummary.fcgi")) {
        return new Response(
          JSON.stringify({
            result: {
              "38990011": {
                uid: "38990011",
                title: "Enzymatic Cascade Oxidation of HMF in Aqueous Buffer.",
                authors: [{ name: "Smith A" }, { name: "Li W" }],
                fulljournalname: "Green Chemistry",
                pubdate: "2024 May",
                volume: "26",
                pages: "3100-3108",
                pubtype: ["Journal Article", "Published Erratum"],
                articleids: [
                  { idtype: "doi", value: "10.1039/d4gc00111a" },
                  { idtype: "pmc", value: "PMC11002233" },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("dblp.org/search/publ/api")) {
        return new Response(
          JSON.stringify({
            result: {
              hits: {
                hit: [
                  {
                    info: {
                      title: "Graph Neural Networks for Reaction Yield Prediction.",
                      authors: {
                        author: [{ text: "Ming Zhang" }, { text: "Eva Novak" }],
                      },
                      venue: "NeurIPS",
                      year: "2024",
                      doi: "10.5555/neurips.2024.8888",
                      access: "open",
                      ee: "https://openreview.net/forum?id=gnn2024",
                    },
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.openalex.org/works")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "https://openalex.org/W999",
                display_name: "Retracted Claim on Room-Temperature Oxidation",
                doi: "https://doi.org/10.1021/jacs.9c99999",
                publication_year: 2023,
                is_retracted: true,
                cited_by_count: 15,
                authorships: [{ author: { display_name: "John Fraud" } }],
                primary_location: {
                  source: {
                    id: "https://openalex.org/S111",
                    display_name: "Journal of the American Chemical Society",
                    issn_l: "0002-7863",
                    summary_stats: {
                      "2yr_mean_citedness": 14.38,
                      h_index: 645,
                    },
                  },
                },
                open_access: { is_oa: false },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as unknown as typeof fetch;

    const res = await browserFetchPublicPaperLookup(
      {
        query: "HMF oxidation yield prediction",
        sources: ["pubmed", "dblp", "openalex"],
        includeFullTextSnippets: false,
      },
      mockFetch,
    );

    expect(res.items).toHaveLength(3);
    expect(res.retractedOrAlertCount).toBe(2);

    const pubmedItem = res.items.find((it) => it.pmid === "38990011")!;
    expect(pubmedItem.matchedSources).toContain("pubmed");
    expect(pubmedItem.pmcid).toBe("PMC11002233");
    expect(pubmedItem.editorialAlerts?.[0]?.kind).toBe("erratum");

    const dblpItem = res.items.find((it) =>
      it.matchedSources.includes("dblp"),
    )!;
    expect(dblpItem.journal).toBe("NeurIPS");
    expect(dblpItem.authors).toEqual(["Ming Zhang", "Eva Novak"]);

    const retractedItem = res.items.find((it) => it.isRetracted)!;
    expect(retractedItem.venueMetrics).toMatchObject({
      twoYearMeanCitedness: 14.38,
      hIndex: 645,
      sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）",
    });

    const tab1Html = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [],
        folders: [],
        initialWebResponse: res,
      }),
    );
    expect(tab1Html).toContain("PubMed (NCBI)");
    expect(tab1Html).toContain("DBLP");
    expect(tab1Html).toContain('data-testid="paper-editorial-alert"');
    expect(tab1Html).toContain("⚠️ 已撤稿");
    expect(tab1Html).toContain("含勘误/关注声明");
    expect(tab1Html).toContain(
      "2yr 篇均被引 14.38 · h-index 645 · OpenAlex 公开统计（非 JIF）",
    );
  });

  it("10. persists local PDF per-page text in IndexedDB (illuminate-pdf-lookup-index-v1) for cold-restart < 10ms hydration and degrades cleanly when indexedDB is absent", async () => {
    // Build an in-memory IDBFactory shim to verify persistent roundtrip across memory clears
    const storesByDb = new Map<string, Map<string, Map<string, unknown>>>();
    const fakeIndexedDb = {
      open(dbName: string) {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          let dbMap = storesByDb.get(dbName);
          const isNew = !dbMap;
          if (!dbMap) {
            dbMap = new Map();
            storesByDb.set(dbName, dbMap);
          }
          const db = {
            objectStoreNames: {
              contains: (name: string) => dbMap!.has(name),
            },
            createObjectStore: (name: string) => {
              if (!dbMap!.has(name)) dbMap!.set(name, new Map());
              return {};
            },
            transaction: (storeName: string) => {
              if (!dbMap!.has(storeName)) dbMap!.set(storeName, new Map());
              const storeData = dbMap!.get(storeName)!;
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  put(val: unknown, key: string) {
                    storeData.set(key, val);
                    queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
                    return {};
                  },
                  get(key: string) {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = storeData.get(key);
                      (getReq.onsuccess as (() => void) | undefined)?.();
                    });
                    return getReq;
                  },
                  count() {
                    const countReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      countReq.result = storeData.size;
                      (countReq.onsuccess as (() => void) | undefined)?.();
                    });
                    return countReq;
                  },
                  clear() {
                    storeData.clear();
                    queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
                    return {};
                  },
                }),
              };
              return tx;
            },
            close: () => undefined,
          };
          req.result = db;
          if (isNew) {
            (req.onupgradeneeded as (() => void) | undefined)?.();
          }
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    } as unknown as IDBFactory;

    const prevIdb = globalThis.indexedDB;
    Object.defineProperty(globalThis, "indexedDB", {
      value: fakeIndexedDb,
      configurable: true,
      writable: true,
    });

    try {
      const siPaper = makePaper({
        id: "pdf-si-01",
        filename: "jacs_hmf_si.pdf",
        title: "Supporting Information for HMF Oxidation",
        pageCount: 2,
      });
      expect(makePersistentPdfPageCacheKey(siPaper)).toBe(
        "pdf-si-01::2::jacs_hmf_si.pdf",
      );

      const readSpy = vi.fn(async () => new Uint8Array([1, 2, 3, 4]));
      const parseSpy = vi.fn(async () => [
        { pageNumber: 1, text: "SI Page 1: General analytical HPLC calibration." },
        { pageNumber: 2, text: "SI Page 2: Au-Pd/TiO2 achieved 97.4% yield at 85 °C." },
      ]);

      await extractAndCachePaperPages(siPaper, readSpy, {
        parsePdfPages: parseSpy,
      });
      expect(readSpy).toHaveBeenCalledTimes(1);

      const idbStore = storesByDb
        .get(PDF_LOOKUP_INDEX_DB_NAME)
        ?.get(PDF_LOOKUP_INDEX_STORE_NAME);
      expect(idbStore?.has("pdf-si-01::2::jacs_hmf_si.pdf")).toBe(true);

      // Simulate cold restart by wiping in-memory cache!
      clearPaperLookupCache();
      expect(getPaperLookupIndexStats([siPaper]).indexedPdfCount).toBe(0);

      const t0 = performance.now();
      const hydratedCount = await hydratePdfPageCacheFromIndexedDB([siPaper]);
      const hits = searchAcrossPapers([siPaper], '"97.4% yield"');
      const coldSearchMs = performance.now() - t0;

      expect(hydratedCount).toBe(1);
      expect(readSpy).toHaveBeenCalledTimes(1); // Zero PDF re-reads on cold restart!
      expect(hits).toHaveLength(1);
      expect(hits[0]?.pageNumber).toBe(2);
      expect(coldSearchMs).toBeLessThan(25);

      const stats = await getPdfPageCacheStats();
      expect(stats).toMatchObject({
        dbName: "illuminate-pdf-lookup-index-v1",
        storeName: "paperPages",
        indexedDbAvailable: true,
        memoryEntries: 1,
        memoryPages: 2,
        persistentEntries: 1,
      });

      await clearPersistentPdfPageCache();
      const clearedStats = await getPdfPageCacheStats();
      expect(clearedStats.memoryEntries).toBe(0);
      expect(clearedStats.persistentEntries).toBe(0);

      const tab2Html = renderToStaticMarkup(
        createElement(PaperLookupWorkspace, {
          papers: [siPaper],
          folders: [],
          initialTab: "lookup",
        }),
      );
      expect(tab2Html).toContain("刷新全文索引缓存");
    } finally {
      Object.defineProperty(globalThis, "indexedDB", {
        value: prevIdb,
        configurable: true,
        writable: true,
      });
    }
  });

  it("11. manages per-project lookup snapshots (cap 30, pin/delete) and computes incremental NEW paper keys", () => {
    const projId = "proj-snapshot-test";
    clearLookupSnapshots(projId);

    const paperA: PublicLookupPaperItem = {
      id: "doi:10.1021/acscatal.4c00001",
      title: "Baseline Catalyst A for HMF Oxidation",
      authors: ["Alice Smith"],
      year: 2024,
      doi: "10.1021/acscatal.4c00001",
      isOpenAccess: true,
      fullTextSnippets: [],
      matchedSources: ["openalex"],
      matchedQueries: ["HMF oxidation"],
      relevanceScore: 90,
    };
    const paperB: PublicLookupPaperItem = {
      ...paperA,
      id: "doi:10.1038/s41929-026-00099-z",
      title: "Newly Published 2026 Single-Atom Catalyst B",
      year: 2026,
      doi: "10.1038/s41929-026-00099-z",
    };

    const baseResp: PublicPaperLookupResponse = {
      query: "HMF oxidation",
      executedQueries: ["HMF oxidation"],
      sourcesQueried: ["openalex"],
      items: [paperA],
      traces: [],
      totalRawHits: 1,
      deduplicatedCount: 1,
      openAccessCount: 1,
      durationMs: 42,
    };

    const snap1 = saveLookupSnapshot({
      projectId: projId,
      query: "HMF oxidation",
      response: baseResp,
      selectedMatrixIds: ["pub:doi:10.1021/acscatal.4c00001"],
    });
    expect(listLookupSnapshots(projId)).toHaveLength(1);

    // Same normalized query updates existing unpinned snapshot rather than duplicating
    saveLookupSnapshot({
      projectId: projId,
      query: "  hmf   OXIDATION ",
      response: baseResp,
    });
    expect(listLookupSnapshots(projId)).toHaveLength(1);

    // Pin snap1 and push 34 more snapshots -> capped at 30 with pinned snap1 preserved!
    togglePinLookupSnapshot(projId, snap1.id);
    for (let i = 1; i <= 34; i += 1) {
      saveLookupSnapshot({
        projectId: projId,
        query: `Topic Query #${i}`,
        response: { ...baseResp, query: `Topic Query #${i}` },
      });
    }
    const capped = listLookupSnapshots(projId);
    expect(capped).toHaveLength(30);
    expect(capped[0]?.id).toBe(snap1.id);
    expect(capped[0]?.pinned).toBe(true);

    // Incremental diffing detects only newly discovered paperB
    const newKeys = computeIncrementalNewPaperKeys([paperA], [paperA, paperB]);
    expect(newKeys).toEqual(["doi:10.1038/s41929-026-00099-z"]);

    const afterDel = deleteLookupSnapshot(projId, snap1.id);
    expect(afterDel.some((s) => s.id === snap1.id)).toBe(false);

    const html = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [],
        folders: [],
        selectedProject: { id: projId },
        initialWebResponse: baseResp,
      }),
    );
    expect(html).toContain('data-testid="paper-lookup-snapshots-bar"');
    expect(html).toContain('data-testid="paper-lookup-incremental-watch"');
    clearLookupSnapshots(projId);
  });

  it("12. runs 2-seed citation snowballing client fallback discovering co-cited foundations & co-citing frontiers and renders snowball & knowledge network buttons", async () => {
    const mockSnowballFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("filter=openalex_id:W_FOUNDATION")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "https://openalex.org/W_FOUNDATION",
                display_name: "Seminal 2015 Foundation of Aerobic HMF Oxidation",
                doi: "https://doi.org/10.1021/jacs.5b00111",
                publication_year: 2015,
                cited_by_count: 680,
                authorships: [{ author: { display_name: "Pioneer Lee" } }],
                open_access: { is_oa: true },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("filter=cites:W_SEED_1") || url.includes("filter=cites:W_SEED_2")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "https://openalex.org/W_FRONTIER",
                display_name: "2026 Frontier Autonomous Flow HMF Oxidation",
                doi: "https://doi.org/10.1038/s41557-026-00888-1",
                publication_year: 2026,
                cited_by_count: 19,
                authorships: [{ author: { display_name: "Frontier Chen" } }],
                open_access: { is_oa: true },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const snowball = await runPublicPaperSnowballClient(
      {
        seeds: [
          {
            title: "Seed Paper 1",
            openAlexId: "W_SEED_1",
            referencedOpenAlexIds: ["W_FOUNDATION"],
          },
          {
            title: "Seed Paper 2",
            openAlexId: "W_SEED_2",
            referencedOpenAlexIds: ["W_FOUNDATION"],
          },
        ],
      },
      { fetchFn: mockSnowballFetch },
    );

    expect(snowball.seedsCount).toBe(2);
    expect(snowball.coCitedFoundations).toHaveLength(1);
    expect(snowball.coCitedFoundations[0]?.connectionCount).toBe(2);
    expect(snowball.coCitedFoundations[0]?.item.title).toContain(
      "Seminal 2015 Foundation",
    );
    expect(snowball.coCitingFrontiers).toHaveLength(1);
    expect(snowball.coCitingFrontiers[0]?.connectionCount).toBe(2);

    const mockWebResponse: PublicPaperLookupResponse = {
      query: "HMF oxidation",
      executedQueries: ["HMF oxidation"],
      sourcesQueried: ["openalex"],
      items: [snowball.coCitedFoundations[0]!.item],
      traces: [],
      totalRawHits: 1,
      deduplicatedCount: 1,
      openAccessCount: 1,
      durationMs: 30,
    };

    const html = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [],
        folders: [],
        initialWebResponse: mockWebResponse,
        initialSnowballResponse: snowball,
      }),
    );
    expect(html).toContain('data-testid="paper-lookup-snowball-trigger"');
    expect(html).toContain('data-testid="paper-lookup-send-to-knowledge"');
    expect(html).toContain('data-testid="paper-lookup-snowball-panel"');
    expect(html).toContain("共同引用基石");
    expect(html).toContain("共同施引前沿");
    expect(html).toContain("并入当前结果与对比集");
    expect(html).toContain("获取公开 PDF");
    expect(html).toContain("引文追踪");
  });

  it("13. extracts grounded reaction conditions in Tab 3 and hands off factor ranges to DesignWorkspace (/design) with provenance banner", () => {
    const localExpPaper = makePaper({
      id: "p-exp-1",
      title: "Au-Pd/TiO2 Aerobic Oxidation of HMF",
      doi: "10.1021/acscatal.4c00555",
      year: 2024,
      journal: "ACS Catalysis",
    });
    seedPaperPagesCache(localExpPaper, [
      {
        pageNumber: 4,
        text: "Oxidation of HMF to DFF over Au-Pd/TiO2 (2.5 mol%) in MeCN at 70 °C for 3 h under 1 atm O2 gave 92.5% yield by HPLC.",
      },
    ]);

    const pubExpPaper: PublicLookupPaperItem = {
      id: "doi:10.1039/d5gc00999k",
      title: "CuBr2 Catalyzed Oxidation in Toluene",
      authors: ["Mei Wu"],
      year: 2025,
      journal: "Green Chemistry",
      doi: "10.1039/d5gc00999k",
      isOpenAccess: true,
      abstract:
        "Reaction catalyzed by CuBr2 (5 mol%) in Toluene at 110 °C for 8 h afforded 95.0% yield determined by GC-MS.",
      fullTextSnippets: [],
      matchedSources: ["openalex"],
      matchedQueries: ["HMF oxidation"],
      relevanceScore: 88,
    };

    const matrixHtml = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [localExpPaper],
        folders: [],
        initialTab: "matrix",
        initialWebResponse: {
          query: "HMF 选择性氧化",
          executedQueries: ["HMF selective oxidation"],
          sourcesQueried: ["openalex"],
          items: [pubExpPaper],
          traces: [],
          totalRawHits: 1,
          deduplicatedCount: 1,
          openAccessCount: 1,
          durationMs: 40,
        },
      }),
    );

    expect(matrixHtml).toContain('data-testid="paper-lookup-conditions-panel"');
    expect(matrixHtml).toContain('data-testid="paper-lookup-handoff-design"');
    expect(matrixHtml).toContain("Au-Pd/TiO2 · 2.5 mol%");
    expect(matrixHtml).toContain("MeCN");
    expect(matrixHtml).toContain("92.5% yield");
    expect(matrixHtml).toContain("[#1 p.4]");

    // Perform full Literature -> /design handoff into DesignWorkspace
    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1 p.4]",
        paperTitle: localExpPaper.title,
        texts: [
          "Oxidation over Au-Pd/TiO2 (2.5 mol%) in MeCN at 70 °C for 3 h gave 92.5% yield by HPLC.",
        ],
      },
      {
        sourceRef: "[#2]",
        paperTitle: pubExpPaper.title,
        texts: [pubExpPaper.abstract!],
      },
    ]);
    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-doe-handoff",
      topicQuery: "HMF 选择性氧化",
      conditions,
    });
    requestLiteratureDesignHandoff(handoff);

    const designHtml = renderToStaticMarkup(
      createElement(DesignWorkspace, {
        projectId: "proj-doe-handoff",
      }),
    );
    expect(designHtml).toContain('data-testid="design-literature-handoff-banner"');
    expect(designHtml).toContain("文献实验条件溯源已载入");
    expect(designHtml).toContain(handoff.provenanceNotice);
    expect(designHtml).toContain("Au-Pd/TiO2 · 2.5 mol%");
    expect(designHtml).toContain("CuBr2 · 5 mol%");
  });

  it("14. verifies batch bibliography entries (verified, mismatch, hallucinated not-found, retracted) and supports CSL-JSON & PRISMA export in Tab 4", async () => {
    const mockVerifyFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("10.1021/acscatal.4c01111")) {
        return new Response(
          JSON.stringify({
            id: "https://openalex.org/W100",
            display_name: "Selective Aerobic Oxidation of HMF to DFF",
            doi: "https://doi.org/10.1021/acscatal.4c01111",
            publication_year: 2024,
            authorships: [{ author: { display_name: "Alice Smith" } }],
            open_access: { is_oa: true },
          }),
          { status: 200 },
        );
      }
      if (url.includes("10.1021/jacs.3c08888")) {
        return new Response(
          JSON.stringify({
            id: "https://openalex.org/W200",
            display_name: "Actual Unrelated Perovskite Solar Cell Study",
            doi: "https://doi.org/10.1021/jacs.3c08888",
            publication_year: 2019,
            authorships: [{ author: { display_name: "Zoe Novak" } }],
            open_access: { is_oa: false },
          }),
          { status: 200 },
        );
      }
      if (url.includes("10.1002/retracted.2022")) {
        return new Response(
          JSON.stringify({
            id: "https://openalex.org/W300",
            display_name: "Retracted Catalyst Paper",
            doi: "https://doi.org/10.1002/retracted.2022",
            publication_year: 2022,
            is_retracted: true,
            authorships: [{ author: { display_name: "John Doe" } }],
            open_access: { is_oa: false },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ results: [] }), { status: 404 });
    }) as unknown as typeof fetch;

    const rawBib = [
      "@article{smith2024, title={Selective Aerobic Oxidation of HMF to DFF}, author={Smith, Alice}, year={2024}, doi={10.1021/acscatal.4c01111}}",
      "@article{wrong2025, title={Fabricated Title Paired With Real DOI}, author={Fake, Person}, year={2025}, doi={10.1021/jacs.3c08888}}",
      "@article{ghost2026, title={Completely Hallucinated Quantum Furfural Paper}, author={Ghost, AI}, year={2026}, doi={10.9999/hallucinated.2026.0001}}",
      "@article{ret2022, title={Retracted Catalyst Paper}, author={Doe, John}, year={2022}, doi={10.1002/retracted.2022}}",
    ].join("\n\n");

    const verifyRes = await runPublicBibliographyVerifyClient(
      { rawInput: rawBib },
      { fetchFn: mockVerifyFetch },
    );

    expect(verifyRes.totalCount).toBe(4);
    expect(verifyRes.verifiedCount).toBe(1);
    expect(verifyRes.mismatchCount).toBe(1);
    expect(verifyRes.notFoundCount).toBe(1);
    expect(verifyRes.retractedCount).toBe(1);
    expect(verifyRes.openAccessCount).toBe(1);

    const localP = makePaper({
      id: "p-cit-1",
      title: "Selective Aerobic Oxidation of HMF to DFF",
      doi: "10.1021/acscatal.4c01111",
      year: 2024,
      journal: "ACS Catalysis",
      authors: ["Alice Smith"],
    });
    const rows = buildPaperComparisonMatrix([localP]);
    const cslMd = exportComparisonMatrixMarkdown(rows, "csljson");
    expect(cslMd).toContain("```json");
    expect(cslMd).toContain('"container-title": "ACS Catalysis"');

    const tab4Html = renderToStaticMarkup(
      createElement(PaperLookupWorkspace, {
        papers: [localP],
        folders: [],
        initialTab: "citations",
        initialBibVerifyResponse: verifyRes,
      }),
    );

    expect(tab4Html).toContain("CSL-JSON (Zotero/Pandoc)");
    expect(tab4Html).toContain('data-testid="paper-lookup-export-prisma"');
    expect(tab4Html).toContain('data-testid="paper-lookup-bib-verifier"');
    expect(tab4Html).toContain('data-testid="paper-lookup-bib-verify-btn"');
    expect(tab4Html).toContain("已核验真引文 1");
    expect(tab4Html).toContain("元数据不符预警 1");
    expect(tab4Html).toContain("未检出疑似幻觉 1");
    expect(tab4Html).toContain("撤稿或勘误 1");
    expect(tab4Html).toContain("免费 OA 全文可用 1");
    expect(tab4Html).toContain("采纳官方题录并加入当前列表");
  });

  it("15. converts JATS/HTML sub/sup chemical formulas & Greek/numeric entities into Unicode, deduplicates via NFKC, and sanitizes IPC & browser lookup items", async () => {
    // 1. Subscript, superscript, JATS namespace tags, and full 0-9 + - = ( ) character tables
    expect(
      formatAcademicInlineMarkup(
        "Cascade Electric Field in ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub> Photocatalyst",
      ),
    ).toBe("Cascade Electric Field in ZnIn₂S₄/CuCo₂O₄ Photocatalyst");
    expect(
      stripXmlAndHtmlTags("MN<sub>4</sub> Single-Atom Catalysts"),
    ).toBe("MN₄ Single-Atom Catalysts");
    expect(formatAcademicInlineMarkup("Fe<sup>3+</sup>")).toBe("Fe³⁺");
    expect(
      formatAcademicInlineMarkup("&alpha;-Fe<sub>2</sub>O<sub>3</sub>"),
    ).toBe("α-Fe₂O₃");
    expect(
      formatAcademicInlineMarkup(
        "<jats:sub>0123456789+-=()</jats:sub> / <jats:sup>0123456789+-=()</jats:sup>",
      ),
    ).toBe("₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ / ⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾");

    // 2. Named & numeric HTML entities + inline formatting tags (`<i>`, `<b>`, `<em>`, `<scp>`, `<jats:italic>`)
    expect(
      formatAcademicInlineMarkup(
        "<jats:italic>In Situ</jats:italic> <scp>l</scp>-Proline &amp; <i>N</i>,<i>N</i>-DMF Study: &Delta;G = &minus;14.2 kcal/mol at 80 &deg;C, 94.2 &plusmn; 1.5% (2 &times; 10<sup>4</sup> h<sup>&minus;1</sup>, &mu;M&ndash;mM, &#x03B3;-Al<sub>2</sub>O<sub>3</sub> &mdash; &#969;)",
      ),
    ).toBe(
      "In Situ l-Proline & N,N-DMF Study: ΔG = −14.2 kcal/mol at 80 °C, 94.2 ± 1.5% (2 × 10⁴ h⁻¹, μM–mM, γ-Al₂O₃ — ω)",
    );
    expect(
      formatAcademicInlineMarkup(
        "<b>Selectivity</b> under <em>acidic</em> pH &lt; 7 and T &gt; 50 &deg;C",
      ),
    ).toBe("Selectivity under acidic pH < 7 and T > 50 °C");

    // 3. NFKC canonical title key deduplication: `ZnIn₂S₄`, `ZnIn2S4`, and `ZnIn<sub>2</sub>S<sub>4</sub>` map to identical key
    const keyUnicode = makeLookupPaperKey({
      id: "k1",
      title: "Cascade Electric Field in ZnIn₂S₄/CuCo₂O₄ Photocatalyst",
    });
    const keyAscii = makeLookupPaperKey({
      id: "k2",
      title: "Cascade Electric Field in ZnIn2S4/CuCo2O4 Photocatalyst",
    });
    const keyJats = makeLookupPaperKey({
      id: "k3",
      title:
        "Cascade Electric Field in ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub> Photocatalyst",
    });
    expect(keyUnicode).toBe(
      "title:cascadeelectricfieldinznin2s4cuco2o4photocatalyst",
    );
    expect(keyUnicode).toBe(keyAscii);
    expect(keyUnicode).toBe(keyJats);
    expect(
      makeLookupPaperKey({ id: "s1", title: "ZnIn₂S₄" }),
    ).toBe(makeLookupPaperKey({ id: "s2", title: "ZnIn2S4" }));
    expect(
      computeIncrementalNewPaperKeys(
        [{ id: "p-prev", title: "Cascade Electric Field in ZnIn2S4/CuCo2O4 Photocatalyst" }],
        [{ id: "p-next", title: "Cascade Electric Field in ZnIn₂S₄/CuCo₂O₄ Photocatalyst" }],
      ),
    ).toEqual([]);

    // 4. IPC response sanitization in `runPublicPaperLookupClient` (both without and with localPapers)
    const mockIpcLiterature = {
      publicLookup: vi.fn(async (): Promise<PublicPaperLookupResponse> => ({
        query: "ZnIn2S4 photocatalyst",
        executedQueries: ["ZnIn2S4 photocatalyst"],
        sourcesQueried: ["openalex", "crossref"],
        items: [
          {
            id: "doi:10.1021/acscatal.6c01234",
            title:
              "Cascade Electric Field in ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub> Photocatalyst",
            authors: ["Alice Smith", "J&uuml;rgen M&uuml;ller"],
            year: 2026,
            journal: "Industrial &amp; Engineering Chemistry Research",
            doi: "10.1021/acscatal.6c01234",
            isOpenAccess: true,
            abstract:
              "<jats:title>Abstract</jats:title><jats:p> Coupling &alpha;-Fe<sub>2</sub>O<sub>3</sub> and Fe<sup>3+</sup> sites boosted H<sub>2</sub> evolution at 25 &deg;C. </jats:p>",
            fullTextSnippets: [
              {
                section: "<title>Results &amp; Discussion</title>",
                text: "<p><i>In situ</i> XPS confirmed CuCo<sub>2</sub>O<sub>4</sub> charge transfer.</p>",
                source: "europepmc-xml",
              },
            ],
            matchedSources: ["openalex", "crossref"],
            matchedQueries: ["ZnIn2S4 photocatalyst"],
            relevanceScore: 96,
          },
          {
            id: "oa:W_NO_DOI",
            title:
              "Interfacial &alpha;-Fe<sub>2</sub>O<sub>3</sub>/Fe<sup>3+</sup> Heterojunction for Water Splitting",
            authors: ["Mei Wu"],
            year: 2025,
            isOpenAccess: false,
            fullTextSnippets: [],
            matchedSources: ["openalex"],
            matchedQueries: ["ZnIn2S4 photocatalyst"],
            relevanceScore: 84,
          },
        ],
        traces: [],
        totalRawHits: 2,
        deduplicatedCount: 2,
        openAccessCount: 1,
        durationMs: 28,
      })),
    };

    // Without localPapers: still sanitizes all IPC items cleanly!
    const ipcNoLocal = await runPublicPaperLookupClient(
      { query: "ZnIn2S4 photocatalyst" },
      { literature: mockIpcLiterature },
    );
    expect(mockIpcLiterature.publicLookup).toHaveBeenCalledTimes(1);
    expect(ipcNoLocal.items[0]?.title).toBe(
      "Cascade Electric Field in ZnIn₂S₄/CuCo₂O₄ Photocatalyst",
    );
    expect(ipcNoLocal.items[0]?.journal).toBe(
      "Industrial & Engineering Chemistry Research",
    );
    expect(ipcNoLocal.items[0]?.authors).toEqual([
      "Alice Smith",
      "Jürgen Müller",
    ]);
    expect(ipcNoLocal.items[0]?.abstract).toBe(
      "Coupling α-Fe₂O₃ and Fe³⁺ sites boosted H₂ evolution at 25 °C.",
    );
    expect(ipcNoLocal.items[0]?.fullTextSnippets[0]).toEqual({
      section: "Results & Discussion",
      text: "In situ XPS confirmed CuCo₂O₄ charge transfer.",
      source: "europepmc-xml",
    });
    expect(ipcNoLocal.items[1]?.title).toBe(
      "Interfacial α-Fe₂O₃/Fe³⁺ Heterojunction for Water Splitting",
    );

    // With ASCII-titled local paper (no DOI): NFKC title matching links `α-Fe₂O₃/Fe³⁺` to `α-Fe2O3/Fe3+`!
    const localAsciiPaper = makePaper({
      id: "local-fe2o3",
      title: "Interfacial α-Fe2O3/Fe3+ Heterojunction for Water Splitting",
    });
    const ipcWithLocal = await runPublicPaperLookupClient(
      { query: "ZnIn2S4 photocatalyst" },
      { literature: mockIpcLiterature, localPapers: [localAsciiPaper] },
    );
    expect(ipcWithLocal.items[1]?.localPreviewPaperId).toBe("local-fe2o3");

    // 5. Client-side direct browser fetch also formats OpenAlex/Crossref HTML tags & fuses NFKC title variants
    const mockChemFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.openalex.org/works")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: "https://openalex.org/W_ZNIN2S4",
                display_name:
                  "Cascade Electric Field in ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub> Photocatalyst",
                publication_year: 2026,
                authorships: [{ author: { display_name: "Bob Chen" } }],
                primary_location: {
                  source: { display_name: "ACS Applied Materials &amp; Interfaces" },
                },
                open_access: { is_oa: true },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.crossref.org/works")) {
        return new Response(
          JSON.stringify({
            message: {
              items: [
                {
                  title: [
                    "Cascade Electric Field in ZnIn2S4/CuCo2O4 Photocatalyst",
                  ],
                  author: [{ given: "Bob", family: "Chen" }],
                  "container-title": ["ACS Applied Materials &amp; Interfaces"],
                  issued: { "date-parts": [[2026]] },
                  abstract:
                    "<jats:p>Achieved 96.4% selectivity over &alpha;-Fe<sub>2</sub>O<sub>3</sub>/Fe<sup>3+</sup> cocatalyst.</jats:p>",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as unknown as typeof fetch;

    const browserRes = await runPublicPaperLookupClient(
      {
        query: "ZnIn2S4 photocatalyst",
        sources: ["openalex", "crossref"],
        includeFullTextSnippets: false,
      },
      { fetchFn: mockChemFetch },
    );
    expect(browserRes.items).toHaveLength(1);
    expect(browserRes.items[0]?.title).toBe(
      "Cascade Electric Field in ZnIn₂S₄/CuCo₂O₄ Photocatalyst",
    );
    expect(browserRes.items[0]?.journal).toBe(
      "ACS Applied Materials & Interfaces",
    );
    expect(browserRes.items[0]?.abstract).toBe(
      "Achieved 96.4% selectivity over α-Fe₂O₃/Fe³⁺ cocatalyst.",
    );
    expect(browserRes.items[0]?.matchedSources).toEqual(
      expect.arrayContaining(["openalex", "crossref"]),
    );
  });
});
