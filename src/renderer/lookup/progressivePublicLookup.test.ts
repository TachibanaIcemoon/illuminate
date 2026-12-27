import { describe, expect, it, vi } from "vitest";
import type { ProgressiveLookupProgressSnapshot } from "./lookupViewTypes";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicAcademicSourceID,
  type PublicLookupPaperItem,
  type PublicPaperLookupRequest,
  type PublicPaperLookupResponse,
} from "../../shared/literature/publicLookupTypes";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import type { PublicLiteratureCapableAPI } from "./paperLookupEngine";
import {
  fuseIncrementalLookupItems,
  rankDirectOpenAccessPdfUrl,
  refineBilingualAcademicQuerySet,
  resolvePublicPaperAccessState,
  runProgressivePublicPaperLookup,
} from "./progressivePublicLookup";

function makePaperItem(
  overrides: Partial<PublicLookupPaperItem> & { title: string },
): PublicLookupPaperItem {
  return {
    id: `item:${overrides.title.slice(0, 20)}`,
    authors: ["Alice Chen"],
    isOpenAccess: false,
    fullTextSnippets: [],
    matchedSources: ["openalex"],
    matchedQueries: ["HMF selective oxidation"],
    relevanceScore: 42,
    ...overrides,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe("refineBilingualAcademicQuerySet", () => {
  it("strips Chinese conversational filler while preserving chemical formulas, catalysts, and acronyms", () => {
    const queries = refineBilingualAcademicQuerySet(
      "请问帮我查阅关于Au-Pd/TiO2和Pd/C催化剂用于HMF选择性氧化制备DFF与FDCA有哪些最新进展文献？",
    );

    expect(queries.length).toBeGreaterThanOrEqual(2);
    expect(queries.length).toBeLessThanOrEqual(4);

    for (const q of queries) {
      expect(q).not.toMatch(/请问|帮我|查阅|关于|有哪些|最新进展|文献/);
      expect(q).toContain("Au-Pd/TiO2");
      expect(q).toContain("Pd/C");
      expect(q).toContain("HMF");
      expect(q).toContain("DFF");
      expect(q).toContain("FDCA");
    }

    const englishQuery = queries.find((q) => !/[\u4e00-\u9fff]/u.test(q));
    expect(englishQuery).toBeDefined();
    expect(englishQuery).toContain("selective oxidation");
    expect(englishQuery).toContain("catalyst");
  });

  it("preserves exact DOIs, arXiv IDs, PMID/PMCID, quoted phrases, and Li-ion/CO2RR tokens", () => {
    const doiQueries = refineBilingualAcademicQuerySet(
      "请问帮我查找 DOI: 10.1021/acscatal.3c01234 的最新论文",
    );
    expect(doiQueries[0]).toBe("10.1021/acscatal.3c01234");

    const idAndPhraseQueries = refineBilingualAcademicQuerySet(
      '帮我检索 arXiv:2401.12345v2 PMID: 38123456 PMC10234567 "single-atom catalyst" 在 CO2RR 与 Li-ion 中的研究进展论文',
    );
    expect(idAndPhraseQueries[0]).toContain("arXiv:2401.12345v2");
    expect(idAndPhraseQueries[0]).toContain("PMID:38123456");
    expect(idAndPhraseQueries[0]).toContain("PMC10234567");
    expect(idAndPhraseQueries[0]).toContain('"single-atom catalyst"');
    expect(idAndPhraseQueries[0]).toContain("CO2RR");
    expect(idAndPhraseQueries[0]).toContain("Li-ion");
    expect(idAndPhraseQueries[0]).not.toMatch(/帮我|检索|研究进展|论文/);
  });

  it("translates core Chinese scientific lexicon terms when no pure-English expanded query exists", () => {
    const queries = refineBilingualAcademicQuerySet(
      "请帮我查找光催化与电催化自由基反应机理、产率与量子产率、贝叶斯优化、固态电解质机器学习势方面的学术论文",
    );

    const pureEn = queries.find((q) => !/[\u4e00-\u9fff]/u.test(q));
    expect(pureEn).toBeDefined();
    expect(pureEn).toContain("photocatalytic");
    expect(pureEn).toContain("electrocatalytic");
    expect(pureEn).toContain("radical");
    expect(pureEn).toContain("reaction mechanism");
    expect(pureEn).toContain("quantum yield");
    expect(pureEn).toContain("Bayesian optimization");
    expect(pureEn).toContain("solid-state electrolyte");
    expect(pureEn).toContain("machine learning interatomic potential");
  });

  it("skips synthetic translation when a pure-English expanded query already exists and caps at 4 unique queries", () => {
    const queries = refineBilingualAcademicQuerySet(
      "请问关于 HMF 选择性氧化催化剂有哪些文献",
      [
        "HMF selective oxidation Au-Pd/TiO2 catalyst mechanism",
        "hmf selective oxidation au-pd/tio2 catalyst mechanism",
        "2,5-diformylfuran aerobic oxidation kinetics",
        "5-hydroxymethylfurfural oxidation selectivity review",
        "extra fifth query that should be truncated",
      ],
    );

    expect(queries).toHaveLength(4);
    expect(queries[0]).toBe("HMF 选择性氧化催化剂");
    expect(queries[1]).toBe("HMF selective oxidation Au-Pd/TiO2 catalyst mechanism");
  });
});

describe("rankDirectOpenAccessPdfUrl", () => {
  it("filters strictly to safe https:// URLs and rejects http/javascript/data/credential URLs", () => {
    expect(
      rankDirectOpenAccessPdfUrl([
        undefined,
        "",
        "http://arxiv.org/pdf/2401.12345.pdf",
        "javascript:alert(1)",
        "data:application/pdf;base64,JVBERi0xLjQ=",
        "file:///C:/secret.pdf",
        "https://user:secret@example.org/paper.pdf",
        "https://example.org/bad space.pdf",
      ]),
    ).toBeUndefined();
  });

  it("derives https://arxiv.org/pdf/<arxivId>.pdf ahead of landing URLs unless a higher-priority direct .pdf exists", () => {
    expect(
      rankDirectOpenAccessPdfUrl(
        [
          "http://insecure.org/paper.pdf",
          "https://doi.org/10.48550/arXiv.2402.09999",
          "https://arxiv.org/abs/2402.09999v2",
        ],
        { arxivId: "arXiv:2402.09999v2" },
      ),
    ).toBe("https://arxiv.org/pdf/2402.09999v2.pdf");

    expect(
      rankDirectOpenAccessPdfUrl(
        [
          "https://doi.org/10.1038/s41467-024-12345-6",
          "https://www.nature.com/articles/s41467-024-12345-6.pdf",
        ],
        { arxivId: "2402.09999v2" },
      ),
    ).toBe("https://www.nature.com/articles/s41467-024-12345-6.pdf");
  });

  it("ranks direct PDF endpoints (europepmc, pmc, mdpi, acs, rsc, nature) ahead of generic landing URLs", () => {
    expect(
      rankDirectOpenAccessPdfUrl([
        "https://doi.org/10.1021/acscatal.4c00100",
        "https://example.org/repository/landing/100",
        "https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c00100",
      ]),
    ).toBe("https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c00100");

    expect(
      rankDirectOpenAccessPdfUrl([
        "https://europepmc.org/article/PMC/10555666",
        "https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC10555666&blobtype=pdf",
      ]),
    ).toBe("https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC10555666&blobtype=pdf");

    expect(
      rankDirectOpenAccessPdfUrl([
        "https://doi.org/10.3390/catal14010055",
        "https://www.mdpi.com/2073-4344/14/1/55/pdf",
      ]),
    ).toBe("https://www.mdpi.com/2073-4344/14/1/55/pdf");
  });
});

describe("fuseIncrementalLookupItems", () => {
  it("deduplicates across DOI, arXivId, PMCID, PMID, and title+year while merging rich fields", () => {
    const existing: PublicLookupPaperItem[] = [
      makePaperItem({
        id: "arxiv:2403.01234",
        title: "Selective Oxidation of HMF over Au-Pd/TiO2 Catalysts",
        authors: ["A. Chen", "B. Li"],
        year: 2024,
        journal: "arXiv Preprint",
        doi: "10.48550/arXiv.2403.01234",
        arxivId: "2403.01234v1",
        isPreprint: true,
        isOpenAccess: true,
        openAccessPdfUrl: "https://arxiv.org/abs/2403.01234v1",
        citationCount: 4,
        abstract: "Short preprint abstract.",
        fullTextSnippets: [
          {
            section: "Abstract",
            text: "Au-Pd/TiO2 achieved 94% DFF selectivity under aerobic conditions.",
            source: "abstract",
          },
        ],
        matchedSources: ["arxiv"],
        matchedQueries: ["HMF Au-Pd/TiO2"],
        relevanceScore: 52,
      }),
      makePaperItem({
        id: "pmid:38900111",
        title: "Photocatalytic Ketyl Radical Coupling Quantum Yield",
        authors: ["Ming Zhao"],
        year: 2023,
        pmid: "38900111",
        pmcid: "PMC10888777",
        isOpenAccess: true,
        matchedSources: ["pubmed"],
        matchedQueries: ["ketyl radical quantum yield"],
        relevanceScore: 48,
      }),
      makePaperItem({
        id: "title:bayesian",
        title: "Multi-Objective Bayesian Optimization for Organic Synthesis",
        authors: ["S. Wang"],
        year: 2024,
        matchedSources: ["dblp"],
        matchedQueries: ["Bayesian optimization organic synthesis"],
        relevanceScore: 45,
      }),
    ];

    const incoming: PublicLookupPaperItem[] = [
      makePaperItem({
        id: "doi:10.1021/acscatal.4c01234",
        title: "Selective Oxidation of HMF over Au-Pd/TiO₂ Catalysts",
        authors: ["Alice Chen", "Bo Li", "Wei Zhang"],
        year: 2024,
        journal: "ACS Catalysis",
        doi: "https://doi.org/10.1021/ACSCATAL.4C01234",
        arxivId: "2403.01234",
        isOpenAccess: true,
        openAccessPdfUrl: "https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c01234",
        citationCount: 29,
        abstract:
          "Comprehensive published abstract detailing bimetallic Au-Pd/TiO2 active sites and 94.6% DFF yield.",
        venueMetrics: {
          displayName: "ACS Catalysis",
          twoYearMeanCitedness: 11.8,
          hIndex: 285,
          sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）",
        },
        editorialAlerts: [{ kind: "erratum", label: "Crossref 勘误声明", source: "crossref" }],
        localPreviewPaperId: "local-paper-1",
        localPdfPath: "D:/library/hmf-aupd.pdf",
        matchedSources: ["openalex", "crossref"],
        matchedQueries: ["HMF selective oxidation catalyst"],
        relevanceScore: 68,
      }),
      makePaperItem({
        id: "pmcid:PMC10888777",
        title: "Photocatalytic Ketyl Radical Coupling Quantum Yield",
        authors: ["Ming Zhao", "Lin Sun"],
        year: 2023,
        pmcid: "pmc10888777",
        doi: "10.1039/d3sc00999a",
        isOpenAccess: true,
        isRetracted: true,
        fullTextSnippets: [
          {
            section: "Experimental",
            text: "Quantum yield Φ = 0.42 was measured by potassium ferrioxalate actinometry at 450 nm.",
            source: "europepmc-xml",
          },
          {
            section: "Abstract",
            text: "Duplicate snippet that should prefer europepmc-xml when colliding.",
            source: "abstract",
          },
          {
            section: "Results",
            text: "Duplicate snippet that should prefer europepmc-xml when colliding.",
            source: "europepmc-xml",
          },
        ],
        matchedSources: ["europepmc"],
        matchedQueries: ["photocatalytic quantum yield"],
        relevanceScore: 60,
      }),
      makePaperItem({
        id: "s2:bayesian",
        title: "Multi-objective Bayesian optimization for organic synthesis!",
        authors: ["Shuo Wang", "K. Patel"],
        year: 2024,
        citationCount: 17,
        matchedSources: ["semanticscholar"],
        matchedQueries: ["Bayesian optimization organic synthesis"],
        relevanceScore: 55,
      }),
      makePaperItem({
        id: "s2:bayesian-2019",
        title: "Multi-Objective Bayesian Optimization for Organic Synthesis",
        authors: ["Earlier Team"],
        year: 2019,
        matchedSources: ["crossref"],
        matchedQueries: ["Bayesian optimization organic synthesis"],
        relevanceScore: 39,
      }),
    ];

    const fused = fuseIncrementalLookupItems(existing, incoming);
    expect(fused).toHaveLength(4);

    const paper1 = fused[0]!;
    expect(paper1.doi?.toLowerCase()).toBe("10.1021/acscatal.4c01234");
    expect(paper1.journal).toBe("ACS Catalysis");
    expect(paper1.title).toContain("TiO₂");
    expect(paper1.isPreprint).toBeUndefined();
    expect(paper1.matchedSources).toEqual(["arxiv", "openalex", "crossref"]);
    expect(paper1.matchedQueries).toEqual(["HMF Au-Pd/TiO2", "HMF selective oxidation catalyst"]);
    expect(paper1.citationCount).toBe(29);
    expect(paper1.abstract).toContain("94.6% DFF yield");
    expect(paper1.openAccessPdfUrl).toBe("https://pubs.acs.org/doi/pdf/10.1021/acscatal.4c01234");
    expect(paper1.venueMetrics?.hIndex).toBe(285);
    expect(paper1.editorialAlerts).toHaveLength(1);
    expect(paper1.localPreviewPaperId).toBe("local-paper-1");
    expect(paper1.localPdfPath).toBe("D:/library/hmf-aupd.pdf");

    const paper2 = fused[1]!;
    expect(paper2.matchedSources).toEqual(["pubmed", "europepmc"]);
    expect(paper2.isRetracted).toBe(true);
    expect(paper2.fullTextSnippets[0]?.source).toBe("europepmc-xml");
    expect(paper2.fullTextSnippets).toHaveLength(2);
    expect(paper2.openAccessPdfUrl).toBe(
      "https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC10888777&blobtype=pdf",
    );

    expect(fused[2]!.matchedSources).toEqual(["dblp", "semanticscholar"]);
    expect(fused[2]!.citationCount).toBe(17);
  });

  it("does NOT falsely promote non-OA embargoed pmcid records to isOpenAccess: true and classifies them as subscription_restricted", () => {
    const pubmedEmbargoed = makePaperItem({
      id: "pmid:39112233",
      title: "Embargoed Bimetallic Electrocatalyst Clinical Durability Trial",
      authors: [" Zhao M ", " Sun L "],
      year: 2025,
      journal: "New England Journal of Medicine",
      doi: "10.1056/NEJMoa2501122",
      pmid: "39112233",
      pmcid: "PMC11223344",
      isOpenAccess: false,
      abstract: "Randomized assessment under 12-month publisher embargo.",
      matchedSources: ["pubmed"],
      relevanceScore: 61,
    });
    const europePmcEmbargoed = makePaperItem({
      id: "epmc:39112233",
      title: "Embargoed Bimetallic Electrocatalyst Clinical Durability Trial",
      authors: ["Ming Zhao", "Lin Sun"],
      year: 2025,
      doi: "10.1056/NEJMoa2501122",
      pmid: "39112233",
      pmcid: "PMC11223344",
      isOpenAccess: false,
      matchedSources: ["europepmc"],
      relevanceScore: 64,
    });

    const fusedEmbargoed = fuseIncrementalLookupItems([pubmedEmbargoed], [europePmcEmbargoed]);
    expect(fusedEmbargoed).toHaveLength(1);
    const closedPaper = fusedEmbargoed[0]!;
    expect(closedPaper.pmcid).toBe("PMC11223344");
    expect(closedPaper.isOpenAccess).toBe(false);
    expect(closedPaper.openAccessPdfUrl).toBeUndefined();
    expect(closedPaper.accessTier).toBe("subscription_restricted");
    expect(closedPaper.oaChannelLabel).toBe("订阅受限（非 OA）");
    expect(closedPaper.sourceContributions?.pubmed).toContain("PMID 摘要");
    expect(closedPaper.sourceContributions?.pubmed).not.toContain("OA 全文链接");
    expect(closedPaper.sourceContributions?.europepmc).not.toContain("OA 全文链接");
  });

  it("fuses cross-year 2024 arXiv preprint and 2025 Nature Communications published paper with formal DOI/year/venue and green-OA arXiv PDF", () => {
    const arxiv2024 = makePaperItem({
      id: "arxiv:2411.09876",
      title: "Autonomous Single-Atom Catalyst Discovery via Equivariant Graph Networks",
      authors: ["Alice Chen", "Bo Li"],
      year: 2024,
      journal: "arXiv Preprint",
      doi: "10.48550/arXiv.2411.09876",
      arxivId: "2411.09876v2",
      isPreprint: true,
      isOpenAccess: true,
      abstract: "Preprint manuscript introducing equivariant active learning for SAC screening.",
      matchedSources: ["arxiv"],
      relevanceScore: 59,
    });
    const natComm2025 = makePaperItem({
      id: "doi:10.1038/s41467-025-54321-0",
      title: "Autonomous Single-Atom Catalyst Discovery via Equivariant Graph Networks",
      authors: ["Alice Chen", "Bo Li", "Wei Zhang"],
      year: 2025,
      journal: "Nature Communications",
      doi: "10.1038/s41467-025-54321-0",
      volume: "16",
      issue: "1",
      pages: "1420",
      isOpenAccess: false,
      citationCount: 22,
      matchedSources: ["crossref"],
      relevanceScore: 74,
    });

    for (const [firstBatch, secondBatch] of [
      [[arxiv2024], [natComm2025]],
      [[natComm2025], [arxiv2024]],
    ] as const) {
      const fused = fuseIncrementalLookupItems(firstBatch, secondBatch);
      expect(fused).toHaveLength(1);
      const item = fused[0]!;
      expect(item.doi).toBe("10.1038/s41467-025-54321-0");
      expect(item.year).toBe(2025);
      expect(item.journal).toBe("Nature Communications");
      expect(item.volume).toBe("16");
      expect(item.issue).toBe("1");
      expect(item.pages).toBe("1420");
      expect(item.isPreprint).toBeUndefined();
      expect(item.arxivId).toBe("2411.09876v2");
      expect(item.openAccessPdfUrl).toBe("https://arxiv.org/pdf/2411.09876v2.pdf");
      expect(item.isOpenAccess).toBe(true);
      expect(item.accessTier).toBe("oa_direct_pdf");
      expect(item.oaChannelLabel).toBe("arXiv 开放 PDF");
      expect(item.sourceContributions?.arxiv).toContain("arXiv 预印本 PDF");
      expect(item.sourceContributions?.crossref).toContain("DOI 权威元数据");
    }
  });

  it("folds Unicode chemical subscripts/superscripts (ZnIn₂S₄/CuCo₂O₄ vs ZnIn2S4/CuCo2O4) into 1 record with truthful sourceContributions", () => {
    const europePmcUnicode = makePaperItem({
      id: "epmc:39556677",
      title: "Cascade Electric Field in ZnIn₂S₄/CuCo₂O₄ for Photocatalytic H₂O₂ Evolution",
      authors: ["Chen A", "Wang S"],
      year: 2025,
      pmid: "39556677",
      isOpenAccess: true,
      abstract: "Interfacial cascade electric field accelerates two-electron oxygen reduction.",
      fullTextSnippets: [
        { section: "Results", text: "H2O2 production rate reached 4.8 mmol g-1 h-1.", source: "europepmc-xml" },
      ],
      matchedSources: ["europepmc"],
      relevanceScore: 66,
    });
    const crossrefAscii = makePaperItem({
      id: "doi:10.1002/anie.202501122",
      title: "Cascade Electric Field in ZnIn2S4/CuCo2O4 for Photocatalytic H2O2 Evolution",
      authors: ["Alice Chen", "Shuo Wang"],
      year: 2025,
      journal: "Angewandte Chemie International Edition",
      doi: "10.1002/anie.202501122",
      volume: "64",
      pages: "e202501122",
      isOpenAccess: false,
      editorialAlerts: [{ kind: "erratum", label: "Crossref Corrigendum", source: "crossref" }],
      matchedSources: ["crossref"],
      relevanceScore: 71,
    });
    const openAlexAscii = makePaperItem({
      id: "oa:W4400112233",
      title: "Cascade Electric Field in ZnIn2S4/CuCo2O4 for Photocatalytic H2O2 Evolution",
      authors: ["Alice Chen", "Shuo Wang"],
      year: 2025,
      doi: "10.1002/anie.202501122",
      citationCount: 34,
      venueMetrics: {
        displayName: "Angewandte Chemie International Edition",
        twoYearMeanCitedness: 16.1,
        hIndex: 610,
        sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）",
      },
      matchedSources: ["openalex"],
      relevanceScore: 75,
    });

    const fused = fuseIncrementalLookupItems([europePmcUnicode], [crossrefAscii, openAlexAscii]);
    expect(fused).toHaveLength(1);
    const merged = fused[0]!;
    expect(merged.title).toContain("ZnIn₂S₄/CuCo₂O₄");
    expect(merged.doi).toBe("10.1002/anie.202501122");
    expect(merged.matchedSources).toEqual(["europepmc", "crossref", "openalex"]);
    expect(merged.accessTier).toBe("oa_landing_or_xml");
    expect(merged.oaChannelLabel).toBe("Europe PMC 开放正文 XML");
    expect(merged.sourceContributions?.europepmc).toEqual(
      expect.arrayContaining(["JATS 开放正文片段", "PMID 摘要", "OA 全文链接"]),
    );
    expect(merged.sourceContributions?.crossref).toEqual(
      expect.arrayContaining(["DOI 权威元数据", "撤稿/勘误核查"]),
    );
    expect(merged.sourceContributions?.openalex).toEqual(
      expect.arrayContaining(["DOI 权威元数据", "被引统计", "期刊公开指标"]),
    );
  });

  it("classifies all 4 access tiers accurately in resolvePublicPaperAccessState", () => {
    expect(
      resolvePublicPaperAccessState(makePaperItem({ title: "Local PDF Paper", isOpenAccess: false }), true),
    ).toEqual({ accessTier: "local_ready", oaChannelLabel: "本地已入库 PDF" });

    expect(
      resolvePublicPaperAccessState(
        makePaperItem({
          title: "Publisher Direct OA PDF",
          isOpenAccess: true,
          openAccessPdfUrl: "https://www.nature.com/articles/s41467-025-00001-1.pdf",
        }),
      ),
    ).toEqual({ accessTier: "oa_direct_pdf", oaChannelLabel: "开放获取 PDF 直链" });

    expect(
      resolvePublicPaperAccessState(
        makePaperItem({ title: "PMC Confirmed OA", isOpenAccess: true, pmcid: "PMC10888777" }),
      ),
    ).toEqual({ accessTier: "oa_direct_pdf", oaChannelLabel: "PMC 开放全文 PDF" });

    expect(
      resolvePublicPaperAccessState(makePaperItem({ title: "OA Landing Only", isOpenAccess: true })),
    ).toEqual({ accessTier: "oa_landing_or_xml", oaChannelLabel: "开放获取原文页" });

    expect(
      resolvePublicPaperAccessState(
        makePaperItem({ title: "Closed Embargoed PMC", isOpenAccess: false, pmcid: "PMC10999999" }),
      ),
    ).toEqual({ accessTier: "subscription_restricted", oaChannelLabel: "订阅受限（非 OA）" });
  });
});

describe("runProgressivePublicPaperLookup", () => {
  it("streams fast source (~10ms) to onProgress well before slow source (~85ms) finishes and fuses incrementally", async () => {
    const progressTimeline: Array<{ elapsedMs: number; snapshot: ProgressiveLookupProgressSnapshot }> = [];
    const t0 = Date.now();

    const mockLiterature: PublicLiteratureCapableAPI = {
      publicLookup: vi.fn(async (req: PublicPaperLookupRequest): Promise<PublicPaperLookupResponse> => {
        const src: PublicAcademicSourceID = req.sources?.[0] ?? "openalex";
        if (src === "arxiv") {
          await delay(10);
          return {
            query: req.query,
            executedQueries: [...(req.expandedQueries ?? [req.query])],
            sourcesQueried: ["arxiv"],
            items: [
              makePaperItem({
                id: "arxiv:2405.00111",
                title: "Bimetallic Au-Pd/TiO2 Selective Oxidation of HMF",
                year: 2024,
                arxivId: "2405.00111",
                doi: "10.48550/arXiv.2405.00111",
                isOpenAccess: true,
                citationCount: 3,
                matchedSources: ["arxiv"],
                relevanceScore: 58,
              }),
            ],
            traces: [{ source: "arxiv", query: req.query, status: "ok", count: 1, durationMs: 10 }],
            totalRawHits: 1,
            deduplicatedCount: 1,
            openAccessCount: 1,
            durationMs: 10,
          };
        }

        await delay(85);
        return {
          query: req.query,
          executedQueries: [...(req.expandedQueries ?? [req.query])],
          sourcesQueried: ["openalex"],
          items: [
            makePaperItem({
              id: "doi:10.1021/acscatal.4c05555",
              title: "Bimetallic Au-Pd/TiO2 Selective Oxidation of HMF",
              year: 2024,
              journal: "ACS Catalysis",
              doi: "10.1021/acscatal.4c05555",
              arxivId: "2405.00111",
              isOpenAccess: true,
              citationCount: 41,
              matchedSources: ["openalex"],
              relevanceScore: 76,
            }),
            makePaperItem({
              id: "doi:10.1016/j.jcat.2024.02.010",
              title: "Kinetics of Furfural Oxidation on Pt/C",
              year: 2024,
              journal: "Journal of Catalysis",
              doi: "10.1016/j.jcat.2024.02.010",
              isOpenAccess: false,
              citationCount: 12,
              matchedSources: ["openalex"],
              relevanceScore: 64,
            }),
          ],
          traces: [{ source: "openalex", query: req.query, status: "ok", count: 2, durationMs: 85 }],
          totalRawHits: 2,
          deduplicatedCount: 2,
          openAccessCount: 1,
          durationMs: 85,
        };
      }),
    };

    const localPapers: Paper[] = [
      {
        id: "preview-hmf-1",
        filename: "hmf.pdf",
        title: "Bimetallic Au-Pd/TiO2 Selective Oxidation of HMF",
        doi: "10.1021/acscatal.4c05555",
        pageCount: 12,
        addedAt: 0,
        lastPage: 1,
        isFavorite: false,
        bookmarks: [],
        messages: [],
        notes: "",
        reports: {},
      },
    ];

    const literatureRecords: UnifiedLiteratureRecord[] = [
      {
        id: "rec-hmf-1",
        doi: "10.1021/acscatal.4c05555",
        title: "Bimetallic Au-Pd/TiO2 Selective Oxidation of HMF",
        authors: ["Alice Chen"],
        journal: "ACS Catalysis",
        abstract: "",
        sources: ["openalex"],
        pdfPath: "D:/papers/acscatal-4c05555.pdf",
        supplements: [],
        downloadStatus: "downloaded",
        previewPaperId: "preview-hmf-1",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];

    const finalResponse = await runProgressivePublicPaperLookup(
      {
        query: "请问帮我查阅 Au-Pd/TiO2 催化剂用于 HMF 选择性氧化的最新文献",
        sources: ["openalex", "arxiv"],
      },
      {
        literature: mockLiterature,
        localPapers,
        literatureRecords,
        onProgress: (snapshot) => {
          progressTimeline.push({ elapsedMs: Date.now() - t0, snapshot });
        },
      },
    );

    expect(progressTimeline).toHaveLength(2);
    const [firstEvent, secondEvent] = [progressTimeline[0]!, progressTimeline[1]!];
    expect(firstEvent.elapsedMs).toBeLessThan(70);
    expect(secondEvent.elapsedMs).toBeGreaterThanOrEqual(70);
    expect(firstEvent.snapshot.completedSources).toEqual(["arxiv"]);
    expect(firstEvent.snapshot.pendingSources).toEqual(["openalex"]);
    expect(firstEvent.snapshot.completedCount).toBe(1);
    expect(firstEvent.snapshot.totalSources).toBe(2);
    expect(firstEvent.snapshot.isComplete).toBe(false);
    expect(firstEvent.snapshot.firstPaintMs).toBeDefined();
    expect(firstEvent.snapshot.response.items).toHaveLength(1);
    expect(firstEvent.snapshot.response.items[0]?.openAccessPdfUrl).toBe(
      "https://arxiv.org/pdf/2405.00111.pdf",
    );

    expect(secondEvent.snapshot.isComplete).toBe(true);
    expect(secondEvent.snapshot.completedSources).toEqual(["arxiv", "openalex"]);
    expect(secondEvent.snapshot.pendingSources).toEqual([]);
    expect(secondEvent.snapshot.firstPaintMs).toBe(firstEvent.snapshot.firstPaintMs);

    expect(finalResponse.items).toHaveLength(2);
    expect(finalResponse.items[0]?.matchedSources).toEqual(["arxiv", "openalex"]);
    expect(finalResponse.items[0]?.doi).toBe("10.1021/acscatal.4c05555");
    expect(finalResponse.items[0]?.citationCount).toBe(41);
    expect(finalResponse.items[0]?.localPreviewPaperId).toBe("preview-hmf-1");
    expect(finalResponse.items[0]?.localPdfPath).toBe("D:/papers/acscatal-4c05555.pdf");
  });

  it("isolates per-source failures (429 rate_limited, timeout, network error) and applies OA/year/limit filters", async () => {
    const snapshots: ProgressiveLookupProgressSnapshot[] = [];

    const mockLiterature: PublicLiteratureCapableAPI = {
      publicLookup: vi.fn(async (req: PublicPaperLookupRequest): Promise<PublicPaperLookupResponse> => {
        const src = (req.sources?.[0] ?? "openalex") as PublicAcademicSourceID;
        if (src === "semanticscholar") throw new Error("HTTP 429 Too Many Requests - rate limit");
        if (src === "europepmc") {
          const err = new Error("Request timed out after 6500ms");
          err.name = "TimeoutError";
          throw err;
        }
        if (src === "dblp") throw new Error("ECONNRESET socket hang up");

        return {
          query: req.query,
          executedQueries: [req.query],
          sourcesQueried: [src],
          items: [
            makePaperItem({
              id: `${src}:oa-2024`,
              title: "Solid-State Electrolyte Machine Learning Potential",
              doi: "10.1038/s41563-024-01999-1",
              year: 2024,
              isOpenAccess: true,
              openAccessPdfUrl: "https://www.nature.com/articles/s41563-024-01999-1.pdf",
              citationCount: 25,
              matchedSources: [src],
              relevanceScore: 70,
            }),
            makePaperItem({
              id: `${src}:closed-2024`,
              title: "Closed-Access Paywalled Electrolyte Study",
              doi: `10.1016/closed.${src}`,
              year: 2024,
              isOpenAccess: false,
              matchedSources: [src],
              relevanceScore: 80,
            }),
            makePaperItem({
              id: `${src}:old-2018`,
              title: "Legacy 2018 OA Electrolyte Paper",
              doi: `10.1039/old.${src}`,
              year: 2018,
              isOpenAccess: true,
              matchedSources: [src],
              relevanceScore: 75,
            }),
          ],
          traces: [{ source: src, query: req.query, status: "ok", count: 3, durationMs: 12 }],
          totalRawHits: 3,
          deduplicatedCount: 3,
          openAccessCount: 2,
          durationMs: 12,
        };
      }),
    };

    const res = await runProgressivePublicPaperLookup(
      {
        query: "固态电解质机器学习势",
        openAccessOnly: true,
        yearFrom: 2022,
        yearTo: 2025,
        limit: 5,
      },
      { literature: mockLiterature, onProgress: (snap) => snapshots.push(snap) },
    );

    expect(res.sourcesQueried).toHaveLength(PUBLIC_ACADEMIC_SOURCES.length);
    expect(snapshots).toHaveLength(PUBLIC_ACADEMIC_SOURCES.length);
    expect(snapshots[snapshots.length - 1]?.isComplete).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.doi).toBe("10.1038/s41563-024-01999-1");
    expect(res.items[0]?.matchedSources).toHaveLength(4);

    const traceBySource = new Map(res.traces.map((t) => [t.source, t]));
    expect(traceBySource.get("semanticscholar")?.status).toBe("rate_limited");
    expect(traceBySource.get("europepmc")?.status).toBe("timeout");
    expect(traceBySource.get("dblp")?.status).toBe("error");
    expect(traceBySource.get("openalex")?.status).toBe("ok");
  });

  it("stops emitting onProgress updates immediately when shouldAbort becomes true", async () => {
    let aborted = false;
    const snapshots: ProgressiveLookupProgressSnapshot[] = [];

    const mockLiterature: PublicLiteratureCapableAPI = {
      publicLookup: vi.fn(async (req: PublicPaperLookupRequest): Promise<PublicPaperLookupResponse> => {
        const src: PublicAcademicSourceID = req.sources?.[0] ?? "arxiv";
        await delay(src === "arxiv" ? 8 : 65);
        return {
          query: req.query,
          executedQueries: [req.query],
          sourcesQueried: [src],
          items: [
            makePaperItem({
              id: `${src}:1`,
              title: `Paper from ${src}`,
              year: 2024,
              isOpenAccess: true,
              matchedSources: [src],
            }),
          ],
          traces: [{ source: src, query: req.query, status: "ok", count: 1, durationMs: 8 }],
          totalRawHits: 1,
          deduplicatedCount: 1,
          openAccessCount: 1,
          durationMs: 8,
        };
      }),
    };

    const finalRes = await runProgressivePublicPaperLookup(
      { query: "CO2RR electrocatalytic reduction", sources: ["arxiv", "openalex", "crossref"] },
      {
        literature: mockLiterature,
        shouldAbort: () => aborted,
        onProgress: (snap) => {
          snapshots.push(snap);
          aborted = true;
        },
      },
    );

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.completedSources).toEqual(["arxiv"]);
    expect(finalRes.items).toHaveLength(1);
    expect(finalRes.items[0]?.matchedSources).toEqual(["arxiv"]);

    const neverCalledLookup = vi.fn();
    const preAbortedRes = await runProgressivePublicPaperLookup(
      { query: "HMF oxidation" },
      { literature: { publicLookup: neverCalledLookup }, shouldAbort: () => true },
    );
    expect(neverCalledLookup).not.toHaveBeenCalled();
    expect(preAbortedRes.items).toHaveLength(0);
  });
});
