import { describe, expect, it } from "vitest";
import {
  alignSchwartzHearstLongForm,
  extractAcronymDefinitions,
  isValidShortForm,
} from "./acronymGlossaryExtractor.js";

describe("acronymGlossaryExtractor", () => {
  it("aligns standard Long Form (LF) definitions with exact character indices and [p.X] provenance", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 1,
        text: "We first introduce the canonical Long Form (LF) alongside high-performance liquid chromatography (HPLC) and density functional theory (DFT).",
      },
    ]);

    expect(result.conflicts).toHaveLength(0);
    expect(result.entries.map((e) => e.acronym)).toEqual(["DFT", "HPLC", "LF"]);

    const lf = result.entries.find((e) => e.acronym === "LF")!;
    expect(lf.longForm).toBe("Long Form");
    expect(lf.firstDefinedPage).toBe(1);
    expect(lf.provenance).toBe("[p.1]");
    expect(lf.formattedEntry).toBe("LF: Long Form [p.1]");
    expect(lf.firstPattern).toBe("long_first");
    expect(lf.occurrences[0].characterIndices).toEqual([0, 5]);

    const hplc = result.entries.find((e) => e.acronym === "HPLC")!;
    expect(hplc.longForm).toBe("high-performance liquid chromatography");
    expect(hplc.occurrences[0].characterIndices).toEqual([0, 5, 17, 24]);
  });

  it("aligns inverted LF (Long Form) definitions including parenthetical introducers", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 2,
        text: "Throughout our benchmark, LF (Long Form), NMR (nuclear magnetic resonance), and TEM (i.e., transmission electron microscopy) are evaluated.",
      },
    ]);

    expect(result.entries).toHaveLength(3);

    const lf = result.entries.find((e) => e.acronym === "LF")!;
    expect(lf.longForm).toBe("Long Form");
    expect(lf.firstDefinedPage).toBe(2);
    expect(lf.provenance).toBe("[p.2]");
    expect(lf.firstPattern).toBe("short_first");

    const nmr = result.entries.find((e) => e.acronym === "NMR")!;
    expect(nmr.longForm).toBe("nuclear magnetic resonance");
    expect(nmr.firstPattern).toBe("short_first");

    const tem = result.entries.find((e) => e.acronym === "TEM")!;
    expect(tem.longForm).toBe("transmission electron microscopy");
    expect(tem.firstPattern).toBe("short_first");
  });

  it("disambiguates multi-word initialisms from single-word internal letter traps", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 3,
        text: "In situ surface-enhanced Raman spectroscopy (SERS) probed the catalytic cycle (CC) over activated alumina (AA).",
      },
    ]);

    const byAcronym = new Map(result.entries.map((e) => [e.acronym, e.longForm]));
    expect(byAcronym.get("SERS")).toBe("surface-enhanced Raman spectroscopy");
    expect(byAcronym.get("CC")).toBe("catalytic cycle");
    expect(byAcronym.get("AA")).toBe("activated alumina");
  });

  it("handles compound chemical names, locant prefixes, prepositional connectors, and nested parentheses", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 1,
        text: [
          "Samples of double-stranded deoxyribonucleic acid (DNA) were washed in anhydrous tetrahydrofuran (THF) and N,N-dimethylformamide (DMF).",
          "The limit of detection (LOD) followed International Union of Pure and Applied Chemistry (IUPAC) guidelines.",
          "Nanocarriers of poly(lactic-co-glycolic acid) (PLGA) and LiTFSI (lithium bis(trifluoromethanesulfonyl)imide) remained stable.",
        ].join(" "),
      },
    ]);

    const byAcronym = new Map(result.entries.map((e) => [e.acronym, e.longForm]));
    expect(byAcronym.get("DNA")).toBe("deoxyribonucleic acid");
    expect(byAcronym.get("THF")).toBe("tetrahydrofuran");
    expect(byAcronym.get("DMF")).toBe("N,N-dimethylformamide");
    expect(byAcronym.get("LOD")).toBe("limit of detection");
    expect(byAcronym.get("IUPAC")).toBe("International Union of Pure and Applied Chemistry");
    expect(byAcronym.get("PLGA")).toBe("poly(lactic-co-glycolic acid)");
    expect(byAcronym.get("LiTFSI")).toBe("lithium bis(trifluoromethanesulfonyl)imide");
  });

  it("tracks [p.X] first-definition provenance deterministically even when pages arrive unsorted", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 5,
        text: "As reiterated in the discussion, density functional theory (DFT) reproduces experimental barriers.",
      },
      {
        pageNumber: 1,
        text: "Abstract: We combine DFT (density functional theory) with microkinetic modeling.",
      },
      {
        pageNumber: 3,
        text: "Calculations used density functional theory (hereafter DFT) with a triple-zeta basis.",
      },
    ]);

    expect(result.entries).toHaveLength(1);
    const dft = result.entries[0];
    expect(dft.acronym).toBe("DFT");
    expect(dft.firstDefinedPage).toBe(1);
    expect(dft.provenance).toBe("[p.1]");
    expect(dft.formattedEntry).toBe("DFT: density functional theory [p.1]");
    expect(dft.firstPattern).toBe("short_first");
    expect(dft.hasConflict).toBe(false);
    expect(dft.occurrences.map((o) => o.provenanceTag)).toEqual(["[p.1]", "[p.3]", "[p.5]"]);
  });

  it("normalizes casing, hyphenation, and plural variants without raising false conflicts while preserving chemical symbols", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 2,
        text: "Porous metal-organic frameworks (MOFs) and high-performance liquid chromatography (HPLC) were paired with gallium arsenide (GaAs).",
      },
      {
        pageNumber: 6,
        text: "Each metal organic framework (MOF) sample was verified by High Performance Liquid Chromatography (HPLC).",
      },
    ]);

    expect(result.conflicts).toHaveLength(0);

    const mof = result.entries.find((e) => e.acronym === "MOF")!;
    expect(mof).toBeDefined();
    expect(mof.firstDefinedPage).toBe(2);
    expect(mof.provenance).toBe("[p.2]");
    expect(mof.hasConflict).toBe(false);
    expect(mof.occurrences).toHaveLength(2);

    const hplc = result.entries.find((e) => e.acronym === "HPLC")!;
    expect(hplc.hasConflict).toBe(false);

    const gaas = result.entries.find((e) => e.acronym === "GaAs")!;
    expect(gaas).toBeDefined();
    expect(gaas.longForm).toBe("gallium arsenide");
  });

  it("detects cross-page and mixed-pattern acronym definition conflicts with exact provenance tags", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 1,
        text: "Electronic energies were computed via density functional theory (DFT).",
      },
      {
        pageNumber: 2,
        text: "Section 2 defines Long Form (LF) for baseline alignment.",
      },
      {
        pageNumber: 6,
        text: "Signal denoising applied the discrete Fourier transform (DFT) to time-domain traces.",
      },
      {
        pageNumber: 8,
        text: "Training minimized LF (Loss Function) across batches.",
      },
    ]);

    expect(result.conflicts).toHaveLength(2);

    const dftEntry = result.entries.find((e) => e.acronym === "DFT")!;
    expect(dftEntry.hasConflict).toBe(true);
    expect(dftEntry.provenance).toBe("[p.1]");
    expect(dftEntry.conflictingLongForms).toEqual(["discrete Fourier transform"]);

    const dftConflict = result.conflicts.find((c) => c.acronym === "DFT")!;
    expect(dftConflict.primaryLongForm).toBe("density functional theory");
    expect(dftConflict.primaryProvenanceTag).toBe("[p.1]");
    expect(dftConflict.conflictingDefinitions).toHaveLength(1);
    expect(dftConflict.conflictingDefinitions[0].longForm).toBe("discrete Fourier transform");
    expect(dftConflict.conflictingDefinitions[0].provenanceTag).toBe("[p.6]");

    const lfConflict = result.conflicts.find((c) => c.acronym === "LF")!;
    expect(lfConflict.primaryLongForm).toBe("Long Form");
    expect(lfConflict.primaryProvenanceTag).toBe("[p.2]");
    expect(lfConflict.conflictingDefinitions[0].longForm).toBe("Loss Function");
    expect(lfConflict.conflictingDefinitions[0].provenanceTag).toBe("[p.8]");
    expect(lfConflict.conflictingDefinitions[0].pattern).toBe("short_first");
  });

  it("ignores citations, figure/table references, oxidation states, and self-referential mentions", () => {
    const result = extractAcronymDefinitions([
      {
        pageNumber: 4,
        text: [
          "Catalyst copper(II) chloride and Fe(III) oxide were characterized (Fig. 2A) and tabulated (Table 1; Eq. 3).",
          "Prior work (Smith et al., 2024) compared DFT with time-dependent DFT (DFT).",
          "Furthermore, DFT (see Section 2 for convergence criteria) converged in 18 cycles (2025).",
        ].join(" "),
      },
    ]);

    expect(result.entries).toHaveLength(0);
    expect(result.occurrences).toHaveLength(0);
    expect(result.conflicts).toHaveLength(0);
  });

  it("handles empty inputs and direct Schwartz-Hearst helper invocations deterministically", () => {
    const empty = extractAcronymDefinitions([]);
    expect(empty).toEqual({
      entries: [],
      conflicts: [],
      occurrences: [],
      formattedGlossary: [],
    });

    expect(isValidShortForm("LF")).toBe(true);
    expect(isValidShortForm("scRNA-seq")).toBe(true);
    expect(isValidShortForm("Figure")).toBe(false);
    expect(isValidShortForm("2024")).toBe(false);

    const aligned = alignSchwartzHearstLongForm(
      "EDX",
      "The elemental map was acquired by energy-dispersive X-ray spectroscopy",
      "long_first",
    );
    expect(aligned).not.toBeNull();
    expect(aligned?.longForm).toBe("energy-dispersive X-ray spectroscopy");
  });
});
