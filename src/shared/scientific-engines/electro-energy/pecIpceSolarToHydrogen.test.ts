import { describe, expect, it } from "vitest";
import {
  analyzeAbpeCurve,
  ASTM_G173_AM15G_REFERENCE_SPECTRUM,
  computeAbpePoint,
  computeLightHarvestingEfficiency,
  computeMonochromaticIpceApce,
  computeTheoreticalAm15gBandgapLimit,
  computeUnbiasedSth,
  FARADAY_CONSTANT_C_PER_MOL,
  findTandemUnbiasedOperatingPoint,
  HC_OVER_E_EV_NM,
  integrateIpceOverAm15g,
  STANDARD_WATER_SPLITTING_POTENTIAL_V,
} from "./pecIpceSolarToHydrogen.js";

describe("pecIpceSolarToHydrogen scientific engine", () => {
  it("computes exact SI monochromatic IPCE%, spectral responsivity, and dark-subtracted cathodic photocurrent", () => {
    expect(HC_OVER_E_EV_NM).toBeCloseTo(1239.84198433, 6);
    expect(FARADAY_CONSTANT_C_PER_MOL).toBeCloseTo(96485.33212, 4);

    // At λ = 400 nm and P_mono = 2.0 mW/cm², 50.0% IPCE corresponds to:
    // J_ph = 0.50 * (400 * 2.0) / HC_OVER_E_EV_NM
    const jFor50Pct = (0.5 * 400 * 2.0) / HC_OVER_E_EV_NM;
    const anodicRes = computeMonochromaticIpceApce({
      wavelengthNm: 400,
      incidentIrradianceMwPerCm2: 2.0,
      photocurrentDensityMaPerCm2: jFor50Pct,
    });

    expect(anodicRes.photonEnergyEv).toBeCloseTo(HC_OVER_E_EV_NM / 400, 8);
    expect(anodicRes.ipceFraction).toBeCloseTo(0.5, 10);
    expect(anodicRes.ipcePercent).toBeCloseTo(50.0, 8);
    expect(anodicRes.spectralResponsivityAmpPerWatt).toBeCloseTo(jFor50Pct / 2.0, 10);
    expect(anodicRes.lheFraction).toBeNull();
    expect(anodicRes.apcePercent).toBeNull();
    expect(anodicRes.exceedsUnityQuantumEfficiency).toBe(false);

    // Cathodic p-type photocathode with dark current subtraction yielding 100.0% IPCE
    const jNetCathodic = -(2 * jFor50Pct);
    const darkJ = -0.012;
    const cathodicRes = computeMonochromaticIpceApce({
      wavelengthNm: 400,
      incidentIrradianceMwPerCm2: 2.0,
      lightCurrentDensityMaPerCm2: jNetCathodic + darkJ,
      darkCurrentDensityMaPerCm2: darkJ,
    });

    expect(cathodicRes.signedPhotocurrentDensityMaPerCm2).toBeCloseTo(jNetCathodic, 10);
    expect(cathodicRes.absPhotocurrentDensityMaPerCm2).toBeCloseTo(2 * jFor50Pct, 10);
    expect(cathodicRes.ipcePercent).toBeCloseTo(100.0, 7);
    expect(cathodicRes.exceedsUnityQuantumEfficiency).toBe(false);
  });

  it("evaluates LHE = 1 - 10^(-A), APCE% = IPCE% / LHE, reflectance correction, and current-doubling warnings", () => {
    expect(computeLightHarvestingEfficiency(0)).toBe(0);
    expect(computeLightHarvestingEfficiency(1)).toBeCloseTo(0.9, 12);
    expect(computeLightHarvestingEfficiency(2)).toBeCloseTo(0.99, 12);
    expect(computeLightHarvestingEfficiency(Math.log10(2))).toBeCloseTo(0.5, 12);
    expect(computeLightHarvestingEfficiency(1, 0.1)).toBeCloseTo(0.81, 12);

    // 63% IPCE at 450 nm with A = 1.0 (LHE = 0.90) -> APCE = 70.0%
    const j63Pct = (0.63 * 450 * 1.5) / HC_OVER_E_EV_NM;
    const apceRes = computeMonochromaticIpceApce({
      wavelengthNm: 450,
      incidentIrradianceMwPerCm2: 1.5,
      photocurrentDensityMaPerCm2: j63Pct,
      absorbance: 1.0,
    });

    expect(apceRes.ipcePercent).toBeCloseTo(63.0, 8);
    expect(apceRes.lheFraction).toBeCloseTo(0.9, 10);
    expect(apceRes.lhePercent).toBeCloseTo(90.0, 8);
    expect(apceRes.apceFraction).toBeCloseTo(0.7, 10);
    expect(apceRes.apcePercent).toBeCloseTo(70.0, 8);

    // Zero absorbance safely returns null APCE instead of Infinity/NaN
    const zeroAbs = computeMonochromaticIpceApce({
      wavelengthNm: 650,
      incidentIrradianceMwPerCm2: 1.5,
      photocurrentDensityMaPerCm2: 0,
      absorbance: 0,
    });
    expect(zeroAbs.lheFraction).toBe(0);
    expect(zeroAbs.apcePercent).toBeNull();

    // Radical current doubling (IPCE = 135% > 100%) flags physical warning
    const j135Pct = (1.35 * 365 * 1.0) / HC_OVER_E_EV_NM;
    const doublingRes = computeMonochromaticIpceApce({
      wavelengthNm: 365,
      incidentIrradianceMwPerCm2: 1.0,
      photocurrentDensityMaPerCm2: j135Pct,
      absorbance: 2.0,
    });
    expect(doublingRes.ipcePercent).toBeCloseTo(135.0, 6);
    expect(doublingRes.exceedsUnityQuantumEfficiency).toBe(true);
    expect(doublingRes.physicalWarning).toContain("IPCE > 100%");
  });

  it("matches exact closed-form analytical trapezoidal photocurrent integral on a flat reference spectrum", () => {
    // Constant E_λ = 1.50 W·m^-2·nm^-1 (= 0.15 mW·cm^-2·nm^-1) over [400, 600] nm, constant IPCE = 80%
    // J_sc = ∫_{400}^{600} 0.80 * (λ / HC_OVER_E) * 0.15 dλ = (0.12 / HC_OVER_E) * 0.5 * (600^2 - 400^2)
    const flatReference = [
      { wavelengthNm: 400, spectralIrradianceWPerM2PerNm: 1.5 },
      { wavelengthNm: 500, spectralIrradianceWPerM2PerNm: 1.5 },
      { wavelengthNm: 600, spectralIrradianceWPerM2PerNm: 1.5 },
    ];

    const res = integrateIpceOverAm15g({
      spectrum: [
        { wavelengthNm: 400, ipcePercent: 80 },
        { wavelengthNm: 500, ipcePercent: 80 },
        { wavelengthNm: 600, ipcePercent: 80 },
      ],
      referenceSpectrum: flatReference,
    });

    const expectedJsc = (0.12 * 0.5 * (600 * 600 - 400 * 400)) / HC_OVER_E_EV_NM;
    expect(res.integratedPhotocurrentMaPerCm2).toBeCloseTo(expectedJsc, 10);
    expect(res.windowSolarIrradianceMwPerCm2).toBeCloseTo(0.15 * 200, 10);
    expect(res.windowQuantumUtilizationPercent).toBeCloseTo(80.0, 8);
  });

  it("reproduces ASTM G173-03 AM1.5G theoretical bandgap photocurrent limits for BiVO4, α-Fe2O3, Cu2O, and c-Si", () => {
    expect(ASTM_G173_AM15G_REFERENCE_SPECTRUM.length).toBe(93);

    const bivo4 = computeTheoreticalAm15gBandgapLimit({ bandGapEv: 2.4 });
    const hematite = computeTheoreticalAm15gBandgapLimit({ bandGapEv: 2.1 });
    const cu2o = computeTheoreticalAm15gBandgapLimit({ bandGapEv: 2.0 });
    const silicon = computeTheoreticalAm15gBandgapLimit({ bandGapEv: 1.12 });

    // Standard literature ASTM G173-03 AM1.5G 100%-IPCE benchmarks:
    // BiVO4 (2.4 eV): ~7.5 mA/cm² | α-Fe2O3 (2.1 eV): ~12.6 mA/cm² | Cu2O (2.0 eV): ~14.7 mA/cm² | c-Si (1.12 eV): ~43.8 mA/cm²
    expect(bivo4.cutoffWavelengthNm).toBeCloseTo(516.6, 1);
    expect(bivo4.maxPhotocurrentDensityMaPerCm2).toBeGreaterThan(7.3);
    expect(bivo4.maxPhotocurrentDensityMaPerCm2).toBeLessThan(7.9);
    expect(bivo4.maxTheoreticalSthPercent).toBeCloseTo(
      bivo4.maxPhotocurrentDensityMaPerCm2 * STANDARD_WATER_SPLITTING_POTENTIAL_V,
      8,
    );

    expect(hematite.maxPhotocurrentDensityMaPerCm2).toBeGreaterThan(12.3);
    expect(hematite.maxPhotocurrentDensityMaPerCm2).toBeLessThan(13.0);

    expect(cu2o.maxPhotocurrentDensityMaPerCm2).toBeGreaterThan(14.4);
    expect(cu2o.maxPhotocurrentDensityMaPerCm2).toBeLessThan(15.2);

    expect(silicon.maxPhotocurrentDensityMaPerCm2).toBeGreaterThan(43.4);
    expect(silicon.maxPhotocurrentDensityMaPerCm2).toBeLessThan(44.5);
  });

  it("integrates a Mo:BiVO4 IPCE action spectrum over AM1.5G and audits pass / warning / fail simulator J_sc mismatch", () => {
    // Deliberately unordered wavelengths to verify sorting + cumulative curve + onset estimation
    const bivo4Spectrum = [
      { wavelengthNm: 460, ipcePercent: 72, absorbance: 1.05 },
      { wavelengthNm: 320, ipcePercent: 65, absorbance: 1.8 },
      { wavelengthNm: 360, ipcePercent: 78, absorbance: 1.6 },
      { wavelengthNm: 400, ipcePercent: 82, absorbance: 1.4 },
      { wavelengthNm: 440, ipcePercent: 78, absorbance: 1.2 },
      { wavelengthNm: 480, ipcePercent: 56, absorbance: 0.75 },
      { wavelengthNm: 500, ipcePercent: 32, absorbance: 0.38 },
      { wavelengthNm: 520, ipcePercent: 4, absorbance: 0.06 },
      { wavelengthNm: 540, ipcePercent: 0, absorbance: 0.01 },
    ];

    const baseRes = integrateIpceOverAm15g({ spectrum: bivo4Spectrum });
    const jInt = baseRes.integratedPhotocurrentMaPerCm2;

    expect(jInt).toBeGreaterThan(4.5);
    expect(jInt).toBeLessThan(6.2);
    expect(baseRes.peakIpcePercent).toBe(82);
    expect(baseRes.peakIpceWavelengthNm).toBe(400);
    expect(baseRes.peakApcePercent).not.toBeNull();
    expect(baseRes.estimatedOnsetWavelengthNm).not.toBeNull();
    expect(baseRes.estimatedOnsetWavelengthNm!).toBeGreaterThan(515);
    expect(baseRes.estimatedOnsetWavelengthNm!).toBeLessThan(525);
    expect(baseRes.estimatedEffectiveBandGapEv!).toBeCloseTo(
      HC_OVER_E_EV_NM / baseRes.estimatedOnsetWavelengthNm!,
      6,
    );
    expect(baseRes.svg).toContain("<svg");
    expect(baseRes.svg).toContain("Integrated J_sc,AM1.5G");

    // 1) Within ±10% tolerance -> PASS
    const passAudit = integrateIpceOverAm15g({
      spectrum: bivo4Spectrum,
      measuredSolarPhotocurrentMaPerCm2: jInt * 1.04,
      mismatchTolerancePercent: 10,
    });
    expect(passAudit.mismatchCheck?.withinTolerance).toBe(true);
    expect(passAudit.mismatchCheck?.status).toBe("pass");
    expect(passAudit.mismatchCheck?.relativeMismatchErrorPercent).toBeCloseTo(4.0, 6);

    // 2) +16% deviation (between 1x and 2x 10% tolerance) -> WARNING
    const warnAudit = integrateIpceOverAm15g({
      spectrum: bivo4Spectrum,
      measuredSolarPhotocurrentMaPerCm2: jInt * 1.16,
      mismatchTolerancePercent: 10,
    });
    expect(warnAudit.mismatchCheck?.withinTolerance).toBe(false);
    expect(warnAudit.mismatchCheck?.status).toBe("warning");

    // 3) +32% overestimation -> FAIL with Xe-lamp / unmasked-area diagnostic
    const failAudit = integrateIpceOverAm15g({
      spectrum: bivo4Spectrum,
      measuredSolarPhotocurrentMaPerCm2: jInt * 1.32,
      mismatchTolerancePercent: 10,
    });
    expect(failAudit.mismatchCheck?.withinTolerance).toBe(false);
    expect(failAudit.mismatchCheck?.status).toBe("fail");
    expect(failAudit.mismatchCheck?.diagnosticNote).toContain("unmasked electrode edge");
  });

  it("evaluates 2-electrode ABPE% vs V_app curve, optimal MPP bias, onset voltage, and 3-electrode RHE warning", () => {
    const pt = computeAbpePoint({
      appliedBiasV: 0.6,
      photocurrentDensityMaPerCm2: 4.0,
      faradaicEfficiency: 0.95,
      incidentIrradianceMwPerCm2: 100,
    });
    // 4.0 * (1.23 - 0.60) * 0.95 = 2.394%
    expect(pt.abpePercent).toBeCloseTo(2.394, 8);
    expect(pt.chemicalOutputPowerMwPerCm2).toBeCloseTo(4.0 * 1.23 * 0.95, 8);
    expect(pt.isThreeElectrodeDiagnostic).toBe(false);

    // Above 1.23 V external bias, clamped ABPE% is 0 while netAlgebraicAbpePercent is negative
    const overBiased = computeAbpePoint({
      appliedBiasV: 1.35,
      photocurrentDensityMaPerCm2: 6.0,
    });
    expect(overBiased.abpePercent).toBe(0);
    expect(overBiased.netAlgebraicAbpePercent).toBeCloseTo(6.0 * (1.23 - 1.35), 8);

    // Full 2-electrode J–V sweep from 0.0 V to 1.3 V
    const curve = analyzeAbpeCurve({
      points: [
        { appliedBiasV: 0.0, photocurrentDensityMaPerCm2: 0.5 },
        { appliedBiasV: 0.2, photocurrentDensityMaPerCm2: 1.8 },
        { appliedBiasV: 0.5, photocurrentDensityMaPerCm2: 4.2 },
        { appliedBiasV: 0.7, photocurrentDensityMaPerCm2: 5.0 },
        { appliedBiasV: 1.0, photocurrentDensityMaPerCm2: 5.6 },
        { appliedBiasV: 1.23, photocurrentDensityMaPerCm2: 5.8 },
        { appliedBiasV: 1.3, photocurrentDensityMaPerCm2: 5.9 },
      ],
      onsetCurrentThresholdMaPerCm2: 1.0,
    });

    // Peak ABPE is at V_app = 0.5 V: 4.2 * (1.23 - 0.50) = 3.066% (vs 0.7 V: 5.0 * 0.53 = 2.65%)
    expect(curve.maxAbpePercent).toBeCloseTo(3.066, 6);
    expect(curve.optimalAppliedBiasV).toBe(0.5);
    expect(curve.optimalPhotocurrentMaPerCm2).toBe(4.2);
    expect(curve.zeroBiasPhotocurrentMaPerCm2).toBeCloseTo(0.5, 8);
    expect(curve.zeroBiasAbpeSthPercent).toBeCloseTo(0.5 * 1.23, 8);
    // Linear onset interpolation for J = 1.0 mA/cm² between (0.0 V, 0.5) and (0.2 V, 1.8)
    expect(curve.onsetAppliedBiasV).toBeCloseTo(0.2 * ((1.0 - 0.5) / (1.8 - 0.5)), 8);
    expect(curve.isThreeElectrodeDiagnostic).toBe(false);

    // 3-electrode photocathode RHE diagnostic curve flags IUPAC/JMR warning
    const halfCellCathode = analyzeAbpeCurve({
      electrodeConfiguration: "three-electrode-photocathode-rhe",
      points: [
        { appliedBiasV: 0.0, photocurrentDensityMaPerCm2: -5.5 },
        { appliedBiasV: 0.35, photocurrentDensityMaPerCm2: -4.2 },
        { appliedBiasV: 0.55, photocurrentDensityMaPerCm2: -0.05 },
      ],
      onsetCurrentThresholdMaPerCm2: 0.5,
    });
    expect(halfCellCathode.isThreeElectrodeDiagnostic).toBe(true);
    expect(halfCellCathode.reportingWarning).toContain("3-electrode RHE half-cell");
    expect(halfCellCathode.maxAbpePercent).toBeCloseTo(4.2 * 0.35, 6);
  });

  it("computes unbiased STH% from short-circuit J_sc (Eq. 4), evolved H2 gas flux (Eq. 2), and combined GC-coulometry", () => {
    // 1) Eq. 4 short-circuit current mode: J_sc = 10.0 mA/cm², η_F = 1.0, E° = 1.23 V -> STH = 12.30%
    const currentSth = computeUnbiasedSth({
      shortCircuitPhotocurrentMaPerCm2: 10.0,
      faradaicEfficiency: 1.0,
      incidentIrradianceMwPerCm2: 100.0,
    });
    const expectedH2FluxUmolCm2Hr =
      (0.01 * 3600 * 1e6) / (2 * FARADAY_CONSTANT_C_PER_MOL);

    expect(currentSth.sthPercent).toBeCloseTo(12.3, 8);
    expect(currentSth.sthFromCurrentPercent).toBeCloseTo(12.3, 8);
    expect(currentSth.sthFromGasPercent).toBeNull();
    expect(currentSth.h2FluxUmolPerCm2PerHour).toBeCloseTo(expectedH2FluxUmolCm2Hr, 5);
    expect(currentSth.isTrueUnbiasedSth).toBe(true);

    // 2) Eq. 2 wireless photocatalyst sheet (A = 4.0 cm²) with stoichiometric 2:1 H2:O2 evolution
    // Choose H2 rate equivalent to 5.0 mA/cm² across 4.0 cm² (= 20 mA total)
    const h2RateUmolHr = 2.0 * expectedH2FluxUmolCm2Hr; // 5 mA/cm² * 4 cm² = 20 mA = 2x of 10 mA
    const gasSth = computeUnbiasedSth({
      h2EvolutionRateUmolPerHour: h2RateUmolHr,
      o2EvolutionRateUmolPerHour: h2RateUmolHr / 2,
      illuminatedAreaCm2: 4.0,
      gibbsFreeEnergyKjPerMol: 237.2,
      incidentIrradianceMwPerCm2: 100.0,
    });

    expect(gasSth.equivalentPhotocurrentMaPerCm2).toBeCloseTo(5.0, 6);
    // 5.0 mA/cm² * (237200 / (2 * F)) / 100 * 100% ≈ 6.146%
    expect(gasSth.sthPercent).toBeCloseTo(
      (5.0 * (237200 / (2 * FARADAY_CONSTANT_C_PER_MOL))),
      5,
    );
    expect(gasSth.h2ToO2MolarRatio).toBeCloseTo(2.0, 8);
    expect(gasSth.isTrueUnbiasedSth).toBe(true);

    // 3) Combined coulometry + cumulative evolved H2 over 1800 s yielding 90% Faradaic efficiency
    const h2UmolIn1800sAt90Pct =
      0.9 * ((0.008 * 2.0 * 1800) / (2 * FARADAY_CONSTANT_C_PER_MOL)) * 1e6;
    const combinedSth = computeUnbiasedSth({
      shortCircuitPhotocurrentMaPerCm2: 8.0,
      illuminatedAreaCm2: 2.0,
      evolvedH2Umol: h2UmolIn1800sAt90Pct,
      irradiationTimeSec: 1800,
    });
    expect(combinedSth.measuredFaradaicEfficiency).toBeCloseTo(0.9, 6);
    expect(combinedSth.equivalentPhotocurrentMaPerCm2).toBeCloseTo(7.2, 6);
    expect(combinedSth.isTrueUnbiasedSth).toBe(true);
  });

  it("disqualifies invalid true-STH claims under external bias, sacrificial donors, ΔpH chemical bias, or non-2:1 H2:O2", () => {
    const biased = computeUnbiasedSth({
      shortCircuitPhotocurrentMaPerCm2: 5.0,
      appliedBiasV: 0.4,
    });
    expect(biased.isTrueUnbiasedSth).toBe(false);
    expect(biased.equivalentAbpePercent).toBeCloseTo(5.0 * (1.23 - 0.4), 8);
    expect(biased.validityWarnings[0]).toContain("ABPE%");

    const sacrificial = computeUnbiasedSth({
      shortCircuitPhotocurrentMaPerCm2: 6.0,
      hasSacrificialReagent: true,
    });
    expect(sacrificial.isTrueUnbiasedSth).toBe(false);
    expect(sacrificial.validityWarnings[0]).toContain("Sacrificial");

    const chemicalBias = computeUnbiasedSth({
      shortCircuitPhotocurrentMaPerCm2: 4.0,
      compartmentDeltaPh: 7.0,
    });
    expect(chemicalBias.isTrueUnbiasedSth).toBe(false);
    expect(chemicalBias.validityWarnings[0]).toContain("Nernstian chemical bias");

    const corroded = computeUnbiasedSth({
      h2EvolutionRateUmolPerHour: 100,
      o2EvolutionRateUmolPerHour: 22, // H2:O2 = 4.55 != 2.0
    });
    expect(corroded.isTrueUnbiasedSth).toBe(false);
    expect(corroded.h2ToO2MolarRatio).toBeCloseTo(100 / 22, 6);
    expect(corroded.validityWarnings[0]).toContain("deviates from stoichiometric 2.0");
  });

  it("locates unbiased photoanode-photocathode tandem J-V intersection and enforces strict physical RangeErrors", () => {
    // BiVO4 photoanode rises linearly from (0.30 V, 0 mA/cm²) to (0.80 V, 5.0 mA/cm²) -> J_a(E) = 10*(E - 0.30)
    // Cu2O photocathode drops linearly from (0.30 V, -6.0 mA/cm²) to (0.80 V, -1.0 mA/cm²) -> |J_c(E)| = 6 - 10*(E - 0.30)
    // Exact crossover: 10*(E - 0.30) = 6 - 10*(E - 0.30) -> E - 0.30 = 0.30 -> E_op = 0.60 V vs RHE, J_op = 3.0 mA/cm²
    const tandem = findTandemUnbiasedOperatingPoint({
      photoanodeCurve: [
        { potentialVvsRHE: 0.3, currentDensityMaPerCm2: 0.0 },
        { potentialVvsRHE: 0.8, currentDensityMaPerCm2: 5.0 },
      ],
      photocathodeCurve: [
        { potentialVvsRHE: 0.3, currentDensityMaPerCm2: -6.0 },
        { potentialVvsRHE: 0.8, currentDensityMaPerCm2: -1.0 },
      ],
    });

    expect(tandem.hasIntersection).toBe(true);
    expect(tandem.operatingPotentialVvsRHE).toBeCloseTo(0.6, 8);
    expect(tandem.operatingPhotocurrentMaPerCm2).toBeCloseTo(3.0, 8);
    expect(tandem.predictedUnbiasedSthPercent).toBeCloseTo(3.0 * 1.23, 8);

    // Non-overlapping onset potentials yield zero unbiased current
    const noOverlap = findTandemUnbiasedOperatingPoint({
      photoanodeCurve: [
        { potentialVvsRHE: 0.7, currentDensityMaPerCm2: 0.1 },
        { potentialVvsRHE: 1.2, currentDensityMaPerCm2: 4.0 },
      ],
      photocathodeCurve: [
        { potentialVvsRHE: 0.0, currentDensityMaPerCm2: -5.0 },
        { potentialVvsRHE: 0.5, currentDensityMaPerCm2: 0.0 },
      ],
    });
    expect(noOverlap.hasIntersection).toBe(false);
    expect(noOverlap.operatingPhotocurrentMaPerCm2).toBe(0);

    // Guard validations
    expect(() =>
      computeMonochromaticIpceApce({
        wavelengthNm: 150,
        incidentIrradianceMwPerCm2: 1,
        photocurrentDensityMaPerCm2: 0.2,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeMonochromaticIpceApce({
        wavelengthNm: 450,
        incidentIrradianceMwPerCm2: 0,
        photocurrentDensityMaPerCm2: 0.2,
      }),
    ).toThrow(RangeError);

    expect(() => computeLightHarvestingEfficiency(-0.05)).toThrow(RangeError);

    expect(() =>
      computeAbpePoint({
        appliedBiasV: 0.5,
        photocurrentDensityMaPerCm2: 2.0,
        faradaicEfficiency: 1.2,
      }),
    ).toThrow(RangeError);
  });
});
