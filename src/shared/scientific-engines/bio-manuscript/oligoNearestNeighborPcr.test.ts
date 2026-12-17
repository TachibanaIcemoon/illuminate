import { describe, it, expect } from "vitest";
import {
  SANTA_LUCIA_1998_NN_TABLE,
  normalizeDnaSequence,
  reverseComplementDna,
  computeFreeMgMillimolar,
  computeNearestNeighborThermodynamics,
  calculatePrimerTmAndAudit,
  auditPrimerPair,
  calculatePcrMasterMix,
} from "./oligoNearestNeighborPcr.js";

describe("oligoNearestNeighborPcr", () => {
  it("reproduces SantaLucia (1998) PNAS p. 1461 exact worked sample duplex 5'-CGTTGA-3'", () => {
    expect(Object.keys(SANTA_LUCIA_1998_NN_TABLE)).toHaveLength(16);
    expect(normalizeDnaSequence("  5'-cgttga-3' ")).toBe("CGTTGA");
    expect(reverseComplementDna("CGTTGA")).toBe("TCAACG");

    const thermo = computeNearestNeighborThermodynamics("5'-CGTTGA-3'");
    expect(thermo.isSelfComplementary).toBe(false);
    expect(thermo.length).toBe(6);
    expect(thermo.gcCount).toBe(3);
    expect(thermo.gcPercent).toBeCloseTo(50.0, 4);

    // SantaLucia (1998) PNAS 95:1460-1465, p. 1461 exact values:
    // dH0 = (-10.6 - 8.4 - 7.9 - 8.5 - 8.2) + 0.1 + 2.3 = -41.2 kcal/mol
    // dS0 = (-27.2 - 22.4 - 22.2 - 22.7 - 22.2) - 2.8 + 4.1 = -115.4 cal/(K*mol)
    // dG37 = -41.2 - 0.31015 * (-115.4) = -5.4087 kcal/mol
    expect(thermo.deltaH0KcalPerMol).toBeCloseTo(-41.2, 4);
    expect(thermo.deltaS0CalPerMolK).toBeCloseTo(-115.4, 4);
    expect(thermo.deltaG37KcalPerMol).toBeCloseTo(-5.4087, 3);
  });

  it("applies symmetry correction and CT concentration law for self-complementary palindromic duplex 5'-GGAATTCC-3'", () => {
    const thermo = computeNearestNeighborThermodynamics("GGAATTCC");
    expect(thermo.isSelfComplementary).toBe(true);
    expect(thermo.deltaH0KcalPerMol).toBeCloseTo(-55.2, 4);
    // -149.0 (steps) - 5.6 (two GC ends) - 1.4 (symmetry) = -156.0 eu
    expect(thermo.deltaS0CalPerMolK).toBeCloseTo(-156.0, 4);
    expect(thermo.deltaG37KcalPerMol).toBeCloseTo(-6.8166, 3);

    // At 100 uM (100,000 nM) in 1.0 M NaCl (0 mM Mg2+):
    // Tm(1 M) = -55200 / (-156.0 + 1.9872 * ln(1e-4)) - 273.15 = 43.54 C
    const analysisCt = calculatePrimerTmAndAudit("GGAATTCC", {
      oligoConcNanomolar: 100_000,
      naMillimolar: 1000,
      mgMillimolar: 0,
      dntpMillimolar: 0,
      concentrationMode: "ct_over_4",
    });
    expect(analysisCt.tm1MNaClCelsius).toBeCloseTo(43.54, 2);
    expect(analysisCt.tmOwczarzyCelsius).toBeCloseTo(43.54, 2);

    // In 'pcr_excess' mode, primer binds heteroduplex template without self-symmetry penalty
    const analysisPcr = calculatePrimerTmAndAudit("GGAATTCC", {
      oligoConcNanomolar: 100_000,
      templateConcNanomolar: 0,
      naMillimolar: 1000,
      mgMillimolar: 0,
      dntpMillimolar: 0,
      concentrationMode: "pcr_excess",
    });
    expect(analysisPcr.deltaS0CalPerMolK).toBeCloseTo(-154.6, 4);
    expect(analysisPcr.tm1MNaClCelsius).toBeGreaterThan(analysisCt.tm1MNaClCelsius);
  });

  it("computes Mg2+-dNTP chelation and transitions smoothly across Owczarzy (2008) salt regimes", () => {
    // 1.5 mM Mg2+ with 0.8 mM total dNTP (0.2 mM each): Ka = 3.0e4 M^-1 -> 0.7347 mM free Mg2+
    const freeMgEq = computeFreeMgMillimolar(1.5, 0.8, "owczarzy_equilibrium");
    const freeMgStoich = computeFreeMgMillimolar(1.5, 0.8, "stoichiometric");
    expect(freeMgEq).toBeCloseTo(0.7347, 3);
    expect(freeMgStoich).toBeCloseTo(0.7, 4);

    // Excess dNTP over Mg2+ remains strictly positive under equilibrium chelation
    expect(computeFreeMgMillimolar(1.5, 2.0, "owczarzy_equilibrium")).toBeGreaterThan(0.05);
    expect(computeFreeMgMillimolar(1.5, 2.0, "stoichiometric")).toBe(0);

    const primer = "ATGGCTAGCATGACTGGTAC"; // 20-mer, 50% GC

    const monovalentOnly = calculatePrimerTmAndAudit(primer, {
      naMillimolar: 50,
      mgMillimolar: 0,
      dntpMillimolar: 0,
    });
    expect(monovalentOnly.saltRegime).toBe("monovalent_dominant");

    const standardPcrBuffer = calculatePrimerTmAndAudit(primer, {
      naMillimolar: 50,
      mgMillimolar: 1.5,
      dntpMillimolar: 0.8,
    });
    expect(standardPcrBuffer.saltRegime).toBe("mixed_competitive");
    expect(standardPcrBuffer.owczarzyRatioR).toBeGreaterThanOrEqual(0.22);
    expect(standardPcrBuffer.owczarzyRatioR).toBeLessThan(6.0);

    const divalentDominant = calculatePrimerTmAndAudit(primer, {
      naMillimolar: 5,
      mgMillimolar: 3.0,
      dntpMillimolar: 0.4,
    });
    expect(divalentDominant.saltRegime).toBe("divalent_dominant");
    expect(divalentDominant.owczarzyRatioR).toBeGreaterThanOrEqual(6.0);

    // Physical monotonicity: adding 1.5 mM Mg2+ (with 0.8 mM dNTP) raises Tm substantially vs 50 mM Na+ alone,
    // while remaining below the 1.0 M NaCl reference state.
    expect(standardPcrBuffer.tmCelsius).toBeGreaterThan(monovalentOnly.tmCelsius + 3.5);
    expect(standardPcrBuffer.tmCelsius).toBeLessThan(standardPcrBuffer.tm1MNaClCelsius);

    // Explicit SantaLucia 1998 monovalent salt-correction option
    const slMode = calculatePrimerTmAndAudit(primer, {
      naMillimolar: 50,
      mgMillimolar: 1.5,
      dntpMillimolar: 0.8,
      saltCorrection: "santalucia1998",
    });
    expect(slMode.tmCelsius).toBe(slMode.tmSantaLuciaMonovalentCelsius);
  });

  it("classifies 3'-end GC clamp stability across none, optimal, and strong_mispriming_risk", () => {
    const noClamp = calculatePrimerTmAndAudit("GCTAGCTAGCATGCAAAATT");
    expect(noClamp.threePrimeClamp.lastFiveBases).toBe("AAATT");
    expect(noClamp.threePrimeClamp.gcCountLast5).toBe(0);
    expect(noClamp.threePrimeClamp.status).toBe("none");
    expect(noClamp.warnings.some((w) => w.includes("no GC clamp"))).toBe(true);

    const optimalClamp = calculatePrimerTmAndAudit("ATGGCTAGCATGACTAATGAC");
    expect(optimalClamp.threePrimeClamp.lastFiveBases).toBe("ATGAC");
    expect(optimalClamp.threePrimeClamp.gcCountLast5).toBe(2);
    expect(optimalClamp.threePrimeClamp.terminalConsecutiveGc).toBe(1);
    expect(optimalClamp.threePrimeClamp.status).toBe("optimal");

    const heavyClamp = calculatePrimerTmAndAudit("ATATGCTAGCTATAGCGCC");
    expect(heavyClamp.threePrimeClamp.lastFiveBases).toBe("GCGCC");
    expect(heavyClamp.threePrimeClamp.gcCountLast5).toBe(5);
    expect(heavyClamp.threePrimeClamp.terminalConsecutiveGc).toBe(5);
    expect(heavyClamp.threePrimeClamp.status).toBe("strong_mispriming_risk");
    expect(heavyClamp.warnings.some((w) => w.includes("mispriming risk"))).toBe(true);
  });

  it("detects 3'-extensible palindromic self-dimers and ranks dimer scores monotonically", () => {
    const cleanPrimer = calculatePrimerTmAndAudit("CCTTCCAAGTCCTCAAGTTC");
    const ecoRiTailPrimer = calculatePrimerTmAndAudit("CCTTCCAAGTCCGAATTC");
    const gcTailPrimer = calculatePrimerTmAndAudit("CCTTCCAAGTCCGCGCGC");

    expect(cleanPrimer.selfDimer.hasHighDimerRisk).toBe(false);

    expect(ecoRiTailPrimer.selfDimer.longestPalindromeLength).toBe(6);
    expect(ecoRiTailPrimer.selfDimer.longestPalindromeMotif).toBe("GAATTC");
    expect(ecoRiTailPrimer.selfDimer.isThreePrimePalindrome).toBe(true);
    expect(ecoRiTailPrimer.selfDimer.threePrimeDimerBp).toBe(6);
    expect(ecoRiTailPrimer.selfDimer.hasHighDimerRisk).toBe(true);

    expect(gcTailPrimer.selfDimer.longestPalindromeMotif).toBe("GCGCGC");
    expect(gcTailPrimer.selfDimer.isThreePrimePalindrome).toBe(true);
    expect(gcTailPrimer.selfDimer.palindromicDimerScore).toBeGreaterThan(
      ecoRiTailPrimer.selfDimer.palindromicDimerScore
    );
    expect(ecoRiTailPrimer.selfDimer.palindromicDimerScore).toBeGreaterThan(
      cleanPrimer.selfDimer.palindromicDimerScore
    );
    expect(gcTailPrimer.selfDimer.worstDimerDeltaG37KcalPerMol).toBeLessThan(
      ecoRiTailPrimer.selfDimer.worstDimerDeltaG37KcalPerMol
    );
  });

  it("audits intramolecular stem-loop hairpins and estimates unimolecular hairpin Tm", () => {
    // 3'-end 6-bp GC stem + 4-nt TTTT loop: 5'-ATGCCAG [GCGCGC] TTTT [GCGCGC]-3'
    const hairpinPrimer = calculatePrimerTmAndAudit("ATGCCAGGCGCGCTTTTGCGCGC");
    expect(hairpinPrimer.hairpin.maxStemBp).toBe(6);
    expect(hairpinPrimer.hairpin.loopLengthNt).toBe(4);
    expect(hairpinPrimer.hairpin.isThreePrimeHairpin).toBe(true);
    expect(hairpinPrimer.hairpin.worstHairpinDeltaG37KcalPerMol).toBeLessThan(-5.0);
    expect(hairpinPrimer.hairpin.estimatedHairpinTmCelsius).not.toBeNull();
    expect(hairpinPrimer.hairpin.estimatedHairpinTmCelsius!).toBeGreaterThan(65);
    expect(hairpinPrimer.hairpin.hasStableHairpin).toBe(true);

    const linearPrimer = calculatePrimerTmAndAudit("CCTTCCAAGTCCTCAAGTTC");
    expect(linearPrimer.hairpin.hasStableHairpin).toBe(false);
  });

  it("audits forward/reverse primer pairs for Tm balance, Ta recommendation, and 3' cross-dimers", () => {
    const goodPair = auditPrimerPair("CCTTCCAAGTCCTCAAGTTC", "CTCCTCAAGTCCATCTCTTC");
    expect(goodPair.tmDifferenceCelsius).toBeLessThan(2.5);
    expect(goodPair.crossDimer.hasHighCrossDimerRisk).toBe(false);
    expect(goodPair.recommendedAnnealingTempCelsius).toBeCloseTo(
      Math.min(goodPair.forward.tmCelsius, goodPair.reverse.tmCelsius) - 3.0,
      2
    );
    expect(goodPair.pairWarnings).toHaveLength(0);

    // Mismatched Tm (short AT-rich forward vs long GC-rich reverse) + complementary 6-bp 3' ends (GGGGCC vs GGCCCC)
    const badPair = auditPrimerPair("ATATATATATGGGGCC", "GCGCGCGCGCGCGCGCCTGGCCCC");
    expect(badPair.tmDifferenceCelsius).toBeGreaterThan(10);
    expect(badPair.crossDimer.threePrimeCrossDimerBp).toBeGreaterThanOrEqual(6);
    expect(badPair.crossDimer.hasHighCrossDimerRisk).toBe(true);
    expect(badPair.pairWarnings.length).toBe(2);
  });

  it("generates an exact N-sample (+ overage %) PCR master-mix pipetting table with conserved reaction volume", () => {
    const table = calculatePcrMasterMix({
      reactionCount: 10,
      reactionVolumeUl: 25,
      overagePercent: 10, // scaleFactor = 11.0
      bufferStockX: 5,
      bufferFinalX: 1, // 5.0 uL/rxn
      mgCl2StockMm: 25,
      mgCl2FinalAddedMm: 1.5, // 1.5 uL/rxn
      dntpEachStockMm: 10,
      dntpEachFinalMm: 0.2, // 0.5 uL/rxn
      forwardPrimerStockUm: 10,
      forwardPrimerFinalUm: 0.5, // 1.25 uL/rxn
      reversePrimerStockUm: 10,
      reversePrimerFinalUm: 0.5, // 1.25 uL/rxn
      polymeraseStockUnitsPerUl: 2.0,
      polymeraseUnitsPerReaction: 0.5, // 0.25 uL/rxn
      templateVolumePerReactionUl: 1.0, // 1.0 uL/rxn (individual per tube)
      includeTemplateInMasterMix: false,
      additives: [
        {
          name: "DMSO",
          stockConc: 100,
          finalConc: 3, // 0.75 uL/rxn
          unit: "%",
        },
      ],
    });

    expect(table.scaleFactor).toBeCloseTo(11.0, 4);
    // Solutes per rxn = 5.0 + 1.5 + 0.5 + 1.25 + 1.25 + 0.75 + 0.25 + 1.0 = 11.5 uL -> water = 13.5 uL
    expect(table.waterPerReactionUl).toBeCloseTo(13.5, 4);
    expect(table.masterMixAliquotPerTubeUl).toBeCloseTo(24.0, 4);
    expect(table.individualAdditionPerTubeUl).toBeCloseTo(1.0, 4);
    expect(table.totalMasterMixVolumeUl).toBeCloseTo(264.0, 4);

    const perRxnSum = table.rows.reduce((acc, r) => acc + r.volumePerReactionUl, 0);
    expect(perRxnSum).toBeCloseTo(25.0, 4);

    const waterRow = table.rows.find((r) => r.component === "Nuclease-Free Water");
    expect(waterRow?.masterMixVolumeUl).toBeCloseTo(148.5, 4);

    const templateRow = table.rows.find((r) => r.component === "Template DNA");
    expect(templateRow?.includeInMasterMix).toBe(false);
    expect(templateRow?.masterMixVolumeUl).toBe(0);
    expect(templateRow?.totalConsumedVolumeUl).toBeCloseTo(10.0, 4);
  });

  it("enforces strict validation on invalid DNA bases, insufficient sequence length, and PCR volume overflow", () => {
    expect(() => normalizeDnaSequence("A")).toThrow(/at least 2 nucleotides/);
    expect(() => normalizeDnaSequence("AUGC")).toThrow(/Invalid DNA nucleotide 'U'/);
    expect(() =>
      calculatePrimerTmAndAudit("ATGGCTAGCATGACTGGTAC", {
        naMillimolar: 0,
        mgMillimolar: 0,
        dntpMillimolar: 0,
      })
    ).toThrow(/At least one cation source/);
    expect(() =>
      calculatePcrMasterMix({
        reactionCount: 4,
        reactionVolumeUl: 10,
        bufferStockX: 5,
        bufferFinalX: 1, // 2 uL
        templateVolumePerReactionUl: 9, // 2 + 9 + primers > 10 uL
      })
    ).toThrow(/exceeds single reaction volume/);
  });
});
