import { describe, expect, it } from "vitest";
import {
  AVOGADRO_CONSTANT_PER_MOL,
  DEFAULT_TEMPERATURE_K,
  DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K,
  DEFAULT_WATER_VISCOSITY_PA_S_298K,
  FARADAY_CONSTANT_C_PER_MOL,
  GAS_CONSTANT_J_PER_MOL_K,
  REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J,
  VACUUM_PERMITTIVITY_F_PER_M,
  combineHamakerConstantAcrossMedium,
  computeDlvoPotentialProfile,
  computeHenryFunction,
  computeIonicStrength,
  computeIonicStrengthAndDebyeLength,
  computeSchulzeHardyCcc,
  computeSphericalVdwEnergyJoules,
  evaluateHenryFunctionDetail,
  mobilityFromZetaPotential,
  solveNumericalDlvoCcc,
  zetaPotentialFromMobility,
} from "./colloidDlvoZetaPotential.js";

describe("colloidDlvoZetaPotential materials-physics engine", () => {
  it("computes multi-ion ionic strength I, Debye screening length kappa^-1, and Bjerrum length", () => {
    // 10 mM (0.01 M) 1:1 NaCl in water at 298.15 K (epsilon_r = 78.54)
    const nacl10Mm = computeIonicStrengthAndDebyeLength({
      ions: [
        { label: "Na+", concentrationMm: 10, chargeNumber: 1 },
        { label: "Cl-", concentrationMm: 10, chargeNumber: -1 },
      ],
    });

    const expectedKappaSq =
      (2 *
        10 *
        FARADAY_CONSTANT_C_PER_MOL *
        FARADAY_CONSTANT_C_PER_MOL) /
      (VACUUM_PERMITTIVITY_F_PER_M *
        DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K *
        GAS_CONSTANT_J_PER_MOL_K *
        DEFAULT_TEMPERATURE_K);
    const expectedDebyeNm = (1 / Math.sqrt(expectedKappaSq)) * 1e9;

    expect(nacl10Mm.ionicStrengthM).toBeCloseTo(0.01, 12);
    expect(nacl10Mm.ionicStrengthMm).toBeCloseTo(10.0, 10);
    expect(nacl10Mm.netSignedChargeM).toBeCloseTo(0, 15);
    expect(nacl10Mm.debyeLengthNm).toBeCloseTo(expectedDebyeNm, 11);
    // Classic aqueous 25 C textbook rule: kappa^-1 ~ 0.304 / sqrt(0.01) = 3.043 nm
    expect(nacl10Mm.debyeLengthNm).toBeCloseTo(3.0428, 3);
    expect(nacl10Mm.bjerrumLengthNm).toBeCloseTo(0.7135, 3);

    // Exact fundamental identity: kappa^2 = 8 * pi * lambda_B * N_A * (1000 * I)
    const identityKappaSq =
      8 *
      Math.PI *
      (nacl10Mm.bjerrumLengthNm * 1e-9) *
      AVOGADRO_CONSTANT_PER_MOL *
      (1000 * nacl10Mm.ionicStrengthM);
    expect((nacl10Mm.kappaPerM * nacl10Mm.kappaPerM) / identityKappaSq).toBeCloseTo(
      1.0,
      14,
    );

    // Multivalent mixed buffer: 10 mM NaCl + 5 mM CaCl2 + 2 mM Na2SO4 + 50 mM neutral glucose
    // [Na+] = 14 mM (+1), [Ca2+] = 5 mM (+2), [Cl-] = 20 mM (-1), [SO4^2-] = 2 mM (-2)
    // I = 0.5 * (14*1 + 5*4 + 20*1 + 2*4) = 31.0 mM
    const mixedBuffer = computeIonicStrength([
      { label: "Na+", concentrationMm: 14, chargeNumber: 1 },
      { label: "Ca2+", concentrationMm: 5, chargeNumber: 2 },
      { label: "Cl-", concentrationMm: 20, chargeNumber: -1 },
      { label: "SO4^2-", concentrationMm: 2, chargeNumber: -2 },
      { label: "Glucose", concentrationMm: 50, chargeNumber: 0 },
    ]);
    expect(mixedBuffer.ionicStrengthMm).toBeCloseTo(31.0, 10);
    expect(mixedBuffer.netSignedChargeM).toBeCloseTo(0, 15);

    // Auto-stoichiometric 10 mM CaCl2 (z+ = 2, z- = 1 => nu+ = 1, nu- = 2 => I = 3 * 10 = 30 mM)
    const cacl2 = computeIonicStrength({
      concentrationMm: 10,
      cationValence: 2,
      anionValence: 1,
    });
    expect(cacl2.ionicStrengthMm).toBeCloseTo(30.0, 10);
    expect(cacl2.netSignedChargeM).toBeCloseTo(0, 15);
  });

  it("evaluates exact Henry function f(kappa * a) across Huckel, intermediate, and Smoluchowski regimes", () => {
    // Huckel point-ion limit: f(0) = 1.0
    expect(computeHenryFunction(0, "henry_exact")).toBe(1.0);
    expect(evaluateHenryFunctionDetail(0.02).regime).toBe("huckel");

    // Exact Henry (1931) closed-form identity at kappa * a = 1:
    //   f(1) = 23/24 + (11/96) * e * E_1(1), with E_1(1) = 0.21938393439552027
    const e1AtOne = 0.21938393439552027;
    const exactFAtOne = 23 / 24 + (11 / 96) * Math.E * e1AtOne;
    expect(computeHenryFunction(1.0, "henry_exact")).toBeCloseTo(
      exactFAtOne,
      12,
    );

    // Large-(kappa * a) Henry asymptotic expansion at x = 200:
    //   f(x) ~ 3/2 - 9/(2x) + 75/(2x^2) - 330/x^3 + 3150/x^4
    const xLarge = 200;
    const asymptoticF200 =
      1.5 -
      9 / (2 * xLarge) +
      75 / (2 * xLarge * xLarge) -
      330 / (xLarge * xLarge * xLarge) +
      3150 / Math.pow(xLarge, 4);
    expect(computeHenryFunction(xLarge, "henry_exact")).toBeCloseTo(
      asymptoticF200,
      6,
    );

    // Cancellation-free convergence in extreme thin-double-layer limit
    expect(computeHenryFunction(1e8, "henry_exact")).toBeCloseTo(1.5, 7);
    expect(evaluateHenryFunctionDetail(250).regime).toBe("smoluchowski");

    // Strict monotonicity and Ohshima (1994) < 1% analytical agreement across all scales
    const grid = [0.05, 0.2, 0.5, 1, 2, 5, 10, 25, 100, 500];
    let prev = 1.0;
    for (const ka of grid) {
      const exactVal = computeHenryFunction(ka, "henry_exact");
      const ohshimaVal = computeHenryFunction(ka, "ohshima_1994");
      expect(exactVal).toBeGreaterThan(prev);
      expect(exactVal).toBeLessThan(1.5);
      expect(Math.abs(ohshimaVal - exactVal) / exactVal).toBeLessThan(0.01);
      prev = exactVal;
    }
  });

  it("converts bidirectionally between electrophoretic mobility mu_e and zeta potential (mV)", () => {
    // 100 nm diameter (a = 50 nm) nanoparticle in 10 mM KCl, true zeta = -45.0 mV
    const forward = mobilityFromZetaPotential({
      particleDiameterNm: 100,
      salt: { concentrationMm: 10, cationValence: 1 },
      zetaPotentialMv: -45.0,
      henryModel: "henry_exact",
    });

    expect(forward.particleRadiusNm).toBeCloseTo(50.0, 12);
    expect(forward.kappaTimesRadius).toBeCloseTo(50.0 / 3.0428, 2);
    expect(forward.henryFactor).toBeGreaterThan(1.3);
    expect(forward.henryFactor).toBeLessThan(1.42);
    expect(forward.regime).toBe("intermediate_henry");

    // Round-trip recovery from practical ELS mobility units (um * cm / (V * s))
    const recovered = zetaPotentialFromMobility({
      particleRadiusNm: 50,
      salt: { concentrationMm: 10, cationValence: 1 },
      mobilityUmCmPerVs: forward.mobilityUmCmPerVs,
      henryModel: "henry_exact",
    });
    expect(recovered.zetaPotentialMv).toBeCloseTo(-45.0, 10);

    // Naive Smoluchowski conversion on the same mobility underestimates |zeta| by f(ka) / 1.5
    const naiveSmoluchowski = zetaPotentialFromMobility({
      mobilityUmCmPerVs: forward.mobilityUmCmPerVs,
      henryModel: "smoluchowski",
    });
    expect(naiveSmoluchowski.zetaPotentialMv / recovered.zetaPotentialMv).toBeCloseTo(
      forward.henryFactor / 1.5,
      10,
    );

    // Exact Smoluchowski & Huckel mobility ratio (2/3) check at -50 mV in 25 C water
    const smol50 = mobilityFromZetaPotential({
      zetaPotentialMv: -50.0,
      henryModel: "smoluchowski",
    });
    const huckel50 = mobilityFromZetaPotential({
      zetaPotentialMv: -50.0,
      henryModel: "huckel",
    });
    const expectedSmolMobilityM2PerVs =
      (VACUUM_PERMITTIVITY_F_PER_M *
        DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K *
        -0.05) /
      DEFAULT_WATER_VISCOSITY_PA_S_298K;
    expect(smol50.mobilityM2PerVs).toBeCloseTo(expectedSmolMobilityM2PerVs, 14);
    expect(smol50.mobilityUmCmPerVs).toBeCloseTo(-3.9068, 3);
    expect(huckel50.mobilityM2PerVs / smol50.mobilityM2PerVs).toBeCloseTo(
      2 / 3,
      12,
    );
  });

  it("verifies Hamaker exact vs Derjaguin van der Waals limits and Israelachvili combining rule", () => {
    // Silica (A_11 ~ 6.5e-20 J) across water (A_33 ~ 3.7e-20 J)
    const a131 = combineHamakerConstantAcrossMedium(6.5e-20, 3.7e-20);
    const expectedA131 = Math.pow(Math.sqrt(6.5e-20) - Math.sqrt(3.7e-20), 2);
    expect(a131).toBeCloseTo(expectedA131, 30);

    const radiusM = 100e-9; // 100 nm spheres
    const hamakerJ = REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.polystyreneLatex;

    // Near-contact limit h << a (h = 0.01 nm, h/a = 1e-4): Hamaker exact -> Derjaguin -A*a / (12*h)
    const hShortM = 0.01e-9;
    const vExactShort = computeSphericalVdwEnergyJoules(
      hShortM,
      radiusM,
      radiusM,
      hamakerJ,
      "hamaker_exact",
    );
    const vDerjShort = computeSphericalVdwEnergyJoules(
      hShortM,
      radiusM,
      radiusM,
      hamakerJ,
      "derjaguin",
    );
    expect(vDerjShort).toBeCloseTo((-hamakerJ * radiusM) / (12 * hShortM), 28);
    // Subleading logarithmic correction in Hamaker exact is ~ 2*(h/a)*ln(h/a) ~ 0.0018 at h/a = 1e-4
    expect(Math.abs(vExactShort - vDerjShort) / Math.abs(vDerjShort)).toBeLessThan(
      2.5e-3,
    );

    // Far-field limit r >> a (h = 1800 nm, r = 2000 nm = 20*a):
    // Two spheres of volume V = (4/3)*pi*a^3 interact as London dipoles:
    //   V_vdW(r) -> -(A / pi^2) * V^2 / r^6 * pi^2 = -(16 / 9) * A * a^6 / r^6
    const hFarM = 1800e-9;
    const rFarM = 2 * radiusM + hFarM;
    const vExactFar = computeSphericalVdwEnergyJoules(
      hFarM,
      radiusM,
      radiusM,
      hamakerJ,
      "hamaker_exact",
    );
    const londonAsymptotic =
      (-(16 / 9) * hamakerJ * Math.pow(radiusM, 6)) / Math.pow(rFarM, 6);
    expect(Math.abs(vExactFar - londonAsymptotic) / Math.abs(londonAsymptotic)).toBeLessThan(
      0.02,
    );
  });

  it("computes spherical DLVO barrier height, peak stationarity, and salt-induced barrier collapse", () => {
    // 50 nm diameter (a = 25 nm) polystyrene nanoparticle, zeta = -48 mV in 1 mM NaCl
    const diluteProfile = computeDlvoPotentialProfile({
      particleRadiusNm: 25,
      zetaPotentialMv: -48,
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.polystyreneLatex,
      salt: { concentrationMm: 1, cationValence: 1 },
      vdwModel: "hamaker_exact",
      edlModel: "hhf_constant_potential",
    });

    expect(diluteProfile.hasEnergyBarrier).toBe(true);
    expect(diluteProfile.barrierHeightKt).toBeGreaterThan(20);
    expect(diluteProfile.stabilityRegime).toBe("kinetically_stable");
    expect(diluteProfile.barrierSeparationNm).not.toBeNull();
    expect(diluteProfile.fuchsStabilityRatioW).toBeGreaterThan(1e7);

    // Verify true local maximum stationarity around golden-section refined barrierSeparationNm
    const hPeak = diluteProfile.barrierSeparationNm as number;
    const neighborCheck = computeDlvoPotentialProfile({
      particleRadiusNm: 25,
      zetaPotentialMv: -48,
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.polystyreneLatex,
      salt: { concentrationMm: 1, cationValence: 1 },
      separationsNm: [hPeak * 0.999, hPeak, hPeak * 1.001],
    });
    expect(neighborCheck.points[1].totalDlvoKt).toBeCloseTo(
      diluteProfile.barrierHeightKt,
      10,
    );
    expect(neighborCheck.points[1].totalDlvoKt).toBeGreaterThan(
      neighborCheck.points[0].totalDlvoKt,
    );
    expect(neighborCheck.points[1].totalDlvoKt).toBeGreaterThan(
      neighborCheck.points[2].totalDlvoKt,
    );

    // High-salt divalent screening (400 mM CaCl2, I = 1.2 M > I_c ~ 0.78 M) collapses double layer and eliminates energy barrier
    const highSaltProfile = computeDlvoPotentialProfile({
      particleRadiusNm: 25,
      zetaPotentialMv: -48,
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.polystyreneLatex,
      salt: { concentrationMm: 400, cationValence: 2, anionValence: 1 },
    });

    expect(highSaltProfile.hasEnergyBarrier).toBe(false);
    expect(highSaltProfile.barrierHeightKt).toBe(0);
    expect(highSaltProfile.barrierSeparationNm).toBeNull();
    expect(highSaltProfile.stabilityRegime).toBe("rapid_coagulation");
    expect(highSaltProfile.fuchsStabilityRatioW).toBeLessThan(1.0);
  });

  it("identifies both primary repulsion barrier and outer secondary minimum in sub-micron colloids", () => {
    // 500 nm diameter (a = 250 nm) polystyrene colloid at moderate 35 mM NaCl, zeta = -32 mV
    const profile = computeDlvoPotentialProfile({
      particleRadiusNm: 250,
      zetaPotentialMv: -32,
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.polystyreneLatex,
      salt: { concentrationMm: 35, cationValence: 1 },
      vdwModel: "hamaker_exact",
      edlModel: "hhf_constant_potential",
    });

    expect(profile.hasEnergyBarrier).toBe(true);
    expect(profile.barrierHeightKt).toBeGreaterThan(15);
    expect(profile.barrierSeparationNm).not.toBeNull();
    expect(profile.secondaryMinimumKt).not.toBeNull();
    expect(profile.secondaryMinimumSeparationNm).not.toBeNull();

    const hBarrier = profile.barrierSeparationNm as number;
    const hSecMin = profile.secondaryMinimumSeparationNm as number;
    const vSecMin = profile.secondaryMinimumKt as number;

    expect(hSecMin).toBeGreaterThan(hBarrier);
    expect(vSecMin).toBeLessThan(-0.5);
    expect(profile.barrierFromSecondaryMinimumKt).toBeCloseTo(
      profile.barrierHeightKt - vSecMin,
      10,
    );
  });

  it("reproduces exact Schulze-Hardy z^-6 CCC scaling at high potential and z^-2 softening at low potential", () => {
    // Gold hydrosol benchmark (298.15 K, water eps_r = 78.54, A_H = 2.5e-19 J, gamma -> 1):
    //   CCC = 3.843e-39 / ((2.5e-19)^2 * z^6) M = 0.06148 M = 61.48 mM (z=1), 0.961 mM (z=2), 0.0843 mM (z=3)
    const highPotZ1 = computeSchulzeHardyCcc({
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.gold,
      counterionValence: 1,
    });
    const highPotZ2 = computeSchulzeHardyCcc({
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.gold,
      counterionValence: 2,
    });
    const highPotZ3 = computeSchulzeHardyCcc({
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.gold,
      counterionValence: 3,
    });

    expect(highPotZ1.gouyChapmanGamma).toBe(1.0);
    expect(highPotZ1.cccMm).toBeCloseTo(61.48, 1);
    expect(highPotZ2.cccMm).toBeCloseTo(61.4836 / 64, 2);
    expect(highPotZ3.cccMm).toBeCloseTo(61.4836 / 729, 3);

    // Exact 1 : 1/64 : 1/729 Schulze-Hardy inverse sixth-power scaling
    expect(highPotZ2.cccM / highPotZ1.cccM).toBeCloseTo(1 / 64, 12);
    expect(highPotZ3.cccM / highPotZ1.cccM).toBeCloseTo(1 / 729, 12);
    expect(highPotZ1.valenceComparison[1].ratioToMonovalent).toBeCloseTo(
      1 / 64,
      12,
    );
    expect(highPotZ1.valenceComparison[2].ratioToMonovalent).toBeCloseTo(
      1 / 729,
      12,
    );

    // Low-potential limit (|zeta| = 8 mV << 4 k_B T / e ~ 103 mV):
    // gamma(z) ~ z * e * |zeta| / (4 k_B T) => CCC ~ gamma^4 / z^6 ~ z^-2
    const lowPot = computeSchulzeHardyCcc({
      hamakerConstantJ: 1.0e-20,
      counterionValence: 1,
      zetaPotentialMv: -8.0,
    });
    const z2RatioLowPot = lowPot.valenceComparison[1].ratioToMonovalent;
    // Ideal z^-2 gives 1/4 = 0.25 (vs 1/64 = 0.015625 at high potential)
    expect(z2RatioLowPot).toBeGreaterThan(0.22);
    expect(z2RatioLowPot).toBeLessThan(0.26);
  });

  it("matches analytical Schulze-Hardy CCC with numerical DLVO barrier bisection solver", () => {
    const hamakerJ = 1.8e-20;
    const zetaMv = -65.0;

    // Under Derjaguin vdW + Gouy-Chapman LSA, analytical CCC and numerical DLVO bisection must match
    for (const z of [1, 2]) {
      const analytical = computeSchulzeHardyCcc({
        hamakerConstantJ: hamakerJ,
        counterionValence: z,
        coionValence: z,
        zetaPotentialMv: zetaMv,
      });

      const numerical = solveNumericalDlvoCcc({
        particleRadiusNm: 40,
        zetaPotentialMv: zetaMv,
        hamakerConstantJ: hamakerJ,
        cationValence: z,
        anionValence: z,
        vdwModel: "derjaguin",
        edlModel: "lsa_gouy_chapman",
      });

      expect(
        Math.abs(numerical.cccMm - analytical.cccMm) / analytical.cccMm,
      ).toBeLessThan(1e-4);
      expect(
        Math.abs(
          numerical.criticalDebyeLengthNm - analytical.criticalDebyeLengthNm,
        ) / analytical.criticalDebyeLengthNm,
      ).toBeLessThan(1e-4);
    }

    // Asymmetric 2:1 CaCl2 salt with exact Hamaker vdW + Bell-Levine-McCartney spherical LSA
    const cacl2Numerical = solveNumericalDlvoCcc({
      particleRadiusNm: 15,
      zetaPotentialMv: -50,
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.amorphousSilica,
      cationValence: 2,
      anionValence: 1,
      vdwModel: "hamaker_exact",
      edlModel: "bell_levine_mccartney",
    });
    expect(cacl2Numerical.cccMm).toBeGreaterThan(0.1);
    expect(cacl2Numerical.criticalIonicStrengthM).toBeCloseTo(
      3 * cacl2Numerical.cccM,
      12,
    );
  });

  it("handles oppositely charged heteroaggregation and enforces strict validation guardrails", () => {
    // Oppositely charged nanoparticles (+40 mV and -40 mV) experience monotonic attraction
    const hetero = computeDlvoPotentialProfile({
      particleRadiusNm: 20,
      particleRadius2Nm: 35,
      zetaPotentialMv: 40,
      zetaPotential2Mv: -40,
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.titaniaAnatase,
      salt: { concentrationMm: 5, cationValence: 1 },
      separationsNm: [1, 2, 5, 10],
    });

    expect(hetero.hasEnergyBarrier).toBe(false);
    expect(hetero.barrierHeightKt).toBe(0);
    expect(hetero.stabilityRegime).toBe("rapid_coagulation");
    for (const pt of hetero.points) {
      expect(pt.edlKt).toBeLessThan(0);
      expect(pt.vdwKt).toBeLessThan(0);
      expect(pt.totalDlvoKt).toBeLessThan(0);
    }

    // Validation guardrails
    expect(() =>
      computeIonicStrengthAndDebyeLength({
        ions: [{ concentrationMm: 10, chargeNumber: 0 }],
      }),
    ).toThrow(/strictly positive/i);

    expect(() => computeHenryFunction(-0.5)).toThrow(/non-negative/i);

    expect(() =>
      zetaPotentialFromMobility({
        mobilityUmCmPerVs: -3.2,
        particleRadiusNm: -10,
        debyeLengthNm: 3.0,
      }),
    ).toThrow(/positive/i);

    expect(() =>
      computeDlvoPotentialProfile({
        particleRadiusNm: 25,
        zetaPotentialMv: -40,
        hamakerConstantJ: 0,
        ionicStrengthMm: 10,
      }),
    ).toThrow(/hamakerConstantJ/i);

    expect(() =>
      computeSchulzeHardyCcc({
        hamakerConstantJ: 1e-20,
        counterionValence: 0,
      }),
    ).toThrow(/positive integer/i);
  });
});
