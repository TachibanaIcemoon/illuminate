import { describe, expect, it } from "vitest";
import {
  CANCADO_LA_PREFACTOR_NM_INV3,
  CANCADO_LD2_PREFACTOR_NM_INV2,
  CANCADO_ND_EQ3_PREFACTOR_NM4_PER_CM2,
  STANDARD_RAMAN_LASERS_NM,
  STAGE1_STAGE2_CROSSOVER_LA_NM,
  analyzeRamanCarbonDefects,
  computeCancadoCoefficientNm,
  computeCancadoCrystalliteSizeLaNm,
  computePointDefectDensityNdCm2,
  computePointDefectDistanceLdNm,
  computeStage2AmorphousLaNm,
  evaluateLuccheseCancadoIdIg,
  extractAndAnalyzeCarbonRamanSpectrum,
  laserEnergyEvToWavelengthNm,
  laserWavelengthNmToEv,
  predictDispersiveRamanBands,
  predictMultiLaserRamanResponse,
  solveLuccheseCancadoLdBranches,
} from "./ramanCarbonDefectIdIg.js";

function lorentzian(x: number, x0: number, height: number, fwhm: number): number {
  const halfGamma = 0.5 * fwhm;
  return (height * halfGamma * halfGamma) / ((x - x0) * (x - x0) + halfGamma * halfGamma);
}

describe("ramanCarbonDefectIdIg engine", () => {
  it("1. computes exact Cançado/Tuinstra–Koenig lambda^4 coefficients and photon energies across 514.5 / 532 / 633 / 785 nm lasers", () => {
    const expectedCoeffs: Record<number, number> = {
      514.5: 2.4e-10 * Math.pow(514.5, 4), // ~16.817179 nm
      532: 2.4e-10 * Math.pow(532, 4), // ~19.222963 nm
      633: 2.4e-10 * Math.pow(633, 4), // ~38.532248 nm
      785: 2.4e-10 * Math.pow(785, 4), // ~91.153939 nm
    };

    for (const lambdaNm of STANDARD_RAMAN_LASERS_NM) {
      const coeff = computeCancadoCoefficientNm(lambdaNm);
      expect(coeff).toBeCloseTo(expectedCoeffs[lambdaNm]!, 10);

      const ev = laserWavelengthNmToEv(lambdaNm);
      expect(laserEnergyEvToWavelengthNm(ev)).toBeCloseTo(lambdaNm, 10);

      const idIg = 0.8;
      const laNm = computeCancadoCrystalliteSizeLaNm(idIg, lambdaNm);
      expect(laNm).toBeCloseTo(
        (CANCADO_LA_PREFACTOR_NM_INV3 * Math.pow(lambdaNm, 4)) / idIg,
        10,
      );
    }

    // Check specific canonical literature values (~16.82 nm at 514.5 nm, ~19.22 nm at 532 nm, ~38.53 nm at 633 nm, ~91.14 nm at 785 nm)
    expect(computeCancadoCoefficientNm(514.5)).toBeCloseTo(16.817163949215, 9);
    expect(computeCancadoCoefficientNm(532)).toBeCloseTo(19.22462029824, 9);
    expect(computeCancadoCoefficientNm(633)).toBeCloseTo(38.53240193304, 9);
    expect(computeCancadoCoefficientNm(785)).toBeCloseTo(91.13598015, 9);
  });

  it("2. preserves invariant intrinsic crystallite size L_a, defect spacing L_D, and defect density n_D across 514.5 / 532 / 633 / 785 nm lasers", () => {
    const intrinsicLaNm = 24.0;
    const multiLaser = predictMultiLaserRamanResponse({ laNm: intrinsicLaNm });
    expect(multiLaser).toHaveLength(4);

    // Verify exact (lambda2 / lambda1)^4 dispersion of I_D / I_G between 514.5 nm and 785 nm (~5.4203x)
    const ratio785to514 =
      multiLaser[3]!.predictedIdIgRatio / multiLaser[0]!.predictedIdIgRatio;
    expect(ratio785to514).toBeCloseTo(Math.pow(785 / 514.5, 4), 11);

    const refLd = multiLaser[0]!.ldNm;
    const refNd = multiLaser[0]!.ndCm2;

    for (const point of multiLaser) {
      const analyzed = analyzeRamanCarbonDefects({
        laserWavelengthNm: point.laserWavelengthNm,
        iD: point.predictedIdIgRatio * 420,
        iG: 420,
      });
      expect(analyzed.isStandardLaser).toBe(true);
      expect(analyzed.laNm).toBeCloseTo(intrinsicLaNm, 10);
      expect(analyzed.ldNm).toBeCloseTo(refLd, 10);
      expect(analyzed.ndCm2).toBeCloseTo(refNd, 4);
    }
  });

  it("3. satisfies exact Cançado (2011) L_D and n_D geometric identity n_D * pi * L_D^2 = 1e14 and Eq. (3) prefactor formula", () => {
    const lambdaNm = 532;
    const idIg = 0.45;
    const res = analyzeRamanCarbonDefects({
      laserWavelengthNm: lambdaNm,
      iD: 450,
      iG: 1000,
    });

    const expectedLd = Math.sqrt(
      (CANCADO_LD2_PREFACTOR_NM_INV2 * Math.pow(lambdaNm, 4)) / idIg,
    );
    expect(res.ldNm).toBeCloseTo(expectedLd, 10);
    expect(computePointDefectDistanceLdNm(idIg, lambdaNm)).toBeCloseTo(expectedLd, 10);

    // Exact 2D circular area conservation to IEEE-754 machine precision: (n_D * pi * L_D^2) / 1e14 === 1
    expect(
      (res.ndGeometricCm2 * Math.PI * res.ldNm * res.ldNm) / 1e14,
    ).toBeCloseTo(1.0, 14);

    // Cançado Eq. (3) rounded 2-sig-fig prefactor 1.8e22 / lambda^4 * (I_D / I_G)
    const expectedEq3 =
      (CANCADO_ND_EQ3_PREFACTOR_NM4_PER_CM2 / Math.pow(lambdaNm, 4)) * idIg;
    expect((res.ndCancadoEq3Cm2 - expectedEq3) / expectedEq3).toBeCloseTo(0, 14);
    expect(
      (computePointDefectDensityNdCm2(idIg, lambdaNm, "cancado_eq3") - expectedEq3) /
        expectedEq3,
    ).toBeCloseTo(0, 14);

    // Uncertainty bounds must strictly bracket nominal L_D and n_D
    expect(res.ldUncertaintyBoundsNm[0]).toBeLessThan(res.ldNm);
    expect(res.ldUncertaintyBoundsNm[1]).toBeGreaterThan(res.ldNm);
    expect(res.ndUncertaintyBoundsCm2[0]).toBeLessThan(res.ndCm2);
    expect(res.ndUncertaintyBoundsCm2[1]).toBeGreaterThan(res.ndCm2);
    expect(res.defectAtomicFractionPpm).toBeGreaterThan(0);
  });

  it("4. enforces exact continuity between Stage-1 Cançado and Stage-2 Ferrari–Robertson trajectories at L_a = 2.0 nm", () => {
    for (const lambdaNm of STANDARD_RAMAN_LASERS_NM) {
      const coeffNm = computeCancadoCoefficientNm(lambdaNm);
      const crossoverIdIg = coeffNm / STAGE1_STAGE2_CROSSOVER_LA_NM;

      const stage1La = computeCancadoCrystalliteSizeLaNm(crossoverIdIg, lambdaNm);
      const stage2La = computeStage2AmorphousLaNm(crossoverIdIg, lambdaNm);

      expect(stage1La).toBeCloseTo(2.0, 11);
      expect(stage2La).toBeCloseTo(2.0, 11);

      // Deeper into amorphous Stage 2 (lower I_D/I_G than crossover), Stage-2 L_a < 2.0 nm
      expect(computeStage2AmorphousLaNm(0.25 * crossoverIdIg, lambdaNm)).toBeCloseTo(
        1.0,
        11,
      );
    }
  });

  it("5. solves both Stage-1 (low-defect) and Stage-2 (high-defect) roots of the non-monotonic Lucchese–Cançado curve", () => {
    const lambdaNm = 532;
    const expectedPeakLd = Math.sqrt(
      (Math.PI * (3.1 * 3.1 - 2 * 1.0)) / Math.log((3.1 * 3.1 - 1.0) / 1.0),
    ); // ~3.332367 nm

    const targetIdIg = 1.25;
    const branches = solveLuccheseCancadoLdBranches(targetIdIg, lambdaNm);

    expect(branches.peakActivationLdNm).toBeCloseTo(expectedPeakLd, 9);
    expect(branches.exceedsPointDefectMax).toBe(false);
    expect(branches.stage1LowDefectLdNm).not.toBeNull();
    expect(branches.stage2HighDefectLdNm).not.toBeNull();

    const s1 = branches.stage1LowDefectLdNm!;
    const s2 = branches.stage2HighDefectLdNm!;
    expect(s1).toBeGreaterThan(branches.peakActivationLdNm);
    expect(s2).toBeLessThan(branches.peakActivationLdNm);

    // Round-trip evaluation of both roots must match target I_D / I_G to < 1e-10
    expect(evaluateLuccheseCancadoIdIg(s1, lambdaNm)).toBeCloseTo(targetIdIg, 10);
    expect(evaluateLuccheseCancadoIdIg(s2, lambdaNm)).toBeCloseTo(targetIdIg, 10);

    // Large-L_D asymptotic agreement with Cançado Eq. (2)
    const largeLd = 40.0;
    const asymIdIg =
      (CANCADO_LD2_PREFACTOR_NM_INV2 * Math.pow(lambdaNm, 4)) / (largeLd * largeLd);
    const exactIdIg = evaluateLuccheseCancadoIdIg(largeLd, lambdaNm);
    expect(Math.abs(exactIdIg - asymIdIg) / asymIdIg).toBeLessThan(0.01);

    // Above theoretical single-defect maximum -> exceedsPointDefectMax = true
    const aboveMax = solveLuccheseCancadoLdBranches(
      branches.maxTheoreticalIdIg * 1.15,
      lambdaNm,
    );
    expect(aboveMax.exceedsPointDefectMax).toBe(true);
    expect(aboveMax.stage1LowDefectLdNm).toBeNull();
    expect(aboveMax.stage2HighDefectLdNm).toBeNull();
  });

  it("6. subtracts background offsets and classifies graphene layer number (I_2D/I_G + FWHM_2D) and Eckmann defect chemistry (I_D/I_D')", () => {
    // Monolayer fluorinated/sp3-functionalized graphene (I_2D/I_G = 2.8, FWHM_2D = 29 cm^-1, I_D/I_D' = 13)
    const monoSp3 = analyzeRamanCarbonDefects({
      laserWavelengthNm: 532,
      iD: 230,
      iG: 1100,
      i2D: 2900,
      iDPrime: 110,
      baselineOffset: 100,
      fwhm2DCm1: 29,
    });
    expect(monoSp3.correctedID).toBe(130);
    expect(monoSp3.correctedIG).toBe(1000);
    expect(monoSp3.correctedI2D).toBe(2800);
    expect(monoSp3.correctedIDPrime).toBe(10);
    expect(monoSp3.idIgRatio).toBeCloseTo(0.13, 10);
    expect(monoSp3.i2dIgRatio).toBeCloseTo(2.8, 10);
    expect(monoSp3.idIdPrimeRatio).toBeCloseTo(13.0, 10);
    expect(monoSp3.grapheneLayerClass).toBe("monolayer_1L");
    expect(monoSp3.defectNature).toBe("sp3_functionalization");

    // Bilayer with vacancies (I_2D/I_G = 1.05, I_D/I_D' = 7.0)
    const bilayerVacancy = analyzeRamanCarbonDefects({
      laserWavelengthNm: 514.5,
      iD: 350,
      iG: 1000,
      i2D: 1050,
      iDPrime: 50,
    });
    expect(bilayerVacancy.grapheneLayerClass).toBe("bilayer_2L");
    expect(bilayerVacancy.defectNature).toBe("vacancy_like");

    // Nanocrystallite boundary edges on few-layer graphene (I_2D/I_G = 0.6, I_D/I_D' = 3.5)
    const fewLayerEdge = analyzeRamanCarbonDefects({
      laserWavelengthNm: 633,
      iD: 350,
      iG: 1000,
      i2D: 600,
      iDPrime: 100,
    });
    expect(fewLayerEdge.grapheneLayerClass).toBe("few_layer_3_5L");
    expect(fewLayerEdge.defectNature).toBe("boundary_edge");

    // Disordered rGO with grain-boundary defects (I_D/I_G = 1.3, I_2D/I_G = 0.18, I_D/I_D' = 1.3)
    const rgo = analyzeRamanCarbonDefects({
      laserWavelengthNm: 785,
      iD: 1300,
      iG: 1000,
      i2D: 180,
      iDPrime: 1000,
    });
    expect(rgo.grapheneLayerClass).toBe("disordered_carbon");
    expect(rgo.defectNature).toBe("grain_boundary_onsite");
  });

  it("7. extracts D, G, and dispersive 2D bands from synthetic 1D Raman spectra with sloped backgrounds at 514.5 nm and 785 nm", () => {
    const grid = Array.from({ length: 2001 }, (_, i) => 1000 + i * 1.0); // 1000..3000 cm^-1

    for (const lambdaNm of [514.5, 785] as const) {
      const bands = predictDispersiveRamanBands(lambdaNm);
      const trueDHeight = 360;
      const trueGHeight = 900;
      const true2DHeight = 2250;
      const fwhmD = 32;
      const fwhmG = 24;
      const fwhm2D = 30;

      const intensity = grid.map((nu) => {
        const fluorescenceBase = 150 + 0.08 * nu;
        return (
          fluorescenceBase +
          lorentzian(nu, bands.dBandCm1, trueDHeight, fwhmD) +
          lorentzian(nu, bands.gBandCm1, trueGHeight, fwhmG) +
          lorentzian(nu, bands.twoDBandCm1, true2DHeight, fwhm2D)
        );
      });

      const extracted = extractAndAnalyzeCarbonRamanSpectrum({
        wavenumberCm1: grid,
        intensity,
        laserWavelengthNm: lambdaNm,
        quantificationMode: "peak_height",
      });

      expect(Math.abs(extracted.dBand.centerCm1 - bands.dBandCm1)).toBeLessThanOrEqual(1.0);
      expect(Math.abs(extracted.gBand.centerCm1 - bands.gBandCm1)).toBeLessThanOrEqual(1.0);
      expect(extracted.twoDBand).not.toBeNull();
      expect(
        Math.abs(extracted.twoDBand!.centerCm1 - bands.twoDBandCm1),
      ).toBeLessThanOrEqual(1.0);

      // Recovered peak-height ratios agree with true Lorentzian heights within <0.5% (accounting for finite Lorentzian 1/x^2 wings)
      const trueIdIg = trueDHeight / trueGHeight;
      const trueI2dIg = true2DHeight / trueGHeight;
      expect(Math.abs(extracted.analysis.idIgRatio - trueIdIg) / trueIdIg).toBeLessThan(
        0.005,
      );
      expect(
        Math.abs(extracted.analysis.i2dIgRatio! - trueI2dIg) / trueI2dIg,
      ).toBeLessThan(0.005);
      expect(Math.abs(extracted.twoDBand!.fwhmCm1 - fwhm2D)).toBeLessThan(0.6);
      expect(extracted.analysis.grapheneLayerClass).toBe("monolayer_1L");
    }

    // Verify 2D band redshifts by ~83 cm^-1 from 514.5 nm to 785 nm due to Kohn-anomaly double resonance
    const shift2D =
      predictDispersiveRamanBands(514.5).twoDBandCm1 -
      predictDispersiveRamanBands(785).twoDBandCm1;
    expect(shift2D).toBeCloseTo(83.05, 1);
  });

  it("8. handles pristine defect-free graphene (I_D = 0) and rejects unphysical negative or non-finite inputs", () => {
    const pristine = analyzeRamanCarbonDefects({
      laserWavelengthNm: 532,
      iD: 0,
      iG: 1500,
      i2D: 4200,
      fwhm2DCm1: 26,
    });

    expect(pristine.idIgRatio).toBe(0);
    expect(pristine.laNm).toBe(Number.POSITIVE_INFINITY);
    expect(pristine.ldNm).toBe(Number.POSITIVE_INFINITY);
    expect(pristine.ndCm2).toBe(0);
    expect(pristine.defectNature).toBe("pristine");
    expect(pristine.grapheneLayerClass).toBe("monolayer_1L");

    expect(() =>
      analyzeRamanCarbonDefects({ laserWavelengthNm: 0, iD: 100, iG: 500 }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeRamanCarbonDefects({ laserWavelengthNm: -532, iD: 100, iG: 500 }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeRamanCarbonDefects({
        laserWavelengthNm: 532,
        iD: 80,
        iG: 500,
        baselineOffset: 100,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeRamanCarbonDefects({ laserWavelengthNm: 532, iD: 0, iG: 0 }),
    ).toThrow(RangeError);
    expect(() => computeCancadoCrystalliteSizeLaNm(-0.1, 532)).toThrow(RangeError);
  });
});
