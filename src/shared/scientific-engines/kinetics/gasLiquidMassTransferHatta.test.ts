import { describe, expect, it } from "vitest";
import {
  analyzeGasLiquidMassTransferRegime,
  ATM_TO_BAR,
  BAR_TO_PA,
  BUILT_IN_AQUEOUS_GASES,
  celsiusToKelvin,
  computeGasSolubility,
  computeHattaAndEnhancement,
  computeVolumetricMassTransferRate,
  GAS_CONSTANT_R_J_PER_MOL_K,
  kelvinToCelsius,
  solveVanKrevelenHoftijzerEnhancement,
  waterSaturationVaporPressureBar,
} from "./gasLiquidMassTransferHatta.js";

describe("gasLiquidMassTransferHatta physical-chemistry & reaction-engineering engine", () => {
  it("computes temperature- & electrolyte-corrected Henry solubilities for O2, H2, and CO2 in water", () => {
    expect(celsiusToKelvin(25)).toBeCloseTo(298.15, 10);
    expect(kelvinToCelsius(353.15)).toBeCloseTo(80.0, 10);

    // 1. Standard 25 °C, 1 bar pure-gas benchmarks (Sander / NIST compilation)
    const co2At25 = computeGasSolubility({ gas: "CO2", temperatureC: 25, partialPressureBar: 1.0 });
    const o2At25 = computeGasSolubility({ gas: "O2", temperatureC: 25, partialPressureBar: 1.0 });
    const h2At25 = computeGasSolubility({ gas: "H2", temperatureC: 25, partialPressureBar: 1.0 });

    expect(co2At25.equilibriumConcentrationMmolPerL).toBeCloseTo(34.0, 8);
    expect(o2At25.equilibriumConcentrationMmolPerL).toBeCloseTo(1.3, 8);
    expect(h2At25.equilibriumConcentrationMmolPerL).toBeCloseTo(0.78, 8);
    expect(co2At25.henryMolPerM3Pa).toBeCloseTo(3.4e-4, 10);
    expect(co2At25.dimensionlessHenryCC).toBeCloseTo(
      3.4e-4 * GAS_CONSTANT_R_J_PER_MOL_K * 298.15,
      8,
    );

    // 2. Exothermic dissolution: heating CO2 in water from 25 °C to 80 °C lowers H^cp via van 't Hoff
    const co2At80 = computeGasSolubility({ gas: "CO2", temperatureC: 80, partialPressureBar: 1.0 });
    const expectedHenryCo2At80 =
      BUILT_IN_AQUEOUS_GASES.CO2.henryRefMolPerLBar *
      Math.exp(2400 * (1 / 353.15 - 1 / 298.15));
    expect(co2At80.henryMolPerLBar).toBeCloseTo(expectedHenryCo2At80, 11);
    expect(co2At80.henryMolPerLBar).toBeLessThan(co2At25.henryMolPerLBar * 0.35);
    // Wilke-Chang liquid diffusivity increases substantially upon heating to 80 °C
    expect(co2At80.liquidDiffusivityM2PerS!).toBeGreaterThan(
      co2At25.liquidDiffusivityM2PerS! * 2.5,
    );

    // 3. Wet-air dissolved oxygen benchmark at 1 atm, 25 °C (y_O2 = 0.20946, water vapor subtracted)
    const pSat25Bar = waterSaturationVaporPressureBar(298.15);
    expect(pSat25Bar).toBeCloseTo(0.03169, 4);
    const airDo = computeGasSolubility({
      gas: "O2",
      temperatureC: 25,
      totalPressureAtm: 1.0,
      gasMoleFraction: 0.20946,
      subtractWaterVaporPressure: true,
    });
    expect(airDo.partialPressureBar).toBeCloseTo((ATM_TO_BAR - pSat25Bar) * 0.20946, 8);
    expect(airDo.equilibriumConcentrationMgPerL!).toBeGreaterThan(8.2);
    expect(airDo.equilibriumConcentrationMgPerL!).toBeLessThan(8.8);

    // 4. Sechenov salting-out in 0.5 M KHCO3 electrolyte (K_S = 0.13 L/mol)
    const saltedCo2 = computeGasSolubility({
      gas: "CO2",
      temperatureC: 25,
      partialPressureBar: 1.0,
      sechenovKsLPerMol: 0.13,
      saltConcentrationMolPerL: 0.5,
    });
    expect(saltedCo2.sechenovFactor).toBeCloseTo(Math.pow(10, -0.065), 11);
    expect(saltedCo2.henryMolPerLBar).toBeCloseTo(
      co2At25.henryMolPerLBar * Math.pow(10, -0.065),
      11,
    );
  });

  it("handles endothermic H2 dissolution in organic solvents (ΔH_sol° > 0) and exact pressure unit conversions", () => {
    // High-pressure H2 hydrogenation in an organic solvent where ΔH_sol° = +4.8 kJ/mol (> 0 => solubility increases with T)
    const h2Org25 = computeGasSolubility({
      henryRefMolPerLBar: 3.6e-3,
      deltaHSolutionKJPerMol: 4.8,
      temperatureC: 25,
      partialPressureAtm: 10,
      molarMassGPerMol: 2.01588,
    });
    const h2Org100 = computeGasSolubility({
      henryRefMolPerLBar: 3.6e-3,
      deltaHSolutionKJPerMol: 4.8,
      temperatureC: 100,
      partialPressureBar: 10 * ATM_TO_BAR,
      molarMassGPerMol: 2.01588,
    });
    const h2Org100Pa = computeGasSolubility({
      henryRefMolPerLBar: 3.6e-3,
      deltaHSolutionKJPerMol: 4.8,
      temperatureK: 373.15,
      partialPressurePa: 10 * ATM_TO_BAR * BAR_TO_PA,
      molarMassGPerMol: 2.01588,
    });

    expect(h2Org25.vanTHoffSlopeK).toBeLessThan(0);
    expect(h2Org100.henryMolPerLBar).toBeGreaterThan(h2Org25.henryMolPerLBar * 1.45);
    expect(h2Org100.equilibriumConcentrationMolPerL).toBeCloseTo(
      h2Org100Pa.equilibriumConcentrationMolPerL,
      12,
    );
  });

  it("evaluates volumetric k_L a physical transfer rate, film thickness δ_L, hinterland ratio Al, and t_95", () => {
    const kL = 2.0e-4; // m/s
    const a = 250; // m^-1 => k_L a = 0.05 s^-1
    const diffA = 2.1e-9; // m^2/s => δ_L = 10.5 µm
    const cStar = 6.5e-3; // 6.5 mM (O2 at 5 bar)
    const cBulk = 1.5e-3; // 1.5 mM
    const holdup = 0.84;

    const mt = computeVolumetricMassTransferRate({
      equilibriumConcentrationMolPerL: cStar,
      bulkConcentrationMolPerL: cBulk,
      kLMPerS: kL,
      interfacialAreaPerM: a,
      diffusivityAM2PerS: diffA,
      liquidHoldup: holdup,
    });

    expect(mt.kLaPerS).toBeCloseTo(0.05, 12);
    expect(mt.filmThicknessM!).toBeCloseTo(1.05e-5, 12);
    expect(mt.hinterlandRatioAl!).toBeCloseTo(holdup / (a * 1.05e-5), 9); // 320
    expect(mt.drivingForceMolPerL).toBeCloseTo(5.0e-3, 12);
    expect(mt.transferRateMolPerLS).toBeCloseTo(0.05 * 5.0e-3, 12);
    expect(mt.transferRateMolPerM3S).toBeCloseTo(0.25, 10);
    expect(mt.maxTransferRateMolPerLS).toBeCloseTo(0.05 * 6.5e-3, 12);
    expect(mt.characteristicTransferTimeS).toBeCloseTo(20, 10);
    expect(mt.saturationTime95S).toBeCloseTo(Math.log(20) / 0.05, 10);

    // Resolving a from (kLaPerS, kLMPerS) yields identical geometry
    const mtFromKla = computeVolumetricMassTransferRate({
      equilibriumConcentrationMolPerL: cStar,
      bulkConcentrationMolPerL: cBulk,
      kLaPerS: 0.05,
      kLMPerS: kL,
      diffusivityAM2PerS: diffA,
      liquidHoldup: holdup,
    });
    expect(mtFromKla.interfacialAreaPerM!).toBeCloseTo(250, 10);
    expect(mtFromKla.hinterlandRatioAl!).toBeCloseTo(mt.hinterlandRatioAl!, 10);
  });

  it("matches exact analytical pseudo-first-order enhancement E = Ha / tanh(Ha) and Danckwerts sqrt(1 + Ha^2)", () => {
    const diffA = 2.0e-9;
    const kL = 1.0e-4; // Ha = sqrt(k1 * 2e-9) / 1e-4 = sqrt(0.2 * k1)

    // Tiny Ha = 1e-6 (k1 = 5e-12 s^-1): verifies cancellation-free Taylor limit E - 1 ≈ Ha^2 / 3
    const tiny = computeHattaAndEnhancement({
      kLMPerS: kL,
      diffusivityAM2PerS: diffA,
      k1PerS: 5e-12,
    });
    expect(tiny.hattaNumber).toBeCloseTo(1e-6, 15);
    expect(tiny.enhancementFactorE - 1).toBeCloseTo(1e-12 / 3, 16);
    expect(tiny.hattaRegime).toBe("slow");

    // Intermediate Ha = 1.0 (k1 = 5 s^-1)
    const midTwoFilm = computeHattaAndEnhancement({
      kLMPerS: kL,
      diffusivityAM2PerS: diffA,
      k1PerS: 5,
      filmModel: "two_film",
    });
    const midDanckwerts = computeHattaAndEnhancement({
      kLMPerS: kL,
      diffusivityAM2PerS: diffA,
      k1PerS: 5,
      filmModel: "danckwerts",
    });
    expect(midTwoFilm.hattaNumber).toBeCloseTo(1.0, 12);
    expect(midTwoFilm.enhancementFactorE).toBeCloseTo(1 / Math.tanh(1), 12);
    expect(midTwoFilm.hattaRegime).toBe("moderate");
    expect(midDanckwerts.enhancementFactorE).toBeCloseTo(Math.SQRT2, 12);

    // Fast pseudo-first-order Ha = 20 (k1 = 2000 s^-1): E -> Ha
    const fastPfo = computeHattaAndEnhancement({
      kLMPerS: kL,
      diffusivityAM2PerS: diffA,
      k1PerS: 2000,
    });
    expect(fastPfo.hattaNumber).toBeCloseTo(20.0, 11);
    expect(fastPfo.instantaneousEnhancementEi).toBe(Number.POSITIVE_INFINITY);
    expect(fastPfo.enhancementFactorE).toBeCloseTo(20.0, 11);
    expect(fastPfo.hattaRegime).toBe("fast");
  });

  it("solves the implicit Van Krevelen–Hoftijzer equation accurately across B-depletion and instantaneous E_i limits", () => {
    const ei = 8.0;
    const testHaValues = [0.1, 0.8, 2.5, 6.0, 15.0, 50.0, 120.0];
    let prevE = 1.0;

    for (const ha of testHaValues) {
      const e = solveVanKrevelenHoftijzerEnhancement(ha, ei, "two_film");
      expect(e).toBeGreaterThan(prevE);
      expect(e).toBeLessThan(ei);

      // Verify exact satisfaction of transcendental equation E = gamma / tanh(gamma)
      const gamma = ha * Math.sqrt((ei - e) / (ei - 1));
      const rhs = gamma < 1e-5 ? 1 + (gamma * gamma) / 3 : gamma / Math.tanh(gamma);
      expect(Math.abs(e - rhs)).toBeLessThan(1e-12);
      prevE = e;
    }

    // At Ha = 120 = 15 * E_i (well into instantaneous regime Ha >= 5 * E_i), E approaches E_i (> 99.5% of E_i)
    const inst = computeHattaAndEnhancement({
      kLMPerS: 1.0e-4,
      diffusivityAM2PerS: 2.0e-9,
      diffusivityBM2PerS: 1.4e-9,
      interfacialConcentrationAMolPerL: 0.01,
      bulkConcentrationBMolPerL: 0.1, // E_i = 1 + (1.4e-9 * 0.1) / (1 * 2.0e-9 * 0.01) = 8.0
      stoichiometricCoeffB: 1,
      k2LPerMolS: 7.2e5, // k1' = 7.2e4 => Ha = sqrt(7.2e4 * 2e-9) / 1e-4 = 120
    });
    expect(inst.instantaneousEnhancementEi).toBeCloseTo(8.0, 11);
    expect(inst.hattaNumber).toBeCloseTo(120.0, 10);
    expect(inst.hattaRegime).toBe("instantaneous");
    expect(inst.enhancementFactorE).toBeGreaterThan(7.96);
    expect(inst.enhancementFactorE).toBeLessThan(8.0);
    expect(inst.filmDepletionFractionB).toBeGreaterThan(0.994);
  });

  it("discriminates slow kinetic-controlled vs slow mass-transfer-starved regimes at Ha < 0.3", () => {
    // Homogeneous aerobic O2 oxidation at 25 °C, 1 bar O2 (C_A* = 1.3 mM, D_A = 2.1e-9 m²/s)
    // Intrinsic pseudo-first-order rate constant k1 = 0.012 s^-1, k_L = 1.5e-4 m/s:
    // Ha = sqrt(0.012 * 2.1e-9) / 1.5e-4 = 0.03347 < 0.3 (strictly slow Hatta regime, E ≈ 1.0004!)
    const solubility = { gas: "O2" as const, temperatureC: 25, partialPressureBar: 1.0 };

    // Case A: Well-sparged autoclave (a = 2000 m^-1 => k_L a = 0.30 s^-1 => Da_GL = 0.012 / 0.30 = 0.04 <= 0.1)
    const kineticRun = analyzeGasLiquidMassTransferRegime({
      solubility,
      kLMPerS: 1.5e-4,
      interfacialAreaPerM: 2000,
      k1PerS: 0.012,
    });

    const ha = kineticRun.hattaNumber;
    const exactFilmBulkRatioA =
      1 / (Math.cosh(ha) + (kineticRun.hinterlandRatioAl - 1) * ha * Math.sinh(ha));
    expect(kineticRun.hattaNumber).toBeLessThan(0.04);
    expect(kineticRun.hattaRegime).toBe("slow");
    expect(kineticRun.controllingRegime).toBe("kinetic_controlled");
    expect(kineticRun.isMassTransferStarved).toBe(false);
    expect(kineticRun.bulkSaturationFraction).toBeCloseTo(exactFilmBulkRatioA, 13);
    expect(kineticRun.bulkSaturationFraction).toBeCloseTo(1 / (1 + 0.04), 2);
    expect(kineticRun.actualAbsorptionReactionRateMolPerLS).toBeCloseTo(
      kineticRun.intrinsicSaturationRateMolPerLS / 1.04,
      6,
    );

    // Case B: Unsparged round-bottom flask headspace (same k_L = 1.5e-4 m/s, small a = 4 m^-1 => k_L a = 6e-4 s^-1)
    // Ha is STILL 0.03347 < 0.3 (E ≈ 1), yet Da_GL = 0.012 / 6e-4 = 20 >= 10 => severe O2 starvation in bulk!
    const starvedFlask = analyzeGasLiquidMassTransferRegime({
      solubility,
      kLMPerS: 1.5e-4,
      interfacialAreaPerM: 4,
      k1PerS: 0.012,
    });

    expect(starvedFlask.hattaNumber).toBeCloseTo(kineticRun.hattaNumber, 12);
    expect(starvedFlask.hattaRegime).toBe("slow");
    expect(starvedFlask.controllingRegime).toBe("mass_transfer_starved");
    expect(starvedFlask.isMassTransferStarved).toBe(true);
    expect(starvedFlask.bulkSaturationFraction).toBeCloseTo(1 / 21, 3);
    // Rate is capped near k_L a * C_A* (20/(1+20) = 95.2% of physical k_L a ceiling)
    expect(starvedFlask.actualAbsorptionReactionRateMolPerLS).toBeCloseTo(
      (20 / 21) * starvedFlask.maxPhysicalTransferRateMolPerLS,
      8,
    );
  });

  it("classifies moderate, fast film-reaction, and instantaneous counter-diffusion CO2 absorption regimes", () => {
    const baseCo2 = {
      solubility: { gas: "CO2" as const, temperatureC: 25, partialPressureBar: 0.5 }, // C_A* = 0.017 M
      kLMPerS: 1.2e-4,
      interfacialAreaPerM: 300, // k_L a = 0.036 s^-1
    };

    // 1. Moderate regime (Ha ≈ 1.2)
    const moderate = analyzeGasLiquidMassTransferRegime({
      ...baseCo2,
      k2LPerMolS: 10.8,
      bulkConcentrationBMolPerL: 1.0, // large B excess => E_i ≈ 60
    });
    expect(moderate.hattaNumber).toBeGreaterThan(0.3);
    expect(moderate.hattaNumber).toBeLessThan(3.0);
    expect(moderate.hattaRegime).toBe("moderate");
    expect(moderate.controllingRegime).toBe("mixed_kinetic_mass_transfer");

    // 2. Fast pseudo-first-order film reaction (Ha ≈ 8.0 << E_i ≈ 177): rate scales linearly with area a, independent of k_L!
    const fastArea300 = analyzeGasLiquidMassTransferRegime({
      ...baseCo2,
      k2LPerMolS: 160,
      bulkConcentrationBMolPerL: 3.0,
    });
    const fastHigherKlSameArea = analyzeGasLiquidMassTransferRegime({
      ...baseCo2,
      kLMPerS: 1.8e-4, // +50% k_L at fixed interfacial area a = 300 m^-1
      k2LPerMolS: 160,
      bulkConcentrationBMolPerL: 3.0,
    });
    expect(fastArea300.hattaRegime).toBe("fast");
    expect(fastArea300.controllingRegime).toBe("fast_film_reaction");
    expect(fastArea300.bulkConcentrationAMolPerL).toBeLessThan(1e-5);
    // In fast pseudo-first-order film reaction, R ≈ a * C_A* * sqrt(k_2 * C_B * D_A), nearly invariant to k_L!
    const relRateChangeWithKl =
      Math.abs(
        fastHigherKlSameArea.actualAbsorptionReactionRateMolPerLS -
          fastArea300.actualAbsorptionReactionRateMolPerLS,
      ) / fastArea300.actualAbsorptionReactionRateMolPerLS;
    expect(relRateChangeWithKl).toBeLessThan(0.03);

    // 3. Instantaneous counter-diffusion regime (low C_B = 0.051 M => E_i = 4.0, very fast k_2 = 1.5e6 => Ha >> 5 * E_i):
    // Doubling k_2 leaves the diffusion-plane rate virtually unchanged (< 0.5% difference)!
    const inst1 = analyzeGasLiquidMassTransferRegime({
      ...baseCo2,
      k2LPerMolS: 1.5e6,
      bulkConcentrationBMolPerL: 0.051,
      diffusivityBM2PerS: 1.92e-9,
      stoichiometricCoeffB: 1,
    });
    const inst2DoubledK = analyzeGasLiquidMassTransferRegime({
      ...baseCo2,
      k2LPerMolS: 3.0e6,
      bulkConcentrationBMolPerL: 0.051,
      diffusivityBM2PerS: 1.92e-9,
      stoichiometricCoeffB: 1,
    });
    expect(inst1.instantaneousEnhancementEi).toBeCloseTo(4.0, 6);
    expect(inst1.hattaRegime).toBe("instantaneous");
    expect(inst1.controllingRegime).toBe("instantaneous_diffusion_controlled");
    expect(inst1.enhancementFactorE).toBeCloseTo(4.0, 1);
    expect(
      Math.abs(
        inst2DoubledK.actualAbsorptionReactionRateMolPerLS -
          inst1.actualAbsorptionReactionRateMolPerLS,
      ) / inst1.actualAbsorptionReactionRateMolPerLS,
    ).toBeLessThan(0.005);
  });

  it("solves coupled gas-film + liquid-film resistances and Hikita-Asai generalized (m, n)-th order Hatta numbers", () => {
    // 1. Coupled two-film absorption with finite k_G a: verify interfacial flux continuity R_gas = R_liquid
    const kGa = 5.0e-3; // mol / (L * s * bar)
    const pBulkBar = 0.2;
    const coupled = analyzeGasLiquidMassTransferRegime({
      solubility: { gas: "CO2", temperatureC: 25, partialPressureBar: pBulkBar },
      kLMPerS: 2.0e-4,
      interfacialAreaPerM: 400, // k_L a = 0.08 s^-1
      kGaMolPerLSBar: kGa,
      k1PerS: 800, // fast reaction in film enhances liquid conductance, shifting resistance partly to gas film
    });

    const pInterfacialBar =
      coupled.interfacialConcentrationAMolPerL / coupled.solubilityResult!.henryMolPerLBar;
    const gasSideFlux = kGa * (pBulkBar - pInterfacialBar);

    expect(coupled.interfacialConcentrationAMolPerL).toBeLessThan(
      coupled.equilibriumConcentrationAMolPerL,
    );
    expect(gasSideFlux).toBeCloseTo(coupled.actualAbsorptionReactionRateMolPerLS, 9);
    expect(coupled.gasFilmResistanceFraction + coupled.liquidFilmResistanceFraction).toBeCloseTo(
      1.0,
      12,
    );
    expect(coupled.gasFilmResistanceFraction).toBeGreaterThan(0.2);

    // 2. Hikita-Asai generalized (m = 2, n = 1) reaction order: Ha = sqrt((2/3) * k_{2,1} * C_Ai * C_B * D_A) / k_L
    const k21 = 450; // L^2 mol^-2 s^-1
    const cAi = 0.02;
    const cB = 0.5;
    const diffA = 2.4e-9;
    const kL = 1.0e-4;
    const genHatta = computeHattaAndEnhancement({
      kLMPerS: kL,
      diffusivityAM2PerS: diffA,
      interfacialConcentrationAMolPerL: cAi,
      rateConstant: k21,
      orderA: 2,
      orderB: 1,
      bulkConcentrationBMolPerL: cB,
    });
    const expectedHa = Math.sqrt((2 / 3) * k21 * cAi * cB * diffA) / kL;
    expect(genHatta.hattaNumber).toBeCloseTo(expectedHa, 12);
  });

  it("enforces strict physical and mathematical domain validation on invalid inputs", () => {
    expect(() => celsiusToKelvin(-273.15)).toThrow(RangeError);
    expect(() => kelvinToCelsius(0)).toThrow(RangeError);

    // Conflicting temperature or pressure inputs
    expect(() =>
      computeGasSolubility({ gas: "O2", temperatureK: 300, temperatureC: 25 }),
    ).toThrow(RangeError);
    expect(() =>
      computeGasSolubility({ gas: "O2", partialPressureBar: 1, partialPressureAtm: 1 }),
    ).toThrow(RangeError);

    // Inconsistent (k_L, a, k_L a) triplet
    expect(() =>
      computeVolumetricMassTransferRate({
        equilibriumConcentrationMolPerL: 1e-3,
        kLMPerS: 1e-4,
        interfacialAreaPerM: 100,
        kLaPerS: 0.05, // 1e-4 * 100 = 0.01 != 0.05
      }),
    ).toThrow(RangeError);

    // Unphysical liquid holdup outside (0, 1]
    expect(() =>
      computeVolumetricMassTransferRate({
        equilibriumConcentrationMolPerL: 1e-3,
        kLaPerS: 0.02,
        liquidHoldup: 1.2,
      }),
    ).toThrow(RangeError);

    // Hikita-Asai order m <= -1 or missing C_B when k_2 is used
    expect(() =>
      computeHattaAndEnhancement({
        kLMPerS: 1e-4,
        diffusivityAM2PerS: 2e-9,
        interfacialConcentrationAMolPerL: 1e-3,
        rateConstant: 1,
        orderA: -1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeHattaAndEnhancement({
        kLMPerS: 1e-4,
        diffusivityAM2PerS: 2e-9,
        interfacialConcentrationAMolPerL: 1e-3,
        k2LPerMolS: 10,
      }),
    ).toThrow(RangeError);
  });
});
