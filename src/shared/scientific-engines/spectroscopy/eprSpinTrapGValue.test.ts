import { describe, expect, it } from "vitest";
import {
  BOHR_MAGNETON_J_PER_T,
  FREE_ELECTRON_G,
  PLANCK_H_J_S,
  analyzeAnisotropicGTensor,
  analyzeSingleLineCwEprSpectrum,
  classifyMicrowaveBand,
  classifyParamagneticGValue,
  computeEprGFactor,
  computeResonantFieldMt,
  convertHyperfineMtToMhz,
  matchSpinTrapHyperfine,
  simulateFirstDerivativeEprSpectrum,
} from "./eprSpinTrapGValue.js";

describe("eprSpinTrapGValue spectroscopy engine", () => {
  it("1. computes exact CODATA Zeeman g = (h * nu_GHz * 1e9) / (mu_B * B_mT * 1e-3) across mT/G/T units, inverse field round-trip, and DPPH marker calibration", () => {
    const nuGHz = 9.805;
    const fieldMt = 349.748;
    const expectedG =
      (PLANCK_H_J_S * nuGHz * 1e9) / (BOHR_MAGNETON_J_PER_T * fieldMt * 1e-3);

    const resMt = computeEprGFactor({ frequencyGHz: nuGHz, field: fieldMt, fieldUnit: "mT" });
    const resGauss = computeEprGFactor({
      frequencyGHz: nuGHz,
      field: fieldMt * 10,
      fieldUnit: "G",
    });
    const resTesla = computeEprGFactor({
      frequencyGHz: nuGHz,
      field: fieldMt * 1e-3,
      fieldUnit: "T",
    });

    expect(resMt.g).toBeCloseTo(expectedG, 12);
    expect(resMt.g).toBeCloseTo(2.003, 4);
    expect(resGauss.g).toBeCloseTo(resMt.g, 12);
    expect(resTesla.g).toBeCloseTo(resMt.g, 12);
    expect(resMt.microwaveBand).toBe("X-band");
    expect(classifyMicrowaveBand(34.0)).toBe("Q-band");
    expect(classifyMicrowaveBand(94.2)).toBe("W-band");

    // Exact inverse resonant field round-trip
    const roundTripFieldMt = computeResonantFieldMt(nuGHz, resMt.g);
    expect(roundTripFieldMt).toBeCloseTo(fieldMt, 11);

    // Internal DPPH standard calibration (g_DPPH = 2.0036): g_sample = g_DPPH * (B_DPPH / B_sample)
    const dpphFieldMt = 349.65;
    const sampleFieldMt = 349.7547;
    const calibrated = computeEprGFactor({
      frequencyGHz: 9.8, // nominal uncalibrated bridge readout
      field: sampleFieldMt,
      fieldUnit: "mT",
      referenceStandard: {
        referenceG: 2.0036,
        referenceField: dpphFieldMt,
        referenceFieldUnit: "mT",
      },
    });
    expect(calibrated.g).toBeCloseTo(2.0036 * (dpphFieldMt / sampleFieldMt), 11);
    expect(calibrated.classification.species).toBe("O-vacancy");
  });

  it("2. classifies O-vacancy (~2.003), Ti3+ (3d1, g < g_e), O2.- (π_g*3), and Cu2+ (3d9, large Δg > 0) with physically consistent spin-orbit shifts", () => {
    const nuGHz = 9.45;

    // 1) Oxygen vacancy V_O• at g = 2.0030
    const bOvac = computeResonantFieldMt(nuGHz, 2.003);
    const ovac = computeEprGFactor({ frequencyGHz: nuGHz, field: bOvac });
    expect(ovac.classification.species).toBe("O-vacancy");
    expect(ovac.deltaG).toBeCloseTo(2.003 - FREE_ELECTRON_G, 10);
    expect(ovac.classification.spinOrbitRegime).toBe("trapped-electron / free-radical (Δg ≈ 0)");

    // 2) Lattice/surface Ti3+ (3d1) at g = 1.972
    const bTi3 = computeResonantFieldMt(nuGHz, 1.972);
    const ti3 = computeEprGFactor({ frequencyGHz: nuGHz, field: bTi3 });
    expect(ti3.classification.species).toBe("Ti3+");
    expect(ti3.deltaG).toBeLessThan(0);
    expect(ti3.classification.spinOrbitRegime).toBe("less-than-half-filled-d-shell (Δg < 0)");

    // 3) Surface-adsorbed superoxide O2.- at g_zz = 2.024 (TiO2) and g_yy = 2.009
    const o2zz = classifyParamagneticGValue(2.024);
    const o2yy = classifyParamagneticGValue(2.009);
    expect(o2zz.species).toBe("O2.-");
    expect(o2yy.species).toBe("O2.-");
    expect(o2zz.deltaG).toBeGreaterThan(0);

    // 4) Jahn-Teller Cu2+ (3d9) at g_iso = 2.145 and g_parallel = 2.275
    const cuIso = classifyParamagneticGValue(2.145);
    const cuPar = classifyParamagneticGValue(2.275);
    expect(cuIso.species).toBe("Cu2+");
    expect(cuPar.species).toBe("Cu2+");
    expect(cuIso.spinOrbitRegime).toBe("more-than-half-filled-d-shell (large Δg > 0)");
  });

  it("3. analyzes anisotropic axial Cu2+ Jahn-Teller and orthorhombic Känzig-Cohen O2.- powder g-tensors", () => {
    // Elongated octahedral Cu2+: g_parallel = 2.268 > g_perp = 2.061 > g_e
    const cuTensor = analyzeAnisotropicGTensor({
      gParallel: 2.268,
      gPerpendicular: 2.061,
    });
    expect(cuTensor.species).toBe("Cu2+");
    expect(cuTensor.symmetry).toBe("axial");
    expect(cuTensor.gIso).toBeCloseTo((2.268 + 2 * 2.061) / 3, 10);
    expect(cuTensor.cu2JahnTeller).toBeDefined();
    expect(cuTensor.cu2JahnTeller!.groundStateOrbital).toBe(
      "d_x2-y2 (elongated octahedral / square-planar)",
    );
    const expectedHathawayG = (2.268 - FREE_ELECTRON_G) / (2.061 - FREE_ELECTRON_G);
    expect(cuTensor.cu2JahnTeller!.hathawayGParameter).toBeCloseTo(expectedHathawayG, 8);
    expect(cuTensor.cu2JahnTeller!.negligibleExchangeCoupling).toBe(true); // G ≈ 4.53 > 4

    // Orthorhombic O2.- adsorbed on Ti4+ (TiO2): gx = 2.003, gy = 2.009, gz = 2.024
    const o2TiO2 = analyzeAnisotropicGTensor({ gx: 2.003, gy: 2.009, gz: 2.024 });
    expect(o2TiO2.species).toBe("O2.-");
    expect(o2TiO2.symmetry).toBe("orthorhombic");
    expect(o2TiO2.superoxideKanzigCohen).toBeDefined();
    expect(o2TiO2.superoxideKanzigCohen!.inferredSurfaceCationSite).toBe(
      "M4+ (e.g. Ti4+, Ce4+, Sn4+)",
    );
    expect(o2TiO2.superoxideKanzigCohen!.crystalFieldSplittingCm1).toBeCloseTo(
      (2 * 135) / (2.024 - FREE_ELECTRON_G),
      6,
    );

    // Orthorhombic O2.- adsorbed on divalent Mg2+/Zn2+ oxide (g_zz = 2.054): smaller Δ, M2+ site!
    const o2ZnO = analyzeAnisotropicGTensor({ gx: 2.0023, gy: 2.009, gz: 2.054 });
    expect(o2ZnO.species).toBe("O2.-");
    expect(o2ZnO.superoxideKanzigCohen!.inferredSurfaceCationSite).toBe(
      "M2+ (e.g. Zn2+, Mg2+, Ca2+)",
    );
    expect(o2ZnO.superoxideKanzigCohen!.crystalFieldSplittingEv).toBeLessThan(
      o2TiO2.superoxideKanzigCohen!.crystalFieldSplittingEv,
    );
  });

  it("4. matches DMPO-OH hyperfine constants in Gauss (14.9 G, 14.9 G) and mT (1.49 mT, 1.49 mT) with 4-line 1:2:2:1 quartet coalescence", () => {
    const matchGauss = matchSpinTrapHyperfine({ aN: 14.9, aH: 14.9, unit: "G" });
    expect(matchGauss.matchedAdduct).toBe("DMPO-OH");
    expect(matchGauss.isConfidentMatch).toBe(true);
    expect(matchGauss.bestCandidate.trappedSpecies).toBe("•OH");
    expect(matchGauss.aNMt).toBeCloseTo(1.49, 10);
    expect(matchGauss.aHMt).toBeCloseTo(1.49, 10);
    expect(matchGauss.aHToANRatio).toBeCloseTo(1.0, 10);
    expect(matchGauss.stickPattern.lineCount).toBe(4);
    expect(matchGauss.stickPattern.intensityRatioPattern).toBe("1:2:2:1");
    expect(matchGauss.stickPattern.totalSpanGauss).toBeCloseTo(44.7, 8);

    // Auto-detected mT input with realistic slight experimental variance (1.48 mT, 1.50 mT)
    const matchMt = matchSpinTrapHyperfine({ aN: 1.48, aH: 1.5 });
    expect(matchMt.resolvedUnit).toBe("mT");
    expect(matchMt.matchedAdduct).toBe("DMPO-OH");
    expect(matchMt.stickPattern.lineCount).toBe(4);
    expect(matchMt.stickPattern.intensityRatioPattern).toBe("1:2:2:1");
  });

  it("5. matches DMPO-OOH/O2.- hyperfine constants in MeOH/H2O (14.2 G, 11.4 G) and DMSO (1.29 mT, 1.04 mT), including 12-line γ-H splitting", () => {
    // Primary 2-coupling match in MeOH (without γ-H resolved)
    const meoh6 = matchSpinTrapHyperfine({ aN: 14.15, aH: 11.35, unit: "G" });
    expect(meoh6.matchedAdduct).toBe("DMPO-OOH/O2.-");
    expect(meoh6.bestCandidate.trappedSpecies).toBe("O2•- / •OOH");
    expect(meoh6.aHToANRatio).toBeCloseTo(11.35 / 14.15, 8);
    expect(meoh6.stickPattern.lineCount).toBe(6);
    expect(meoh6.stickPattern.intensityRatioPattern).toBe("1:1:1:1:1:1");

    // High-resolution 12-line match with secondary a_H^γ = 1.25 G
    const meoh12 = matchSpinTrapHyperfine({
      aN: 14.2,
      aH: 11.4,
      aHGamma: 1.25,
      unit: "G",
    });
    expect(meoh12.matchedAdduct).toBe("DMPO-OOH/O2.-");
    expect(meoh12.stickPattern.lineCount).toBe(12);
    expect(meoh12.stickPattern.totalSpanGauss).toBeCloseTo(2 * 14.2 + 11.4 + 1.25, 8);

    // Aprotic DMSO superoxide match in mT
    const dmso = matchSpinTrapHyperfine({ aN: 1.29, aH: 1.04, unit: "mT" });
    expect(dmso.matchedAdduct).toBe("DMPO-OOH/O2.-");
    expect(dmso.bestCandidate.variantId).toBe("DMPO-O2.-_DMSO");
  });

  it("6. matches DMPO-CH3 carbon-centered radical fingerprint (a_N = 16.4 G, a_H = 23.4 G) with 6-line 1:1:1:1:1:1 sextet and exact MHz conversion", () => {
    const ch3Aq = matchSpinTrapHyperfine({
      aN: 16.4,
      aH: 23.4,
      unit: "G",
      gValue: 2.0055,
    });
    expect(ch3Aq.matchedAdduct).toBe("DMPO-CH3");
    expect(ch3Aq.bestCandidate.trappedSpecies).toBe("•CH3");
    expect(ch3Aq.aHToANRatio).toBeGreaterThan(1.4);
    expect(ch3Aq.stickPattern.lineCount).toBe(6);
    expect(ch3Aq.stickPattern.intensityRatioPattern).toBe("1:1:1:1:1:1");
    expect(ch3Aq.stickPattern.totalSpanMt).toBeCloseTo((2 * 16.4 + 23.4) / 10, 8);
    expect(ch3Aq.aNMhz).toBeCloseTo(convertHyperfineMtToMhz(1.64, 2.0055), 10);

    // Organic solvent variant in mT
    const ch3Org = matchSpinTrapHyperfine({ aN: 1.49, aH: 2.16, unit: "mT" });
    expect(ch3Org.matchedAdduct).toBe("DMPO-CH3");
    expect(ch3Org.bestCandidate.variantId).toBe("DMPO-CH3_organic");
  });

  it("7. matches TEMP-1O2 singlet-oxygen TEMPO adduct (a_N ≈ 16.9–17.2 G, a_H = 0) in Gauss and mT with 3-line 1:1:1 triplet", () => {
    const tempAq = matchSpinTrapHyperfine({ aN: 16.95, aH: 0, unit: "G" });
    expect(tempAq.matchedAdduct).toBe("TEMP-1O2");
    expect(tempAq.bestCandidate.spinTrapReagent).toBe("TEMP");
    expect(tempAq.bestCandidate.trappedSpecies).toBe("1O2");
    expect(tempAq.aHToANRatio).toBe(0);
    expect(tempAq.stickPattern.lineCount).toBe(3);
    expect(tempAq.stickPattern.intensityRatioPattern).toBe("1:1:1");
    expect(tempAq.stickPattern.totalSpanGauss).toBeCloseTo(33.9, 8);

    // Auto-detected mT input in organic solvent (1.60 mT, 0 mT)
    const tempOrgMt = matchSpinTrapHyperfine({ aN: 1.6, aH: 0 });
    expect(tempOrgMt.resolvedUnit).toBe("mT");
    expect(tempOrgMt.matchedAdduct).toBe("TEMP-1O2");
    expect(tempOrgMt.stickPattern.lineCount).toBe(3);
  });

  it("8. flags direct non-radical DMPOX oxidation artifact (7.2 G, 4.1 G) and rejects out-of-tolerance unknown hyperfine pairs", () => {
    const dmpox = matchSpinTrapHyperfine({ aN: 7.2, aH: 4.1, unit: "G" });
    expect(dmpox.matchedAdduct).toBe("DMPOX");
    expect(dmpox.isConfidentMatch).toBe(true);
    // 14N triplet (3) split by 2 equivalent protons (1:2:1) -> 9 raw sticks (7 lines when 2a_H ≈ a_N, 9 distinct at 7.2 & 4.1 G)
    expect(dmpox.stickPattern.lines.reduce((acc, l) => acc + l.relativeIntensity, 0)).toBe(12);

    const unknown = matchSpinTrapHyperfine({
      aN: 29.5,
      aH: 34.0,
      unit: "G",
      toleranceGauss: 2.0,
    });
    expect(unknown.isConfidentMatch).toBe(false);
    expect(unknown.matchedAdduct).toBeNull();
  });

  it("9. simulates first-derivative CW-EPR spectra and recovers exact zero-crossing B0, ΔB_pp linewidth, Dyson A/B = 1, and O-vacancy g-factor", () => {
    const targetG = 2.0031;
    const nuGHz = 9.82;
    const targetLinewidthMt = 0.24;

    const sim = simulateFirstDerivativeEprSpectrum({
      g: targetG,
      frequencyGHz: nuGHz,
      linewidthMt: targetLinewidthMt,
      lineShape: "lorentzian",
      numPoints: 1201,
    });

    const analyzed = analyzeSingleLineCwEprSpectrum(sim.fieldMt, sim.dYdB, nuGHz);

    expect(analyzed.zeroCrossingFieldMt).toBeCloseTo(sim.centerFieldMt, 6);
    expect(analyzed.peakToPeakLinewidthMt).toBeCloseTo(targetLinewidthMt, 3);
    expect(analyzed.peakToPeakAmplitude).toBeCloseTo(2.0, 3);
    expect(analyzed.dysonAsymmetryRatio).toBeCloseTo(1.0, 4);
    expect(analyzed.doubleIntegralArea).toBeGreaterThan(0);
    expect(analyzed.gFactorResult.g).toBeCloseTo(targetG, 5);
    expect(analyzed.gFactorResult.classification.species).toBe("O-vacancy");

    // Also verify 4-line DMPO-OH simulated derivative spectrum exhibits 1:2:2:1 peak amplitudes
    const simDmpoOh = simulateFirstDerivativeEprSpectrum({
      g: 2.0057,
      frequencyGHz: 9.8,
      linewidthMt: 0.1,
      lineShape: "gaussian",
      aNMt: 1.49,
      aHMt: 1.49,
      numPoints: 2001,
    });
    const maxDerivative = Math.max(...simDmpoOh.dYdB);
    // Inner coalesced double-weight peaks reach ~2.0, outer weight-1 peaks reach ~1.0
    expect(maxDerivative).toBeCloseTo(2.0, 2);
  });
});
