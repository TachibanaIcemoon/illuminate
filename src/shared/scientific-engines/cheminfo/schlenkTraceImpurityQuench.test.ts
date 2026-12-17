import { describe, expect, it } from "vitest";
import {
  AMBIENT_AIR_O2_PPM,
  computeSchlenkEvacuateBackfillCycles,
  computeSchlenkTraceImpurityQuench,
  formatSchlenkTraceImpurityMarkdown,
  IDEAL_GAS_CONSTANT_L_ATM_PER_MOL_K,
  WATER_MOLAR_MASS_G_PER_MOL,
} from "./schlenkTraceImpurityQuench.js";

describe("schlenkTraceImpurityQuench cheminformatics engine", () => {
  it("computes negligible catalyst poisoning in an ultra-dry glovebox setup (3 ppm KF THF, 0.5 ppm O2)", () => {
    const result = computeSchlenkTraceImpurityQuench({
      substrateMmol: 1.0,
      catalystLoadingMolPercent: 2.0, // 20 umol active catalyst
      solventPreset: "THF", // density = 0.889 g/mL
      solventVolumeMl: 5.0,
      karlFischerWaterPpm: 3.0,
      flaskVolumeMl: 25.0, // 20 mL headspace
      headspaceO2Ppm: 0.5,
      temperatureC: 25,
      pressureAtm: 1.0,
    });

    // Active catalyst = 1000 umol * 0.02 = 20 umol
    expect(result.substrateUmol).toBe(1000);
    expect(result.activeCatalystUmol).toBe(20);

    // H2O = (5.0 * 0.889 g * 3.0 ug/g) / 18.01528 g/mol = 13.335 / 18.01528 = 0.740205 umol
    const expectedWaterUmol = (5.0 * 0.889 * 3.0) / WATER_MOLAR_MASS_G_PER_MOL;
    expect(result.solventMassG).toBe(4.445);
    expect(result.waterMassUg).toBe(13.335);
    expect(result.waterUmol).toBeCloseTo(expectedWaterUmol, 6);

    // Headspace O2 = (1.0 atm * 0.020 L) / (0.08205736608 * 298.15 K) * 0.5 ppm
    const expectedHeadspaceO2Umol =
      ((1.0 * 0.02) / (IDEAL_GAS_CONSTANT_L_ATM_PER_MOL_K * 298.15)) * 0.5;
    expect(result.headspaceVolumeMl).toBe(20);
    expect(result.headspaceO2Umol).toBeCloseTo(expectedHeadspaceO2Umol, 8);

    // Total poisoned ~ 0.7406 / 20 = 3.703% (< 5% -> negligible)
    expect(result.percentCatalystPoisoned).toBeCloseTo(
      ((expectedWaterUmol + expectedHeadspaceO2Umol) / 20) * 100,
      5,
    );
    expect(result.riskLevel).toBe("negligible");
    expect(result.dominantPoisonSource).toBe("H2O");
    expect(result.sieveRecommendation.dryingRequired).toBe(false);
    expect(result.sieveRecommendation.recommendedSieveMassG).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it("identifies lethal H2O overkill on microscale low-loading cross-coupling and recommends Williams-Lawton 10% w/v 3A sieves", () => {
    // Classic bench failure: 0.1 mmol substrate, 1 mol% Ni(cod)2 (1.0 umol) in 2.0 mL "punctured" 50 ppm THF
    const result = computeSchlenkTraceImpurityQuench({
      substrateMmol: 0.1,
      catalystLoadingMolPercent: 1.0, // 1.0 umol catalyst
      solventPreset: "THF",
      solventVolumeMl: 2.0,
      karlFischerWaterPpm: 50,
      flaskVolumeMl: 10.0,
      headspaceO2Ppm: 2.0,
      targetWaterPpm: 1.0,
    });

    // 2.0 mL * 0.889 g/mL * 50 ppm = 88.9 ug H2O -> 4.9347 umol H2O vs 1.0 umol catalyst (~493.5% overkill!)
    expect(result.activeCatalystUmol).toBe(1);
    expect(result.waterUmol).toBeCloseTo(88.9 / WATER_MOLAR_MASS_G_PER_MOL, 5);
    expect(result.percentCatalystPoisoned).toBe(100);
    expect(result.unclampedPoisonPercent).toBeGreaterThan(490);
    expect(result.remainingActiveCatalystUmol).toBe(0);
    expect(result.effectiveRemainingCatalystMolPercent).toBe(0);
    expect(result.riskLevel).toBe("lethal");
    expect(result.dominantPoisonSource).toBe("H2O");

    // Williams-Lawton 10% w/v kinetic floor: 2.0 mL * 0.10 g/mL = 0.20 g (200 mg) 3A sieves
    expect(result.sieveRecommendation.dryingRequired).toBe(true);
    expect(result.sieveRecommendation.recommendedSieveType).toBe("3A");
    expect(result.sieveRecommendation.kineticStandardSieveMassG).toBe(0.2);
    expect(result.sieveRecommendation.recommendedSieveMassG).toBe(0.2);
    expect(result.sieveRecommendation.recommendedSieveMassMg).toBe(200);
    // Drying down to 1.0 ppm lowers H2O to ~0.0987 umol -> ~9.9% projected catalyst loss!
    expect(
      result.sieveRecommendation.projectedPercentCatalystPoisonedAfterDrying,
    ).toBeLessThan(11);
  });

  it("models 2:1 RM + O2 oxygenation stoichiometry for organolithium/Grignard reagents and cryogenic (-78 °C) gas density", () => {
    // 0.2 mmol substrate, 110 mol% n-BuLi (220 umol) in 5 mL dry THF (2 ppm H2O) inside a poorly purged 55 mL flask (2000 ppm O2) at -78 °C
    const result = computeSchlenkTraceImpurityQuench({
      substrateMmol: 0.2,
      catalystLoadingMolPercent: 110, // 220 umol RLi
      catalystClass: "organolithium_grignard",
      solventPreset: "THF",
      solventVolumeMl: 5.0,
      karlFischerWaterPpm: 2.0,
      flaskVolumeMl: 55.0, // 50 mL headspace
      headspaceO2Ppm: 2000,
      temperatureC: -78, // 195.15 K
      pressureAtm: 1.0,
    });

    expect(result.catalystQuenchedPerMolH2O).toBe(1);
    expect(result.catalystQuenchedPerMolO2).toBe(2);
    expect(result.temperatureK).toBe(195.15);

    const expectedO2Umol =
      ((1.0 * 0.05) / (IDEAL_GAS_CONSTANT_L_ATM_PER_MOL_K * 195.15)) * 2000;
    expect(result.headspaceO2Umol).toBeCloseTo(expectedO2Umol, 6);
    // 2 mol RLi quenched per 1 mol O2
    expect(result.catalystPoisonCapacityFromO2Umol).toBeCloseTo(
      2 * expectedO2Umol,
      6,
    );
    expect(result.dominantPoisonSource).toBe("O2");
    expect(result.compensatingCatalystLoadingMolPercent).toBeCloseTo(
      110 + (result.totalPoisonCapacityUmol / 200) * 100,
      5,
    );
  });

  it("ignores H2O protonolysis for water-tolerant air-sensitive catalysts while capturing dissolved + headspace O2", () => {
    // Aqueous/biphasic Suzuki or photoredox: 500 ppm H2O is innocent, but un-degassed solvent holds 2.0 mM dissolved O2
    const result = computeSchlenkTraceImpurityQuench({
      substrateMmol: 0.5,
      catalystLoadingMolPercent: 2.0, // 10 umol Pd(0)
      catalystClass: "air_sensitive_water_tolerant",
      solventPreset: "1,4-dioxane",
      solventVolumeMl: 4.0,
      karlFischerWaterPpm: 500,
      flaskVolumeMl: 20.0,
      headspaceO2Ppm: 150,
      dissolvedO2Mm: 2.0, // 4.0 mL * 2.0 umol/mL = 8.0 umol dissolved O2
    });

    expect(result.catalystQuenchedPerMolH2O).toBe(0);
    expect(result.catalystPoisonCapacityFromH2OUmol).toBe(0);
    expect(result.percentPoisonedByH2O).toBe(0);
    expect(result.dissolvedO2Umol).toBe(8);
    expect(result.totalO2Umol).toBeGreaterThan(8.05);
    expect(result.percentCatalystPoisoned).toBeGreaterThan(80);
    expect(result.riskLevel).toBe("lethal");
    expect(result.dominantPoisonSource).toBe("O2");
    // Even after drying solvent, O2 bottleneck (>80% poisoned) must trigger degassing warning
    expect(
      result.warnings.some((w) => w.includes("O2 headspace/degassing bottleneck")),
    ).toBe(true);
  });

  it("scales molecular sieve mass above 10% w/v via thermodynamic adsorption capacity on heavily wet solvent and flags sequential drying", () => {
    // 100 mL wet reagent-grade THF (4500 ppm = 0.45 wt% H2O) dried down to 5 ppm
    const result = computeSchlenkTraceImpurityQuench({
      substrateMmol: 10.0,
      catalystLoadingMolPercent: 1.0,
      solventPreset: "THF", // 88.9 g solvent
      solventVolumeMl: 100.0,
      karlFischerWaterPpm: 4500,
      flaskVolumeMl: 250.0,
      headspaceO2Ppm: 5.0,
      targetWaterPpm: 5.0,
      sieveEffectiveCapacityWtPercent: 5.0,
      sieveSafetyFactor: 3.0,
    });

    // Water to remove = 88.9 g * 4495e-6 = 0.3996055 g (399.6055 mg)
    // Stoichiometric min @ 5 wt% = 0.3996055 / 0.05 = 7.99211 g
    // Capacity-based @ 3x safety = 23.97633 g > 2 * 10.0 g kinetic standard!
    const sieve = result.sieveRecommendation;
    expect(sieve.waterToRemoveMg).toBeCloseTo(399.6055, 4);
    expect(sieve.stoichiometricMinimumSieveMassG).toBeCloseTo(7.99211, 5);
    expect(sieve.capacityBasedSieveMassG).toBeCloseTo(23.97633, 5);
    expect(sieve.kineticStandardSieveMassG).toBe(10);
    expect(sieve.recommendedSieveMassG).toBeCloseTo(23.97633, 5);
    expect(sieve.requireSequentialBatchDrying).toBe(true);
    expect(
      result.warnings.some((w) => w.includes("dry sequentially")),
    ).toBe(true);
  });

  it("enforces 3A vs 4A solvent pore rules and warns against alkali-metal drying on halogenated DCM", () => {
    const dcm = computeSchlenkTraceImpurityQuench({
      substrateMmol: 1.0,
      catalystLoadingMolPercent: 5.0,
      solventPreset: "DCM",
      solventVolumeMl: 10.0,
      karlFischerWaterPpm: 40,
      flaskVolumeMl: 25.0,
      headspaceO2Ppm: 5.0,
    });
    expect(dcm.solventDensityGPerMl).toBe(1.326);
    expect(dcm.sieveRecommendation.recommendedSieveType).toBe("3A");
    expect(
      dcm.warnings.some((w) =>
        w.includes("Halogenated solvent hazard") && w.includes("benzophenone"),
      ),
    ).toBe(true);

    const hexane = computeSchlenkTraceImpurityQuench({
      substrateMmol: 1.0,
      catalystLoadingMolPercent: 5.0,
      solventPreset: "hexane",
      solventVolumeMl: 10.0,
      karlFischerWaterPpm: 25,
      flaskVolumeMl: 25.0,
      headspaceO2Ppm: 1.0,
    });
    expect(hexane.solventDensityGPerMl).toBe(0.659);
    expect(hexane.sieveRecommendation.recommendedSieveType).toBe("4A");
  });

  it("handles zero-headspace completely filled ampoules and dimeric precatalysts (activeCatalystFraction = 2)", () => {
    // 0.5 mmol substrate, 0.5 mol% [Ir(cod)Cl]2 dimer -> 1.0 mol% active Ir centers = 5.0 umol Ir
    const result = computeSchlenkTraceImpurityQuench({
      substrateMmol: 0.5,
      catalystLoadingMolPercent: 0.5,
      activeCatalystFraction: 2.0,
      solventName: "2-MeTHF",
      solventDensityGPerMl: 0.854,
      solventVolumeMl: 4.0,
      karlFischerWaterPpm: 0,
      flaskVolumeMl: 4.0, // zero headspace
      headspaceO2Ppm: AMBIENT_AIR_O2_PPM,
    });

    expect(result.activeCatalystUmol).toBe(5);
    expect(result.headspaceVolumeMl).toBe(0);
    expect(result.headspaceTotalGasMmol).toBe(0);
    expect(result.headspaceO2Umol).toBe(0);
    expect(result.percentCatalystPoisoned).toBe(0);
    expect(result.dominantPoisonSource).toBe("none");
    expect(result.riskLevel).toBe("negligible");
  });

  it("solves Schlenk manifold evacuate-backfill cycle O2 attenuation and unreachable cylinder-purity floors", () => {
    // High-vac Schlenk manifold (1.0 Torr oil pump, 760 Torr backfill with 2.0 ppm O2 N2, 3 cycles from air)
    const highVac = computeSchlenkEvacuateBackfillCycles({
      vacuumPressureTorr: 1.0,
      backfillPressureTorr: 760,
      inertGasO2Ppm: 2.0,
      cycles: 3,
      targetO2Ppm: 5.0,
    });

    expect(highVac.cycleProfileO2Ppm).toHaveLength(4);
    expect(highVac.cycleProfileO2Ppm[0]).toBe(AMBIENT_AIR_O2_PPM);
    // Cycle 1: 209500/760 + (759/760)*2 = 277.655 ppm
    expect(highVac.cycleProfileO2Ppm[1]).toBeCloseTo(277.65526, 4);
    // Cycle 2: ~2.3627 ppm (already <= 5.0 ppm!)
    expect(highVac.cycleProfileO2Ppm[2]).toBeCloseTo(2.3627, 3);
    // Cycle 3: ~2.0005 ppm
    expect(highVac.finalO2Ppm).toBeCloseTo(2.00048, 4);
    expect(highVac.meetsTarget).toBe(true);
    expect(highVac.minimumCyclesForTarget).toBe(2);

    // Poor diaphragm pump (38 Torr / 760 Torr -> r = 0.05) targeting unreachable 0.5 ppm with 2.0 ppm cylinder gas
    const unreachable = computeSchlenkEvacuateBackfillCycles({
      vacuumPressureTorr: 38,
      backfillPressureTorr: 760,
      inertGasO2Ppm: 2.0,
      cycles: 3,
      targetO2Ppm: 0.5,
    });
    expect(unreachable.dilutionRatioPerCycle).toBe(0.05);
    expect(unreachable.meetsTarget).toBe(false);
    expect(unreachable.minimumCyclesForTarget).toBeNull();
  });

  it("formats GFM Markdown ELN audit cards and validates invalid physical inputs", () => {
    const audit = computeSchlenkTraceImpurityQuench({
      substrateMmol: 0.25,
      catalystLoadingMolPercent: 2.0,
      solventPreset: "MeCN",
      solventVolumeMl: 2.5,
      karlFischerWaterPpm: 80,
      flaskVolumeMl: 15.0,
      headspaceO2Ppm: 25,
    });

    const md = formatSchlenkTraceImpurityMarkdown(audit);
    expect(md).toContain("## Schlenk & Glovebox Trace H2O / O2 Catalyst Poisoning Audit");
    expect(md).toContain("Acetonitrile (MeCN)");
    expect(md).toContain("activated **3A** molecular sieves");

    // Overfilled flask (flaskVolumeMl < solventVolumeMl)
    expect(() =>
      computeSchlenkTraceImpurityQuench({
        substrateMmol: 1,
        catalystLoadingMolPercent: 1,
        solventPreset: "THF",
        solventVolumeMl: 10,
        karlFischerWaterPpm: 10,
        flaskVolumeMl: 5,
        headspaceO2Ppm: 1,
      }),
    ).toThrow(/flaskVolumeMl/);

    // Missing both solventPreset and solventDensityGPerMl
    expect(() =>
      computeSchlenkTraceImpurityQuench({
        substrateMmol: 1,
        catalystLoadingMolPercent: 1,
        solventVolumeMl: 5,
        karlFischerWaterPpm: 10,
        flaskVolumeMl: 10,
        headspaceO2Ppm: 1,
      }),
    ).toThrow(/solventDensityGPerMl/);

    // Below absolute zero
    expect(() =>
      computeSchlenkTraceImpurityQuench({
        substrateMmol: 1,
        catalystLoadingMolPercent: 1,
        solventPreset: "THF",
        solventVolumeMl: 5,
        karlFischerWaterPpm: 10,
        flaskVolumeMl: 10,
        headspaceO2Ppm: 1,
        temperatureC: -273.15,
      }),
    ).toThrow(/temperatureC/);
  });
});
