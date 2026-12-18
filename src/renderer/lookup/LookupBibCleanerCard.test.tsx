import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  setBlindReviewState,
} from "../../shared/anonymize";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import {
  BIB_CLEANER_PRESETS,
  LookupBibCleanerCard,
  buildBibCleanerFlowSvg,
  publicLookupPapersToBibtex,
  runBibCleanerPipeline,
} from "./LookupBibCleanerCard";

describe("LookupBibCleanerCard SSR & Bibliography Cleaning / Upgrade / ISO-4 / LaTeX Pipeline", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. renders expanded Liquid Glass card by default with preprint upgrades, DOI dedup, ISO-4 abbreviations, LaTeX->Unicode formulas, safe SVG data URI, and zero <kbd> tags", () => {
    const html = renderToStaticMarkup(createElement(LookupBibCleanerCard));

    expect(html).toContain('data-testid="lookup-bib-cleaner-card"');
    expect(html).toContain("题录智能清洗、预印本转正与 ISO-4 / LaTeX 规范化");
    expect(html).toContain('data-testid="lookup-bib-cleaner-count-badge"');
    expect(html).toContain("输入 6 → 洁净 3 条");
    expect(html).toContain("预印本转正 2 篇");
    expect(html).toContain("去重合并 1 条");

    // Security & UI rules: zero <kbd> elements, SVG flow rendered strictly via data:image/svg+xml;charset=utf-8,
    expect(html.toLowerCase()).not.toContain("<kbd");
    expect(html).toContain('data-testid="lookup-bib-cleaner-flow-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");

    // Sample presets & interactive form controls
    expect(html).toContain(
      'data-testid="lookup-bib-cleaner-preset-catalysis-mixed-bib"',
    );
    expect(html).toContain(
      'data-testid="lookup-bib-cleaner-preset-biocatalysis-ris"',
    );
    expect(html).toContain(
      'data-testid="lookup-bib-cleaner-preset-iso4-acronyms-latex"',
    );
    expect(html).toContain('data-testid="lookup-bib-cleaner-toggle-upgrade"');
    expect(html).toContain('data-testid="lookup-bib-cleaner-select-journal"');
    expect(html).toContain('data-testid="lookup-bib-cleaner-select-encoding"');

    // Live diff badges & normalized output preview
    expect(html).toContain('data-testid="lookup-bib-cleaner-upgrades-list"');
    expect(html).toContain('data-testid="lookup-bib-cleaner-field-diff-badge"');
    expect(html).toContain('data-testid="lookup-bib-cleaner-dedup-list"');
    expect(html).toContain("ChemRxiv → 正式期刊");
    expect(html).toContain("arXiv → 正式期刊");
    expect(html).toContain("J. Am. Chem. Soc.");
    expect(html).toContain("Angew. Chem. Int. Ed.");
    expect(html).toContain("ACS Catal.");
    expect(html).toContain(
      "Photocatalytic CO₂ Reduction over [Cu(NH₃)₄]²⁺-Modified Fe₂O₃ Nanosheets",
    );
    expect(html).toContain("Sörensen, Björn");
    expect(html).toContain("ΔG‡ = 16.2 ± 0.4 kcal/mol");
    expect(html).toContain("2 H₂ + O₂ ⇌ 2 H₂O");
  });

  it("2. supports collapsed SSR state (defaultExpanded=false) and empty input guidance state", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(LookupBibCleanerCard, {
        defaultExpanded: false,
      }),
    );

    expect(collapsedHtml).toContain('data-testid="lookup-bib-cleaner-card"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain("展开题录清洗器");
    // Header summary KPI pills stay visible while body editors/diff lists are collapsed
    expect(collapsedHtml).toContain("输入 6 → 洁净 3 条");
    expect(collapsedHtml).not.toContain(
      'data-testid="lookup-bib-cleaner-input"',
    );
    expect(collapsedHtml).not.toContain(
      'data-testid="lookup-bib-cleaner-diff-panel"',
    );

    const emptyHtml = renderToStaticMarkup(
      createElement(LookupBibCleanerCard, {
        initialInput: "",
        defaultExpanded: true,
      }),
    );
    expect(emptyHtml).toContain('data-testid="lookup-bib-cleaner-empty"');
    expect(emptyHtml).toContain("等待粘贴或导入 .bib / .ris 题录");
    expect(emptyHtml).toContain("输入 0 → 洁净 0 条");
  });

  it("3. upgrades bioRxiv RIS preprints, expands periodless PubMed journal titles, and converts Unicode formulas/diacritics to BibTeX LaTeX + \\ce{}", () => {
    const risPreset = BIB_CLEANER_PRESETS[1]!;
    const result = runBibCleanerPipeline(risPreset.content, {
      upgradePreprints: true,
      deduplicateEntries: true,
      journalMode: "full",
      encodingMode: "bibtex-latex",
      protectAcronyms: true,
    });

    expect(result.parsedInputCount).toBe(3);
    expect(result.outputEntryCount).toBe(2);
    expect(result.upgrades).toHaveLength(1);
    expect(result.byServer.bioRxiv).toEqual({
      total: 1,
      upgraded: 1,
      unmatched: 0,
    });

    const upgraded = result.cleanedEntries[0]!;
    expect(upgraded.id).toBe("szabo2025natchembiol");
    expect(upgraded.journal).toBe("Nature Chemical Biology");
    expect(upgraded.doi).toBe("10.1038/s41589-025-01822-x");
    expect(upgraded.pdfPaths).toContain("/library/biorxiv_metalloenzyme_v1.pdf");
    expect(upgraded.tags).toEqual(
      expect.arrayContaining(["directed-evolution", "metalloenzyme"]),
    );
    expect(upgraded.title).toContain("\\ce{^{13}CO2}");
    expect(upgraded.title).toContain("\\ce{Fe2O3}");
    expect(upgraded.authors[0]).toBe("Szab{\\'o}, B{\\'e}la");

    const jmc = result.cleanedEntries[1]!;
    expect(jmc.journal).toBe("Journal of Medicinal Chemistry");
    expect(jmc.title).toContain("$\\alpha$");
    expect(jmc.title).toContain("10$^{-3}$");
    expect(jmc.authors[0]).toBe("Klein, J{\\\"u}rgen");

    const risHtml = renderToStaticMarkup(
      createElement(LookupBibCleanerCard, {
        initialInput: risPreset.content,
        defaultJournalMode: "full",
        defaultEncodingMode: "bibtex-latex",
        defaultOutputFormat: "ris",
      }),
    );
    expect(risHtml).toContain("bioRxiv → 正式期刊");
    expect(risHtml).toContain("Nature Chemical Biology");
    expect(risHtml).toContain("Journal of Medicinal Chemistry");
    expect(risHtml).toContain("TY  - JOUR");
  });

  it("4. canonicalizes community journal acronyms (JACS, PNAS, PCCP) across ISO-4, NLM periodless ISO-4, and full titles without mangling unmatched preprint server names", () => {
    const acronymBib = BIB_CLEANER_PRESETS[2]!.content;

    const iso4Res = runBibCleanerPipeline(acronymBib, {
      journalMode: "iso4",
      encodingMode: "unicode",
    });
    expect(iso4Res.cleanedEntries.map((e) => e.journal)).toEqual([
      "J. Am. Chem. Soc.",
      "Proc. Natl. Acad. Sci. U. S. A.",
      "Phys. Chem. Chem. Phys.",
    ]);
    expect(iso4Res.cleanedEntries[0]!.title).toContain("CuSO₄·5H₂O");
    expect(iso4Res.cleanedEntries[2]!.title).toContain("[Fe(CN)₆]³⁻");

    const periodlessRes = runBibCleanerPipeline(acronymBib, {
      journalMode: "iso4-periodless",
      encodingMode: "unicode",
    });
    expect(periodlessRes.cleanedEntries.map((e) => e.journal)).toEqual([
      "J Am Chem Soc",
      "Proc Natl Acad Sci U S A",
      "Phys Chem Chem Phys",
    ]);

    const fullRes = runBibCleanerPipeline(acronymBib, {
      journalMode: "full",
      encodingMode: "unicode",
    });
    expect(fullRes.cleanedEntries.map((e) => e.journal)).toEqual([
      "Journal of the American Chemical Society",
      "Proceedings of the National Academy of Sciences of the United States of America",
      "Physical Chemistry Chemical Physics",
    ]);

    // Unmatched preprint server venues (ChemRxiv / bioRxiv / arXiv) must stay untouched by ISO-4 truncation
    const unmergedPreprintRes = runBibCleanerPipeline(
      BIB_CLEANER_PRESETS[0]!.content,
      {
        upgradePreprints: false,
        deduplicateEntries: true,
        journalMode: "iso4",
      },
    );
    const chemrxivEntry = unmergedPreprintRes.unmatchedPreprints.find(
      (e) => e.id === "sorensen2024chemrxiv",
    );
    expect(chemrxivEntry?.journal).toBe("ChemRxiv");
  });

  it("5. respects citeKeyStrategy='preserve-preprint' and independent upgradePreprints / deduplicateEntries toggle combinations", () => {
    const mixedBib = BIB_CLEANER_PRESETS[0]!.content;

    // Preserve manuscript preprint cite keys while upgrading metadata to journal version
    const preserveKeyRes = runBibCleanerPipeline(mixedBib, {
      upgradePreprints: true,
      deduplicateEntries: true,
      citeKeyStrategy: "preserve-preprint",
    });
    expect(preserveKeyRes.outputEntryCount).toBe(3);
    const upgradedIds = preserveKeyRes.cleanedEntries.map((e) => e.id);
    expect(upgradedIds).toContain("sorensen2024chemrxiv");
    expect(upgradedIds).toContain("erdos2024arxiv");
    expect(preserveKeyRes.cleanedBibtex).toContain("ids = {sorensen2025jacs}");
    expect(preserveKeyRes.cleanedBibtex).toContain("doi = {10.1021/jacs.5c00412}");

    // Dedup ON, Preprint Upgrade OFF -> collapses only same-DOI Angewandte pair (6 -> 5)
    const dedupOnlyRes = runBibCleanerPipeline(mixedBib, {
      upgradePreprints: false,
      deduplicateEntries: true,
    });
    expect(dedupOnlyRes.upgrades).toHaveLength(0);
    expect(dedupOnlyRes.duplicateCollapsedCount).toBe(1);
    expect(dedupOnlyRes.unmatchedPreprints).toHaveLength(2);
    expect(dedupOnlyRes.outputEntryCount).toBe(5);

    // Preprint Upgrade ON, Dedup OFF -> upgrades 2 preprints while keeping duplicate Angewandte entries separate (6 -> 4)
    const upgradeOnlyRes = runBibCleanerPipeline(mixedBib, {
      upgradePreprints: true,
      deduplicateEntries: false,
    });
    expect(upgradeOnlyRes.upgrades).toHaveLength(2);
    expect(upgradeOnlyRes.duplicateMerges).toHaveLength(0);
    expect(upgradeOnlyRes.outputEntryCount).toBe(4);
  });

  it("6. converts PublicLookupPaperItem[] via publicLookupPapersToBibtex and renders lookup handoff loader button in SSR", () => {
    const lookupPapers: PublicLookupPaperItem[] = [
      {
        id: "oa-pre-1",
        title: "Single-Atom \\ce{Ru/CeO2} Selective Oxidation of HMF",
        authors: ["Corma, Avelino", "Beller, Matthias"],
        year: 2025,
        arxivId: "2501.09876",
        isPreprint: true,
        isOpenAccess: true,
        localPdfPath: "/vault/arxiv_2501_09876.pdf",
        fullTextSnippets: [],
        matchedSources: ["arxiv"],
        matchedQueries: ["HMF oxidation"],
        relevanceScore: 0.94,
      },
      {
        id: "oa-jour-1",
        title: "Single-Atom \\ce{Ru/CeO2} Selective Oxidation of HMF",
        authors: ["Corma, Avelino", "Beller, Matthias"],
        year: 2026,
        journal: "Nature Catalysis",
        volume: "9",
        issue: "2",
        pages: "145--156",
        doi: "10.1038/s41929-026-01100-2",
        isOpenAccess: true,
        fullTextSnippets: [],
        matchedSources: ["openalex", "crossref"],
        matchedQueries: ["HMF oxidation"],
        relevanceScore: 0.99,
      },
    ];

    const convertedBib = publicLookupPapersToBibtex(lookupPapers);
    const cleaned = runBibCleanerPipeline(convertedBib, {
      journalMode: "iso4",
      encodingMode: "unicode",
    });

    expect(cleaned.parsedInputCount).toBe(2);
    expect(cleaned.outputEntryCount).toBe(1);
    expect(cleaned.upgrades).toHaveLength(1);
    expect(cleaned.cleanedEntries[0]!.journal).toBe("Nat. Catal.");
    expect(cleaned.cleanedEntries[0]!.title).toBe(
      "Single-Atom Ru/CeO₂ Selective Oxidation of HMF",
    );
    expect(cleaned.cleanedEntries[0]!.pdfPaths).toEqual([
      "/vault/arxiv_2501_09876.pdf",
    ]);

    const html = renderToStaticMarkup(
      createElement(LookupBibCleanerCard, {
        initialInput: convertedBib,
        lookupPapers,
      }),
    );
    expect(html).toContain('data-testid="lookup-bib-cleaner-load-lookup"');
    expect(html).toContain("载入当前查阅引文 (2)");
    expect(html).toContain("Nat. Catal.");
  });

  it("7. enforces blind-review scrubbing across titles, authors, notes, local OS user PDF paths, diff badges, and cleaned preview output", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["复旦课题组", "Fudan Catalysis Lab", "Zhang San"],
    });

    const sensitiveBib = [
      "@misc{pre_sensitive2025,",
      "  title = {Selective HMF Oxidation by 复旦课题组 and Fudan Catalysis Lab at Fudan University},",
      "  author = {Zhang San and Corma, Avelino},",
      "  year = {2025},",
      "  journal = {ChemRxiv},",
      "  doi = {10.26434/chemrxiv-2025-blind01-v1},",
      "  file = {:C\\:\\\\Users\\\\zhangsan\\\\Desktop\\\\复旦课题组\\\\hmf_draft.pdf:PDF},",
      "  keywords = {复旦课题组, HMF-oxidation},",
      "  annote = {Supported by 复旦大学化学系 and East China Normal University},",
      "}",
      "",
      "@article{jour_sensitive2026,",
      "  title = {Selective HMF Oxidation by 复旦课题组 and Fudan Catalysis Lab at Fudan University},",
      "  author = {Zhang San and Corma, Avelino},",
      "  journal = {Journal of Catalysis},",
      "  year = {2026},",
      "  volume = {442},",
      "  pages = {115900},",
      "  doi = {10.1016/j.jcat.2026.115900},",
      "}",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(LookupBibCleanerCard, {
        initialInput: sensitiveBib,
      }),
    );

    const forbidden = [
      "复旦课题组",
      "Fudan Catalysis Lab",
      "Zhang San",
      "复旦大学",
      "Fudan University",
      "East China Normal University",
      "zhangsan",
    ];
    for (const term of forbidden) {
      expect(html).not.toContain(term);
      expect(html.toLowerCase()).not.toContain(term.toLowerCase());
    }

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);
    expect(html).toContain("&lt;USER_HOME&gt;");
    // Scientific identifiers and ISO-4 abbreviation remain intact
    expect(html).toContain("J. Catal.");
    expect(html).toContain("10.1016/j.jcat.2026.115900");
  });

  it("8. guarantees idempotent LaTeX <-> Unicode round-tripping without double-escaping existing macros and builds deterministic flow SVG", () => {
    const mixedLatexAndUnicodeBib = [
      "@article{mixed2025,",
      "  title = {Hybrid \\ce{CO2} and Fe₂O₃ Photocatalysis by Bj{\\\"o}rn Sörensen — DFT Study},",
      "  author = {S{\\\"o}rensen, Bj{\\\"o}rn},",
      "  journal = {Organic \\& Biomolecular Chemistry},",
      "  year = {2025},",
      "  doi = {10.1039/d5ob00123a},",
      "}",
    ].join("\n");

    const toLatex = runBibCleanerPipeline(mixedLatexAndUnicodeBib, {
      journalMode: "full",
      encodingMode: "bibtex-latex",
      protectAcronyms: true,
    });

    const latexEntry = toLatex.cleanedEntries[0]!;
    expect(latexEntry.title).not.toContain("\\textbackslash");
    expect(latexEntry.title).toContain("\\ce{CO2}");
    expect(latexEntry.title).toContain("\\ce{Fe2O3}");
    expect(latexEntry.title).toContain("{DFT}");
    expect(latexEntry.journal).toBe("Organic \\& Biomolecular Chemistry");

    const backToUnicode = runBibCleanerPipeline(toLatex.cleanedBibtex, {
      journalMode: "iso4",
      encodingMode: "unicode",
    });
    const unicodeEntry = backToUnicode.cleanedEntries[0]!;
    expect(unicodeEntry.title).toBe(
      "Hybrid CO₂ and Fe₂O₃ Photocatalysis by Björn Sörensen — DFT Study",
    );
    expect(unicodeEntry.authors).toEqual(["Sörensen, Björn"]);
    expect(unicodeEntry.journal).toBe("Org. Biomol. Chem.");

    const svg = buildBibCleanerFlowSvg(backToUnicode);
    expect(svg).toContain("<svg");
    expect(svg).toContain("1 条 (.bib / .ris)");
    expect(svg).toContain("修订 1 条刊名");
  });
});
