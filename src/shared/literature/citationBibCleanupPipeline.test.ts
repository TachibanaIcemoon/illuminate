import { describe, expect, it } from "vitest";
import {
  cleanAndNormalizeBibliography,
  detectBibliographyFormat,
  normalizeAcademicTextEncoding,
} from "./citationBibCleanupPipeline.js";

describe("citationBibCleanupPipeline — cleanAndNormalizeBibliography", () => {
  it("orchestrates preprint-to-journal upgrading, ISO-4 abbreviation, LaTeX/mhchem -> Unicode, and lossless PDF/tag preservation on BibTeX", () => {
    const rawBibtex = `
@misc{zhang2023arxiv,
  title = {Single-Atom \\ce{Fe} Sites on $\\alpha$-\\ce{Fe2O3} for \\ce{CO2} Electroreduction},
  author = {Zhang, Wei and M{\\"u}ller, Hans and {\\AA}ngstr{\\"o}m, Anders},
  year = {2023},
  eprint = {2305.11223},
  archivePrefix = {arXiv},
  primaryClass = {cond-mat.mtrl-sci},
  file = {Preprint:/library/pdfs/zhang2023_arxiv.pdf:PDF},
  keywords = {electrocatalysis, priority-read},
  annote = {Key Tafel slope derivation in SI}
}

@article{zhang2024jacs,
  title = {Single-Atom \\ce{Fe} Sites on $\\alpha$-\\ce{Fe2O3} for Selective \\ce{CO2} Electroreduction},
  author = {Zhang, Wei and M{\\"u}ller, Hans and {\\AA}ngstr{\\"o}m, Anders},
  journal = {Journal of the American Chemical Society},
  year = {2024},
  volume = {146},
  number = {14},
  pages = {9810--9822},
  doi = {10.1021/jacs.4c01234},
  file = {Published:/library/pdfs/zhang2024_jacs.pdf:PDF},
  keywords = {single-atom catalysis}
}

@unpublished{liu2023chemrxiv,
  title = {Asymmetric Photoredox Synthesis of \\ce{CF3}-Substituted Indoles by Fran{\\c{c}}ois},
  author = {Liu, Mei and Fran{\\c{c}}ois, Jean-Luc},
  year = {2023},
  doi = {10.26434/chemrxiv-2023-abc12-v2},
  keywords = {photoredox}
}

@article{liu2024angew,
  title = {Asymmetric Photoredox Synthesis of \\ce{CF3}-Substituted Indoles by Fran{\\c{c}}ois},
  author = {Liu, Mei and Fran{\\c{c}}ois, Jean-Luc},
  journal = {Angewandte Chemie International Edition},
  year = {2024},
  volume = {63},
  pages = {e202401122},
  doi = {10.1002/anie.202401122}
}

@article{patel2024biorxiv,
  title = {Cryo-{EM} Structure of \\ce{Mg^2+}-Bound Riboswitch},
  author = {Patel, Priya and M{\\o}ller, S{\\o}ren},
  journal = {bioRxiv},
  year = {2024},
  doi = {10.1101/2024.02.10.579111}
}
`;

    const result = cleanAndNormalizeBibliography({
      rawText: rawBibtex,
      format: "auto",
      journalStyle: "iso4_abbrev",
      textEncoding: "unicode",
      upgradePreprints: true,
    });

    expect(result.detectedFormat).toBe("bibtex");
    expect(result.stats.totalInputEntries).toBe(5);
    expect(result.stats.totalOutputEntries).toBe(3);
    expect(result.stats.upgradedPreprints).toBe(2);
    expect(result.stats.unmatchedPreprints).toBe(1);
    expect(result.stats.journalsNormalized).toBe(2);
    expect(result.stats.titlesNormalized).toBe(3);
    expect(result.stats.authorListsNormalized).toBe(3);
    expect(result.stats.chemicalFormulasConverted).toBeGreaterThanOrEqual(4);
    expect(result.stats.preservedPdfCount).toBe(2);
    expect(result.stats.preservedTagCount).toBe(4);
    expect(result.stats.byPreprintServer.arXiv.upgraded).toBe(1);
    expect(result.stats.byPreprintServer.ChemRxiv.upgraded).toBe(1);
    expect(result.stats.byPreprintServer.bioRxiv.unmatched).toBe(1);

    // ISO-4 abbreviations applied to upgraded journals, while bioRxiv preprint server casing is protected
    expect(result.cleanedText).toContain("journal = {J. Am. Chem. Soc.},");
    expect(result.cleanedText).toContain("journal = {Angew. Chem. Int. Ed.},");
    expect(result.cleanedText).toContain("journal = {bioRxiv},");

    // LaTeX diacritics, Greek, protective braces & \ce{...} converted to NFC Unicode
    expect(result.cleanedText).toContain(
      "title = {Single-Atom Fe Sites on α-Fe₂O₃ for Selective CO₂ Electroreduction},",
    );
    expect(result.cleanedText).toContain("author = {Zhang, Wei and Müller, Hans and Ångström, Anders},");
    expect(result.cleanedText).toContain("author = {Liu, Mei and François, Jean-Luc},");
    expect(result.cleanedText).toContain("title = {Cryo-EM Structure of Mg²⁺-Bound Riboswitch},");
    expect(result.cleanedText).toContain("author = {Patel, Priya and Møller, Søren},");

    // Lossless cite-key alias, arXiv provenance, PDFs, tags, and notes preserved
    expect(result.cleanedText).toContain("ids = {zhang2023arxiv},");
    expect(result.cleanedText).toContain("eprint = {2305.11223},");
    expect(result.cleanedText).toContain("zhang2024_jacs.pdf");
    expect(result.cleanedText).toContain("zhang2023_arxiv.pdf");
    expect(result.cleanedText).toContain("keywords = {electrocatalysis, priority-read, single-atom catalysis},");
    expect(result.cleanedText).toContain("annote = {Key Tafel slope derivation in SI},");

    // Structured changeLog & Markdown diff report
    expect(result.changeLog.some((c) => c.kind === "preprint_upgraded" && c.citeKey === "zhang2024jacs")).toBe(true);
    expect(result.changeLog.some((c) => c.kind === "journal_normalized" && c.after === "J. Am. Chem. Soc.")).toBe(
      true,
    );
    expect(result.markdownDiffReport).toContain("# Bibliography Cleanup & Normalization Report");
    expect(result.markdownDiffReport).toContain("## Preprint-to-Journal Upgrades");
    expect(result.markdownDiffReport).toContain("## Journal Title Normalizations");
  });

  it("auto-detects indented RIS input, collapses duplicate DOIs, upgrades preprints, and expands ISO-4 journal titles", () => {
    const rawRis = `
      TY  - UNPB
      ID  - kim2023biorxiv
      TI  - Directed Evolution of \\ce{Fe}-Dependent Halogenases
      AU  - Kim, Soo-Jin
      AU  - Schr{\\"o}dinger, Clara
      PY  - 2023
      DO  - 10.1101/2023.07.19.549001
      L1  - /vault/pdfs/kim2023_preprint.pdf
      KW  - biocatalysis
      N1  - Compare turnover numbers in Table S2
      ER  - 

      TY  - JOUR
      ID  - kim2024natcatal
      TI  - Directed Evolution of \\ce{Fe}-Dependent Halogenases
      AU  - Kim, Soo-Jin
      AU  - Schr{\\"o}dinger, Clara
      JO  - Nat. Catal.
      PY  - 2024
      VL  - 7
      IS  - 5
      SP  - 412
      EP  - 425
      DO  - 10.1038/s41929-024-01150-3
      L1  - /vault/pdfs/kim2024_published.pdf
      KW  - halogenase
      ER  - 

      TY  - JOUR
      ID  - kim2024natcatal_dup
      TI  - Directed Evolution of Fe-Dependent Halogenases
      AU  - Kim, Soo-Jin
      AU  - Schrödinger, Clara
      JO  - Nat. Catal.
      PY  - 2024
      DO  - 10.1038/s41929-024-01150-3
      KW  - duplicate-import
      ER  - 
    `;

    const result = cleanAndNormalizeBibliography({
      rawText: rawRis,
      format: "auto",
      journalStyle: "expanded_full",
      textEncoding: "unicode",
      upgradePreprints: true,
    });

    expect(result.detectedFormat).toBe("ris");
    expect(result.stats.totalInputEntries).toBe(3);
    expect(result.stats.totalOutputEntries).toBe(1);
    expect(result.stats.upgradedPreprints).toBe(1);
    expect(result.stats.duplicatesCollapsed).toBe(1);
    expect(result.stats.journalsNormalized).toBe(1);
    expect(result.stats.preservedPdfCount).toBe(2);
    expect(result.stats.preservedTagCount).toBe(3);

    expect(result.cleanedText).toContain("TY  - JOUR");
    expect(result.cleanedText).toContain("JO  - Nature Catalysis");
    expect(result.cleanedText).toContain("TI  - Directed Evolution of Fe-Dependent Halogenases");
    expect(result.cleanedText).toContain("AU  - Schrödinger, Clara");
    expect(result.cleanedText).toContain("L1  - /vault/pdfs/kim2024_published.pdf");
    expect(result.cleanedText).toContain("L1  - /vault/pdfs/kim2023_preprint.pdf");
    expect(result.cleanedText).toContain("KW  - biocatalysis");
    expect(result.cleanedText).toContain("KW  - halogenase");
    expect(result.cleanedText).toContain("KW  - duplicate-import");
    expect(result.cleanedText).toContain("N1  - Compare turnover numbers in Table S2");
  });

  it("supports all three journalStyle modes (iso4_abbrev, expanded_full, preserve) across curated aliases and LTWA rules", () => {
    const rawBib = `
@article{a1,
  title = {Paper One},
  author = {Smith, Jane},
  journal = {JACS},
  year = {2024}
}
@article{a2,
  title = {Paper Two},
  author = {Doe, John},
  journal = {PNAS},
  year = {2024}
}
@article{a3,
  title = {Paper Three},
  author = {Lee, Kai},
  journal = {Journal of Membrane Separation and Catalysis},
  year = {2024}
}
@article{a4,
  title = {Paper Four},
  author = {Roy, Ana},
  journal = {Nature},
  year = {2024}
}
`;

    const iso4Res = cleanAndNormalizeBibliography({
      rawText: rawBib,
      journalStyle: "iso4_abbrev",
      textEncoding: "preserve",
    });
    expect(iso4Res.cleanedText).toContain("journal = {J. Am. Chem. Soc.},");
    expect(iso4Res.cleanedText).toContain("journal = {Proc. Natl. Acad. Sci. U. S. A.},");
    expect(iso4Res.cleanedText).toContain("journal = {J. Membr. Sep. Catal.},");
    expect(iso4Res.cleanedText).toContain("journal = {Nature},");
    // Nature was already canonical single-word ISO-4, so only 3 changed
    expect(iso4Res.stats.journalsNormalized).toBe(3);

    const expandedRes = cleanAndNormalizeBibliography({
      rawText: iso4Res.cleanedText,
      journalStyle: "expanded_full",
      textEncoding: "preserve",
    });
    expect(expandedRes.cleanedText).toContain("journal = {Journal of the American Chemical Society},");
    expect(expandedRes.cleanedText).toContain(
      "journal = {Proceedings of the National Academy of Sciences of the United States of America},",
    );

    const preservedRes = cleanAndNormalizeBibliography({
      rawText: rawBib,
      journalStyle: "preserve",
      textEncoding: "preserve",
    });
    expect(preservedRes.stats.journalsNormalized).toBe(0);
    expect(preservedRes.cleanedText).toContain("journal = {JACS},");
    expect(preservedRes.cleanedText).toContain("journal = {PNAS},");
  });

  it("converts Unicode diacritics, chemical formulas, reactions, and mixed LaTeX+Unicode to canonical BibTeX LaTeX without double-escaping", () => {
    const rawBib = `
@article{chem2024,
  title = {Equilibrium N₂ + 3 H₂ ⇌ 2 NH₃ over α-Fe₂O₃ and \\ce{TiO2} with [Cu(NH₃)₄]²⁺, ¹³CO₂, and CuSO₄·5H₂O},
  author = {Schrödinger, Erwin and Erdős, Pál and Štěpánek, Petr and M{\\"u}ller, Hans and Smith, JA and {Consortium for Féret Catalysis}},
  journal = {Org. Biomol. Chem.},
  year = {2024}
}
`;

    const res = cleanAndNormalizeBibliography({
      rawText: rawBib,
      journalStyle: "expanded_full",
      textEncoding: "bibtex_latex",
    });

    expect(res.cleanedText).toContain(
      "title = {Equilibrium \\ce{N2 + 3 H2 <=> 2 NH3} over $\\alpha$-\\ce{Fe2O3} and \\ce{TiO2} with \\ce{[Cu(NH3)4]^2+}, \\ce{^{13}CO2}, and \\ce{CuSO4.5H2O}},",
    );
    expect(res.cleanedText).not.toContain("\\textbackslash");
    expect(res.cleanedText).toContain(
      "author = {Schr{\\\"o}dinger, Erwin and Erd{\\H{o}}s, P{\\'a}l and {\\v{S}}t{\\v{e}}p{\\'a}nek, Petr and M{\\\"u}ller, Hans and Smith, JA and {Consortium for F{\\'e}ret Catalysis}},",
    );
    expect(res.cleanedText).toContain("journal = {Organic \\& Biomolecular Chemistry},");
    expect(res.stats.titlesNormalized).toBe(1);
    expect(res.stats.authorListsNormalized).toBe(1);
    expect(res.stats.chemicalFormulasConverted).toBeGreaterThanOrEqual(4);
  });

  it("leaves titles and author encodings verbatim when textEncoding is preserve", () => {
    const rawBib = `
@article{verbatim2024,
  title = {Mixed \\ce{Fe2O3} and α-Al₂O₃ Catalysts by Schr{\\"o}dinger},
  author = {Schr{\\"o}dinger, Erwin and Ångström, Anders},
  journal = {Journal of Catalysis},
  year = {2024}
}
`;

    const res = cleanAndNormalizeBibliography({
      rawText: rawBib,
      journalStyle: "iso4_abbrev",
      textEncoding: "preserve",
    });

    expect(res.stats.journalsNormalized).toBe(1);
    expect(res.stats.titlesNormalized).toBe(0);
    expect(res.stats.authorListsNormalized).toBe(0);
    expect(res.cleanedText).toContain("journal = {J. Catal.},");
    expect(res.cleanedText).toContain(
      "title = {Mixed \\ce{Fe2O3} and α-Al₂O₃ Catalysts by Schr{\\\"o}dinger},",
    );
    expect(res.cleanedText).toContain("author = {Schr{\\\"o}dinger, Erwin and Ångström, Anders},");
  });

  it("respects upgradePreprints: false while still performing lossless same-tier deduplication", () => {
    const rawBib = `
@misc{chen2023v1,
  title = {Photocatalytic \\ce{H2O2} Evolution on Covalent Triazine Frameworks},
  author = {Chen, Lin and Wang, Hao},
  year = {2023},
  eprint = {2308.09999v1},
  archivePrefix = {arXiv},
  file = {/pdfs/chen_v1.pdf},
  keywords = {CTF}
}
@misc{chen2023v2,
  title = {Photocatalytic \\ce{H2O2} Evolution on Covalent Triazine Frameworks},
  author = {Chen, Lin and Wang, Hao},
  year = {2023},
  eprint = {2308.09999v2},
  archivePrefix = {arXiv},
  file = {/pdfs/chen_v2.pdf},
  keywords = {H2O2}
}
@article{chen2024natchem,
  title = {Photocatalytic \\ce{H2O2} Evolution on Covalent Triazine Frameworks},
  author = {Chen, Lin and Wang, Hao},
  journal = {Nature Chemistry},
  year = {2024},
  volume = {16},
  pages = {210--218},
  doi = {10.1038/s41557-024-01444-z},
  eprint = {2308.09999}
}
`;

    const res = cleanAndNormalizeBibliography({
      rawText: rawBib,
      upgradePreprints: false,
      journalStyle: "iso4_abbrev",
      textEncoding: "unicode",
    });

    expect(res.stats.totalInputEntries).toBe(3);
    expect(res.stats.upgradedPreprints).toBe(0);
    expect(res.stats.duplicatesCollapsed).toBe(1);
    expect(res.stats.unmatchedPreprints).toBe(1);
    expect(res.stats.totalOutputEntries).toBe(2);
    expect(res.stats.preservedPdfCount).toBe(2);
    expect(res.cleanedText).toContain("@misc{chen2023v2,");
    expect(res.cleanedText).toContain("@article{chen2024natchem,");
    expect(res.cleanedText).toContain("journal = {Nat. Chem.},");
  });

  it("supports citeKeyStrategy: preserve-preprint so active manuscript citations do not break on upgrade", () => {
    const rawBib = `
@misc{miller2022arxiv,
  title = {Machine-Learned Interatomic Potentials for \\ce{Li3PS4} Solid Electrolytes},
  author = {Miller, Evan and Zhao, Qian},
  year = {2022},
  eprint = {2211.04455},
  archivePrefix = {arXiv}
}
@article{miller2023npj,
  title = {Machine-Learned Interatomic Potentials for \\ce{Li3PS4} Solid Electrolytes},
  author = {Miller, Evan and Zhao, Qian},
  journal = {npj Computational Materials},
  year = {2023},
  volume = {9},
  pages = {88},
  doi = {10.1038/s41524-023-01044-1}
}
`;

    const res = cleanAndNormalizeBibliography({
      rawText: rawBib,
      citeKeyStrategy: "preserve-preprint",
      journalStyle: "iso4_abbrev",
      textEncoding: "unicode",
    });

    expect(res.stats.upgradedPreprints).toBe(1);
    expect(res.cleanedText).toContain("@article{miller2022arxiv,");
    expect(res.cleanedText).toContain("ids = {miller2023npj},");
    expect(res.cleanedText).toContain("journal = {npj Comput. Mater.},");
    expect(res.cleanedText).toContain("doi = {10.1038/s41524-023-01044-1},");
    expect(res.cleanedText).toContain("Li₃PS₄");
  });

  it("handles mixed BibTeX + RIS cross-format preprint upgrading under format: auto", () => {
    const mixedInput = `
@misc{gomez2023arxiv,
  title = {Electrochemical \\ce{N2} Fixation on \\ce{MoS2} Nanosheets},
  author = {G{\\'o}mez, Carlos and Silva, Helena},
  year = {2023},
  eprint = {2303.07788},
  archivePrefix = {arXiv},
  keywords = {nitrogen-reduction}
}

TY  - JOUR
ID  - gomez2024chemsci
TI  - Electrochemical N2 Fixation on MoS2 Nanosheets
AU  - Gómez, Carlos
AU  - Silva, Helena
JO  - Chemical Science
PY  - 2024
VL  - 15
SP  - 3310
EP  - 3320
DO  - 10.1039/D4SC00123A
ER  - 
`;

    const res = cleanAndNormalizeBibliography({
      rawText: mixedInput,
      format: "auto",
      journalStyle: "iso4_abbrev",
      textEncoding: "unicode",
      upgradePreprints: true,
    });

    expect(res.stats.isMixedFormatInput).toBe(true);
    expect(res.stats.inputBibtexEntries).toBe(1);
    expect(res.stats.inputRisEntries).toBe(1);
    expect(res.stats.upgradedPreprints).toBe(1);
    expect(res.stats.totalOutputEntries).toBe(1);
    expect(res.cleanedText).toContain("journal = {Chem. Sci.},");
    expect(res.cleanedText).toContain("keywords = {nitrogen-reduction},");
  });

  it("is strictly idempotent on a second pass in both unicode/iso4_abbrev and bibtex_latex/expanded_full modes", () => {
    const messyBib = `
@misc{dup_pre,
  title = {Operando {XRD} of \\ce{Co3O4} Spinels by M{\\"o}ller},
  author = {M{\\"o}ller, Lars},
  year = {2023},
  eprint = {2301.01010},
  archivePrefix = {arXiv}
}
@article{pub_jour,
  title = {Operando XRD of Co₃O₄ Spinels by Möller},
  author = {Möller, Lars},
  journal = {Org. Biomol. Chem.},
  year = {2024},
  volume = {22},
  pages = {100--112},
  doi = {10.1039/d4ob00001a}
}
`;

    const unicodePass1 = cleanAndNormalizeBibliography({
      rawText: messyBib,
      journalStyle: "iso4_abbrev",
      textEncoding: "unicode",
    });
    const unicodePass2 = cleanAndNormalizeBibliography({
      rawText: unicodePass1.cleanedText,
      journalStyle: "iso4_abbrev",
      textEncoding: "unicode",
    });
    expect(unicodePass2.cleanedText).toBe(unicodePass1.cleanedText);
    expect(unicodePass2.changeLog).toHaveLength(0);
    expect(unicodePass2.stats.totalFieldChanges).toBe(0);

    const latexPass1 = cleanAndNormalizeBibliography({
      rawText: messyBib,
      journalStyle: "expanded_full",
      textEncoding: "bibtex_latex",
      protectAcronymsInBibtex: true,
    });
    expect(latexPass1.cleanedText).toContain("{XRD}");
    expect(latexPass1.cleanedText).toContain("\\ce{Co3O4}");
    expect(latexPass1.cleanedText).toContain("Organic \\& Biomolecular Chemistry");

    const latexPass2 = cleanAndNormalizeBibliography({
      rawText: latexPass1.cleanedText,
      journalStyle: "expanded_full",
      textEncoding: "bibtex_latex",
      protectAcronymsInBibtex: true,
    });
    expect(latexPass2.cleanedText).toBe(latexPass1.cleanedText);
    expect(latexPass2.changeLog).toHaveLength(0);
    expect(latexPass2.stats.totalFieldChanges).toBe(0);
  });

  it("handles empty, whitespace, and comment-only inputs gracefully and exposes helper utilities", () => {
    const emptyBib = cleanAndNormalizeBibliography({
      rawText: "   \n  @comment{Generated by JabRef}  \n ",
      format: "auto",
    });
    expect(emptyBib.detectedFormat).toBe("bibtex");
    expect(emptyBib.cleanedText).toBe("");
    expect(emptyBib.stats.totalInputEntries).toBe(0);
    expect(emptyBib.stats.totalOutputEntries).toBe(0);
    expect(emptyBib.changeLog).toEqual([]);
    expect(emptyBib.markdownDiffReport).toContain("No modifications required");

    expect(detectBibliographyFormat("TY  - JOUR\nTI  - Test\nER  - ")).toBe("ris");
    expect(detectBibliographyFormat("@article{k, title={T}}")).toBe("bibtex");
    expect(normalizeAcademicTextEncoding("Schr{\\\"o}dinger \\ce{H2SO4}", "unicode")).toBe(
      "Schrödinger H₂SO₄",
    );
  });
});
