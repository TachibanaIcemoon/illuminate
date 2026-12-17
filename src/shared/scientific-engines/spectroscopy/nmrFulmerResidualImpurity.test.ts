import { describe, expect, it } from "vitest";
import {
  FULMER_DEUTERATED_SOLVENT_REFERENCES,
  FULMER_IMPURITY_BY_ID,
  FULMER_TRACE_IMPURITIES,
  SUPPORTED_FULMER_SOLVENTS,
  getFulmerImpuritySpectrum,
  identifyFulmerNmrImpurities,
  lookupFulmerImpurityByPeak,
  normalizeFulmerSolvent,
} from "./nmrFulmerResidualImpurity.js";

const REQUIRED_CORE_IMPURITIES = [
  "H2O",
  "EtOAc",
  "DCM",
  "THF",
  "DMF",
  "DMSO",
  "acetone",
  "MeOH",
  "EtOH",
  "toluene",
  "Et2O",
  "hexane",
  "grease",
  "silicone",
  "BHT",
] as const;

describe("nmrFulmerResidualImpurity — Organometallics 2010 Fulmer NMR Trace Impurity Engine", () => {
  it("embeds 30 curated Fulmer 2010 trace impurities across CDCl3, DMSO-d6, CD3CN, CD3OD, and D2O", () => {
    expect(SUPPORTED_FULMER_SOLVENTS).toEqual([
      "CDCl3",
      "DMSO-d6",
      "CD3CN",
      "CD3OD",
      "D2O",
    ]);
    expect(FULMER_TRACE_IMPURITIES.length).toBeGreaterThanOrEqual(25);
    expect(FULMER_TRACE_IMPURITIES.length).toBe(30);

    for (const id of REQUIRED_CORE_IMPURITIES) {
      const entry = FULMER_IMPURITY_BY_ID[id];
      expect(entry, `Missing core Fulmer impurity ${id}`).toBeDefined();
      expect(entry!.molecularWeight).toBeGreaterThan(0);
    }

    // Verify canonical residual lock-solvent reference peaks
    expect(
      FULMER_DEUTERATED_SOLVENT_REFERENCES.CDCl3.residual1H[0]?.shiftPpm,
    ).toBe(7.26);
    expect(
      FULMER_DEUTERATED_SOLVENT_REFERENCES.CDCl3.residual13C[0]?.shiftPpm,
    ).toBe(77.16);
    expect(
      FULMER_DEUTERATED_SOLVENT_REFERENCES["DMSO-d6"].residual1H[0]?.shiftPpm,
    ).toBe(2.5);
    expect(
      FULMER_DEUTERATED_SOLVENT_REFERENCES["DMSO-d6"].residual13C[0]?.shiftPpm,
    ).toBe(39.52);
    expect(
      FULMER_DEUTERATED_SOLVENT_REFERENCES.D2O.residual1H[0]?.shiftPpm,
    ).toBe(4.79);

    // Verify Fulmer 2010 corrected upfield PDMS silicone grease shift (-0.06 ppm) in DMSO-d6
    const pdmsDmso = getFulmerImpuritySpectrum("PDMS", "dmso-d6");
    expect(pdmsDmso).not.toBeNull();
    expect(pdmsDmso!.signals1H[0]?.shiftPpm).toBe(-0.06);
  });

  it("performs accurate single-peak 1H and 13C candidate lookups across deuterated solvents", () => {
    const dcmDmso = lookupFulmerImpurityByPeak({
      solvent: "DMSO-d6",
      nucleus: "1H",
      peak: { shiftPpm: 5.76, multiplicity: "s" },
    });
    expect(dcmDmso[0]?.impurityId).toBe("DCM");
    expect(dcmDmso[0]?.absErrorPpm).toBe(0);
    expect(dcmDmso[0]?.matchScore).toBe(1);

    const h2Cdcl3 = lookupFulmerImpurityByPeak({
      solvent: "chloroform-d",
      nucleus: "1H",
      peak: { shiftPpm: 4.62, multiplicity: "s" },
    });
    expect(h2Cdcl3[0]?.impurityId).toBe("H2");

    const acetone13CD2O = lookupFulmerImpurityByPeak({
      solvent: "D2O",
      nucleus: "13C",
      peak: { shiftPpm: 215.9, carbonType: "C" },
    });
    expect(acetone13CD2O[0]?.impurityId).toBe("acetone");
    expect(acetone13CD2O[0]?.assignment).toBe("C=O");
  });

  it("identifies EtOAc, DCM, and drifted H2O in CDCl3 while quantifying molar equivalents and wt% purity", () => {
    // Simulated workup residue in CDCl3 normalized to 1.00 eq of a 300.0 g/mol analyte:
    //  - Residual CHCl3 lock peak at 7.26 (s)
    //  - 0.250 eq EtOAc (MW 88.106 -> 22.0265 g/mol analyte): 4.12 (q, 0.50H), 2.05 (s, 0.75H), 1.26 (t, 0.75H)
    //  - 0.100 eq DCM   (MW 84.933 ->  8.4933 g/mol analyte): 5.30 (s, 0.20H)
    //  - 0.400 eq H2O   (MW 18.015 ->  7.2060 g/mol analyte): 1.63 (br s, 0.80H, +0.07 ppm H-bond drift)
    //  - 1 genuinely unexplained analyte/byproduct peak at 6.45 (d, 1.00H)
    const report = identifyFulmerNmrImpurities({
      solvent: "CDCl3",
      analyteMolecularWeight: 300.0,
      analyteEquivalents: 1.0,
      peaks1H: [
        { shiftPpm: 7.26, multiplicity: "s", integral: 0.15 },
        { shiftPpm: 6.45, multiplicity: "d", integral: 1.0 },
        { shiftPpm: 5.3, multiplicity: "s", integral: 0.2 },
        { shiftPpm: 4.12, multiplicity: "q", integral: 0.5, couplingHz: 7.1 },
        { shiftPpm: 2.05, multiplicity: "s", integral: 0.75 },
        { shiftPpm: 1.63, multiplicity: "br s", integral: 0.8 },
        { shiftPpm: 1.26, multiplicity: "t", integral: 0.75, couplingHz: 7.1 },
      ],
    });

    expect(report.residualSolventMatches).toHaveLength(1);
    expect(report.residualSolventMatches[0]?.peakIndex).toBe(0);

    const primaryIds = report.primaryAssignedImpurities.map(
      (imp) => imp.impurityId,
    );
    expect(primaryIds).toContain("EtOAc");
    expect(primaryIds).toContain("DCM");
    expect(primaryIds).toContain("H2O");
    // EtOH (shares ~1.25 t, lacks 3.72 q) must not be falsely promoted to primary assignment
    expect(primaryIds).not.toContain("EtOH");

    const etoac = report.primaryAssignedImpurities.find(
      (i) => i.impurityId === "EtOAc",
    )!;
    expect(etoac.confidence).toBe("high");
    expect(etoac.nonExchangeable1HCoverage).toBe(1);
    expect(etoac.integralStoichiometryCosine).toBeCloseTo(1.0, 5);
    expect(etoac.estimatedMolarEquivalents).toBeCloseTo(0.25, 5);

    const dcm = report.primaryAssignedImpurities.find(
      (i) => i.impurityId === "DCM",
    )!;
    expect(dcm.estimatedMolarEquivalents).toBeCloseTo(0.1, 5);

    const h2o = report.primaryAssignedImpurities.find(
      (i) => i.impurityId === "H2O",
    )!;
    expect(h2o.estimatedMolarEquivalents).toBeCloseTo(0.4, 5);

    // Total impurity mass = 22.0265 + 8.4933 + 7.2060 = 37.7258 g per 300.0 g analyte -> 11.1705 wt%
    const expectedImpWtPct = (37.7258 / (300.0 + 37.7258)) * 100;
    expect(report.totalPrimaryImpurityWeightPercent).toBeCloseTo(
      expectedImpWtPct,
      3,
    );
    expect(report.estimatedAnalyteWeightPurityPercent).toBeCloseTo(
      100 - expectedImpWtPct,
      3,
    );

    // Only index 1 (6.45 ppm doublet) remains unexplained
    expect(report.unexplained1HPeakIndices).toEqual([1]);
    expect(report.explained1HFraction).toBeCloseTo(6 / 7, 4);
  });

  it("distinguishes polymeric hydrocarbon grease from n-hexane using 1H CH2:CH3 stoichiometry and 13C 29.71 ppm", () => {
    // Polymeric stopcock grease: huge (CH2)n envelope at 1.26 (br s) vs tiny CH3 at 0.86 (m), single 13C at 29.71 ppm
    const greaseReport = identifyFulmerNmrImpurities({
      solvent: "CDCl3",
      peaks1H: [
        { shiftPpm: 1.26, multiplicity: "br s", integral: 14.0 },
        { shiftPpm: 0.86, multiplicity: "m", integral: 1.5 },
      ],
      peaks13C: [{ shiftPpm: 29.71, carbonType: "CH2" }],
    });

    expect(greaseReport.primaryAssignedImpurities[0]?.impurityId).toBe(
      "grease",
    );
    expect(
      greaseReport.primaryAssignedImpurities[0]?.corroboratedByBothNuclei,
    ).toBe(true);

    // Volatile n-hexane: 8:6 CH2:CH3 integral ratio + 3 distinct 13C signals (31.64, 22.70, 14.14 ppm)
    const hexaneReport = identifyFulmerNmrImpurities({
      solvent: "CDCl3",
      peaks1H: [
        { shiftPpm: 1.26, multiplicity: "m", integral: 1.6 },
        { shiftPpm: 0.88, multiplicity: "t", integral: 1.2, couplingHz: 6.8 },
      ],
      peaks13C: [
        { shiftPpm: 31.64, carbonType: "CH2" },
        { shiftPpm: 22.7, carbonType: "CH2" },
        { shiftPpm: 14.14, carbonType: "CH3" },
      ],
    });

    expect(hexaneReport.primaryAssignedImpurities[0]?.impurityId).toBe(
      "hexane",
    );
    expect(
      hexaneReport.primaryAssignedImpurities[0]?.integralStoichiometryCosine,
    ).toBeCloseTo(1.0, 5);
    expect(
      hexaneReport.primaryAssignedImpurities[0]?.corroboratedByBothNuclei,
    ).toBe(true);
  });

  it("identifies DMF in DMSO-d6 and BHT stabilizer in CD3CN without penalizing exchanged phenolic OH", () => {
    const dmfReport = identifyFulmerNmrImpurities({
      solvent: "DMSO-d6",
      peaks1H: [
        { shiftPpm: 7.95, multiplicity: "s", integral: 0.1 },
        { shiftPpm: 2.89, multiplicity: "s", integral: 0.3 },
        { shiftPpm: 2.73, multiplicity: "s", integral: 0.3 },
      ],
      peaks13C: [
        { shiftPpm: 162.3 },
        { shiftPpm: 35.73 },
        { shiftPpm: 30.73 },
      ],
    });

    const dmf = dmfReport.primaryAssignedImpurities[0]!;
    expect(dmf.impurityId).toBe("DMF");
    expect(dmf.confidence).toBe("high");
    expect(dmf.matched1H).toHaveLength(3);
    expect(dmf.estimatedMolarEquivalents).toBeCloseTo(0.1, 5);

    // BHT stabilizer in CD3CN with phenolic OH exchanged/unobserved: 6.97 (2H), 2.22 (3H), 1.39 (18H)
    const bhtReport = identifyFulmerNmrImpurities({
      solvent: "acetonitrile-d3",
      peaks1H: [
        { shiftPpm: 6.97, multiplicity: "s", integral: 0.04 },
        { shiftPpm: 2.22, multiplicity: "s", integral: 0.06 },
        { shiftPpm: 1.39, multiplicity: "s", integral: 0.36 },
      ],
    });

    const bht = bhtReport.primaryAssignedImpurities[0]!;
    expect(bht.impurityId).toBe("BHT");
    expect(bht.confidence).toBe("high");
    expect(bht.nonExchangeable1HCoverage).toBe(1);
    expect(bht.missingNonExchangeable1H).toEqual([]);
    expect(bht.estimatedMolarEquivalents).toBeCloseTo(0.02, 5);
  });

  it("handles both dry OH-coupled and wet exchange-decoupled MeOH in DMSO-d6", () => {
    const dryMeoh = identifyFulmerNmrImpurities({
      solvent: "DMSO-d6",
      peaks1H: [
        { shiftPpm: 4.01, multiplicity: "q", couplingHz: 5.2, integral: 0.2 },
        { shiftPpm: 3.16, multiplicity: "d", couplingHz: 5.2, integral: 0.6 },
      ],
    });
    expect(dryMeoh.primaryAssignedImpurities[0]?.impurityId).toBe("MeOH");
    expect(dryMeoh.primaryAssignedImpurities[0]?.confidence).toBe("high");

    // In trace-wet/acidic DMSO-d6, OH exchanges rapidly so CH3 collapses from doublet to singlet at 3.16 ppm
    const wetMeoh = identifyFulmerNmrImpurities({
      solvent: "DMSO-d6",
      strictMultiplicity: true,
      peaks1H: [{ shiftPpm: 3.16, multiplicity: "s", integral: 0.6 }],
    });
    expect(wetMeoh.primaryAssignedImpurities[0]?.impurityId).toBe("MeOH");
    expect(wetMeoh.primaryAssignedImpurities[0]?.confidence).toBe("high");
  });

  it("identifies THF and acetone in D2O and Et2O in CD3OD alongside residual lock-solvent signals", () => {
    const d2oReport = identifyFulmerNmrImpurities({
      solvent: "D2O",
      peaks1H: [
        { shiftPpm: 4.79, multiplicity: "s" },
        { shiftPpm: 3.74, multiplicity: "m", integral: 0.4 },
        { shiftPpm: 2.22, multiplicity: "s", integral: 0.6 },
        { shiftPpm: 1.88, multiplicity: "m", integral: 0.4 },
      ],
      peaks13C: [
        { shiftPpm: 215.94 },
        { shiftPpm: 68.68 },
        { shiftPpm: 30.89 },
        { shiftPpm: 25.67 },
      ],
    });

    expect(d2oReport.residualSolventMatches[0]?.assignment).toContain("HDO");
    const d2oIds = d2oReport.primaryAssignedImpurities.map((i) => i.impurityId);
    expect(d2oIds).toEqual(expect.arrayContaining(["THF", "acetone"]));
    expect(d2oReport.explained1HFraction).toBe(1);
    expect(d2oReport.explained13CFraction).toBe(1);

    const cd3odReport = identifyFulmerNmrImpurities({
      solvent: "CD3OD",
      peaks1H: [
        { shiftPpm: 3.49, multiplicity: "q", couplingHz: 7.0, integral: 0.4 },
        { shiftPpm: 3.31, multiplicity: "quint" },
        { shiftPpm: 1.18, multiplicity: "t", couplingHz: 7.0, integral: 0.6 },
      ],
    });
    expect(cd3odReport.primaryAssignedImpurities.map((i) => i.impurityId)).toEqual([
      "Et2O",
    ]);
  });

  it("enforces strictMultiplicity filtering and resolves toluene overlapping the 7.26 ppm CDCl3 lock peak", () => {
    // A quartet at 5.30 ppm cannot be DCM (which is strictly a singlet) when strictMultiplicity is true
    const strictDcmReject = lookupFulmerImpurityByPeak({
      solvent: "CDCl3",
      nucleus: "1H",
      peak: { shiftPpm: 5.3, multiplicity: "q" },
      strictMultiplicity: true,
    });
    expect(strictDcmReject).toHaveLength(0);

    // Toluene in CDCl3 has ArH(3,5) at 7.25 m (within 0.05 ppm of 7.26 CDCl3), ArH(2,4,6) at 7.17 m, and ArCH3 at 2.36 s
    const tolueneReport = identifyFulmerNmrImpurities({
      solvent: "CDCl3",
      peaks1H: [
        { shiftPpm: 7.25, multiplicity: "m", integral: 0.2 },
        { shiftPpm: 7.17, multiplicity: "m", integral: 0.3 },
        { shiftPpm: 2.36, multiplicity: "s", integral: 0.3 },
      ],
    });
    expect(tolueneReport.primaryAssignedImpurities[0]?.impurityId).toBe(
      "toluene",
    );
    expect(
      tolueneReport.primaryAssignedImpurities[0]?.nonExchangeable1HCoverage,
    ).toBe(1);
  });

  it("validates solvent aliases, non-finite shifts, tolerances, and unrecognized multiplicities cleanly", () => {
    expect(normalizeFulmerSolvent("  MeOD ")).toBe("CD3OD");
    expect(normalizeFulmerSolvent("(CD3)2SO")).toBe("DMSO-d6");
    expect(() => normalizeFulmerSolvent("C6D6")).toThrow(
      /Unsupported NMR deuterated solvent/,
    );
    expect(() =>
      lookupFulmerImpurityByPeak({
        solvent: "CDCl3",
        nucleus: "1H",
        peak: { shiftPpm: Number.NaN },
      }),
    ).toThrow(/finite/);
    expect(() =>
      lookupFulmerImpurityByPeak({
        solvent: "CDCl3",
        nucleus: "1H",
        peak: { shiftPpm: 5.3 },
        tolerance1HPpm: 0,
      }),
    ).toThrow(/positive finite/);
    expect(() =>
      lookupFulmerImpurityByPeak({
        solvent: "CDCl3",
        nucleus: "1H",
        peak: { shiftPpm: 5.3, multiplicity: "hexadecaplet" },
      }),
    ).toThrow(/Unrecognized NMR multiplicity/);
  });
});
