import { describe, expect, it } from "vitest";
import {
  CITATION_STYLE_LABELS,
  buildCslJsonObject,
  buildPrismaLookupReviewMarkdown,
  cleanDoiString,
  formatAcademicCitation,
  formatAcademicCitationBatch,
  parseRawBibliographyInput,
  type CitationSourceInput,
  type CitationStyle,
} from "./citationFormatter.js";
import type { PublicSourceTraceEntry } from "./publicLookupTypes.js";

const ALL_STYLES: readonly CitationStyle[] = [
  "gbt7714",
  "acs",
  "apa",
  "bibtex",
  "ris",
  "csljson",
];

describe("citationFormatter & PRISMA lookup edge cases", () => {
  it("normalizes DOIs across URL prefixes, case variations, trailing punctuation, and adversarial inputs", () => {
    expect(cleanDoiString(undefined)).toBeUndefined();
    expect(cleanDoiString("")).toBeUndefined();
    expect(cleanDoiString("   \t\r\n  ")).toBeUndefined();
    expect(cleanDoiString("https://doi.org/")).toBeUndefined();
    expect(cleanDoiString("http://dx.doi.org/   ")).toBeUndefined();
    expect(cleanDoiString("DOI:   .,;)]>")).toBeUndefined();

    expect(
      cleanDoiString("  HTTPS://DX.DOI.ORG/10.1021/acscatal.4c01234.,;)]>  "),
    ).toBe("10.1021/acscatal.4c01234");
    expect(cleanDoiString("doi: 10.1038/s41557-024-01555-y).")).toBe(
      "10.1038/s41557-024-01555-y",
    );
    // Internal parentheses in Lancet / Elsevier SICI-style DOIs must stay intact
    expect(
      cleanDoiString("https://doi.org/10.1016/S0140-6736(23)02750-2);"),
    ).toBe("10.1016/S0140-6736(23)02750-2");
  });

  it("preserves Unicode chemical subscripts, superscripts, Greek symbols, and CJK/compound names across all 6 styles", () => {
    const catalysisPaper: CitationSourceInput = {
      id: "cat-mxene-2025",
      title:
        "Ti₃C₂Tₓ MXene-Supported Pt₁/CeO₂{111} Single-Atom Catalysts for CO₂ Hydrogenation (ΔG‡ = 0.42 eV)",
      authors: [
        "van der Waals, Johannes Diderik",
        "Jean-Pierre Moreau",
        "陈晓明",
        "Elena V. Petrova",
      ],
      journal: "Angew. Chem. Int. Ed.",
      year: 2025,
      volume: "64",
      issue: "12",
      pages: "1205–1218",
      doi: "https://dx.doi.org/10.1002/anie.202501234.",
    };

    expect(Object.keys(CITATION_STYLE_LABELS)).toEqual(ALL_STYLES);

    for (const style of ALL_STYLES) {
      const rendered = formatAcademicCitation(catalysisPaper, style, 7);
      expect(rendered).toContain("Ti₃C₂Tₓ");
      expect(rendered).toContain("Pt₁/CeO₂");
      expect(rendered).toContain("CO₂");
      expect(rendered).toContain("ΔG‡ = 0.42 eV");
      expect(rendered).toContain("10.1002/anie.202501234");
      expect(rendered).not.toContain("dx.doi.org");
    }

    // GB/T 7714: >3 authors containing a CJK co-author selects "等", uppercases compound surname
    const gbt = formatAcademicCitation(catalysisPaper, "gbt7714", 7);
    expect(gbt).toContain("[7] VAN DER WAALS J D, MOREAU J P, 陈晓明, 等.");
    expect(gbt).toContain("[J/OL]. Angew. Chem. Int. Ed., 2025, 64(12): 1205–1218.");
    expect(gbt).toContain("DOI:10.1002/anie.202501234.");

    // ACS: preserves lowercase particle in surname, splits hyphenated given name into "J. P."
    const acs = formatAcademicCitation(catalysisPaper, "acs");
    expect(acs).toContain(
      "van der Waals, J. D.; Moreau, J. P.; 陈晓明; Petrova, E. V.",
    );
    expect(acs).toContain("Angew. Chem. Int. Ed., 2025, 64 (12), 1205–1218.");

    // APA: ampersand before final author + canonical https://doi.org/ link
    const apa = formatAcademicCitation(catalysisPaper, "apa");
    expect(apa).toContain(
      "van der Waals, J. D., Moreau, J. P., 陈晓明, & Petrova, E. V. (2025).",
    );
    expect(apa).toContain("https://doi.org/10.1002/anie.202501234");

    // BibTeX: skips <3-char "ti" token in Ti₃C₂Tₓ to pick "mxene" and escapes {111} Miller index braces
    const bibtex = formatAcademicCitation(catalysisPaper, "bibtex");
    expect(bibtex).toContain("@article{vanderwaals2025mxene,");
    expect(bibtex).toContain("Pt₁/CeO₂\\{111\\}");
    expect(bibtex).toContain(
      "author = {van der Waals, Johannes Diderik and Moreau, Jean-Pierre and 陈晓明 and Petrova, Elena V.}",
    );

    // RIS: splits Unicode en-dash page range into SP / EP
    const ris = formatAcademicCitation(catalysisPaper, "ris");
    expect(ris).toContain("TY  - JOUR");
    expect(ris).toContain("SP  - 1205\nEP  - 1218");
    expect(ris).toContain("AU  - 陈晓明");
    expect(ris).toContain("DO  - 10.1002/anie.202501234");

    // CSL-JSON: preserves explicit id, CJK literal+family, and structured issued date-parts
    const csl = JSON.parse(formatAcademicCitation(catalysisPaper, "csljson"));
    expect(csl).toMatchObject({
      id: "cat-mxene-2025",
      type: "article-journal",
      "container-title": "Angew. Chem. Int. Ed.",
      issued: { "date-parts": [[2025]] },
      volume: "64",
      issue: "12",
      page: "1205–1218",
      DOI: "10.1002/anie.202501234",
      URL: "https://doi.org/10.1002/anie.202501234",
    });
    expect(csl.author).toEqual([
      { family: "van der Waals", given: "Johannes Diderik" },
      { family: "Moreau", given: "Jean-Pierre" },
      { literal: "陈晓明", family: "陈晓明" },
      { family: "Petrova", given: "Elena V." },
    ]);
  });

  it("enforces zero-fabrication guarantees when title, authors, journal, pages, DOI, or valid year are missing", () => {
    const malformedSparse: CitationSourceInput = {
      title: "   \n\t  ",
      authors: ["  ", "\t"],
      journal: "   ",
      year: Number.NaN,
      volume: "",
      issue: "  ",
      pages: "",
      doi: "https://doi.org/",
      url: "   ",
    };

    for (const style of ALL_STYLES) {
      const out = formatAcademicCitation(malformedSparse, style, 3);
      expect(out).toContain("Untitled");
      expect(out).not.toMatch(/undefined|null|NaN|\(\)|DOI:|doi\.org/i);
    }

    expect(formatAcademicCitation(malformedSparse, "gbt7714", 3)).toBe(
      "[3] Untitled[Z].",
    );
    expect(formatAcademicCitation(malformedSparse, "acs")).toBe("Untitled.");
    expect(formatAcademicCitation(malformedSparse, "apa")).toBe(
      "(n.d.). Untitled.",
    );
    expect(formatAcademicCitation(malformedSparse, "bibtex", 3)).toBe(
      "@misc{refndpaper3,\n  title = {Untitled}\n}",
    );
    expect(formatAcademicCitation(malformedSparse, "ris", 3)).toBe(
      "TY  - GEN\nTI  - Untitled\nER  - ",
    );

    const cslItem = buildCslJsonObject(malformedSparse, 3);
    expect(cslItem).toEqual({
      id: "refndpaper3",
      type: "article",
      title: "Untitled",
    });

    // Boundary years: 1500 and non-integer 2024.5 must not emit fabricated publication years
    const year1500 = buildCslJsonObject({ title: "Alchemical Folio", year: 1500 });
    const year1501 = buildCslJsonObject({ title: "Renaissance Treatise", year: 1501 });
    const floatYear = buildCslJsonObject({ title: "Float Year Draft", year: 2024.5 });
    expect(year1500.issued).toBeUndefined();
    expect(year1501.issued).toEqual({ "date-parts": [[1501]] });
    expect(floatYear.issued).toBeUndefined();

    // Empty batches remain valid
    expect(formatAcademicCitationBatch([], "csljson")).toBe("[]");
    expect(formatAcademicCitationBatch([], "bibtex")).toBe("");
  });

  it("handles single-token electronic article numbers without fabricating RIS end-pages and prioritizes canonical DOI URLs", () => {
    const electronicArticle: CitationSourceInput = {
      title: "Operando Raman Tracking of Li₆PS₅Cl Solid-Electrolyte Interphases.",
      authors: ["IUPAC"],
      journal: "Adv. Energy Mater.",
      year: 2024,
      volume: "14",
      pages: "e2401987",
      doi: "10.1002/aenm.202401987",
      url: "https://onlinelibrary.wiley.com/doi/10.1002/aenm.202401987",
    };

    const ris = formatAcademicCitation(electronicArticle, "ris");
    expect(ris).toContain("SP  - e2401987");
    expect(ris).not.toContain("EP  -");
    expect(ris).toContain("AU  - IUPAC");
    expect(ris).toContain("UR  - https://doi.org/10.1002/aenm.202401987");

    // Title ending with "." should not gain a duplicate period in ACS or APA
    const acs = formatAcademicCitation(electronicArticle, "acs");
    expect(acs).toContain(
      "IUPAC. Operando Raman Tracking of Li₆PS₅Cl Solid-Electrolyte Interphases. Adv. Energy Mater., 2024, 14, e2401987.",
    );
    expect(acs).not.toContain("Interphases..");

    const apa = formatAcademicCitation(electronicArticle, "apa");
    expect(apa).toBe(
      "IUPAC. (2024). Operando Raman Tracking of Li₆PS₅Cl Solid-Electrolyte Interphases. Adv. Energy Mater., 14, e2401987. https://doi.org/10.1002/aenm.202401987",
    );

    // Journal article with URL only (no DOI) still gets [J/OL] in GB/T 7714
    const urlOnlyJournal = formatAcademicCitation(
      {
        title: "Open Preprint Registry Report",
        journal: "ChemRxiv",
        year: 2025,
        url: "https://chemrxiv.org/engage/chemrxiv/article-details/67890",
      },
      "gbt7714",
      2,
    );
    expect(urlOnlyJournal).toBe(
      "[2] Open Preprint Registry Report[J/OL]. ChemRxiv, 2025. https://chemrxiv.org/engage/chemrxiv/article-details/67890",
    );
  });

  it("respects exact APA 20-vs-21 author boundaries and BibTeX citekey stopword fallback", () => {
    const makeAuthors = (count: number): string[] =>
      Array.from({ length: count }, (_, i) => `Researcher${i + 1}, Alex`);

    const twentyApa = formatAcademicCitation(
      { title: "Exact Twenty Author Study", authors: makeAuthors(20), year: 2024 },
      "apa",
    );
    expect(twentyApa).toContain("Researcher19, A., & Researcher20, A. (2024).");
    expect(twentyApa).not.toContain("...");

    const twentyOneApa = formatAcademicCitation(
      { title: "Twenty One Author Consortium", authors: makeAuthors(21), year: 2024 },
      "apa",
    );
    expect(twentyOneApa).toContain("Researcher19, A., ... Researcher21, A. (2024).");
    expect(twentyOneApa).not.toContain("Researcher20");

    // Title with only stopwords / <3-char ASCII tokens + CJK author falls back deterministically to ref<year>paper<index>
    const shortTokenBib = formatAcademicCitation(
      {
        title: "The Pt on C for CO₂",
        authors: ["李华"],
        year: 2025,
      },
      "bibtex",
      9,
    );
    expect(shortTokenBib).toContain("@misc{ref2025paper9,");
  });

  it("parses BibTeX blocks with comment preambles, @inproceedings booktitle, quoted fields, URL-embedded DOIs, and out-of-range years", () => {
    const rawBib = [
      "% Exported from Zotero — header comment must be ignored",
      "@inproceedings{chen2024bayesian,",
      '  title = "Bayesian Reaction Optimization of {CO2} Electroreduction",',
      '  author = "Chen, Wei and Smith, Joanna R.",',
      "  booktitle = {Proceedings of AI4Science Symposium},",
      "  year = 2024,",
      "  url = {https://dx.doi.org/10.1145/3600000.3600123}",
      "}",
      "@misc{future9999draft,",
      "  title = {Unpublished Future Draft},",
      "  year = {3025}",
      "}",
    ].join("\n");

    const candidates = parseRawBibliographyInput(rawBib);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      parsedTitle: "Bayesian Reaction Optimization of CO2 Electroreduction",
      parsedAuthors: ["Chen, Wei", "Smith, Joanna R."],
      parsedJournal: "Proceedings of AI4Science Symposium",
      parsedYear: 2024,
      parsedDoi: "10.1145/3600000.3600123",
    });
    expect(candidates[1].parsedTitle).toBe("Unpublished Future Draft");
    expect(candidates[1].parsedYear).toBeUndefined();
    expect(candidates[1].parsedDoi).toBeUndefined();
  });

  it("parses CRLF RIS records with alternate T1/A1/T2/Y1 tags and URL-fallback DOIs", () => {
    const rawRis = [
      "TY  - JOUR",
      "TI  - Operando XAS of La₁₋ₓSrₓCoO₃₋δ Perovskites",
      "AU  - Mueller, Klaus",
      "AU  - 佐藤健",
      "JF  - Nature Catalysis",
      "PY  - 2024",
      "DO  - doi:10.1038/s41929-024-01234-5.",
      "ER  - ",
      "TY  - CONF",
      "T1  - Graph Neural Potentials for Solid Electrolytes",
      "A1  - Patel, Priya",
      "T2  - NeurIPS AI4Mat Workshop",
      "Y1  - 2023/12/11/",
      "UR  - https://doi.org/10.48550/arXiv.2312.01234",
      "ER  - ",
    ].join("\r\n");

    const candidates = parseRawBibliographyInput(rawRis);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      parsedTitle: "Operando XAS of La₁₋ₓSrₓCoO₃₋δ Perovskites",
      parsedAuthors: ["Mueller, Klaus", "佐藤健"],
      parsedJournal: "Nature Catalysis",
      parsedYear: 2024,
      parsedDoi: "10.1038/s41929-024-01234-5",
    });
    expect(candidates[1]).toMatchObject({
      parsedTitle: "Graph Neural Potentials for Solid Electrolytes",
      parsedAuthors: ["Patel, Priya"],
      parsedJournal: "NeurIPS AI4Mat Workshop",
      parsedYear: 2023,
      parsedDoi: "10.48550/arXiv.2312.01234",
    });
  });

  it("parses mixed plain-text numbered refs, smart-quoted titles, bare DOI URLs, and non-DOI preprint URLs without fabrication", () => {
    const mixedPlain = [
      "https://doi.org/10.1021/jacs.4c05555;",
      "2) http://dx.doi.org/10.1039/D4SC01234A.",
      "https://arxiv.org/abs/2408.09876",
      "[4] 王明, 李华, 等. 单原子Pt₁/CeO₂催化剂选择性加氢研究[J/OL]. 催化学报, 2023, 44(6): 901-912. DOI:10.1016/S1872-2067(23)64400-4.",
      "5. Zhang, Y.; Liu, X. “Visible-Light Photoredox Coupling of Aryl Halides in H₂O” Green Chem. 2024, 26, 3310-3320. doi:10.1039/d4gc00888b",
      "6) Novak, M. K. & Lindqvist, S. (2024). Enantioselective Nickel-Catalyzed Cross-Coupling. ACS Catalysis, 14(4), 2100-2112.",
      "7) Bernard, L. P.; Gomez, R. (2024a). Ligand Steric Maps in Asymmetric Suzuki Coupling. Organometallics, 43, 510-522.",
      "[8]    ",
      "9. ok",
    ].join("\n");

    const parsed = parseRawBibliographyInput(mixedPlain);
    // "[8]    " becomes empty after stripping prefix and is skipped
    expect(parsed).toHaveLength(8);

    // 1 & 2: bare DOI URLs (including numbered DOI line) -> pure DOI candidates without fake title
    expect(parsed[0]).toEqual({
      rawText: "https://doi.org/10.1021/jacs.4c05555;",
      parsedDoi: "10.1021/jacs.4c05555",
    });
    expect(parsed[1]).toEqual({
      rawText: "2) http://dx.doi.org/10.1039/D4SC01234A.",
      parsedDoi: "10.1039/D4SC01234A",
    });

    // 3: bare non-DOI URL -> preserved as raw candidate without hallucinated DOI or year
    expect(parsed[2].rawText).toBe("https://arxiv.org/abs/2408.09876");
    expect(parsed[2].parsedDoi).toBeUndefined();
    expect(parsed[2].parsedYear).toBeUndefined();

    // 4: GB/T 7714 CJK numbered reference
    expect(parsed[3]).toMatchObject({
      parsedAuthors: ["王明", "李华"],
      parsedTitle: "单原子Pt₁/CeO₂催化剂选择性加氢研究",
      parsedYear: 2023,
      parsedDoi: "10.1016/S1872-2067(23)64400-4",
    });

    // 5: Smart-quoted chemical title
    expect(parsed[4]).toMatchObject({
      parsedTitle: "Visible-Light Photoredox Coupling of Aryl Halides in H₂O",
      parsedYear: 2024,
      parsedDoi: "10.1039/d4gc00888b",
    });

    // 6: APA reference with (2024) and initials J. A. / M. K.
    expect(parsed[5]).toMatchObject({
      parsedAuthors: ["Novak, M. K.", "Lindqvist, S."],
      parsedTitle: "Enantioselective Nickel-Catalyzed Cross-Coupling",
      parsedYear: 2024,
    });
    expect(parsed[5].parsedDoi).toBeUndefined();

    // 7: APA reference with disambiguation letter suffix (2024a) still splits authors and title cleanly
    expect(parsed[6]).toMatchObject({
      parsedAuthors: ["Bernard, L. P.", "Gomez, R."],
      parsedTitle: "Ligand Steric Maps in Asymmetric Suzuki Coupling",
    });
    expect(parsed[6].parsedYear).toBeUndefined();

    // 9: Too-short fragment (<5 chars) must not fabricate parsedTitle
    expect(parsed[7].rawText).toBe("9. ok");
    expect(parsed[7].parsedTitle).toBeUndefined();
    expect(parsed[7].parsedDoi).toBeUndefined();
  });

  it("caps parseRawBibliographyInput at 60 items and handles empty/whitespace input deterministically", () => {
    expect(parseRawBibliographyInput("")).toEqual([]);
    expect(parseRawBibliographyInput("   \r\n\t  ")).toEqual([]);

    const seventyFiveDois = Array.from(
      { length: 75 },
      (_, idx) => `https://doi.org/10.1021/acscatal.4c${String(idx + 1).padStart(5, "0")}`,
    ).join("\n");
    const cappedPlain = parseRawBibliographyInput(seventyFiveDois);
    expect(cappedPlain).toHaveLength(60);
    expect(cappedPlain[0].parsedDoi).toBe("10.1021/acscatal.4c00001");
    expect(cappedPlain[59].parsedDoi).toBe("10.1021/acscatal.4c00060");
  });

  it("tracks retracted paper alerts, deduplicates trace source counts, clamps negative dedup deltas, and escapes pipe characters in PRISMA Markdown", () => {
    const traces: PublicSourceTraceEntry[] = [
      {
        source: "openalex",
        query: "Pt₁/CeO₂ | CO₂ hydrogenation",
        status: "ok",
        count: 14,
        durationMs: 310,
      },
      {
        source: "openalex",
        query: "single-atom ceria catalyst",
        status: "ok",
        count: 9,
        durationMs: 280,
      },
      {
        source: "crossref",
        query: "Pt1/CeO2 | erratum",
        status: "rate_limited",
        count: 0,
        durationMs: 1200,
      },
      {
        source: "semanticscholar",
        query: "Pt1/CeO2",
        status: "timeout",
        count: 0,
        durationMs: 5000,
      },
    ];

    const md = buildPrismaLookupReviewMarkdown({
      query: "Pt₁/CeO₂ CO₂ 加氢",
      executedQueries: ["Pt₁/CeO₂ | CO₂ hydrogenation", "single-atom ceria catalyst"],
      retrievedAtIso: "2026-12-17T14:30:00.000Z",
      traces,
      // Even if totalRawHits < deduplicatedCount from partial paging, removed count clamps to 0
      totalRawHits: 10,
      deduplicatedCount: 12,
      openAccessCount: 8,
      retractedOrAlertCount: 2,
      selectedPapers: [
        {
          title: "Retracted Claim of Room-Temperature CO₂ Methanation over Pt₁/CeO₂",
          authors: ["Dubious, Arthur"],
          journal: "J. Unverified Catal.",
          year: 2023,
          doi: "10.9999/juc.2023.0001",
          isRetracted: true,
          citationCount: 15,
        },
        {
          title: "Reproducible Operando DRIFTS Study of Pt₁/CeO₂ in CO₂ Hydrogenation",
          authors: ["Lin, Mei", "Wang, Tao"],
          journal: "ACS Catalysis",
          year: 2025,
          doi: "10.1021/acscatal.5c00101",
          isRetracted: false,
          citationCount: 0,
        },
      ],
      citationStyle: "acs",
    });

    expect(md).toContain("- **检索日期**：2026-12-17");
    // 4 trace rows across 3 distinct PublicAcademicSourceID connectors
    expect(md).toContain("并发检索 3 个免密钥公开学术接口");
    expect(md).toContain("| 2. DOI / 规范化标题跨源去重（Deduplicated） | 12 篇 | 剔除重复题录 0 篇 |");
    expect(md).toContain("| 4. 撤稿 / 勘误风险标记（Editorial Alerts） | 2 篇 |");
    // Pipe inside query must be escaped so Markdown table column alignment never breaks
    expect(md).toContain("| openalex | `Pt₁/CeO₂ \\| CO₂ hydrogenation` | ok | 14 | 310 |");
    expect(md).toContain("| crossref | `Pt1/CeO2 \\| erratum` | rate_limited | 0 | 1200 |");

    // Retraction warning badge appears ONLY on the retracted paper
    expect(md).toContain("- **Dubious, Arthur 等** [1] ⚠️ **[已撤稿预警]**：");
    expect(md).toContain("- **Lin, Mei 等** [2]：报道了");
    expect(md).not.toContain("[2] ⚠️");
    // citationCount: 0 is a valid verified metric and is rendered accurately
    expect(md).toContain("公开被引 0 次");
  });

  it("renders PRISMA reports with Unicode chemical subscripts and missing authors/year/pages without fabricating metadata", () => {
    const md = buildPrismaLookupReviewMarkdown({
      query: "   ",
      executedQueries: [],
      retrievedAtIso: "2026-12-17T09:00:00Z",
      traces: [],
      totalRawHits: 3,
      deduplicatedCount: 2,
      openAccessCount: 1,
      selectedPapers: [
        {
          title: "   Oxygen-Vacancy Ordering in La₁₋ₓSrₓCoO₃₋δ Perovskites for H₂O₂ Electrosynthesis  ",
          // No authors, no journal, no year, no pages, no DOI, no citationCount
        },
        {
          title: "Solid-State ⁷Li NMR of Li₆PS₅Cl Argyrodite",
          authors: ["周洁"],
          year: 2025,
          summaryPoint: "  定量揭示了 ⁷Li 化学位移与 Cl⁻/S²⁻ 占位无序度的构效关系。 ",
        },
      ],
    });

    expect(md).toContain("# 文献检索方法学与证据综述报告：未命名课题");
    expect(md).toContain("| 1. 多源公开数据库原始命中（Identification） | 3 篇 | 并发检索 0 个免密钥公开学术接口 |");
    expect(md).toContain("| 4. 撤稿 / 勘误风险标记（Editorial Alerts） | 0 篇 |");
    expect(md).not.toContain("### 各公开数据源响应明细");

    // Paper 1: missing author falls back to 作者未详, preserves subscripts, omits empty venue parentheses & fake citation counts
    expect(md).toContain(
      "- **作者未详 等** [1]：报道了“Oxygen-Vacancy Ordering in La₁₋ₓSrₓCoO₃₋δ Perovskites for H₂O₂ Electrosynthesis”。",
    );
    expect(md).not.toContain("（）");
    expect(md).not.toContain("公开被引");
    expect(md).not.toMatch(/undefined|null|NaN/i);

    // Paper 2: uses cleaned summaryPoint
    expect(md).toContain(
      "- **周洁 等** [2]：定量揭示了 ⁷Li 化学位移与 Cl⁻/S²⁻ 占位无序度的构效关系。",
    );
    expect(md).toContain(
      "[1] Oxygen-Vacancy Ordering in La₁₋ₓSrₓCoO₃₋δ Perovskites for H₂O₂ Electrosynthesis[Z].",
    );
    expect(md).toContain(
      "[2] 周洁. Solid-State ⁷Li NMR of Li₆PS₅Cl Argyrodite[Z]. 2025.",
    );

    // Empty selection fallback
    const emptyMd = buildPrismaLookupReviewMarkdown({
      query: "Empty Selection Check",
      executedQueries: ["Empty Selection Check"],
      retrievedAtIso: "2026-12-17T09:00:00Z",
      traces: [],
      totalRawHits: 0,
      deduplicatedCount: 0,
      openAccessCount: 0,
      selectedPapers: [],
      comparisonMarkdownTable: "   ",
    });
    expect(emptyMd).toContain("_当前尚未勾选纳入综述的代表性文献。_");
    expect(emptyMd).toContain("_暂无参考文献条目。_");
    expect(emptyMd).not.toContain("## 三、多源横向对比矩阵");
  });

  it("wraps structured bibliography styles (csljson, bibtex, ris) in fenced code blocks inside PRISMA reports", () => {
    const paper: CitationSourceInput = {
      id: "hmf-fdca-2025",
      title: "Selective Oxidation of HMF to FDCA over Au-Pd/TiO₂",
      authors: ["Zhang, Lei", "Kim, Min-Jae"],
      journal: "J. Catal.",
      year: 2025,
      volume: "430",
      pages: "115-124",
      doi: "10.1016/j.jcat.2025.01.009",
    };

    const cslReport = buildPrismaLookupReviewMarkdown({
      query: "HMF -> FDCA",
      executedQueries: ["HMF FDCA Au-Pd/TiO2"],
      retrievedAtIso: "2026-12-17T10:00:00Z",
      traces: [],
      totalRawHits: 1,
      deduplicatedCount: 1,
      openAccessCount: 1,
      selectedPapers: [paper],
      synthesisMarkdown: "Au-Pd/TiO₂ 在碱性水相中实现了 >98% FDCA 收率 [1]。",
      comparisonMarkdownTable: "| 催化剂 | 收率 |\n| --- | --- |\n| Au-Pd/TiO₂ [1] | 98.5% |",
      citationStyle: "csljson",
    });

    expect(cslReport).toContain("Au-Pd/TiO₂ 在碱性水相中实现了 >98% FDCA 收率 [1]。");
    expect(cslReport).toContain("## 三、多源横向对比矩阵");
    expect(cslReport).toContain("## 四、参考文献（CSL-JSON (Zotero/Pandoc)）");

    const jsonFenceMatch = /```json\n([\s\S]+?)\n```/.exec(cslReport);
    expect(jsonFenceMatch).not.toBeNull();
    const parsedFence = JSON.parse(jsonFenceMatch![1]) as Array<Record<string, unknown>>;
    expect(parsedFence).toHaveLength(1);
    expect(parsedFence[0]).toMatchObject({
      id: "hmf-fdca-2025",
      title: "Selective Oxidation of HMF to FDCA over Au-Pd/TiO₂",
      DOI: "10.1016/j.jcat.2025.01.009",
    });

    const bibReport = buildPrismaLookupReviewMarkdown({
      query: "HMF -> FDCA",
      executedQueries: ["HMF FDCA"],
      retrievedAtIso: "2026-12-17T10:00:00Z",
      traces: [],
      totalRawHits: 1,
      deduplicatedCount: 1,
      openAccessCount: 1,
      selectedPapers: [paper],
      citationStyle: "bibtex",
    });
    expect(bibReport).toContain("```bibtex\n@article{zhang2025selective,");

    const risReport = buildPrismaLookupReviewMarkdown({
      query: "HMF -> FDCA",
      executedQueries: ["HMF FDCA"],
      retrievedAtIso: "2026-12-17T10:00:00Z",
      traces: [],
      totalRawHits: 1,
      deduplicatedCount: 1,
      openAccessCount: 1,
      selectedPapers: [paper],
      citationStyle: "ris",
    });
    expect(risReport).toContain("```ris\nTY  - JOUR\nTI  - Selective Oxidation of HMF to FDCA over Au-Pd/TiO₂");
  });
});
