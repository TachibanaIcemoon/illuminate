import { describe, expect, it } from "vitest";
import {
  ACS_CHNS_TOLERANCE_PERCENT,
  DEFAULT_RESIDUAL_SOLVENTS,
  RESIDUAL_SOLVENT_LIBRARY,
  auditChnsAndFindSolvates,
  auditElementalAnalysis,
  computeTheoreticalChns,
  findResidualSolvates,
  formatHillFormula,
  parseChemicalFormula,
} from "./chnsCombustionSolvateFinder.js";

describe("chnsCombustionSolvateFinder", () => {
  it("parses nested coordination complexes, adduct formulas, and computes IUPAC theoretical CHNS%", () => {
    const complex = computeTheoreticalChns("[Ru(C10H8N2)3](PF6)2");
    expect(complex.hillFormula).toBe("C30H24F12N6P2Ru");
    // 30*12.011 + 24*1.008 + 12*18.998 + 6*14.007 + 2*30.974 + 101.07 = 859.558
    expect(complex.molarMass).toBeCloseTo(859.558, 3);
    expect(complex.chnsPercent.C).toBeCloseTo((30 * 12.011 * 100) / 859.558, 4);
    expect(complex.chnsPercent.H).toBeCloseTo((24 * 1.008 * 100) / 859.558, 4);
    expect(complex.chnsPercent.N).toBeCloseTo((6 * 14.007 * 100) / 859.558, 4);
    expect(complex.chnsPercent.S).toBe(0);

    const adduct = parseChemicalFormula("C15H14N2O2S · 0.5 CH2Cl2");
    expect(adduct).toEqual({
      C: 15.5,
      H: 15,
      N: 2,
      O: 2,
      S: 1,
      Cl: 1,
    });

    const sulfuricAcid = parseChemicalFormula("H2SO4");
    expect(formatHillFormula(sulfuricAcid)).toBe("H2O4S");
  });

  it("audits anhydrous CHNS within ACS ±0.40% tolerance including exact floating-point boundaries", () => {
    const theo = computeTheoreticalChns("C15H14N2O2S");
    // Exact theoretical: C 62.9180%, H 4.9283%, N 9.7832%, S 11.1961%
    const passingAudit = auditElementalAnalysis("C15H14N2O2S", {
      C: Number((theo.chnsPercent.C - 0.12).toFixed(2)),
      H: Number((theo.chnsPercent.H + 0.08).toFixed(2)),
      N: Number((theo.chnsPercent.N - 0.05).toFixed(2)),
      S: Number((theo.chnsPercent.S + 0.11).toFixed(2)),
    });

    expect(passingAudit.tolerancePercent).toBe(ACS_CHNS_TOLERANCE_PERCENT);
    expect(passingAudit.passesTolerance).toBe(true);
    expect(passingAudit.failingElements).toEqual([]);
    expect(passingAudit.maxAbsDelta).toBeLessThanOrEqual(0.4);
    expect(passingAudit.acsReportText).toContain(
      "Anal. Calcd for C15H14N2O2S: C, 62.92; H, 4.93; N, 9.78; S, 11.20. Found:"
    );

    // Exact +0.40% boundary should pass without IEEE-754 drift rejection
    const boundaryPass = auditElementalAnalysis("C15H14N2O2S", {
      C: theo.chnsPercent.C + 0.4,
      H: theo.chnsPercent.H - 0.4,
    });
    expect(boundaryPass.passesTolerance).toBe(true);

    // +0.42% on Carbon should fail and specifically flag C
    const failingAudit = auditElementalAnalysis("C15H14N2O2S", {
      C: theo.chnsPercent.C - 0.42,
      H: theo.chnsPercent.H + 0.05,
      N: theo.chnsPercent.N - 0.03,
    });
    expect(failingAudit.passesTolerance).toBe(false);
    expect(failingAudit.failingElements).toEqual(["C"]);
  });

  it("identifies a 1.5 H2O sesquihydrate when anhydrous CHN fails ACS ±0.40% tolerance", () => {
    // True crystal composition: C12H10N4O2 · 1.5 H2O
    const trueHydrate = computeTheoreticalChns("C12H10N4O2·1.5H2O");
    const measured = {
      C: Number((trueHydrate.chnsPercent.C + 0.05).toFixed(2)),
      H: Number((trueHydrate.chnsPercent.H - 0.04).toFixed(2)),
      N: Number((trueHydrate.chnsPercent.N + 0.03).toFixed(2)),
    };

    const report = auditChnsAndFindSolvates("C12H10N4O2", measured);
    expect(report.anhydrous.passesTolerance).toBe(false);
    expect(report.anhydrous.maxAbsDelta).toBeGreaterThan(5.0);

    expect(report.diagnosis).toBe("solvate_resolved");
    expect(report.bestMatch.solvents).toHaveLength(1);
    expect(report.bestMatch.solvents[0].solventId).toBe("H2O");
    expect(report.bestMatch.solvents[0].equivalents).toBe(1.5);
    expect(report.bestMatch.evaluation.passesTolerance).toBe(true);
    expect(report.bestMatch.evaluation.maxAbsDelta).toBeLessThan(0.1);

    const expectedWaterWtPct =
      ((1.5 * RESIDUAL_SOLVENT_LIBRARY.H2O.molarMass) / trueHydrate.molarMass) * 100;
    expect(report.bestMatch.totalSolventWeightPercent).toBeCloseTo(expectedWaterWtPct, 4);
  });

  it("identifies residual 0.5 eq DCM solvate from depressed four-channel CHNS percentages", () => {
    const trueSolvate = computeTheoreticalChns("C15H14N2O2S·0.5CH2Cl2");
    const measured = {
      C: Number((trueSolvate.chnsPercent.C - 0.06).toFixed(2)),
      H: Number((trueSolvate.chnsPercent.H + 0.03).toFixed(2)),
      N: Number((trueSolvate.chnsPercent.N - 0.04).toFixed(2)),
      S: Number((trueSolvate.chnsPercent.S + 0.05).toFixed(2)),
    };

    const report = auditChnsAndFindSolvates("C15H14N2O2S", measured);
    expect(report.diagnosis).toBe("solvate_resolved");
    expect(report.bestMatch.solvateFormula).toBe("C15H14N2O2S · 0.5 DCM");
    expect(report.bestMatch.solvents[0].solventId).toBe("DCM");
    expect(report.bestMatch.solvents[0].equivalents).toBe(0.5);
    expect(report.bestMatch.evaluation.maxAbsDelta).toBeLessThan(0.1);
    expect(report.maxAbsDeltaImprovement).toBeGreaterThan(6.0);
  });

  it("supports both 0.25 and 0.5 equivalent step grids across the 6 canonical solvents", () => {
    expect(DEFAULT_RESIDUAL_SOLVENTS.map((s) => s.id)).toEqual([
      "H2O",
      "EtOAc",
      "DCM",
      "MeOH",
      "THF",
      "hexane",
    ]);

    // True crystal: C22H20FN3O3 · 0.25 EtOAc
    const quarterEtOAc = computeTheoreticalChns("C22H20FN3O3·0.25C4H8O2");
    const measured = {
      C: quarterEtOAc.chnsPercent.C + 0.03,
      H: quarterEtOAc.chnsPercent.H - 0.02,
      N: quarterEtOAc.chnsPercent.N + 0.02,
    };

    const fineReport = auditChnsAndFindSolvates("C22H20FN3O3", measured, { step: 0.25 });
    // 1 anhydrous + 6 solvents * 12 non-zero steps (0.25..3.0) = 73 candidates
    expect(fineReport.searchedCandidateCount).toBe(73);
    expect(fineReport.bestMatch.solvents[0].solventId).toBe("EtOAc");
    expect(fineReport.bestMatch.solvents[0].equivalents).toBe(0.25);
    expect(fineReport.bestMatch.evaluation.maxAbsDelta).toBeLessThan(0.05);

    const coarseCandidates = findResidualSolvates("C22H20FN3O3", measured, { step: 0.5 });
    // 1 anhydrous + 6 solvents * 6 non-zero steps (0.5..3.0) = 37 candidates
    expect(coarseCandidates).toHaveLength(37);
    expect(
      coarseCandidates.every(
        (c) => c.totalEquivalents === 0 || Math.abs((c.totalEquivalents * 10) % 5) < 1e-6
      )
    ).toBe(true);
  });

  it("cleanly discriminates hexane, THF, and MeOH solvates by their distinct C/H/N vectors", () => {
    const host = "C18H12N6";

    const hexaneTheo = computeTheoreticalChns("C18H12N6·0.75C6H14");
    const hexaneReport = auditChnsAndFindSolvates(host, {
      C: hexaneTheo.chnsPercent.C - 0.04,
      H: hexaneTheo.chnsPercent.H + 0.03,
      N: hexaneTheo.chnsPercent.N + 0.02,
    });
    expect(hexaneReport.bestMatch.solvents[0].solventId).toBe("hexane");
    expect(hexaneReport.bestMatch.solvents[0].equivalents).toBe(0.75);

    const thfTheo = computeTheoreticalChns("C18H12N6·1C4H8O");
    const thfReport = auditChnsAndFindSolvates(host, {
      C: thfTheo.chnsPercent.C + 0.05,
      H: thfTheo.chnsPercent.H - 0.03,
      N: thfTheo.chnsPercent.N - 0.04,
    });
    expect(thfReport.bestMatch.solvents[0].solventId).toBe("THF");
    expect(thfReport.bestMatch.solvents[0].equivalents).toBe(1);

    const meohTheo = computeTheoreticalChns("C18H12N6·2CH4O");
    const meohReport = auditChnsAndFindSolvates(host, {
      C: meohTheo.chnsPercent.C - 0.03,
      H: meohTheo.chnsPercent.H + 0.04,
      N: meohTheo.chnsPercent.N + 0.02,
    });
    expect(meohReport.bestMatch.solvents[0].solventId).toBe("MeOH");
    expect(meohReport.bestMatch.solvents[0].equivalents).toBe(2);
  });

  it("resolves binary hydrated organic co-solvates when maxCoSolvents is set to 2", () => {
    // Mixed crystal adduct: C16H11NO3S · 1.0 H2O · 0.5 DCM
    const mixedTheo = computeTheoreticalChns("C16H11NO3S·1H2O·0.5CH2Cl2");
    const measured = {
      C: mixedTheo.chnsPercent.C,
      H: mixedTheo.chnsPercent.H,
      N: mixedTheo.chnsPercent.N,
      S: mixedTheo.chnsPercent.S,
    };

    const singleOnly = auditChnsAndFindSolvates("C16H11NO3S", measured, {
      step: 0.5,
      maxCoSolvents: 1,
    });
    expect(singleOnly.bestMatch.evaluation.passesTolerance).toBe(false);

    const binaryReport = auditChnsAndFindSolvates("C16H11NO3S", measured, {
      step: 0.5,
      maxCoSolvents: 2,
    });
    expect(binaryReport.diagnosis).toBe("solvate_resolved");
    expect(binaryReport.bestMatch.solvateFormula).toBe("C16H11NO3S · 1 H2O · 0.5 DCM");
    expect(binaryReport.bestMatch.evaluation.maxAbsDelta).toBeLessThan(1e-6);
  });

  it("flags unresolved_discrepancy when non-combustible inorganic salt ash dilutes all CHNS channels", () => {
    // Pure C14H12N2O2 diluted by 15 wt% NaCl (0% C, 0% H, 0% N):
    // H% drops instead of rising (unlike H2O/MeOH), and N/C drops without organic C enrichment
    const pure = computeTheoreticalChns("C14H12N2O2");
    const naClDiluted = {
      C: pure.chnsPercent.C * 0.85,
      H: pure.chnsPercent.H * 0.85,
      N: pure.chnsPercent.N * 0.85,
    };

    const report = auditChnsAndFindSolvates("C14H12N2O2", naClDiluted);
    expect(report.anhydrous.passesTolerance).toBe(false);
    expect(report.diagnosis).toBe("unresolved_discrepancy");
    expect(report.passingCandidates).toHaveLength(0);
    expect(report.bestNonAnhydrousSolvate).not.toBeNull();
  });

  it("validates malformed formulas, invalid measured CHNS inputs, and illegal grid bounds", () => {
    expect(() => parseChemicalFormula("")).toThrow(/empty/i);
    expect(() => parseChemicalFormula("C10H12Xz")).toThrow(/Unknown chemical element symbol "Xz"/);
    expect(() => parseChemicalFormula("[Fe(CN)6")).toThrow(/Unclosed bracket/i);
    expect(() => parseChemicalFormula("Fe(CN]6")).toThrow(/Unbalanced bracket/i);

    expect(() => auditElementalAnalysis("C10H8", {})).toThrow(/At least one measured CHNS/);
    expect(() => auditElementalAnalysis("C10H8", { C: -0.5 })).toThrow(/between 0 and 100/);
    expect(() => auditElementalAnalysis("C10H8", { C: 65, H: 45 })).toThrow(/exceeds physically plausible/);

    expect(() =>
      findResidualSolvates("C10H8", { C: 93.7, H: 6.3 }, { step: 0 })
    ).toThrow(/step must be positive/);
    expect(() =>
      findResidualSolvates("C10H8", { C: 93.7, H: 6.3 }, { minEquivalents: 2, maxEquivalents: 1 })
    ).toThrow(/maxEquivalents/);
  });
});
