import { describe, expect, it } from "vitest";
import {
  analyzeCatalystDigestion,
  calculateSingleMetalLoading,
  computeSerialDilutionFactor,
  concentrationToMgPerL,
  evaluateFiltrateLeaching,
  runCatalystIcpMassBalance,
} from "./icpDigestionMetalLoading.js";

describe("icpDigestionMetalLoading engine", () => {
  it("computes exact wt%, molar loading, and synthesis incorporation efficiency for single-metal Pd/C digestion", () => {
    const pd = calculateSingleMetalLoading({
      element: "pd",
      digestedCatalystMassMg: 25.0,
      volumetricFlaskVolumeMl: 50.0,
      serialDilutions: [{ aliquotMl: 1.0, finalVolumeMl: 10.0 }],
      measuredReading: 2.52,
      blankReading: 0.02,
      unit: "ppm",
      nominalWtPercent: 5.2,
    });

    expect(pd.element).toBe("Pd");
    expect(pd.totalDilutionFactor).toBeCloseTo(10, 10);
    expect(pd.flaskConcentrationMgPerL).toBeCloseTo(25.0, 10);
    expect(pd.digestedMetalMassMg).toBeCloseTo(1.25, 10);
    expect(pd.digestedMetalMassUg).toBeCloseTo(1250, 8);
    expect(pd.wtPercent).toBeCloseTo(5.0, 10);
    expect(pd.asReceivedWtPercent).toBeCloseTo(5.0, 10);
    expect(pd.molarLoadingMmolPerG).toBeCloseTo(50 / 106.42, 8);
    expect(pd.molarLoadingUmolPerG).toBeCloseTo(50000 / 106.42, 6);
    expect(pd.incorporationEfficiencyPercent).toBeCloseTo((5.0 / 5.2) * 100, 8);
    expect(pd.atomicFraction).toBeCloseTo(1, 10);
    expect(pd.isBelowBlank).toBe(false);
  });

  it("handles multi-step serial dilution chains and ppb ICP-MS readings for ultra-low single-atom catalysts", () => {
    const df = computeSerialDilutionFactor(
      [
        { aliquotMl: 2.0, finalVolumeMl: 20.0 },
        { aliquotMl: 1.0, finalVolumeMl: 5.0 },
      ],
      1,
    );
    expect(df).toBeCloseTo(50, 10);
    expect(concentrationToMgPerL(64.5, "ppb")).toBeCloseTo(0.0645, 10);
    expect(concentrationToMgPerL(500, "ppt")).toBeCloseTo(0.0005, 10);

    const res = analyzeCatalystDigestion({
      digestedCatalystMassMg: 40.0,
      volumetricFlaskVolumeMl: 25.0,
      serialDilutions: [
        { aliquotMl: 2.0, finalVolumeMl: 20.0 },
        { aliquotMl: 1.0, finalVolumeMl: 5.0 },
      ],
      analytes: [
        {
          element: "Pt",
          measuredReading: 64.5,
          blankReading: 0.5,
          unit: "ppb",
        },
      ],
    });

    const pt = res.analytes[0];
    // Net diluted = 64.0 ppb = 0.064 mg/L; flask = 0.064 * 50 = 3.20 mg/L; mass = 3.20 * 0.025 = 0.080 mg
    expect(pt.flaskConcentrationMgPerL).toBeCloseTo(3.2, 10);
    expect(pt.digestedMetalMassUg).toBeCloseTo(80.0, 8);
    expect(pt.wtPercent).toBeCloseTo(0.2, 10);
    expect(res.warnings).toHaveLength(0);
  });

  it("resolves exact bimetallic Pt3Co atomic M1:M2 stoichiometry, atomic percentages, and integer ratio labels", () => {
    // Target: 30.0 umol Pt (195.084 g/mol -> 5.85252 mg) & 10.0 umol Co (58.93319 g/mol -> 0.5893319 mg)
    // in 50.0 mL flask at 10x dilution -> 11.70504 ppm Pt and 1.1786638 ppm Co
    const res = analyzeCatalystDigestion({
      digestedCatalystMassMg: 25.0,
      volumetricFlaskVolumeMl: 50.0,
      dilutionFactor: 10,
      analytes: [
        { element: "Pt", measuredReading: 11.70504, unit: "ppm" },
        { element: "Co", measuredReading: 1.1786638, unit: "ppm" },
      ],
    });

    const [pt, co] = res.analytes;
    expect(pt.digestedMetalMicromoles).toBeCloseTo(30.0, 6);
    expect(co.digestedMetalMicromoles).toBeCloseTo(10.0, 6);
    expect(pt.atomicPercent).toBeCloseTo(75.0, 8);
    expect(co.atomicPercent).toBeCloseTo(25.0, 8);

    const pair = res.stoichiometry.primaryM1M2;
    expect(pair).not.toBeNull();
    expect(pair?.m1ToM2Ratio).toBeCloseTo(3.0, 6);
    expect(pair?.m2ToM1Ratio).toBeCloseTo(1 / 3, 6);
    expect(pair?.integerApprox?.label).toBe("3:1");
    expect(pair?.integerApprox?.relativeErrorPercent).toBeCloseTo(0, 5);
    expect(res.stoichiometry.normalizedToSmallestMetal).toEqual({
      Pt: expect.closeTo(3.0, 6),
      Co: expect.closeTo(1.0, 6),
    });
    expect(res.stoichiometry.empiricalAtomicFormula).toBe("Pt0.750Co0.250");
    expect(res.stoichiometry.m1NormalizedFormula).toBe("Pt1.000Co0.333");
  });

  it("applies TGA moisture dry-basis correction, replicate SD/%RSD propagation, and internal standard drift scaling", () => {
    const res = analyzeCatalystDigestion({
      digestedCatalystMassMg: 20.0,
      moistureLossPercent: 10.0, // 18.0 mg dry zeolite mass
      volumetricFlaskVolumeMl: 25.0,
      dilutionFactor: 5,
      analytes: [
        {
          element: "Cu",
          replicateReadings: [2.85, 2.88, 2.91], // mean = 2.88, sd = 0.03 ppm
          unit: "ppm",
          internalStandard: {
            referenceSignal: 10000,
            sampleSignal: 9000, // factor = 10/9 -> corrected mean = 3.20 mg/L
          },
        },
      ],
    });

    expect(res.dryCatalystMassMg).toBeCloseTo(18.0, 10);
    const cu = res.analytes[0];
    expect(cu.meanMeasuredReading).toBeCloseTo(2.88, 10);
    expect(cu.readingStdDev).toBeCloseTo(0.03, 10);
    expect(cu.internalStandardFactor).toBeCloseTo(10 / 9, 10);
    expect(cu.digestedMetalMassMg).toBeCloseTo(0.4, 10);
    expect(cu.asReceivedWtPercent).toBeCloseTo(2.0, 10);
    expect(cu.wtPercent).toBeCloseTo((0.4 / 18.0) * 100, 10);
    // Propagated SD: 0.03 * (10/9) * 5 * 0.025 = 0.00416667 mg -> / 18.0 * 100 = 0.0231481 wt%
    expect(cu.wtPercentStdDev).toBeCloseTo(
      (((0.03 * (10 / 9) * 5 * 0.025) / 18.0) * 100),
      8,
    );
  });

  it("quantifies post-reaction aqueous filtrate % metal leached and maximum residual API product ppm", () => {
    const leach = evaluateFiltrateLeaching({
      catalystMassInReactorMg: 10.0,
      totalFiltrateVolumeMl: 20.0,
      dilutionFactor: 2,
      isolatedProductMassMg: 480.0,
      analytes: [
        {
          element: "Pd",
          freshCatalystWtPercent: 5.0, // 0.500 mg = 500 ug initial Pd
          measuredReading: 125.0,
          blankReading: 5.0,
          unit: "ppb",
        },
      ],
    });

    const pd = leach.analytes[0];
    // Net diluted = 120 ppb; undiluted filtrate = 240 ppb = 0.240 mg/L; 20 mL -> 4.80 ug Pd
    expect(pd.initialMetalMassUg).toBeCloseTo(500.0, 8);
    expect(pd.undilutedFiltrateUgPerL).toBeCloseTo(240.0, 8);
    expect(pd.leachedMetalMassUg).toBeCloseTo(4.8, 8);
    expect(pd.percentMetalLeached).toBeCloseTo(0.96, 8);
    expect(pd.percentMetalRetainedEstimate).toBeCloseTo(99.04, 8);
    // 4.80 ug Pd in 0.480 g product = 10.0 ppm (w/w)
    expect(pd.maxProductContaminationPpm).toBeCloseTo(10.0, 8);
  });

  it("accounts for organic filtrate aliquot evaporation and acid re-digestion flask volume scaling", () => {
    const leach = evaluateFiltrateLeaching({
      catalystMassInReactorMg: 20.0,
      totalFiltrateVolumeMl: 25.0,
      analytes: [
        {
          element: "Pd",
          freshCatalystWtPercent: 4.0, // 800 ug initial Pd
          filtrateAliquotMl: 5.0, // 1/5 of toluene reaction filtrate evaporated
          redigestionFlaskVolumeMl: 10.0, // redissolved in 10.0 mL acid flask (2x volume factor)
          measuredReading: 162.0,
          blankReading: 2.0,
          unit: "ppb",
        },
      ],
    });

    const pd = leach.analytes[0];
    expect(pd.workupVolumeFactor).toBeCloseTo(2.0, 10);
    expect(pd.undilutedFiltrateUgPerL).toBeCloseTo(320.0, 8);
    expect(pd.leachedMetalMassUg).toBeCloseTo(8.0, 8);
    expect(pd.percentMetalLeached).toBeCloseTo(1.0, 8);
  });

  it("tracks selective bimetallic dealloying stoichiometry and 3-way fresh/filtrate/spent mass-balance closure", () => {
    // Fresh Pd-Cu/SiO2: 50.0 mg digested in 50.0 mL flask (DF=10)
    // 20 umol Pd (2.1284 mg -> 4.2568 ppm) & 20 umol Cu (1.27092 mg -> 2.54184 ppm) -> 1:1 atomic ratio
    const balance = runCatalystIcpMassBalance({
      freshDigestion: {
        digestedCatalystMassMg: 50.0,
        volumetricFlaskVolumeMl: 50.0,
        dilutionFactor: 10,
        analytes: [
          { element: "Pd", measuredReading: 4.2568, unit: "ppm" },
          { element: "Cu", measuredReading: 2.54184, unit: "ppm" },
        ],
      },
      catalystMassInReactorMg: 50.0,
      totalFiltrateVolumeMl: 25.0,
      filtrateAnalytes: [
        // 0.10 umol Pd leached (10.642 ug in 25 mL -> 425.68 ppb) = 0.5% leached
        { element: "Pd", measuredReading: 425.68, unit: "ppb" },
        // 10.0 umol Cu leached (635.46 ug in 25 mL -> 25.4184 ppm) = 50.0% leached!
        { element: "Cu", measuredReading: 25.4184, unit: "ppm" },
      ],
      spentCatalyst: {
        recoveredDryCatalystMassMg: 48.5,
        measuredWtPercentByElement: {
          // 2.117758 mg Pd on 48.5 mg recovered catalyst -> 4.3665 wt% (~100% closure)
          Pd: (2.117758 / 48.5) * 100,
          // 0.63546 mg Cu on 48.5 mg recovered catalyst -> 1.3102 wt% (~100% closure)
          Cu: (0.63546 / 48.5) * 100,
        },
      },
    });

    expect(balance.freshLoading.stoichiometry.primaryM1M2?.m1ToM2Ratio).toBeCloseTo(1.0, 6);
    const [pdLeach, cuLeach] = balance.leaching.analytes;
    expect(pdLeach.percentMetalLeached).toBeCloseTo(0.5, 5);
    expect(cuLeach.percentMetalLeached).toBeCloseTo(50.0, 5);
    expect(pdLeach.massBalanceClosurePercent).toBeCloseTo(100.0, 3);
    expect(cuLeach.massBalanceClosurePercent).toBeCloseTo(100.0, 3);

    // Remaining solid moles: 19.9 umol Pd vs 10.0 umol Cu -> Pd:Cu shifts to 1.99:1 (~2:1)!
    const spentPair = balance.leaching.predictedResidualStoichiometry.primaryM1M2;
    expect(spentPair?.m1ToM2Ratio).toBeCloseTo(1.99, 5);
    expect(spentPair?.integerApprox?.label).toBe("2:1");
  });

  it("clamps sub-blank readings cleanly, supports procedural flask blanks, and emits LOQ / IS QC warnings", () => {
    const res = analyzeCatalystDigestion({
      digestedCatalystMassMg: 15.0,
      volumetricFlaskVolumeMl: 25.0,
      dilutionFactor: 10,
      analytes: [
        {
          element: "Ru",
          measuredReading: 0.015,
          blankReading: 0.025,
          unit: "ppm",
          instrumentLoq: 0.05,
        },
        {
          element: "Rh",
          measuredReading: 1.5,
          blankReading: 0.5, // procedural undiluted flask blank in ppm
          blankBasis: "procedural_flask",
          blankDilutionFactor: 1,
          unit: "ppm",
          internalStandard: {
            referenceSignal: 100,
            sampleSignal: 60, // 60% recovery (< 70% QC threshold)
          },
        },
      ],
    });

    const [ru, rh] = res.analytes;
    expect(ru.isBelowBlank).toBe(true);
    expect(ru.isBelowLoq).toBe(true);
    expect(ru.wtPercent).toBe(0);

    // Rh: 1.5 * (100/60) * 10 - 0.5 * 1 = 25.0 - 0.5 = 24.5 mg/L in flask
    expect(rh.flaskConcentrationMgPerL).toBeCloseTo(24.5, 8);
    expect(res.warnings.some((w) => w.includes("Blank reading exceeds sample"))).toBe(true);
    expect(res.warnings.some((w) => w.includes("below method LOQ"))).toBe(true);
    expect(res.warnings.some((w) => w.includes("70%-130% QC window"))).toBe(true);
  });

  it("enforces strict physical validation on masses, volumes, dilutions, and element symbols", () => {
    expect(() =>
      calculateSingleMetalLoading({
        element: "Pd",
        digestedCatalystMassMg: 0,
        volumetricFlaskVolumeMl: 25,
        measuredReading: 1,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeSerialDilutionFactor([{ aliquotMl: 10, finalVolumeMl: 5 }]),
    ).toThrow(RangeError);

    expect(() =>
      evaluateFiltrateLeaching({
        catalystMassInReactorMg: 10,
        totalFiltrateVolumeMl: 20,
        analytes: [
          {
            element: "Pd",
            freshCatalystWtPercent: 5,
            filtrateAliquotMl: 25, // exceeds totalFiltrateVolumeMl
            redigestionFlaskVolumeMl: 10,
            measuredReading: 50,
          },
        ],
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeCatalystDigestion({
        digestedCatalystMassMg: 10,
        volumetricFlaskVolumeMl: 10,
        analytes: [{ element: "Zz", measuredReading: 1 }],
      }),
    ).toThrow(RangeError);
  });
});
