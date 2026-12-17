import { describe, expect, it } from "vitest";
import {
  classifyCitationContexts,
  classifySingleCitationSentence,
  extractCitationMarkers,
  segmentAcademicSentences,
} from "./citationContextIntent.js";

describe("citationContextIntent — In-Text Citation Context & Polarity Classifier", () => {
  it("extracts numeric bracket citations with range expansion while rejecting chemical and crystallographic brackets", () => {
    const sentence =
      "At [H+] = 0.1 M, [12]annulene derivatives adsorbed on the Pt [111] facet were benchmarked against prior catalysts [3-5, 8] and kinetic tables [Refs. 12, 14–16] published since [2022].";

    const markers = extractCitationMarkers(sentence);
    expect(markers).toHaveLength(2);
    expect(markers[0]?.raw).toBe("[3-5, 8]");
    expect(markers[0]?.style).toBe("numeric_bracket");
    expect(markers[0]?.keys).toEqual(["3", "4", "5", "8"]);

    expect(markers[1]?.raw).toBe("[Refs. 12, 14–16]");
    expect(markers[1]?.keys).toEqual(["12", "14", "15", "16"]);
  });

  it("extracts parenthetical and narrative author-year markers and normalizes canonical keys", () => {
    const sentence =
      "Building upon Suzuki and Miyaura (1979), cross-coupling protocols (e.g., Chen et al., 2021, 2023; García-Pérez and Müller, 2024a, p. 42) outperformed earlier conditions (Fig. 2) reported in (May, 2024).";

    const markers = extractCitationMarkers(sentence);
    expect(markers).toHaveLength(2);

    expect(markers[0]?.style).toBe("narrative_author_year");
    expect(markers[0]?.raw).toBe("Suzuki and Miyaura (1979)");
    expect(markers[0]?.keys).toEqual(["Suzuki & Miyaura, 1979"]);

    expect(markers[1]?.style).toBe("author_year_paren");
    expect(markers[1]?.keys).toEqual([
      "Chen et al., 2021",
      "Chen et al., 2023",
      "García-Pérez & Müller, 2024a",
    ]);
  });

  it("segments academic prose across abbreviations, decimals, and IMRaD section headings", () => {
    const manuscript = [
      "# 1. Introduction",
      "Dr. J. Smith et al. (2023) reviewed heterogeneous catalysis (e.g., Pd/C and Pt/Al2O3) at 25.5 °C (see Fig. 1). Transition-metal nanoparticles remain central to industrial hydrogenation [1, 2].",
      "",
      "## 2. Experimental Section",
      "Supports were calcined at 500 °C for 4 h without additives. Ligand precursors were prepared following Wang et al. (2022).",
    ].join("\n");

    const segmented = segmentAcademicSentences(manuscript);
    expect(segmented).toHaveLength(4);
    expect(segmented[0]?.sectionHint).toBe("introduction");
    expect(segmented[0]?.text).toContain("Dr. J. Smith et al. (2023)");
    expect(segmented[0]?.text).toContain("(see Fig. 1).");
    expect(segmented[1]?.sectionHint).toBe("introduction");
    expect(segmented[2]?.sectionHint).toBe("methods");
    expect(segmented[3]?.sectionHint).toBe("methods");
  });

  it("classifies background contexts and distinguishes neutral surveys from positive seminal praise", () => {
    const report = classifyCitationContexts(
      "Over the past decade, metal-organic frameworks have been extensively studied for gas separation [1-3]. " +
        "The seminal work of Yaghi et al. (1995) established reticular synthesis of crystalline porous architectures. " +
        "Zeolite membranes exhibit microporous channels [4]."
    );

    expect(report.citingSentenceCount).toBe(3);
    expect(report.contexts[0]?.intent).toBe("background");
    expect(report.contexts[0]?.polarity).toBe("neutral");

    expect(report.contexts[1]?.intent).toBe("background");
    expect(report.contexts[1]?.polarity).toBe("positive");
    expect(report.contexts[1]?.matchedCues).toContain("seminal work");

    // Cue-free descriptive sentence defaults deterministically to background / neutral
    expect(report.contexts[2]?.intent).toBe("background");
    expect(report.contexts[2]?.polarity).toBe("neutral");
  });

  it("classifies methodology contexts for synthetic procedures and computational setups", () => {
    const text = [
      "The salen ligand was synthesized according to the literature procedure of Jacobsen et al. (1991) with minor modifications.",
      "Spin-polarized DFT calculations were performed using the PBE functional [18] and PAW potentials implemented in VASP (Kresse & Furthmüller, 1996).",
    ].join(" ");

    const report = classifyCitationContexts(text);
    expect(report.citingSentenceCount).toBe(2);
    for (const ctx of report.contexts) {
      expect(ctx.intent).toBe("methodology");
      expect(ctx.scores.methodology).toBeGreaterThan(ctx.scores.background);
      expect(ctx.confidence).toBeGreaterThan(0.75);
    }
    expect(report.contexts[1]?.citationKeys).toEqual([
      "18",
      "Kresse & Furthmüller, 1996",
    ]);
  });

  it("classifies corroboration contexts with positive polarity when results validate prior studies", () => {
    const text =
      "Our measured apparent activation barrier of 52.4 kJ/mol is in excellent agreement with prior microkinetic simulations [12] and strongly corroborates the associative mechanism proposed by Liu et al. (2024).";

    const result = classifySingleCitationSentence(text);
    expect(result.intent).toBe("corroboration");
    expect(result.polarity).toBe("positive");
    expect(result.polarityScore).toBeGreaterThan(0.5);
    expect(result.confidence).toBeGreaterThan(0.85);
    expect(result.matchedCues).toContain("in excellent agreement with");
  });

  it("classifies contrast_limitation contexts and flips negated corroboration cues into negative contrast", () => {
    const text = [
      "However, conventional Ni/Al2O3 catalysts [7, 8] suffer from severe leaching and rapid deactivation under steam.",
      "Our operando IR spectra are not in good agreement with the formate-mediated pathway of Kim et al. (2020).",
    ].join(" ");

    const report = classifyCitationContexts(text);
    expect(report.citingSentenceCount).toBe(2);

    const limitationCtx = report.contexts[0]!;
    expect(limitationCtx.intent).toBe("contrast_limitation");
    expect(limitationCtx.polarity).toBe("negative");
    expect(limitationCtx.polarityScore).toBeLessThan(-0.5);

    const negatedCtx = report.contexts[1]!;
    expect(negatedCtx.intent).toBe("contrast_limitation");
    expect(negatedCtx.polarity).toBe("negative");
    expect(negatedCtx.scores.corroboration).toBe(0);
    expect(negatedCtx.matchedCues).toContain("not in good agreement with");
  });

  it("resolves intra-sentence multi-clause marker attributions and unifies per-reference profiles", () => {
    const manuscript = [
      "Following the solvothermal protocol of Wang et al. (2021), we prepared the Cu-BTC precursor, whereas conventional impregnation routes [19] suffered from severe sintering.",
      "Furthermore, our XRD lattice parameters are consistent with (Wang et al., 2021) across three independent batches.",
      "Uncited bridging sentences without any markers are counted in totalSentences but excluded from contexts.",
    ].join(" ");

    const report = classifyCitationContexts(manuscript);
    expect(report.totalSentences).toBe(3);
    expect(report.citingSentenceCount).toBe(2);

    // Clause-level disambiguation inside sentence 0
    const compoundCtx = report.contexts[0]!;
    expect(compoundCtx.markerAttributions).toHaveLength(2);
    expect(compoundCtx.markerAttributions[0]?.keys).toEqual(["Wang et al., 2021"]);
    expect(compoundCtx.markerAttributions[0]?.intent).toBe("methodology");
    expect(compoundCtx.markerAttributions[1]?.keys).toEqual(["19"]);
    expect(compoundCtx.markerAttributions[1]?.intent).toBe("contrast_limitation");
    expect(compoundCtx.markerAttributions[1]?.polarity).toBe("negative");

    // Reference profile unifies narrative `Wang et al. (2021)` and parenthetical `(Wang et al., 2021)`
    const wangProfile = report.referenceProfiles.find((p) => p.key === "Wang et al., 2021");
    expect(wangProfile).toBeDefined();
    expect(wangProfile?.totalMentions).toBe(2);
    expect(wangProfile?.intentBreakdown.methodology).toBe(1);
    expect(wangProfile?.intentBreakdown.corroboration).toBe(1);
    expect(wangProfile?.sentenceIndices).toEqual([0, 1]);

    const ref19Profile = report.referenceProfiles.find((p) => p.key === "19");
    expect(ref19Profile?.dominantIntent).toBe("contrast_limitation");
    expect(ref19Profile?.dominantPolarity).toBe("negative");
  });

  it("handles empty or uncited text cleanly and preserves deterministic confidence ordering", () => {
    const emptyReport = classifyCitationContexts("   ");
    expect(emptyReport.totalSentences).toBe(0);
    expect(emptyReport.citingSentenceCount).toBe(0);
    expect(emptyReport.contexts).toEqual([]);

    const bare = classifySingleCitationSentence(" Porous carbons store hydrogen [1]. ");
    const singleCue = classifySingleCitationSentence(
      "This trend is consistent with prior calorimetry [1]."
    );
    const strongMultiCue = classifySingleCitationSentence(
      "This trend is in excellent agreement with prior calorimetry [1], strongly corroborates DFT [2], and confirms the mechanism."
    );

    expect(strongMultiCue.confidence).toBeGreaterThan(singleCue.confidence);
    expect(singleCue.confidence).toBeGreaterThan(bare.confidence);
  });
});
