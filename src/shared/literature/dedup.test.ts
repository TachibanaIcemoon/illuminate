import { describe, expect, it } from "vitest";
import {
  buildRealCitationGraph,
  deduplicateSearchRecords,
  extractDoiQuery,
  mergeLiteratureRecords,
  normalizeDoi,
  normalizeRawPaperSearchRecord,
} from "./dedup.js";
import type { LiteratureCitationResponse } from "./types.js";

describe("shared literature deduplication, normalization, and citation graph", () => {
  it("normalizes DOIs across URL prefixes, schemes, casing, and trailing punctuation", () => {
    expect(normalizeDoi("  https://doi.org/10.1038/s41586-023-06792-0. ")).toBe(
      "10.1038/s41586-023-06792-0",
    );
    expect(normalizeDoi("http://dx.doi.org/10.1021/JACS.4C01234);")).toBe(
      "10.1021/jacs.4c01234",
    );
    expect(normalizeDoi("DOI: 10.1002/(SICI)1521-3773(19990802)38:15")).toBe(
      "10.1002/(sici)1521-3773(19990802)38:15",
    );
    expect(normalizeDoi("")).toBe("");
    expect(normalizeDoi(undefined)).toBe("");
  });

  it("detects single-DOI search queries without matching general multi-word queries", () => {
    expect(extractDoiQuery("10.1038/s41586-023-06792-0")).toBe("10.1038/s41586-023-06792-0");
    expect(extractDoiQuery("https://doi.org/10.1126/science.adg9232.")).toBe(
      "10.1126/science.adg9232",
    );
    expect(extractDoiQuery("doi:10.1021/acscatal.3c05012")).toBe("10.1021/acscatal.3c05012");
    expect(extractDoiQuery("photocatalytic CO2 reduction 10.1038/s41586-023-06792-0")).toBeUndefined();
    expect(extractDoiQuery("autonomous Bayesian optimization")).toBeUndefined();
  });

  it("parses both snake_case PaperSearch dicts and camelCase records into clean UnifiedLiteratureRecords", () => {
    const snakeRecord = normalizeRawPaperSearchRecord({
      paper_id: "W4389123456",
      title: "<jats:p>Autonomous <i>photoredox</i> catalysis optimization</jats:p>",
      authors: "Alice Chen; Bob M. Li; Alice Chen",
      abstract: "<jats:title>Abstract</jats:title><jats:p>Closed-loop Bayesian optimization for CO<sub>2</sub> reduction.</jats:p>",
      doi: "https://doi.org/10.1038/s41586-024-07123-4",
      published_date: "2024-03-18T00:00:00.000Z",
      pdf_url: "https://www.nature.com/articles/s41586-024-07123-4.pdf",
      url: "https://www.nature.com/articles/s41586-024-07123-4",
      source: "openalex",
      citation_count: 47,
      journal: "Nature",
      keywords: "photocatalysis; Bayesian optimization",
      extra: JSON.stringify({ pmcid: "10987654", pmid: "PMID: 38491234" }),
    });

    expect(snakeRecord.doi).toBe("10.1038/s41586-024-07123-4");
    expect(snakeRecord.title).toBe("Autonomous photoredox catalysis optimization");
    expect(snakeRecord.abstract).toBe("Closed-loop Bayesian optimization for CO2 reduction.");
    expect(snakeRecord.authors).toEqual(["Alice Chen", "Bob M. Li"]);
    expect(snakeRecord.year).toBe(2024);
    expect(snakeRecord.citationCount).toBe(47);
    expect(snakeRecord.pmcid).toBe("PMC10987654");
    expect(snakeRecord.pmid).toBe("38491234");
    expect(snakeRecord.sources).toEqual(["openalex"]);
    expect(snakeRecord.keywords).toEqual(["photocatalysis", "Bayesian optimization"]);

    const camelRecord = normalizeRawPaperSearchRecord(
      {
        paperId: "S2-998877",
        title: "High-throughput flow photochemistry",
        authors: [{ name: "Clara Wang" }, { name: "David Zhao" }],
        venue: "Nature Synthesis",
        year: 2025,
        citationCount: 19,
      },
      "semantic_scholar",
    );

    expect(camelRecord.paperId).toBe("S2-998877");
    expect(camelRecord.journal).toBe("Nature Synthesis");
    expect(camelRecord.authors).toEqual(["Clara Wang", "David Zhao"]);
    expect(camelRecord.year).toBe(2025);
    expect(camelRecord.citationCount).toBe(19);
    expect(camelRecord.sources).toEqual(["semantic_scholar"]);
  });

  it("merges multi-source records while preserving local PDFs, SI attachments, Preview IDs, longest abstract, and max citations", () => {
    const crossref = normalizeRawPaperSearchRecord({
      paper_id: "10.1038/s41557-023-01234-5",
      doi: "10.1038/s41557-023-01234-5",
      title: "Automated microdroplet photoreaction screening",
      authors: "Y. Liu; H. Zhang",
      journal: "Nat. Chem.",
      year: 2023,
      abstract: "Short summary.",
      citation_count: 12,
      source: "crossref",
    });
    crossref.pdfPath = "D:/Downloads/PaperSearch/main.pdf";
    crossref.downloadStatus = "downloaded";
    crossref.previewPaperId = "11111111-1111-4111-8111-111111111111";
    crossref.previewSupplementPaperIds = ["22222222-2222-4222-8222-222222222222"];
    crossref.supplements = [
      {
        id: "si-1",
        label: "Supplementary Information",
        filename: "41557_2023_1234_MOESM1_ESM.pdf",
        path: "D:/Downloads/PaperSearch/supplements/41557_2023_1234_MOESM1_ESM.pdf",
        status: "saved",
        source: "oa-pmc-springer",
        previewPaperId: "22222222-2222-4222-8222-222222222222",
      },
    ];
    crossref.verified = {
      doiVerified: true,
      verifiedAt: "2026-12-09T00:00:00.000Z",
      verifiedSources: ["crossref"],
    };

    const openalex = normalizeRawPaperSearchRecord({
      paper_id: "W999888777",
      doi: "https://doi.org/10.1038/S41557-023-01234-5",
      title: "Automated microdroplet photoreaction screening",
      authors: "Yifan Liu; Haoran Zhang",
      journal: "Nature Chemistry",
      year: 2023,
      abstract:
        "Comprehensive abstract detailing automated microdroplet photoreaction screening with inline HPLC quantification.",
      citation_count: 39,
      pdf_url: "https://europepmc.org/articles/PMC1000001?pdf=render",
      source: "openalex",
      extra: { pmcid: "PMC1000001" },
    });

    const merged = mergeLiteratureRecords(crossref, openalex, "2026-12-09T08:00:00.000Z");
    expect(merged.id).toBe(crossref.id);
    expect(merged.sources).toEqual(["crossref", "openalex"]);
    expect(merged.abstract).toContain("Comprehensive abstract detailing");
    expect(merged.citationCount).toBe(39);
    expect(merged.authors).toEqual(["Yifan Liu", "Haoran Zhang"]);
    expect(merged.journal).toBe("Nature Chemistry");
    expect(merged.pmcid).toBe("PMC1000001");
    expect(merged.pdfPath).toBe("D:/Downloads/PaperSearch/main.pdf");
    expect(merged.downloadStatus).toBe("downloaded");
    expect(merged.previewPaperId).toBe("11111111-1111-4111-8111-111111111111");
    expect(merged.previewSupplementPaperIds).toEqual(["22222222-2222-4222-8222-222222222222"]);
    expect(merged.supplements).toHaveLength(1);
    expect(merged.verified?.doiVerified).toBe(true);
    expect(merged.verified?.doubtful).toBeUndefined();
  });

  it("flags verified.doubtful when two sources disagree on publication year by >2 years or return unrelated titles for the same DOI", () => {
    const recA = normalizeRawPaperSearchRecord({
      doi: "10.1016/j.jcat.2020.01.001",
      title: "Selective hydrogenation of CO2 over Cu/ZnO catalysts",
      authors: "M. Wang",
      year: 2019,
      source: "crossref",
    });
    const recB = normalizeRawPaperSearchRecord({
      doi: "10.1016/j.jcat.2020.01.001",
      title: "Transformer architectures for clinical speech recognition",
      authors: "K. Johnson",
      year: 2024,
      source: "core",
    });

    const merged = mergeLiteratureRecords(recA, recB);
    expect(merged.verified?.doubtful).toBe(true);
    expect(merged.verified?.note).toContain("年份差异超过 2 年");
    expect(merged.verified?.note).toContain("标题不一致");
  });

  it("deduplicates search records by DOI and by title + firstAuthor + year when DOI is absent", () => {
    const r1 = normalizeRawPaperSearchRecord({
      doi: "10.1021/jacs.3c00111",
      title: "Photochemical C-H functionalization in continuous flow",
      authors: "Lin Zhou; Mei Sun",
      year: 2023,
      citation_count: 15,
      source: "crossref",
    });
    const r2 = normalizeRawPaperSearchRecord({
      doi: "https://doi.org/10.1021/JACS.3C00111",
      title: "Photochemical C-H functionalization in continuous flow",
      authors: "Lin Zhou; Mei Sun",
      year: 2023,
      citation_count: 22,
      source: "pubmed",
    });
    const r3NoDoi = normalizeRawPaperSearchRecord({
      paper_id: "no-doi-1",
      title: "Machine-learning guided solvent selection for Suzuki coupling",
      authors: "Wei Guo; Jun Xu",
      year: 2022,
      abstract: "Short.",
      source: "dblp",
    });
    const r4NoDoi = normalizeRawPaperSearchRecord({
      paper_id: "no-doi-2",
      title: "Machine learning guided solvent selection for Suzuki coupling!",
      authors: "Guo, Wei; Xu, Jun",
      year: 2022,
      abstract: "Longer abstract describing machine-learning guided solvent selection.",
      source: "openaire",
    });

    const deduped = deduplicateSearchRecords([r1, r2, r3NoDoi, r4NoDoi]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].sources).toEqual(["crossref", "pubmed"]);
    expect(deduped[0].citationCount).toBe(22);
    expect(deduped[1].sources).toEqual(["dblp", "openaire"]);
    expect(deduped[1].abstract).toContain("Longer abstract");
  });

  it("builds a purely deterministic directed citation graph with zero fabricated nodes", () => {
    const response: LiteratureCitationResponse = {
      targetDoi: "10.1038/s41586-023-06792-0",
      targetTitle: "Autonomous chemical synthesis lab",
      queriedAt: "2026-12-09T07:00:00.000Z",
      references: {
        target: "DOI:10.1038/s41586-023-06792-0",
        relation: "references",
        provider: "crossref",
        total: 2,
        notes: [],
        papers: [
          {
            paperId: "ref-1",
            doi: "10.1126/science.aaa1111",
            title: "Foundational robotic synthesis",
            authors: ["A. Pioneer"],
            year: 2018,
            venue: "Science",
            citationCount: 520,
            referenceCount: 40,
            source: "crossref",
            number: 1,
          },
          {
            paperId: "self-dup",
            doi: "https://doi.org/10.1038/s41586-023-06792-0",
            title: "Autonomous chemical synthesis lab",
            authors: ["Self"],
            year: 2023,
            citationCount: 10,
            referenceCount: 30,
            source: "crossref",
          },
        ],
      },
      citations: {
        target: "DOI:10.1038/s41586-023-06792-0",
        relation: "citations",
        provider: "openalex",
        total: 1,
        citedByCount: 88,
        notes: [],
        papers: [
          {
            paperId: "cit-1",
            doi: "10.1038/s41557-025-09999-1",
            title: "Next-generation closed-loop photochemistry",
            authors: ["B. Builder"],
            year: 2025,
            venue: "Nature Chemistry",
            citationCount: 14,
            referenceCount: 55,
            source: "openalex",
          },
        ],
      },
    };

    const graph = buildRealCitationGraph(
      {
        doi: "10.1038/s41586-023-06792-0",
        title: "Autonomous chemical synthesis lab",
        year: 2023,
      },
      response,
    );

    expect(graph.centerId).toBe("doi:10.1038/s41586-023-06792-0");
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toEqual([
      {
        id: "reference:doi:10.1126/science.aaa1111->doi:10.1038/s41586-023-06792-0",
        from: "doi:10.1126/science.aaa1111",
        to: "doi:10.1038/s41586-023-06792-0",
        kind: "reference",
      },
      {
        id: "citing:doi:10.1038/s41557-025-09999-1->doi:10.1038/s41586-023-06792-0",
        from: "doi:10.1038/s41557-025-09999-1",
        to: "doi:10.1038/s41586-023-06792-0",
        kind: "citing",
      },
    ]);
  });
});
