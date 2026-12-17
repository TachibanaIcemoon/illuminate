import { describe, expect, it } from "vitest";
import {
  analyzeRsmExperiment,
  decodeRsmPoint,
  encodeRsmPoint,
  evaluateQuadraticRsm,
  expandQuadraticDesignRow,
  fitQuadraticRsmModel,
  generateBoxBehnkenDesign,
  generateCentralCompositeDesign,
  quadraticParameterCount,
  renderRsmContourSvg,
  solveStationaryPoint,
  type RsmFactorSpec,
} from "./rsmBoxBehnkenCcdContour.js";

describe("rsmBoxBehnkenCcdContour — RSM DOE, Quadratic OLS, Canonical Solver & Contour SVG", () => {
  it("1. generates valid 3, 4, and 5-factor Box-Behnken designs with orthogonal main effects and spherical edge points", () => {
    const bbd3 = generateBoxBehnkenDesign({ factorCount: 3 });
    expect(bbd3.runs).toHaveLength(15); // 12 edge + 3 center
    expect(bbd3.quadraticParameterCount).toBe(10);

    const bbd4 = generateBoxBehnkenDesign({ factorCount: 4 });
    expect(bbd4.runs).toHaveLength(27); // 24 edge + 3 center
    expect(bbd4.quadraticParameterCount).toBe(15);

    const bbd5 = generateBoxBehnkenDesign({ factorCount: 5 });
    expect(bbd5.runs).toHaveLength(46); // 40 edge + 6 center
    expect(bbd5.quadraticParameterCount).toBe(21);

    for (const design of [bbd3, bbd4, bbd5]) {
      // Every column sums to 0
      for (let col = 0; col < design.factorCount; col++) {
        const sum = design.codedMatrix.reduce((acc, row) => acc + row[col], 0);
        expect(sum).toBe(0);
      }
      // Edge points lie at squared radius 2 (no extreme corners); center points at 0
      for (const run of design.runs) {
        const rSq = run.coded.reduce((acc, v) => acc + v * v, 0);
        if (run.pointType === "edge") {
          expect(rSq).toBe(2);
          expect(run.coded.filter((v) => Math.abs(v) === 1)).toHaveLength(2);
        } else {
          expect(run.pointType).toBe("center");
          expect(rSq).toBe(0);
        }
      }
    }

    // Strict domain guards: k in 3..5 and centerPoints >= 1
    expect(() => generateBoxBehnkenDesign({ factorCount: 2 })).toThrow();
    expect(() => generateBoxBehnkenDesign({ factorCount: 6 })).toThrow();
    expect(() => generateBoxBehnkenDesign({ factorCount: 3, centerPoints: 0 })).toThrow();
  });

  it("2. generates 3..5-factor Central Composite Designs and satisfies exact spherical prediction-variance rotatability", () => {
    const ccd3 = generateCentralCompositeDesign({ factorCount: 3, alpha: "rotatable", centerPoints: 6 });
    expect(ccd3.runs).toHaveLength(20); // 8 cube + 6 axial + 6 center
    expect(ccd3.alpha).toBeCloseTo(Math.pow(8, 0.25), 12);

    const ccd4Face = generateCentralCompositeDesign({ factorCount: 4, alpha: "face-centered", centerPoints: 5 });
    expect(ccd4Face.runs).toHaveLength(29); // 16 + 8 + 5
    expect(ccd4Face.alpha).toBe(1.0);

    const ccd5Full = generateCentralCompositeDesign({ factorCount: 5, alpha: "spherical", centerPoints: 6 });
    expect(ccd5Full.runs).toHaveLength(48); // 32 + 10 + 6
    expect(ccd5Full.alpha).toBeCloseTo(Math.sqrt(5), 12);

    const ccd5Half = generateCentralCompositeDesign({
      factorCount: 5,
      fraction: "half",
      alpha: "rotatable",
      centerPoints: 6,
    });
    expect(ccd5Half.runs).toHaveLength(32); // 16 Resolution-V cube + 10 axial + 6 center
    expect(ccd5Half.alpha).toBeCloseTo(2.0, 12);
    for (const run of ccd5Half.runs.filter((r) => r.pointType === "factorial")) {
      const definingWord = run.coded.reduce((acc, v) => acc * v, 1);
      expect(definingWord).toBe(1); // I = +X1*X2*X3*X4*X5
    }

    // Verify exact rotatability: prediction variance x_m^T (X^T X)^(-1) x_m depends ONLY on radius ||x||_2
    const dummyY3 = ccd3.codedMatrix.map((x) => 10 + x[0] - x[1] * x[1]);
    const model3 = fitQuadraticRsmModel(ccd3.codedMatrix, dummyY3);
    const cov3 = model3.unscaledCovariance;
    const predVar = (pt: number[]): number => {
      const xm = expandQuadraticDesignRow(pt);
      let s = 0;
      for (let i = 0; i < xm.length; i++) {
        for (let j = 0; j < xm.length; j++) {
          s += xm[i] * cov3[i][j] * xm[j];
        }
      }
      return s;
    };

    const r = 1.25;
    const spherePoints3D: number[][] = [
      [r, 0, 0],
      [0, -r, 0],
      [r / Math.sqrt(3), r / Math.sqrt(3), -r / Math.sqrt(3)],
      [0.6 * r, -0.8 * r, 0],
      [(r * 1) / Math.sqrt(14), (r * 2) / Math.sqrt(14), (r * 3) / Math.sqrt(14)],
    ];
    const baselineVar = predVar(spherePoints3D[0]);
    for (const pt of spherePoints3D.slice(1)) {
      expect(predVar(pt)).toBeCloseTo(baselineVar, 11);
    }

    // Orthogonal alpha check: mean-centered pure quadratic columns x_i^2 - mean(x_i^2) are mutually orthogonal
    const ccd4Ortho = generateCentralCompositeDesign({ factorCount: 4, alpha: "orthogonal", centerPoints: 6 });
    const n4 = ccd4Ortho.codedMatrix.length;
    const sqCols = [0, 1, 2, 3].map((col) => {
      const raw = ccd4Ortho.codedMatrix.map((row) => row[col] * row[col]);
      const mean = raw.reduce((a, b) => a + b, 0) / n4;
      return raw.map((v) => v - mean);
    });
    const dot01 = sqCols[0].reduce((acc, v, idx) => acc + v * sqCols[1][idx], 0);
    expect(dot01).toBeCloseTo(0, 11);
  });

  it("3. fits 3-factor quadratic polynomial via OLS, decodes natural units, and solves a concave maximum x* = -0.5 B^(-1) b", () => {
    const factors: RsmFactorSpec[] = [
      { name: "Temperature", unit: "°C", low: 60, high: 100 }, // center 80, half 20
      { name: "ReactionTime", unit: "h", low: 2, high: 6 }, // center 4, half 2
      { name: "Catalyst", unit: "mol%", low: 1, high: 5 }, // center 3, half 2
    ];
    const design = generateBoxBehnkenDesign({ factors, centerPoints: 3 });

    // True coded optimum at x* = [0.4, -0.25, 0.5] with y* = 94.5 and negative-definite symmetric B
    const trueXStar = [0.4, -0.25, 0.5];
    const trueB: number[][] = [
      [-6.0, 1.2, -0.8],
      [1.2, -4.5, 0.6],
      [-0.8, 0.6, -5.0],
    ];
    // Since b + 2 B x* = 0 => b = -2 B x*
    const trueLinearB = [0, 1, 2].map(
      (i) => -2 * (trueB[i][0] * trueXStar[0] + trueB[i][1] * trueXStar[1] + trueB[i][2] * trueXStar[2]),
    );
    // y(x) = 94.5 + (x - x*)^T B (x - x*) => b0 = 94.5 + x*^T B x*
    let quadAtOpt = 0;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        quadAtOpt += trueXStar[i] * trueB[i][j] * trueXStar[j];
      }
    }
    const trueB0 = 94.5 + quadAtOpt;

    const y = design.codedMatrix.map((x) =>
      evaluateQuadraticRsm({ b0: trueB0, b: trueLinearB, B: trueB }, x),
    );

    // Fit directly from naturalMatrix to test natural -> coded transformation too
    const model = fitQuadraticRsmModel(design.naturalMatrix, y, {
      factors,
      inputSpace: "natural",
    });

    expect(model.rSquared).toBeCloseTo(1.0, 12);
    expect(model.b0).toBeCloseTo(trueB0, 10);
    for (let i = 0; i < 3; i++) {
      expect(model.b[i]).toBeCloseTo(trueLinearB[i], 10);
      for (let j = 0; j < 3; j++) {
        expect(model.B[i][j]).toBeCloseTo(trueB[i][j], 10);
        expect(model.hessian[i][j]).toBeCloseTo(2 * trueB[i][j], 10);
      }
    }

    const stat = solveStationaryPoint(model);
    expect(stat.classification).toBe("maximum");
    expect(stat.isSingularHessian).toBe(false);
    expect(stat.isWithinCubeBounds).toBe(true);
    expect(stat.hessianEigenvalues.every((ev) => ev < 0)).toBe(true);
    expect(stat.predictedResponse).toBeCloseTo(94.5, 10);

    for (let i = 0; i < 3; i++) {
      expect(stat.coded[i]).toBeCloseTo(trueXStar[i], 10);
    }
    // Natural optimum: [80 + 0.4*20 = 88 °C, 4 - 0.25*2 = 3.5 h, 3 + 0.5*2 = 4.0 mol%]
    expect(stat.natural[0]).toBeCloseTo(88.0, 10);
    expect(stat.natural[1]).toBeCloseTo(3.5, 10);
    expect(stat.natural[2]).toBeCloseTo(4.0, 10);
    expect(encodeRsmPoint(decodeRsmPoint(trueXStar, factors), factors)).toEqual(
      expect.arrayContaining(trueXStar.map((v) => expect.closeTo(v, 12))),
    );
  });

  it("4. classifies a 4-factor convex minimum and satisfies the exact canonical eigen-axis identity", () => {
    const ccd4 = generateCentralCompositeDesign({ factorCount: 4, alpha: "rotatable", centerPoints: 6 });
    const trueB: number[][] = [
      [4.0, -0.9, 0.5, 0.2],
      [-0.9, 5.5, -0.4, 0.7],
      [0.5, -0.4, 3.2, -0.6],
      [0.2, 0.7, -0.6, 6.0],
    ];
    const trueLinear = [-2.4, 1.8, -1.1, 3.0];
    const trueB0 = 18.2;

    const y = ccd4.codedMatrix.map((x) =>
      evaluateQuadraticRsm({ b0: trueB0, b: trueLinear, B: trueB }, x),
    );
    const model = fitQuadraticRsmModel(ccd4.codedMatrix, y);
    const stat = solveStationaryPoint(model);

    expect(stat.classification).toBe("minimum");
    expect(stat.hessianEigenvalues).toHaveLength(4);
    expect(stat.hessianEigenvalues.every((ev) => ev > 0)).toBe(true);

    // Check V^T V = I_4 (orthonormality of canonical axes)
    const V = stat.canonicalAxes;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let dot = 0;
        for (let r = 0; r < 4; r++) {
          dot += V[r][i] * V[r][j];
        }
        expect(dot).toBeCloseTo(i === j ? 1 : 0, 12);
      }
    }

    // Verify canonical RSM equation: y_hat(x) = y_hat(x*) + sum_{m=0}^3 lambda_m * w_m^2, where w = V^T (x - x*)
    const probeX = [0.7, -0.5, 0.9, -0.3];
    const dx = probeX.map((val, i) => val - stat.coded[i]);
    const w = [0, 1, 2, 3].map((m) => dx.reduce((acc, dVal, r) => acc + V[r][m] * dVal, 0));
    const canonicalY =
      stat.predictedResponse +
      w.reduce((acc, wm, m) => acc + stat.canonicalEigenvalues[m] * wm * wm, 0);
    expect(canonicalY).toBeCloseTo(evaluateQuadraticRsm(model, probeX), 10);
  });

  it("5. classifies a 5-factor indefinite response surface as a saddle point with zero stationary gradient", () => {
    const bbd5 = generateBoxBehnkenDesign({ factorCount: 5, centerPoints: 6 });
    expect(quadraticParameterCount(5)).toBe(21);

    // Indefinite quadratic matrix B (positive curvature along X1, X4 and negative along X2, X3, X5 + interactions)
    const trueB: number[][] = [
      [3.5, 0.7, -0.5, 0.2, 0.0],
      [0.7, -4.2, 0.6, -0.3, 0.4],
      [-0.5, 0.6, -2.8, 0.5, -0.2],
      [0.2, -0.3, 0.5, 2.9, 0.8],
      [0.0, 0.4, -0.2, 0.8, -3.6],
    ];
    const trueLinear = [1.5, -2.2, 0.9, -1.7, 2.6];
    const y = bbd5.codedMatrix.map((x) =>
      evaluateQuadraticRsm({ b0: 62.0, b: trueLinear, B: trueB }, x),
    );

    const model = fitQuadraticRsmModel(bbd5.codedMatrix, y);
    expect(model.parameterCount).toBe(21);
    expect(model.rSquared).toBeCloseTo(1.0, 12);

    const stat = solveStationaryPoint(model);
    expect(stat.classification).toBe("saddle");
    expect(stat.hessianEigenvalues.some((ev) => ev > 1)).toBe(true);
    expect(stat.hessianEigenvalues.some((ev) => ev < -1)).toBe(true);

    // Verify stationary gradient grad y(x*) = b + 2 B x* === 0
    for (let i = 0; i < 5; i++) {
      let gradI = model.b[i];
      for (let j = 0; j < 5; j++) {
        gradI += 2 * model.B[i][j] * stat.coded[j];
      }
      expect(gradI).toBeCloseTo(0, 10);
    }
  });

  it("6. detects a singular Hessian stationary ridge and computes the minimum-norm pseudoinverse apex", () => {
    const bbd3 = generateBoxBehnkenDesign({ factorCount: 3 });
    // Surface depends only on (x1 + x2) and x3: y = 80 + 4*(x1 + x2) - 2*(x1 + x2)^2 - 3*(x3 - 0.5)^2
    // Stationary ridge line: x1 + x2 = 1.0, x3 = 0.5; minimum-norm point on x1 + x2 = 1.0 is x1 = 0.5, x2 = 0.5!
    const y = bbd3.codedMatrix.map((x) => {
      const s = x[0] + x[1];
      const dz = x[2] - 0.5;
      return 80 + 4 * s - 2 * s * s - 3 * dz * dz;
    });

    const model = fitQuadraticRsmModel(bbd3.codedMatrix, y);
    const stat = solveStationaryPoint(model);

    expect(stat.isSingularHessian).toBe(true);
    expect(stat.classification).toBe("ridge");
    expect(stat.coded[0]).toBeCloseTo(0.5, 8);
    expect(stat.coded[1]).toBeCloseTo(0.5, 8);
    expect(stat.coded[2]).toBeCloseTo(0.5, 8);
    expect(stat.predictedResponse).toBeCloseTo(82.0, 8);
  });

  it("7. computes exact ANOVA pure-error / lack-of-fit decomposition and hat-leverage LOOCV PRESS on noisy data", () => {
    const bbd3 = generateBoxBehnkenDesign({ factorCount: 3, centerPoints: 5 }); // 17 runs, p = 10 => residualDf = 7, pureErrorDf = 4, lackOfFitDf = 3
    const deterministicNoise = [
      0.35, -0.42, 0.18, -0.27, 0.51, -0.33, 0.24, -0.19, 0.44, -0.38, 0.15, -0.29,
      // 5 center replicates around ~75.0:
      0.62, -0.48, 0.15, -0.55, 0.26,
    ];
    const y = bbd3.codedMatrix.map(
      (x, idx) =>
        75.0 +
        4.2 * x[0] -
        3.1 * x[1] +
        2.5 * x[2] -
        5.0 * x[0] * x[0] -
        4.4 * x[1] * x[1] -
        3.8 * x[2] * x[2] +
        1.8 * x[0] * x[1] +
        deterministicNoise[idx],
    );

    const model = fitQuadraticRsmModel(bbd3.codedMatrix, y);

    expect(model.anova.totalDf).toBe(16);
    expect(model.anova.regressionDf).toBe(9);
    expect(model.anova.residualDf).toBe(7);
    expect(model.anova.pureErrorDf).toBe(4);
    expect(model.anova.lackOfFitDf).toBe(3);
    expect(model.anova.regressionSS + model.anova.residualSS).toBeCloseTo(model.anova.totalSS, 10);
    expect(model.anova.pureErrorSS + model.anova.lackOfFitSS).toBeCloseTo(model.anova.residualSS, 10);
    expect(model.anova.fStat).toBeGreaterThan(50);
    expect(model.anova.pValue).toBeLessThan(1e-4);
    expect(model.anova.lackOfFitF).not.toBeNull();
    expect(model.anova.lackOfFitPValue).toBeGreaterThan(0.1); // Quadratic model has no true lack of fit

    // Sum of hat-matrix leverages equals parameter count p = 10
    const leverageSum = model.leverages.reduce((a, b) => a + b, 0);
    expect(leverageSum).toBeCloseTo(10, 10);

    // Brute-force N-fold Leave-One-Out Cross-Validation must match leverage shortcut PRESS identically
    let brutePress = 0;
    for (let leaveOut = 0; leaveOut < y.length; leaveOut++) {
      const subX = bbd3.codedMatrix.filter((_, idx) => idx !== leaveOut);
      const subY = y.filter((_, idx) => idx !== leaveOut);
      const subModel = fitQuadraticRsmModel(subX, subY);
      const pred = evaluateQuadraticRsm(subModel, bbd3.codedMatrix[leaveOut]);
      const err = y[leaveOut] - pred;
      brutePress += err * err;
    }
    expect(model.press).toBeCloseTo(brutePress, 8);
    expect(model.predRSquared).toBeCloseTo(1 - brutePress / model.anova.totalSS, 10);
  });

  it("8. renders valid standalone 2D contour <svg> with Marching-Squares isolines, stationary marker, and XML escaping", () => {
    const factors: RsmFactorSpec[] = [
      { name: "Temp & Heat", unit: "°C", low: 50, high: 90 },
      { name: "pH <Buffer>", unit: "pH", low: 4, high: 8 },
      { name: "FlowRate", unit: "mL/min", low: 0.5, high: 2.5 },
    ];
    const ccd = generateCentralCompositeDesign({ factors, alpha: "face-centered", centerPoints: 4 });
    const y = ccd.codedMatrix.map(
      (x) =>
        88 -
        6 * (x[0] - 0.25) * (x[0] - 0.25) -
        5 * (x[1] + 0.2) * (x[1] + 0.2) -
        4 * (x[2] - 0.1) * (x[2] - 0.1) +
        1.6 * x[0] * x[1],
    );
    const model = fitQuadraticRsmModel(ccd.codedMatrix, y, { factors });

    const svg = renderRsmContourSvg(model, {
      xFactorIndex: 0,
      yFactorIndex: 1,
      holdAtStationaryPoint: true,
      gridResolution: 36,
      contourLevels: [75, 80, 84, 87],
      designPoints: ccd.codedMatrix,
      title: "Yield (%) vs Temp & <pH>",
    });

    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain('class="rsm-heatmap"');
    expect(svg).toContain('class="rsm-contour-lines"');
    expect(svg).toContain('data-level="84.0000"');
    expect(svg).toContain('class="rsm-stationary-point" data-classification="maximum"');
    expect(svg).toContain('class="rsm-design-points"');
    expect(svg).toContain('class="rsm-colorbar"');
    // Properly escaped XML entities
    expect(svg).toContain("Temp &amp; &lt;pH&gt;");
    expect(svg).toContain("pH &lt;Buffer&gt; (pH)");
  });

  it("9. runs end-to-end analyzeRsmExperiment pipeline and rejects underdetermined or rank-deficient designs", () => {
    const bbd3 = generateBoxBehnkenDesign({ factorCount: 3 });
    const y = bbd3.codedMatrix.map(
      (x) => 50 + 2 * x[0] - 3 * x[1] + x[2] - 4 * x[0] * x[0] - 5 * x[1] * x[1] - 3 * x[2] * x[2],
    );

    const report = analyzeRsmExperiment(bbd3.codedMatrix, y, {
      contour: { xFactorIndex: 1, yFactorIndex: 2, axisUnits: "coded" },
    });
    expect(report.stationaryPoint.classification).toBe("maximum");
    expect(report.contourSvg).not.toBeNull();
    expect(report.contourSvg!).toContain("X2 (coded)");

    const noSvgReport = analyzeRsmExperiment(bbd3.codedMatrix, y, { contour: false });
    expect(noSvgReport.contourSvg).toBeNull();

    // Underdetermined (< 10 runs for 3-factor quadratic) throws
    expect(() => fitQuadraticRsmModel(bbd3.codedMatrix.slice(0, 8), y.slice(0, 8))).toThrow(/insufficient runs/i);

    // Rank-deficient 2-level factorial replicated twice (16 runs, all x_i^2 === 1 collinear with intercept!) throws
    const twoLevelCube: number[][] = [];
    for (let rep = 0; rep < 2; rep++) {
      for (let mask = 0; mask < 8; mask++) {
        twoLevelCube.push([mask & 1 ? 1 : -1, mask & 2 ? 1 : -1, mask & 4 ? 1 : -1]);
      }
    }
    const cubeY = twoLevelCube.map((x) => x[0] + x[1] + x[2]);
    expect(() => fitQuadraticRsmModel(twoLevelCube, cubeY)).toThrow(/rank-deficient|singular/i);
  });
});
