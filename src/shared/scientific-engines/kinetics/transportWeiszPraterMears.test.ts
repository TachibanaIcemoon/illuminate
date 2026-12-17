import { describe, expect, it } from "vitest";
import {
  ANDERSON_INTERNAL_THERMAL_THRESHOLD,
  computeEffectiveDiffusivity,
  computeEffectivenessFactor,
  computeExternalFilmCoefficients,
  computeMearsExternalMassCriterion,
  computeMearsThermalCriterion,
  computeThieleAndEffectiveness,
  computeWeiszPraterCriterion,
  evaluateCatalystTransportCriteria,
  GAS_CONSTANT_R_J_PER_MOL_K,
  MEARS_EXTERNAL_MASS_THRESHOLD,
  MEARS_THERMAL_GRADIENT_THRESHOLD,
  WEISZ_PRATER_DEFAULT_THRESHOLD,
} from "./transportWeiszPraterMears.js";

describe("transportWeiszPraterMears heterogeneous catalysis transport engine", () => {
  it("computes exact spherical effectiveness factor eta = (3/phi^2)(phi coth(phi) - 1) across 0..1000 without cancellation or overflow", () => {
    expect(computeEffectivenessFactor(0, "sphere")).toBe(1);

    // Maclaurin regime: eta(1e-6) = 1 - 1e-12 / 15
    const etaTiny = computeEffectivenessFactor(1e-6, "sphere");
    expect(etaTiny).toBeCloseTo(1 - 1e-12 / 15, 15);

    // Continuity across the phi = 0.08 Maclaurin/analytic splice (Delta phi = 2e-10)
    const etaBelowSplice = computeEffectivenessFactor(0.08 - 1e-10, "sphere");
    const etaAboveSplice = computeEffectivenessFactor(0.08 + 1e-10, "sphere");
    expect(Math.abs(etaBelowSplice - etaAboveSplice)).toBeLessThan(1e-11);

    // phi = 1: eta = 3 * (coth(1) - 1)
    const coth1 = (Math.exp(2) + 1) / (Math.exp(2) - 1);
    expect(computeEffectivenessFactor(1, "sphere")).toBeCloseTo(3 * (coth1 - 1), 13);

    // phi = 3: eta = (3 / 9) * (3 * coth(3) - 1)
    const coth3 = (Math.exp(6) + 1) / (Math.exp(6) - 1);
    expect(computeEffectivenessFactor(3, "sphere")).toBeCloseTo((3 * coth3 - 1) / 3, 13);

    // Overflow-safe high-Thiele limit: phi = 1000 (cosh(1000) would overflow IEEE-754)
    const etaHuge = computeEffectivenessFactor(1000, "sphere");
    expect(etaHuge).toBeCloseTo((3 / 1_000_000) * (1000 - 1), 14);
  });

  it("computes flat-slab tanh(phi)/phi and cylindrical 2*I1(phi)/(phi*I0(phi)) effectiveness factors and Aris universal asymptote", () => {
    expect(computeEffectivenessFactor(0, "slab")).toBe(1);
    expect(computeEffectivenessFactor(1, "slab")).toBeCloseTo(Math.tanh(1), 14);
    expect(computeEffectivenessFactor(20, "slab")).toBeCloseTo(1 / 20, 12);

    expect(computeEffectivenessFactor(0, "cylinder")).toBe(1);
    // Exact Bessel benchmark at phi = 2: I0(2) = 2.2795853023360673, I1(2) = 1.5906368546373291
    expect(computeEffectivenessFactor(2, "cylinder")).toBeCloseTo(
      1.5906368546373291 / 2.2795853023360673,
      13,
    );

    // Continuity across Bessel power-series / Hankel splice at phi = 30 (Delta phi = 2e-8)
    const cyl30Minus = computeEffectivenessFactor(30 - 1e-8, "cylinder");
    const cyl30Plus = computeEffectivenessFactor(30 + 1e-8, "cylinder");
    expect(Math.abs(cyl30Minus - cyl30Plus)).toBeLessThan(1e-10);

    // Geometric ordering at fixed radius/half-thickness phi = 2: slab < cylinder < sphere
    const etaSlab2 = computeEffectivenessFactor(2, "slab");
    const etaCyl2 = computeEffectivenessFactor(2, "cylinder");
    const etaSphere2 = computeEffectivenessFactor(2, "sphere");
    expect(etaSlab2).toBeLessThan(etaCyl2);
    expect(etaCyl2).toBeLessThan(etaSphere2);

    // At equal large Aris modulus Phi_Aris = 50 (phi_slab=50, phi_cyl=100, phi_sphere=150), all approach 1/50 = 0.02
    expect(computeEffectivenessFactor(50, "slab")).toBeCloseTo(0.02, 3);
    expect(computeEffectivenessFactor(100, "cylinder")).toBeCloseTo(0.0199, 4);
    expect(computeEffectivenessFactor(150, "sphere")).toBeCloseTo((3 / 22500) * 149, 10);
  });

  it("evaluates Thiele modulus, Bischoff generalized order modulus, and pore-diffusion falsification of Ea and reaction order", () => {
    // 2nd-order reaction in strong pore-diffusion regime
    const strongDiffusion = computeThieleAndEffectiveness({
      pelletRadiusM: 2e-3,
      rateConstantPerPelletVol: 50,
      surfaceConcentrationMolPerM3: 20,
      reactionOrder: 2,
      effectiveDiffusivityM2PerS: 1e-7,
      trueActivationEnergyKJPerMol: 80,
      diffusionActivationEnergyKJPerMol: 4,
    });

    // phi = 2e-3 * sqrt(50 * 20 / 1e-7) = 2e-3 * 1e5 = 200
    expect(strongDiffusion.thieleModulus).toBeCloseTo(200, 10);
    expect(strongDiffusion.generalizedThieleModulus).toBeCloseTo(200 * Math.sqrt(1.5), 10);
    expect(strongDiffusion.arisModulus).toBeCloseTo(200 / 3, 10);
    expect(strongDiffusion.regime).toBe("strong_pore_diffusion");
    // At phi = 200: S_phi = 198 / 199 => Ea_app = 80 - 0.5 * (198/199) * (80 - 4) = 42 + 38/199
    expect(strongDiffusion.apparentActivationEnergyKJPerMol).toBeCloseTo(42 + 38 / 199, 12);
    expect(strongDiffusion.apparentReactionOrder).toBeCloseTo(2 - 0.5 * (198 / 199), 12);

    // Same reaction with 10-micron crushed catalyst particles: kinetic regime
    const kineticRegime = computeThieleAndEffectiveness({
      pelletRadiusM: 5e-6,
      rateConstantPerPelletVol: 0.5,
      surfaceConcentrationMolPerM3: 20,
      reactionOrder: 2,
      effectiveDiffusivityM2PerS: 1e-6,
      trueActivationEnergyKJPerMol: 80,
      diffusionActivationEnergyKJPerMol: 4,
    });

    expect(kineticRegime.thieleModulus).toBeCloseTo(0.0158113883, 8);
    expect(kineticRegime.effectivenessFactor).toBeGreaterThan(0.9999);
    expect(kineticRegime.regime).toBe("kinetic_controlled");
    expect(kineticRegime.apparentActivationEnergyKJPerMol).toBeCloseTo(
      80 -
        0.5 *
          ((2 * 0.00025) / 15 - (4 * 0.00025 ** 2) / 315 + (2 * 0.00025 ** 3) / 525) *
          (80 - 4),
      13,
    );
    expect(kineticRegime.apparentActivationEnergyKJPerMol).toBeCloseTo(80, 2);
    expect(kineticRegime.apparentReactionOrder).toBeCloseTo(2.0, 4);
  });

  it("computes Knudsen + Bosanquet effective porous-pellet diffusivity accurately", () => {
    // O2 (M = 0.032 kg/mol) at 500 K in 5 nm radius mesopores
    const diff = computeEffectiveDiffusivity({
      bulkDiffusivityM2PerS: 4.0e-5,
      porosity: 0.45,
      constrictionFactor: 0.8,
      tortuosity: 3.6,
      poreRadiusM: 5e-9,
      temperatureK: 500,
      molarMassKgPerMol: 0.032,
    });

    const expectedThermalSpeed = Math.sqrt((8 * GAS_CONSTANT_R_J_PER_MOL_K * 500) / (Math.PI * 0.032));
    const expectedKnudsen = (2 / 3) * 5e-9 * expectedThermalSpeed;
    const expectedPore = 1 / (1 / 4.0e-5 + 1 / expectedKnudsen);
    const expectedEffective = expectedPore * ((0.45 * 0.8) / 3.6);

    expect(diff.knudsenDiffusivityM2PerS).toBeCloseTo(expectedKnudsen, 14);
    expect(diff.poreDiffusivityM2PerS).toBeCloseTo(expectedPore, 14);
    expect(diff.effectiveDiffusivityM2PerS).toBeCloseTo(expectedEffective, 15);
    expect(diff.knudsenResistanceFraction).toBeGreaterThan(0.95);
  });

  it("evaluates Weisz-Prater C_WP (<= 1 absence of pore diffusion limit) and inverts implied 1st-order phi and eta", () => {
    expect(WEISZ_PRATER_DEFAULT_THRESHOLD).toBe(1.0);

    const noLimit = computeWeiszPraterCriterion({
      observedRateMolPerKgCatS: 1.5e-3,
      pelletDensityKgPerM3: 1200,
      pelletRadiusM: 5e-4,
      effectiveDiffusivityM2PerS: 5e-7,
      surfaceConcentrationMolPerM3: 10,
    });
    expect(noLimit.cWp).toBeCloseTo(0.09, 12);
    expect(noLimit.isPoreDiffusionAbsent).toBe(true);
    expect(noLimit.passesCriterion).toBe(true);
    expect(noLimit.regime).toBe("negligible_pore_diffusion");

    // Exact boundary C_WP = 1.0 passes (<= 1)
    const boundary = computeWeiszPraterCriterion({
      observedPelletRateMolPerM3S: 2,
      pelletRadiusM: 0.5,
      effectiveDiffusivityM2PerS: 0.25,
      surfaceConcentrationMolPerM3: 2,
    });
    expect(boundary.cWp).toBe(1.0);
    expect(boundary.isPoreDiffusionAbsent).toBe(true);
    expect(boundary.regime).toBe("moderate_pore_diffusion");

    // Severe pore diffusion limit (10x larger radius -> 100x C_WP = 9.0 > 1)
    const severe = computeWeiszPraterCriterion({
      observedRateMolPerKgCatS: 1.5e-3,
      pelletDensityKgPerM3: 1200,
      pelletRadiusM: 5e-3,
      effectiveDiffusivityM2PerS: 5e-7,
      surfaceConcentrationMolPerM3: 10,
    });
    expect(severe.cWp).toBeCloseTo(9.0, 11);
    expect(severe.isPoreDiffusionAbsent).toBe(false);
    expect(severe.regime).toBe("severe_pore_diffusion");

    // Round-trip mathematical identity: eta(phi) * phi^2 = C_WP across all geometries
    for (const geometry of ["sphere", "slab", "cylinder"] as const) {
      for (const truePhi of [0.05, 1.08, 4.5, 35]) {
        const trueEta = computeEffectivenessFactor(truePhi, geometry);
        const syntheticCWp = trueEta * truePhi * truePhi;
        const wp = computeWeiszPraterCriterion({
          observedPelletRateMolPerM3S: syntheticCWp,
          pelletRadiusM: 1,
          effectiveDiffusivityM2PerS: 1,
          surfaceConcentrationMolPerM3: 1,
          geometry,
        });
        expect(wp.impliedFirstOrderThieleModulus).toBeCloseTo(truePhi, 10);
        expect(wp.impliedFirstOrderEffectivenessFactor).toBeCloseTo(trueEta, 11);
      }
    }
  });

  it("evaluates Mears external mass-transfer criterion (C_M < 0.15) and Carberry surface drop across positive, negative, and zero orders", () => {
    expect(MEARS_EXTERNAL_MASS_THRESHOLD).toBe(0.15);

    const passMass = computeMearsExternalMassCriterion({
      observedRateMolPerKgCatS: 0.02,
      bulkDensityKgPerM3: 800,
      pelletRadiusM: 1.5e-3,
      reactionOrder: 2,
      massTransferCoeffMPerS: 0.05,
      bulkConcentrationMolPerM3: 10,
      bedPorosity: 0.4,
    });
    // C_M = (0.02 * 800 * 1.5e-3 * 2) / (0.05 * 10) = 0.048 / 0.5 = 0.096 < 0.15
    expect(passMass.mearsMassNumber).toBeCloseTo(0.096, 12);
    expect(passMass.isExternalMassTransferAbsent).toBe(true);
    // a_c = 3 * 0.6 / 1.5e-3 = 1200 m^-1 => Delta C = 16 / (0.05 * 1200) = 0.266666... mol/m^3
    expect(passMass.estimatedFilmDeltaCMolPerM3).toBeCloseTo(16 / 60, 12);
    expect(passMass.carberryNumber).toBeCloseTo(16 / 600, 12);

    // Low k_c stagnant film fails Mears criterion and handles negative self-inhibiting order n = -1
    const failNegativeOrder = computeMearsExternalMassCriterion({
      observedRateMolPerKgCatS: 0.02,
      bulkDensityKgPerM3: 800,
      pelletRadiusM: 1.5e-3,
      reactionOrder: -1,
      massTransferCoeffMPerS: 0.01,
      bulkConcentrationMolPerM3: 10,
    });
    expect(failNegativeOrder.mearsMassNumber).toBeCloseTo(0.24, 12);
    expect(failNegativeOrder.isExternalMassTransferAbsent).toBe(false);

    // Zero-order reaction starved across external boundary layer (Ca >= 0.95) is flagged
    const zeroOrderStarved = computeMearsExternalMassCriterion({
      observedBedRateMolPerM3S: 120,
      pelletRadiusM: 1.5e-3,
      reactionOrder: 0,
      massTransferCoeffMPerS: 0.01,
      bulkConcentrationMolPerM3: 10,
      bedPorosity: 0.4,
    });
    expect(zeroOrderStarved.mearsMassNumber).toBe(0);
    expect(zeroOrderStarved.carberryNumber).toBeCloseTo(1.0, 12);
    expect(zeroOrderStarved.isExternalMassTransferAbsent).toBe(false);
  });

  it("evaluates Mears external thermal gradient criterion (< 0.15), Anderson intraparticle thermal criterion (< 0.75), and Prater Delta T_max", () => {
    expect(MEARS_THERMAL_GRADIENT_THRESHOLD).toBe(0.15);
    expect(ANDERSON_INTERNAL_THERMAL_THRESHOLD).toBe(0.75);

    const exothermic = computeMearsThermalCriterion({
      observedRateMolPerKgCatS: 0.01,
      pelletDensityKgPerM3: 1500,
      bedPorosity: 0.4, // rho_b = 900 kg/m^3 => bedRate = 9 mol/(m^3*s)
      pelletRadiusM: 1.0e-3,
      deltaHRxnKJPerMol: -160,
      activationEnergyKJPerMol: 85,
      heatTransferCoeffWPerM2K: 250,
      bulkTemperatureK: 500,
      effectiveThermalConductivityWPerMK: 0.4,
      effectiveDiffusivityM2PerS: 2e-6,
      surfaceConcentrationMolPerM3: 5,
    });

    const expectedMearsThermal =
      (160_000 * 9 * 1.0e-3 * 85_000) / (250 * 500 * 500 * GAS_CONSTANT_R_J_PER_MOL_K);
    expect(exothermic.mearsThermalNumber).toBeCloseTo(expectedMearsThermal, 12);
    expect(exothermic.mearsThermalNumber).toBeCloseTo(0.2355413797, 8);
    expect(exothermic.isExternalThermalGradientAbsent).toBe(false);

    // Exothermic surface is hotter than bulk fluid: T_s - T_b = +3.2 K
    expect(exothermic.estimatedFilmDeltaTK).toBeCloseTo(3.2, 12);
    // Prater maximum intraparticle excursion: (160000 * 2e-6 * 5) / 0.4 = +4.0 K
    expect(exothermic.praterMaxDeltaTK).toBeCloseTo(4.0, 12);
    // Thermal Biot number Bi_h,R = 250 * 1e-3 / 0.4 = 0.625
    expect(exothermic.thermalBiotNumber).toBeCloseTo(0.625, 12);
    expect(exothermic.andersonInternalThermalNumber).toBeDefined();
    expect(exothermic.isInternalThermalGradientAbsent).toBe(true); // ~0.181 < 0.75
    expect(exothermic.isCombinedIsothermalValid).toBe(false); // 0.184 * (1 + 5/0.625) = 1.656 >= 0.75

    // Endothermic reaction with explicit J/mol inputs yields negative film Delta T and identical magnitude criterion
    const endothermic = computeMearsThermalCriterion({
      observedBedRateMolPerM3S: 9,
      pelletRadiusM: 1.0e-3,
      deltaHRxnJPerMol: 160_000,
      activationEnergyJPerMol: 85_000,
      heatTransferCoeffWPerM2K: 250,
      bulkTemperatureK: 500,
      bedPorosity: 0.4,
    });
    expect(endothermic.mearsThermalNumber).toBeCloseTo(exothermic.mearsThermalNumber, 13);
    expect(endothermic.estimatedFilmDeltaTK).toBeCloseTo(-3.2, 12);
  });

  it("computes Wakao-Kaguei / Ranz-Marshall film coefficients and runs unified multi-criterion transport audit", () => {
    // Stagnant fluid u = 0 => Re = 0 => Sh = 2, Nu = 2
    const stagnant = computeExternalFilmCoefficients({
      superficialVelocityMPerS: 0,
      particleDiameterM: 2e-3,
      kinematicViscosityM2PerS: 1.5e-5,
      bulkDiffusivityM2PerS: 1.5e-5,
      fluidThermalConductivityWPerMK: 0.03,
      fluidThermalDiffusivityM2PerS: 2.0e-5,
      correlation: "ranz-marshall",
    });
    expect(stagnant.reynoldsNumber).toBe(0);
    expect(stagnant.sherwoodNumber).toBe(2);
    expect(stagnant.nusseltNumber).toBe(2);
    expect(stagnant.massTransferCoeffMPerS).toBeCloseTo(1.5e-2, 12);
    expect(stagnant.heatTransferCoeffWPerM2K).toBeCloseTo(30, 12);

    // Flowing packed-bed with crushed 200-micron catalyst particles -> true intrinsic kinetics
    const film = computeExternalFilmCoefficients({
      superficialVelocityMPerS: 1.2,
      particleDiameterM: 2e-4,
      kinematicViscosityM2PerS: 2.0e-5,
      bulkDiffusivityM2PerS: 2.5e-5,
      fluidThermalConductivityWPerMK: 0.04,
      fluidThermalDiffusivityM2PerS: 2.8e-5,
      correlation: "wakao-kaguei",
    });

    const cleanAudit = evaluateCatalystTransportCriteria({
      observedRateMolPerKgCatS: 5e-3,
      pelletDensityKgPerM3: 1400,
      pelletRadiusM: 1e-4,
      effectiveDiffusivityM2PerS: 2e-6,
      massTransferCoeffMPerS: film.massTransferCoeffMPerS,
      bulkConcentrationMolPerM3: 8,
      reactionOrder: 1,
      heatTransferCoeffWPerM2K: film.heatTransferCoeffWPerM2K!,
      bulkTemperatureK: 520,
      deltaHRxnKJPerMol: -90,
      activationEnergyKJPerMol: 70,
      effectiveThermalConductivityWPerMK: 0.5,
    });
    expect(cleanAudit.isIntrinsicKineticsValid).toBe(true);
    expect(cleanAudit.limitingMechanisms).toEqual([]);

    // Coarse 8 mm pellets in sluggish flow with strongly exothermic fast reaction -> all 4 transport limits triggered
    const limitedAudit = evaluateCatalystTransportCriteria({
      observedRateMolPerKgCatS: 0.15,
      pelletDensityKgPerM3: 1600,
      pelletRadiusM: 4e-3,
      effectiveDiffusivityM2PerS: 2e-7,
      massTransferCoeffMPerS: 0.005,
      bulkConcentrationMolPerM3: 4,
      reactionOrder: 1.5,
      heatTransferCoeffWPerM2K: 25,
      bulkTemperatureK: 480,
      deltaHRxnKJPerMol: -220,
      activationEnergyKJPerMol: 95,
      effectiveThermalConductivityWPerMK: 0.15,
    });
    expect(limitedAudit.isIntrinsicKineticsValid).toBe(false);
    expect(limitedAudit.limitingMechanisms).toEqual([
      "internal_pore_diffusion",
      "external_film_mass_transfer",
      "external_interphase_heat_transfer",
      "internal_intraparticle_heat_transfer",
    ]);
  });

  it("enforces strict RangeError validation against unphysical negative or missing parameters", () => {
    expect(() => computeEffectivenessFactor(-0.1, "sphere")).toThrow(RangeError);
    expect(() => computeEffectivenessFactor(Number.NaN, "slab")).toThrow(RangeError);

    expect(() =>
      computeEffectiveDiffusivity({
        bulkDiffusivityM2PerS: 1e-5,
        porosity: 1.2,
        tortuosity: 3,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeThieleAndEffectiveness({
        pelletRadiusM: 1e-3,
        rateConstantPerPelletVol: 1,
        effectiveDiffusivityM2PerS: 1e-6,
        reactionOrder: 2, // missing surfaceConcentrationMolPerM3
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeWeiszPraterCriterion({
        observedPelletRateMolPerM3S: 1,
        pelletRadiusM: 0,
        effectiveDiffusivityM2PerS: 1e-6,
        surfaceConcentrationMolPerM3: 10,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeMearsThermalCriterion({
        observedBedRateMolPerM3S: 5,
        pelletRadiusM: 1e-3,
        deltaHRxnKJPerMol: -100,
        activationEnergyKJPerMol: 60,
        heatTransferCoeffWPerM2K: 100,
        bulkTemperatureK: -10,
      }),
    ).toThrow(RangeError);
  });
});
