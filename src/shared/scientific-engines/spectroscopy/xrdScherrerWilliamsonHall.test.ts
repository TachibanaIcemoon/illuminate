import { describe, expect, it } from "vitest";
import {
  CO_KA_WAVELENGTH_ANGSTROM,
  computeBraggDSpacing,
  computeScherrerCrystalliteSize,
  CU_KA_WAVELENGTH_ANGSTROM,
  DEFAULT_SCHERRER_SHAPE_FACTOR_K,
  evaluateCagliotiInstrumentalFwhmDeg,
  fitWilliamsonHall,
  MO_KA_WAVELENGTH_ANGSTROM,
  predictBraggTwoThetaDeg,
  refineCubicLatticeParameter,
  refineHexagonalLatticeParameters,
  refineLatticeParameters,
  resolveXrdWavelengthAngstrom,
  subtractInstrumentalBroadening,
} from "./xrdScherrerWilliamsonHall.js";

describe("xrdScherrerWilliamsonHall powder XRD analytical engine", () => {
  it("computes consistent Bragg d-spacing across Cu Ka (1.5406 Å), Mo Ka, and Co Ka and enforces the Ewald sphere limit", () => {
    expect(resolveXrdWavelengthAngstrom()).toBe(1.5406);
    expect(resolveXrdWavelengthAngstrom("Cu Ka")).toBe(CU_KA_WAVELENGTH_ANGSTROM);
    expect(resolveXrdWavelengthAngstrom("Mo Ka")).toBe(MO_KA_WAVELENGTH_ANGSTROM);
    expect(resolveXrdWavelengthAngstrom("Co Kα")).toBe(CO_KA_WAVELENGTH_ANGSTROM);

    // NIST SRM 640f Si(111): a = 5.431195 Å -> d_111 = a / sqrt(3) = 3.1356999 Å
    const trueDSi111 = 5.431195 / Math.sqrt(3);
    const twoThetaCu = predictBraggTwoThetaDeg(trueDSi111, "Cu_Ka");
    const twoThetaMo = predictBraggTwoThetaDeg(trueDSi111, "Mo_Ka");
    const twoThetaCo = predictBraggTwoThetaDeg(trueDSi111, "Co_Ka");

    // Longer X-ray wavelength shifts Si(111) monotonically to higher 2θ
    expect(twoThetaMo).toBeLessThan(twoThetaCu);
    expect(twoThetaCu).toBeLessThan(twoThetaCo);
    const expectedSi111Cu = (2 * Math.asin(1.5406 / (2 * trueDSi111)) * 180) / Math.PI;
    expect(twoThetaCu).toBeCloseTo(expectedSi111Cu, 12);
    expect(twoThetaCu).toBeCloseTo(28.4411, 4);

    const braggCu = computeBraggDSpacing({ twoThetaDeg: twoThetaCu, anode: "Cu_Ka" });
    const braggMo = computeBraggDSpacing({ twoThetaDeg: twoThetaMo, anode: "Mo_Ka" });
    const braggCo = computeBraggDSpacing({ twoThetaDeg: twoThetaCo, anode: "Co_Ka" });

    expect(braggCu.dSpacingAngstrom).toBeCloseTo(trueDSi111, 12);
    expect(braggMo.dSpacingAngstrom).toBeCloseTo(trueDSi111, 12);
    expect(braggCo.dSpacingAngstrom).toBeCloseTo(trueDSi111, 12);
    expect(braggCu.dSpacingNm).toBeCloseTo(trueDSi111 / 10, 13);
    expect(braggCu.qPerAngstrom).toBeCloseTo((2 * Math.PI) / trueDSi111, 12);

    // High-order plane d = 0.70 Å is observable with Mo Ka (λ/2 = 0.3554 Å) but outside Cu Ka Ewald sphere (λ/2 = 0.7703 Å)
    const expectedMo070 = (2 * Math.asin(MO_KA_WAVELENGTH_ANGSTROM / (2 * 0.7)) * 180) / Math.PI;
    expect(predictBraggTwoThetaDeg(0.7, "Mo_Ka")).toBeCloseTo(expectedMo070, 12);
    expect(predictBraggTwoThetaDeg(0.7, "Mo_Ka")).toBeCloseTo(61.0167, 4);
    expect(() => predictBraggTwoThetaDeg(0.7, "Cu_Ka")).toThrow(RangeError);
  });

  it("performs exact Gaussian quadrature, Lorentzian, Halder-Wagner, and Caglioti instrumental broadening subtraction", () => {
    // 3-4-5 Pythagorean benchmark: sqrt(0.50^2 - 0.30^2) = 0.40°
    const quad = subtractInstrumentalBroadening({
      fwhmMeasuredDeg: 0.5,
      fwhmInstrumentalDeg: 0.3,
    });
    expect(quad.mode).toBe("gaussian_quadrature");
    expect(quad.fwhmIntrinsicDeg).toBeCloseTo(0.4, 12);
    expect(quad.betaRad).toBeCloseTo((0.4 * Math.PI) / 180, 14);

    const lorentz = subtractInstrumentalBroadening({
      fwhmMeasuredDeg: 0.5,
      fwhmInstrumentalDeg: 0.3,
      mode: "lorentzian_linear",
    });
    expect(lorentz.fwhmIntrinsicDeg).toBeCloseTo(0.2, 12);

    const halderWagner = subtractInstrumentalBroadening({
      fwhmMeasuredDeg: 0.5,
      fwhmInstrumentalDeg: 0.3,
      mode: "halder_wagner",
    });
    expect(halderWagner.fwhmIntrinsicDeg).toBeCloseTo(0.5 - 0.09 / 0.5, 12);

    // Caglioti diffractometer resolution polynomial: FWHM_inst^2 = U*tan^2(θ) + V*tan(θ) + W
    const caglioti = { u: 0.012, v: -0.004, w: 0.0064 };
    const instAt60 = evaluateCagliotiInstrumentalFwhmDeg(60, caglioti);
    const tan30 = Math.tan((30 * Math.PI) / 180);
    expect(instAt60).toBeCloseTo(
      Math.sqrt(0.012 * tan30 * tan30 - 0.004 * tan30 + 0.0064),
      12,
    );

    const cagliotiSub = subtractInstrumentalBroadening({
      fwhmMeasuredDeg: 0.35,
      twoThetaDeg: 60,
      caglioti,
    });
    expect(cagliotiSub.fwhmIntrinsicDeg).toBeCloseTo(
      Math.sqrt(0.35 * 0.35 - instAt60 * instAt60),
      12,
    );

    // Sample peak narrower than or equal to instrument resolution is physically unresolvable
    expect(() =>
      subtractInstrumentalBroadening({ fwhmMeasuredDeg: 0.08, fwhmInstrumentalDeg: 0.08 }),
    ).toThrow(RangeError);
    expect(() =>
      subtractInstrumentalBroadening({ fwhmMeasuredDeg: 0.06, fwhmInstrumentalDeg: 0.08 }),
    ).toThrow(RangeError);
  });

  it("evaluates Scherrer crystallite size D_nm with quadrature instrumental subtraction and shape factor K", () => {
    // Nanocrystalline CeO2(111) at 2θ = 28.55°, Cu Ka = 1.5406 Å, β_obs = 0.50°, β_inst = 0.30° -> β_corr = 0.40°
    const res = computeScherrerCrystalliteSize({
      twoThetaDeg: 28.55,
      fwhmDeg: 0.5,
      fwhmInstrumentalDeg: 0.3,
      anode: "Cu_Ka",
      hkl: [1, 1, 1],
      label: "CeO2(111)",
    });

    const thetaRad = (14.275 * Math.PI) / 180;
    const betaRad = (0.4 * Math.PI) / 180;
    const expectedDNm =
      (DEFAULT_SCHERRER_SHAPE_FACTOR_K * (CU_KA_WAVELENGTH_ANGSTROM / 10)) /
      (betaRad * Math.cos(thetaRad));

    expect(res.D_nm).toBeCloseTo(expectedDNm, 11);
    expect(res.crystalliteSizeNm).toBeCloseTo(20.4935, 3);
    expect(res.crystalliteSizeAngstrom).toBeCloseTo(10 * expectedDNm, 10);
    expect(res.dislocationDensityPerNm2).toBeCloseTo(1 / (expectedDNm * expectedDNm), 14);

    // Cubic-habit shape factor K = 0.94 scales D_nm linearly
    const cubicHabit = computeScherrerCrystalliteSize({
      twoThetaDeg: 28.55,
      fwhmMeasuredDeg: 0.5,
      fwhmInstrumentalDeg: 0.3,
      shapeFactorK: 0.94,
    });
    expect(cubicHabit.D_nm / res.D_nm).toBeCloseTo(0.94 / 0.9, 12);
  });

  it("separates microstrain epsilon and crystallite size D_nm via Williamson-Hall beta*cos(theta) vs 4*sin(theta)", () => {
    const trueSizeNm = 24.0;
    const trueEpsilon = 0.0025; // 0.25% tensile/isotropic lattice microstrain
    const instFwhmDeg = 0.075;
    const lambdaNm = CU_KA_WAVELENGTH_ANGSTROM / 10;
    const kFactor = 0.9;

    // Strained FCC CeO2 reflections: (111), (200), (220), (311), (222), (400)
    const twoThetasDeg = [28.55, 33.08, 47.48, 56.34, 59.09, 69.41];
    const syntheticPeaks = twoThetasDeg.map((twoThetaDeg) => {
      const thetaRad = (0.5 * twoThetaDeg * Math.PI) / 180;
      const betaSampleRad =
        (kFactor * lambdaNm) / (trueSizeNm * Math.cos(thetaRad)) +
        4 * trueEpsilon * Math.tan(thetaRad);
      const betaSampleDeg = (betaSampleRad * 180) / Math.PI;
      const fwhmMeasuredDeg = Math.sqrt(betaSampleDeg * betaSampleDeg + instFwhmDeg * instFwhmDeg);
      return { twoThetaDeg, fwhmMeasuredDeg };
    });

    const wh = fitWilliamsonHall(syntheticPeaks, {
      anode: "Cu_Ka",
      shapeFactorK: kFactor,
      fwhmInstrumentalDeg: instFwhmDeg,
    });

    expect(wh.degreesOfFreedom).toBe(4);
    expect(wh.microstrainEpsilon).toBeCloseTo(trueEpsilon, 12);
    expect(wh.epsilon).toBeCloseTo(trueEpsilon, 12);
    expect(wh.microstrainPercent).toBeCloseTo(0.25, 10);
    expect(wh.microstrainPpm).toBeCloseTo(2500, 7);
    expect(wh.crystalliteSizeNm).toBeCloseTo(trueSizeNm, 10);
    expect(wh.D_nm).toBeCloseTo(trueSizeNm, 10);
    expect(wh.rSquared).toBeCloseTo(1.0, 12);
    expect(wh.strainRegime).toBe("tensile_or_isotropic_microstrain");

    // Because microstrain broadens peaks proportionally to tan(θ), naive single-peak Scherrer underestimates D_nm
    expect(wh.meanScherrerSizeNm).toBeLessThan(trueSizeNm * 0.65);
    expect(wh.points[5]!.scherrerSizeNm).toBeLessThan(wh.points[0]!.scherrerSizeNm);
  });

  it("computes OLS standard errors and 95% Student-t CIs on scattered Williamson-Hall data and handles 2-peak / negative-slope regimes", () => {
    const scatteredPeaks = [
      { twoThetaDeg: 28.55, fwhmDeg: 0.42, fwhmInstrumentalDeg: 0.07 },
      { twoThetaDeg: 33.08, fwhmDeg: 0.45, fwhmInstrumentalDeg: 0.07 },
      { twoThetaDeg: 47.48, fwhmDeg: 0.51, fwhmInstrumentalDeg: 0.07 },
      { twoThetaDeg: 56.34, fwhmDeg: 0.58, fwhmInstrumentalDeg: 0.07 },
      { twoThetaDeg: 69.41, fwhmDeg: 0.66, fwhmInstrumentalDeg: 0.07 },
    ];

    const wh = fitWilliamsonHall(scatteredPeaks);
    expect(wh.degreesOfFreedom).toBe(3);
    expect(wh.tCritical95!).toBeCloseTo(3.182446305284, 10);
    expect(wh.microstrainStdErr!).toBeGreaterThan(0);
    expect(wh.crystalliteSizeStdErrNm!).toBeGreaterThan(0);
    expect(wh.microstrainCi95![0]).toBeLessThan(wh.microstrainEpsilon);
    expect(wh.microstrainCi95![1]).toBeGreaterThan(wh.microstrainEpsilon);

    // 2-peak fit has 0 degrees of freedom -> exact line with undefined confidence intervals
    const twoPeakWh = fitWilliamsonHall(scatteredPeaks.slice(0, 2));
    expect(twoPeakWh.degreesOfFreedom).toBe(0);
    expect(twoPeakWh.microstrainCi95).toBeUndefined();
    expect(twoPeakWh.crystalliteSizeStdErrNm).toBeUndefined();

    // High-angle narrower peak -> apparent negative slope (anisotropic needle/plate habit)
    const anisotropicWh = fitWilliamsonHall([
      { twoThetaDeg: 25.0, fwhmDeg: 0.55 },
      { twoThetaDeg: 50.0, fwhmDeg: 0.42 },
      { twoThetaDeg: 75.0, fwhmDeg: 0.38 },
    ]);
    expect(anisotropicWh.microstrainEpsilon).toBeLessThan(0);
    expect(anisotropicWh.strainRegime).toBe("apparent_negative_slope_anisotropic");
  });

  it("refines cubic lattice parameter 'a' via OLS and classifies FCC, diamond-cubic, and BCC Bravais extinctions", () => {
    // Fluorite CeO2 (Fm-3m, FCC): true a = 5.41134 Å
    const trueACeO2 = 5.41134;
    const ceo2Hkl: Array<[number, number, number]> = [
      [1, 1, 1],
      [2, 0, 0],
      [2, 2, 0],
      [3, 1, 1],
      [2, 2, 2],
      [4, 0, 0],
    ];
    const ceo2Reflections = ceo2Hkl.map(([h, k, l]) => {
      const d = trueACeO2 / Math.sqrt(h * h + k * k + l * l);
      return { h, k, l, twoThetaDeg: predictBraggTwoThetaDeg(d, "Cu_Ka") };
    });

    const ceo2Fit = refineCubicLatticeParameter(ceo2Reflections, { anode: "Cu_Ka" });
    expect(ceo2Fit.crystalSystem).toBe("cubic");
    expect(ceo2Fit.aAngstrom).toBeCloseTo(trueACeO2, 11);
    expect(ceo2Fit.a).toBeCloseTo(trueACeO2, 11);
    expect(ceo2Fit.unitCellVolumeAngstrom3).toBeCloseTo(Math.pow(trueACeO2, 3), 8);
    expect(ceo2Fit.rSquared).toBeCloseTo(1.0, 12);
    expect(ceo2Fit.rmseTwoThetaDeg!).toBeCloseTo(0, 11);
    // (200) and (222) are allowed in FCC ("F") but forbidden in diamond-cubic ("Fd-3m") and (111) is forbidden in BCC ("I")
    expect(ceo2Fit.compatibleCubicCenterings).toEqual(["P", "F"]);

    // Diamond-cubic Si reflections: (111), (2,-2,0), (311), (400) -> compatible with Fd-3m!
    const siFit = refineCubicLatticeParameter([
      { h: 1, k: 1, l: 1, dSpacingAngstrom: 5.431195 / Math.sqrt(3) },
      { h: 2, k: -2, l: 0, dSpacingAngstrom: 5.431195 / Math.sqrt(8) },
      { h: 3, k: 1, l: 1, dSpacingAngstrom: 5.431195 / Math.sqrt(11) },
      { h: 4, k: 0, l: 0, dSpacingAngstrom: 5.431195 / 4 },
    ]);
    expect(siFit.aAngstrom).toBeCloseTo(5.431195, 11);
    expect(siFit.compatibleCubicCenterings).toEqual(["P", "F", "Fd-3m"]);

    // BCC α-Fe (a = 2.8665 Å, Co Ka radiation): (110), (200), (211) -> compatible with ["P", "I"] with realistic experimental scatter
    const fePerturbed = [
      { h: 1, k: 1, l: 0, dSpacingAngstrom: 2.8665 / Math.sqrt(2) + 0.0008 },
      { h: 2, k: 0, l: 0, dSpacingAngstrom: 2.8665 / 2 - 0.0005 },
      { h: 2, k: 1, l: 1, dSpacingAngstrom: 2.8665 / Math.sqrt(6) + 0.0002 },
    ];
    const feFit = refineCubicLatticeParameter(fePerturbed, { anode: "Co_Ka" });
    expect(feFit.compatibleCubicCenterings).toEqual(["P", "I"]);
    expect(feFit.aAngstrom).toBeCloseTo(2.8665, 2);
    expect(feFit.aStdErrAngstrom!).toBeGreaterThan(0);
    expect(feFit.aCi95Angstrom![0]).toBeLessThan(2.8665);
    expect(feFit.aCi95Angstrom![1]).toBeGreaterThan(2.8665);
  });

  it("refines hexagonal lattice parameters (a, c) via 2-parameter OLS on wurtzite ZnO including Miller-Bravais negative indices", () => {
    // JCPDS 36-1451 Wurtzite ZnO (P63mc): a = 3.24982 Å, c = 5.20661 Å
    const trueA = 3.24982;
    const trueC = 5.20661;
    const znoPlanes: Array<[number, number, number]> = [
      [1, 0, 0],
      [0, 0, 2],
      [1, 0, 1],
      [1, 0, 2],
      [1, -1, 0], // equivalent to (100): h^2 + h*k + k^2 = 1 - 1 + 1 = 1, Miller-Bravais i = 0
      [1, 1, 0],
      [1, 0, 3],
      [1, 1, 2],
    ];

    const reflections = znoPlanes.map(([h, k, l]) => {
      const invDSq = (4 / 3) * ((h * h + h * k + k * k) / (trueA * trueA)) + (l * l) / (trueC * trueC);
      const d = 1 / Math.sqrt(invDSq);
      return { h, k, l, twoThetaDeg: predictBraggTwoThetaDeg(d, "Cu_Ka") };
    });

    const fit = refineLatticeParameters({
      crystalSystem: "hexagonal",
      anode: "Cu_Ka",
      reflections,
    });

    expect(fit.crystalSystem).toBe("hexagonal");
    if (fit.crystalSystem !== "hexagonal") {
      throw new Error("Expected hexagonal refinement result");
    }
    expect(fit.aAngstrom).toBeCloseTo(trueA, 11);
    expect(fit.cAngstrom).toBeCloseTo(trueC, 11);
    expect(fit.a).toBeCloseTo(trueA, 11);
    expect(fit.c).toBeCloseTo(trueC, 11);
    expect(fit.cOverARatio).toBeCloseTo(trueC / trueA, 11);
    expect(fit.unitCellVolumeAngstrom3).toBeCloseTo((0.5 * Math.sqrt(3)) * trueA * trueA * trueC, 9);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseDSpacingAngstrom).toBeCloseTo(0, 13);
    expect(fit.reflections[4]!.millerBravaisI).toBe(0);
    expect(fit.reflections[5]!.millerBravaisI).toBe(-2);
  });

  it("propagates hexagonal 2x2 covariance into standard errors and 95% CIs for a, c, and cell volume V", () => {
    const trueA = 3.25;
    const trueC = 5.21;
    // Balanced zero-mean experimental perturbations across both basal (hk0) and axial (00l / hkl) reflections
    const offsetsTwoTheta = [0.012, -0.01, -0.008, 0.011, -0.009, 0.007, -0.004];
    const hklList: Array<[number, number, number]> = [
      [1, 0, 0],
      [0, 0, 2],
      [1, 0, 1],
      [1, 0, 2],
      [1, 1, 0],
      [1, 0, 3],
      [1, 1, 2],
    ];

    const noisyReflections = hklList.map(([h, k, l], idx) => {
      const invDSq = (4 / 3) * ((h * h + h * k + k * k) / (trueA * trueA)) + (l * l) / (trueC * trueC);
      const exactTwoTheta = predictBraggTwoThetaDeg(1 / Math.sqrt(invDSq), "Cu_Ka");
      return { h, k, l, twoThetaDeg: exactTwoTheta + offsetsTwoTheta[idx]! };
    });

    const fit = refineHexagonalLatticeParameters(noisyReflections, { anode: "Cu_Ka" });

    expect(fit.degreesOfFreedom).toBe(5);
    expect(fit.tCritical95!).toBeCloseTo(2.570581835636, 10);
    expect(fit.aAngstrom).toBeCloseTo(trueA, 2);
    expect(fit.cAngstrom).toBeCloseTo(trueC, 2);
    expect(fit.aStdErrAngstrom!).toBeGreaterThan(0);
    expect(fit.cStdErrAngstrom!).toBeGreaterThan(0);
    expect(fit.unitCellVolumeStdErrAngstrom3!).toBeGreaterThan(0);
    expect(fit.aCi95Angstrom![0]).toBeLessThan(trueA);
    expect(fit.aCi95Angstrom![1]).toBeGreaterThan(trueA);
    expect(fit.cCi95Angstrom![0]).toBeLessThan(trueC);
    expect(fit.cCi95Angstrom![1]).toBeGreaterThan(trueC);
  });

  it("rejects singular hexagonal reflection sets and unphysical diffraction inputs cleanly", () => {
    // Missing axial l != 0 reflections -> 'c' is unobservable
    expect(() =>
      refineHexagonalLatticeParameters([
        { h: 1, k: 0, l: 0, dSpacingAngstrom: 2.81 },
        { h: 1, k: 1, l: 0, dSpacingAngstrom: 1.62 },
      ]),
    ).toThrow(RangeError);

    // Missing basal (h, k) != (0, 0) reflections -> 'a' is unobservable
    expect(() =>
      refineHexagonalLatticeParameters([
        { h: 0, k: 0, l: 2, dSpacingAngstrom: 2.6 },
        { h: 0, k: 0, l: 4, dSpacingAngstrom: 1.3 },
      ]),
    ).toThrow(RangeError);

    // Harmonic orders of a single plane (101) and (202) have collinear (u_i, v_i) -> det(G) = 0
    expect(() =>
      refineHexagonalLatticeParameters([
        { h: 1, k: 0, l: 1, dSpacingAngstrom: 2.476 },
        { h: 2, k: 0, l: 2, dSpacingAngstrom: 1.238 },
      ]),
    ).toThrow(RangeError);

    // Invalid (0,0,0) or fractional Miller indices, invalid 2θ, or unknown X-ray anode
    expect(() =>
      refineCubicLatticeParameter([{ h: 0, k: 0, l: 0, dSpacingAngstrom: 2.0 }]),
    ).toThrow(RangeError);
    expect(() =>
      refineCubicLatticeParameter([{ h: 1.5, k: 0, l: 0, dSpacingAngstrom: 2.0 }]),
    ).toThrow(RangeError);
    expect(() => computeBraggDSpacing({ twoThetaDeg: 0 })).toThrow(RangeError);
    expect(() => computeBraggDSpacing({ twoThetaDeg: 185 })).toThrow(RangeError);
    expect(() => resolveXrdWavelengthAngstrom("Unobtainium_Ka")).toThrow(RangeError);
  });
});
