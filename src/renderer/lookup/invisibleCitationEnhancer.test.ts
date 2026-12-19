import { describe, expect, it } from "vitest";
import {
  parseRawBibliographyInput,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import { parseBibtex } from "../../shared/literature/intel/bibliographyPreprintUpgrader";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import {
  buildEnhancedCitationOutput,
  buildEnhancedEndNoteTaggedOutput,
  formatSingleEnhancedLookupCitation,
} from "./invisibleCitationEnhancer";
import type { InlineCitationPolishOptions } from "./lookupViewTypes";
import type { PaperComparisonRow } from "./paperLookupEngine";

function makeRow(overrides: Partial<PaperComparisonRow> & { paperId: string; title: string }): PaperComparisonRow {
  const authors = overrides.authors ?? ["Wei Zhang", "Lin Chen"];
  return {
    paperId: overrides.paperId,
    title: overrides.title,
    authors,
    authorsLabel: overrides.authorsLabel ?? authors.join(", "),
    year: overrides.year ?? 2024,
    journal: overrides.journal,
    doi: overrides.doi,
    url: overrides.url,
    volume: overrides.volume,
    issue: overrides.issue,
    pages: overrides.pages,
    keyConcepts: overrides.keyConcepts ?? [],
    detectedMetrics: overrides.detectedMetrics ?? [],
    detectedMetricItems: overrides.detectedMetricItems ?? [],
    coreSummary: overrides.coreSummary ?? "测试摘要",
    bookmarkPages: overrides.bookmarkPages ?? [],
    bookmarksAndNotes: overrides.bookmarksAndNotes ?? "",
    indexedPageCount: overrides.indexedPageCount ?? 0,
    sourceType: overrides.sourceType ?? "public-lookup",
    ...(overrides.isRetracted !== undefined ? { isRetracted: overrides.isRetracted } : {}),
  };
}

function makePoolItem(
  overrides: Partial<PublicLookupPaperItem> & { id: string; title: string },
): PublicLookupPaperItem {
  return {
    id: overrides.id,
    title: overrides.title,
    authors: overrides.authors ?? ["Wei Zhang", "Lin Chen"],
    year: overrides.year ?? 2024,
    journal: overrides.journal,
    issn: overrides.issn,
    volume: overrides.volume,
    issue: overrides.issue,
    pages: overrides.pages,
    doi: overrides.doi,
    arxivId: overrides.arxivId,
    url: overrides.url,
    isOpenAccess: overrides.isOpenAccess ?? true,
    isPreprint: overrides.isPreprint,
    isRetracted: overrides.isRetracted,
    citationCount: overrides.citationCount ?? 18,
    fullTextSnippets: overrides.fullTextSnippets ?? [],
    matchedSources: overrides.matchedSources ?? ["openalex", "crossref"],
    matchedQueries: overrides.matchedQueries ?? ["test"],
    relevanceScore: overrides.relevanceScore ?? 92,
  };
}

const ALL_OFF: InlineCitationPolishOptions = {
  autoUpgradePreprints: false,
  useIso4Abbrev: false,
  cleanLatexAndFormulas: false,
};

const ALL_ON: InlineCitationPolishOptions = {
  autoUpgradePreprints: true,
  useIso4Abbrev: true,
  cleanLatexAndFormulas: true,
};

describe("buildEnhancedCitationOutput — Invisible Citation Enhancer", () => {
  it("returns empty output and empty summaryBadgeText when rows is empty", () => {
    const res = buildEnhancedCitationOutput({
      rows: [],
      style: "gbt7714",
      options: ALL_ON,
    });
    expect(res).toEqual({
      formattedText: "",
      perRowCitations: [],
      upgradedPreprintsCount: 0,
      iso4NormalizedCount: 0,
      latexCleanedCount: 0,
      summaryBadgeText: "",
    });
  });

  describe("Preprint-to-Journal Auto-Upgrade", () => {
    it("upgrades arXiv and ChemRxiv preprints to verified Nat. Commun. and ACS Catal. counterparts", () => {
      const arxivRow = makeRow({
        paperId: "pub:arxiv-2401",
        title:
          "Machine Learning Interatomic Potentials for Solid-State Li-Ion Electrolytes",
        authors: ["Zhang, Wei", "Wang, Hao"],
        year: 2023,
        journal: "arXiv",
        doi: "10.48550/arXiv.2311.04567",
        url: "https://arxiv.org/abs/2311.04567",
      });

      const chemrxivRow = makeRow({
        paperId: "pub:chemrxiv-2402",
        title:
          "Selective Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran over Au-Pd/TiO2 Catalysts",
        authors: ["Johannes Müller", "Anna Schmidt"],
        year: 2024,
        journal: "ChemRxiv",
        doi: "10.26434/chemrxiv-2024-hmfdff",
        url: "https://chemrxiv.org/engage/chemrxiv/article-details/hmfdff",
      });

      const candidatePool: PublicLookupPaperItem[] = [
        makePoolItem({
          id: "oa-natcomm",
          title:
            "Machine learning interatomic potentials for solid-state Li-ion electrolytes",
          authors: ["Wei Zhang", "Hao Wang"],
          year: 2024,
          journal: "Nature Communications",
          volume: "15",
          issue: "1",
          pages: "4128",
          doi: "10.1038/s41467-024-48412-8",
          arxivId: "2311.04567",
        }),
        makePoolItem({
          id: "cr-acscatal",
          title:
            "Selective Aerobic Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran over Bimetallic Au-Pd/TiO2 Catalysts",
          authors: ["Müller, J.", "Schmidt, A."],
          year: 2024,
          journal: "ACS Catalysis",
          volume: "14",
          issue: "9",
          pages: "6810-6822",
          doi: "10.1021/acscatal.4c01588",
        }),
      ];

      const res = buildEnhancedCitationOutput({
        rows: [arxivRow, chemrxivRow],
        style: "acs",
        options: {
          autoUpgradePreprints: true,
          useIso4Abbrev: true,
          cleanLatexAndFormulas: false,
        },
        candidatePool,
      });

      expect(res.upgradedPreprintsCount).toBe(2);
      expect(res.iso4NormalizedCount).toBe(2);
      expect(res.perRowCitations).toHaveLength(2);

      expect(res.perRowCitations[0]).toContain("Nat. Commun.");
      expect(res.perRowCitations[0]).toContain("2024, 15 (1), 4128");
      expect(res.perRowCitations[0]).toContain("10.1038/s41467-024-48412-8");
      expect(res.perRowCitations[0]).not.toContain("10.48550/arXiv");

      expect(res.perRowCitations[1]).toContain("ACS Catal.");
      expect(res.perRowCitations[1]).toContain("2024, 14 (9), 6810-6822");
      expect(res.perRowCitations[1]).toContain("10.1021/acscatal.4c01588");
      expect(res.perRowCitations[1]).not.toContain("10.26434/chemrxiv");

      expect(res.summaryBadgeText).toBe("已自动升级 2 篇预印本 · ISO-4 缩写 2 条");
    });

    it("upgrades a preprint row using a verified peer-reviewed sibling inside rows even when candidatePool is omitted", () => {
      const ssrnPreprint = makeRow({
        paperId: "ssrn-1",
        title: "Bayesian Multi-Objective Optimization of Suzuki-Miyaura Cross-Coupling",
        authors: ["ZHANG W", "CHEN L"],
        year: 2023,
        journal: "SSRN",
        doi: "10.2139/ssrn.4567890",
      });
      const publishedSibling = makeRow({
        paperId: "pub-sib-1",
        title: "Bayesian Multi-Objective Optimization of Suzuki-Miyaura Cross-Coupling",
        authors: ["Wei Zhang", "Lin Chen"],
        year: 2024,
        journal: "Nature Communications",
        volume: "15",
        pages: "2201",
        doi: "10.1038/s41467-024-22010-1",
      });

      const res = buildEnhancedCitationOutput({
        rows: [ssrnPreprint, publishedSibling],
        style: "apa",
        options: {
          autoUpgradePreprints: true,
          useIso4Abbrev: true,
          cleanLatexAndFormulas: true,
        },
      });

      expect(res.upgradedPreprintsCount).toBe(1);
      expect(res.iso4NormalizedCount).toBe(2);
      expect(res.perRowCitations[0]).toContain("Nat. Commun.");
      expect(res.perRowCitations[0]).toContain("10.1038/s41467-024-22010-1");
    });

    it("never falsely upgrades non-matching topics, conflicting Part I/II series, different first authors, or retracted candidates", () => {
      const preprintHmf = makeRow({
        paperId: "pre-1",
        title:
          "Selective Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran over Au/TiO2",
        authors: ["Wei Zhang", "Lin Chen"],
        year: 2024,
        journal: "ChemRxiv",
        doi: "10.26434/chemrxiv-2024-aaaaa",
      });

      const preprintPartI = makeRow({
        paperId: "pre-2",
        title:
          "Photoredox Ketyl Radical Coupling of Benzophenone Derivatives: Part I",
        authors: ["Wei Zhang"],
        year: 2024,
        journal: "arXiv preprint",
        doi: "10.48550/arXiv.2403.11111",
      });

      const preprintBiorxiv = makeRow({
        paperId: "pre-3",
        title:
          "Deep Graph Neural Networks for Enzyme Active-Site Pocket Prediction",
        authors: ["Alicenson, Clara"],
        year: 2024,
        journal: "bioRxiv",
        doi: "10.1101/2024.02.10.579001",
      });

      const candidatePool: PublicLookupPaperItem[] = [
        // Same first author, related topic, but different product/catalyst (FDCA & Pt/CeO2 -> similarity < 0.86)
        makePoolItem({
          id: "wrong-topic",
          title:
            "Selective Oxidation of 5-Hydroxymethylfurfural to 2,5-Furandicarboxylic Acid over Pt/CeO2",
          authors: ["Wei Zhang", "Lin Chen"],
          year: 2024,
          journal: "ACS Catalysis",
          doi: "10.1021/acscatal.4c09991",
        }),
        // Same first author, nearly identical words EXCEPT Part II vs Part I
        makePoolItem({
          id: "wrong-part",
          title:
            "Photoredox Ketyl Radical Coupling of Benzophenone Derivatives: Part II",
          authors: ["Wei Zhang"],
          year: 2024,
          journal: "Journal of the American Chemical Society",
          doi: "10.1021/jacs.4c09992",
        }),
        // Identical title to preprintBiorxiv, but DIFFERENT first-author surname!
        makePoolItem({
          id: "wrong-author",
          title:
            "Deep Graph Neural Networks for Enzyme Active-Site Pocket Prediction",
          authors: ["Robertson, David"],
          year: 2024,
          journal: "Nature Machine Intelligence",
          doi: "10.1038/s42256-024-00888-1",
        }),
        // Identical title & author to preprintHmf, but RETRACTED
        makePoolItem({
          id: "retracted-cand",
          title:
            "Selective Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran over Au/TiO2",
          authors: ["Wei Zhang", "Lin Chen"],
          year: 2024,
          journal: "ACS Catalysis",
          doi: "10.1021/acscatal.4c00000",
          isRetracted: true,
        }),
        // Another preprint entry (not a formal peer-reviewed journal)
        makePoolItem({
          id: "still-preprint",
          title:
            "Selective Oxidation of 5-Hydroxymethylfurfural to 2,5-Diformylfuran over Au/TiO2",
          authors: ["Wei Zhang", "Lin Chen"],
          year: 2024,
          journal: "arXiv",
          doi: "10.48550/arXiv.2401.99999",
          isPreprint: true,
        }),
      ];

      const res = buildEnhancedCitationOutput({
        rows: [preprintHmf, preprintPartI, preprintBiorxiv],
        style: "gbt7714",
        options: ALL_ON,
        candidatePool,
      });

      expect(res.upgradedPreprintsCount).toBe(0);
      expect(res.perRowCitations[0]).toContain("10.26434/chemrxiv-2024-aaaaa");
      expect(res.perRowCitations[1]).toContain("10.48550/arXiv.2403.11111");
      expect(res.perRowCitations[2]).toContain("10.1101/2024.02.10.579001");
      expect(res.summaryBadgeText).toBe("真源题录已校验");
    });
  });

  describe("ISO-4 Journal Abbreviation across all 6 Citation Styles", () => {
    const sampleRows: PaperComparisonRow[] = [
      makeRow({
        paperId: "p-jacs",
        title: "Photocatalytic Pinacol Coupling",
        authors: ["Wei Zhang"],
        year: 2024,
        journal: "Journal of the American Chemical Society",
        volume: "146",
        issue: "12",
        pages: "8100-8108",
        doi: "10.1021/jacs.4c01111",
      }),
      makeRow({
        paperId: "p-angew",
        title: "Asymmetric Hydrogenation of Ketones",
        authors: ["Lin Chen"],
        year: 2023,
        journal: "Angewandte Chemie International Edition",
        volume: "62",
        issue: "40",
        pages: "e202309876",
        doi: "10.1002/anie.202309876",
      }),
      makeRow({
        paperId: "p-nature",
        title: "Single-Atom Catalysis on Oxide Supports",
        authors: ["Hao Wang"],
        year: 2024,
        journal: "Nature",
        volume: "628",
        pages: "310-316",
        doi: "10.1038/s41586-024-07123-4",
      }),
    ];

    const styles: readonly CitationStyle[] = [
      "gbt7714",
      "acs",
      "apa",
      "bibtex",
      "ris",
      "csljson",
    ];

    it.each(styles)(
      "abbreviates multi-word journals to ISO-4 in %s style while leaving single-word 'Nature' untouched",
      (style) => {
        const res = buildEnhancedCitationOutput({
          rows: sampleRows,
          style,
          options: {
            autoUpgradePreprints: false,
            useIso4Abbrev: true,
            cleanLatexAndFormulas: false,
          },
        });

        // JACS + Angew changed (2), Nature unchanged (0)
        expect(res.iso4NormalizedCount).toBe(2);
        expect(res.summaryBadgeText).toBe("ISO-4 缩写 2 条");
        expect(res.formattedText).toContain("J. Am. Chem. Soc.");
        expect(res.formattedText).toContain("Angew. Chem. Int. Ed.");
        expect(res.formattedText).not.toContain(
          "Journal of the American Chemical Society",
        );
        expect(res.formattedText).not.toContain(
          "Angewandte Chemie International Edition",
        );

        if (style === "csljson") {
          const parsed = JSON.parse(res.formattedText) as Array<{
            "container-title"?: string;
          }>;
          expect(parsed).toHaveLength(3);
          expect(parsed[0]?.["container-title"]).toBe("J. Am. Chem. Soc.");
          expect(parsed[1]?.["container-title"]).toBe("Angew. Chem. Int. Ed.");
          expect(parsed[2]?.["container-title"]).toBe("Nature");
        }
      },
    );
  });

  describe("JATS / HTML / LaTeX / Chemical Formula Cleanup", () => {
    const noisyRow = makeRow({
      paperId: "noisy-1",
      title:
        "Selective Oxidation of <scp>HMF</scp> to {DFF} over <i>in situ</i> Au-Pd/TiO<sub>2</sub> &amp; \\ce{CO2} Reduction via NMR and DFT",
      authors: ["Johannes M{\\\"u}ller", "Åse S{\\o}rensen"],
      year: 2024,
      journal: "ACS Sustainable Chemistry &amp; Engineering",
      volume: "12",
      issue: "4",
      pages: "1450-1462",
      doi: "10.1021/acssuschemeng.4c00555",
    });

    it("converts JATS tags, HTML entities, LaTeX diacritics, and mhchem formulas to clean NFC Unicode in GB/T 7714", () => {
      const res = buildEnhancedCitationOutput({
        rows: [noisyRow],
        style: "gbt7714",
        options: {
          autoUpgradePreprints: false,
          useIso4Abbrev: true,
          cleanLatexAndFormulas: true,
        },
      });

      expect(res.latexCleanedCount).toBe(1);
      expect(res.iso4NormalizedCount).toBe(1);
      expect(res.formattedText).toContain("MÜLLER J");
      expect(res.formattedText).toContain("SØRENSEN Å");
      expect(res.formattedText).toContain(
        "Selective Oxidation of HMF to DFF over in situ Au-Pd/TiO₂ & CO₂ Reduction via NMR and DFT",
      );
      expect(res.formattedText).toContain("ACS Sustainable Chem. Eng.");
      expect(res.formattedText).not.toMatch(/<\/?(?:i|sub|sup|scp)>/i);
      expect(res.formattedText).not.toContain("&amp;");
      expect(res.formattedText).not.toContain("\\ce");
      expect(res.summaryBadgeText).toBe("ISO-4 缩写 1 条 · 化学式/LaTeX 净化 1 处");
    });

    it("produces 100% valid BibTeX with protected {HMF}/{DFF}/{TiO2}/{CO2}/{NMR}/{DFT}, proper LaTeX diacritics, untouched DOI/URL, and ZERO \\{ mangling", () => {
      const res = buildEnhancedCitationOutput({
        rows: [noisyRow],
        style: "bibtex",
        options: {
          autoUpgradePreprints: false,
          useIso4Abbrev: true,
          cleanLatexAndFormulas: true,
        },
      });

      expect(res.latexCleanedCount).toBe(1);
      expect(res.iso4NormalizedCount).toBe(1);

      const bib = res.formattedText;
      // Zero escaped brace artifacts `\{` or `\}` or double-braces `{{HMF}}`
      expect(bib).not.toContain("\\{");
      expect(bib).not.toContain("\\}");
      expect(bib).not.toContain("{{");
      expect(bib).not.toMatch(/<\/?(?:i|sub|sup|scp)>/i);
      expect(bib).not.toContain("&amp;");

      // Protected chemical formulas & uppercase acronyms inside BibTeX title
      expect(bib).toContain("{HMF}");
      expect(bib).toContain("{DFF}");
      expect(bib).toContain("{TiO2}");
      expect(bib).toContain("{CO2}");
      expect(bib).toContain("{NMR}");
      expect(bib).toContain("{DFT}");
      expect(bib).toContain("\\&");

      // Safe BibTeX author diacritics
      expect(bib).toContain('M{\\"u}ller, Johannes');
      expect(bib).toContain("S{\\o}rensen, {\\AA}se");

      // ISO-4 journal & untouched DOI/URL
      expect(bib).toContain("journal = {ACS Sustainable Chem. Eng.}");
      expect(bib).toContain("doi = {10.1021/acssuschemeng.4c00555}");
      expect(bib).toContain(
        "url = {https://doi.org/10.1021/acssuschemeng.4c00555}",
      );

      // Parse back via full balanced-brace BibTeX parser & raw bibliography parser
      const parsedEntries = parseBibtex(bib);
      expect(parsedEntries).toHaveLength(1);
      expect(parsedEntries[0]?.doi).toBe("10.1021/acssuschemeng.4c00555");
      expect(parsedEntries[0]?.journal).toBe("ACS Sustainable Chem. Eng.");
      expect(parsedEntries[0]?.authors).toHaveLength(2);

      const rawCandidates = parseRawBibliographyInput(bib);
      expect(rawCandidates).toHaveLength(1);
      expect(rawCandidates[0]?.parsedDoi).toBe("10.1021/acssuschemeng.4c00555");
    });
  });

  describe("Summary Badge Text & Zero-Mutation Clean Records", () => {
    it("displays '真源题录已校验' when no mutations occur on an already-clean peer-reviewed record", () => {
      const cleanRow = makeRow({
        paperId: "clean-1",
        title: "Introduction to Asymmetric Organocatalysis",
        authors: ["Benjamin List"],
        year: 2022,
        journal: "Nature",
        volume: "605",
        pages: "45-52",
        doi: "10.1038/s41586-022-04500-0",
      });

      const resGbt = buildEnhancedCitationOutput({
        rows: [cleanRow],
        style: "gbt7714",
        options: ALL_ON,
      });
      expect(resGbt.upgradedPreprintsCount).toBe(0);
      expect(resGbt.iso4NormalizedCount).toBe(0);
      expect(resGbt.latexCleanedCount).toBe(0);
      expect(resGbt.summaryBadgeText).toBe("真源题录已校验");

      const resBib = buildEnhancedCitationOutput({
        rows: [cleanRow],
        style: "bibtex",
        options: ALL_ON,
      });
      expect(resBib.latexCleanedCount).toBe(0);
      expect(resBib.summaryBadgeText).toBe("真源题录已校验");
    });

    it("combines all three active counts in summaryBadgeText when preprint upgrade, ISO-4, and LaTeX cleanup all fire", () => {
      const preprintWithLatex = makeRow({
        paperId: "combo-1",
        title: "Photocatalytic \\ce{CO2} Reduction over <i>g</i>-C<sub>3</sub>N<sub>4</sub>",
        authors: ["Wei Zhang"],
        year: 2024,
        journal: "ChemRxiv",
        doi: "10.26434/chemrxiv-2024-combo1",
      });
      const publishedInJacs = makePoolItem({
        id: "jacs-combo",
        title: "Photocatalytic CO2 Reduction over g-C3N4",
        authors: ["Zhang, Wei"],
        year: 2024,
        journal: "Journal of the American Chemical Society",
        volume: "146",
        issue: "20",
        pages: "13900-13910",
        doi: "10.1021/jacs.4c05555",
      });

      const res = buildEnhancedCitationOutput({
        rows: [preprintWithLatex],
        style: "gbt7714",
        options: ALL_ON,
        candidatePool: [publishedInJacs],
      });

      expect(res.upgradedPreprintsCount).toBe(1);
      expect(res.iso4NormalizedCount).toBe(1);
      expect(res.latexCleanedCount).toBe(1);
      expect(res.summaryBadgeText).toBe(
        "已自动升级 1 篇预印本 · ISO-4 缩写 1 条 · 化学式/LaTeX 净化 1 处",
      );
      expect(res.formattedText).toContain("J. Am. Chem. Soc.");
      expect(res.formattedText).toContain("CO₂");
      expect(res.formattedText).toContain("g-C₃N₄");
      expect(res.formattedText).toContain("10.1021/jacs.4c05555");

      // Also verify ALL_OFF preserves original raw metadata verbatim
      const rawRes = buildEnhancedCitationOutput({
        rows: [preprintWithLatex],
        style: "gbt7714",
        options: ALL_OFF,
        candidatePool: [publishedInJacs],
      });
      expect(rawRes.upgradedPreprintsCount).toBe(0);
      expect(rawRes.iso4NormalizedCount).toBe(0);
      expect(rawRes.latexCleanedCount).toBe(0);
      expect(rawRes.formattedText).toContain("ChemRxiv");
      expect(rawRes.formattedText).toContain("10.26434/chemrxiv-2024-combo1");
    });
  });

  describe("formatSingleEnhancedLookupCitation — Unified Stage ① 1-Click Copy", () => {
    it("upgrades an arXiv card to its peer-reviewed journal citation with ISO-4, LaTeX cleanup, and BibTeX -- pages", () => {
      const arxivCard = makePoolItem({
        id: "arxiv-2311.04567",
        title:
          "Machine Learning Interatomic Potentials for \\ce{Li6PS5Cl} Solid-State Electrolytes",
        authors: ["Johannes M{\\\"u}ller", "Wei Zhang"],
        year: 2023,
        journal: undefined,
        doi: undefined,
        arxivId: "2311.04567v2",
        url: "https://arxiv.org/abs/2311.04567v2",
        isPreprint: true,
      });

      const publishedCounterpart = makePoolItem({
        id: "oa-acs-energy",
        title:
          "Machine learning interatomic potentials for Li6PS5Cl solid-state electrolytes",
        authors: ["Müller, Johannes", "Zhang, Wei"],
        year: 2024,
        journal: "ACS Energy Letters",
        volume: "9",
        issue: "4",
        pages: "1234-1242",
        doi: "10.1021/acsenergylett.4c00321",
        arxivId: "2311.04567",
      });

      const candidatePool = [arxivCard, publishedCounterpart];

      const gbtCopy = formatSingleEnhancedLookupCitation({
        item: arxivCard,
        style: "gbt7714",
        index: 3,
        options: ALL_ON,
        candidatePool,
      });
      expect(gbtCopy).toContain("[3] MÜLLER J, ZHANG W.");
      expect(gbtCopy).toContain("Li₆PS₅Cl");
      expect(gbtCopy).toContain("ACS Energy Lett., 2024, 9(4): 1234-1242.");
      expect(gbtCopy).toContain("DOI:10.1021/acsenergylett.4c00321.");
      expect(gbtCopy).not.toContain("arxiv.org");

      const bibCopy = formatSingleEnhancedLookupCitation({
        item: arxivCard,
        style: "bibtex",
        options: ALL_ON,
        candidatePool,
      });
      expect(bibCopy).toContain("{Li6PS5Cl}");
      expect(bibCopy).toContain('M{\\"u}ller, Johannes');
      expect(bibCopy).toContain("journal = {ACS Energy Lett.}");
      expect(bibCopy).toContain("pages = {1234--1242}");
      expect(bibCopy).toContain("doi = {10.1021/acsenergylett.4c00321}");

      const rawCopy = formatSingleEnhancedLookupCitation({
        item: arxivCard,
        style: "apa",
        options: ALL_OFF,
        candidatePool,
      });
      expect(rawCopy).toContain("https://arxiv.org/abs/2311.04567v2");
      expect(rawCopy).not.toContain("10.1021/acsenergylett.4c00321");
    });
  });

  describe("buildEnhancedEndNoteTaggedOutput — Stage ④ EndNote (.enw) Export", () => {
    it("exports enhanced EndNote .enw batch with preprint upgrade, ISO-4 journals, clean Unicode, and zero fabricated fields", () => {
      expect(
        buildEnhancedEndNoteTaggedOutput({ rows: [], options: ALL_ON }),
      ).toBe("");

      const arxivRow = makeRow({
        paperId: "enw-arxiv-1",
        title: "Selective \\ce{CO2} Hydrogenation over <i>in situ</i> Pt/CeO<sub>2</sub>",
        authors: ["Johannes M{\\\"u}ller", "Åse S{\\o}rensen"],
        year: 2023,
        journal: "arXiv",
        doi: "10.48550/arXiv.2310.09999",
      });

      const sparseRow = makeRow({
        paperId: "enw-sparse-2",
        title: "Unpublished Catalyst Screening Note",
        authors: ["王明"],
        year: 2025,
        journal: undefined,
        doi: undefined,
        url: undefined,
      });

      const candidatePool: PublicLookupPaperItem[] = [
        makePoolItem({
          id: "pub-jacs-enw",
          title: "Selective CO2 Hydrogenation over in situ Pt/CeO2",
          authors: ["Müller, Johannes", "Sørensen, Åse"],
          year: 2024,
          journal: "Journal of the American Chemical Society",
          volume: "146",
          issue: "18",
          pages: "12340-12349",
          doi: "10.1021/jacs.4c08888",
          arxivId: "2310.09999",
        }),
      ];

      const enw = buildEnhancedEndNoteTaggedOutput({
        rows: [arxivRow, sparseRow],
        options: ALL_ON,
        candidatePool,
      });

      const blocks = enw.split("\n\n");
      expect(blocks).toHaveLength(2);
      expect(blocks[0]).toBe(
        [
          "%0 Journal Article",
          "%T Selective CO₂ Hydrogenation over in situ Pt/CeO₂",
          "%A Müller, Johannes",
          "%A Sørensen, Åse",
          "%J J. Am. Chem. Soc.",
          "%D 2024",
          "%V 146",
          "%N 18",
          "%P 12340-12349",
          "%R 10.1021/jacs.4c08888",
          "%U https://doi.org/10.1021/jacs.4c08888",
        ].join("\n"),
      );
      expect(blocks[1]).toBe(
        [
          "%0 Generic",
          "%T Unpublished Catalyst Screening Note",
          "%A 王明",
          "%D 2025",
        ].join("\n"),
      );
      expect(blocks[1]).not.toMatch(/^%(?:J|V|N|P|R|U)\b/m);
    });
  });
});
