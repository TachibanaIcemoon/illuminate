import { describe, expect, it } from "vitest";
import {
  computePls1VipScores,
  fitPls1NipalsLoocv,
  predictPls1,
  selectVipFeatures
} from "./pls1NipalsLoocvVip.js";

/** Deterministic mulberry32 PRNG for reproducible synthetic spectra & noise. */
function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Inverts a small symmetric positive-definite matrix via Gauss-Jordan elimination. */
function invertMatrix(A: number[][]): number[][] {
  const m = A.length;
  const aug = A.map((row, i) => [
    ...row,
    ...Array.from({ length: m }, (_, j) => (i === j ? 1 : 0))
  ]);

  for (let col = 0; col < m; col++) {
    let pivot = col;
    for (let row = col + 1; row < m; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) {
        pivot = row;
      }
    }
    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const diag = aug[col][col];
    for (let k = 0; k < 2 * m; k++) {
      aug[col][k] /= diag;
    }
    for (let row = 0; row < m; row++) {
      if (row === col) continue;
      const factor = aug[row][col];
      for (let k = 0; k < 2 * m; k++) {
        aug[row][k] -= factor * aug[col][k];
      }
    }
  }

  return aug.map((row) => row.slice(m));
}

describe("PLS-1 NIPALS Spectral Regression, LOOCV Q^2 & VIP Selector", () => {
  it("satisfies NIPALS orthogonal score, unit-upper-triangular P^T W, and physical reconstruction identities", () => {
    const rng = createSeededRng(20260501);
    const n = 12;
    const p = 8;
    const X: number[][] = [];
    const y: number[] = [];

    for (let i = 0; i < n; i++) {
      const z1 = -1.5 + (3.0 * i) / (n - 1);
      const z2 = Math.sin(0.9 * i);
      const z3 = Math.cos(1.3 * i);
      const row: number[] = [];
      for (let j = 0; j < p; j++) {
        const val =
          10 +
          0.5 * j +
          z1 * Math.exp(-0.15 * j) +
          0.7 * z2 * Math.cos(0.4 * j) +
          0.4 * z3 * Math.sin(0.6 * j) +
          0.02 * (rng() - 0.5);
        row.push(val);
      }
      X.push(row);
      y.push(4.2 + 2.4 * z1 - 1.1 * z2 + 0.35 * z3 + 0.01 * (rng() - 0.5));
    }

    const A = 4;
    const res = fitPls1NipalsLoocv(X, y, {
      maxComponents: A,
      selectedComponents: A,
      preprocessing: "mean-center"
    });

    // 1. Orthogonal scores T^T T (off-diagonal == 0) and unit-norm weights ||w_a||_2 == 1
    for (let a = 0; a < A; a++) {
      let wNormSq = 0;
      for (let j = 0; j < p; j++) {
        wNormSq += res.weights[j][a] * res.weights[j][a];
      }
      expect(wNormSq).toBeCloseTo(1.0, 12);

      for (let b = 0; b < A; b++) {
        let tDot = 0;
        for (let i = 0; i < n; i++) {
          tDot += res.scores[i][a] * res.scores[i][b];
        }
        if (a !== b) {
          expect(Math.abs(tDot)).toBeLessThan(1e-11);
        } else {
          expect(tDot).toBeGreaterThan(0);
        }
      }
    }

    // 2. P^T W is strictly unit upper triangular: (P^T W)_{a,a} = 1 and (P^T W)_{k,a} = 0 for k > a
    for (let k = 0; k < A; k++) {
      for (let a = 0; a < A; a++) {
        let pkDotWa = 0;
        for (let j = 0; j < p; j++) {
          pkDotWa += res.xLoadings[j][k] * res.weights[j][a];
        }
        if (k === a) {
          expect(pkDotWa).toBeCloseTo(1.0, 11);
        } else if (k > a) {
          expect(Math.abs(pkDotWa)).toBeLessThan(1e-11);
        }
      }
    }

    // 3. Direct projection T = X_0 R and variance explained R^2_X = 1 - ||X_0 - T P^T||_F^2 / ||X_0||_F^2
    let sstX = 0;
    let sseX = 0;
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < A; a++) {
        let proj = 0;
        for (let j = 0; j < p; j++) {
          const x0ij = (X[i][j] - res.xMean[j]) / res.xScale[j];
          proj += x0ij * res.effectiveWeights[j][a];
        }
        expect(proj).toBeCloseTo(res.scores[i][a], 11);
      }

      for (let j = 0; j < p; j++) {
        const x0ij = (X[i][j] - res.xMean[j]) / res.xScale[j];
        let xHat0 = 0;
        for (let a = 0; a < A; a++) {
          xHat0 += res.scores[i][a] * res.xLoadings[j][a];
        }
        sstX += x0ij * x0ij;
        const errX = x0ij - xHat0;
        sseX += errX * errX;
      }
    }
    expect(res.r2X).toBeCloseTo(1 - sseX / sstX, 11);

    // 4. Equivalence of latent prediction (yMean + T q) and physical prediction (b0 + X b)
    const batchPreds = predictPls1(res, X);
    for (let i = 0; i < n; i++) {
      let latentY = res.yMean;
      for (let a = 0; a < A; a++) {
        latentY += res.scores[i][a] * res.yLoadings[a];
      }
      expect(res.fittedValues[i]).toBeCloseTo(latentY, 11);
      expect(batchPreds[i]).toBeCloseTo(latentY, 11);
    }
  });

  it("converges to exact OLS multiple linear regression and analytical Sherman-Morrison hat-matrix PRESS at A = p", () => {
    const X = [
      [1.2, 0.5, 2.1],
      [2.0, 1.8, 1.4],
      [2.8, 0.9, 3.3],
      [3.5, 2.7, 2.0],
      [4.1, 1.4, 4.2],
      [4.9, 3.2, 2.9],
      [5.4, 2.1, 4.8],
      [6.2, 3.9, 3.5],
      [6.8, 2.6, 5.5],
      [7.5, 4.4, 4.1]
    ];
    const y = [6.91, 9.42, 11.75, 13.88, 15.62, 17.94, 19.51, 21.87, 23.49, 25.63];
    const n = X.length;
    const p = X[0].length;

    // Closed-form OLS: beta = (Z^T Z)^(-1) Z^T y where Z = [1, X]
    const Z = X.map((row) => [1, ...row]);
    const ZtZ = Array.from({ length: p + 1 }, (_, r) =>
      Array.from({ length: p + 1 }, (__, c) =>
        Z.reduce((acc, row) => acc + row[r] * row[c], 0)
      )
    );
    const ZtZInv = invertMatrix(ZtZ);
    const Zty = Array.from({ length: p + 1 }, (_, r) =>
      Z.reduce((acc, row, i) => acc + row[r] * y[i], 0)
    );
    const betaOls = ZtZInv.map((invRow) =>
      invRow.reduce((acc, val, c) => acc + val * Zty[c], 0)
    );

    // Closed-form Allen PRESS via diagonal hat matrix h_ii = z_i^T (Z^T Z)^(-1) z_i
    let analyticalPress = 0;
    const analyticalLooResiduals: number[] = [];
    for (let i = 0; i < n; i++) {
      const zi = Z[i];
      const yHatOls = zi.reduce((acc, val, c) => acc + val * betaOls[c], 0);
      let hii = 0;
      for (let r = 0; r < p + 1; r++) {
        for (let c = 0; c < p + 1; c++) {
          hii += zi[r] * ZtZInv[r][c] * zi[c];
        }
      }
      const looErr = (y[i] - yHatOls) / (1 - hii);
      analyticalLooResiduals.push(looErr);
      analyticalPress += looErr * looErr;
    }

    const plsFull = fitPls1NipalsLoocv(X, y, {
      maxComponents: p,
      selectedComponents: p,
      preprocessing: "mean-center"
    });

    expect(plsFull.intercept).toBeCloseTo(betaOls[0], 10);
    for (let j = 0; j < p; j++) {
      expect(plsFull.regressionVector[j]).toBeCloseTo(betaOls[j + 1], 10);
    }
    for (let i = 0; i < n; i++) {
      expect(plsFull.loocvResiduals[i]).toBeCloseTo(analyticalLooResiduals[i], 10);
    }
    expect(plsFull.press).toBeCloseTo(analyticalPress, 9);
    expect(plsFull.rmsecv).toBeCloseTo(Math.sqrt(analyticalPress / n), 10);
  });

  it("selects optimal latent rank A_opt = 2 minimizing RMSECV on overlapping 2-analyte Beer-Lambert spectra", () => {
    const rng = createSeededRng(987654321);
    const n = 18;
    const p = 24;

    // Pure-component molar absorptivity profiles with strong spectral overlap around channels 5..9
    const pureTarget = Array.from({ length: p }, (_, j) =>
      1.35 * Math.exp(-0.5 * Math.pow((j - 5) / 2.1, 2))
    );
    const pureInterferent = Array.from({ length: p }, (_, j) =>
      1.25 * Math.exp(-0.5 * Math.pow((j - 8) / 2.3, 2))
    );

    const X: number[][] = [];
    const y: number[] = [];

    for (let i = 0; i < n; i++) {
      const cTarget = 0.5 + 0.35 * (i % 6) + 0.08 * Math.floor(i / 6);
      const cInterferent = 0.4 + 0.65 * Math.floor(i / 6) + 0.12 * (5 - (i % 6));
      const spectrum = Array.from({ length: p }, (_, j) => {
        const baselineNoise = (j >= 13 ? 0.035 : 0.008) * (rng() - 0.5);
        return cTarget * pureTarget[j] + cInterferent * pureInterferent[j] + baselineNoise;
      });
      X.push(spectrum);
      y.push(cTarget + 0.025 * (rng() - 0.5));
    }

    const res = fitPls1NipalsLoocv(X, y, {
      maxComponents: 6,
      preprocessing: "mean-center"
    });

    // True Beer-Lambert rank is 2 (target + overlapping interferent)
    expect(res.optimalComponents).toBe(2);
    expect(res.activeComponents).toBe(2);
    expect(res.q2).toBeGreaterThan(0.98);
    expect(res.r2Y).toBeGreaterThan(0.99);

    // 1 component underfits due to uncompensated interferent; >2 components overfit baseline noise
    const rmsecvByA = res.componentHistory.map((h) => h.rmsecv);
    expect(rmsecvByA[1]).toBeLessThan(rmsecvByA[0] * 0.4);
    for (let a = 2; a < 6; a++) {
      expect(rmsecvByA[1]).toBeLessThan(rmsecvByA[a]);
    }

    // Calibration R^2_Y monotonically increases even as overfitting degrades LOOCV Q^2
    for (let a = 1; a < 6; a++) {
      expect(res.componentHistory[a].r2Y).toBeGreaterThanOrEqual(
        res.componentHistory[a - 1].r2Y - 1e-12
      );
    }

    // Predict on unseen noiseless test mixtures
    const testMixtures = [
      { c1: 1.15, c2: 0.55 },
      { c1: 2.05, c2: 1.85 }
    ];
    const XTest = testMixtures.map(({ c1, c2 }) =>
      Array.from({ length: p }, (_, j) => c1 * pureTarget[j] + c2 * pureInterferent[j])
    );
    const yPred = predictPls1(res, XTest);
    expect(Math.abs(yPred[0] - 1.15)).toBeLessThan(0.03);
    expect(Math.abs(yPred[1] - 2.05)).toBeLessThan(0.03);
  });

  it("enforces VIP mean-square conservation (mean(VIP^2) === 1) and selects informative wavelengths (VIP >= 1.0)", () => {
    const rng = createSeededRng(135792468);
    const n = 36;
    const p = 12;
    const varNames = Array.from({ length: p }, (_, j) => `WL_${String(1500 + j * 10)}`);

    const X: number[][] = [];
    const y: number[] = [];

    for (let i = 0; i < n; i++) {
      const analyteA = -1.0 + (2.0 * i) / (n - 1);
      const analyteB = Math.cos(0.75 * i);
      const row = new Array<number>(p);
      // Channels 0, 1, 2 carry strong analyte absorbance signal
      row[0] = 2.0 * analyteA + 0.02 * (rng() - 0.5);
      row[1] = 1.6 * analyteA + 1.1 * analyteB + 0.02 * (rng() - 0.5);
      row[2] = 1.8 * analyteB + 0.02 * (rng() - 0.5);
      // Channels 3..11 are uninformative background noise channels
      for (let j = 3; j < p; j++) {
        row[j] = 0.25 * (rng() - 0.5);
      }
      X.push(row);
      y.push(3.5 * analyteA + 2.2 * analyteB + 0.01 * (rng() - 0.5));
    }

    const res = fitPls1NipalsLoocv(X, y, {
      maxComponents: 4,
      preprocessing: "mean-center",
      vipThreshold: 1.0,
      variableNames: varNames
    });

    // Conservation theorem: (1 / p) * sum_{j=1}^p VIP_j(a)^2 === 1.0 for every component count a
    for (const hist of res.componentHistory) {
      const meanVipSq =
        hist.vipScores.reduce((acc, v) => acc + v * v, 0) / p;
      expect(meanVipSq).toBeCloseTo(1.0, 12);
    }

    // Signal channels 0, 1, 2 must have VIP >= 1.0; noise channels 3..11 must have VIP < 1.0
    expect(res.selectedVariableIndices).toEqual([0, 1, 2]);
    expect(res.selectedVariableNames).toEqual(["WL_1500", "WL_1510", "WL_1520"]);
    for (let j = 0; j < 3; j++) {
      expect(res.vipScores[j]).toBeGreaterThan(1.5);
    }
    for (let j = 3; j < p; j++) {
      expect(res.vipScores[j]).toBeLessThan(1.0);
    }

    // Verify vipRanking descending sort and selectVipFeatures helper
    for (let k = 1; k < res.vipRanking.length; k++) {
      expect(res.vipRanking[k - 1].vip).toBeGreaterThanOrEqual(res.vipRanking[k].vip);
    }
    const directVip = computePls1VipScores(res.weights, res.scores, res.yLoadings);
    for (let j = 0; j < p; j++) {
      expect(directVip[j]).toBeCloseTo(res.vipScores[j], 12);
    }

    const filtered = selectVipFeatures(X, res.vipScores, 1.0);
    expect(filtered.selectedIndices).toEqual([0, 1, 2]);
    expect(filtered.reducedX.length).toBe(n);
    expect(filtered.reducedX[0]).toEqual([X[0][0], X[0][1], X[0][2]]);
  });

  it("maintains strict physical unit-scale invariance under autoscale across 15 orders of magnitude and supports pareto", () => {
    const XBase = [
      [1.0, 2.2, 0.5, 4.1],
      [1.5, 1.8, 1.2, 3.5],
      [2.1, 3.1, 0.9, 5.0],
      [2.8, 2.5, 1.9, 4.4],
      [3.4, 3.9, 1.5, 6.1],
      [4.0, 3.2, 2.6, 5.3],
      [4.7, 4.6, 2.1, 7.0],
      [5.3, 4.1, 3.2, 6.4],
      [6.0, 5.4, 2.9, 8.2]
    ];
    const y = [3.1, 3.8, 5.4, 6.0, 7.9, 8.3, 10.1, 10.6, 12.7];

    // Rescale columns by disparate physical unit conversion factors (picomolar 1e-12 to megapascal 1e6)
    const unitScales = [1e-12, 1e6, 250, 1e-4];
    const XRescaled = XBase.map((row) => row.map((v, j) => v * unitScales[j]));

    const fitBase = fitPls1NipalsLoocv(XBase, y, {
      maxComponents: 3,
      preprocessing: "autoscale"
    });
    const fitRescaled = fitPls1NipalsLoocv(XRescaled, y, {
      maxComponents: 3,
      preprocessing: "autoscale"
    });

    expect(fitRescaled.optimalComponents).toBe(fitBase.optimalComponents);
    expect(fitRescaled.r2Y).toBeCloseTo(fitBase.r2Y, 12);
    expect(fitRescaled.q2).toBeCloseTo(fitBase.q2, 12);
    expect(fitRescaled.rmsecv).toBeCloseTo(fitBase.rmsecv, 12);
    expect(fitRescaled.intercept).toBeCloseTo(fitBase.intercept, 11);

    for (let j = 0; j < unitScales.length; j++) {
      expect(fitRescaled.vipScores[j]).toBeCloseTo(fitBase.vipScores[j], 12);
      expect(fitRescaled.scaledRegressionVector[j]).toBeCloseTo(
        fitBase.scaledRegressionVector[j],
        12
      );
      expect(fitRescaled.regressionVector[j] * unitScales[j]).toBeCloseTo(
        fitBase.regressionVector[j],
        11
      );
    }

    // Verify Pareto scaling back-transformation consistency y_hat = b0 + X b = yMean + T q
    const fitPareto = fitPls1NipalsLoocv(XBase, y, {
      maxComponents: 3,
      preprocessing: "pareto"
    });
    for (let i = 0; i < XBase.length; i++) {
      let latentY = fitPareto.yMean;
      for (let a = 0; a < fitPareto.activeComponents; a++) {
        latentY += fitPareto.scores[i][a] * fitPareto.yLoadings[a];
      }
      expect(fitPareto.fittedValues[i]).toBeCloseTo(latentY, 12);
    }
  });

  it("handles constant dead-detector channels cleanly and selects parsimonious exact rank on noiseless spectra", () => {
    const n = 10;
    const X: number[][] = [];
    const y: number[] = [];

    for (let i = 0; i < n; i++) {
      const u = -1 + 0.22 * i;
      const v = (i % 3) - 1;
      // Exact rank-2 manifold with two dead constant detector channels (0.3 triggers IEEE-754 mean rounding!)
      X.push([
        2.0 * u + 0.5 * v,
        -1.0 * u + 1.5 * v,
        0.3, // non-dyadic float constant column
        0.8 * u - 0.9 * v,
        42.0, // integer constant column
        1.3 * u + 1.1 * v
      ]);
      y.push(1.5 + 3.0 * u - 2.0 * v);
    }

    const res = fitPls1NipalsLoocv(X, y, {
      maxComponents: 5,
      preprocessing: "autoscale"
    });

    // Parsimony tie-break must choose exact rank 2 (not 3, 4, or 5)
    expect(res.optimalComponents).toBe(2);
    expect(res.r2Y).toBeCloseTo(1.0, 12);
    expect(res.q2).toBeCloseTo(1.0, 12);
    expect(res.rmsecv).toBeLessThan(1e-12);

    // Dead channels (indices 2 and 4) must have zero coefficients, zero VIP, and no NaNs
    for (const deadIdx of [2, 4]) {
      expect(res.regressionVector[deadIdx]).toBe(0);
      expect(res.scaledRegressionVector[deadIdx]).toBe(0);
      expect(res.vipScores[deadIdx]).toBe(0);
    }
    expect(res.vipScores.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("prevents data leakage by matching explicit external fold-by-fold autoscaled LOOCV to machine precision", () => {
    const X = [
      [10.2, 0.45, 105.0, 2.1],
      [12.8, 0.52, 98.0, 3.4],
      [15.1, 0.39, 112.0, 1.9],
      [18.4, 0.68, 91.0, 4.2],
      [21.0, 0.61, 87.0, 3.8],
      [24.5, 0.79, 79.0, 5.1],
      [27.2, 0.73, 83.0, 4.7]
    ];
    const y = [14.1, 17.5, 16.2, 23.8, 25.0, 30.4, 31.1];
    const n = X.length;

    const full = fitPls1NipalsLoocv(X, y, {
      maxComponents: 3,
      selectedComponents: 2,
      preprocessing: "autoscale"
    });

    // Manually hold out each row externally and fit a completely separate model on the remaining n - 1 rows
    const externalCvPreds: number[] = [];
    for (let holdout = 0; holdout < n; holdout++) {
      const XTrain = X.filter((_, idx) => idx !== holdout);
      const yTrain = y.filter((_, idx) => idx !== holdout);
      const foldModel = fitPls1NipalsLoocv(XTrain, yTrain, {
        maxComponents: 3,
        selectedComponents: 2,
        preprocessing: "autoscale"
      });
      const [pred] = predictPls1(foldModel, [X[holdout]]);
      externalCvPreds.push(pred);
    }

    for (let i = 0; i < n; i++) {
      expect(full.loocvPredictions[i]).toBeCloseTo(externalCvPreds[i], 12);
    }
  });

  it("supports selectedComponents override and component-indexed predictPls1 evaluation", () => {
    const X = [
      [1.0, 2.0, 0.4, 1.1],
      [2.0, 1.0, 0.9, 1.8],
      [3.0, 3.2, 0.5, 2.9],
      [4.0, 2.1, 1.4, 3.5],
      [5.0, 4.3, 1.1, 4.8],
      [6.0, 3.0, 1.9, 5.4],
      [7.0, 5.1, 1.6, 6.7],
      [8.0, 4.2, 2.4, 7.3]
    ];
    const y = [2.9, 4.1, 6.8, 8.2, 11.1, 12.0, 15.2, 16.4];

    const res = fitPls1NipalsLoocv(X, y, {
      maxComponents: 4,
      selectedComponents: 3
    });

    expect(res.activeComponents).toBe(3);
    expect(res.scores[0].length).toBe(3);
    expect(res.weights[0].length).toBe(3);
    expect(res.yLoadings.length).toBe(3);
    expect(res.r2Y).toBe(res.componentHistory[2].r2Y);
    expect(res.q2).toBe(res.componentHistory[2].q2);

    const XNew = [[3.5, 2.7, 1.0, 3.2]];
    for (let a = 1; a <= 4; a++) {
      const [predAtA] = predictPls1(res, XNew, a);
      const hist = res.componentHistory[a - 1];
      const expected =
        hist.intercept +
        XNew[0].reduce((acc, val, j) => acc + val * hist.regressionVector[j], 0);
      expect(predAtA).toBeCloseTo(expected, 12);
    }
  });

  it("rejects malformed inputs, non-finite values, and zero-variance degenerate cases with clear errors", () => {
    expect(() => fitPls1NipalsLoocv([[1, 2], [3, 4]], [1, 2])).toThrow(/n >= 3/);
    expect(() => fitPls1NipalsLoocv([[1], [2], [3]], [1, 2])).toThrow(/Dimension mismatch/);
    expect(() => fitPls1NipalsLoocv([[1, 2], [3], [4, 5]], [1, 2, 3])).toThrow(/Ragged/);
    expect(() => fitPls1NipalsLoocv([[1, Number.NaN], [2, 3], [4, 5]], [1, 2, 3])).toThrow(
      /non-finite/
    );
    expect(() => fitPls1NipalsLoocv([[1, 2], [3, 4], [5, 6]], [7, 7, 7])).toThrow(
      /zero variance/
    );
    expect(() => fitPls1NipalsLoocv([[2, 5], [2, 5], [2, 5]], [1, 2, 3])).toThrow(
      /zero variance/
    );
    expect(() =>
      fitPls1NipalsLoocv([[1, 2], [3, 4], [5, 6]], [1, 2, 3], { variableNames: ["onlyOne"] })
    ).toThrow(/variableNames length/);
    expect(() =>
      fitPls1NipalsLoocv([[1, 2], [3, 4], [5, 6]], [1, 2, 3], { selectedComponents: 5 })
    ).toThrow(/selectedComponents/);
  });
});
