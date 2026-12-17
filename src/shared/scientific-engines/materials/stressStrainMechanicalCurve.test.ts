import { describe, expect, it } from "vitest";
import {
  analyzeStressStrainCurve,
  computeTrapezoidalToughnessMJPerM3,
  convertEngineeringToTrue,
  convertForceDisplacementToEngineeringCurve,
  type StressStrainPoint,
} from "./stressStrainMechanicalCurve.js";

describe("stressStrainMechanicalCurve uniaxial materials mechanics engine", () => {
  it("converts force-displacement to engineering curve and engineering <-> true stress/strain in tension and compression", () => {
    const rawSamples = [
      { displacementMm: 0, forceN: 0 },
      { displacementMm: 0.1, forceN: 5000 },
      { displacementMm: 5.0, forceN: 6250 },
    ];
    const engCurve = convertForceDisplacementToEngineeringCurve(rawSamples, {
      gaugeLengthMm: 50,
      crossSectionAreaMm2: 12.5,
    });

    expect(engCurve).toHaveLength(3);
    expect(engCurve[1]!.strain).toBeCloseTo(0.002, 12);
    expect(engCurve[1]!.stress).toBeCloseTo(400, 12);
    expect(engCurve[2]!.strain).toBeCloseTo(0.1, 12);
    expect(engCurve[2]!.stress).toBeCloseTo(500, 12);

    // Tension at e = 0.20, sigma = 450 MPa -> cross-section shrinks, true stress > eng stress
    const tensileTrue = convertEngineeringToTrue(0.2, 450, "tension");
    expect(tensileTrue.trueStrain).toBeCloseTo(Math.log(1.2), 12);
    expect(tensileTrue.trueStressMPa).toBeCloseTo(450 * 1.2, 12);
    expect(tensileTrue.trueStressMPa).toBeGreaterThan(450);
    expect(tensileTrue.trueStrain).toBeLessThan(0.2);

    // Compression at e_c = 0.20, sigma_c = 450 MPa -> cross-section expands, true stress < eng stress
    const compMagTrue = convertEngineeringToTrue(0.2, 450, "compression");
    const compSignedTrue = convertEngineeringToTrue(-0.2, -450, "compression");

    expect(compMagTrue.trueStrain).toBeCloseTo(-Math.log(0.8), 12);
    expect(compMagTrue.trueStressMPa).toBeCloseTo(450 * 0.8, 12);
    expect(compMagTrue.trueStressMPa).toBeLessThan(450);
    expect(compMagTrue.trueStrain).toBeGreaterThan(0.2);
    expect(compMagTrue.signedTrueStrain).toBeCloseTo(Math.log(0.8), 12);
    expect(compMagTrue.signedTrueStressMPa).toBeCloseTo(-360, 12);

    expect(compSignedTrue.trueStrain).toBeCloseTo(compMagTrue.trueStrain, 12);
    expect(compSignedTrue.trueStressMPa).toBeCloseTo(compMagTrue.trueStressMPa, 12);
    expect(compSignedTrue.signedTrueStrain).toBeCloseTo(compMagTrue.signedTrueStrain, 12);
    expect(compSignedTrue.signedTrueStressMPa).toBeCloseTo(compMagTrue.signedTrueStressMPa, 12);
  });

  it("recovers exact analytical E, 0.2% offset yield, UTS, break elongation, resilience, and trapezoidal toughness on a piecewise-linear steel curve", () => {
    // Structural steel:
    // Segment 1 (Hookean elastic): e in [0, 0.002], E = 200,000 MPa (200 GPa), proportional limit (0.002, 400 MPa)
    // Segment 2 (Linear work hardening): (0.002, 400 MPa) -> (0.162, 560 MPa) => hardening slope H = 1,000 MPa
    // Segment 3 (Post-UTS necking): (0.162, 560 MPa) -> (0.242, 460 MPa)
    const curve: StressStrainPoint[] = [
      { strain: 0.0, stress: 0 },
      { strain: 0.0004, stress: 80 },
      { strain: 0.0008, stress: 160 },
      { strain: 0.0012, stress: 240 },
      { strain: 0.0016, stress: 320 },
      { strain: 0.002, stress: 400 },
      { strain: 0.042, stress: 440 },
      { strain: 0.082, stress: 480 },
      { strain: 0.122, stress: 520 },
      { strain: 0.162, stress: 560 },
      { strain: 0.202, stress: 510 },
      { strain: 0.242, stress: 460 },
    ];

    const result = analyzeStressStrainCurve(curve);

    // Analytical 0.2% offset intersection between hardening line s = 400 + 1000*(e - 0.002)
    // and offset line s = 200000*(e - 0.002):
    // 200000*(e - 0.002) = 400 + 1000*(e - 0.002) => 199000*(e - 0.002) = 400
    const expectedElasticStrainAtYield = 400 / 199_000;
    const expectedYieldStrain = 0.002 + expectedElasticStrainAtYield;
    const expectedYieldStrength = 200_000 * expectedElasticStrainAtYield;
    const expectedResilience =
      (expectedYieldStrength * expectedYieldStrength) / (2 * 200_000);

    // Exact composite trapezoid area:
    // Elastic triangle [0, 0.002]: 0.5 * 400 * 0.002 = 0.400 MJ/m³
    // Hardening trapezoid [0.002, 0.162]: 0.5 * (400 + 560) * 0.160 = 76.800 MJ/m³
    // Necking trapezoid [0.162, 0.242]: 0.5 * (560 + 460) * 0.080 = 40.800 MJ/m³
    const expectedUniformToughness = 0.4 + 76.8;
    const expectedTotalToughness = 0.4 + 76.8 + 40.8;

    expect(result.mode).toBe("tension");
    expect(result.youngsModulusMPa).toBeCloseTo(200_000, 9);
    expect(result.youngsModulusGPa).toBeCloseTo(200, 11);
    expect(result.elasticRegion.rSquared).toBeCloseTo(1.0, 12);
    expect(result.elasticRegion.startIndex).toBe(0);
    expect(result.elasticRegion.endIndex).toBe(5);
    expect(result.elasticRegion.proportionalLimitStressMPa).toBeCloseTo(400, 10);

    expect(result.hasYieldPoint).toBe(true);
    expect(result.yieldStrength02MPa!).toBeCloseTo(expectedYieldStrength, 9);
    expect(result.yieldStrain02!).toBeCloseTo(expectedYieldStrain, 11);
    expect(result.yieldStrain02Percent!).toBeCloseTo(expectedYieldStrain * 100, 9);

    expect(result.utsMPa).toBeCloseTo(560, 12);
    expect(result.utsIndex).toBe(9);
    expect(result.uniformElongation).toBeCloseTo(0.162, 12);
    expect(result.uniformElongationPercent).toBeCloseTo(16.2, 10);
    expect(result.trueUtsMPa).toBeCloseTo(560 * 1.162, 10);
    expect(result.trueUniformStrain).toBeCloseTo(Math.log(1.162), 12);

    expect(result.fractureStressMPa).toBeCloseTo(460, 12);
    expect(result.elongationAtBreak).toBeCloseTo(0.242, 12);
    expect(result.elongationAtBreakPercent).toBeCloseTo(24.2, 10);
    expect(result.plasticElongationAtBreak).toBeCloseTo(0.242 - 460 / 200_000, 12);

    expect(result.proportionalResilienceMJPerM3).toBeCloseTo(0.4, 12);
    expect(result.modulusOfResilienceMJPerM3).toBeCloseTo(expectedResilience, 10);
    expect(result.uniformToughnessMJPerM3).toBeCloseTo(expectedUniformToughness, 10);
    expect(result.toughnessMJPerM3).toBeCloseTo(expectedTotalToughness, 10);
    expect(computeTrapezoidalToughnessMJPerM3(curve)).toBeCloseTo(118.0, 10);

    expect(result.ductilityClassification).toBe("ductile");
    expect(result.curve[9]!.isUniformDeformationValid).toBe(true);
    expect(result.curve[10]!.isUniformDeformationValid).toBe(false);
    expect(result.curve[11]!.isUniformDeformationValid).toBe(false);
  });

  it("accurately extracts Young's modulus E and 0.2% offset yield strength on a smooth Ramberg-Osgood Al 6061-T6 curve", () => {
    // Ramberg-Osgood relation: e(s) = s / E + 0.002 * (s / sigma_02)^n
    const trueEMPa = 69_000; // 69 GPa
    const trueSigma02MPa = 276;
    const roExponent = 15;

    const points: StressStrainPoint[] = [];
    for (let s = 0; s <= 315; s += 5) {
      const strain =
        s / trueEMPa + 0.002 * Math.pow(s / trueSigma02MPa, roExponent);
      points.push({ strain, stress: s });
    }

    const result = analyzeStressStrainCurve(points);
    const expectedYieldStrain = trueSigma02MPa / trueEMPa + 0.002; // 0.006000

    expect(result.youngsModulusGPa).toBeCloseTo(69.0, 1);
    expect(Math.abs(result.youngsModulusMPa - trueEMPa) / trueEMPa).toBeLessThan(0.0015);
    expect(result.yieldStrength02MPa!).toBeCloseTo(trueSigma02MPa, 0);
    expect(Math.abs(result.yieldStrength02MPa! - trueSigma02MPa)).toBeLessThan(0.35);
    expect(result.yieldStrain02!).toBeCloseTo(expectedYieldStrain, 4);
    expect(result.modulusOfResilienceMJPerM3).toBeCloseTo(
      (trueSigma02MPa * trueSigma02MPa) / (2 * trueEMPa),
      2,
    );
  });

  it("handles upper/lower yield drop + Lüders plateau, recovers Hollomon (K, n), and satisfies incompressible work conservation", () => {
    // Low-carbon steel:
    // Elastic E = 205 GPa up to upper yield 369 MPa at e = 0.0018,
    // drops to 320 MPa Lüders plateau through e = 0.015,
    // then uniform Hollomon hardening sigma_true = K * eps_true^n with K = 820 MPa, n = 0.20
    // By Considère criterion, engineering UTS occurs at eps_true = n = 0.20 => e_UTS = exp(0.20) - 1 ≈ 0.22140276!
    const E = 205_000;
    const K = 820;
    const n = 0.2;

    const points: StressStrainPoint[] = [
      { strain: 0, stress: 0 },
      { strain: 0.00045, stress: 0.00045 * E },
      { strain: 0.0009, stress: 0.0009 * E },
      { strain: 0.00135, stress: 0.00135 * E },
      { strain: 0.0018, stress: 0.0018 * E }, // Upper yield = 369 MPa
      { strain: 0.0022, stress: 320 }, // Lower yield drop
      { strain: 0.008, stress: 320 }, // Lüders plateau
      { strain: 0.015, stress: 320 },
    ];

    // Dense Hollomon hardening points from e = 0.025 through post-Considère e = 0.28
    for (let step = 0; step <= 51; step += 1) {
      const e = 0.025 + step * 0.005;
      const epsTrue = Math.log1p(e);
      const sigmaTrue = K * Math.pow(epsTrue, n);
      const sigmaEng = sigmaTrue / (1 + e);
      points.push({ strain: e, stress: sigmaEng });
    }

    const result = analyzeStressStrainCurve(points);

    expect(result.youngsModulusGPa).toBeCloseTo(205, 8);
    expect(result.yieldStrength02MPa!).toBeCloseTo(320, 8);
    expect(result.yieldStrain02!).toBeCloseTo(0.002 + 320 / E, 8);

    // Considère necking peak at eps_true ≈ n = 0.20 => e_UTS ≈ exp(0.20) - 1 = 0.2214
    const analyticalTrueUts = K * Math.pow(n, n);
    const analyticalEngUts = analyticalTrueUts / Math.exp(n);
    expect(result.utsMPa).toBeCloseTo(analyticalEngUts, 2);
    expect(result.trueUniformStrain).toBeCloseTo(n, 2);

    // Hollomon fit recovery
    expect(result.hollomonHardening).not.toBeNull();
    expect(result.hollomonHardening!.strainHardeningExponentN).toBeCloseTo(n, 3);
    expect(result.hollomonHardening!.strengthCoefficientKMPa).toBeCloseTo(K, 1);
    expect(result.hollomonHardening!.rSquared).toBeCloseTo(1.0, 5);

    // Continuum-mechanics volume-conservation identity: ∫ sigma_true d(eps_true) === ∫ sigma_eng d(e) up to UTS
    expect(result.trueToughnessPreNeckingMJPerM3).toBeCloseTo(
      result.uniformToughnessMJPerM3,
      2,
    );
  });

  it("identifies brittle ceramic fracture prior to 0.2% offset yield with resilience equal to toughness", () => {
    // Alumina ceramic: E = 380 GPa, linear elastic to fracture at e_f = 0.0012 (sigma_f = 456 MPa)
    const E = 380_000;
    const points: StressStrainPoint[] = [
      { strain: 0, stress: 0 },
      { strain: 0.0002, stress: 0.0002 * E },
      { strain: 0.0004, stress: 0.0004 * E },
      { strain: 0.0006, stress: 0.0006 * E },
      { strain: 0.0008, stress: 0.0008 * E },
      { strain: 0.001, stress: 0.001 * E },
      { strain: 0.0012, stress: 0.0012 * E },
    ];

    const result = analyzeStressStrainCurve(points);
    const expectedEnergyDensity = 0.5 * 456 * 0.0012; // 0.2736 MJ/m³

    expect(result.youngsModulusGPa).toBeCloseTo(380, 10);
    expect(result.hasYieldPoint).toBe(false);
    expect(result.yieldStrength02MPa).toBeNull();
    expect(result.yieldStrain02).toBeNull();
    expect(result.offsetYield).toBeNull();
    expect(result.ductilityClassification).toBe("brittle");
    expect(result.plasticElongationAtBreak).toBeCloseTo(0, 12);
    expect(result.modulusOfResilienceMJPerM3).toBeCloseTo(expectedEnergyDensity, 10);
    expect(result.toughnessMJPerM3).toBeCloseTo(expectedEnergyDensity, 10);
    expect(result.hollomonHardening).toBeNull();
  });

  it("auto-detects negative-signed uniaxial compression curves and supports percent/GPa input units", () => {
    // Ti-6Al-4V compression test: E = 114 GPa, compressive strains up to -12%
    const negativeCompPoints: StressStrainPoint[] = [
      { strain: 0, stress: 0 },
      { strain: -0.002, stress: -228 },
      { strain: -0.004, stress: -456 },
      { strain: -0.006, stress: -684 },
      { strain: -0.008, stress: -912 },
      { strain: -0.011, stress: -990 },
      { strain: -0.025, stress: -1060 },
      { strain: -0.06, stress: -1150 },
      { strain: -0.12, stress: -1240 },
    ];

    const autoComp = analyzeStressStrainCurve(negativeCompPoints);

    expect(autoComp.mode).toBe("compression");
    expect(autoComp.youngsModulusGPa).toBeCloseTo(114, 9);
    expect(autoComp.hasYieldPoint).toBe(true);
    expect(autoComp.yieldStrength02MPa!).toBeGreaterThan(950);
    expect(autoComp.yieldStrength02MPa!).toBeLessThan(1020);
    expect(autoComp.utsMPa).toBeCloseTo(1240, 10);
    // In compression at 12% shortening, cross-sectional area expands by 1/(1 - 0.12), so true stress < 1240 MPa
    expect(autoComp.trueUtsMPa).toBeCloseTo(1240 * (1 - 0.12), 10);
    expect(autoComp.trueUniformStrain).toBeCloseTo(-Math.log(1 - 0.12), 12);
    expect(autoComp.curve[8]!.signedTrueStressMPa).toBeCloseTo(-1240 * 0.88, 10);

    // Same curve passed as positive magnitudes in percent (%) and GPa
    const percentGpaPoints = negativeCompPoints.map((p) => ({
      strain: -p.strain * 100,
      stress: -p.stress / 1000,
    }));
    const explicitComp = analyzeStressStrainCurve(percentGpaPoints, {
      mode: "compression",
      strainUnit: "percent",
      stressUnit: "GPa",
    });

    expect(explicitComp.youngsModulusMPa).toBeCloseTo(autoComp.youngsModulusMPa, 9);
    expect(explicitComp.yieldStrength02MPa!).toBeCloseTo(autoComp.yieldStrength02MPa!, 9);
    expect(explicitComp.toughnessMJPerM3).toBeCloseTo(autoComp.toughnessMJPerM3, 9);
    expect(explicitComp.elongationAtBreakPercent).toBeCloseTo(12.0, 10);
  });

  it("resists isolated extensometer noise spikes in the elastic region without premature truncation", () => {
    const E = 200_000;
    // Deterministic experimental scatter (in MPa) across 13 elastic points + 1 mid-elastic +5.5 MPa spike at index 6
    const elasticPerturbations = [0, -1.8, 2.1, -1.5, 1.9, -2.0, 5.5, -1.4, 1.7, -1.9, 1.6, -1.2, 0.8];
    const points: StressStrainPoint[] = elasticPerturbations.map((noise, idx) => {
      const e = idx * 0.00016; // 0 .. 0.00192 (up to ~384 MPa)
      return { strain: e, stress: e * E + noise };
    });

    // Append post-yield plastic hardening points
    points.push(
      { strain: 0.0025, stress: 405 },
      { strain: 0.004, stress: 412 },
      { strain: 0.01, stress: 435 },
      { strain: 0.05, stress: 495 },
      { strain: 0.12, stress: 540 },
    );

    const result = analyzeStressStrainCurve(points);

    // Should traverse past index 6 spike and capture nearly the entire 13-point elastic span
    expect(result.elasticRegion.endIndex).toBeGreaterThanOrEqual(11);
    expect(result.elasticRegion.endIndex).toBeLessThanOrEqual(12);
    expect(result.youngsModulusGPa).toBeCloseTo(200, 0);
    expect(result.elasticRegion.youngsModulusStdErrMPa).toBeDefined();
    expect(result.elasticRegion.youngsModulusStdErrMPa!).toBeGreaterThan(0);
    expect(result.elasticRegion.youngsModulusStdErrMPa!).toBeLessThan(2500);
    expect(result.yieldStrength02MPa!).toBeCloseTo(412, 0);
  });

  it("compensates initial grip-slack toe region per ASTM D638 Annex A1 when compensateToeRegion is enabled", () => {
    // Engineering polymer with true Hookean modulus E = 2,500 MPa (2.5 GPa),
    // preceded by a soft slack toe intersecting zero stress at e_toe = 0.004
    const E = 2500;
    const eToe = 0.004;
    const points: StressStrainPoint[] = [
      { strain: 0.0, stress: 0.0 },
      { strain: 0.0015, stress: 0.4 },
      { strain: 0.003, stress: 1.2 },
      { strain: 0.0045, stress: 2.5 },
      // True Hookean segment: stress = E * (strain - eToe) for strain in [0.006, 0.022]
      { strain: 0.006, stress: E * (0.006 - eToe) },
      { strain: 0.009, stress: E * (0.009 - eToe) },
      { strain: 0.012, stress: E * (0.012 - eToe) },
      { strain: 0.015, stress: E * (0.015 - eToe) },
      { strain: 0.018, stress: E * (0.018 - eToe) },
      { strain: 0.022, stress: E * (0.022 - eToe) },
      // Yielding and plastic drawing
      { strain: 0.03, stress: 53 },
      { strain: 0.05, stress: 58 },
      { strain: 0.104, stress: 64 },
    ];

    const uncompensated = analyzeStressStrainCurve(points, { compensateToeRegion: false });
    const compensated = analyzeStressStrainCurve(points, { compensateToeRegion: true });

    expect(uncompensated.youngsModulusMPa).toBeLessThan(2250);
    expect(compensated.elasticRegion.detectionMethod).toBe("toe_compensated_auto");
    expect(compensated.toeSlackStrainOffset).toBeCloseTo(eToe, 6);
    expect(compensated.youngsModulusMPa).toBeCloseTo(E, 5);
    expect(compensated.elongationAtBreak).toBeCloseTo(0.104 - eToe, 6);
  });

  it("enforces strict validation against unphysical strains, reversed loading, and degenerate inputs", () => {
    expect(() => analyzeStressStrainCurve([{ strain: 0, stress: 0 }])).toThrow(RangeError);

    expect(() =>
      analyzeStressStrainCurve([
        { strain: 0, stress: Number.NaN },
        { strain: 0.01, stress: 100 },
      ]),
    ).toThrow(RangeError);

    // Reversed / unloading strain step
    expect(() =>
      analyzeStressStrainCurve([
        { strain: 0, stress: 0 },
        { strain: 0.02, stress: 300 },
        { strain: 0.01, stress: 150 },
      ]),
    ).toThrow(RangeError);

    // Unphysical 100% compressive crushing (L <= 0)
    expect(() =>
      analyzeStressStrainCurve(
        [
          { strain: 0, stress: 0 },
          { strain: 0.5, stress: 200 },
          { strain: 1.0, stress: 500 },
        ],
        { mode: "compression" },
      ),
    ).toThrow(RangeError);

    expect(() => convertEngineeringToTrue(-1.0, 100, "tension")).toThrow(RangeError);
    expect(() => convertEngineeringToTrue(1.0, 100, "compression")).toThrow(RangeError);

    // Invalid offset yield parameter
    expect(() =>
      analyzeStressStrainCurve(
        [
          { strain: 0, stress: 0 },
          { strain: 0.01, stress: 200 },
        ],
        { yieldOffsetStrain: 0 },
      ),
    ).toThrow(RangeError);

    // Non-positive stress curve (zero or negative stiffness)
    expect(() =>
      analyzeStressStrainCurve([
        { strain: 0, stress: 0 },
        { strain: 0.01, stress: 0 },
        { strain: 0.02, stress: -10 },
      ]),
    ).toThrow(RangeError);

    // Invalid specimen gauge geometry
    expect(() =>
      convertForceDisplacementToEngineeringCurve(
        [
          { displacementMm: 0, forceN: 0 },
          { displacementMm: 1, forceN: 100 },
        ],
        { gaugeLengthMm: 0, crossSectionAreaMm2: 10 },
      ),
    ).toThrow(RangeError);
  });
});
