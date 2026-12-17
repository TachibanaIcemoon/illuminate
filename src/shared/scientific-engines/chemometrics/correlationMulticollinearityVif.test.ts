import { describe, expect, it } from "vitest";
import {
  analyzeCorrelationAndMulticollinearity,
  benjaminiHochbergFdr,
  computeCorrelationMatrix,
  computeDescriptorVif,
  computeMidranks,
  computeVifFromCorrelationMatrix,
  kendallTauBCorrelation,
  normalTwoSidedPValue,
  pearsonCorrelation,
  pruneCollinearDescriptors,
  spearmanCorrelation,
  studentTTwoSidedPValue,
} from "./correlationMulticollinearityVif.js";

describe("correlationMulticollinearityVif chemometrics engine", () => {
  it("evaluates exact Student-t and standard normal two-sided p-values against analytical closed forms", () => {
    // Cauchy distribution (df = 1): P(|T_1| >= 1) = (2 / pi) * arctan(1) = 0.5
    expect(studentTTwoSidedPValue(1, 1)).toBeCloseTo(0.5, 13);
    expect(studentTTwoSidedPValue(0, 5)).toBe(1);

    // Student-t with df = 2: P(|T_2| >= t) = 1 - |t| / sqrt(2 + t^2)
    const tVal = Math.SQRT2;
    const expectedDf2 = 1 - tVal / Math.sqrt(2 + tVal * tVal);
    expect(studentTTwoSidedPValue(tVal, 2)).toBeCloseTo(expectedDf2, 13);

    // Classic two-sided critical values: t_{0.975, df=10} = 2.228138851986273 -> p = 0.05
    expect(studentTTwoSidedPValue(2.228138851986273, 10)).toBeCloseTo(0.05, 14);

    // Standard normal critical values: z = 1.959963984540054 -> p = 0.05; z = 2.5758293035489004 -> p = 0.01
    expect(normalTwoSidedPValue(0)).toBe(1);
    expect(normalTwoSidedPValue(1.959963984540054)).toBeCloseTo(0.05, 13);
    expect(normalTwoSidedPValue(-2.5758293035489004)).toBeCloseTo(0.01, 13);
  });

  it("computes exact Pearson r, t-statistic, closed-form p-values, and Fisher-z 95% confidence interval", () => {
    const x = [1, 2, 3, 4, 5, 6];
    const y = [2, 4, 5, 4, 5, 7];

    // Exact analytical results: Sxx = 17.5, Syy = 13.5, Sxy = 13.5 => r = sqrt(27/35), df = 4, t = sqrt(13.5)
    const expectedR = Math.sqrt(27 / 35);
    const expectedT = Math.sqrt(13.5);
    // Exact df = 4 closed form: I_{1-r^2}(2, 1/2) = 1 - |r| * (3 - r^2) / 2
    const expectedTwoSidedP = 1 - expectedR * ((3 - 27 / 35) / 2);

    const res = pearsonCorrelation(x, y);
    expect(res.n).toBe(6);
    expect(res.degreesOfFreedom).toBe(4);
    expect(res.r).toBeCloseTo(expectedR, 14);
    expect(res.rSquared).toBeCloseTo(27 / 35, 14);
    expect(res.tStatistic).toBeCloseTo(expectedT, 13);
    expect(res.pValue).toBeCloseTo(expectedTwoSidedP, 13);
    expect(res.degenerate).toBe(false);

    // Fisher-z 95% CI with n = 6 => SE_z = 1 / sqrt(3)
    const z0 = Math.atanh(expectedR);
    const se = 1 / Math.sqrt(3);
    const zCrit = 1.959963984540054;
    expect(res.confidenceInterval).not.toBeNull();
    expect(res.confidenceInterval![0]).toBeCloseTo(Math.tanh(z0 - zCrit * se), 12);
    expect(res.confidenceInterval![1]).toBeCloseTo(Math.tanh(z0 + zCrit * se), 12);

    // Directional one-sided p-values sum to 1
    const greater = pearsonCorrelation(x, y, { alternative: "greater" });
    const less = pearsonCorrelation(x, y, { alternative: "less" });
    expect(greater.pValue).toBeCloseTo(0.5 * expectedTwoSidedP, 13);
    expect(less.pValue).toBeCloseTo(1 - 0.5 * expectedTwoSidedP, 13);
  });

  it("computes Spearman rho accurately on nonlinear monotonic curves and tie-averaged midranks", () => {
    const x = [1, 2, 3, 4, 5, 6, 7];
    const yExp = x.map((v) => Math.exp(0.85 * v));

    // Strictly increasing exponential curve: Pearson r < 1, Spearman rho === 1
    const pearsonExp = pearsonCorrelation(x, yExp);
    const spearmanExp = spearmanCorrelation(x, yExp);
    expect(pearsonExp.r).toBeLessThan(0.95);
    expect(spearmanExp.rho).toBeCloseTo(1, 15);
    expect(spearmanExp.pValue).toBe(0);
    expect(spearmanExp.hasTies).toBe(false);

    // Tied observations: verify midranks and exact Pearson-on-midranks Spearman rho
    const xTied = [10, 20, 20, 30, 40, 40, 40];
    const yTied = [1, 3, 2, 4, 7, 5, 6];
    const midX = computeMidranks(xTied);
    expect(midX.ranks).toEqual([1, 2.5, 2.5, 4, 6, 6, 6]);
    expect(midX.tieGroupSizes).toEqual([1, 2, 1, 3]);
    expect(midX.hasTies).toBe(true);

    const spearmanTied = spearmanCorrelation(xTied, yTied);
    const expectedFromMidranks = pearsonCorrelation(midX.ranks, computeMidranks(yTied).ranks);
    expect(spearmanTied.hasTies).toBe(true);
    expect(spearmanTied.rho).toBeCloseTo(expectedFromMidranks.r, 14);
    expect(spearmanTied.tStatistic).toBeCloseTo(expectedFromMidranks.tStatistic, 13);
    expect(spearmanTied.pValue).toBeCloseTo(expectedFromMidranks.pValue, 13);
  });

  it("computes Kendall tau-b and exact tie-adjusted null variance matching brute-force pair definitions", () => {
    // Small 3-point tied case with exact permutation null variance Var(S) = 2
    const xSmall = [1, 1, 2];
    const ySmall = [2, 2, 1];
    const smallRes = kendallTauBCorrelation(xSmall, ySmall);
    expect(smallRes.concordantPairs).toBe(0);
    expect(smallRes.discordantPairs).toBe(2);
    expect(smallRes.tiedXPairs).toBe(1);
    expect(smallRes.tiedYPairs).toBe(1);
    expect(smallRes.tiedXYPairs).toBe(1);
    expect(smallRes.sStatistic).toBe(-2);
    expect(smallRes.varianceS).toBeCloseTo(2, 14);
    expect(smallRes.tauB).toBeCloseTo(-1, 14);
    expect(smallRes.zStatistic).toBeCloseTo(-2 / Math.SQRT2, 14);

    // Larger dataset with X-only ties, Y-only ties, and joint (X, Y) ties
    const x = [1.2, 2.5, 2.5, 2.5, 3.8, 4.1, 4.1, 5.0, 6.2];
    const y = [10, 20, 20, 25, 22, 30, 25, 40, 35];
    const res = kendallTauBCorrelation(x, y);

    // Brute-force O(n^2) verification of C, D, n1, n2, nxy
    let bfC = 0;
    let bfD = 0;
    let bfN1 = 0;
    let bfN2 = 0;
    let bfNxy = 0;
    for (let i = 0; i < x.length; i++) {
      for (let j = i + 1; j < x.length; j++) {
        const dx = x[i] - x[j];
        const dy = y[i] - y[j];
        if (dx === 0 && dy === 0) {
          bfN1++;
          bfN2++;
          bfNxy++;
        } else if (dx === 0) {
          bfN1++;
        } else if (dy === 0) {
          bfN2++;
        } else if (dx * dy > 0) {
          bfC++;
        } else {
          bfD++;
        }
      }
    }
    const n0 = (x.length * (x.length - 1)) / 2;
    const bfTauB = (bfC - bfD) / Math.sqrt((n0 - bfN1) * (n0 - bfN2));

    expect(res.concordantPairs).toBe(bfC);
    expect(res.discordantPairs).toBe(bfD);
    expect(res.tiedXPairs).toBe(bfN1);
    expect(res.tiedYPairs).toBe(bfN2);
    expect(res.tiedXYPairs).toBe(bfNxy);
    expect(res.tauB).toBeCloseTo(bfTauB, 14);
    expect(res.pValue).toBeCloseTo(normalTwoSidedPValue(res.sStatistic / Math.sqrt(res.varianceS)), 14);
  });

  it("enforces Benjamini-Hochberg step-up cumulative minimum monotonicity and off-diagonal pair FDR sizing", () => {
    // At rank 2 (p = 0.038), raw (5/2)*0.038 = 0.095 > rank 3 raw (5/3)*0.040 = 0.0666667 => clamped to 1/15!
    const rawP = [0.04, 0.001, 0.2, 0.038, 0.5];
    const fdr = benjaminiHochbergFdr(rawP, 0.05);

    expect(fdr.numTests).toBe(5);
    expect(fdr.qValues[1]).toBeCloseTo(0.005, 14); // rank 1: 5/1 * 0.001
    expect(fdr.qValues[3]).toBeCloseTo(1 / 15, 14); // rank 2: min(1/15, 0.095) = 1/15
    expect(fdr.qValues[0]).toBeCloseTo(1 / 15, 14); // rank 3: 5/3 * 0.04
    expect(fdr.qValues[2]).toBeCloseTo(0.25, 14); // rank 4: 5/4 * 0.20
    expect(fdr.qValues[4]).toBeCloseTo(0.5, 14); // rank 5: 5/5 * 0.50
    expect(fdr.significantMask).toEqual([false, true, false, false, false]);
    expect(fdr.numSignificant).toBe(1);

    // Matrix test: 4 descriptors => exactly m = 4*3/2 = 6 off-diagonal hypothesis tests (diagonal excluded!)
    const X = [
      [1, 2, 5, 9],
      [2, 4.1, 3, 8],
      [3, 5.9, 6, 6],
      [4, 8.2, 2, 5],
      [5, 9.8, 7, 3],
      [6, 12.1, 4, 1],
    ];
    const corrMat = computeCorrelationMatrix(X, {
      method: "pearson",
      descriptorNames: ["D1", "D2", "D3", "D4"],
      fdrAlpha: 0.05,
    });
    expect(corrMat.pairs).toHaveLength(6);
    const manualBh = benjaminiHochbergFdr(
      corrMat.pairs.map((p) => p.pValue),
      0.05,
    );
    corrMat.pairs.forEach((pair, idx) => {
      expect(pair.qValue).toBeCloseTo(manualBh.qValues[idx], 14);
      expect(corrMat.qValueMatrix[pair.i][pair.j]).toBeCloseTo(pair.qValue, 14);
      expect(corrMat.qValueMatrix[pair.j][pair.i]).toBeCloseTo(pair.qValue, 14);
    });
  });

  it("computes exact inverse-correlation-matrix diagonal VIF_j = (R^-1)_jj = 1 / (1 - R_j^2)", () => {
    const r12 = 0.8;
    const r13 = 0.5;
    const r23 = 0.6;
    const R = [
      [1, r12, r13],
      [r12, 1, r23],
      [r13, r23, 1],
    ];

    // Exact 3x3 analytical determinant and cofactor diagonal entries of R^-1
    const detR = 1 + 2 * r12 * r13 * r23 - r12 * r12 - r13 * r13 - r23 * r23;
    const expectedVif1 = (1 - r23 * r23) / detR;
    const expectedVif2 = (1 - r13 * r13) / detR;
    const expectedVif3 = (1 - r12 * r12) / detR;

    const report = computeVifFromCorrelationMatrix(R, ["MW", "LogP", "MR"]);
    expect(report.isSingular).toBe(false);
    expect(report.determinant).toBeCloseTo(detR, 13);
    expect(report.vifs[0]).toBeCloseTo(expectedVif1, 13);
    expect(report.vifs[1]).toBeCloseTo(expectedVif2, 13);
    expect(report.vifs[2]).toBeCloseTo(expectedVif3, 13);

    // Verify R * R^-1 = I_3 to machine precision
    const inv = report.inverseCorrelationMatrix!;
    expect(inv).not.toBeNull();
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let dot = 0;
        for (let k = 0; k < 3; k++) dot += R[i][k] * inv[k][j];
        expect(dot).toBeCloseTo(i === j ? 1 : 0, 13);
      }
      expect(report.entries[i].tolerance).toBeCloseTo(1 / report.vifs[i], 13);
      expect(report.entries[i].multipleRSquared).toBeCloseTo(1 - 1 / report.vifs[i], 13);
    }
  });

  it("handles singular rank-deficient correlation matrices by flagging collinear subset VIF = Infinity while preserving independent VIF = 1", () => {
    // 4 observations centered & orthogonal: X1, X2, X3 = 2*X1 - X2 (exact collinearity!), and X4 orthogonal to span(X1, X2)
    // Choose zero-mean vectors in R^5:
    // u1 = [-2, -1, 0, 1, 2]
    // u2 = [1, -2, 0, 2, -1]  (u1 . u2 = -2 + 2 + 0 + 2 - 2 = 0!)
    // u3 = 2*u1 - u2          (exact linear combination of u1, u2!)
    // u4 = [1, 0, -2, 0, 1]   (u1 . u4 = -2 + 0 + 0 + 0 + 2 = 0; u2 . u4 = 1 + 0 + 0 + 0 - 1 = 0!)
    const u1 = [-2, -1, 0, 1, 2];
    const u2 = [1, -2, 0, 2, -1];
    const u3 = u1.map((v, i) => 2 * v - u2[i]);
    const u4 = [1, 0, -2, 0, 1];
    const X = u1.map((_, i) => [u1[i], u2[i], u3[i], u4[i]]);

    const report = computeDescriptorVif(X, {
      descriptorNames: ["U1", "U2", "U3_comb", "U4_orth"],
    });

    expect(report.isSingular).toBe(true);
    expect(report.inverseCorrelationMatrix).toBeNull();
    expect(report.determinant).toBe(0);
    expect(report.conditionNumber).toBe(Number.POSITIVE_INFINITY);

    // U1, U2, U3 participate in the exact linear dependency => VIF = Infinity; orthogonal U4 => VIF = 1.0!
    expect(report.vifs[0]).toBe(Number.POSITIVE_INFINITY);
    expect(report.vifs[1]).toBe(Number.POSITIVE_INFINITY);
    expect(report.vifs[2]).toBe(Number.POSITIVE_INFINITY);
    expect(report.vifs[3]).toBeCloseTo(1, 12);
    expect(report.entries[3].severity).toBe("low");
  });

  it("prunes zero-variance and multicollinear descriptors greedily one step at a time and respects target-guided tie breaking", () => {
    // 10-compound QSAR table:
    // - ConstCol: constant zero-variance column -> pruned first ("zero_variance")
    // - MW: base molecular weight
    // - ExactMass: nearly identical to MW (VIF >> 100)
    // - MolarVolume: strongly collinear linear combination of MW + small noise (VIF > 20)
    // - LogP: independent lipophilicity
    // - TPSA: independent polar surface area
    const mw = [120, 150, 180, 210, 240, 270, 300, 330, 360, 390];
    const exactMass = mw.map((m, i) => 0.9994 * m + (i % 2 === 0 ? 0.04 : -0.04));
    const molarVol = mw.map((m, i) => 0.85 * m + 12 + ((i * 7) % 5) * 0.6);
    const logP = [1.1, 3.4, 0.8, 2.9, 4.2, 1.5, 3.8, 0.5, 2.2, 3.1];
    const tpsa = [45, 20, 78, 92, 15, 64, 33, 85, 52, 40];

    const X = mw.map((_, i) => [5.0, mw[i], exactMass[i], molarVol[i], logP[i], tpsa[i]]);
    const names = ["ConstCol", "MW", "ExactMass", "MolarVolume", "LogP", "TPSA"];

    const pruned = pruneCollinearDescriptors(X, {
      vifThreshold: 5,
      descriptorNames: names,
    });

    // Step 1 removes ConstCol due to zero variance; next two steps remove two of {MW, ExactMass, MolarVolume},
    // leaving ONE size/mass representative alongside LogP and TPSA!
    expect(pruned.removedDescriptors[0].removedName).toBe("ConstCol");
    expect(pruned.removedDescriptors[0].reason).toBe("zero_variance");
    expect(pruned.retainedNames).toContain("LogP");
    expect(pruned.retainedNames).toContain("TPSA");
    expect(pruned.retainedNames).toHaveLength(3);
    expect(
      ["MW", "ExactMass", "MolarVolume"].filter((n) => pruned.retainedNames.includes(n)),
    ).toHaveLength(1);
    expect(pruned.finalVif.maxVif).toBeLessThanOrEqual(5);
    expect(pruned.prunedMatrix).toHaveLength(10);
    expect(pruned.prunedMatrix[0]).toHaveLength(3);

    // Target-guided tie-breaking: odd-symmetric DescA & DescB are strictly orthogonal to even-symmetric DescOrth,
    // so VIF(DescA) === VIF(DescB) > 5; providing targetValues aligned with DescB retains DescB over DescA!
    const c1 = [-3, -2, -1, -1, 1, 1, 2, 3];
    const noise = [0.15, -0.15, 0.15, -0.15, 0.15, -0.15, 0.15, -0.15];
    const c2 = c1.map((v, i) => v + noise[i]);
    const c3 = [2, -1, -1, 0, 0, -1, -1, 2];
    const yTarget = c2.map((v, i) => 3.0 * v + 0.5 * c3[i]);
    const X2Pair = c1.map((_, i) => [c1[i], c2[i], c3[i]]);

    const defaultPrune = pruneCollinearDescriptors(X2Pair, {
      vifThreshold: 5,
      descriptorNames: ["DescA", "DescB", "DescOrth"],
    });
    const targetGuidedPrune = pruneCollinearDescriptors(X2Pair, {
      vifThreshold: 5,
      descriptorNames: ["DescA", "DescB", "DescOrth"],
      targetValues: yTarget,
    });

    expect(defaultPrune.retainedNames).toEqual(["DescA", "DescOrth"]);
    expect(targetGuidedPrune.retainedNames).toEqual(["DescB", "DescOrth"]);
  });

  it("supports protected descriptors, secondary pairwise |r| ceiling, end-to-end analysis, and strict input validation", () => {
    // Construct exact r_AB = 0.80 with C strictly orthogonal (r_AC = r_BC = 0):
    // 2-variable VIF_A = VIF_B = 1 / (1 - 0.8^2) = 25/9 = 2.7778 <= 5,
    // so VIF <= 5 passes, while maxPairwiseCorrelation = 0.75 prunes the non-protected partner!
    const u1 = [-3, -2, -1, -1, 1, 1, 2, 3].map((v) => v / Math.sqrt(30));
    const u2 = [1, -3, 3, 0, 0, -3, 3, -1].map((v) => v / Math.sqrt(38));
    const a = u1;
    const b = u1.map((v, i) => 0.8 * v + 0.6 * u2[i]);
    const c = [2, -1, -1, 0, 0, -1, -1, 2];
    const X = a.map((_, i) => [a[i], b[i], c[i]]);

    const analysis = analyzeCorrelationAndMulticollinearity(X, {
      descriptorNames: ["CatalystConeAngle", "StericPercentVbur", "ElectronicTolman"],
      vifThreshold: 5,
      maxPairwiseCorrelation: 0.75,
      protectedDescriptors: ["StericPercentVbur"],
      fdrAlpha: 0.05,
    });

    expect(analysis.correlation.nSamples).toBe(8);
    expect(analysis.correlation.nDescriptors).toBe(3);
    expect(analysis.correlation.correlationMatrix[0][1]).toBeCloseTo(0.8, 13);
    expect(analysis.vif.vifs[0]).toBeCloseTo(25 / 9, 13);
    // Protected "StericPercentVbur" is kept; "CatalystConeAngle" is pruned by pairwise_correlation ceiling
    expect(analysis.pruning.retainedNames).toEqual(["StericPercentVbur", "ElectronicTolman"]);
    expect(analysis.pruning.removedDescriptors).toHaveLength(1);
    expect(analysis.pruning.removedDescriptors[0].removedName).toBe("CatalystConeAngle");
    expect(analysis.pruning.removedDescriptors[0].reason).toBe("pairwise_correlation");

    // Input validation checks
    expect(() => pearsonCorrelation([1], [1])).toThrow(/at least 2/);
    expect(() => spearmanCorrelation([1, 2], [1, 2, 3])).toThrow(/equal length/);
    expect(() => kendallTauBCorrelation([1, Number.NaN], [1, 2])).toThrow(/Non-finite/);
    expect(() => benjaminiHochbergFdr([0.1, 1.2])).toThrow(/Invalid p-value/);
    expect(() =>
      computeCorrelationMatrix([
        [1, 2],
        [3],
      ]),
    ).toThrow(/Ragged matrix/);
  });
});
