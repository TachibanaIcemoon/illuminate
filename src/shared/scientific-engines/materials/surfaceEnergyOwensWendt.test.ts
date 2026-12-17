import { describe, expect, it } from "vitest";
import {
  PROBE_LIQUIDS,
  compareSurfaceEnergyModels,
  computeCassieBaxterAirPocket,
  computeCassieBaxterComposite,
  computeWenzelWetting,
  correctWenzelApparentToYoungAngle,
  evaluateSolidLiquidWetting,
  evaluateWettingRegimeTransition,
  fitOwensWendtSurfaceEnergy,
  fitWuHarmonicSurfaceEnergy,
  resolveProbeLiquid,
  solveCassieBaxterSolidFraction,
  solveCassieBaxterTwoPhaseFractions,
  solveWenzelRoughnessFactor,
  type ContactAngleMeasurement,
  type ProbeLiquidKey,
} from "./surfaceEnergyOwensWendt.js";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

describe("surfaceEnergyOwensWendt materials wetting & surface energy engine", () => {
  it("exposes all 6 standard probe liquids with exact dispersive + polar additivity and alias lookup", () => {
    const expectedKeys: ProbeLiquidKey[] = [
      "water",
      "diiodomethane",
      "ethylene glycol",
      "formamide",
      "glycerol",
      "hexadecane",
    ];

    for (const key of expectedKeys) {
      const liq = PROBE_LIQUIDS[key];
      expect(liq).toBeDefined();
      expect(liq.builtinKey).toBe(key);
      expect(liq.gammaDispersiveMnPerM + liq.gammaPolarMnPerM).toBeCloseTo(
        liq.gammaTotalMnPerM,
        12,
      );
    }

    expect(resolveProbeLiquid("ETHYLENE_GLYCOL").builtinKey).toBe("ethylene glycol");
    expect(resolveProbeLiquid("methylene-iodide").builtinKey).toBe("diiodomethane");
    expect(resolveProbeLiquid("n-hexadecane").builtinKey).toBe("hexadecane");

    const alphaBromonaphthalene = resolveProbeLiquid({
      name: "1-bromonaphthalene",
      gammaDispersiveMnPerM: 44.4,
      gammaPolarMnPerM: 0.0,
    });
    expect(alphaBromonaphthalene.builtinKey).toBeNull();
    expect(alphaBromonaphthalene.gammaTotalMnPerM).toBeCloseTo(44.4, 12);
  });

  it("recovers exact dispersive and polar surface free energy via 2-liquid Owens-Wendt-Rabel-Kaelble", () => {
    // Low-energy fluoropolymer benchmark (PTFE-like): γ_S^d = 18.6 mN/m, γ_S^p = 0.5 mN/m
    const trueSd = 18.6;
    const trueSp = 0.5;

    const liquids: ProbeLiquidKey[] = ["water", "diiodomethane"];
    const measurements: ContactAngleMeasurement[] = liquids.map((key) => {
      const ev = evaluateSolidLiquidWetting({
        solid: { gammaDispersiveMnPerM: trueSd, gammaPolarMnPerM: trueSp },
        liquid: key,
        model: "owens-wendt",
      });
      return {
        liquid: key,
        contactAngleDeg: ev.predictedContactAngleDeg,
      };
    });

    const fit = fitOwensWendtSurfaceEnergy(measurements);

    expect(fit.gammaDispersiveMnPerM).toBeCloseTo(18.6, 10);
    expect(fit.gammaPolarMnPerM).toBeCloseTo(0.5, 10);
    expect(fit.gammaTotalMnPerM).toBeCloseTo(19.1, 10);
    expect(fit.polarityPercent).toBeCloseTo((0.5 / 19.1) * 100, 10);
    expect(fit.rabelInterceptSqrtDispersive).toBeCloseTo(Math.sqrt(18.6), 10);
    expect(fit.rabelSlopeSqrtPolar).toBeCloseTo(Math.sqrt(0.5), 10);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.workOfAdhesionRmseMnPerM).toBeLessThan(1e-12);
    expect(fit.contactAngleRmseDeg).toBeLessThan(1e-11);
  });

  it("regresses all 6 probe liquids simultaneously in OWRK and enforces KKT non-negativity on noisy nonpolar solids", () => {
    // Fluorinated ethylene propylene (FEP-like): γ_S^d = 19.5 mN/m, γ_S^p = 0.8 mN/m
    // Every built-in probe liquid (including hexadecane, γ_L = 27.6 mN/m) exhibits a finite θ > 0°.
    const trueSd = 19.5;
    const trueSp = 0.8;
    const allSixLiquids: ProbeLiquidKey[] = [
      "water",
      "diiodomethane",
      "ethylene glycol",
      "formamide",
      "glycerol",
      "hexadecane",
    ];

    const sixMeasurements: ContactAngleMeasurement[] = allSixLiquids.map((key) => ({
      liquid: key,
      contactAngleDeg: evaluateSolidLiquidWetting({
        solid: { gammaDispersiveMnPerM: trueSd, gammaPolarMnPerM: trueSp },
        liquid: key,
        model: "owens-wendt",
      }).predictedContactAngleDeg,
    }));

    const fit = fitOwensWendtSurfaceEnergy({
      measurements: sixMeasurements,
      weighting: "rabel",
    });

    expect(fit.liquidEvaluations).toHaveLength(6);
    expect(fit.gammaDispersiveMnPerM).toBeCloseTo(trueSd, 9);
    expect(fit.gammaPolarMnPerM).toBeCloseTo(trueSp, 9);
    expect(fit.rabelRSquared).toBeCloseTo(1.0, 11);
    expect(fit.clampedNonNegative).toBe(false);

    // Purely dispersive paraffin solid (γ_S^d = 25.0, γ_S^p = 0) where experimental +1.5° jitter
    // on water pushes unconstrained Rabel slope slightly negative (< 0).
    const idealWaterAngle = evaluateSolidLiquidWetting({
      solid: { gammaDispersiveMnPerM: 25.0, gammaPolarMnPerM: 0 },
      liquid: "water",
    }).predictedContactAngleDeg;
    const idealCh2i2Angle = evaluateSolidLiquidWetting({
      solid: { gammaDispersiveMnPerM: 25.0, gammaPolarMnPerM: 0 },
      liquid: "diiodomethane",
    }).predictedContactAngleDeg;

    const clampedFit = fitOwensWendtSurfaceEnergy([
      { liquid: "diiodomethane", contactAngleDeg: idealCh2i2Angle },
      { liquid: "water", contactAngleDeg: idealWaterAngle + 1.5 },
    ]);

    expect(clampedFit.rawRabelSlope).toBeLessThan(0);
    expect(clampedFit.clampedNonNegative).toBe(true);
    expect(clampedFit.gammaPolarMnPerM).toBe(0);
    expect(clampedFit.gammaDispersiveMnPerM).toBeGreaterThan(23.0);
    expect(clampedFit.gammaDispersiveMnPerM).toBeLessThan(25.5);
  });

  it("recovers exact Wu Harmonic-Mean surface energy components for both nonpolar+polar and all-polar liquid sets", () => {
    // Polyamide (Nylon-6,6 benchmark): γ_S^d = 33.6 mN/m, γ_S^p = 13.8 mN/m (γ_S = 47.4 mN/m)
    const trueSd = 33.6;
    const trueSp = 13.8;
    const probeSet: ProbeLiquidKey[] = [
      "water",
      "diiodomethane",
      "ethylene glycol",
      "formamide",
      "glycerol",
    ];

    const wuMeasurements: ContactAngleMeasurement[] = probeSet.map((key) => ({
      liquid: key,
      contactAngleDeg: evaluateSolidLiquidWetting({
        solid: { gammaDispersiveMnPerM: trueSd, gammaPolarMnPerM: trueSp },
        liquid: key,
        model: "wu-harmonic",
      }).predictedContactAngleDeg,
    }));

    const wuFit = fitWuHarmonicSurfaceEnergy(wuMeasurements);
    expect(wuFit.converged).toBe(true);
    expect(wuFit.gammaDispersiveMnPerM).toBeCloseTo(33.6, 8);
    expect(wuFit.gammaPolarMnPerM).toBeCloseTo(13.8, 8);
    expect(wuFit.gammaTotalMnPerM).toBeCloseTo(47.4, 8);
    expect(wuFit.rSquared).toBeCloseTo(1.0, 11);
    expect(wuFit.workOfAdhesionRmseMnPerM).toBeLessThan(1e-10);

    // 2-polar-liquid Wu solve (water + ethylene glycol, neither has γ_L^p == 0)
    const polarPairFit = fitWuHarmonicSurfaceEnergy([
      wuMeasurements[0], // water
      wuMeasurements[2], // ethylene glycol
    ]);
    expect(polarPairFit.converged).toBe(true);
    expect(polarPairFit.gammaDispersiveMnPerM).toBeCloseTo(33.6, 7);
    expect(polarPairFit.gammaPolarMnPerM).toBeCloseTo(13.8, 7);

    // Side-by-side model comparison helper
    const comparison = compareSurfaceEnergyModels(wuMeasurements);
    expect(comparison.wuHarmonic.gammaTotalMnPerM).toBeCloseTo(47.4, 8);
    expect(comparison.owensWendt.gammaTotalMnPerM).toBeGreaterThan(40);
  });

  it("evaluates Young-Dupré work of adhesion, interfacial tension, spreading parameter, and spontaneous spreading", () => {
    // PET-like solid: γ_S^d = 35.6 mN/m, γ_S^p = 8.4 mN/m => γ_S = 44.0 mN/m
    const solid = { gammaDispersiveMnPerM: 35.6, gammaPolarMnPerM: 8.4 };

    // 1) Hexadecane (γ_L = 27.6 mN/m) spreads spontaneously (S > 0 => θ = 0°)
    const hexEval = evaluateSolidLiquidWetting({
      solid,
      liquid: "hexadecane",
      model: "owens-wendt",
    });
    const expectedWaHex = 2 * Math.sqrt(35.6 * 27.6);
    expect(hexEval.workOfAdhesionMnPerM).toBeCloseTo(expectedWaHex, 10);
    expect(hexEval.workOfCohesionMnPerM).toBeCloseTo(55.2, 10);
    expect(hexEval.interfacialTensionSlMnPerM).toBeCloseTo(
      44.0 + 27.6 - expectedWaHex,
      10,
    );
    expect(hexEval.spreadingParameterMnPerM).toBeCloseTo(expectedWaHex - 55.2, 10);
    expect(hexEval.spreadingParameterMnPerM).toBeGreaterThan(0);
    expect(hexEval.spontaneousSpreading).toBe(true);
    expect(hexEval.predictedContactAngleDeg).toBe(0);
    expect(hexEval.wettingRegime).toBe("complete_spreading");

    // 2) Water (γ_L = 72.8 mN/m) partially wets with finite θ < 90° and S < 0
    const waterEval = evaluateSolidLiquidWetting({
      solid,
      liquid: "water",
      model: "owens-wendt",
      measuredContactAngleDeg: 70.0,
    });
    const expectedWaWater =
      2 * (Math.sqrt(35.6 * 21.8) + Math.sqrt(8.4 * 51.0));
    // Thermodynamic identity: S = γ_S - γ_SL - γ_L === W_A - 2 γ_L
    expect(
      waterEval.solidGammaTotalMnPerM -
        waterEval.interfacialTensionSlMnPerM -
        waterEval.liquid.gammaTotalMnPerM,
    ).toBeCloseTo(waterEval.spreadingParameterMnPerM, 10);
    expect(waterEval.workOfAdhesionMnPerM).toBeCloseTo(expectedWaWater, 10);
    expect(waterEval.spreadingParameterMnPerM).toBeLessThan(0);
    expect(waterEval.wettingRegime).toBe("lyophilic");
    expect(waterEval.experimentalWorkOfAdhesionMnPerM).toBeCloseTo(
      72.8 * (1 + Math.cos(70 * DEG_TO_RAD)),
      10,
    );
    expect(waterEval.experimentalSpreadingParameterMnPerM).toBeCloseTo(
      72.8 * (Math.cos(70 * DEG_TO_RAD) - 1),
      10,
    );
  });

  it("computes Wenzel roughness wetting amplification, inverse roughness r, and roughness-corrected OWRK energy", () => {
    // Hydrophilic amplification: θ_Y = 65°, r = 1.6 => θ_W* < 65°
    const hydrophilic = computeWenzelWetting({
      youngContactAngleDeg: 65,
      roughnessFactor: 1.6,
    });
    const expectedAngle = Math.acos(1.6 * Math.cos(65 * DEG_TO_RAD)) * RAD_TO_DEG;
    expect(hydrophilic.apparentContactAngleDeg).toBeCloseTo(expectedAngle, 10);
    expect(hydrophilic.wettingAmplificationDeg).toBeLessThan(0);
    expect(hydrophilic.saturatedCompleteWetting).toBe(false);

    // Complete hemi-wicking saturation when r * cos(θ_Y) >= 1
    const saturated = computeWenzelWetting({
      youngContactAngleDeg: 50,
      roughnessFactor: 1.8,
    });
    expect(saturated.saturatedCompleteWetting).toBe(true);
    expect(saturated.apparentContactAngleDeg).toBe(0);

    // Hydrophobic amplification + exact inverse roughness & Young angle recovery
    const hydrophobic = computeWenzelWetting({
      youngContactAngleDeg: 108,
      roughnessFactor: 1.75,
    });
    expect(hydrophobic.apparentContactAngleDeg).toBeGreaterThan(108);
    expect(
      solveWenzelRoughnessFactor({
        youngContactAngleDeg: 108,
        apparentContactAngleDeg: hydrophobic.apparentContactAngleDeg,
      }),
    ).toBeCloseTo(1.75, 10);
    expect(
      correctWenzelApparentToYoungAngle({
        apparentContactAngleDeg: hydrophobic.apparentContactAngleDeg,
        roughnessFactor: 1.75,
      }),
    ).toBeCloseTo(108, 10);

    // Pre-correcting Wenzel rough contact angles (r = 1.35) inside OWRK recovers true smooth γ_S^d, γ_S^p
    const r = 1.35;
    const trueSolid = { gammaDispersiveMnPerM: 28.0, gammaPolarMnPerM: 6.0 };
    const roughMeasurements: ContactAngleMeasurement[] = (
      ["water", "diiodomethane", "ethylene glycol"] as const
    ).map((liq) => {
      const youngDeg = evaluateSolidLiquidWetting({
        solid: trueSolid,
        liquid: liq,
      }).predictedContactAngleDeg;
      const wenzelDeg = computeWenzelWetting({
        youngContactAngleDeg: youngDeg,
        roughnessFactor: r,
      }).apparentContactAngleDeg;
      return { liquid: liq, contactAngleDeg: wenzelDeg };
    });

    const correctedOwrk = fitOwensWendtSurfaceEnergy({
      measurements: roughMeasurements,
      wenzelRoughnessFactor: r,
    });
    expect(correctedOwrk.gammaDispersiveMnPerM).toBeCloseTo(28.0, 9);
    expect(correctedOwrk.gammaPolarMnPerM).toBeCloseTo(6.0, 9);
  });

  it("solves Cassie-Baxter superhydrophobic solid/air fractions and binary composite monolayer fractions", () => {
    // Superhydrophobic lotus-like micro-pillar surface: smooth θ_Y = 110°, solid fraction f_s = 0.12
    const cb = computeCassieBaxterAirPocket({
      youngContactAngleDeg: 110,
      solidAreaFraction: 0.12,
    });
    const expectedCos = 0.12 * (Math.cos(110 * DEG_TO_RAD) + 1) - 1;
    expect(cb.cosThetaApparent).toBeCloseTo(expectedCos, 12);
    expect(cb.apparentContactAngleDeg).toBeCloseTo(
      Math.acos(expectedCos) * RAD_TO_DEG,
      10,
    );
    expect(cb.airAreaFraction).toBeCloseTo(0.88, 12);
    expect(cb.isSuperhydrophobic).toBe(true);

    // Inverse Cassie-Baxter fraction recovery (including hierarchical pillar-top roughness r_f = 1.25)
    const cbHierarchical = computeCassieBaxterAirPocket({
      youngContactAngleDeg: 112,
      solidAreaFraction: 0.15,
      wettedTopRoughnessFactor: 1.25,
    });
    const recoveredAir = solveCassieBaxterSolidFraction({
      youngContactAngleDeg: 112,
      apparentContactAngleDeg: cbHierarchical.apparentContactAngleDeg,
      wettedTopRoughnessFactor: 1.25,
    });
    expect(recoveredAir.solidAreaFraction).toBeCloseTo(0.15, 10);
    expect(recoveredAir.airAreaFraction).toBeCloseTo(0.85, 10);

    // Binary SAM surface (-CH3 domain θ_1 = 112°, -OH domain θ_2 = 22°) with f_1 = 0.65, f_2 = 0.35
    const composite = computeCassieBaxterComposite([
      { label: "CH3", areaFraction: 0.65, youngContactAngleDeg: 112 },
      { label: "OH", areaFraction: 0.35, youngContactAngleDeg: 22 },
    ]);
    const solvedBinary = solveCassieBaxterTwoPhaseFractions({
      contactAngle1Deg: 112,
      contactAngle2Deg: 22,
      apparentContactAngleDeg: composite.apparentContactAngleDeg,
    });
    expect(solvedBinary.fraction1).toBeCloseTo(0.65, 10);
    expect(solvedBinary.fraction2).toBeCloseTo(0.35, 10);
  });

  it("identifies the Bico-Quéré thermodynamic Wenzel <-> Cassie-Baxter critical angle and critical roughness", () => {
    // For θ_Y = 120° (cos θ_Y = -0.5) and top solid fraction f_s = 0.20 (r_f = 1):
    // Critical roughness r_c = f_s + (f_s - 1) / cos(120°) = 0.20 + (-0.80)/(-0.50) = 1.80
    const highRoughness = evaluateWettingRegimeTransition({
      youngContactAngleDeg: 120,
      roughnessFactor: 2.5,
      solidAreaFraction: 0.2,
    });
    expect(highRoughness.criticalRoughnessFactor).toBeCloseTo(1.8, 10);
    expect(highRoughness.criticalTransitionAngleDeg).toBeCloseTo(
      Math.acos(-0.8 / 2.3) * RAD_TO_DEG,
      10,
    );
    expect(highRoughness.thermodynamicallyStableState).toBe(
      "cassie_baxter_air_trapping",
    );
    expect(highRoughness.cassieBaxterMetastableOnly).toBe(false);

    const lowRoughness = evaluateWettingRegimeTransition({
      youngContactAngleDeg: 120,
      roughnessFactor: 1.4,
      solidAreaFraction: 0.2,
    });
    expect(lowRoughness.thermodynamicallyStableState).toBe("wenzel_impregnating");
    expect(lowRoughness.cassieBaxterMetastableOnly).toBe(true);

    const exactThreshold = evaluateWettingRegimeTransition({
      youngContactAngleDeg: 120,
      roughnessFactor: 1.8,
      solidAreaFraction: 0.2,
    });
    expect(exactThreshold.thermodynamicallyStableState).toBe(
      "coexistence_threshold",
    );
  });

  it("enforces strict validation guardrails on malformed liquids, collinear pairs, and unphysical wetting states", () => {
    expect(() => resolveProbeLiquid("liquid_nitrogen_unknown")).toThrow(/Unknown probe liquid/i);

    // Two purely dispersive probe liquids (γ_L^p = 0 for both) cannot identify solid polar γ_S^p
    expect(() =>
      fitOwensWendtSurfaceEnergy([
        { liquid: "diiodomethane", contactAngleDeg: 55 },
        { liquid: "hexadecane", contactAngleDeg: 25 },
      ]),
    ).toThrow(/distinct polar-to-dispersive ratios/i);

    expect(() =>
      fitWuHarmonicSurfaceEnergy([
        { liquid: "water", contactAngleDeg: 185 },
        { liquid: "diiodomethane", contactAngleDeg: 50 },
      ]),
    ).toThrow(/\[0, 180\]/i);

    // Smooth hydrophilic surface (70°) showing apparent hydrophobic angle (125°) violates Wenzel (r < 0)
    expect(() =>
      solveWenzelRoughnessFactor({
        youngContactAngleDeg: 70,
        apparentContactAngleDeg: 125,
      }),
    ).toThrow(/violating homogeneous Wenzel wetting/i);

    // Apparent angle smaller than Young angle on hydrophobic solid gives f_s > 1 in air-pocket Cassie-Baxter
    expect(() =>
      solveCassieBaxterSolidFraction({
        youngContactAngleDeg: 115,
        apparentContactAngleDeg: 95,
      }),
    ).toThrow(/outside \[0, 1\]/i);
  });
});
