import { describe, expect, it } from "vitest";
import {
  adviseNextSimplexTrial,
  applyShrinkEvaluations,
  clampToFactorBounds,
  computeSimplexGeometry,
  generateInitialBenchSimplex,
  runSequentialSimplexOptimization,
  type SimplexFactorSpec,
  type SimplexVertex,
} from "./nelderMeadBenchSimplex.js";

const REACTION_FACTORS_2D: readonly SimplexFactorSpec[] = [
  { name: "Temperature", min: 40, max: 120, unit: "°C", resolution: 0.5 },
  { name: "CatalystMolPct", min: 0.5, max: 5.0, unit: "mol%", resolution: 0.05 },
];

const REACTION_VERTICES_2D: readonly SimplexVertex[] = [
  { id: "Run-1", coordinates: [60, 2.0], response: 72.0 },
  { id: "Run-2", coordinates: [90, 3.0], response: 84.0 },
  { id: "Run-3", coordinates: [50, 4.0], response: 55.0 },
];

describe("Sequential Modified Nelder-Mead Simplex Wet-Lab Optimization Advisor", () => {
  it("computes exact centroid excluding worst vertex, bound-clamped reflection, and bench setpoint rounding", () => {
    const advice = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
    });

    // Ranking: Run-2 (84.0) > Run-1 (72.0) > Run-3 (55.0)
    expect(advice.inputGeometry.bestVertex.id).toBe("Run-2");
    expect(advice.inputGeometry.secondWorstVertex.id).toBe("Run-1");
    expect(advice.inputGeometry.worstVertex.id).toBe("Run-3");

    // Centroid excluding worst Run-3 ([50, 4.0]): ([90, 3.0] + [60, 2.0]) / 2 = [75.0, 2.5]
    expect(advice.centroidExcludingWorst[0]).toBeCloseTo(75.0, 12);
    expect(advice.centroidExcludingWorst[1]).toBeCloseTo(2.5, 12);

    // Reflection: 2 * [75, 2.5] - [50, 4.0] = [100.0, 1.0] (strictly inside [40..120] x [0.5..5.0])
    expect(advice.simplexUpdated).toBe(false);
    expect(advice.recommendedTrial.operation).toBe("reflection");
    expect(advice.recommendedTrial.wasClamped).toBe(false);
    expect(advice.recommendedTrial.coordinates[0]).toBeCloseTo(100.0, 12);
    expect(advice.recommendedTrial.coordinates[1]).toBeCloseTo(1.0, 12);

    // Also check explicit clamping & resolution quantization helper on out-of-range settings
    const clamped = clampToFactorBounds([127.3, 0.12], REACTION_FACTORS_2D);
    expect(clamped.wasClamped).toBe(true);
    expect(clamped.coordinates).toEqual([120, 0.5]);
    expect(clamped.clampedFactors).toEqual([
      {
        factorIndex: 0,
        factorName: "Temperature",
        unclampedValue: 127.3,
        clampedValue: 120,
        boundHit: "max",
      },
      {
        factorIndex: 1,
        factorName: "CatalystMolPct",
        unclampedValue: 0.12,
        clampedValue: 0.5,
        boundHit: "min",
      },
    ]);

    const quantized = clampToFactorBounds([63.24, 1.374], REACTION_FACTORS_2D);
    expect(quantized.coordinates).toEqual([63.24, 1.374]);
    expect(quantized.benchRoundedCoordinates).toEqual([63.0, 1.35]);
  });

  it("recommends exact bound-clamped expansion when reflection beats best, and resolves greedy expansion vs reflection retention", () => {
    // Reflection y_R = 91.0 > y_best = 84.0 -> triggers expansion
    // Raw expansion: [75, 2.5] + 2 * ([75, 2.5] - [50, 4.0]) = [125.0, -0.5]
    // Clamped to [40..120] x [0.5..5.0] -> [120.0, 0.5]
    const expandAdvice = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 91.0 },
      },
    });

    expect(expandAdvice.simplexUpdated).toBe(false);
    expect(expandAdvice.recommendedTrial.operation).toBe("expansion");
    expect(expandAdvice.recommendedTrial.unclampedCoordinates[0]).toBeCloseTo(125.0, 12);
    expect(expandAdvice.recommendedTrial.unclampedCoordinates[1]).toBeCloseTo(-0.5, 12);
    expect(expandAdvice.recommendedTrial.coordinates[0]).toBeCloseTo(120.0, 12);
    expect(expandAdvice.recommendedTrial.coordinates[1]).toBeCloseTo(0.5, 12);
    expect(expandAdvice.recommendedTrial.wasClamped).toBe(true);
    expect(expandAdvice.recommendedTrial.clampedFactors).toHaveLength(2);

    // Case A: Expansion outperforms reflection (94.5 > 91.0) -> accept expansion [120.0, 0.5]
    const acceptedExpansion = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 91.0 },
        expansion: { response: 94.5 },
      },
    });
    expect(acceptedExpansion.simplexUpdated).toBe(true);
    expect(acceptedExpansion.stepResolution.acceptedOperation).toBe("expansion");
    expect(acceptedExpansion.activeGeometry.bestVertex.response).toBeCloseTo(94.5, 12);
    expect(acceptedExpansion.activeGeometry.bestVertex.coordinates).toEqual([120.0, 0.5]);

    // Case B: Expansion underperforms reflection (89.0 <= 91.0) -> retain reflection [100.0, 1.0]
    const retainedReflection = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 91.0 },
        expansion: { response: 89.0 },
      },
    });
    expect(retainedReflection.simplexUpdated).toBe(true);
    expect(retainedReflection.stepResolution.acceptedOperation).toBe("reflection");
    expect(retainedReflection.activeGeometry.bestVertex.response).toBeCloseTo(91.0, 12);
    expect(retainedReflection.activeGeometry.bestVertex.coordinates).toEqual([100.0, 1.0]);
  });

  it("accepts reflection directly when it beats second-worst without beating best and advances to next bound-clamped reflection", () => {
    // y_secondWorst (72.0) < y_R (78.0) <= y_best (84.0)
    const result = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { id: "Run-4R", response: 78.0 },
      },
    });

    expect(result.simplexUpdated).toBe(true);
    expect(result.stepResolution.status).toBe("accepted");
    expect(result.stepResolution.acceptedOperation).toBe("reflection");
    expect(result.stepResolution.replacedWorstVertex?.id).toBe("Run-3");

    // Updated simplex: Run-2 ([90, 3.0], 84.0), Run-4R ([100, 1.0], 78.0), Run-1 ([60, 2.0], 72.0)
    // New centroid excluding worst Run-1 ([60, 2.0]) = ([90, 3.0] + [100, 1.0]) / 2 = [95.0, 2.0]
    expect(result.activeGeometry.centroidExcludingWorst[0]).toBeCloseTo(95.0, 12);
    expect(result.activeGeometry.centroidExcludingWorst[1]).toBeCloseTo(2.0, 12);

    // Next reflection = 2 * [95, 2.0] - [60, 2.0] = [130.0, 2.0] -> clamped to [120.0, 2.0]
    expect(result.recommendedTrial.operation).toBe("reflection");
    expect(result.recommendedTrial.unclampedCoordinates).toEqual([130.0, 2.0]);
    expect(result.recommendedTrial.coordinates).toEqual([120.0, 2.0]);
    expect(result.recommendedTrial.wasClamped).toBe(true);
  });

  it("recommends exact outside contraction when y_worst < y_R <= y_secondWorst and handles acceptance or shrink", () => {
    // y_worst (55.0) < y_R (64.0) <= y_secondWorst (72.0)
    // Outside contraction: [75, 2.5] + 0.5 * ([75, 2.5] - [50, 4.0]) = [87.5, 1.75]
    const ocAdvice = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 64.0 },
      },
    });

    expect(ocAdvice.simplexUpdated).toBe(false);
    expect(ocAdvice.recommendedTrial.operation).toBe("outside-contraction");
    expect(ocAdvice.recommendedTrial.coordinates[0]).toBeCloseTo(87.5, 12);
    expect(ocAdvice.recommendedTrial.coordinates[1]).toBeCloseTo(1.75, 12);

    // Tie y_OC == y_R (64.0 >= 64.0) is accepted per Lagarias et al. (1998)
    const ocAccepted = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 64.0 },
        outsideContraction: { response: 64.0 },
      },
    });
    expect(ocAccepted.simplexUpdated).toBe(true);
    expect(ocAccepted.stepResolution.acceptedOperation).toBe("outside-contraction");

    // Failure y_OC (60.0) < y_R (64.0) triggers shrink toward best Run-2 ([90, 3.0])
    const ocShrink = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 64.0 },
        outsideContraction: { response: 60.0 },
      },
    });
    expect(ocShrink.simplexUpdated).toBe(false);
    expect(ocShrink.stepResolution.status).toBe("shrink-required");
    expect(ocShrink.recommendedTrial.operation).toBe("shrink");
    expect(ocShrink.recommendedBatchTrials).toHaveLength(2);
    // Shrink of Run-1 ([60, 2.0]) toward [90, 3.0]: [75.0, 2.5]
    expect(ocShrink.recommendedBatchTrials[0].coordinates).toEqual([75.0, 2.5]);
    // Shrink of Run-3 ([50, 4.0]) toward [90, 3.0]: [70.0, 3.5]
    expect(ocShrink.recommendedBatchTrials[1].coordinates).toEqual([70.0, 3.5]);

    const shrunkSimplex = applyShrinkEvaluations(
      REACTION_FACTORS_2D,
      ocShrink.inputGeometry.bestVertex,
      [
        { id: "S1", coordinates: [75.0, 2.5], response: 80.0 },
        { id: "S2", coordinates: [70.0, 3.5], response: 77.0 },
      ]
    );
    expect(shrunkSimplex).toHaveLength(3);
    expect(shrunkSimplex[0].coordinates).toEqual([90, 3.0]);
  });

  it("recommends exact inside contraction when y_R <= y_worst and enforces strict improvement over worst", () => {
    // y_R (48.0) <= y_worst (55.0)
    // Inside contraction: [75, 2.5] - 0.5 * ([75, 2.5] - [50, 4.0]) = [62.5, 3.25]
    const icAdvice = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 48.0 },
      },
    });

    expect(icAdvice.simplexUpdated).toBe(false);
    expect(icAdvice.recommendedTrial.operation).toBe("inside-contraction");
    expect(icAdvice.recommendedTrial.coordinates[0]).toBeCloseTo(62.5, 12);
    expect(icAdvice.recommendedTrial.coordinates[1]).toBeCloseTo(3.25, 12);

    // Strict improvement y_IC (61.0) > y_worst (55.0) -> accepted
    const icAccepted = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 48.0 },
        insideContraction: { response: 61.0 },
      },
    });
    expect(icAccepted.simplexUpdated).toBe(true);
    expect(icAccepted.stepResolution.acceptedOperation).toBe("inside-contraction");

    // Tie with worst y_IC (55.0) <= y_worst (55.0) -> rejected, triggers shrink
    const icShrink = adviseNextSimplexTrial({
      factors: REACTION_FACTORS_2D,
      vertices: REACTION_VERTICES_2D,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 48.0 },
        insideContraction: { response: 55.0 },
      },
    });
    expect(icShrink.simplexUpdated).toBe(false);
    expect(icShrink.stepResolution.status).toBe("shrink-required");
  });

  it("supports minimization goal with custom Nelder-Mead coefficients and 3-factor boundary clamping", () => {
    const hplcFactors: readonly SimplexFactorSpec[] = [
      { name: "pH", min: 2.5, max: 7.0 },
      { name: "AcetonitrilePct", min: 15, max: 75 },
      { name: "ColumnTemp", min: 25, max: 55 },
    ];
    // Minimizing % co-eluting impurity across k + 1 = 4 vertices
    const vertices: readonly SimplexVertex[] = [
      { id: "H1", coordinates: [3.0, 30, 30], response: 1.8 },
      { id: "H2", coordinates: [4.5, 45, 40], response: 0.45 }, // Best (lowest impurity)
      { id: "H3", coordinates: [4.5, 30, 35], response: 1.1 },
      { id: "H4", coordinates: [6.5, 20, 50], response: 3.6 }, // Worst (highest impurity)
    ];

    const customCoeffs = { alpha: 1.2, gamma: 2.0, beta: 0.4, sigma: 0.5 };
    const advice = adviseNextSimplexTrial({
      factors: hplcFactors,
      vertices,
      goal: "minimize",
      coefficients: customCoeffs,
    });

    expect(advice.inputGeometry.bestVertex.id).toBe("H2");
    expect(advice.inputGeometry.secondWorstVertex.id).toBe("H1");
    expect(advice.inputGeometry.worstVertex.id).toBe("H4");

    // Centroid excluding H4: ([4.5, 45, 40] + [4.5, 30, 35] + [3.0, 30, 30]) / 3 = [4.0, 35.0, 35.0]
    expect(advice.centroidExcludingWorst[0]).toBeCloseTo(4.0, 12);
    expect(advice.centroidExcludingWorst[1]).toBeCloseTo(35.0, 12);
    expect(advice.centroidExcludingWorst[2]).toBeCloseTo(35.0, 12);

    // Ray d = [4.0 - 6.5, 35 - 20, 35 - 50] = [-2.5, 15.0, -15.0]
    // Raw reflection (alpha=1.2): [4.0, 35, 35] + 1.2 * [-2.5, 15, -15] = [1.0, 53.0, 17.0]
    // Clamped to [2.5..7.0] x [15..75] x [25..55] -> [2.5, 53.0, 25.0]
    expect(advice.recommendedTrial.operation).toBe("reflection");
    expect(advice.recommendedTrial.unclampedCoordinates[0]).toBeCloseTo(1.0, 12);
    expect(advice.recommendedTrial.unclampedCoordinates[1]).toBeCloseTo(53.0, 12);
    expect(advice.recommendedTrial.unclampedCoordinates[2]).toBeCloseTo(17.0, 12);
    expect(advice.recommendedTrial.coordinates).toEqual([2.5, 53.0, 25.0]);
    expect(advice.recommendedTrial.wasClamped).toBe(true);

    // If reflection yields impurity 0.20% (< best 0.45%), next trial is expansion
    const expAdvice = adviseNextSimplexTrial({
      factors: hplcFactors,
      vertices,
      goal: "minimize",
      coefficients: customCoeffs,
      stageEvaluation: { reflection: { response: 0.2 } },
    });
    // Raw expansion (alpha*gamma = 2.4): [4, 35, 35] + 2.4 * [-2.5, 15, -15] = [-2.0, 71.0, -1.0]
    // Clamped -> [2.5, 71.0, 25.0]
    expect(expAdvice.recommendedTrial.operation).toBe("expansion");
    expect(expAdvice.recommendedTrial.coordinates).toEqual([2.5, 71.0, 25.0]);
  });

  it("generates equilateral Spendley-Hext-Himsworth regular 3D simplices with regularityRatio = 1 and detects hyperplane degeneracy", () => {
    const factors3D: readonly SimplexFactorSpec[] = [
      { name: "Temp", min: 0, max: 100 },
      { name: "Pressure", min: 1, max: 11 },
      { name: "FlowRate", min: 0.2, max: 2.2 },
    ];

    const regularDesign = generateInitialBenchSimplex({
      factors: factors3D,
      startCoordinates: [20, 3, 0.6],
      stepFraction: 0.3,
      method: "spendley-regular",
    });

    expect(regularDesign.trials).toHaveLength(4);
    expect(regularDesign.regularityRatio).toBeCloseTo(1.0, 12);

    // Check all 6 normalized pairwise edge lengths of the regular tetrahedron are equal to stepFraction = 0.3
    const normPts = regularDesign.trials.map((t) => t.normalizedCoordinates);
    for (let a = 0; a < 4; a += 1) {
      for (let b = a + 1; b < 4; b += 1) {
        const dist = Math.hypot(
          normPts[a][0] - normPts[b][0],
          normPts[a][1] - normPts[b][1],
          normPts[a][2] - normPts[b][2]
        );
        expect(dist).toBeCloseTo(0.3, 12);
      }
    }

    // Exact volume of regular tetrahedron with edge L = 0.3 is L^3 / (6 * sqrt(2))
    const expectedTetraVolume = Math.pow(0.3, 3) / (6 * Math.SQRT2);
    expect(regularDesign.normalizedSimplexVolume).toBeCloseTo(expectedTetraVolume, 12);

    // Now test coplanar 3D simplex (all 4 points lie on z = 1.0 plane) -> zero volume & degenerate
    const coplanarGeom = computeSimplexGeometry(factors3D, [
      { coordinates: [20, 3, 1.0], response: 50 },
      { coordinates: [60, 3, 1.0], response: 65 },
      { coordinates: [40, 8, 1.0], response: 70 },
      { coordinates: [30, 5, 1.0], response: 58 },
    ]);
    expect(coplanarGeom.diagnostics.normalizedSimplexVolume).toBeCloseTo(0, 12);
    expect(coplanarGeom.diagnostics.regularityRatio).toBeCloseTo(0, 12);
    expect(coplanarGeom.diagnostics.isDegenerate).toBe(true);
    expect(coplanarGeom.diagnostics.warnings.length).toBeGreaterThan(0);
  });

  it("converges sequentially to both an interior 3D response maximum and a box-constrained boundary optimum", () => {
    // (a) 3D coupled catalytic yield response surface with unique interior peak at [82.0, 2.4, 45.0] -> max yield 96.5%
    const factors3D: readonly SimplexFactorSpec[] = [
      { name: "Temp", min: 40, max: 120 },
      { name: "Loading", min: 0.5, max: 5.0 },
      { name: "Time", min: 10, max: 90 },
    ];
    const interiorRun = runSequentialSimplexOptimization({
      factors: factors3D,
      goal: "maximize",
      maxEvaluations: 180,
      tolerances: {
        responseSpreadTolerance: 1e-7,
        normalizedEdgeTolerance: 1e-4,
      },
      evaluate: ([t, c, tau]) => {
        const dt = (t - 82.0) / 15.0;
        const dc = (c - 2.4) / 0.8;
        const dtau = (tau - 45.0) / 20.0;
        return 96.5 - (4.0 * dt * dt + 5.0 * dc * dc + 3.0 * dtau * dtau + 1.5 * dt * dc);
      },
    });

    expect(interiorRun.converged).toBe(true);
    expect(interiorRun.bestVertex.response).toBeCloseTo(96.5, 3);
    expect(interiorRun.bestVertex.coordinates[0]).toBeCloseTo(82.0, 1);
    expect(interiorRun.bestVertex.coordinates[1]).toBeCloseTo(2.4, 2);
    expect(interiorRun.bestVertex.coordinates[2]).toBeCloseTo(45.0, 1);

    // (b) 2D surface whose unconstrained peak is at [145 °C, 1.2] outside safe reactor bounds [50..110] x [2.5..6.0]
    // Constrained optimum on separable concave surface lies strictly at corner [110.0, 2.5]
    const constrainedFactors: readonly SimplexFactorSpec[] = [
      { name: "Temp", min: 50, max: 110 },
      { name: "pH", min: 2.5, max: 6.0 },
    ];
    const boundaryRun = runSequentialSimplexOptimization({
      factors: constrainedFactors,
      goal: "maximize",
      maxEvaluations: 120,
      evaluate: ([t, ph]) => 99.0 - 0.02 * Math.pow(t - 145, 2) - 4.0 * Math.pow(ph - 1.2, 2),
    });

    // Verify EVERY recommended trial across entire history strictly respected [min, max] bounds
    for (const entry of boundaryRun.history) {
      expect(entry.coordinates[0]).toBeGreaterThanOrEqual(50);
      expect(entry.coordinates[0]).toBeLessThanOrEqual(110);
      expect(entry.coordinates[1]).toBeGreaterThanOrEqual(2.5);
      expect(entry.coordinates[1]).toBeLessThanOrEqual(6.0);
    }
    expect(boundaryRun.bestVertex.coordinates[0]).toBeCloseTo(110.0, 2);
    expect(boundaryRun.bestVertex.coordinates[1]).toBeCloseTo(2.5, 2);
    const expectedCornerYield = 99.0 - 0.02 * Math.pow(110 - 145, 2) - 4.0 * Math.pow(2.5 - 1.2, 2);
    expect(boundaryRun.bestVertex.response).toBeCloseTo(expectedCornerYield, 2);
  });

  it("rejects malformed simplex dimensions, invalid bounds/coefficients, and inconsistent stageEvaluation transitions", () => {
    // Wrong number of vertices (2 instead of k + 1 = 3)
    expect(() =>
      adviseNextSimplexTrial({
        factors: REACTION_FACTORS_2D,
        vertices: REACTION_VERTICES_2D.slice(0, 2),
      })
    ).toThrow(/requires exactly k \+ 1 = 3/);

    // Invalid factor bounds (min >= max)
    expect(() =>
      adviseNextSimplexTrial({
        factors: [{ name: "Temp", min: 100, max: 80 }],
        vertices: [
          { coordinates: [90], response: 10 },
          { coordinates: [95], response: 12 },
        ],
      })
    ).toThrow(/min < max/);

    // Invalid Nelder-Mead coefficients (gamma <= alpha)
    expect(() =>
      adviseNextSimplexTrial({
        factors: REACTION_FACTORS_2D,
        vertices: REACTION_VERTICES_2D,
        coefficients: { alpha: 1.5, gamma: 1.2 },
      })
    ).toThrow(/gamma > max\(1, alpha\)/);

    // Secondary probe provided without reflection
    expect(() =>
      adviseNextSimplexTrial({
        factors: REACTION_FACTORS_2D,
        vertices: REACTION_VERTICES_2D,
        stageEvaluation: { expansion: { response: 95.0 } },
      })
    ).toThrow(/before the reflection trial/);

    // Mismatched secondary probe (passing insideContraction when reflection beat bestVertex!)
    expect(() =>
      adviseNextSimplexTrial({
        factors: REACTION_FACTORS_2D,
        vertices: REACTION_VERTICES_2D,
        stageEvaluation: {
          reflection: { response: 92.0 },
          insideContraction: { response: 60.0 },
        },
      })
    ).toThrow(/expected expansion probe/);
  });
});
