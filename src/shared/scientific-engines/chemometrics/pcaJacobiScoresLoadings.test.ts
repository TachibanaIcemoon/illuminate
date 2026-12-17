import { describe, expect, it } from "vitest";
import {
  chiSquareQuantile,
  computeJacksonMudholkarQThreshold,
  computePcaJacobi,
  fDistributionQuantile,
  jacobiSymmetricEigen,
  normalQuantile,
  projectPcaSample,
  renderPcaBiplotSvg,
} from "./pcaJacobiScoresLoadings.js";

describe("Multivariate Chemometrics PCA (Jacobi Eigen-Decomposition / Dual SVD)", () => {
  it("1. solves symmetric eigen-decomposition via Rutishauser-Jacobi to machine precision", () => {
    // Construct Q = I - 2 * u * u^T / ||u||^2 (exact Householder orthogonal matrix)
    const u = [1, -2, 3, -1];
    const uNormSq = u.reduce((acc, v) => acc + v * v, 0); // 15
    const Q = Array.from({ length: 4 }, (_, i) =>
      Array.from({ length: 4 }, (__, j) => (i === j ? 1 : 0) - (2 * u[i] * u[j]) / uNormSq)
    );
    const targetLambda = [12.5, 4.75, 1.25, 0.25];

    // A = Q * diag(targetLambda) * Q^T
    const A = Array.from({ length: 4 }, (_, i) =>
      Array.from({ length: 4 }, (__, j) =>
        targetLambda.reduce((sum, lam, k) => sum + Q[i][k] * lam * Q[j][k], 0)
      )
    );

    const res = jacobiSymmetricEigen(A);
    expect(res.converged).toBe(true);
    expect(res.sweeps).toBeGreaterThan(0);

    for (let k = 0; k < 4; k++) {
      expect(res.eigenvalues[k]).toBeCloseTo(targetLambda[k], 11);
    }

    // Check eigenvector orthonormality V^T * V = I and full spectral reconstruction V * Lambda * V^T = A
    for (let c1 = 0; c1 < 4; c1++) {
      for (let c2 = 0; c2 < 4; c2++) {
        let dot = 0;
        for (let r = 0; r < 4; r++) {
          dot += res.eigenvectors[r][c1] * res.eigenvectors[r][c2];
        }
        expect(dot).toBeCloseTo(c1 === c2 ? 1 : 0, 12);
      }
    }

    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let recon = 0;
        for (let k = 0; k < 4; k++) {
          recon += res.eigenvectors[i][k] * res.eigenvalues[k] * res.eigenvectors[j][k];
        }
        expect(recon).toBeCloseTo(A[i][j], 11);
      }
    }
  });

  it("2. recovers exact closed-form eigenvalues, % explained variance, cumulative %, scores T, and loadings P", () => {
    // Three mutually orthogonal zero-mean score vectors in R^5 (df = n - 1 = 4):
    // g3 = [1, -1, 0, -1, 1] (||g3||^2 = 4) -> s1 = 4 * g3 => ||s1||^2 = 64 => lambda1 = 64/4 = 16 (80%)
    // g1 = [-1, 0, 0, 0, 1]  (||g1||^2 = 2) -> s2 = sqrt(6) * g1 => ||s2||^2 = 12 => lambda2 = 12/4 = 3 (15%)
    // g2 = [0, -1, 0, 1, 0]  (||g2||^2 = 2) -> s3 = sqrt(2) * g2 => ||s3||^2 = 4 => lambda3 = 4/4 = 1 (5%)
    const g3 = [1, -1, 0, -1, 1];
    const g1 = [-1, 0, 0, 0, 1];
    const g2 = [0, -1, 0, 1, 0];

    const s1 = g3.map((v) => 4 * v);
    const s2 = g1.map((v) => Math.sqrt(6) * v);
    const s3 = g2.map((v) => Math.sqrt(2) * v);

    // Exact rational orthonormal loading matrix P_true (columns follow max-|entry| > 0 sign convention):
    const Ptrue = [
      [2 / 3, 2 / 3, -1 / 3],
      [2 / 3, -1 / 3, 2 / 3],
      [1 / 3, -2 / 3, -2 / 3],
    ];
    const offsets = [120.5, -42.25, 18.75];

    // X_raw = S * P_true^T + 1 * offsets^T
    const data = Array.from({ length: 5 }, (_, i) =>
      Array.from(
        { length: 3 },
        (__, j) =>
          s1[i] * Ptrue[j][0] +
          s2[i] * Ptrue[j][1] +
          s3[i] * Ptrue[j][2] +
          offsets[j]
      )
    );

    const pca = computePcaJacobi(data, { scaling: "mean-center" });

    expect(pca.jacobiConverged).toBe(true);
    expect(pca.totalVariance).toBeCloseTo(20, 11);
    expect(pca.columnMeans[0]).toBeCloseTo(120.5, 11);
    expect(pca.columnMeans[1]).toBeCloseTo(-42.25, 11);
    expect(pca.columnMeans[2]).toBeCloseTo(18.75, 11);

    expect(pca.eigenvalues[0]).toBeCloseTo(16, 11);
    expect(pca.eigenvalues[1]).toBeCloseTo(3, 11);
    expect(pca.eigenvalues[2]).toBeCloseTo(1, 11);

    expect(pca.explainedVariancePercent[0]).toBeCloseTo(80, 11);
    expect(pca.explainedVariancePercent[1]).toBeCloseTo(15, 11);
    expect(pca.explainedVariancePercent[2]).toBeCloseTo(5, 11);

    expect(pca.cumulativeVariancePercent[0]).toBeCloseTo(80, 11);
    expect(pca.cumulativeVariancePercent[1]).toBeCloseTo(95, 11);
    expect(pca.cumulativeVariancePercent[2]).toBeCloseTo(100, 11);

    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) {
        expect(pca.loadings[j][k]).toBeCloseTo(Ptrue[j][k], 11);
      }
    }

    const expectedScores = [s1, s2, s3];
    for (let i = 0; i < 5; i++) {
      for (let k = 0; k < 3; k++) {
        expect(pca.scores[i][k]).toBeCloseTo(expectedScores[k][i], 11);
      }
    }
  });

  it("3. differentiates mean-center, Pareto, and unit-variance autoscaling while safely handling zero-variance channels", () => {
    // Col 0: high-intensity solvent peak (scale ~1000)
    // Col 1 & 2: correlated trace analyte peaks (scale ~1)
    // Col 3: constant dead detector channel (zero variance = 7.5)
    const data = [
      [1000, 1.0, 1.05, 7.5],
      [1120, 1.2, 1.18, 7.5],
      [940, 2.4, 2.45, 7.5],
      [1050, 2.6, 2.58, 7.5],
      [890, 3.8, 3.82, 7.5],
      [1100, 4.1, 4.08, 7.5],
      [970, 5.2, 5.15, 7.5],
      [1030, 5.5, 5.52, 7.5],
    ];

    const mc = computePcaJacobi(data, { scaling: "mean-center", numComponents: 2 });
    const pareto = computePcaJacobi(data, { scaling: "pareto", numComponents: 2 });
    const uv = computePcaJacobi(data, { scaling: "autoscale", numComponents: 2 });

    // Zero-variance channel 3 must be detected without producing NaN
    expect(uv.zeroVarianceColumns).toEqual([3]);
    expect(pareto.zeroVarianceColumns).toEqual([3]);
    expect(uv.columnScales[3]).toBe(1);

    // Under mean-centering, PC1 (>99.9% variance) is almost exclusively Col 0
    expect(mc.explainedVariancePercent[0]).toBeGreaterThan(99.9);
    expect(Math.abs(mc.loadings[0][0])).toBeGreaterThan(0.999);

    // Under unit-variance autoscaling, the 3 active columns contribute 1.0 variance each -> totalVariance === 3.0
    expect(uv.totalVariance).toBeCloseTo(3.0, 11);
    // Correlated analyte columns 1 & 2 dominate PC1 under autoscaling instead of noisy solvent column 0
    expect(Math.abs(uv.loadings[1][0])).toBeGreaterThan(0.65);
    expect(Math.abs(uv.loadings[2][0])).toBeGreaterThan(0.65);

    // Under Pareto scaling, scale factor equals sqrt(SD) for active variables, yielding intermediate PC1 % variance
    for (let j = 0; j < 3; j++) {
      expect(pareto.columnScales[j]).toBeCloseTo(Math.sqrt(pareto.columnStdDevs[j]), 12);
    }
    expect(pareto.explainedVariancePercent[0]).toBeLessThan(mc.explainedVariancePercent[0]);
    expect(pareto.explainedVariancePercent[0]).toBeGreaterThan(uv.explainedVariancePercent[0]);
  });

  it("4. handles high-dimensional spectra (p >> n) via dual Gram SVD path with orthonormal P and exact variance", () => {
    const n = 6;
    const p = 48; // p >> n spectral wavelengths
    const spectra = Array.from({ length: n }, (_, i) => {
      const c1 = (i - 2.5) * 1.4;
      const c2 = ((i % 2 === 0 ? 1 : -1) * (i + 1)) * 0.45;
      return Array.from({ length: p }, (__, j) => {
        const wl = j / p;
        const band1 = Math.exp(-Math.pow((wl - 0.3) / 0.12, 2));
        const band2 = Math.exp(-Math.pow((wl - 0.72) / 0.09, 2));
        const ripple = 0.03 * Math.sin((i + 1) * (j + 2));
        return 0.5 + c1 * band1 + c2 * band2 + ripple;
      });
    });

    // Retain all n - 1 = 5 non-zero centered components
    const fullModel = computePcaJacobi(spectra, { scaling: "mean-center" });
    expect(fullModel.numComponents).toBe(5);
    expect(fullModel.cumulativeVariancePercent[4]).toBeCloseTo(100, 10);

    // Verify P^T * P = I_5
    for (let k1 = 0; k1 < 5; k1++) {
      for (let k2 = 0; k2 < 5; k2++) {
        let dot = 0;
        for (let j = 0; j < p; j++) {
          dot += fullModel.loadings[j][k1] * fullModel.loadings[j][k2];
        }
        expect(dot).toBeCloseTo(k1 === k2 ? 1 : 0, 11);
      }
    }

    // Verify (1/(n - 1)) * T^T * T = diag(eigenvalues)
    for (let k1 = 0; k1 < 5; k1++) {
      for (let k2 = 0; k2 < 5; k2++) {
        let cov = 0;
        for (let i = 0; i < n; i++) {
          cov += fullModel.scores[i][k1] * fullModel.scores[i][k2];
        }
        cov /= n - 1;
        expect(cov).toBeCloseTo(k1 === k2 ? fullModel.eigenvalues[k1] : 0, 11);
      }
    }

    // Full-rank reconstruction must recover original spectra with zero SPE
    for (let i = 0; i < n; i++) {
      expect(fullModel.qResiduals[i]).toBeLessThan(1e-22);
      for (let j = 0; j < p; j++) {
        expect(fullModel.reconstructedOriginal[i][j]).toBeCloseTo(spectra[i][j], 10);
      }
    }
  });

  it("5. computes exact F-distribution quantiles, Hotelling T^2 sum invariant, 95% threshold, and leverage outlier flags", () => {
    // Exact closed-form F(2, d2) check: F_p(2, d2) = (d2 / 2) * ((1 - p)^(-2 / d2) - 1)
    const exactF2_18 = 9 * (Math.pow(20, 1 / 9) - 1);
    expect(fDistributionQuantile(0.95, 2, 18)).toBeCloseTo(exactF2_18, 12);
    // Exact F_0.95(1, 10) = (t_0.975,10)^2 = 4.9646027437...
    expect(fDistributionQuantile(0.95, 1, 10)).toBeCloseTo(4.9646027437, 8);
    expect(normalQuantile(0.95)).toBeCloseTo(1.64485362695147, 12);
    expect(chiSquareQuantile(0.95, 2)).toBeCloseTo(-2 * Math.log(0.05), 11);

    // Build 20 samples x 4 variables where sample 19 is an extreme in-plane PC1 leverage outlier
    const n = 20;
    const data = Array.from({ length: n }, (_, i) => {
      const base1 = i === 19 ? 14.0 : Math.sin(i * 1.3);
      const base2 = i === 19 ? 0.1 : Math.cos(i * 0.9);
      const noise3 = 0.05 * Math.sin(i * 2.7);
      const noise4 = 0.04 * Math.cos(i * 3.1);
      return [
        2.0 * base1 + 0.3 * base2 + noise3,
        1.8 * base1 - 0.4 * base2 - noise3,
        0.2 * base1 + 1.5 * base2 + noise4,
        -0.1 * base1 + 1.4 * base2 - noise4,
      ];
    });

    const pca = computePcaJacobi(data, { scaling: "autoscale", numComponents: 2 });

    // Exact algebraic identity: sum_{i=1}^n T_i^2 = A * (n - 1) = 2 * 19 = 38
    const sumT2 = pca.hotellingT2.reduce((acc, v) => acc + v, 0);
    expect(sumT2).toBeCloseTo(2 * (n - 1), 10);

    // Exact 95% Hotelling F threshold: A*(n - 1)/(n - A) * F_0.95(2, 18)
    const expectedT2_95 = ((2 * 19) / 18) * exactF2_18;
    const expectedSimca95 = ((2 * (400 - 1)) / (20 * 18)) * exactF2_18;
    expect(pca.hotellingT2Threshold95).toBeCloseTo(expectedT2_95, 11);
    expect(pca.hotellingT2PredictiveThreshold95).toBeCloseTo(expectedSimca95, 11);

    // Sample 19 must be flagged as a Hotelling T^2 outlier
    expect(pca.hotellingT2[19]).toBeGreaterThan(pca.hotellingT2Threshold95);
    expect(pca.hotellingT2OutlierIndices).toContain(19);
    expect(pca.sampleDiagnostics[19].isHotellingOutlier).toBe(true);
  });

  it("6. computes Q-residuals (SPE), unretained variance identity, Jackson-Mudholkar 95% limit, and out-of-plane contaminant detection", () => {
    const n = 16;
    const calibration = Array.from({ length: n }, (_, i) => {
      const z1 = (i - 7.5) * 0.6;
      const z2 = Math.sin(i * 1.1) * 1.5;
      const r1 = 0.04 * Math.cos(i * 2.1);
      const r2 = 0.03 * Math.sin(i * 3.4);
      const r3 = 0.02 * Math.cos(i * 4.2);
      return [
        10 + 1.2 * z1 + 0.5 * z2 + r1,
        20 + 1.1 * z1 - 0.6 * z2 - r1,
        15 - 0.8 * z1 + 1.3 * z2 + r2,
        12 + 0.9 * z1 + 1.0 * z2 - r2,
        8 + 0.4 * z1 - 1.1 * z2 + r3,
      ];
    });

    const pca = computePcaJacobi(calibration, {
      scaling: "mean-center",
      numComponents: 2,
    });

    // Exact residual identity: sum(Q_i) / (n - 1) === sum_{k=3}^5 lambda_k
    const sumQ = pca.qResiduals.reduce((acc, v) => acc + v, 0);
    const unretainedVar =
      pca.allEigenvalues[2] + pca.allEigenvalues[3] + pca.allEigenvalues[4];
    expect(sumQ / (n - 1)).toBeCloseTo(unretainedVar, 11);
    expect(pca.spe).toEqual(pca.qResiduals);

    // Residuals E must be strictly orthogonal to retained loadings P: E * P = 0
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 2; k++) {
        let dot = 0;
        for (let j = 0; j < 5; j++) {
          dot += pca.residualMatrix[i][j] * pca.loadings[j][k];
        }
        expect(dot).toBeCloseTo(0, 11);
      }
    }

    // Jackson-Mudholkar threshold matches direct evaluation on unretained eigenvalues
    const expectedQ95 = computeJacksonMudholkarQThreshold(
      pca.allEigenvalues.slice(2),
      0.05
    );
    expect(pca.qResidualThreshold95).toBeCloseTo(expectedQ95, 12);
    expect(pca.qResidualThreshold95).toBeGreaterThan(0);

    // Construct a contaminated test spectrum perturbed strictly along unretained PC3 (orthogonal to PC1 & PC2!)
    const fullPca = computePcaJacobi(calibration, {
      scaling: "mean-center",
      numComponents: 5,
    });
    const orthogonalDir = Array.from({ length: 5 }, (_, j) => fullPca.loadings[j][2]);
    const contaminatedSample = pca.columnMeans.map(
      (mu, j) => mu + 2.5 * orthogonalDir[j]
    );

    const projected = projectPcaSample(pca, contaminatedSample, "ContaminatedBatch");
    // Scores on PC1 & PC2 are 0 -> Hotelling T^2 === 0 (inside ellipse!), while Q-residual = 2.5^2 = 6.25 >> Q_95!
    expect(projected.hotellingT2).toBeCloseTo(0, 11);
    expect(projected.isHotellingOutlier).toBe(false);
    expect(projected.qResidualSpe).toBeCloseTo(6.25, 11);
    expect(projected.isQResidualOutlier).toBe(true);
  });

  it("7. projects calibration samples back identically via projectPcaSample", () => {
    const raw = [
      [2.1, 4.5, 1.2, 8.9],
      [2.4, 4.1, 1.5, 8.4],
      [3.8, 2.9, 2.7, 6.5],
      [4.2, 2.5, 3.1, 6.1],
      [5.5, 1.4, 4.2, 4.3],
      [5.9, 1.1, 4.6, 3.9],
    ];
    const model = computePcaJacobi(raw, { scaling: "pareto", numComponents: 2 });

    for (let i = 0; i < raw.length; i++) {
      const proj = projectPcaSample(model, raw[i], `Check_${i}`);
      expect(proj.hotellingT2).toBeCloseTo(model.hotellingT2[i], 12);
      expect(proj.qResidualSpe).toBeCloseTo(model.qResiduals[i], 12);
      for (let k = 0; k < 2; k++) {
        expect(proj.scores[k]).toBeCloseTo(model.scores[i][k], 12);
      }
      for (let j = 0; j < 4; j++) {
        expect(proj.reconstructedOriginal[j]).toBeCloseTo(
          model.reconstructedOriginal[i][j],
          12
        );
      }
    }
  });

  it("8. renders valid chemometrics biplot <svg> with Hotelling ellipse, loading arrows, XML escaping, and 1D fallback", () => {
    const data = [
      [1.2, 3.4, 5.1],
      [1.5, 3.1, 4.9],
      [3.8, 1.2, 2.2],
      [4.1, 0.9, 1.8],
      [2.6, 2.2, 3.5],
    ];

    const pca = computePcaJacobi(data, {
      scaling: "unit-variance",
      numComponents: 2,
      sampleLabels: ["Batch <A>", "Batch & B", 'Batch "C"', "Batch 'D'", "Batch E"],
      variableLabels: ["254nm <UV>", "280nm & Trp", "340nm"],
      sampleGroups: ["Control", "Control", "Treated", "Treated", "QC"],
    });

    expect(pca.biplotSvg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(pca.biplotSvg.endsWith("</svg>")).toBe(true);
    expect(pca.biplotSvg).toContain('class="pca-hotelling-ellipse"');
    expect(pca.biplotSvg).toContain('class="pca-loading-vector"');
    expect(pca.biplotSvg).toContain('class="pca-score-point"');
    expect(pca.biplotSvg).toContain("Batch &lt;A&gt;");
    expect(pca.biplotSvg).toContain("Batch &amp; B");
    expect(pca.biplotSvg).toContain("254nm &lt;UV&gt;");
    expect(pca.biplotSvg).toContain("PC1 (");
    expect(pca.biplotSvg).toContain("PC2 (");

    // Verify 1-component biplot rendering works cleanly without throwing
    const pca1D = computePcaJacobi(data, { numComponents: 1 });
    const svg1D = renderPcaBiplotSvg(pca1D, { title: "1D Score Projection" });
    expect(svg1D).toContain("1D Score Projection");
    expect(svg1D.endsWith("</svg>")).toBe(true);
  });

  it("9. enforces strict input validation on degenerate, ragged, or non-finite matrices", () => {
    expect(() => computePcaJacobi([[1, 2, 3]])).toThrow(RangeError);
    expect(() => computePcaJacobi([[], []])).toThrow(RangeError);
    expect(() =>
      computePcaJacobi([
        [1, 2],
        [3, 4, 5],
      ])
    ).toThrow(RangeError);
    expect(() =>
      computePcaJacobi([
        [1, Number.NaN],
        [2, 3],
      ])
    ).toThrow(RangeError);
    expect(() =>
      computePcaJacobi(
        [
          [1, 2],
          [3, 4],
          [5, 6],
        ],
        { numComponents: 3 }
      )
    ).toThrow(RangeError);
    expect(() =>
      computePcaJacobi(
        [
          [1, 2],
          [3, 4],
        ],
        { alpha: 1.2 }
      )
    ).toThrow(RangeError);
  });
});
