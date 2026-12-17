import { describe, expect, it } from "vitest";
import {
  AVOGADRO_CONSTANT_NA_PER_MOL,
  classifyMarkHouwinkConformation,
  convertUniversalCalibrationMolarMass,
  DL_PER_G_TO_ML_PER_G,
  evaluateCarothersStepGrowth,
  evaluateGpcMolarMassDistribution,
  evaluateMarkHouwinkViscosity,
  evaluateSecCalibrationMolarMass,
  evaluateStepGrowthGelPoint,
  fitMarkHouwinkParameters,
  invertMarkHouwinkMolarMass,
  solveCarothersConversionForTargetXn,
} from "./polymerGpcMarkHouwink.js";

describe("polymerGpcMarkHouwink polymer physics & SEC/GPC engine", () => {
  it("computes exact Mn, Mw, Mz, M_{z+1}, Mv, D, and sigma_n on bimodal and monodisperse blends across weight/number bases", () => {
    // 50:50 equal-weight blend of 50 kDa and 150 kDa narrow fractions
    const weightRes = evaluateGpcMolarMassDistribution(
      [
        { molarMass: 50_000, weightFraction: 0.5 },
        { molarMass: 150_000, weightFraction: 0.5 },
      ],
      {
        basis: "weight",
        markHouwink: { K: 0.0141, a: 0.7, unit: "mL/g" },
        repeatUnitMolarMass: 104.15, // styrene repeat unit
      },
    );

    expect(weightRes.mn).toBeCloseTo(75_000, 8);
    expect(weightRes.mw).toBeCloseTo(100_000, 8);
    expect(weightRes.mz).toBeCloseTo(125_000, 8);
    expect(weightRes.mzPlus1).toBeCloseTo(140_000, 8);
    expect(weightRes.dispersity).toBeCloseTo(4 / 3, 12);
    expect(weightRes.zDispersity).toBeCloseTo(1.25, 12);
    expect(weightRes.zPlus1Dispersity).toBeCloseTo(1.12, 12);
    expect(weightRes.standardDeviationMn).toBeCloseTo(Math.sqrt(75_000 * 25_000), 8);

    const expectedMv = Math.pow(
      0.5 * Math.pow(50_000, 0.7) + 0.5 * Math.pow(150_000, 0.7),
      1 / 0.7,
    );
    expect(weightRes.mv!).toBeCloseTo(expectedMv, 8);
    expect(weightRes.mn).toBeLessThan(weightRes.mv!);
    expect(weightRes.mv!).toBeLessThan(weightRes.mw);
    expect(weightRes.mw).toBeLessThan(weightRes.mz);
    expect(weightRes.mz).toBeLessThan(weightRes.mzPlus1);
    expect(weightRes.mixtureIntrinsicViscosity!).toBeCloseTo(
      0.0141 * Math.pow(expectedMv, 0.7),
      10,
    );
    expect(weightRes.xn!).toBeCloseTo(75_000 / 104.15, 8);
    expect(weightRes.xw!).toBeCloseTo(100_000 / 104.15, 8);

    // Equivalent number-basis mixture: N_1 = 3 mol of 50 kDa (150 kg), N_2 = 1 mol of 150 kDa (150 kg)
    const numberRes = evaluateGpcMolarMassDistribution(
      [
        { molarMass: 50_000, numberFraction: 3 },
        { molarMass: 150_000, numberFraction: 1 },
      ],
      { basis: "number", markHouwinkExponentA: 0.7 },
    );

    expect(numberRes.mn).toBeCloseTo(weightRes.mn, 10);
    expect(numberRes.mw).toBeCloseTo(weightRes.mw, 10);
    expect(numberRes.mz).toBeCloseTo(weightRes.mz, 10);
    expect(numberRes.mzPlus1).toBeCloseTo(weightRes.mzPlus1, 10);
    expect(numberRes.mv!).toBeCloseTo(weightRes.mv!, 10);
    expect(numberRes.slices[0]!.normalizedMoleFraction).toBeCloseTo(0.75, 12);
    expect(numberRes.slices[1]!.normalizedMoleFraction).toBeCloseTo(0.25, 12);

    // Strictly monodisperse polymer: Mn = Mv = Mw = Mz = M_{z+1}, D = 1, sigma_n = 0
    const mono = evaluateGpcMolarMassDistribution([{ molarMass: 82_500, signal: 12.4 }], {
      markHouwinkExponentA: 0.65,
    });
    expect(mono.mn).toBeCloseTo(82_500, 10);
    expect(mono.mv!).toBeCloseTo(82_500, 10);
    expect(mono.mw).toBeCloseTo(82_500, 10);
    expect(mono.mz).toBeCloseTo(82_500, 10);
    expect(mono.mzPlus1).toBeCloseTo(82_500, 10);
    expect(mono.dispersity).toBe(1);
    expect(mono.standardDeviationMn).toBe(0);
  });

  it("matches exact analytical Eulerian moments (Mn, Mw, Mz, M_{z+1}, D = 1 + p) of the Flory most-probable distribution", () => {
    const p = 0.96;
    const m0 = 100;
    const slices = [];
    for (let x = 1; x <= 900; x += 1) {
      // Differential weight distribution w_x = x * (1 - p)^2 * p^(x - 1)
      const wx = x * (1 - p) * (1 - p) * Math.pow(p, x - 1);
      slices.push({ molarMass: x * m0, weightFraction: wx });
    }

    // At Mark-Houwink Staudinger limit a = 1.0, Mv must equal Mw identically
    const res = evaluateGpcMolarMassDistribution(slices, { markHouwinkExponentA: 1.0 });

    const exactMn = m0 / (1 - p);
    const exactMw = (m0 * (1 + p)) / (1 - p);
    const exactMz = (m0 * (1 + 4 * p + p * p)) / (1 - p * p);
    const exactMzPlus1 =
      (m0 * (1 + 11 * p + 11 * p * p + p * p * p)) / ((1 - p) * (1 + 4 * p + p * p));

    expect(res.mn).toBeCloseTo(exactMn, 8);
    expect(res.mw).toBeCloseTo(exactMw, 6);
    expect(res.mv!).toBeCloseTo(exactMw, 6);
    expect(res.mz).toBeCloseTo(exactMz, 5);
    expect(res.mzPlus1).toBeCloseTo(exactMzPlus1, 4);
    expect(res.dispersity).toBeCloseTo(1 + p, 9);
    // Peak of x * p^(x - 1) occurs near x ≈ -1 / ln(p) ≈ 24.5 -> M_p = 2400 or 2500 g/mol (25 * 0.96^24 > 24 * 0.96^23? 25*0.96 = 24.0 -> exact tie at 2400 & 2500!)
    expect(res.mp).toBeCloseTo(Math.sqrt(2400 * 2500), 8);
  });

  it("integrates non-uniform SEC elution chromatograms via trapezoidal quadrature and log10(M) calibration curves", () => {
    // Cubic SEC calibration: log10(M) = 8.2 - 0.25 * V_e + 0.002 * V_e^2 - 0.00005 * V_e^3
    const coeffs = [8.2, -0.25, 0.002, -0.00005] as const;
    expect(evaluateSecCalibrationMolarMass(14, coeffs)).toBeCloseTo(
      Math.pow(10, 8.2 - 0.25 * 14 + 0.002 * 196 - 0.00005 * 2744),
      6,
    );

    // Non-uniform retention volumes across an SEC peak from 11.0 to 17.0 mL
    const elutionGrid = [11.0, 11.8, 12.4, 13.0, 13.5, 14.0, 14.4, 15.0, 15.8, 17.0];
    const chromatogram = elutionGrid.map((v) => ({
      elutionVolume: v,
      // Gaussian concentration detector peak centered at 14.0 mL, vanishing near tails
      signal: Math.exp(-0.5 * Math.pow((v - 14.0) / 0.85, 2)),
    }));

    const ordered = evaluateGpcMolarMassDistribution(chromatogram, {
      integrationMethod: "trapezoidal",
      calibrationCoefficients: coeffs,
    });

    // Shuffling input slice order must yield identical moments and cumulative weight fractions
    const reversed = evaluateGpcMolarMassDistribution([...chromatogram].reverse(), {
      integrationMethod: "trapezoidal",
      calibrationCoefficients: coeffs,
    });

    expect(ordered.mn).toBeCloseTo(reversed.mn, 9);
    expect(ordered.mw).toBeCloseTo(reversed.mw, 9);
    expect(ordered.mz).toBeCloseTo(reversed.mz, 9);
    expect(ordered.mzPlus1).toBeCloseTo(reversed.mzPlus1, 9);
    expect(ordered.dispersity).toBeGreaterThan(1.08);
    expect(ordered.mp).toBeCloseTo(evaluateSecCalibrationMolarMass(14.0, coeffs), 8);

    // Lowest elution volume (11.0 mL) has highest molar mass -> cumulativeWeightFraction = 1.0
    expect(ordered.slices[0]!.cumulativeWeightFraction).toBeCloseTo(1.0, 12);
    expect(ordered.slices[ordered.slices.length - 1]!.cumulativeWeightFraction).toBeGreaterThan(0);
    expect(ordered.slices[ordered.slices.length - 1]!.cumulativeWeightFraction).toBeLessThan(0.01);
  });

  it("evaluates Carothers Xn = (1+r)/(1+r-2rp), Stockmayer Xw, stoichiometric ceiling, and target-Xn conversion", () => {
    // Balanced r = 1 at p = 0.99
    const balanced = evaluateCarothersStepGrowth({ conversionP: 0.99 });
    expect(balanced.stoichiometricRatioR).toBe(1);
    expect(balanced.xn).toBeCloseTo(100, 10);
    expect(balanced.xw).toBeCloseTo(199, 10);
    expect(balanced.dispersity).toBeCloseTo(1.99, 12);
    expect(balanced.maxAchievableXnAtFullConversion).toBe(Number.POSITIVE_INFINITY);

    // Unbalanced r = 0.98 at p = 0.99 and at complete conversion p = 1.0
    const unbalanced99 = evaluateCarothersStepGrowth({
      conversionP: 0.99,
      stoichiometricRatioR: 0.98,
    });
    expect(unbalanced99.xn).toBeCloseTo(1.98 / (1.98 - 2 * 0.98 * 0.99), 10); // 50.0
    expect(unbalanced99.xn).toBeCloseTo(50.0, 10);
    expect(unbalanced99.conversionExcessPB).toBeCloseTo(0.98 * 0.99, 12);

    const unbalancedFull = evaluateCarothersStepGrowth({
      conversionP: 1.0,
      stoichiometricRatioR: 0.98,
    });
    expect(unbalancedFull.xn).toBeCloseTo(1.98 / 0.02, 10); // 99.0 ceiling
    expect(unbalancedFull.maxAchievableXnAtFullConversion).toBeCloseTo(99.0, 10);
    // Exact Stockmayer p = 1 limit: X_w = (1 + 6r + r^2) / (1 - r^2)
    expect(unbalancedFull.xw).toBeCloseTo((1 + 6 * 0.98 + 0.98 * 0.98) / (1 - 0.98 * 0.98), 10);

    // Inverse solver round-trip
    const requiredP = solveCarothersConversionForTargetXn({
      targetXn: 50,
      stoichiometricRatioR: 0.98,
    });
    expect(requiredP).toBeCloseTo(0.99, 12);
    expect(() =>
      solveCarothersConversionForTargetXn({ targetXn: 120, stoichiometricRatioR: 0.98 }),
    ).toThrow(RangeError);
  });

  it("applies Odian factor-of-2 monofunctional chain-stopper stoichiometry r = N_A / (N_B + 2 * N_{B'}) and end-group mass", () => {
    // Nylon-6,6 synthesis: 1.00 mol hexamethylenediamine (N_A = 2.00 eq) + 1.00 mol adipic acid (N_B = 2.00 eq)
    // + 0.02 mol acetic acid stopper (N_{B'} = 0.02 mol). Repeat unit avg mass M_0 = 113.16 g/mol, H2O end mass = 18.015 g/mol.
    const res = evaluateCarothersStepGrowth({
      conversionP: 0.995,
      equivalentsA: 2.0,
      equivalentsB: 2.0,
      monofunctionalStopperMoles: 0.02,
      repeatUnitMolarMass: 113.16,
      endGroupMolarMass: 18.015,
    });

    const expectedR = 2.0 / (2.0 + 2 * 0.02); // 50 / 51
    const expectedXn = (1 + expectedR) / (1 + expectedR - 2 * expectedR * 0.995);

    expect(res.stoichiometricRatioR).toBeCloseTo(expectedR, 12);
    expect(res.xn).toBeCloseTo(expectedXn, 10);
    expect(res.mn!).toBeCloseTo(expectedXn * 113.16 + 18.015, 8);
    expect(res.mw!).toBeGreaterThan(res.mn!);
  });

  it("computes Carothers (p_c = 2 / f_avg) and Flory-Stockmayer statistical gel points for multifunctional networks", () => {
    // Benchmark 1: 2 mol glycerol (f = 3, 6 OH) + 3 mol phthalic acid (f = 2, 6 COOH) -> r = 1, f_avg = 2.4
    const glycerolPhthalic = evaluateStepGrowthGelPoint({
      monomersA: [{ moles: 2, functionality: 3 }],
      monomersB: [{ moles: 3, functionality: 2 }],
      currentConversionPA: 0.72,
    });

    expect(glycerolPhthalic.stoichiometricRatioR).toBeCloseTo(1.0, 12);
    expect(glycerolPhthalic.carothersAverageFunctionality).toBeCloseTo(2.4, 12);
    expect(glycerolPhthalic.carothersCriticalConversionPA).toBeCloseTo(5 / 6, 12); // 0.833333...
    expect(glycerolPhthalic.floryStockmayerCriticalConversionPA).toBeCloseTo(1 / Math.SQRT2, 12); // 0.70710678...
    expect(glycerolPhthalic.criticalBranchingFactor).toBeCloseTo(0.5, 12);
    expect(glycerolPhthalic.canGelCarothers).toBe(true);
    expect(glycerolPhthalic.canGelFloryStockmayer).toBe(true);
    // At p = 0.72 (> 0.7071 Flory gel point, < 0.8333 Carothers), network has already gelled while Carothers Xn is still finite!
    expect(glycerolPhthalic.isGelationReached).toBe(true);
    expect(glycerolPhthalic.currentCarothersXn!).toBeCloseTo(2 / (2 - 0.72 * 2.4), 10);

    // Benchmark 2: 2 mol glycerol (f = 3) + 1 mol ethylene glycol (f = 2) + 4 mol phthalic acid (f = 2)
    // Total A = 8 (6 from glycerol -> rho = 0.75), Total B = 8 -> r = 1
    const fromRecipe = evaluateStepGrowthGelPoint({
      monomersA: [
        { moles: 2, functionality: 3 },
        { moles: 1, functionality: 2 },
      ],
      monomersB: [{ moles: 4, functionality: 2 }],
    });
    const fromRho = evaluateStepGrowthGelPoint({
      branchFunctionalityF: 3,
      branchGroupFractionRho: 0.75,
      stoichiometricRatioR: 1,
    });

    expect(fromRecipe.carothersAverageFunctionality).toBeCloseTo(16 / 7, 12);
    expect(fromRecipe.carothersCriticalConversionPA).toBeCloseTo(0.875, 12);
    expect(fromRecipe.floryStockmayerCriticalConversionPA).toBeCloseTo(Math.sqrt(4 / 7), 12);
    expect(fromRho.carothersCriticalConversionPA).toBeCloseTo(
      fromRecipe.carothersCriticalConversionPA,
      12,
    );
    expect(fromRho.floryStockmayerCriticalConversionPA).toBeCloseTo(
      fromRecipe.floryStockmayerCriticalConversionPA,
      12,
    );

    // Off-stoichiometric suppression of gelation: A_3 + B_2 at r = 0.4 (excess B_2 caps branches before percolation)
    const suppressedGel = evaluateStepGrowthGelPoint({
      branchFunctionalityF: 3,
      branchGroupFractionRho: 1.0,
      stoichiometricRatioR: 0.4,
    });
    expect(suppressedGel.floryStockmayerCriticalConversionPA).toBeCloseTo(1 / Math.sqrt(0.8), 12);
    expect(suppressedGel.canGelFloryStockmayer).toBe(false);
    expect(suppressedGel.canGelCarothers).toBe(false);
  });

  it("evaluates Mark-Houwink-Sakurada [eta] = K * M^a, hydrodynamic volume [eta]*M, Einstein R_eta, c*, and inversion", () => {
    // Polystyrene in THF at 25 °C: K = 0.0141 mL/g = 1.41e-4 dL/g, a = 0.70, M = 100,000 g/mol
    const mLRes = evaluateMarkHouwinkViscosity({ K: 0.0141, a: 0.7, unit: "mL/g" }, 100_000);
    const dLRes = evaluateMarkHouwinkViscosity({ K: 1.41e-4, a: 0.7, unit: "dL/g" }, 100_000);

    const expectedEtaMl = 0.0141 * Math.pow(100_000, 0.7); // ~44.5881 mL/g
    expect(mLRes.intrinsicViscosity).toBeCloseTo(expectedEtaMl, 10);
    expect(dLRes.intrinsicViscosity).toBeCloseTo(expectedEtaMl / DL_PER_G_TO_ML_PER_G, 12);
    expect(dLRes.intrinsicViscosityMlPerG).toBeCloseTo(mLRes.intrinsicViscosityMlPerG, 10);
    expect(dLRes.hydrodynamicVolumeProductMlPerMol).toBeCloseTo(expectedEtaMl * 100_000, 5);

    const expectedVhNm3 =
      ((0.4 * expectedEtaMl * 100_000) / AVOGADRO_CONSTANT_NA_PER_MOL) * 1e21;
    const expectedRadiusNm = Math.cbrt((3 * expectedVhNm3) / (4 * Math.PI));
    expect(mLRes.einsteinHydrodynamicVolumeNm3).toBeCloseTo(expectedVhNm3, 8);
    expect(mLRes.viscometricHydrodynamicRadiusNm).toBeCloseTo(expectedRadiusNm, 10);
    expect(mLRes.viscometricHydrodynamicRadiusNm).toBeGreaterThan(8.5);
    expect(mLRes.viscometricHydrodynamicRadiusNm).toBeLessThan(9.5);
    expect(mLRes.overlapConcentrationCStarGPerMl).toBeCloseTo(1 / expectedEtaMl, 12);
    expect(mLRes.conformation).toBe("good_solvent_expanded_coil");

    // Exact inversion round-trip
    expect(
      invertMarkHouwinkMolarMass({ K: 0.0141, a: 0.7, unit: "mL/g" }, mLRes.intrinsicViscosity),
    ).toBeCloseTo(100_000, 8);

    // Conformation regime classifier across macromolecular physics limits
    expect(classifyMarkHouwinkConformation(0.0)).toBe("compact_sphere_or_hyperbranched");
    expect(classifyMarkHouwinkConformation(0.5)).toBe("theta_solvent_unperturbed_coil");
    expect(classifyMarkHouwinkConformation(0.74)).toBe("good_solvent_expanded_coil");
    expect(classifyMarkHouwinkConformation(1.05)).toBe("semiflexible_wormlike_chain");
    expect(classifyMarkHouwinkConformation(1.8)).toBe("rigid_rod");
  });

  it("converts apparent PS-calibrated molar masses and full GPC distributions via Benoit universal calibration [eta]_1*M_1 = [eta]_2*M_2", () => {
    // Standard: Polystyrene in THF (given in dL/g: K_1 = 1.41e-4 dL/g, a_1 = 0.70)
    // Analyte: PMMA in THF (given in mL/g: K_2 = 0.0104 mL/g, a_2 = 0.697)
    const psStandard = { K: 1.41e-4, a: 0.7, unit: "dL/g" as const };
    const pmmaAnalyte = { K: 0.0104, a: 0.697, unit: "mL/g" as const };

    const conv = convertUniversalCalibrationMolarMass({
      apparentStandardMolarMass: 120_000,
      standard: psStandard,
      analyte: pmmaAnalyte,
    });

    // Verify exact conservation of hydrodynamic volume [eta]_1 * M_1 = [eta]_2 * M_2 in mL/mol
    const psCheck = evaluateMarkHouwinkViscosity(psStandard, 120_000);
    const pmmaCheck = evaluateMarkHouwinkViscosity(pmmaAnalyte, conv.trueAnalyteMolarMass);
    expect(pmmaCheck.hydrodynamicVolumeProductMlPerMol).toBeCloseTo(
      psCheck.hydrodynamicVolumeProductMlPerMol,
      7,
    );
    expect(pmmaCheck.viscometricHydrodynamicRadiusNm).toBeCloseTo(
      conv.viscometricHydrodynamicRadiusNm,
      10,
    );
    // Since PS has higher [eta] than PMMA at equal M in THF, true PMMA M_2 must exceed apparent PS M_1
    expect(conv.trueAnalyteMolarMass).toBeGreaterThan(120_000);

    // Full GPC distribution universal transformation:
    // When a_1 === a_2, all slice molar masses scale by a constant factor so dispersity D is invariant;
    // when a_1 !== a_2, dispersity transforms deterministically.
    const apparentSlices = [
      { molarMass: 40_000, signal: 0.25 },
      { molarMass: 80_000, signal: 0.5 },
      { molarMass: 160_000, signal: 0.25 },
    ];
    const apparentGpc = evaluateGpcMolarMassDistribution(apparentSlices);
    const equalExponentGpc = evaluateGpcMolarMassDistribution(apparentSlices, {
      calibrationStandardMarkHouwink: { K: 0.0141, a: 0.7, unit: "mL/g" },
      universalCalibrationAnalyteMarkHouwink: { K: 0.0085, a: 0.7, unit: "mL/g" },
    });
    const scaleFactor = Math.pow(0.0141 / 0.0085, 1 / 1.7);
    expect(equalExponentGpc.mn).toBeCloseTo(apparentGpc.mn * scaleFactor, 8);
    expect(equalExponentGpc.mw).toBeCloseTo(apparentGpc.mw * scaleFactor, 8);
    expect(equalExponentGpc.dispersity).toBeCloseTo(apparentGpc.dispersity, 12);
  });

  it("regresses Mark-Houwink (K, a) on log-log viscometry standards and enforces strict physical validation guards", () => {
    const trueK = 0.0125;
    const trueA = 0.715;
    const standards = [15_000, 35_000, 80_000, 180_000, 420_000].map((molarMass) => ({
      molarMass,
      intrinsicViscosity: trueK * Math.pow(molarMass, trueA),
    }));

    const fit = fitMarkHouwinkParameters(standards, "mL/g");
    expect(fit.K).toBeCloseTo(trueK, 10);
    expect(fit.a).toBeCloseTo(trueA, 10);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseLog10Eta).toBeCloseTo(0.0, 12);
    expect(fit.degreesOfFreedom).toBe(3);
    expect(fit.conformation).toBe("good_solvent_expanded_coil");

    // Domain validation guards
    expect(() => evaluateGpcMolarMassDistribution([])).toThrow(RangeError);
    expect(() =>
      evaluateGpcMolarMassDistribution([
        { molarMass: 10_000, signal: 0 },
        { molarMass: 20_000, signal: 0 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      evaluateGpcMolarMassDistribution([{ molarMass: -500, signal: 1 }]),
    ).toThrow(RangeError);
    expect(() =>
      evaluateGpcMolarMassDistribution(
        [
          { elutionVolume: 12.0, molarMass: 50_000, signal: 1 },
          { elutionVolume: 12.0, molarMass: 40_000, signal: 1 },
        ],
        { integrationMethod: "trapezoidal" },
      ),
    ).toThrow(RangeError);
    expect(() => evaluateCarothersStepGrowth({ conversionP: 1.05 })).toThrow(RangeError);
    expect(() =>
      evaluateCarothersStepGrowth({ conversionP: 0.9, stoichiometricRatioR: 1.1 }),
    ).toThrow(RangeError);
    expect(() => invertMarkHouwinkMolarMass({ K: 2.5, a: 0 }, 2.5)).toThrow(RangeError);
  });
});
