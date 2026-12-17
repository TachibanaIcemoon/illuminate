import { describe, expect, it } from "vitest";
import {
  AVOGADRO_CONSTANT_PER_MOL,
  LN10,
  MOLAR_EXTINCTION_TO_CROSS_SECTION_CM2,
  buildExtinctionMatrixFromReferences,
  calculateConcentrationFromAbsorbance,
  calculateMolarExtinction,
  fitMolarExtinctionCalibration,
  solveMulticomponentBeerLambert,
} from "./beerLambertMulticomponent.js";

function deterministicGaussianNoise(length: number, seed: number, sigma: number): number[] {
  let state = seed >>> 0;
  const nextUniform = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Array<number>(length);
  for (let i = 0; i < length; i += 2) {
    const u1 = Math.max(nextUniform(), 1e-12);
    const u2 = nextUniform();
    const r = sigma * Math.sqrt(-2 * Math.log(u1));
    out[i] = r * Math.cos(2 * Math.PI * u2);
    if (i + 1 < length) {
      out[i + 1] = r * Math.sin(2 * Math.PI * u2);
    }
  }
  return out;
}

function gaussianBand(lambdaNm: number, centerNm: number, peakEps: number, sigmaNm: number): number {
  const z = (lambdaNm - centerNm) / sigmaNm;
  return peakEps * Math.exp(-0.5 * z * z);
}

describe("beerLambertMulticomponent scientific engine", () => {
  it("1. computes exact decadic/Napierian molar extinction, optical cross-section, penetration depth, and inverse concentration across optical modes", () => {
    // Methylene Blue at 664 nm: c = 12.5 uM, l = 1.0 cm, A_raw = 0.975, A_blank = 0.0375 => A_net = 0.9375 => eps = 75,000 M^-1 cm^-1
    const cM = 1.25e-5;
    const rawA = 0.975;
    const blankA = 0.0375;
    const mw = 319.85; // g/mol

    const fromAbs = calculateMolarExtinction({
      speciesName: "Methylene Blue",
      wavelengthNm: 664,
      concentrationM: cM,
      pathlengthCm: 1.0,
      absorbance: rawA,
      blankAbsorbance: blankA,
      molarMassGPerMol: mw,
    });

    expect(fromAbs.netAbsorbanceAu).toBeCloseTo(0.9375, 12);
    expect(fromAbs.molarExtinctionPerMPerCm).toBeCloseTo(75000, 9);
    expect(fromAbs.napierianMolarExtinctionPerMPerCm).toBeCloseTo(75000 * LN10, 8);
    expect(fromAbs.absorptionCrossSectionCm2).toBeCloseTo(
      (75000 * 1000 * LN10) / AVOGADRO_CONSTANT_PER_MOL,
      27,
    );
    expect(fromAbs.absorptionCrossSectionCm2).toBeCloseTo(
      75000 * MOLAR_EXTINCTION_TO_CROSS_SECTION_CM2,
      27,
    );
    expect(fromAbs.transmittance).toBeCloseTo(Math.pow(10, -0.9375), 12);
    expect(fromAbs.percentTransmittance).toBeCloseTo(100 * Math.pow(10, -0.9375), 10);
    expect(fromAbs.absorbedFraction).toBeCloseTo(1 - Math.pow(10, -0.9375), 12);
    expect(fromAbs.penetrationDepthCm).toBeCloseTo(1 / (0.9375 * LN10), 12);
    expect(fromAbs.massExtinctionLPerGPerCm).toBeCloseTo(75000 / mw, 9);
    expect(fromAbs.exceedsLinearityLimit).toBe(false);

    // Identical results from transmittance, %T, and (I, I0) modes
    const rawT = Math.pow(10, -rawA);
    const fromTrans = calculateMolarExtinction({
      concentrationM: cM,
      transmittance: rawT,
      blankAbsorbance: blankA,
    });
    const fromPctT = calculateMolarExtinction({
      concentrationM: cM,
      percentTransmittance: 100 * rawT,
      blankAbsorbance: blankA,
    });
    const fromIntensity = calculateMolarExtinction({
      concentrationM: cM,
      incidentIntensity: 1200,
      transmittedIntensity: 1200 * rawT,
      blankAbsorbance: blankA,
    });

    expect(fromTrans.molarExtinctionPerMPerCm).toBeCloseTo(75000, 9);
    expect(fromPctT.molarExtinctionPerMPerCm).toBeCloseTo(75000, 9);
    expect(fromIntensity.molarExtinctionPerMPerCm).toBeCloseTo(75000, 9);

    // Inverse single-species concentration with 10x volumetric dilution
    const inv = calculateConcentrationFromAbsorbance({
      molarExtinctionPerMPerCm: 75000,
      pathlengthCm: 1.0,
      absorbance: rawA,
      blankAbsorbance: blankA,
      dilutionFactor: 10,
      molarMassGPerMol: mw,
    });
    expect(inv.cuvetteConcentrationM).toBeCloseTo(cM, 13);
    expect(inv.sampleConcentrationM).toBeCloseTo(1.25e-4, 12);
    expect(inv.sampleConcentrationUm).toBeCloseTo(125, 9);
    expect(inv.sampleMassConcentrationGPerL).toBeCloseTo(1.25e-4 * mw, 10);

    // High absorbance (> 2.5 AU) stray-light linearity warning
    const saturated = calculateMolarExtinction({
      concentrationM: 5e-5,
      absorbance: 2.85,
    });
    expect(saturated.exceedsLinearityLimit).toBe(true);
    expect(saturated.warnings.length).toBeGreaterThan(0);
  });

  it("2. regresses multi-point Beer-Lambert standard calibration curves with exact OLS orthogonality and ICH Q2 LOD / LOQ", () => {
    const trueEps = 24800; // M^-1 cm^-1
    const pathlengthCm = 0.5; // slope = 12,400 AU / M
    const concentrations = [0, 1.0e-5, 2.0e-5, 4.0e-5, 6.0e-5, 8.0e-5];
    const perturbations = [0.0004, -0.0006, 0.0003, -0.0002, 0.0005, -0.0004];

    const standards = concentrations.map((c, i) => ({
      concentrationM: c,
      absorbanceAu: 0.012 + trueEps * pathlengthCm * c + perturbations[i]!,
    }));

    const cal = fitMolarExtinctionCalibration({
      speciesName: "Rhodamine B",
      wavelengthNm: 554,
      pathlengthCm,
      blankAbsorbanceAu: 0.012,
      standards,
      forceZeroIntercept: false,
    });

    // Exact closed-form OLS epsilon = 24800 - 80/19 ≈ 24795.78947368421 M^-1 cm^-1
    expect(cal.molarExtinctionPerMPerCm).toBeCloseTo(24800 - 80 / 19, 10);
    expect(Math.abs(cal.molarExtinctionPerMPerCm - trueEps) / trueEps).toBeLessThan(0.0002);
    expect(cal.rSquared).toBeGreaterThan(0.99999);
    expect(cal.molarExtinctionStdErr).not.toBeNull();
    expect(cal.molarExtinctionStdErr!).toBeGreaterThan(0);
    expect(cal.molarExtinctionStdErr!).toBeLessThan(30);

    // Free-intercept OLS residuals must satisfy sum(r_i) = 0 and sum(c_i * r_i) = 0
    const sumR = cal.residualsAu.reduce((acc, r) => acc + r, 0);
    const sumCR = cal.residualsAu.reduce((acc, r, i) => acc + concentrations[i]! * r, 0);
    expect(Math.abs(sumR)).toBeLessThan(1e-13);
    expect(Math.abs(sumCR)).toBeLessThan(1e-17);

    // ICH Q2 LOD = 3.3 * sigma / slope and LOQ = 10 * sigma / slope
    expect(cal.lodConcentrationM).not.toBeNull();
    expect(cal.loqConcentrationM).not.toBeNull();
    expect(cal.loqConcentrationM! / cal.lodConcentrationM!).toBeCloseTo(10 / 3.3, 12);

    // Zero-intercept calibration satisfies sum(c_i * r_i) = 0 with intercept === 0
    const calZero = fitMolarExtinctionCalibration({
      pathlengthCm,
      blankAbsorbanceAu: 0.012,
      standards,
      forceZeroIntercept: true,
    });
    expect(calZero.interceptAu).toBe(0);
    expect(calZero.interceptStdErr).toBeNull();
    const sumCRZero = calZero.residualsAu.reduce(
      (acc, r, i) => acc + concentrations[i]! * r,
      0,
    );
    expect(Math.abs(sumCRZero)).toBeLessThan(1e-17);
  });

  it("3. builds extinction matrices from pure-component reference spectra and solves exact square (m = k = 3) mixtures to machine precision", () => {
    const wavelengthsNm = [430, 525, 630];
    // True extinctions (M^-1 cm^-1) for Tartrazine, Erythrosine, Brilliant Blue FCF
    const trueE = [
      [22500, 1800, 650], // 430 nm
      [420, 82000, 3100], // 525 nm
      [50, 310, 134000], // 630 nm
    ];
    const blank = [0.005, 0.004, 0.003];

    const built = buildExtinctionMatrixFromReferences({
      wavelengthsNm,
      blankAbsorbancesAu: blank,
      references: [
        {
          name: "Tartrazine",
          concentrationM: 4.0e-5,
          pathlengthCm: 1.0,
          absorbancesAu: wavelengthsNm.map((_, i) => blank[i]! + trueE[i]![0]! * 4.0e-5 * 1.0),
        },
        {
          name: "Erythrosine",
          concentrationM: 5.0e-5,
          pathlengthCm: 0.2, // short-pathlength reference cuvette!
          absorbancesAu: wavelengthsNm.map((_, i) => blank[i]! + trueE[i]![1]! * 5.0e-5 * 0.2),
        },
        {
          name: "Brilliant Blue",
          concentrationM: 1.0e-5,
          pathlengthCm: 1.0,
          absorbancesAu: wavelengthsNm.map((_, i) => blank[i]! + trueE[i]![2]! * 1.0e-5 * 1.0),
        },
      ],
    });

    expect(built.peakWavelengthPerSpeciesNm).toEqual([430, 525, 630]);
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        expect(built.extinctionMatrix[i]![j]!).toBeCloseTo(trueE[i]![j]!, 8);
      }
    }

    const trueC = [2.4e-5, 0.85e-5, 0.62e-5]; // M in cuvette
    const mixL = 1.0;
    const mixAbs = wavelengthsNm.map(
      (_, i) =>
        blank[i]! +
        (trueE[i]![0]! * trueC[0]! +
          trueE[i]![1]! * trueC[1]! +
          trueE[i]![2]! * trueC[2]!) *
          mixL,
    );

    const solved = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances: mixAbs,
      blankAbsorbances: blank,
      extinctionMatrix: built.extinctionMatrix,
      speciesNames: built.speciesNames,
      pathlengthCm: mixL,
      dilutionFactor: 5,
    });

    expect(solved.degreesOfFreedom).toBe(0);
    for (let j = 0; j < 3; j += 1) {
      expect(Math.abs(solved.concentrationsM[j]! - trueC[j]!)).toBeLessThan(1e-16);
      expect(solved.undilutedConcentrationsM[j]!).toBeCloseTo(trueC[j]! * 5, 14);
      expect(solved.concentrationStdErrorsM[j]).toBeNull();
    }
    expect(solved.moleFractions.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 14);
    expect(solved.residualAudit.rmseAu).toBeLessThan(1e-14);
    expect(solved.residualAudit.rSquared).toBeCloseTo(1.0, 14);
    expect(solved.collinearityAudit.collinearityWarning).toBe(false);
  });

  it("4. solves overdetermined (m = 61, k = 3) overlapping spectra with QR and Cholesky normal-equations equivalence and E^T r = 0 orthogonality", () => {
    const wavelengthsNm = Array.from({ length: 61 }, (_, i) => 400 + i * 5); // 400..700 nm
    const extinctionMatrix = wavelengthsNm.map((lam) => [
      gaussianBand(lam, 465, 38000, 38) + gaussianBand(lam, 420, 12000, 22),
      gaussianBand(lam, 525, 54000, 34) + gaussianBand(lam, 488, 19000, 20),
      gaussianBand(lam, 595, 68000, 40) + gaussianBand(lam, 545, 16000, 25),
    ]);

    const trueC = [1.8e-5, 1.1e-5, 0.95e-5];
    const pathlengthCm = 1.0;
    const noise = deterministicGaussianNoise(wavelengthsNm.length, 20261217, 0.0012);

    const absorbances = wavelengthsNm.map((_, i) => {
      const row = extinctionMatrix[i]!;
      const ideal =
        (row[0]! * trueC[0]! + row[1]! * trueC[1]! + row[2]! * trueC[2]!) * pathlengthCm;
      return ideal + noise[i]!;
    });

    const resQr = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      pathlengthCm,
      speciesNames: ["Complex-A", "Complex-B", "Complex-C"],
      solverMethod: "qr",
    });

    const resNormal = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      pathlengthCm,
      speciesNames: ["Complex-A", "Complex-B", "Complex-C"],
      solverMethod: "normal-equations",
    });

    // QR and Cholesky normal equations must agree to near machine precision
    for (let j = 0; j < 3; j += 1) {
      expect(
        Math.abs(resQr.concentrationsM[j]! - resNormal.concentrationsM[j]!),
      ).toBeLessThan(1e-16);
      // Recovered within < 0.8% despite overlapping bands and 1.2 mAU noise
      expect(Math.abs(resQr.concentrationsM[j]! - trueC[j]!) / trueC[j]!).toBeLessThan(
        0.008,
      );
      expect(resQr.concentrationStdErrorsM[j]).not.toBeNull();
      expect(resQr.concentrationStdErrorsM[j]!).toBeGreaterThan(0);
      expect(
        Math.abs(resQr.concentrationsM[j]! - trueC[j]!),
      ).toBeLessThan(3 * resQr.concentrationStdErrorsM[j]!);
    }

    // Residual vector must be orthogonal to every column of E: E^T r = 0
    for (let j = 0; j < 3; j += 1) {
      let dot = 0;
      for (let i = 0; i < wavelengthsNm.length; i += 1) {
        dot += extinctionMatrix[i]![j]! * resQr.residualAudit.residualsAu[i]!;
      }
      expect(Math.abs(dot)).toBeLessThan(1e-9);
    }

    // Residual RMSE should match injected Gaussian noise sigma (~0.0012 AU) and pass audit
    expect(resQr.residualAudit.rmseAu).toBeGreaterThan(0.0007);
    expect(resQr.residualAudit.rmseAu).toBeLessThan(0.0018);
    expect(resQr.residualAudit.auditStatus).toBe("pass");
    expect(resQr.residualAudit.suspectedUnmodeledInterferent).toBe(false);
    expect(resQr.residualAudit.durbinWatsonStatistic).not.toBeNull();
    expect(resQr.residualAudit.durbinWatsonStatistic!).toBeGreaterThan(1.3);
    expect(resQr.residualAudit.durbinWatsonStatistic!).toBeLessThan(2.7);
  });

  it("5. flags condition-number collinearity warnings, exact VIF = 1/(1 - cos^2), and handles rank-deficient duplicate spectra without NaNs", () => {
    const wavelengthsNm = Array.from({ length: 41 }, (_, i) => 450 + i * 4);

    // Part A: Two nearly identical tautomeric spectra shifted by only 0.45 nm
    const nearCollinearE = wavelengthsNm.map((lam) => [
      gaussianBand(lam, 530.0, 50000, 30),
      gaussianBand(lam, 530.45, 50000, 30),
    ]);
    const trueBinaryC = [1.5e-5, 2.0e-5];
    const binaryAbs = nearCollinearE.map(
      (row) => row[0]! * trueBinaryC[0]! + row[1]! * trueBinaryC[1]!,
    );

    const nearRes = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances: binaryAbs,
      extinctionMatrix: nearCollinearE,
      speciesNames: ["Tautomer-Enol", "Tautomer-Keto"],
      collinearityConditionThreshold: 100,
    });

    expect(nearRes.collinearityAudit.isFullRank).toBe(true);
    expect(nearRes.collinearityAudit.conditionNumber).toBeGreaterThan(150);
    expect(nearRes.collinearityAudit.collinearityWarning).toBe(true);
    expect(["moderate_collinearity", "severe_collinearity"]).toContain(
      nearRes.collinearityAudit.severity,
    );
    expect(nearRes.collinearityAudit.mostCollinearPair).toEqual([
      "Tautomer-Enol",
      "Tautomer-Keto",
    ]);

    // For k = 2, analytical VIF_1 = VIF_2 = 1 / (1 - cos^2(theta_12))
    const cos12 = nearRes.collinearityAudit.pairwiseCosineSimilarity[0]![1]!;
    const expectedVif = 1 / (1 - cos12 * cos12);
    expect(cos12).toBeGreaterThan(0.9998);
    expect(
      Math.abs(nearRes.collinearityAudit.varianceInflationFactors[0]! - expectedVif) /
        expectedVif,
    ).toBeLessThan(1e-7);

    // Householder QR still recovers noiseless concentrations accurately despite high kappa_2
    expect(nearRes.concentrationsM[0]!).toBeCloseTo(trueBinaryC[0]!, 11);
    expect(nearRes.concentrationsM[1]!).toBeCloseTo(trueBinaryC[1]!, 11);

    // Part B: Exact collinearity (Species 3 === 2 * Species 1) + orthogonal Species 2
    const rankDefE = [
      [10000, 0, 20000],
      [20000, 0, 40000],
      [0, 15000, 0],
      [0, 30000, 0],
    ];
    // Total absorbance corresponds to (c1 + 2*c3) = 5e-5 M equivalent of col 1, and c2 = 2e-5 M
    const rankDefAbs = [0.5, 1.0, 0.3, 0.6];

    const rankDefRes = solveMulticomponentBeerLambert({
      wavelengthsNm: [300, 320, 480, 500],
      absorbances: rankDefAbs,
      extinctionMatrix: rankDefE,
      speciesNames: ["Mono", "OrthoChromophore", "DimerExact2x"],
    });

    expect(rankDefRes.collinearityAudit.isFullRank).toBe(false);
    expect(rankDefRes.collinearityAudit.numericalRank).toBe(2);
    expect(rankDefRes.collinearityAudit.conditionNumber).toBe(Number.POSITIVE_INFINITY);
    expect(rankDefRes.collinearityAudit.severity).toBe("rank_deficient");
    expect(rankDefRes.collinearityAudit.collinearityWarning).toBe(true);
    // Collinear pair has Infinite VIF while orthogonal species 2 has exact VIF = 1!
    expect(rankDefRes.collinearityAudit.varianceInflationFactors[0]).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(rankDefRes.collinearityAudit.varianceInflationFactors[2]).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(rankDefRes.collinearityAudit.varianceInflationFactors[1]).toBeCloseTo(1.0, 12);
    // Minimum-norm SVD solution splits c1 + 2*c3 = 5e-5 with min(c1^2 + c3^2) => c1 = 1e-5, c3 = 2e-5!
    expect(rankDefRes.concentrationsM[0]!).toBeCloseTo(1.0e-5, 12);
    expect(rankDefRes.concentrationsM[1]!).toBeCloseTo(2.0e-5, 12);
    expect(rankDefRes.concentrationsM[2]!).toBeCloseTo(2.0e-5, 12);
    expect(rankDefRes.residualAudit.rmseAu).toBeLessThan(1e-14);
  });

  it("6. enforces non-negativity via Lawson-Hanson active-set NNLS satisfying exact KKT conditions and outperforming naive coordinate clipping", () => {
    const wavelengthsNm = Array.from({ length: 25 }, (_, i) => 420 + i * 8);
    // Strongly overlapping 3-species matrix where species 2 sits directly between species 1 and 3
    const extinctionMatrix = wavelengthsNm.map((lam) => [
      gaussianBand(lam, 480, 40000, 42),
      gaussianBand(lam, 510, 45000, 42),
      gaussianBand(lam, 540, 42000, 42),
    ]);

    // True mixture has ZERO species 2, plus slight downward dip around 510 nm pushing unconstrained c_2 < 0
    const trueC = [3.5e-5, 0, 3.2e-5];
    const absorbances = wavelengthsNm.map((lam, i) => {
      const row = extinctionMatrix[i]!;
      const dip = -0.045 * Math.exp(-0.5 * Math.pow((lam - 510) / 18, 2));
      return row[0]! * trueC[0]! + row[2]! * trueC[2]! + dip;
    });

    const nnlsRes = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      speciesNames: ["Dye-480", "Absent-510", "Dye-540"],
      enforceNonNegativity: true,
      nonNegativityMode: "nnls",
    });

    const clipRes = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      enforceNonNegativity: true,
      nonNegativityMode: "clip",
    });

    expect(nnlsRes.unconstrainedConcentrationsM[1]!).toBeLessThan(-1e-6);
    expect(nnlsRes.nonNegativityApplied).toBe(true);
    expect(nnlsRes.concentrationsM[1]).toBe(0);
    expect(nnlsRes.speciesResults[1]!.wasProjectedToZero).toBe(true);

    // Verify exact KKT optimality of NNLS solution:
    //   c_j >= 0,  g_j = [E^T (E c - a)]_j >= 0,  and  c_j * g_j === 0
    for (let j = 0; j < 3; j += 1) {
      expect(nnlsRes.concentrationsM[j]!).toBeGreaterThanOrEqual(0);
      let gradJ = 0;
      for (let i = 0; i < wavelengthsNm.length; i += 1) {
        // E*c - a = -residual
        gradJ += extinctionMatrix[i]![j]! * -nnlsRes.residualAudit.residualsAu[i]!;
      }
      expect(gradJ).toBeGreaterThanOrEqual(-1e-9);
      expect(Math.abs(nnlsRes.concentrationsM[j]! * gradJ)).toBeLessThan(1e-13);
    }

    // Because species 1 & 3 overlap species 2, active-set NNLS re-optimizes species 1 & 3
    // and achieves strictly lower residual SSE than naive post-hoc clipping max(0, c_ols)!
    expect(nnlsRes.residualAudit.sseAu2).toBeLessThan(clipRes.residualAudit.sseAu2);
  });

  it("7. detects unmodeled absorbing interferents, structured Durbin-Watson residual autocorrelation, and saturated wavelengths in residual audit", () => {
    const wavelengthsNm = Array.from({ length: 51 }, (_, i) => 400 + i * 5); // 400..650 nm
    // Model includes only 2 species (at 445 nm and 610 nm), missing an unexpected impurity at 530 nm
    const extinctionMatrix = wavelengthsNm.map((lam) => [
      gaussianBand(lam, 445, 55000, 26),
      gaussianBand(lam, 610, 62000, 28),
    ]);

    const absorbances = wavelengthsNm.map((lam, i) => {
      const modeled = extinctionMatrix[i]![0]! * 4.8e-5 + extinctionMatrix[i]![1]! * 2.0e-5; // 445 nm peak = 2.64 AU (> 2.5 AU!)
      const unmodeledImpurity = gaussianBand(lam, 530, 0.14, 18); // 0.14 AU unmodeled peak at 530 nm
      return modeled + unmodeledImpurity;
    });

    const auditAsc = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      residualOutlierThresholdAu: 0.02,
      linearityLimitAu: 2.5,
    });

    expect(auditAsc.residualAudit.suspectedUnmodeledInterferent).toBe(true);
    expect(auditAsc.residualAudit.auditStatus).toBe("fail");
    expect(auditAsc.residualAudit.maxAbsResidualWavelengthNm).toBe(530);
    expect(auditAsc.residualAudit.maxAbsResidualAu).toBeGreaterThan(0.12);
    expect(auditAsc.residualAudit.outlierWavelengthsNm).toContain(530);
    expect(auditAsc.residualAudit.saturatedWavelengthsNm).toContain(445);
    // Smooth impurity peak creates strong positive lag-1 residual autocorrelation (DW << 1)
    expect(auditAsc.residualAudit.durbinWatsonStatistic).not.toBeNull();
    expect(auditAsc.residualAudit.durbinWatsonStatistic!).toBeLessThan(0.35);

    // Reversing input wavelength order (650 -> 400 nm) must preserve exact Durbin-Watson & concentrations
    const revIdx = Array.from({ length: wavelengthsNm.length }, (_, i) => wavelengthsNm.length - 1 - i);
    const auditDesc = solveMulticomponentBeerLambert({
      wavelengthsNm: revIdx.map((idx) => wavelengthsNm[idx]!),
      absorbances: revIdx.map((idx) => absorbances[idx]!),
      extinctionMatrix: revIdx.map((idx) => extinctionMatrix[idx]!),
      residualOutlierThresholdAu: 0.02,
      linearityLimitAu: 2.5,
    });
    expect(auditDesc.residualAudit.durbinWatsonStatistic!).toBeCloseTo(
      auditAsc.residualAudit.durbinWatsonStatistic!,
      12,
    );
    expect(auditDesc.concentrationsM[0]!).toBeCloseTo(auditAsc.concentrationsM[0]!, 14);
  });

  it("8. supports weighted least squares (suppressing stray-light artifacts) and Tikhonov ridge regularization across QR and Cholesky solvers", () => {
    const wavelengthsNm = [420, 450, 480, 510, 540, 570, 600, 630];
    const extinctionMatrix = wavelengthsNm.map((lam) => [
      gaussianBand(lam, 460, 60000, 35),
      gaussianBand(lam, 580, 50000, 38),
    ]);
    const trueC = [4.5e-5, 2.5e-5];
    const absorbances = extinctionMatrix.map(
      (row) => row[0]! * trueC[0]! + row[1]! * trueC[1]!,
    );
    // Corrupt 450 nm (index 1) with -0.45 AU stray-light saturation rollover
    absorbances[1] = absorbances[1]! - 0.45;

    const unweighted = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
    });
    const weights = wavelengthsNm.map((_, idx) => (idx === 1 ? 1e-8 : 1.0));
    const weighted = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      weights,
    });

    const unweightedErr0 = Math.abs(unweighted.concentrationsM[0]! - trueC[0]!) / trueC[0]!;
    const weightedErr0 = Math.abs(weighted.concentrationsM[0]! - trueC[0]!) / trueC[0]!;
    expect(unweightedErr0).toBeGreaterThan(0.075);
    expect(weightedErr0).toBeLessThan(1e-6);
    expect(unweightedErr0 / weightedErr0).toBeGreaterThan(1e5);

    // Tikhonov ridge regularization: QR augmented solve must match (K^T K + lambda I) c = K^T a
    const tikhonovLambda = 2.5e7;
    const ridgeQr = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      solverMethod: "qr",
      tikhonovLambda,
      enforceNonNegativity: false,
    });
    const ridgeNormal = solveMulticomponentBeerLambert({
      wavelengthsNm,
      absorbances,
      extinctionMatrix,
      solverMethod: "normal-equations",
      tikhonovLambda,
      enforceNonNegativity: false,
    });

    expect(ridgeQr.concentrationsM[0]!).toBeCloseTo(ridgeNormal.concentrationsM[0]!, 13);
    expect(ridgeQr.concentrationsM[1]!).toBeCloseTo(ridgeNormal.concentrationsM[1]!, 13);
  });

  it("9. validates physical domain constraints and supports signed Delta-epsilon transient difference spectroscopy when opted in", () => {
    // Underdetermined system (m = 2 < k = 3) must throw
    expect(() =>
      solveMulticomponentBeerLambert({
        absorbances: [0.4, 0.6],
        extinctionMatrix: [
          [1000, 2000, 3000],
          [1500, 2500, 3500],
        ],
      }),
    ).toThrow(/Underdetermined/i);

    // Negative pathlength must throw
    expect(() =>
      calculateMolarExtinction({
        concentrationM: 1e-4,
        pathlengthCm: -1,
        absorbance: 0.5,
      }),
    ).toThrow(/pathlengthCm/i);

    // Negative molar extinction rejected by default, accepted when allowNegativeExtinction = true (e.g. ground-state bleach Delta_A)
    const transientDeltaE = [
      [-28000, 14000], // ground-state bleach at 450 nm vs excited-state absorption
      [3000, 36000], // ESA band at 620 nm
      [-12000, 8000],
    ];
    const trueExcitedC = [1.2e-5, 1.2e-5];
    const deltaAbs = transientDeltaE.map(
      (row) => row[0]! * trueExcitedC[0]! + row[1]! * trueExcitedC[1]!,
    );

    expect(() =>
      solveMulticomponentBeerLambert({
        absorbances: deltaAbs,
        extinctionMatrix: transientDeltaE,
      }),
    ).toThrow(/allowNegativeExtinction/i);

    const transientSolved = solveMulticomponentBeerLambert({
      wavelengthsNm: [450, 620, 480],
      absorbances: deltaAbs,
      extinctionMatrix: transientDeltaE,
      allowNegativeExtinction: true,
    });
    expect(transientSolved.concentrationsM[0]!).toBeCloseTo(1.2e-5, 13);
    expect(transientSolved.concentrationsM[1]!).toBeCloseTo(1.2e-5, 13);
  });
});
