import { describe, expect, it } from "vitest";
import {
  abbreviateJournalIso4,
  abbreviateWordLtwa,
  areSameJournalTitle,
  canonicalizeJournalTitle,
  expandJournalTitle,
  getCuratedJournalCatalog,
} from "./journalAbbrevIso4.js";

describe("journalAbbrevIso4 — ISO-4 Academic Journal Abbreviation & Canonicalizer", () => {
  it("contains 200+ curated multidisciplinary, chemistry, catalysis, materials, physics, and AI journals with lossless round-trip", () => {
    const catalog = getCuratedJournalCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(200);

    const fullTitles = new Set<string>();
    const iso4Set = new Set<string>();
    const domainCounts = new Map<string, number>();

    for (const entry of catalog) {
      const fullLower = entry.fullTitle.toLowerCase();
      const isoLower = entry.iso4.toLowerCase();
      expect(fullTitles.has(fullLower)).toBe(false);
      expect(iso4Set.has(isoLower)).toBe(false);
      fullTitles.add(fullLower);
      iso4Set.add(isoLower);

      domainCounts.set(entry.domain, (domainCounts.get(entry.domain) ?? 0) + 1);

      expect(abbreviateJournalIso4(entry.fullTitle)).toBe(entry.iso4);
      expect(expandJournalTitle(entry.iso4)).toBe(entry.fullTitle);
    }

    expect(domainCounts.get("chemistry") ?? 0).toBeGreaterThanOrEqual(50);
    expect(domainCounts.get("catalysis_energy") ?? 0).toBeGreaterThanOrEqual(35);
    expect(domainCounts.get("materials") ?? 0).toBeGreaterThanOrEqual(35);
    expect(domainCounts.get("physics") ?? 0).toBeGreaterThanOrEqual(20);
    expect(domainCounts.get("ai_computing") ?? 0).toBeGreaterThanOrEqual(20);
  });

  it("bidirectionally converts flagship chemistry, catalysis, materials, physics, and AI journal titles", () => {
    const flagshipPairs: readonly [string, string][] = [
      ["Journal of the American Chemical Society", "J. Am. Chem. Soc."],
      ["Angewandte Chemie International Edition", "Angew. Chem. Int. Ed."],
      ["ACS Catalysis", "ACS Catal."],
      ["Nature Catalysis", "Nat. Catal."],
      ["Advanced Functional Materials", "Adv. Funct. Mater."],
      ["Physical Review Letters", "Phys. Rev. Lett."],
      ["Nature Machine Intelligence", "Nat. Mach. Intell."],
      [
        "IEEE Transactions on Pattern Analysis and Machine Intelligence",
        "IEEE Trans. Pattern Anal. Mach. Intell.",
      ],
      [
        "Proceedings of the National Academy of Sciences of the United States of America",
        "Proc. Natl. Acad. Sci. U. S. A.",
      ],
    ];

    for (const [fullTitle, iso4] of flagshipPairs) {
      expect(abbreviateJournalIso4(fullTitle)).toBe(iso4);
      expect(expandJournalTitle(iso4)).toBe(fullTitle);
    }
  });

  it("normalizes periodless NLM/PubMed abbreviations, compact dots, Unicode dashes, and ampersand variants", () => {
    expect(expandJournalTitle("J Am Chem Soc")).toBe(
      "Journal of the American Chemical Society"
    );
    expect(expandJournalTitle("J.Am.Chem.Soc.")).toBe(
      "Journal of the American Chemical Society"
    );
    expect(abbreviateJournalIso4("j am chem soc")).toBe("J. Am. Chem. Soc.");
    expect(
      abbreviateJournalIso4("Journal of the American Chemical Society", {
        stripPeriods: true,
      })
    ).toBe("J Am Chem Soc");

    expect(expandJournalTitle("Angew. Chem., Int. Ed.")).toBe(
      "Angewandte Chemie International Edition"
    );
    expect(abbreviateJournalIso4("Chemistry – A European Journal")).toBe(
      "Chem. Eur. J."
    );
    expect(
      abbreviateJournalIso4("ACS Sustainable Chemistry and Engineering")
    ).toBe("ACS Sustainable Chem. Eng.");
  });

  it("resolves standard community acronyms and aliases with curated_alias provenance", () => {
    const jacs = canonicalizeJournalTitle("JACS");
    expect(jacs.isCurated).toBe(true);
    expect(jacs.source).toBe("curated_alias");
    expect(jacs.canonicalFullTitle).toBe(
      "Journal of the American Chemical Society"
    );
    expect(jacs.iso4Abbreviation).toBe("J. Am. Chem. Soc.");

    expect(expandJournalTitle("PNAS")).toBe(
      "Proceedings of the National Academy of Sciences of the United States of America"
    );
    expect(expandJournalTitle("PCCP")).toBe(
      "Physical Chemistry Chemical Physics"
    );
    expect(expandJournalTitle("ChemComm")).toBe("Chemical Communications");
    expect(expandJournalTitle("NeurIPS")).toBe(
      "Advances in Neural Information Processing Systems"
    );
    expect(abbreviateJournalIso4("ICLR")).toBe(
      "Int. Conf. Learn. Represent."
    );
  });

  it("enforces ISO 4 §4.2.1 single-word and leading-article non-abbreviation rules", () => {
    expect(abbreviateJournalIso4("Nature")).toBe("Nature");
    expect(abbreviateJournalIso4("Tetrahedron")).toBe("Tetrahedron");
    expect(abbreviateJournalIso4("Organometallics")).toBe("Organometallics");
    expect(abbreviateJournalIso4("Bioinformatics")).toBe("Bioinformatics");

    // Uncurated single-word titles (with or without an initial article) must never truncate
    const catalysts = canonicalizeJournalTitle("Catalysts");
    expect(catalysts.iso4Abbreviation).toBe("Catalysts");
    expect(catalysts.source).toBe("iso4_single_word");

    const electrophoresis = canonicalizeJournalTitle("Electrophoresis");
    expect(electrophoresis.iso4Abbreviation).toBe("Electrophoresis");
    expect(electrophoresis.source).toBe("iso4_single_word");

    expect(abbreviateJournalIso4("The Lancet")).toBe("Lancet");

    // Same stem inside a multi-word title must abbreviate
    expect(abbreviateJournalIso4("Journal of Organometallic Chemistry")).toBe(
      "J. Organomet. Chem."
    );
  });

  it("applies deterministic LTWA morphological and compound-root suffix rules for uncurated titles", () => {
    expect(abbreviateWordLtwa("Tribological")).toEqual({
      original: "Tribological",
      abbreviated: "Tribol.",
      rule: "suffix_rule",
      matchedSuffix: "-ological",
    });
    expect(abbreviateWordLtwa("Oceanography")).toEqual({
      original: "Oceanography",
      abbreviated: "Oceanogr.",
      rule: "suffix_rule",
      matchedSuffix: "-ography",
    });
    expect(abbreviateWordLtwa("Chemometrics")).toEqual({
      original: "Chemometrics",
      abbreviated: "Chemom.",
      rule: "suffix_rule",
      matchedSuffix: "-ometrics",
    });
    expect(abbreviateWordLtwa("Calorimetry")).toEqual({
      original: "Calorimetry",
      abbreviated: "Calorim.",
      rule: "suffix_rule",
      matchedSuffix: "-imetry",
    });
    expect(abbreviateWordLtwa("Luminescence")).toEqual({
      original: "Luminescence",
      abbreviated: "Luminesc.",
      rule: "suffix_rule",
      matchedSuffix: "-escence",
    });
    expect(abbreviateWordLtwa("Reliability")).toEqual({
      original: "Reliability",
      abbreviated: "Reliab.",
      rule: "suffix_rule",
      matchedSuffix: "-ability",
    });

    expect(
      abbreviateJournalIso4(
        "International Journal of Photocatalysis and Tribological Luminescence"
      )
    ).toBe("Int. J. Photocatal. Tribol. Luminesc.");

    expect(
      abbreviateJournalIso4(
        "Journal of Chemometrics, Calorimetry and Geochemical Microscopy"
      )
    ).toBe("J. Chemom. Calorim. Geochem. Microsc.");
  });

  it("distinguishes section designator A from indefinite article A and abbreviates hyphenated compounds", () => {
    expect(
      abbreviateJournalIso4(
        "A Journal of Photobiology Part A: Empirical Mechanics"
      )
    ).toBe("J. Photobiol. Part A: Empir. Mech.");

    expect(
      abbreviateJournalIso4(
        "Journal of Solid-State High-Temperature Electrocatalysis"
      )
    ).toBe("J. Solid-State High-Temp. Electrocatal.");
  });

  it("expands uncurated ISO-4 abbreviations using positional LTWA token grammar and respects fallback toggle", () => {
    expect(expandJournalTitle("Eur. J. Comput. Mech.")).toBe(
      "European Journal of Computational Mechanics"
    );
    expect(expandJournalTitle("Int. J. Quantum Photochem.")).toBe(
      "International Journal of Quantum Photochemistry"
    );
    expect(
      expandJournalTitle("Int. J. Quantum Photochem.", {
        allowHeuristicFallback: false,
      })
    ).toBe("Int. J. Quantum Photochem.");
  });

  it("verifies cross-format equivalence with areSameJournalTitle without conflating distinct series", () => {
    expect(
      areSameJournalTitle(
        "JACS",
        "The Journal of the American Chemical Society"
      )
    ).toBe(true);
    expect(areSameJournalTitle("J Am Chem Soc", "J. Am. Chem. Soc.")).toBe(
      true
    );
    expect(
      areSameJournalTitle("J. Mater. Chem. A", "Journal of Materials Chemistry C")
    ).toBe(false);
    expect(
      areSameJournalTitle("Angew. Chem.", "Angew. Chem. Int. Ed.")
    ).toBe(false);
    expect(areSameJournalTitle("", "   ")).toBe(false);
  });
});
