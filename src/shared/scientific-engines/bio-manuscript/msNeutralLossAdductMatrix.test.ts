import { describe, expect, it } from "vitest";
import {
  CANONICAL_ADDUCT_DEFINITIONS,
  CANONICAL_NEUTRAL_LOSSES,
  CARBON13_CARBON12_MASS_DIFF_DA,
  ELECTRON_MASS_DA,
  NEUTRAL_LOSS_BY_ID,
  analyzeMsNeutralLossAdductNetwork,
  computeAdductMzFromNeutralMass,
  computeExactMonoisotopicMass,
  inferNeutralMassFromAdductMz,
  resolveMzToleranceDa,
} from "./msNeutralLossAdductMatrix.js";

describe("msNeutralLossAdductMatrix — ESI / EI Pairwise Adduct & Neutral-Loss Difference Network", () => {
  it("embeds 35+ canonical neutral losses and exact IUPAC monoisotopic adduct physics", () => {
    expect(CANONICAL_NEUTRAL_LOSSES.length).toBeGreaterThanOrEqual(35);
    expect(CANONICAL_ADDUCT_DEFINITIONS.length).toBeGreaterThanOrEqual(20);

    const seenIds = new Set<string>();
    for (const loss of CANONICAL_NEUTRAL_LOSSES) {
      expect(seenIds.has(loss.id)).toBe(false);
      seenIds.add(loss.id);
      expect(loss.exactMassDa).toBeGreaterThan(1.0);
    }

    // Verify all 12 benchmark neutral losses explicitly required in Slice 5
    expect(NEUTRAL_LOSS_BY_ID.H2O!.exactMassDa).toBeCloseTo(18.010565, 6);
    expect(NEUTRAL_LOSS_BY_ID.NH3!.exactMassDa).toBeCloseTo(17.026549, 6);
    expect(NEUTRAL_LOSS_BY_ID.CO!.exactMassDa).toBeCloseTo(27.994915, 6);
    expect(NEUTRAL_LOSS_BY_ID.C2H4!.exactMassDa).toBeCloseTo(28.0313, 6);
    expect(NEUTRAL_LOSS_BY_ID.CO2!.exactMassDa).toBeCloseTo(43.989829, 6);
    expect(NEUTRAL_LOSS_BY_ID.HCOOH!.exactMassDa).toBeCloseTo(46.005479, 6);
    expect(NEUTRAL_LOSS_BY_ID.AcOH!.exactMassDa).toBeCloseTo(60.021129, 6);
    expect(NEUTRAL_LOSS_BY_ID.SO3!.exactMassDa).toBeCloseTo(79.956815, 6);
    expect(NEUTRAL_LOSS_BY_ID.HCl!.exactMassDa).toBeCloseTo(35.976678, 6);
    expect(NEUTRAL_LOSS_BY_ID.HBr!.exactMassDa).toBeCloseTo(79.926163, 6);
    expect(NEUTRAL_LOSS_BY_ID.Boc!.exactMassDa).toBeCloseTo(100.05243, 5);
    expect(NEUTRAL_LOSS_BY_ID.hexose!.exactMassDa).toBeCloseTo(162.052823, 5);

    // Parenthetical formula parser consistency: (CH3)3CCOOH === C5H10O2
    expect(computeExactMonoisotopicMass("(CH3)3CCOOH")).toBeCloseTo(
      computeExactMonoisotopicMass("C5H10O2"),
      10,
    );

    // Round-trip forward & inverse adduct equations including electron rest mass
    const mDff = computeExactMonoisotopicMass("C6H4O3"); // 124.016044 Da
    expect(computeAdductMzFromNeutralMass(mDff, "[M+H]+")).toBeCloseTo(
      125.02332044,
      7,
    );
    for (const adduct of [
      "[M+H]+",
      "[M+Na]+",
      "[M+K]+",
      "[M+NH4]+",
      "[2M+Na]+",
      "[M+2H]2+",
      "[M-H]-",
      "[M+Cl]-",
      "[M]+.",
    ] as const) {
      const mz = computeAdductMzFromNeutralMass(mDff, adduct);
      expect(inferNeutralMassFromAdductMz(mz, adduct)).toBeCloseTo(mDff, 10);
    }
  });

  it("identifies [M+H]+ <-> [M+NH4]+ / [M+Na]+ / [M+K]+ / [2M+Na]+ / [M+2H]2+ adduct network and infers exact M", () => {
    // Caffeine C8H10N4O2: exact monoisotopic neutral M = 194.08037558 Da
    const trueM = computeExactMonoisotopicMass("C8H10N4O2");
    expect(trueM).toBeCloseTo(194.080376, 6);

    // Unsorted Orbitrap peak list with realistic sub-1.5 ppm centroid jitter + unrelated background ions
    const peaks = [
      {
        mz: computeAdductMzFromNeutralMass(trueM, "[M+Na]+") * (1 + 0.9e-6),
        intensity: 48_000,
      },
      { mz: 149.0233, intensity: 6_500 }, // phthalate plasticizer background peak
      {
        mz: computeAdductMzFromNeutralMass(trueM, "[2M+Na]+") * (1 - 1.1e-6),
        intensity: 19_500,
      },
      {
        mz: computeAdductMzFromNeutralMass(trueM, "[M+H]+") * (1 + 0.4e-6),
        intensity: 120_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(trueM, "[M+K]+") * (1 - 0.8e-6),
        intensity: 16_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(trueM, "[M+NH4]+") * (1 + 1.2e-6),
        intensity: 31_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(trueM, "[M+2H]2+") * (1 - 0.5e-6),
        intensity: 9_000,
      },
    ];

    const result = analyzeMsNeutralLossAdductNetwork({
      peaks,
      polarity: "positive",
      tolerancePpm: 5.0,
    });

    const pairLabels = new Set(result.adductPairMatches.map((m) => m.pairLabel));
    expect(pairLabels.has("[M+H]+ <-> [M+Na]+")).toBe(true);
    expect(pairLabels.has("[M+H]+ <-> [M+K]+")).toBe(true);
    expect(pairLabels.has("[M+H]+ <-> [M+NH4]+")).toBe(true);
    expect(pairLabels.has("[M+H]+ <-> [2M+Na]+")).toBe(true);
    expect(pairLabels.has("[M+2H]2+ <-> [M+H]+")).toBe(true);

    // No spurious dimer-only half-mass ghost candidate (M/2 ~ 97.04 Da)
    expect(result.inferredNeutralCandidates).toHaveLength(1);
    const best = result.bestNeutralCandidate!;
    expect(best).not.toBeNull();
    expect(best.neutralMassDa).toBeCloseTo(trueM, 3);
    expect(
      (Math.abs(best.neutralMassDa - trueM) / trueM) * 1e6,
    ).toBeLessThan(1.5);
    expect(best.adductLabels).toEqual([
      "[M+2H]2+",
      "[M+H]+",
      "[M+NH4]+",
      "[M+Na]+",
      "[M+K]+",
      "[2M+Na]+",
    ]);
    expect(best.hasAnchorAdduct).toBe(true);
    expect(best.confidenceScore).toBeGreaterThan(0.9);
  });

  it("discriminates isobaric HRMS mass defects at 28 Da (CO vs N2 vs C2H4) and 80 Da (SO3 vs HPO3 vs HBr)", () => {
    const precursorMz = 360.1442;
    const hrmsSpectrum = [
      { mz: precursorMz, intensity: 100_000 },
      { mz: precursorMz - NEUTRAL_LOSS_BY_ID.CO!.exactMassDa, intensity: 64_000 },
      {
        mz: precursorMz - NEUTRAL_LOSS_BY_ID.C2H4!.exactMassDa,
        intensity: 41_000,
      },
      {
        mz: precursorMz - NEUTRAL_LOSS_BY_ID.SO3!.exactMassDa,
        intensity: 53_000,
      },
    ];

    // Strict 5 ppm Orbitrap window resolves CO (27.9949 Da), C2H4 (28.0313 Da), and SO3 (79.9568 Da) unambiguously
    const hrmsRes = analyzeMsNeutralLossAdductNetwork({
      peaks: hrmsSpectrum,
      tolerancePpm: 5.0,
    });
    const matchedIds = hrmsRes.neutralLossMatches
      .filter((m) => Math.abs(m.precursorMz - precursorMz) < 1e-6)
      .map((m) => m.lossId)
      .sort();
    expect(matchedIds).toEqual(["C2H4", "CO", "SO3"]);

    // Under a wide 0.05 Da quadrupole unit-mass window, a single -27.9949 Da drop overlaps CO, N2, and C2H4
    const unitMassRes = analyzeMsNeutralLossAdductNetwork({
      peaks: [
        { mz: precursorMz, intensity: 100_000 },
        { mz: precursorMz - 27.994915, intensity: 64_000 },
      ],
      toleranceDa: 0.05,
    });
    const unitIds = unitMassRes.neutralLossMatches.map((m) => m.lossId).sort();
    expect(unitIds).toEqual(["C2H4", "CO", "N2"]);
  });

  it("reconstructs multi-step Boc / AcOH / H2O / CO2 and rutin hexose / deoxyhexose sequential cascades", () => {
    // Quercetin-3-O-rutinoside (rutin, C27H30O16): exact M = 610.153385 Da
    const rutinM = computeExactMonoisotopicMass("C27H30O16");
    const rutinMH = computeAdductMzFromNeutralMass(rutinM, "[M+H]+");
    const rutinMNa = computeAdductMzFromNeutralMass(rutinM, "[M+Na]+");
    const afterRhamnose = rutinMH - NEUTRAL_LOSS_BY_ID.deoxyhexose!.exactMassDa; // -146.0579 Da
    const quercetinMH = afterRhamnose - NEUTRAL_LOSS_BY_ID.hexose!.exactMassDa; // -162.0528 Da -> 303.0505
    const afterWater = quercetinMH - NEUTRAL_LOSS_BY_ID.H2O!.exactMassDa;
    const afterCo = afterWater - NEUTRAL_LOSS_BY_ID.CO!.exactMassDa;

    const rutinRes = analyzeMsNeutralLossAdductNetwork({
      peaks: [
        { mz: rutinMNa, intensity: 42_000 },
        { mz: rutinMH, intensity: 100_000 },
        { mz: afterRhamnose, intensity: 68_000 },
        { mz: quercetinMH, intensity: 91_000 },
        { mz: afterWater, intensity: 25_000 },
        { mz: afterCo, intensity: 18_000 },
      ],
      tolerancePpm: 5.0,
    });

    expect(rutinRes.bestNeutralCandidate).not.toBeNull();
    expect(rutinRes.bestNeutralCandidate!.neutralMassDa).toBeCloseTo(rutinM, 4);
    expect(
      rutinRes.bestNeutralCandidate!.linkedNeutralLosses.some(
        (l) => l.fromAdduct === "[M+H]+" && l.match.lossId === "deoxyhexose",
      ),
    ).toBe(true);

    // Full 4-step glycosidic + aglycone cascade: deoxyhexose -> hexose -> H2O -> CO
    expect(rutinRes.neutralLossChains.length).toBeGreaterThanOrEqual(1);
    const topChain = rutinRes.neutralLossChains[0]!;
    expect(topChain.lossIds).toEqual(["deoxyhexose", "hexose", "H2O", "CO"]);
    expect(topChain.totalExpectedLossDa).toBeCloseTo(
      146.057909 + 162.052823 + 18.010565 + 27.994915,
      4,
    );

    // Boc-protected O-acetyl amino acid cascade: -Boc (100.0524) -> -AcOH (60.0211) -> -HCOOH (46.0055)
    const bocStartMz = 348.1653;
    const afterBoc = bocStartMz - NEUTRAL_LOSS_BY_ID.Boc!.exactMassDa;
    const afterAcOH = afterBoc - NEUTRAL_LOSS_BY_ID.AcOH!.exactMassDa;
    const afterFormic = afterAcOH - NEUTRAL_LOSS_BY_ID.HCOOH!.exactMassDa;

    const bocRes = analyzeMsNeutralLossAdductNetwork({
      peaks: [
        { mz: bocStartMz, intensity: 85_000 },
        { mz: afterBoc, intensity: 100_000 },
        { mz: afterAcOH, intensity: 54_000 },
        { mz: afterFormic, intensity: 33_000 },
      ],
      toleranceDa: 0.003,
    });
    expect(bocRes.neutralLossChains[0]!.lossIds).toEqual([
      "Boc",
      "AcOH",
      "HCOOH",
    ]);
  });

  it("detects HCl, HBr, CO2, and NH3 losses while guarding ESI 13C M+1 satellites against false H• radical matches", () => {
    const parentMz = 410.0285;
    const mPlus1IsotopeMz = parentMz + CARBON13_CARBON12_MASS_DIFF_DA; // +1.003355 Da (13C M+1 peak)

    const res = analyzeMsNeutralLossAdductNetwork({
      peaks: [
        { mz: mPlus1IsotopeMz, intensity: 21_000 }, // weaker M+1 13C satellite
        { mz: parentMz, intensity: 100_000 }, // M+0 monoisotopic base peak
        { mz: parentMz - NEUTRAL_LOSS_BY_ID.NH3!.exactMassDa, intensity: 35_000 },
        { mz: parentMz - NEUTRAL_LOSS_BY_ID.HCl!.exactMassDa, intensity: 62_000 },
        { mz: parentMz - NEUTRAL_LOSS_BY_ID.CO2!.exactMassDa, intensity: 44_000 },
        { mz: parentMz - NEUTRAL_LOSS_BY_ID.HBr!.exactMassDa, intensity: 71_000 },
      ],
      polarity: "positive",
      toleranceDa: 0.006, // wide enough (6 mDa) that 1.003355 is within 4.5 mDa of H• (1.007825), testing the 13C guard!
    });

    const detectedLosses = res.neutralLossMatches.map((m) => m.lossId).sort();
    expect(detectedLosses).toEqual(["CO2", "HBr", "HCl", "NH3"]);
    expect(detectedLosses).not.toContain("H");
  });

  it("analyzes negative-mode ESI ([M-H]- <-> [M+Cl]- / [M+HCOO]- / [M+AcO]- / [2M-H]-) and -SO3 desulfation", () => {
    // Sulfated phenolic metabolite C14H12O6S: exact neutral M = 308.035459 Da
    const trueM = computeExactMonoisotopicMass("C14H12O6S");
    const mMinusH = computeAdductMzFromNeutralMass(trueM, "[M-H]-");

    const negRes = analyzeMsNeutralLossAdductNetwork({
      peaks: [
        { mz: mMinusH, intensity: 100_000 },
        {
          mz: computeAdductMzFromNeutralMass(trueM, "[M+Cl]-"),
          intensity: 28_000,
        },
        {
          mz: computeAdductMzFromNeutralMass(trueM, "[M+HCOO]-"),
          intensity: 52_000,
        },
        {
          mz: computeAdductMzFromNeutralMass(trueM, "[M+AcO]-"),
          intensity: 19_000,
        },
        {
          mz: computeAdductMzFromNeutralMass(trueM, "[2M-H]-"),
          intensity: 15_000,
        },
        {
          mz: mMinusH - NEUTRAL_LOSS_BY_ID.SO3!.exactMassDa,
          intensity: 74_000,
        },
      ],
      polarity: "negative",
      tolerancePpm: 5.0,
    });

    expect(negRes.bestNeutralCandidate).not.toBeNull();
    const best = negRes.bestNeutralCandidate!;
    expect(best.polarity).toBe("negative");
    expect(best.neutralMassDa).toBeCloseTo(trueM, 5);
    expect(best.adductLabels).toEqual([
      "[M-H]-",
      "[M+Cl]-",
      "[M+HCOO]-",
      "[M+AcO]-",
      "[2M-H]-",
    ]);
    expect(
      best.linkedNeutralLosses.some(
        (e) => e.fromAdduct === "[M-H]-" && e.match.lossId === "SO3",
      ),
    ).toBe(true);
  });

  it("infers EI 70 eV molecular radical cation [M]+. neutral mass and radical/neutral loss cascade", () => {
    // Benzoic acid C7H6O2 (M = 122.036779 Da): [M]+. -> -OH• (105.03349) -> -CO (77.03858) -> -C2H2 (51.02293)
    const benzoicM = computeExactMonoisotopicMass("C7H6O2");
    const mPlusDot = benzoicM - ELECTRON_MASS_DA;
    const benzoylMz = mPlusDot - NEUTRAL_LOSS_BY_ID.OH!.exactMassDa;
    const phenylMz = benzoylMz - NEUTRAL_LOSS_BY_ID.CO!.exactMassDa;
    const c4h3Mz = phenylMz - NEUTRAL_LOSS_BY_ID.C2H2!.exactMassDa;

    const eiRes = analyzeMsNeutralLossAdductNetwork({
      peaks: [
        { mz: mPlusDot, intensity: 82_000 },
        { mz: benzoylMz, intensity: 100_000 },
        { mz: phenylMz, intensity: 67_000 },
        { mz: c4h3Mz, intensity: 24_000 },
      ],
      polarity: "ei",
      tolerancePpm: 5.0,
    });

    expect(eiRes.adductPairMatches).toHaveLength(0);
    expect(eiRes.neutralLossChains[0]!.lossIds).toEqual(["OH", "CO", "C2H2"]);
    expect(eiRes.bestNeutralCandidate).not.toBeNull();
    expect(eiRes.bestNeutralCandidate!.inferenceSource).toBe(
      "ei_molecular_ion_root",
    );
    expect(eiRes.bestNeutralCandidate!.neutralMassDa).toBeCloseTo(benzoicM, 5);
  });

  it("deconvolves co-eluting binary mixtures into distinct ranked neutral M candidates while filtering low-intensity noise", () => {
    const massMajor = 412.1845;
    const massMinor = 278.1154;

    const mixturePeaks = [
      // Major analyte A (4 adducts, base peak 100%)
      {
        mz: computeAdductMzFromNeutralMass(massMajor, "[M+H]+"),
        intensity: 100_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(massMajor, "[M+NH4]+"),
        intensity: 45_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(massMajor, "[M+Na]+"),
        intensity: 60_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(massMajor, "[2M+Na]+"),
        intensity: 22_000,
      },
      // Minor analyte B (3 adducts, max 35%)
      {
        mz: computeAdductMzFromNeutralMass(massMinor, "[M+H]+"),
        intensity: 35_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(massMinor, "[M+Na]+"),
        intensity: 24_000,
      },
      {
        mz: computeAdductMzFromNeutralMass(massMinor, "[M+K]+"),
        intensity: 11_000,
      },
      // Trace 0.5% electronic noise adduct pair at M = 150.0000 (filtered out by minRelativeIntensityPercent = 2)
      {
        mz: computeAdductMzFromNeutralMass(150.0, "[M+H]+"),
        intensity: 500,
      },
      {
        mz: computeAdductMzFromNeutralMass(150.0, "[M+Na]+"),
        intensity: 450,
      },
    ];

    const res = analyzeMsNeutralLossAdductNetwork({
      peaks: mixturePeaks,
      minRelativeIntensityPercent: 2.0,
      tolerancePpm: 5.0,
    });

    expect(res.normalizedPeaks).toHaveLength(7);
    expect(res.inferredNeutralCandidates).toHaveLength(2);
    expect(res.inferredNeutralCandidates[0]!.rank).toBe(1);
    expect(res.inferredNeutralCandidates[0]!.neutralMassDa).toBeCloseTo(
      massMajor,
      4,
    );
    expect(res.inferredNeutralCandidates[1]!.rank).toBe(2);
    expect(res.inferredNeutralCandidates[1]!.neutralMassDa).toBeCloseTo(
      massMinor,
      4,
    );
  });

  it("handles empty/single-peak inputs, antisymmetric Δ(m/z) matrix, and invalid parameter validation cleanly", () => {
    const emptyRes = analyzeMsNeutralLossAdductNetwork({ peaks: [] });
    expect(emptyRes.basePeakMz).toBeNull();
    expect(emptyRes.bestNeutralCandidate).toBeNull();
    expect(emptyRes.neutralLossMatches).toHaveLength(0);
    expect(emptyRes.adductPairMatches).toHaveLength(0);

    const twoPeakRes = analyzeMsNeutralLossAdductNetwork({
      peaks: [
        { mz: 200.1, intensity: 50 },
        { mz: 218.110565, intensity: 100 },
      ],
      toleranceDa: 0.001,
    });
    expect(twoPeakRes.pairwiseDeltaMzMatrix).not.toBeNull();
    const mat = twoPeakRes.pairwiseDeltaMzMatrix!;
    expect(mat[0]![0]).toBe(0);
    expect(mat[1]![1]).toBe(0);
    expect(mat[0]![1]).toBeCloseTo(18.010565, 6);
    expect(mat[1]![0]).toBeCloseTo(-18.010565, 6);

    expect(resolveMzToleranceDa(500, { tolerancePpm: 4 })).toBeCloseTo(0.002, 9);
    expect(
      resolveMzToleranceDa(500, { toleranceDa: 0.01, tolerancePpm: 4 }),
    ).toBeCloseTo(0.01, 9);

    expect(() =>
      analyzeMsNeutralLossAdductNetwork({
        peaks: [{ mz: -10, intensity: 100 }],
      }),
    ).toThrow(/invalid m\/z/i);
    expect(() =>
      analyzeMsNeutralLossAdductNetwork({
        peaks: [{ mz: 100, intensity: -1 }],
      }),
    ).toThrow(/invalid intensity/i);
    expect(() =>
      analyzeMsNeutralLossAdductNetwork({
        peaks: [],
        tolerancePpm: 0,
      }),
    ).toThrow(/tolerancePpm/i);
  });
});
