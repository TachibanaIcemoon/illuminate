import { describe, expect, it } from "vitest";
import {
  auditQnmrRecycleDelay,
  computeQnmrInternalStandardAssay,
  computeSinglePeakQnmrPurityPercent,
  computeSteadyStateMagnetizationFraction,
  formatQnmrAssayMarkdown,
  getQnmrReferenceStandard,
  listQnmrReferenceStandards,
  QNMR_CERTIFIED_STANDARDS,
} from "./qnmrInternalStandardAssay.js";

describe("qnmrInternalStandardAssay analytical spectroscopy engine", () => {
  it("exposes all 5 built-in certified reference standards and resolves common aliases & CAS numbers", () => {
    const allStandards = listQnmrReferenceStandards();
    expect(allStandards).toHaveLength(5);

    const ids = allStandards.map((s) => s.id);
    expect(ids).toEqual([
      "1,3,5-trimethoxybenzene",
      "maleic acid",
      "dimethyl sulfone",
      "dibromomethane",
      "mesitylene",
    ]);

    expect(getQnmrReferenceStandard("TMB").id).toBe("1,3,5-trimethoxybenzene");
    expect(getQnmrReferenceStandard("621-23-8").molecularWeightGPerMol).toBe(
      168.19,
    );
    expect(getQnmrReferenceStandard("maleic_acid").id).toBe("maleic acid");
    expect(getQnmrReferenceStandard("DMSO2").id).toBe("dimethyl sulfone");
    expect(
      QNMR_CERTIFIED_STANDARDS["dimethyl sulfone"].signals.methyl_6H
        ?.protonCount,
    ).toBe(6);
    expect(getQnmrReferenceStandard("CH2Br2").densityGPerMl).toBe(2.497);
    expect(
      getQnmrReferenceStandard("1,3,5-trimethylbenzene").densityGPerMl,
    ).toBe(0.864);

    expect(() => getQnmrReferenceStandard("unknown_standard")).toThrow(
      RangeError,
    );
  });

  it("computes exact absolute massPurityPercent via P_x = (I_x/I_std)*(N_std/N_x)*(MW_x/MW_std)*(m_std/m_sample)*P_std with 1,3,5-trimethoxybenzene", () => {
    // Analyte: 5-Hydroxymethylfurfural (HMF), MW_x = 126.11 g/mol, true purity = 94.50%
    // Weigh m_sample = 20.00 mg -> pure analyte = 18.90 mg = 0.1498691618 mmol
    // Internal standard: 1,3,5-trimethoxybenzene (MW_std = 168.19, P_std = 99.9%)
    // Weigh m_std = 16.83583584 mg -> pure m_std = 16.819 mg = 0.10000000 mmol
    const mwX = 126.11;
    const mwStd = 168.19;
    const pStd = 99.9;
    const mSample = 20.0;
    const mStd = 16.819 / (pStd / 100);
    const nAnalyteMmol = (mSample * 0.945) / mwX; // 0.14986916184283562 mmol
    const nStdMmol = 0.1;

    // If I_std (3H aromatic singlet) is calibrated to 3.0000 (1.0000 per proton for 0.1 mmol),
    // then analyte 1H aldehyde CHO singlet (N_x = 1) has I_x = nAnalyteMmol / nStdMmol * 1 = 1.498691618
    const iStd3H = 3.0;
    const iAnalyte1H = (nAnalyteMmol / nStdMmol) * 1.0;

    const singlePeakPurity = computeSinglePeakQnmrPurityPercent({
      analyteIntegral: iAnalyte1H,
      standardIntegral: iStd3H,
      analyteProtonCount: 1,
      standardProtonCount: 3,
      analyteMolecularWeightGPerMol: mwX,
      standardMolecularWeightGPerMol: mwStd,
      standardMassMg: mStd,
      sampleMassMg: mSample,
      standardPurityPercent: pStd,
    });
    expect(singlePeakPurity).toBeCloseTo(94.5, 8);

    const assay3H = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "1,3,5-trimethoxybenzene",
        massMg: mStd,
        integral: iStd3H,
      },
      analyte: {
        name: "5-Hydroxymethylfurfural",
        molecularWeightGPerMol: mwX,
        sampleMassMg: mSample,
        signals: [
          {
            label: "CHO singlet",
            chemicalShiftPpm: 9.59,
            protonCount: 1,
            integral: iAnalyte1H,
            t1Seconds: 3.0,
          },
        ],
      },
      acquisition: {
        relaxationDelayD1Seconds: 15.0,
        acquisitionTimeAqSeconds: 3.0,
        solvent: "CDCl3",
      },
    });

    expect(assay3H.massPurityPercent).toBeCloseTo(94.5, 8);
    expect(assay3H.analytePureMassMg).toBeCloseTo(18.9, 8);
    expect(assay3H.analyteMmol).toBeCloseTo(nAnalyteMmol, 8);
    expect(assay3H.recycleDelayAudit.passes5T1Rule).toBe(true);
    expect(assay3H.warnings).toEqual([]);

    // Switching to TMB's methoxy_9H signal (N_std = 9, I_std = 9.0000) yields identical purity
    const assay9H = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "TMB",
        signalKey: "methoxy_9H",
        massMg: mStd,
        integral: 9.0,
      },
      analyte: {
        molecularWeightGPerMol: mwX,
        sampleMassMg: mSample,
        signals: [
          {
            label: "CHO singlet",
            protonCount: 1,
            integral: iAnalyte1H,
          },
        ],
      },
    });
    expect(assay9H.standard.protonCount).toBe(9);
    expect(assay9H.massPurityPercent).toBeCloseTo(94.5, 8);
  });

  it("supports maleic acid in D2O and dimethyl sulfone in DMSO-d6 for polar CRM purity assays", () => {
    // Maleic acid (MW 116.07, N_std = 2, P_std = 99.9%) in D2O
    const maleicAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "maleic acid",
        massMg: 11.607,
        purityPercent: 100,
        integral: 2.0,
      },
      analyte: {
        name: "Levulinic acid",
        molecularWeightGPerMol: 116.11,
        sampleMassMg: 15.0,
        signals: [
          {
            label: "CH3CO singlet",
            chemicalShiftPpm: 2.22,
            protonCount: 3,
            integral: 3.6, // 0.12 mmol -> 13.9332 mg -> 92.888% purity
          },
        ],
      },
      acquisition: {
        relaxationDelayD1Seconds: 20.0,
        acquisitionTimeAqSeconds: 2.5,
        solvent: "D2O",
      },
    });

    expect(maleicAssay.standard.chemicalShiftPpm).toBe(6.35);
    expect(maleicAssay.analyteMmol).toBeCloseTo(0.12, 8);
    expect(maleicAssay.massPurityPercent).toBeCloseTo(
      ((0.12 * 116.11) / 15.0) * 100,
      8,
    );
    expect(maleicAssay.recycleDelayAudit.passes5T1Rule).toBe(true);

    // Dimethyl sulfone (MW 94.13, N_std = 6, P_std = 99.9%) in DMSO-d6
    const dmso2Assay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "dimethyl sulfone",
        massMg: 9.413,
        purityPercent: 100,
        integral: 6.0,
      },
      analyte: {
        name: "2,5-Furandicarboxylic acid (FDCA)",
        molecularWeightGPerMol: 156.09,
        sampleMassMg: 16.0,
        signals: [
          {
            label: "Furan Ar-H singlet",
            chemicalShiftPpm: 7.29,
            protonCount: 2,
            integral: 1.96, // 0.098 mmol -> 15.29682 mg -> 95.605125%
          },
        ],
      },
      acquisition: {
        relaxationDelayD1Seconds: 12.0,
        acquisitionTimeAqSeconds: 3.0,
        solvent: "DMSO-d6",
      },
    });

    expect(dmso2Assay.standard.chemicalShiftPpm).toBe(2.99);
    expect(dmso2Assay.massPurityPercent).toBeCloseTo(
      ((0.098 * 156.09) / 16.0) * 100,
      8,
    );
    expect(dmso2Assay.warnings).toEqual([]);
  });

  it("computes in-situ reaction molarYieldPercent with volumetric liquid standards (dibromomethane & mesitylene) and aliquot scaling", () => {
    // Whole-pot microsyringe addition of 10.0 uL dibromomethane (rho = 2.497 g/mL, MW = 173.83, P = 99.5%, N_std = 2)
    // m_std = 24.97 mg, pureMmol = 24.97 * 0.995 / 173.83 = 0.14292786 mmol
    const ch2br2Mmol = (10.0 * 2.497 * 0.995) / 173.83;
    // Target reaction: 0.250 mmol HMF -> DFF (1:1 stoichiometry) at 88.0% true molar yield (0.220 mmol DFF)
    const targetDffMmol = 0.25 * 0.88; // 0.220 mmol
    const iStd = 2.0; // 1.0 per proton for ch2br2Mmol
    const iProduct2H = (targetDffMmol / ch2br2Mmol) * 2.0;

    const dffYieldAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "dibromomethane",
        volumeUl: 10.0,
        integral: iStd,
      },
      analyte: {
        name: "2,5-Diformylfuran (DFF)",
        molecularWeightGPerMol: 124.09,
        limitingSubstrateMmol: 0.25,
        signals: [
          {
            label: "CHO singlet",
            chemicalShiftPpm: 9.86,
            protonCount: 2,
            integral: iProduct2H,
          },
        ],
      },
      acquisition: {
        relaxationDelayD1Seconds: 25.0,
        acquisitionTimeAqSeconds: 3.0,
        solvent: "CDCl3",
      },
    });

    expect(dffYieldAssay.standard.massMg).toBeCloseTo(24.97, 8);
    expect(dffYieldAssay.analyteMmol).toBeCloseTo(0.22, 8);
    expect(dffYieldAssay.molarYieldPercent).toBeCloseTo(88.0, 8);
    expect(dffYieldAssay.analytePureMassMg).toBeCloseTo(0.22 * 124.09, 6);
    expect(dffYieldAssay.warnings).toEqual([]);

    // Aliquot-spiked mesitylene assay: 20% aliquot (0.5 mL of 2.5 mL reaction) spiked with 15.0 uL mesitylene
    // rho = 0.864 g/mL -> m_std = 12.96 mg, P_std = 100%, MW = 120.19 -> n_std = 0.10782927 mmol
    // Suppose limiting substrate = 1.00 mmol, stoichiometricFactor = 0.5 (dimerization -> max 0.50 mmol dimer)
    // Dimer formed in whole pot = 0.40 mmol (80.0% yield) -> in 20% aliquot tube = 0.08 mmol
    const mesityleneMmol = (15.0 * 0.864) / 120.19;
    const iMesitylene3H = 3.0;
    const iDimer4H = (0.08 / mesityleneMmol) * 4.0;

    const aliquotAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "mesitylene",
        volumeUl: 15.0,
        purityPercent: 100,
        integral: iMesitylene3H,
      },
      analyte: {
        name: "Coupled Biphenyl Dimer",
        limitingSubstrateMmol: 1.0,
        stoichiometricFactor: 0.5,
        aliquotFraction: 0.2,
        signals: [
          {
            label: "Ortho Ar-H doublet",
            protonCount: 4,
            integral: iDimer4H,
          },
        ],
      },
    });

    expect(aliquotAssay.theoreticalProductMmol).toBe(0.5);
    expect(aliquotAssay.signals[0]?.analyteTubeMmol).toBeCloseTo(0.08, 8);
    expect(aliquotAssay.analyteMmol).toBeCloseTo(0.4, 8);
    expect(aliquotAssay.molarYieldPercent).toBeCloseTo(80.0, 8);
  });

  it("computes multi-reporter-proton RSD% and detects hidden co-resonating peak overlap", () => {
    // 3 clean reporter peaks with normalized per-proton integrals: 0.995, 1.000, 1.005 (mean = 1.000, SD = 0.005, RSD = 0.50%)
    const cleanMultiAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "1,3,5-trimethoxybenzene",
        massMg: 16.819,
        purityPercent: 100,
        integral: 3.0, // 1.000 per proton for 0.100 mmol
      },
      analyte: {
        name: "Methyl 4-methoxybenzoate",
        molecularWeightGPerMol: 166.17,
        sampleMassMg: 18.0,
        signals: [
          { label: "Ar-H H2/H6 (2H)", protonCount: 2, integral: 1.99 }, // 0.995 / H
          { label: "COOCH3 (3H)", protonCount: 3, integral: 3.0 }, // 1.000 / H
          { label: "Ar-OCH3 (3H)", protonCount: 3, integral: 3.015 }, // 1.005 / H
        ],
      },
    });

    expect(cleanMultiAssay.rsdPercent).toBeCloseTo(0.5, 8);
    expect(cleanMultiAssay.reporterStatistics.consistencyGrade).toBe(
      "crm_grade",
    );
    expect(cleanMultiAssay.reporterStatistics.passesRsdThreshold).toBe(true);
    expect(cleanMultiAssay.massPurityPercent).toBeCloseTo(
      (16.617 / 18.0) * 100,
      8,
    );
    expect(cleanMultiAssay.warnings).toEqual([]);

    // Now contaminate the Ar-OCH3 (3H) peak with +15% co-resonating impurity overlap -> 3.45 integral (1.15 / H)
    const overlappedAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "1,3,5-trimethoxybenzene",
        massMg: 16.819,
        purityPercent: 100,
        integral: 3.0,
      },
      analyte: {
        name: "Impure Ester Sample",
        molecularWeightGPerMol: 166.17,
        sampleMassMg: 18.0,
        signals: [
          { label: "Ar-H H2/H6 (2H)", protonCount: 2, integral: 1.99 },
          { label: "COOCH3 (3H)", protonCount: 3, integral: 3.0 },
          { label: "Ar-OCH3 (3H)", protonCount: 3, integral: 3.45 },
        ],
      },
    });

    expect(overlappedAssay.rsdPercent).toBeGreaterThan(8.0);
    expect(overlappedAssay.reporterStatistics.consistencyGrade).toBe(
      "suspect_overlap",
    );
    expect(overlappedAssay.reporterStatistics.passesRsdThreshold).toBe(false);
    expect(overlappedAssay.reporterStatistics.mostDiscrepantSignalLabel).toBe(
      "Ar-OCH3 (3H)",
    );
    expect(
      overlappedAssay.warningDetails.some(
        (w) => w.code === "reporter_rsd_exceeded",
      ),
    ).toBe(true);
  });

  it("audits 5*T1 spin-lattice recycle delays and computes exact Bloch/Ernst steady-state saturation correction", () => {
    // Routine fast NMR: d1 = 1.0 s, aq = 3.0 s -> T_rec = 4.0 s, 90-deg pulse
    // Standard T1 = 2.0 s -> f_ss(2.0) = 1 - exp(-4/2) = 0.8646647168
    // Analyte slow aldehyde T1 = 6.0 s -> f_ss(6.0) = 1 - exp(-4/6) = 0.4865828810
    // True equimolar reaction (true molar yield = 90.0%), but differential T1 saturation suppresses I_x / I_std!
    const fStd = 1 - Math.exp(-4.0 / 2.0);
    const fAnalyte = 1 - Math.exp(-4.0 / 6.0);
    const trueYieldFraction = 0.9;
    const observedAnalyteIntegral =
      trueYieldFraction * (fAnalyte / fStd) * 1.0;

    const saturatedAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "dimethyl sulfone",
        massMg: 9.413, // 0.100 mmol at 100% purity
        purityPercent: 100,
        integral: 6.0, // 1.000 per proton
        t1Seconds: 2.0,
      },
      analyte: {
        name: "Slow-Relaxing Aldehyde",
        limitingSubstrateMmol: 0.1,
        signals: [
          {
            label: "CHO singlet",
            protonCount: 1,
            integral: observedAnalyteIntegral,
            t1Seconds: 6.0,
          },
        ],
      },
      acquisition: {
        relaxationDelayD1Seconds: 1.0,
        acquisitionTimeAqSeconds: 3.0,
        pulseFlipAngleDeg: 90,
        numberOfScans: 16,
        dummyScans: 2,
      },
    });

    const audit = saturatedAssay.recycleDelayAudit;
    expect(audit.maxT1Seconds).toBe(6.0);
    expect(audit.required5T1Seconds).toBe(30.0);
    expect(audit.recommended7T1Seconds).toBe(42.0);
    expect(audit.totalRecycleTimeSeconds).toBe(4.0);
    expect(audit.minimumD1For5T1Seconds).toBe(27.0);
    expect(audit.deficitTo5T1Seconds).toBe(26.0);
    expect(audit.passes5T1Rule).toBe(false);
    expect(audit.passes7T1MetrologicalRule).toBe(false);
    expect(audit.worstCaseMagnetizationRecoveryPercent).toBeCloseTo(
      fAnalyte * 100,
      6,
    );
    expect(audit.estimatedExperimentTimeSeconds).toBe(18 * 4.0);
    expect(
      saturatedAssay.warningDetails.some(
        (w) => w.code === "recycle_delay_below_5t1",
      ),
    ).toBe(true);

    // Uncorrected apparent yield is heavily underestimated (~50.65%), whereas T1-corrected yield recovers exact 90.0%!
    expect(saturatedAssay.molarYieldPercent).toBeLessThan(55);
    expect(saturatedAssay.t1CorrectedMolarYieldPercent).toBeCloseTo(90.0, 6);

    // Ernst 30-degree flip angle recovers significantly higher steady-state magnetization than 90-degree pulse
    const recovery90 = computeSteadyStateMagnetizationFraction(4.0, 6.0, 90);
    const recovery30 = computeSteadyStateMagnetizationFraction(4.0, 6.0, 30);
    expect(recovery30).toBeGreaterThan(recovery90);

    // Metrological 7*T1 compliant acquisition (d1 = 39 s + aq = 3 s = 42 s) passes both 5*T1 and 7*T1
    const compliantAudit = auditQnmrRecycleDelay({
      relaxationDelayD1Seconds: 39.0,
      acquisitionTimeAqSeconds: 3.0,
      spinT1Entries: [{ label: "CHO", t1Seconds: 6.0 }],
    });
    expect(compliantAudit.passes5T1Rule).toBe(true);
    expect(compliantAudit.passes7T1MetrologicalRule).toBe(true);
    expect(compliantAudit.worstCaseMagnetizationRecoveryPercent).toBeGreaterThan(
      99.9,
    );
  });

  it("handles zero-yield blank reaction runs (integral = 0) cleanly without NaN division errors", () => {
    const blankAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "dibromomethane",
        volumeUl: 10.0,
        integral: 2.0,
      },
      analyte: {
        name: "Uncatalyzed Control Blank",
        limitingSubstrateMmol: 0.2,
        signals: [
          { label: "Product H-a", protonCount: 2, integral: 0 },
          { label: "Product H-b", protonCount: 3, integral: 0 },
        ],
      },
    });

    expect(blankAssay.analyteMmol).toBe(0);
    expect(blankAssay.molarYieldPercent).toBe(0);
    expect(blankAssay.rsdPercent).toBe(0);
    expect(Number.isNaN(blankAssay.rsdPercent)).toBe(false);
  });

  it("flags micro-weighing (< 2 mg), >100% purity anomalies, and extreme integral dynamic range, and formats Markdown", () => {
    const flaggedAssay = computeQnmrInternalStandardAssay({
      standard: {
        standardId: "1,3,5-trimethoxybenzene",
        massMg: 1.2, // < 2.0 mg micro-weighing
        purityPercent: 100,
        integral: 3.0,
      },
      analyte: {
        name: "Over-Integrated Sample",
        molecularWeightGPerMol: 200.0,
        sampleMassMg: 30.0,
        signals: [
          {
            label: "Singlet A",
            protonCount: 1,
            integral: 25.0, // per-proton ratio = 25 / 1 = 25 (> 20) and purity > 102%
          },
        ],
      },
      acquisition: {
        relaxationDelayD1Seconds: 15.0,
        acquisitionTimeAqSeconds: 2.0,
      },
    });

    const codes = flaggedAssay.warningDetails.map((w) => w.code);
    expect(codes).toContain("micro_weighing_uncertainty");
    expect(codes).toContain("extreme_integral_ratio");
    expect(codes).toContain("purity_exceeds_100_percent");

    const markdown = formatQnmrAssayMarkdown(flaggedAssay);
    expect(markdown).toContain("### qNMR Internal-Standard Assay: Over-Integrated Sample");
    expect(markdown).toContain("1,3,5-Trimethoxybenzene");
    expect(markdown).toContain("| 1 | Singlet A |");
    expect(markdown).toContain("**Diagnostic Warnings:**");
  });

  it("enforces strict domain validation on invalid masses, volumes, proton counts, and acquisition parameters", () => {
    // Both massMg and volumeUl simultaneously
    expect(() =>
      computeQnmrInternalStandardAssay({
        standard: {
          standardId: "dibromomethane",
          massMg: 10,
          volumeUl: 5,
          integral: 2,
        },
        analyte: {
          limitingSubstrateMmol: 0.1,
          signals: [{ label: "H1", protonCount: 1, integral: 1 }],
        },
      }),
    ).toThrow(RangeError);

    // sampleMassMg without analyte molecularWeightGPerMol
    expect(() =>
      computeQnmrInternalStandardAssay({
        standard: {
          standardId: "TMB",
          massMg: 10,
          integral: 3,
        },
        analyte: {
          sampleMassMg: 15,
          signals: [{ label: "H1", protonCount: 1, integral: 1 }],
        },
      }),
    ).toThrow(RangeError);

    // Empty signals array
    expect(() =>
      computeQnmrInternalStandardAssay({
        standard: {
          standardId: "TMB",
          massMg: 10,
          integral: 3,
        },
        analyte: {
          limitingSubstrateMmol: 0.1,
          signals: [],
        },
      }),
    ).toThrow(RangeError);

    // Invalid flip angle > 90 deg
    expect(() => computeSteadyStateMagnetizationFraction(10, 2, 120)).toThrow(
      RangeError,
    );
  });
});
