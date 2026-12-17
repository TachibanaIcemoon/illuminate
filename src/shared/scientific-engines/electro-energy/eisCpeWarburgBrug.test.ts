import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPECIFIC_CAPACITANCE_UF_PER_CM2,
  FARADAY_CONSTANT_C_PER_MOL,
  GAS_CONSTANT_J_PER_MOL_K,
  STANDARD_TEMPERATURE_K,
  computeBrugEffectiveCapacitance,
  computeIonDiffusivityFromWarburg,
  evaluateEisCpeWarburgPoint,
  evaluateEisCpeWarburgSpectrum,
  extractWarburgIonDiffusivity,
  fitEisCpeWarburgCircuit,
  type WarburgImpedancePoint,
} from "./eisCpeWarburgBrug.js";

describe("eisCpeWarburgBrug electrochemical EIS engine", () => {
  it("computes true Brug interfacial C_eff and audits raw-Q unit errors for Faradaic and blocking interfaces", () => {
    // Q = 1.0e-4 S·s^0.80, n = 0.80, R_s = 10 Ohm, R_ct = 100 Ohm, A_geo = 0.196 cm^2
    // R_eff = (1/10 + 1/100)^-1 = 100/11 = 9.09090909... Ohm
    // True Brug C_eff = (1e-4)^(1/0.8) * (9.09090909...)^(0.2/0.8) = 1e-5 * (100/11)^0.25 = 1.73642646e-5 F
    const faradaic = computeBrugEffectiveCapacitance({
      cpeQ: 1.0e-4,
      cpeExponentN: 0.8,
      rsOhm: 10.0,
      rctOhm: 100.0,
      electrodeAreaCm2: 0.196,
    });

    const expectedRPar = 100 / 11;
    const expectedBrugFarad = Math.pow(1.0e-4, 1.25) * Math.pow(expectedRPar, 0.25);
    const expectedHsuMansfeldFarad = Math.pow(1.0e-4, 1.25) * Math.pow(100.0, 0.25);

    expect(faradaic.interfaceRegime).toBe("faradaic");
    expect(faradaic.cEffBrugFarad).toBeCloseTo(expectedBrugFarad, 12);
    expect(faradaic.cEffBrugMicrofarad).toBeCloseTo(expectedBrugFarad * 1e6, 9);
    expect(faradaic.cEffHsuMansfeldFarad).toBeCloseTo(expectedHsuMansfeldFarad, 12);
    expect(faradaic.depressionAngleDeg).toBeCloseTo(18.0, 10);
    expect(faradaic.hasSignificantCpeDispersion).toBe(true);
    // Raw Q (100e-6) overestimates true Brug C_eff (~17.36e-6 F) by >5.75x (+475.9% error!)
    expect(faradaic.rawQToBrugRatio).toBeCloseTo(1.0e-4 / expectedBrugFarad, 8);
    expect(faradaic.rawQApparentErrorPercent).toBeGreaterThan(475);
    expect(faradaic.ecsaCm2).toBeCloseTo(
      (expectedBrugFarad * 1e6) / DEFAULT_SPECIFIC_CAPACITANCE_UF_PER_CM2,
      10,
    );
    expect(faradaic.roughnessFactor).toBeCloseTo(faradaic.ecsaCm2 / 0.196, 10);

    // Blocking electrode (R_ct omitted -> R_ct = Infinity): C_eff = Q^(1/n) * R_s^((1-n)/n)
    const blocking = computeBrugEffectiveCapacitance({
      cpeQ: 1.0e-4,
      cpeExponentN: 0.8,
      rsOhm: 10.0,
    });
    expect(blocking.interfaceRegime).toBe("blocking");
    expect(blocking.cEffBrugFarad).toBeCloseTo(
      Math.pow(1.0e-4, 1.25) * Math.pow(10.0, 0.25),
      12,
    );
    expect(blocking.cEffHsuMansfeldFarad).toBeNull();
    expect(blocking.semicircleApexFrequencyHz).toBeNull();

    // Ideal capacitor limit (n = 1): Brug C_eff identically equals Q in Farads with 0% error
    const ideal = computeBrugEffectiveCapacitance({
      cpeQ: 4.2e-5,
      cpeExponentN: 1.0,
      rsOhm: 6.5,
      rctOhm: 80.0,
    });
    expect(ideal.cEffBrugFarad).toBeCloseTo(4.2e-5, 14);
    expect(ideal.rawQToBrugRatio).toBeCloseTo(1.0, 12);
    expect(ideal.rawQApparentErrorPercent).toBeCloseTo(0.0, 12);
    expect(ideal.hasSignificantCpeDispersion).toBe(false);
  });

  it("evaluates depressed ZARC semicircle apex exactly and reproduces Bard-Faulkner low-frequency Warburg intercept", () => {
    const rsOhm = 12.0;
    const rctOhm = 84.0;
    const cpeQ = 2.5e-4;
    const cpeExponentN = 0.84;

    // Exact analytical apex frequency of R_s + (CPE || R_ct): ω_max = (R_ct * Q)^(-1/n)
    const omegaMax = Math.pow(rctOhm * cpeQ, -1 / cpeExponentN);
    const fMaxHz = omegaMax / (2 * Math.PI);

    const zarcSpectrum = evaluateEisCpeWarburgSpectrum(
      [1e6, fMaxHz, 1e-6],
      {
        rsOhm,
        rctOhm,
        cpeQ,
        cpeExponentN,
        sigmaWarburgOhmPerSqrtSec: 0,
      },
    );

    expect(zarcSpectrum.dcLimitRealOhm).toBeCloseTo(rsOhm + rctOhm, 10);
    expect(zarcSpectrum.brugCapacitance?.semicircleApexFrequencyHz).toBeCloseTo(
      fMaxHz,
      10,
    );

    const apexPt = zarcSpectrum.points[1];
    expect(apexPt.zRealOhm).toBeCloseTo(rsOhm + 0.5 * rctOhm, 10);
    expect(apexPt.zImagNegOhm).toBeCloseTo(
      0.5 * rctOhm * Math.tan((cpeExponentN * Math.PI) / 4),
      10,
    );

    // Ideal Randles-Warburg (n = 1) low-frequency asymptotic check:
    // As ω -> 0: Z'(ω) - σ_W * ω^(-1/2) -> R_s + R_ct - 2 * σ_W^2 * C_dl
    //            -Z''(ω) - σ_W * ω^(-1/2) -> 0
    const cdl = 5.0e-5;
    const sigmaW = 35.0;
    const ultraLowFreqPt = evaluateEisCpeWarburgPoint(1e-11, {
      rsOhm: 8.0,
      rctOhm: 50.0,
      cpeQ: cdl,
      cpeExponentN: 1.0,
      sigmaWarburgOhmPerSqrtSec: sigmaW,
    });
    const expectedRealAsymptoteIntercept = 8.0 + 50.0 - 2 * sigmaW * sigmaW * cdl;
    expect(
      ultraLowFreqPt.zRealOhm - sigmaW * ultraLowFreqPt.invSqrtOmega,
    ).toBeCloseTo(expectedRealAsymptoteIntercept, 5);
    expect(
      ultraLowFreqPt.zImagNegOhm - sigmaW * ultraLowFreqPt.invSqrtOmega,
    ).toBeCloseTo(0.0, 5);
  });

  it("evaluates finite-length transmissive (tanh) and finite-space reflective (coth) Warburg diffusion limits", () => {
    const rsOhm = 5.0;
    const rctOhm = 25.0;
    const cpeQ = 2.0e-5;
    const sigmaW = 30.0;
    const tauSec = 4.0; // R_d = sqrt(2) * σ_W * sqrt(τ_d) = sqrt(2) * 30 * 2 = 84.8528137 Ohm
    const rdOhm = Math.SQRT2 * sigmaW * Math.sqrt(tauSec);

    // High frequency (100 kHz, ω*τ >> 1): both finite Warburg models match semi-infinite Warburg
    const semiHigh = evaluateEisCpeWarburgPoint(1e5, {
      rsOhm,
      rctOhm,
      cpeQ,
      cpeExponentN: 0.92,
      sigmaWarburgOhmPerSqrtSec: sigmaW,
      warburgType: "semi_infinite",
    });
    const transHigh = evaluateEisCpeWarburgPoint(1e5, {
      rsOhm,
      rctOhm,
      cpeQ,
      cpeExponentN: 0.92,
      sigmaWarburgOhmPerSqrtSec: sigmaW,
      warburgType: "finite_transmissive",
      warburgTimeConstantSec: tauSec,
    });
    const reflHigh = evaluateEisCpeWarburgPoint(1e5, {
      rsOhm,
      rctOhm,
      cpeQ,
      cpeExponentN: 0.92,
      sigmaWarburgOhmPerSqrtSec: sigmaW,
      warburgType: "finite_reflective",
      warburgTimeConstantSec: tauSec,
    });
    expect(transHigh.zRealOhm).toBeCloseTo(semiHigh.zRealOhm, 11);
    expect(reflHigh.zRealOhm).toBeCloseTo(semiHigh.zRealOhm, 11);

    // Low frequency (1e-6 Hz, ω*τ << 1):
    // 1) Transmissive Nernst layer converges to pure real DC limit R_s + R_ct + R_d
    const transSpec = evaluateEisCpeWarburgSpectrum([1e-6], {
      rsOhm,
      rctOhm,
      cpeQ,
      cpeExponentN: 1.0,
      sigmaWarburgOhmPerSqrtSec: sigmaW,
      warburgType: "finite_transmissive",
      warburgTimeConstantSec: tauSec,
    });
    expect(transSpec.dcLimitRealOhm).toBeCloseTo(rsOhm + rctOhm + rdOhm, 9);
    expect(transSpec.points[0].zRealOhm).toBeCloseTo(rsOhm + rctOhm + rdOhm, 5);
    expect(transSpec.points[0].zImagNegOhm).toBeLessThan(1e-2);

    // 2) Reflective thin-film intercalation:
    //    Standalone Warburg Re(Z_W) -> R_d / 3, and total parallel Re(Z) includes exact capacitive divider
    //    (C_int / (C_int + C_dl))^2 where C_int = τ_d / R_d.
    const reflLow = evaluateEisCpeWarburgPoint(1e-5, {
      rsOhm,
      rctOhm,
      cpeQ,
      cpeExponentN: 1.0,
      sigmaWarburgOhmPerSqrtSec: sigmaW,
      warburgType: "finite_reflective",
      warburgTimeConstantSec: tauSec,
    });
    const cIntercalation = tauSec / rdOhm;
    const capacitiveDividerSq = Math.pow(
      cIntercalation / (cIntercalation + cpeQ),
      2,
    );
    expect(reflLow.warburgRealOhm).toBeCloseTo(rdOhm / 3, 6);
    expect(reflLow.zRealOhm).toBeCloseTo(
      rsOhm + (rctOhm + rdOhm / 3) * capacitiveDividerSq,
      6,
    );
    expect(reflLow.zImagNegOhm).toBeGreaterThan(1e5);
  });

  it("extracts Warburg coefficient sigma_W from Z' vs omega^(-1/2) and recovers exact Li+ ion diffusivity D_ion", () => {
    const trueDIonCm2PerSec = 3.6e-12; // Solid-state Li+ chemical diffusivity in cathode (cm^2 s^-1)
    const areaCm2 = 1.13; // 12 mm coin-cell cathode disk
    const liConcMolPerCm3 = 0.0228; // e.g., layered oxide active Li concentration (mol cm^-3)
    const temperatureK = 298.15;
    const zValence = 1;
    const particleRadiusCm = 5.0e-4; // 5 µm secondary particle

    const trueSigmaW =
      (GAS_CONSTANT_J_PER_MOL_K * temperatureK) /
      (Math.SQRT2 *
        areaCm2 *
        zValence *
        zValence *
        FARADAY_CONSTANT_C_PER_MOL *
        FARADAY_CONSTANT_C_PER_MOL *
        liConcMolPerCm3 *
        Math.sqrt(trueDIonCm2PerSec));

    const zRealOffset = 68.5;
    const lowFreqsHz = [0.005, 0.01, 0.02, 0.04, 0.08, 0.15];
    const tailPoints: WarburgImpedancePoint[] = lowFreqsHz.map((f) => {
      const invSqrtOmega = 1 / Math.sqrt(2 * Math.PI * f);
      return {
        frequencyHz: f,
        zRealOhm: zRealOffset + trueSigmaW * invSqrtOmega,
        zImagNegOhm: 2.0 + trueSigmaW * invSqrtOmega,
      };
    });

    const extracted = extractWarburgIonDiffusivity({
      points: tailPoints,
      electrodeAreaCm2: areaCm2,
      concentrationMolPerCm3: liConcMolPerCm3,
      electronsTransferred: zValence,
      temperatureK,
      diffusionLengthCm: particleRadiusCm,
    });

    expect(extracted.sigmaWarburgOhmPerSqrtSec).toBeCloseTo(trueSigmaW, 9);
    expect(extracted.zRealInterceptOhm).toBeCloseTo(zRealOffset, 9);
    expect(extracted.zRealRSquared).toBeCloseTo(1.0, 12);
    expect(extracted.realToImagSlopeRatio).toBeCloseTo(1.0, 10);
    expect(extracted.nyquistTailAngleDeg).toBeCloseTo(45.0, 10);
    expect(extracted.isIdeal45DegWarburgTail).toBe(true);
    expect(extracted.diffusionModelUsed).toBe("single_concentration");
    expect(extracted.dIonCm2PerSec).toBeCloseTo(trueDIonCm2PerSec, 20);
    expect(extracted.dIonM2PerSec).toBeCloseTo(trueDIonCm2PerSec * 1e-4, 24);
    expect(extracted.characteristicDiffusionTimeSec).toBeCloseTo(
      (particleRadiusCm * particleRadiusCm) / trueDIonCm2PerSec,
      4,
    );
  });

  it("verifies Ho-Raistrick-Huggins solid-state titration D_ion equivalence and soluble redox-couple diffusivity", () => {
    const sigmaW = 48.0;
    const areaCm2 = 0.785;
    const molarVolumeCm3PerMol = 29.2; // cm^3 mol^-1 host lattice
    const xStoich = 0.5;
    // Ideal dilute solid-solution Nernst slope: |dE/dx| = R*T / (z * F * x), with C = x / V_m
    const idealNernstSlopeV =
      (GAS_CONSTANT_J_PER_MOL_K * STANDARD_TEMPERATURE_K) /
      (FARADAY_CONSTANT_C_PER_MOL * xStoich);

    const huggins = computeIonDiffusivityFromWarburg({
      sigmaWarburgOhmPerSqrtSec: sigmaW,
      electrodeAreaCm2: areaCm2,
      molarVolumeCm3PerMol,
      dEdxVolts: -idealNernstSlopeV, // negative dE/dx slope in intercalation cathode
    });
    const nernstConc = computeIonDiffusivityFromWarburg({
      sigmaWarburgOhmPerSqrtSec: sigmaW,
      electrodeAreaCm2: areaCm2,
      concentrationMolPerCm3: xStoich / molarVolumeCm3PerMol,
    });

    expect(huggins.diffusionModel).toBe("solid_intercalation_huggins");
    expect(nernstConc.diffusionModel).toBe("single_concentration");
    expect(huggins.dIonCm2PerSec).toBeCloseTo(nernstConc.dIonCm2PerSec, 20);

    // Equimolar 5.0 mM [Fe(CN)6]^(3-/4-) soluble redox couple on 0.0707 cm^2 glassy carbon disk
    const targetSolutionD = 7.2e-6; // cm^2 s^-1
    const cMolar = 5.0e-3; // 5 mM = 5e-6 mol cm^-3
    const cMolPerCm3 = cMolar * 1e-3;
    const gcAreaCm2 = 0.0707;
    // Note: 1/C_O + 1/C_R = 2 / C_0
    const redoxSigmaW =
      (GAS_CONSTANT_J_PER_MOL_K * STANDARD_TEMPERATURE_K * (2 / cMolPerCm3)) /
      (FARADAY_CONSTANT_C_PER_MOL *
        FARADAY_CONSTANT_C_PER_MOL *
        gcAreaCm2 *
        Math.sqrt(2 * targetSolutionD));

    const redoxResult = computeIonDiffusivityFromWarburg({
      sigmaWarburgOhmPerSqrtSec: redoxSigmaW,
      electrodeAreaCm2: gcAreaCm2,
      oxidizedConcentrationMolPerL: cMolar,
      reducedConcentrationMolPerL: cMolar,
    });
    expect(redoxResult.diffusionModel).toBe("redox_couple");
    expect(redoxResult.dIonCm2PerSec).toBeCloseTo(targetSolutionD, 14);
  });

  it("automatically isolates the low-frequency Warburg tail from a broadband semicircle+Warburg EIS spectrum", () => {
    const trueSigmaW = 42.0;
    // 41 logarithmically spaced frequencies from 1 mHz to 100 kHz
    const frequenciesHz = Array.from({ length: 41 }, (_, idx) =>
      Math.pow(10, -3 + (idx * 8) / 40),
    );

    const broadband = evaluateEisCpeWarburgSpectrum(frequenciesHz, {
      rsOhm: 10.0,
      rctOhm: 95.0,
      cpeQ: 3.5e-5,
      cpeExponentN: 0.88,
      sigmaWarburgOhmPerSqrtSec: trueSigmaW,
    });

    const autoExtracted = extractWarburgIonDiffusivity({
      points: broadband.points,
      tailSelection: "auto_low_freq",
      electrodeAreaCm2: 1.0,
      concentrationMolPerL: 1.0, // 1.0 M electrolyte
    });

    // Rejects high-frequency semicircle points while isolating low-frequency diffusive tail
    expect(autoExtracted.selectedPointCount).toBeGreaterThanOrEqual(4);
    expect(autoExtracted.selectedPointCount).toBeLessThan(20);
    expect(autoExtracted.frequencyWindowHz[1]).toBeLessThan(2.0);
    expect(
      Math.abs(autoExtracted.sigmaWarburgOhmPerSqrtSec - trueSigmaW) / trueSigmaW,
    ).toBeLessThan(0.01);
    expect(autoExtracted.zRealRSquared).toBeGreaterThan(0.9999);
    expect(autoExtracted.isIdeal45DegWarburgTail).toBe(true);
  });

  it("recovers exact 5-parameter (Rs, Rct, Q, n, sigma_W) and Brug C_eff via CNLS Levenberg-Marquardt", () => {
    const trueParams = {
      rsOhm: 7.25,
      rctOhm: 68.0,
      cpeQ: 8.5e-5,
      cpeExponentN: 0.82,
      sigmaWarburgOhmPerSqrtSec: 28.5,
      electrodeAreaCm2: 0.5,
    };

    const frequenciesHz = Array.from({ length: 33 }, (_, i) =>
      Math.pow(10, -2 + (i * 7) / 32),
    );
    const forward = evaluateEisCpeWarburgSpectrum(frequenciesHz, trueParams);

    // Pass signed negative zImagOhm convention to also test signed-imaginary ingestion
    const measuredInput = forward.points.map((pt) => ({
      frequencyHz: pt.frequencyHz,
      zRealOhm: pt.zRealOhm,
      zImagOhm: pt.zImagOhm,
    }));

    const fit = fitEisCpeWarburgCircuit({
      points: measuredInput,
      electrodeAreaCm2: trueParams.electrodeAreaCm2,
    });

    expect(fit.converged).toBe(true);
    expect(fit.rsOhm).toBeCloseTo(trueParams.rsOhm, 7);
    expect(fit.rctOhm).toBeCloseTo(trueParams.rctOhm, 6);
    expect(fit.cpeQ).toBeCloseTo(trueParams.cpeQ, 9);
    expect(fit.cpeExponentN).toBeCloseTo(trueParams.cpeExponentN, 7);
    expect(fit.sigmaWarburgOhmPerSqrtSec).toBeCloseTo(
      trueParams.sigmaWarburgOhmPerSqrtSec,
      6,
    );
    expect(fit.brugCapacitance?.cEffBrugFarad).toBeCloseTo(
      forward.brugCapacitance!.cEffBrugFarad,
      10,
    );
    expect(fit.rmseOhm).toBeLessThan(1e-9);
    expect(fit.rSquaredComplex).toBeCloseTo(1.0, 12);
  });

  it("fits noisy overlapping Warburg battery spectra and 4-parameter depressed-CPE electrocatalyst arcs", () => {
    // 1) Noisy battery cathode EIS with fast charge transfer overlapping strong Warburg diffusion
    const batteryTrue = {
      rsOhm: 4.2,
      rctOhm: 22.0,
      cpeQ: 3.0e-4,
      cpeExponentN: 0.78,
      sigmaWarburgOhmPerSqrtSec: 55.0,
    };
    const freqs = Array.from({ length: 36 }, (_, i) =>
      Math.pow(10, -2 + (i * 7) / 35),
    );
    const clean = evaluateEisCpeWarburgSpectrum(freqs, batteryTrue);
    const noisyPoints = clean.points.map((pt, idx) => ({
      frequencyHz: pt.frequencyHz,
      zRealOhm: pt.zRealOhm + 0.12 * Math.sin(idx * 1.7),
      zImagNegOhm: Math.max(1e-4, pt.zImagNegOhm + 0.12 * Math.cos(idx * 2.1)),
    }));

    const noisyFit = fitEisCpeWarburgCircuit(noisyPoints);
    expect(noisyFit.converged).toBe(true);
    expect(Math.abs(noisyFit.rsOhm - batteryTrue.rsOhm)).toBeLessThan(0.2);
    expect(Math.abs(noisyFit.rctOhm - batteryTrue.rctOhm)).toBeLessThan(0.8);
    expect(Math.abs(noisyFit.cpeExponentN - batteryTrue.cpeExponentN)).toBeLessThan(
      0.02,
    );
    expect(
      Math.abs(
        noisyFit.sigmaWarburgOhmPerSqrtSec - batteryTrue.sigmaWarburgOhmPerSqrtSec,
      ),
    ).toBeLessThan(0.5);
    expect(noisyFit.rmseOhm).toBeLessThan(0.25);

    // 2) 4-parameter depressed ZARC electrocatalyst fit (includeWarburg: false)
    const zarcClean = evaluateEisCpeWarburgSpectrum(
      Array.from({ length: 21 }, (_, i) => Math.pow(10, -1 + (i * 6) / 20)),
      {
        rsOhm: 6.0,
        rctOhm: 45.0,
        cpeQ: 1.2e-3,
        cpeExponentN: 0.86,
        sigmaWarburgOhmPerSqrtSec: 0,
      },
    );
    const zarcFit = fitEisCpeWarburgCircuit({
      points: zarcClean.points,
      includeWarburg: false,
    });
    expect(zarcFit.converged).toBe(true);
    expect(zarcFit.sigmaWarburgOhmPerSqrtSec).toBe(0);
    expect(zarcFit.rsOhm).toBeCloseTo(6.0, 7);
    expect(zarcFit.rctOhm).toBeCloseTo(45.0, 6);
    expect(zarcFit.cpeQ).toBeCloseTo(1.2e-3, 8);
    expect(zarcFit.cpeExponentN).toBeCloseTo(0.86, 7);
  });

  it("enforces strict validation guardrails on non-physical EIS and Brug inputs", () => {
    // Brug C_eff requires rsOhm > 0 when n < 1
    expect(() =>
      computeBrugEffectiveCapacitance({
        cpeQ: 1e-4,
        cpeExponentN: 0.85,
        rsOhm: 0,
        rctOhm: 50,
      }),
    ).toThrow(/strictly positive rsOhm/i);

    // CPE exponent n must lie in (0, 1]
    expect(() =>
      computeBrugEffectiveCapacitance({
        cpeQ: 1e-4,
        cpeExponentN: 1.05,
        rsOhm: 10,
        rctOhm: 50,
      }),
    ).toThrow(/\(0, 1\]/);

    // Finite Warburg requires warburgTimeConstantSec > 0
    expect(() =>
      evaluateEisCpeWarburgPoint(10, {
        rsOhm: 5,
        rctOhm: 20,
        cpeQ: 1e-4,
        cpeExponentN: 0.9,
        sigmaWarburgOhmPerSqrtSec: 15,
        warburgType: "finite_transmissive",
      }),
    ).toThrow(/warburgTimeConstantSec/i);

    // Non-diffusive decreasing Z' vs omega^(-1/2) rejected in Warburg extraction
    expect(() =>
      extractWarburgIonDiffusivity({
        points: [
          { frequencyHz: 0.01, zRealOhm: 20 },
          { frequencyHz: 0.1, zRealOhm: 45 },
          { frequencyHz: 1.0, zRealOhm: 80 },
        ],
      }),
    ).toThrow(/strictly positive/i);

    // Insufficient points for 5-parameter CNLS fit
    expect(() =>
      fitEisCpeWarburgCircuit([
        { frequencyHz: 1, zRealOhm: 50, zImagNegOhm: 12 },
        { frequencyHz: 10, zRealOhm: 30, zImagNegOhm: 18 },
        { frequencyHz: 100, zRealOhm: 12, zImagNegOhm: 4 },
      ]),
    ).toThrow(/at least 4/i);
  });
});
