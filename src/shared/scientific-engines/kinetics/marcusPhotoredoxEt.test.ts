import { describe, expect, it } from "vitest";
import {
  MARCUS_PHYSICAL_CONSTANTS,
  PHOTOREDOX_SOLVENTS,
  analyzePhotoredoxMarcusEt,
  computeCoulombicWorkEv,
  computeExcitedStateRedoxPotentials,
  computeMarcusLevichJortnerRate,
  computeMarcusReorganizationEnergy,
  computeRehmWellerDrivingForce,
  evaluateMarcusElectronTransfer,
  scanMarcusParabola,
  wavelengthNmToEnergyEv,
} from "./marcusPhotoredoxEt.js";

describe("Marcus Electron-Transfer & Rehm-Weller Photoredox Engine", () => {
  it("computes Rehm-Weller neutral charge-separation driving force and Weller Born solvation transfer", () => {
    // Neutral donor (+0.82 V) + neutral acceptor (-1.28 V), E00 = 2.65 eV, r_DA = 7.0 A in MeCN (eps = 37.5)
    const mecn = computeRehmWellerDrivingForce({
      donorOxidationPotentialV: 0.82,
      acceptorReductionPotentialV: -1.28,
      excitationEnergyEv: 2.65,
      separationAngstrom: 7.0,
      solventStaticDielectric: PHOTOREDOX_SOLVENTS.MeCN.staticDielectric,
    });

    const expectedWpMecn = -14.39964547842567 / (37.5 * 7.0); // -0.05485579 eV
    expect(mecn.workReactantEv).toBe(0);
    expect(mecn.coulombicWorkEv).toBeCloseTo(expectedWpMecn, 8);
    expect(mecn.deltaGSeparatedIonsEv).toBeCloseTo(2.1 - 2.65, 8);
    expect(mecn.deltaGPetEv).toBeCloseTo(-0.55 + expectedWpMecn, 8);
    expect(mecn.deltaGPetKjPerMol).toBeCloseTo(
      mecn.deltaGPetEv * MARCUS_PHYSICAL_CONSTANTS.EV_TO_KJ_PER_MOL,
      6,
    );
    expect(mecn.isThermodynamicallyFavorable).toBe(true);

    // Transfer redox potentials recorded in MeCN (37.5) into nonpolar toluene (2.38) with r_D = r_A = 3.5 A
    const toluene = computeRehmWellerDrivingForce({
      donorOxidationPotentialV: 0.82,
      acceptorReductionPotentialV: -1.28,
      excitationEnergyEv: 2.65,
      separationAngstrom: 7.0,
      solventStaticDielectric: PHOTOREDOX_SOLVENTS.toluene.staticDielectric,
      referenceDielectricConstant: PHOTOREDOX_SOLVENTS.MeCN.staticDielectric,
      donorRadiusAngstrom: 3.5,
      acceptorRadiusAngstrom: 3.5,
    });

    const expectedBorn =
      0.5 *
      14.39964547842567 *
      (1 / 3.5 + 1 / 3.5) *
      (1 / 2.38 - 1 / 37.5);
    const expectedWpToluene = -14.39964547842567 / (2.38 * 7.0);
    expect(toluene.bornSolvationCorrectionEv).toBeCloseTo(expectedBorn, 8);
    expect(toluene.coulombicWorkEv).toBeCloseTo(expectedWpToluene, 8);
    // Nonpolar destabilization (+1.619 eV Born penalty vs -0.864 eV ion-pair attraction) turns PET endergonic
    expect(toluene.deltaGPetEv).toBeGreaterThan(0.2);
    expect(toluene.isThermodynamicallyFavorable).toBe(false);
  });

  it("handles photocatalyst excited-state redox potentials and Fukuzumi charge-shift vs dicationic Coulombic terms", () => {
    // fac-Ir(ppy)3: E_ox = +0.77 V, E_red = -2.19 V vs SCE, lambda_00 = 494 nm
    const irPpy3 = computeExcitedStateRedoxPotentials({
      groundOxidationPotentialV: 0.77,
      groundReductionPotentialV: -2.19,
      excitationWavelengthNm: 494,
    });
    const expectedE00 = wavelengthNmToEnergyEv(494);
    expect(irPpy3.e00Ev).toBeCloseTo(2.5098016, 5);
    expect(irPpy3.excitedOxidationPotentialV).toBeCloseTo(0.77 - expectedE00, 6);
    expect(irPpy3.excitedReductionPotentialV).toBeCloseTo(-2.19 + expectedE00, 6);

    // Charge-shift PET (Mes-Acr+ + neutral donor -> Mes-Acr• + donor•+): z_D = 0, z_A = +1 => delta_w = 0
    const chargeShift = computeCoulombicWorkEv({
      separationAngstrom: 6.8,
      solventStaticDielectric: 37.5,
      donorCharge: 0,
      acceptorCharge: 1,
    });
    expect(chargeShift.workReactantEv).toBe(0);
    expect(chargeShift.workProductEv).toBe(0);
    expect(chargeShift.netCoulombicWorkEv).toBe(0);

    // [Ru(bpy)3]2+* reductive quenching by neutral amine (z_D = 0, z_A = +2 -> D+ + Ru+): repulsive product pair
    const ruReductive = computeCoulombicWorkEv({
      separationAngstrom: 8.0,
      solventStaticDielectric: 37.5,
      donorCharge: 0,
      acceptorCharge: 2,
    });
    expect(ruReductive.workReactantEv).toBe(0);
    expect(ruReductive.workProductEv).toBeCloseTo(
      14.39964547842567 / (37.5 * 8.0),
      8,
    );
    expect(ruReductive.netCoulombicWorkEv).toBeGreaterThan(0);
  });

  it("computes Marcus outer-sphere dielectric continuum and harmonic inner-sphere reorganization energy", () => {
    const mecnReorg = computeMarcusReorganizationEnergy({
      donorRadiusAngstrom: 3.5,
      acceptorRadiusAngstrom: 3.5,
      separationAngstrom: 7.0,
      solventStaticDielectric: PHOTOREDOX_SOLVENTS.MeCN.staticDielectric,
      solventRefractiveIndex: PHOTOREDOX_SOLVENTS.MeCN.refractiveIndex,
      vibrationalModes: [
        {
          reactantForceConstantNPerM: 300,
          productForceConstantNPerM: 300,
          deltaBondLengthAngstrom: 0.12,
        },
      ],
    });

    const expectedPekar = 1 / (1.344 * 1.344) - 1 / 37.5;
    const expectedLambdaOuter = 14.39964547842567 * (1 / 7.0) * expectedPekar;
    const expectedLambdaInner =
      0.5 * (300 * 0.06241509074460763) * 0.12 * 0.12;

    expect(mecnReorg.pekarFactor).toBeCloseTo(expectedPekar, 8);
    expect(mecnReorg.geometricFactorPerAngstrom).toBeCloseTo(1 / 7.0, 8);
    expect(mecnReorg.lambdaOuterEv).toBeCloseTo(expectedLambdaOuter, 6); // ~1.08396 eV
    expect(mecnReorg.lambdaInnerEv).toBeCloseTo(expectedLambdaInner, 6); // ~0.13482 eV
    expect(mecnReorg.lambdaEv).toBeCloseTo(
      expectedLambdaOuter + expectedLambdaInner,
      6,
    );
    expect(mecnReorg.invertedRegionOnsetEv).toBeCloseTo(-mecnReorg.lambdaEv, 8);

    // Nonpolar toluene yields ~20x smaller outer-sphere solvent reorganization energy than MeCN
    const tolueneReorg = computeMarcusReorganizationEnergy({
      donorRadiusAngstrom: 3.5,
      acceptorRadiusAngstrom: 3.5,
      separationAngstrom: 7.0,
      solventStaticDielectric: PHOTOREDOX_SOLVENTS.toluene.staticDielectric,
      solventRefractiveIndex: PHOTOREDOX_SOLVENTS.toluene.refractiveIndex,
    });
    expect(tolueneReorg.lambdaOuterEv).toBeCloseTo(0.054833, 5);
    expect(mecnReorg.lambdaOuterEv / tolueneReorg.lambdaOuterEv).toBeGreaterThan(
      19,
    );
  });

  it("evaluates Marcus barrier, semiclassical k_ET, and parabolic symmetry across the inverted-region onset", () => {
    const lambdaEv = 1.0;
    const couplingEv = 0.01; // 10 meV

    const selfExchange = evaluateMarcusElectronTransfer({
      deltaGEv: 0,
      lambdaEv,
      electronicCouplingEv: couplingEv,
      temperatureK: 298.15,
    });
    expect(selfExchange.deltaGDaggerEv).toBeCloseTo(0.25, 10);
    expect(selfExchange.rehmWellerEmpiricalBarrierEv).toBeCloseTo(0.25, 10);
    expect(selfExchange.marcusRegime).toBe("normal");
    expect(selfExchange.isInvertedRegion).toBe(false);
    expect(selfExchange.kEtPerSec).toBeCloseTo(9.9868e7, -4);

    const activationless = evaluateMarcusElectronTransfer({
      deltaGEv: -1.0,
      lambdaEv,
      electronicCouplingEv: couplingEv,
      temperatureK: 298.15,
    });
    expect(activationless.deltaGDaggerEv).toBe(0);
    expect(activationless.marcusRegime).toBe("activationless");
    expect(activationless.kEtPerSec).toBeCloseTo(activationless.kEtMaxPerSec, 6);
    expect(activationless.kEtMaxPerSec).toBeCloseTo(1.67998e12, -7);

    // Symmetric +/- 0.40 eV offsets around DeltaG0 = -lambda (-0.60 eV normal vs -1.40 eV inverted)
    const normalOffset = evaluateMarcusElectronTransfer({
      deltaGEv: -0.6,
      lambdaEv,
      electronicCouplingEv: couplingEv,
      temperatureK: 298.15,
    });
    const invertedOffset = evaluateMarcusElectronTransfer({
      deltaGEv: -1.4,
      lambdaEv,
      electronicCouplingEv: couplingEv,
      temperatureK: 298.15,
    });

    expect(normalOffset.marcusRegime).toBe("normal");
    expect(invertedOffset.marcusRegime).toBe("inverted");
    expect(invertedOffset.isInvertedRegion).toBe(true);
    expect(invertedOffset.invertedRegionOnsetEv).toBe(-1.0);
    expect(invertedOffset.excessDrivingForcePastInversionEv).toBeCloseTo(0.4, 10);
    expect(normalOffset.deltaGDaggerEv).toBeCloseTo(0.04, 10);
    expect(invertedOffset.deltaGDaggerEv).toBeCloseTo(0.04, 10);
    expect(invertedOffset.kEtPerSec / normalOffset.kEtPerSec).toBeCloseTo(1, 12);
    // Rehm-Weller empirical barrier does not turn over in the inverted region
    expect(invertedOffset.rehmWellerEmpiricalBarrierEv).toBeLessThan(
      normalOffset.rehmWellerEmpiricalBarrierEv,
    );
  });

  it("obeys exponential superexchange distance-decay tunneling k_ET(r) = k_ET(r_0) * exp(-beta * (r - r_0))", () => {
    const beta = 1.1; // Angstrom^-1
    const r0 = 7.0;
    const rFar = 12.0;

    const atContact = evaluateMarcusElectronTransfer({
      deltaGEv: -0.8,
      lambdaEv: 1.0,
      electronicCouplingEv: 0.02,
      separationAngstrom: r0,
      contactDistanceAngstrom: r0,
      tunnelingDecayBetaPerAngstrom: beta,
    });
    const atBridge = evaluateMarcusElectronTransfer({
      deltaGEv: -0.8,
      lambdaEv: 1.0,
      electronicCouplingEv: 0.02,
      separationAngstrom: rFar,
      contactDistanceAngstrom: r0,
      tunnelingDecayBetaPerAngstrom: beta,
    });

    expect(
      atBridge.effectiveCouplingEv / atContact.effectiveCouplingEv,
    ).toBeCloseTo(Math.exp(-0.5 * beta * (rFar - r0)), 10);
    expect(atBridge.kEtPerSec / atContact.kEtPerSec).toBeCloseTo(
      Math.exp(-beta * (rFar - r0)),
      10,
    );
  });

  it("bridges nonadiabatic Fermi-Golden-Rule and adiabatic TST limits smoothly via Landau-Zener transmission", () => {
    const nuN = 1e13;
    // Weak coupling (0.1 meV): kappa_el << 1, k_LZ asymptotically matches nonadiabatic k_ET
    const nonadiabatic = evaluateMarcusElectronTransfer({
      deltaGEv: -0.5,
      lambdaEv: 1.0,
      electronicCouplingEv: 1e-4,
      nuclearFrequencyPerSec: nuN,
      temperatureK: 298.15,
    });
    expect(nonadiabatic.electronicTransmissionKappa).toBeLessThan(3e-5);
    const relDiffWeak =
      Math.abs(nonadiabatic.kEtLandauZenerPerSec - nonadiabatic.kEtPerSec) /
      nonadiabatic.kEtPerSec;
    expect(relDiffWeak).toBeLessThan(2e-5);

    // Strong adiabatic coupling (0.25 eV): kappa_el saturates at ~1 and k_LZ -> nu_n * exp(-DeltaG_dagger / kBT)
    const adiabatic = evaluateMarcusElectronTransfer({
      deltaGEv: -0.5,
      lambdaEv: 1.0,
      electronicCouplingEv: 0.25,
      nuclearFrequencyPerSec: nuN,
      temperatureK: 298.15,
    });
    expect(adiabatic.electronicTransmissionKappa).toBeGreaterThan(0.9999);
    expect(adiabatic.electronicTransmissionKappa).toBeLessThanOrEqual(1);
    const classicalAdiabaticTst = nuN * adiabatic.rateRatioToActivationlessMax;
    expect(adiabatic.kEtLandauZenerPerSec).toBeCloseTo(classicalAdiabaticTst, 1);
    expect(adiabatic.kEtPerSec).toBeGreaterThan(10 * adiabatic.kEtLandauZenerPerSec);
  });

  it("reproduces Closs-Miller inverted-region vibronic enhancement via Marcus-Levich-Jortner theory", () => {
    // When lambda_i = 0 (S = 0), MLJ reduces identically to semiclassical Marcus
    const zeroVibronic = computeMarcusLevichJortnerRate({
      deltaGEv: -1.6,
      lambdaOuterEv: 0.9,
      lambdaInnerEv: 0,
      vibrationalQuantumEv: 0.18,
      electronicCouplingEv: 0.005,
    });
    expect(zeroVibronic.huangRhysFactorS).toBe(0);
    expect(zeroVibronic.dominantVibrationalQuantumN).toBe(0);
    expect(zeroVibronic.quantumEnhancementRatio).toBeCloseTo(1, 10);

    // Deep inverted region (-DeltaG0 = 2.15 eV and 2.55 eV > lambda = 1.05 eV) with C=C skeletal mode (0.18 eV)
    const moderatelyDeepInverted = computeMarcusLevichJortnerRate({
      deltaGEv: -2.15,
      lambdaOuterEv: 0.75,
      lambdaInnerEv: 0.3,
      vibrationalQuantumEv: 0.18,
      electronicCouplingEv: 0.005,
      temperatureK: 298.15,
    });
    const veryDeepInverted = computeMarcusLevichJortnerRate({
      deltaGEv: -2.55,
      lambdaOuterEv: 0.75,
      lambdaInnerEv: 0.3,
      vibrationalQuantumEv: 0.18,
      electronicCouplingEv: 0.005,
      temperatureK: 298.15,
    });
    expect(moderatelyDeepInverted.huangRhysFactorS).toBeCloseTo(0.3 / 0.18, 8);
    expect(moderatelyDeepInverted.dominantVibrationalQuantumN).toBeGreaterThanOrEqual(5);
    expect(moderatelyDeepInverted.quantumEnhancementRatio).toBeGreaterThan(300);
    expect(veryDeepInverted.quantumEnhancementRatio).toBeGreaterThan(1e4);
  });

  it("predicts diffusion-limited bimolecular quenching plateau vs activation-controlled PET in acetonitrile", () => {
    // Fast activationless PET in MeCN: E_ox - E_red = 1.55 V, E00 = 2.60 eV => deltaG_PET ~ -1.105 eV ~ -lambda_o
    const fastPet = analyzePhotoredoxMarcusEt({
      donorOxidationPotentialV: 0.45,
      acceptorReductionPotentialV: -1.1,
      excitationEnergyEv: 2.6,
      donorRadiusAngstrom: 3.5,
      acceptorRadiusAngstrom: 3.5,
      solvent: "MeCN",
      electronicCouplingEv: 0.015,
      excitedLifetimeNs: 855,
      quencherConcentrationM: 0.02,
    });

    expect(fastPet.bimolecularQuenching).not.toBeNull();
    const fastQ = fastPet.bimolecularQuenching!;
    // Smoluchowski k_d in MeCN at 298.15 K is ~1.938e10 M^-1 s^-1
    expect(fastQ.kDiffusionPerMPerSec).toBeGreaterThan(1.9e10);
    expect(fastQ.kDiffusionPerMPerSec).toBeLessThan(2.0e10);
    expect(fastQ.diffusionControlFraction).toBeGreaterThan(0.98);
    expect(fastQ.sternVolmerQuenchingYield).toBeGreaterThan(0.99);

    // Weakly endergonic PET (+0.20 eV gap after E00): activation-controlled k_q << k_d
    const slowPet = analyzePhotoredoxMarcusEt({
      donorOxidationPotentialV: 1.45,
      acceptorReductionPotentialV: -1.35,
      excitationEnergyEv: 2.55,
      donorRadiusAngstrom: 3.5,
      acceptorRadiusAngstrom: 3.5,
      solvent: "MeCN",
      electronicCouplingEv: 0.005,
      excitedLifetimeNs: 855,
      quencherConcentrationM: 0.02,
    });
    expect(slowPet.rehmWeller.deltaGPetEv).toBeGreaterThan(0.15);
    expect(slowPet.bimolecularQuenching!.diffusionControlFraction).toBeLessThan(
      0.01,
    );
  });

  it("scans the Marcus parabola across normal, activationless, and inverted regimes and enforces domain guards", () => {
    const scan = scanMarcusParabola({
      lambdaEv: 1.1,
      electronicCouplingEv: 0.008,
      minDeltaGEv: -2.2,
      maxDeltaGEv: 0.0,
      numPoints: 23, // step = 0.1 eV, exact hit at -1.1 eV (index 11)
    });

    expect(scan.invertedRegionOnsetEv).toBeCloseTo(-1.1, 10);
    expect(scan.points).toHaveLength(23);
    const peakPoint = scan.points[11];
    expect(peakPoint.deltaGEv).toBeCloseTo(-1.1, 10);
    expect(peakPoint.marcusRegime).toBe("activationless");
    expect(peakPoint.kEtPerSec).toBeCloseTo(scan.kEtMaxPerSec, 6);
    expect(scan.points[0].marcusRegime).toBe("inverted");
    expect(scan.points[22].marcusRegime).toBe("normal");
    expect(scan.points[0].kEtPerSec).toBeLessThan(peakPoint.kEtPerSec);
    expect(scan.points[22].kEtPerSec).toBeLessThan(peakPoint.kEtPerSec);

    // Input validation checks
    expect(() => wavelengthNmToEnergyEv(0)).toThrow(RangeError);
    expect(() =>
      evaluateMarcusElectronTransfer({
        deltaGEv: -0.5,
        lambdaEv: -0.2,
        electronicCouplingEv: 0.01,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeMarcusReorganizationEnergy({
        donorRadiusAngstrom: 4.0,
        acceptorRadiusAngstrom: 4.0,
        separationAngstrom: 3.5, // violates 1/(2rD) + 1/(2rA) - 1/rDA > 0
        solventStaticDielectric: 37.5,
        solventOpticalDielectric: 1.8,
      }),
    ).toThrow(RangeError);
  });
});
