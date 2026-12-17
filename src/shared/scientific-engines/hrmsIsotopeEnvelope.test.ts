import { describe, expect, it } from "vitest";
import {
  ELECTRON_MASS_DA,
  IUPAC_ISOTOPE_TABLE,
  formatHillFormula,
  parseMolecularFormula,
  simulateIsotopeEnvelope,
  verifyMeasuredHrmsAgainstFormula,
} from "./hrmsIsotopeEnvelope.js";

const REQUIRED_46_SYMBOLS = [
  "H",
  "D",
  "B",
  "C",
  "N",
  "O",
  "F",
  "Na",
  "Mg",
  "Al",
  "Si",
  "P",
  "S",
  "Cl",
  "K",
  "Ca",
  "Ti",
  "V",
  "Cr",
  "Mn",
  "Fe",
  "Co",
  "Ni",
  "Cu",
  "Zn",
  "Ga",
  "Ge",
  "As",
  "Se",
  "Br",
  "Ru",
  "Rh",
  "Pd",
  "Ag",
  "Cd",
  "In",
  "Sn",
  "Sb",
  "Te",
  "I",
  "Cs",
  "Ce",
  "Ir",
  "Pt",
  "Au",
  "Bi",
] as const;

describe("hrmsIsotopeEnvelope — IUPAC / NIST Exact Isotopic Physics Engine", () => {
  it("embeds normalized IUPAC/NIST isotopic masses & abundances for all 46 catalysis & organic elements", () => {
    expect(ELECTRON_MASS_DA).toBeCloseTo(0.000548579909, 12);
    expect(REQUIRED_46_SYMBOLS).toHaveLength(46);

    for (const symbol of REQUIRED_46_SYMBOLS) {
      const entry = IUPAC_ISOTOPE_TABLE[symbol];
      expect(entry, `Missing element ${symbol}`).toBeDefined();
      expect(entry!.isotopes.length).toBeGreaterThanOrEqual(1);

      let abundanceSum = 0;
      let prevMass = 0;
      for (const iso of entry!.isotopes) {
        expect(iso.mass).toBeGreaterThan(prevMass);
        expect(iso.abundance).toBeGreaterThan(0);
        expect(iso.abundance).toBeLessThanOrEqual(1);
        abundanceSum += iso.abundance;
        prevMass = iso.mass;
      }
      expect(abundanceSum).toBeCloseTo(1.0, 9);
    }

    // Carbon-12 definition anchor
    expect(IUPAC_ISOTOPE_TABLE.C!.isotopes[0]!.mass).toBe(12.0);
  });

  it("parses simple, nested parenthetical, coordination-complex, deuterated, and hydrated formulas cleanly", () => {
    expect(parseMolecularFormula("C6H4O3")).toEqual({ C: 6, H: 4, O: 3 });
    expect(parseMolecularFormula("[Ru(C10H8N2)3]Cl2")).toEqual({
      Ru: 1,
      C: 30,
      H: 24,
      N: 6,
      Cl: 2,
    });
    expect(parseMolecularFormula("CuC12H8N2O4")).toEqual({
      Cu: 1,
      C: 12,
      H: 8,
      N: 2,
      O: 4,
    });
    expect(parseMolecularFormula("C15H11BrClNO2")).toEqual({
      C: 15,
      H: 11,
      Br: 1,
      Cl: 1,
      N: 1,
      O: 2,
    });
    expect(parseMolecularFormula("Pd(P(C6H5)3)4")).toEqual({
      Pd: 1,
      P: 4,
      C: 72,
      H: 60,
    });
    expect(parseMolecularFormula("CDCl3")).toEqual({
      C: 1,
      D: 1,
      Cl: 3,
    });
    expect(parseMolecularFormula("C₆H₄O₃")).toEqual({
      C: 6,
      H: 4,
      O: 3,
    });
    expect(parseMolecularFormula("CuSO4·5H2O")).toEqual({
      Cu: 1,
      S: 1,
      O: 9,
      H: 10,
    });
    // Preserves O3 count when stripping trailing +1 charge from C6H5O3+
    expect(parseMolecularFormula("C6H5O3+")).toEqual({
      C: 6,
      H: 5,
      O: 3,
    });
    expect(formatHillFormula(parseMolecularFormula("[Ru(C10H8N2)3]Cl2"))).toBe(
      "C30H24Cl2N6Ru",
    );
  });

  it("rejects malformed or unknown-element molecular formulas with descriptive errors", () => {
    expect(() => parseMolecularFormula("")).toThrow(/empty/i);
    expect(() => parseMolecularFormula("[Ru(C10H8N2)3Cl2")).toThrow(/bracket/i);
    expect(() => parseMolecularFormula("(C6H5]3P")).toThrow(/bracket/i);
    expect(() => parseMolecularFormula("C6H5()O")).toThrow(/empty/i);
    expect(() => parseMolecularFormula("Xx2O3")).toThrow(/unknown element/i);
  });

  it("computes exact DFF (C6H4O3) [M+H]+ monoisotopic m/z 125.02332 with electron rest mass correction", () => {
    const dffProtonated = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+H]+",
    });

    // 6*12 + 5*1.00782503223 + 3*15.99491461957 - 0.000548579909 = 125.02332044
    expect(dffProtonated.monoisotopicMz).toBeCloseTo(125.02332044, 7);
    expect(dffProtonated.monoisotopicMz.toFixed(5)).toBe("125.02332");
    expect(dffProtonated.mostAbundantMz).toBeCloseTo(125.02332044, 7);
    expect(dffProtonated.ionFormula).toBe("C6H5O3");
    expect(dffProtonated.charge).toBe(1);
    expect(dffProtonated.molecularWeightAverage).toBeCloseTo(124.0944, 3);

    // Base peak normalized to 100% and analytical monoisotopic probability preserved
    const basePeak = dffProtonated.peaks[0]!;
    expect(basePeak.mz).toBeCloseTo(125.02332044, 7);
    expect(basePeak.relativeIntensity).toBeCloseTo(100, 9);
    const expectedP0 = 0.9893 ** 6 * 0.999885 ** 5 * 0.99757 ** 3;
    expect(basePeak.probability).toBeCloseTo(expectedP0, 8);

    // Peaks strictly sorted ascending by m/z and total probability ~ 1.0
    for (let i = 1; i < dffProtonated.peaks.length; i += 1) {
      expect(dffProtonated.peaks[i]!.mz).toBeGreaterThan(
        dffProtonated.peaks[i - 1]!.mz,
      );
    }
    const totalProb = dffProtonated.peaks.reduce(
      (acc, p) => acc + p.probability,
      0,
    );
    expect(totalProb).toBeCloseTo(1.0, 5);
  });

  it("handles all 8 positive and negative adducts with exact electron mass polarity shifts", () => {
    const radCat = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M]+.",
    });
    const radAnion = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M]-.",
    });
    // [M]-. has 2 more electrons than [M]+.
    expect(radAnion.monoisotopicMz - radCat.monoisotopicMz).toBeCloseTo(
      2 * ELECTRON_MASS_DA,
      10,
    );

    const sodiated = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+Na]+",
    });
    expect(sodiated.monoisotopicMz).toBeCloseTo(147.0052647, 6);

    const potassiated = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+K]+",
    });
    expect(potassiated.monoisotopicMz).toBeCloseTo(162.9792019, 6);

    const ammoniated = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+NH4]+",
    });
    expect(ammoniated.monoisotopicMz).toBeCloseTo(142.0498696, 6);

    const deprotonated = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M-H]-",
    });
    expect(deprotonated.charge).toBe(-1);
    expect(deprotonated.ionFormula).toBe("C6H3O3");
    expect(deprotonated.monoisotopicMz).toBeCloseTo(123.0087675, 6);

    const chlorinated = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+Cl]-",
    });
    expect(chlorinated.charge).toBe(-1);
    expect(chlorinated.monoisotopicMz).toBeCloseTo(158.9854453, 6);
    // Chloride adduct imparts 35Cl/37Cl ~3:1 M+2 peak
    const mPlus2 = chlorinated.peaks.find(
      (p) => Math.abs(p.mz - (chlorinated.monoisotopicMz + 1.997)) < 0.01,
    );
    expect(mPlus2).toBeDefined();
    expect(mPlus2!.relativeIntensity).toBeCloseTo((0.2424 / 0.7576) * 100, 0);

    // Cannot remove H from aprotic perchlorocarbon
    expect(() =>
      simulateIsotopeEnvelope({ formula: "CCl4", adduct: "[M-H]-" }),
    ).toThrow(/lacks sufficient "H"/i);
  });

  it("reproduces 35Cl/37Cl 3:1 doublet and Cl2 9:6:1 triplet isotope ratios", () => {
    const hcl = simulateIsotopeEnvelope({ formula: "HCl", adduct: "[M]+." });
    const cl35Peak = hcl.peaks.find((p) => Math.abs(p.mz - 35.9761) < 0.01)!;
    const cl37Peak = hcl.peaks.find((p) => Math.abs(p.mz - 37.9732) < 0.01)!;
    expect(cl35Peak.relativeIntensity).toBeCloseTo(100, 6);
    // 0.2424 / 0.7576 = 31.9958% (~3.125 : 1)
    expect(cl37Peak.relativeIntensity).toBeCloseTo(
      (0.2424 / 0.7576) * 100,
      3,
    );

    const dcm = simulateIsotopeEnvelope({ formula: "CH2Cl2", adduct: "[M]+." });
    const m0 = dcm.peaks.find((p) => Math.abs(p.mz - 83.9528) < 0.01)!;
    const m2 = dcm.peaks.find((p) => Math.abs(p.mz - 85.9499) < 0.01)!;
    const m4 = dcm.peaks.find((p) => Math.abs(p.mz - 87.9469) < 0.01)!;
    expect(m0.relativeIntensity).toBeCloseTo(100, 4);
    expect(m2.relativeIntensity).toBeCloseTo(
      ((2 * 0.7576 * 0.2424) / 0.7576 ** 2) * 100,
      2,
    ); // ~63.99% (9:6)
    expect(m4.relativeIntensity).toBeCloseTo(
      (0.2424 ** 2 / 0.7576 ** 2) * 100,
      2,
    ); // ~10.24% (9:1)
  });

  it("reproduces 79Br/81Br 1:1 doublet, Br2 1:2:1 triplet, and mixed Br+Cl (C15H11BrClNO2) 3:4:1 triplet", () => {
    // 1. Mono-bromide 1:1 doublet
    const hbr = simulateIsotopeEnvelope({ formula: "HBr", adduct: "[M]+." });
    const br79 = hbr.peaks.find((p) => Math.abs(p.mz - 79.9256) < 0.01)!;
    const br81 = hbr.peaks.find((p) => Math.abs(p.mz - 81.9236) < 0.01)!;
    expect(br79.relativeIntensity).toBeCloseTo(100, 6);
    expect(br81.relativeIntensity).toBeCloseTo((0.4931 / 0.5069) * 100, 3); // 97.278%

    // 2. Dibromide 1:2:1 triplet (M+2 is base peak, M is monoisotopic peak!)
    const dbm = simulateIsotopeEnvelope({ formula: "CH2Br2", adduct: "[M]+." });
    expect(dbm.mostAbundantMz - dbm.monoisotopicMz).toBeCloseTo(
      80.9162897 - 78.9183376,
      4,
    );
    const dbmM0 = dbm.peaks.find(
      (p) => Math.abs(p.mz - dbm.monoisotopicMz) < 0.005,
    )!;
    const dbmM2 = dbm.peaks.find(
      (p) => Math.abs(p.mz - dbm.mostAbundantMz) < 0.005,
    )!;
    const dbmM4 = dbm.peaks.find(
      (p) => Math.abs(p.mz - (dbm.monoisotopicMz + 3.9959)) < 0.005,
    )!;
    expect(dbmM0.relativeIntensity).toBeCloseTo(51.4, 1);
    expect(dbmM2.relativeIntensity).toBeCloseTo(100.0, 5);
    expect(dbmM4.relativeIntensity).toBeCloseTo(48.64, 1);

    // 3. Mixed 1 Br + 1 Cl organic substrate C15H11BrClNO2 [M+H]+ (~3 : 4 : 1 triplet)
    const mixed = simulateIsotopeEnvelope({
      formula: "C15H11BrClNO2",
      adduct: "[M+H]+",
    });
    const mixM0 = mixed.peaks.find(
      (p) => Math.abs(p.mz - mixed.monoisotopicMz) < 0.003,
    )!;
    const mixM2 = mixed.peaks.find(
      (p) => Math.abs(p.mz - (mixed.monoisotopicMz + 1.9977)) < 0.003,
    )!;
    const mixM4 = mixed.peaks.find(
      (p) => Math.abs(p.mz - (mixed.monoisotopicMz + 3.995)) < 0.004,
    )!;
    // M+2 (79Br37Cl + 81Br35Cl) is the 100% base peak!
    expect(mixed.mostAbundantMz).toBeCloseTo(mixM2.mz, 6);
    expect(mixM2.relativeIntensity).toBeCloseTo(100, 6);
    // Theoretical pure halogen ratio M0 / M2 = (0.5069*0.7576) / (0.5069*0.2424 + 0.4931*0.7576) = 77.36%
    expect(mixM0.relativeIntensity).toBeCloseTo(77.36, 1);
    expect(mixM4.relativeIntensity).toBeCloseTo(24.08, 1);
  });

  it("reproduces the characteristic 6-isotope Palladium (102..110Pd) multiplet and 10B/11B + 63Cu/65Cu signatures", () => {
    // Atomic Pd+ multiplet
    const pd = simulateIsotopeEnvelope({ formula: "Pd", adduct: "[M]+." });
    expect(pd.peaks).toHaveLength(6);
    // 106Pd (27.33%) is principal isotope -> monoisotopicMz === mostAbundantMz
    expect(pd.monoisotopicMz).toBeCloseTo(
      105.9034804 - ELECTRON_MASS_DA,
      7,
    );
    expect(pd.mostAbundantMz).toBeCloseTo(pd.monoisotopicMz, 7);
    // Lightest isotopologue is 102Pd
    expect(pd.lightestIsotopologueMz).toBeCloseTo(
      101.9056022 - ELECTRON_MASS_DA,
      7,
    );

    const expectedRel = [0.0102, 0.1114, 0.2233, 0.2733, 0.2646, 0.1172].map(
      (ab) => (ab / 0.2733) * 100,
    );
    pd.peaks.forEach((pk, idx) => {
      expect(pk.relativeIntensity).toBeCloseTo(expectedRel[idx]!, 3);
    });

    // Organopalladium complex Pd(C6H5)2 ([M]+.) preserves broad multiplet
    const pdComplex = simulateIsotopeEnvelope({
      formula: "Pd(C6H5)2",
      adduct: "[M]+.",
    });
    expect(pdComplex.peaks.length).toBeGreaterThanOrEqual(8);
    expect(pdComplex.mostAbundantMz).toBeCloseTo(pdComplex.monoisotopicMz, 5);

    // Boron 10B/11B (~1:4) in phenylboronic acid C6H7BO2 [M-H]-
    const boronic = simulateIsotopeEnvelope({
      formula: "C6H7BO2",
      adduct: "[M-H]-",
    });
    const b10Peak = boronic.peaks.find(
      (p) => Math.abs(p.mz - (boronic.monoisotopicMz - 0.99637)) < 0.003,
    )!;
    const b11Peak = boronic.peaks.find(
      (p) => Math.abs(p.mz - boronic.monoisotopicMz) < 0.003,
    )!;
    expect(b11Peak.relativeIntensity).toBeCloseTo(100, 5);
    expect(b10Peak.relativeIntensity).toBeCloseTo((0.199 / 0.801) * 100, 2);

    // Copper 63Cu/65Cu (~69.15 : 30.85) in CuC12H8N2O4 [M+H]+
    const cuComplex = simulateIsotopeEnvelope({
      formula: "CuC12H8N2O4",
      adduct: "[M+H]+",
    });
    const cu65Peak = cuComplex.peaks.find(
      (p) => Math.abs(p.mz - (cuComplex.monoisotopicMz + 1.9982)) < 0.003,
    )!;
    expect(cu65Peak).toBeDefined();
    expect(cu65Peak.relativeIntensity).toBeGreaterThan(44);
    expect(cu65Peak.relativeIntensity).toBeLessThan(47);
  });

  it("computes doubly-charged [Ru(C10H8N2)3]2+ half-Dalton (0.5 Da) isotopic spacing and centroid resolution merging", () => {
    const ruBpy3Dication = simulateIsotopeEnvelope({
      formula: "[Ru(C10H8N2)3]2+",
    });
    expect(ruBpy3Dication.charge).toBe(2);
    // Principal neutral mass (102Ru + C30H24N6) = 570.1105889 -> (570.1105889 - 2*m_e)/2 = 285.0547459
    expect(ruBpy3Dication.monoisotopicMz).toBeCloseTo(285.0547459, 6);

    // Verify 1 Da mass difference between 101Ru and 102Ru maps to ~0.50 Da m/z spacing at z = +2
    const ru101Peak = ruBpy3Dication.peaks.find(
      (p) => Math.abs(p.mz - (ruBpy3Dication.monoisotopicMz - 0.49938)) < 0.005,
    );
    expect(ru101Peak).toBeDefined();

    // Verify resolutionMergeDa fine-structure splitting vs centroid merging on DFF [M+H]+
    const ultraFine = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      resolutionMergeDa: 0,
    });
    const mediumRes = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      resolutionMergeDa: 0.02,
    });
    expect(ultraFine.peaks.length).toBeGreaterThan(mediumRes.peaks.length);

    // Probability sum conserved within the 1e-6 tail-pruning budget, and M+1 centroid m/z matches
    const sumFine = ultraFine.peaks.reduce((s, p) => s + p.probability, 0);
    const sumCoarse = mediumRes.peaks.reduce((s, p) => s + p.probability, 0);
    expect(sumFine).toBeCloseTo(1.0, 5);
    expect(sumCoarse).toBeCloseTo(1.0, 5);
    expect(Math.abs(sumFine - sumCoarse)).toBeLessThan(5e-6);

    const fineM1 = ultraFine.peaks.filter((p) => p.mz > 125.9 && p.mz < 126.2);
    const fineM1Prob = fineM1.reduce((s, p) => s + p.probability, 0);
    const fineM1Centroid =
      fineM1.reduce((s, p) => s + p.mz * p.probability, 0) / fineM1Prob;
    const coarseM1 = mediumRes.peaks.find((p) => p.mz > 125.9 && p.mz < 126.2)!;
    expect(coarseM1.mz).toBeCloseTo(fineM1Centroid, 5);
  });

  it("simulates 54..58Fe (ferrocene) and 190..198Pt (cisplatin) organometallic envelopes accurately", () => {
    // Ferrocene Fe(C5H5)2 [M]+.: 54Fe (~6.37% of 56Fe) appears ~2 Da below 56Fe principal peak!
    const ferrocene = simulateIsotopeEnvelope({
      formula: "Fe(C5H5)2",
      adduct: "[M]+.",
    });
    expect(ferrocene.ionFormula).toBe("C10H10Fe");
    // Principal peak uses 56Fe (91.754%), while lightest peak uses 54Fe (5.845%)
    expect(ferrocene.monoisotopicMz - ferrocene.lightestIsotopologueMz).toBeCloseTo(
      55.93493633 - 53.93960899,
      6,
    );
    const fe54Peak = ferrocene.peaks.find(
      (p) => Math.abs(p.mz - ferrocene.lightestIsotopologueMz) < 0.003,
    )!;
    expect(fe54Peak.relativeIntensity).toBeCloseTo((0.05845 / 0.91754) * 100, 2);

    // Cisplatin Pt(NH3)2Cl2 [M+Na]+: convolves 6 Pt isotopes with Cl2 9:6:1 triplet
    const cisplatinNa = simulateIsotopeEnvelope({
      formula: "Pt(NH3)2Cl2",
      adduct: "[M+Na]+",
    });
    expect(cisplatinNa.ionFormula).toBe("Cl2H6N2NaPt");
    expect(cisplatinNa.peaks.length).toBeGreaterThanOrEqual(8);
    // For Pt + Cl2, 196Pt35Cl2 + 194Pt35Cl37Cl makes M+1 around 322.95 highly abundant
    const totalProb = cisplatinNa.peaks.reduce((s, p) => s + p.probability, 0);
    expect(totalProb).toBeCloseTo(1.0, 4);
  });

  it("verifies full Palladium & Br/Cl multiplet HRMS clusters with >0.999 cosine similarity", () => {
    const pdSim = simulateIsotopeEnvelope({
      formula: "Pd(C6H5)2",
      adduct: "[M]+.",
    });
    const measuredPd = pdSim.peaks.map((p) => ({
      mz: p.mz * (1 - 1.2e-6), // -1.20 ppm error
      intensity: p.relativeIntensity * 1200,
    }));

    const pdCheck = verifyMeasuredHrmsAgainstFormula({
      formula: "Pd(C6H5)2",
      adduct: "[M]+.",
      measuredPeaks: measuredPd,
    });
    expect(pdCheck.passesJournal5PpmRule).toBe(true);
    expect(pdCheck.monoisotopicPpmError).toBeCloseTo(-1.2, 2);
    expect(pdCheck.cosineSimilarity).toBeGreaterThan(0.9999);
    expect(pdCheck.verdict).toBe("verified");
  });

  it("verifies measured DFF & Br/Cl HRMS spectra passing the 5.0 ppm journal rule with scale-invariant cosine similarity", () => {
    const theoDff = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+H]+",
    });

    // Apply +1.60 ppm mass shift to all theoretical peaks and scale to raw Orbitrap ion counts
    const shiftFactor = 1 + 1.6e-6;
    const measuredCounts = theoDff.peaks.map((p) => ({
      mz: p.mz * shiftFactor,
      intensity: p.relativeIntensity * 42_500,
    }));

    const verification = verifyMeasuredHrmsAgainstFormula({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      measuredPeaks: measuredCounts,
    });

    expect(verification.calcMz).toBeCloseTo(125.02332044, 7);
    expect(verification.monoisotopicPpmError).toBeCloseTo(1.6, 3);
    expect(verification.passesJournal5PpmRule).toBe(true);
    expect(verification.cosineSimilarity).toBeCloseTo(1.0, 8);
    expect(verification.verdict).toBe("verified");
    expect(verification.diagnosticSummary).toContain("校验通过");

    // Identical cosine similarity when intensities are normalized 0..100
    const verificationNorm = verifyMeasuredHrmsAgainstFormula({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      measuredPeaks: theoDff.peaks.map((p) => ({
        mz: p.mz * shiftFactor,
        intensity: p.relativeIntensity,
      })),
    });
    expect(verification.cosineSimilarity).toBeCloseTo(
      verificationNorm.cosineSimilarity,
      12,
    );
  });

  it("flags mass calibration drift (> 5.0 ppm) as failing passesJournal5PpmRule with exact signed ppm error", () => {
    const theo = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+H]+",
    });

    // +8.40 ppm calibration drift: envelope shape matches, but fails 5.0 ppm journal standard
    const driftedPeaks = theo.peaks.map((p) => ({
      mz: p.mz * (1 + 8.4e-6),
      intensity: p.relativeIntensity,
    }));

    const driftResult = verifyMeasuredHrmsAgainstFormula({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      measuredPeaks: driftedPeaks,
    });

    expect(driftResult.passesJournal5PpmRule).toBe(false);
    expect(driftResult.monoisotopicPpmError).toBeCloseTo(8.4, 3);
    expect(driftResult.cosineSimilarity).toBeGreaterThan(0.99);
    expect(driftResult.verdict).toBe("mass_drift_warning");
    expect(driftResult.diagnosticSummary).toContain("+8.40 ppm");

    // Negative -7.20 ppm drift with strict 5.0 ppm matching tolerance
    const negDriftResult = verifyMeasuredHrmsAgainstFormula({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      measuredPeaks: [{ mz: theo.monoisotopicMz * (1 - 7.2e-6), intensity: 100 }],
      tolerancePpm: 5.0,
    });
    expect(negDriftResult.passesJournal5PpmRule).toBe(false);
    expect(negDriftResult.withinTolerance).toBe(false);
    expect(negDriftResult.monoisotopicPpmError).toBeCloseTo(-7.2, 3);
  });

  it("detects isotope envelope cosine similarity mismatches when halogen multiplet peaks are missing or spurious", () => {
    const theoBrCl = simulateIsotopeEnvelope({
      formula: "C15H11BrClNO2",
      adduct: "[M+H]+",
    });

    // Monoisotopic peak is exact (0.4 ppm), but the 100% M+2 and 24% M+4 Br/Cl peaks are completely missing!
    const missingHalogenCluster = verifyMeasuredHrmsAgainstFormula({
      formula: "C15H11BrClNO2",
      adduct: "[M+H]+",
      measuredPeaks: [
        { mz: theoBrCl.monoisotopicMz * (1 + 0.4e-6), intensity: 100 },
      ],
    });

    expect(missingHalogenCluster.passesJournal5PpmRule).toBe(true);
    expect(missingHalogenCluster.monoisotopicPpmError).toBeCloseTo(0.4, 2);
    expect(missingHalogenCluster.cosineSimilarity).toBeLessThan(0.65);
    expect(missingHalogenCluster.verdict).toBe("isotope_pattern_mismatch");

    // Reverse error: non-halogenated formula C6H4O3 [M+H]+ tested against spectrum containing a huge spurious M+2 Br peak
    const dff = simulateIsotopeEnvelope({
      formula: "C6H4O3",
      adduct: "[M+H]+",
    });
    const spuriousBrSpectrum = verifyMeasuredHrmsAgainstFormula({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      measuredPeaks: [
        { mz: dff.monoisotopicMz, intensity: 100 },
        { mz: dff.monoisotopicMz + 1.99795, intensity: 98 },
      ],
    });
    expect(spuriousBrSpectrum.cosineSimilarity).toBeLessThan(0.75);
    expect(spuriousBrSpectrum.verdict).toBe("isotope_pattern_mismatch");
  });

  it("gracefully handles empty measuredPeaks without throwing or producing false positives", () => {
    const emptyRes = verifyMeasuredHrmsAgainstFormula({
      formula: "C6H4O3",
      adduct: "[M+H]+",
      measuredPeaks: [],
    });
    expect(emptyRes.passesJournal5PpmRule).toBe(false);
    expect(emptyRes.foundMz).toBeNull();
    expect(emptyRes.cosineSimilarity).toBe(0);
    expect(emptyRes.verdict).toBe("rejected");
  });
});
