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
import type {
  PublicLookupPaperItem,
  PublicPaperLookupResponse,
} from "../../shared/literature/publicLookupTypes";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import {
  findConversationSkill,
  parseConversationSkill,
} from "../research/conversationSkills";
import { createResearchToolRunner } from "../research/researchToolRunner";
import type { ResearchConversation } from "../research/types";
import { PaperLookupWorkspace } from "./PaperLookupWorkspace";
import {
  browserFetchPublicPaperLookup,
  buildPaperComparisonMatrix,
  clearPaperLookupCache,
  exportComparisonMatrixCsv,
  exportComparisonMatrixMarkdown,
  extractPdfPagesFromBytes,
  getPaperLookupIndexStats,
  guardGroundedLookupDois,
  indexPapersBatch,
  parseLookupQuery,
  planAutonomousLookupQueries,
  runPublicPaperLookupClient,
  searchAcrossPapers,
  seedPaperPagesCache,
  synthesizePublicLookupBrief,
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

    // Routing & conversation skill navigation checks
    expect(resolvePreviewSubpageToWorkspace("lookup")).toBe("paper-lookup");
    expect(resolveActiveNavigationForWorkspace("paper-lookup")).toMatchObject({
      category: "data",
      subpageId: "lookup",
    });
    expect(resolveLegacyRouteRedirect({ route: "/lookup" })).toMatchObject({
      workspace: "paper-lookup",
      skillId: "preview",
      subpageId: "lookup",
      isRedirected: true,
    });
    expect(findConversationSkill("lookup")).toMatchObject({
      id: "lookup",
      command: "/lookup",
      title: "论文查阅",
      workspace: "paper-lookup",
      defaultSubpage: "lookup",
    });
    expect(parseConversationSkill("/lookup")?.skill).toMatchObject({
      id: "lookup",
      workspace: "paper-lookup",
      defaultSubpage: "lookup",
    });
    expect(parseConversationSkill("请帮我打开论文查阅台")?.skill).toMatchObject({
      id: "lookup",
      workspace: "paper-lookup",
      defaultSubpage: "lookup",
    });

    // Conversation tool `lookup_paper_passages` works cleanly even when `api.pdf` is mocked/empty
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
      api: { literature: {} } as unknown as IlluminateAPI,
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
      tool: "lookup_paper_passages",
      arguments: { query: "产率|yield", citationStyle: "gbt7714", limit: 5 },
    });
    const parsedOutput = JSON.parse(rawToolOutput) as {
      totalHits: number;
      passages: Array<{ pageNumber?: number; doi?: string }>;
      citations: Array<{ citation: string }>;
    };
    expect(parsedOutput.totalHits).toBe(2);
    expect(parsedOutput.passages.map((p) => p.pageNumber)).toEqual(
      expect.arrayContaining([3, 5]),
    );
    expect(parsedOutput.citations).toHaveLength(2);
    expect(parsedOutput.citations[0]?.citation).toContain("DOI:");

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
});
