import { describe, expect, it } from "vitest";
import {
  evaluateFedorovRank2Delta,
  expandModelTerms,
  generateCandidateGrid,
  selectFedorovDOptimalDesign,
  type FedorovFactorDefinition,
} from "./fedorovDOptimalDesign.js";

/**
 * Direct Gaussian-elimination determinant helper for independent ground-truth verification in tests.
 */
function exactDeterminant(matrix: readonly (readonly number[])[]): number {
  const n = matrix.length;
  const a = matrix.map((row) => [...row]);
  let sign = 1;
  let det = 1;

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      const absVal = Math.abs(a[r][col]);
      if (absVal > maxAbs) {
        maxAbs = absVal;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-14) return 0;
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
      sign = -sign;
    }
    const pivot = a[col][col];
    det *= pivot;
    for (let r = col + 1; r < n; r += 1) {
      const factor = a[r][col] / pivot;
      for (let c = col + 1; c < n; c += 1) {
        a[r][c] -= factor * a[col][c];
      }
    }
  }
  return sign * det;
}

function buildXtXFromRows(rows: readonly (readonly number[])[]): number[][] {
  const p = rows[0].length;
  const xtx = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (const row of rows) {
    for (let i = 0; i < p; i += 1) {
      for (let j = 0; j < p; j += 1) {
        xtx[i][j] += row[i] * row[j];
      }
    }
  }
  return xtx;
}

describe("fedorovDOptimalDesign", () => {
  it("verifies exact Fedorov simultaneous rank-2 determinant gain identity for both overdetermined and saturated (v_out = 1) designs", () => {
    const factors: FedorovFactorDefinition[] = [
      { name: "T", levels: [-1, 0, 1] },
      { name: "P", levels: [-1, 0, 1] },
    ];

    // Case A: Overdetermined design (N = 5 > p = 3)
    const baseOver = selectFedorovDOptimalDesign({
      factors,
      nRuns: 5,
      model: "linear",
      nStarts: 1,
    });
    const xOutOver = baseOver.designMatrix[0];
    const xInOver = [1, 0.4, -0.7];
    const deltaOver = evaluateFedorovRank2Delta(baseOver.dispersionMatrix, xOutOver, xInOver);

    const swappedOverRows = [...baseOver.designMatrix];
    swappedOverRows[0] = xInOver;
    const detAfterOver = exactDeterminant(buildXtXFromRows(swappedOverRows));
    expect(detAfterOver).toBeCloseTo(baseOver.detXtX * (1 + deltaOver), 10);

    // Case B: Saturated square design (N = p = 3), where every row has leverage v_out === 1.0!
    const baseSat = selectFedorovDOptimalDesign({
      factors,
      nRuns: 3,
      model: "linear",
      nStarts: 1,
    });
    expect(baseSat.selectedRuns[0].leverage).toBeCloseTo(1.0, 12);

    const xOutSat = baseSat.designMatrix[0];
    const xInSat = [1, -0.25, 0.85];
    const deltaSat = evaluateFedorovRank2Delta(baseSat.dispersionMatrix, xOutSat, xInSat);

    const swappedSatRows = [...baseSat.designMatrix];
    swappedSatRows[0] = xInSat;
    const detAfterSat = exactDeterminant(buildXtXFromRows(swappedSatRows));
    expect(detAfterSat).toBeCloseTo(baseSat.detXtX * (1 + deltaSat), 10);
  });

  it("selects exact 100% D-efficient orthogonal 2^3 full factorial and 2^(3-1) fractional factorial from a 27-point 3^3 grid", () => {
    const factors: FedorovFactorDefinition[] = [
      { name: "temperature", levels: [50, 75, 100], unit: "C" },
      { name: "pressure", levels: [1, 3, 5], unit: "bar" },
      { name: "catalystMolPct", levels: [0.5, 1.5, 2.5], unit: "mol%" },
    ];

    // N = 8 runs with 2-factor interaction model (p = 7: intercept + 3 linear + 3 interactions)
    const fullFact = selectFedorovDOptimalDesign({
      factors,
      nRuns: 8,
      model: "interaction",
    });

    expect(fullFact.nParameters).toBe(7);
    expect(fullFact.converged).toBe(true);
    expect(fullFact.dCriterion).toBeCloseTo(8.0, 10);
    expect(fullFact.detXtX).toBeCloseTo(Math.pow(8, 7), 6);
    expect(fullFact.dEfficiency).toBeCloseTo(1.0, 10);
    expect(fullFact.dEfficiencyPercent).toBeCloseTo(100.0, 8);
    expect(fullFact.aEfficiency).toBeCloseTo(1.0, 10);
    expect(fullFact.gEfficiency).toBeCloseTo(1.0, 10);
    expect(fullFact.conditionNumberXtX).toBeCloseTo(1.0, 10);

    // Every selected point must be one of the 8 extreme cube vertices (|z_j| === 1).
    for (const run of fullFact.selectedRuns) {
      expect(Math.abs(run.codedValues.temperature)).toBeCloseTo(1, 12);
      expect(Math.abs(run.codedValues.pressure)).toBeCloseTo(1, 12);
      expect(Math.abs(run.codedValues.catalystMolPct)).toBeCloseTo(1, 12);
      expect(run.leverage).toBeCloseTo(7 / 8, 12);
    }
    for (const diag of fullFact.parameterDiagnostics) {
      expect(diag.vif).toBeCloseTo(1.0, 10);
    }

    // N = 4 runs with linear model (p = 4) -> exact 2^(3-1) regular half-fraction (D_eff = 100%)
    const halfFrac = selectFedorovDOptimalDesign({
      factors,
      nRuns: 4,
      model: "linear",
    });
    expect(halfFrac.nParameters).toBe(4);
    expect(halfFrac.detXtX).toBeCloseTo(256, 9);
    expect(halfFrac.dCriterion).toBeCloseTo(4.0, 10);
    expect(halfFrac.dEfficiency).toBeCloseTo(1.0, 10);
  });

  it("finds exact global D-optimal quadratic RSM designs on 3^2 grid for N=9 and saturated N=6 (verified against all C(9,6)=84 subsets)", () => {
    const factors: FedorovFactorDefinition[] = [
      { name: "x1", levels: [-1, 0, 1] },
      { name: "x2", levels: [-1, 0, 1] },
    ];
    const grid = generateCandidateGrid(factors);
    expect(grid).toHaveLength(9);

    // N = 9 runs -> entire 3^2 factorial, analytical det(X^T X) = 36 * 6 * 6 * 4 = 5184
    const res9 = selectFedorovDOptimalDesign({
      factors,
      candidates: grid,
      nRuns: 9,
      model: "quadratic",
    });
    expect(res9.nParameters).toBe(6);
    expect(res9.detXtX).toBeCloseTo(5184, 8);
    expect(res9.dCriterion).toBeCloseTo(Math.pow(5184, 1 / 6), 10);
    for (const diag of res9.parameterDiagnostics) {
      expect(diag.vif).toBeCloseTo(1.0, 10);
    }

    // Saturated N = 6 runs -> brute-force all C(9, 6) = 84 subsets to verify global optimality!
    const { termSpecs } = expandModelTerms(factors, "quadratic", true);
    const allRows = grid.map((c) =>
      termSpecs.map((spec) => {
        if (spec.kind === "intercept") return 1;
        if (spec.kind === "linear") return c.values[spec.factor];
        if (spec.kind === "interaction") {
          return c.values[spec.factors[0]] * c.values[spec.factors[1]];
        }
        const v = c.values[spec.factor];
        return v * v;
      })
    );

    let bruteForceBestDet = 0;
    for (let a = 0; a < 9; a += 1) {
      for (let b = a + 1; b < 9; b += 1) {
        for (let c = b + 1; c < 9; c += 1) {
          for (let d = c + 1; d < 9; d += 1) {
            for (let e = d + 1; e < 9; e += 1) {
              for (let f = e + 1; f < 9; f += 1) {
                const sub = [allRows[a], allRows[b], allRows[c], allRows[d], allRows[e], allRows[f]];
                const det = exactDeterminant(buildXtXFromRows(sub));
                if (det > bruteForceBestDet) {
                  bruteForceBestDet = det;
                }
              }
            }
          }
        }
      }
    }

    const res6 = selectFedorovDOptimalDesign({
      factors,
      candidates: grid,
      nRuns: 6,
      model: "quadratic",
    });
    expect(bruteForceBestDet).toBeCloseTo(256, 8);
    expect(res6.detXtX).toBeCloseTo(bruteForceBestDet, 8);
    expect(res6.dCriterion).toBeCloseTo(Math.pow(bruteForceBestDet, 1 / 6), 10);
  });

  it("enforces safety-excluded forbidden combinations across zone, linear envelope, candidate flag, and predicate rules", () => {
    const factors: FedorovFactorDefinition[] = [
      { name: "tempC", levels: [60, 100, 140, 180], min: 60, max: 180 },
      { name: "h2Bar", levels: [5, 15, 25, 35], min: 5, max: 35 },
      { name: "catLoading", levels: [0.5, 1.5, 2.5], min: 0.5, max: 2.5 },
    ];
    const rawGrid = generateCandidateGrid(factors).map((row, idx) =>
      idx === 0
        ? { ...row, forbidden: true, forbiddenReason: "Catalyst inactive at 60 C / 5 bar / 0.5 mol%" }
        : row
    );

    const result = selectFedorovDOptimalDesign({
      factors,
      candidates: rawGrid,
      nRuns: 12,
      model: "quadratic",
      forbiddenRules: [
        {
          kind: "zone",
          conditions: [
            { factor: "tempC", operator: ">=", value: 140 },
            { factor: "h2Bar", operator: ">=", value: 25 },
          ],
          reason: "Thermal runaway & relief valve hazard (T >= 140 C with P >= 25 bar)",
        },
        {
          kind: "linear",
          coefficients: { tempC: 1, h2Bar: 4 },
          operator: ">",
          threshold: 280,
          reason: "Autoclave pressure-temperature linear envelope exceeded (T + 4*P > 280)",
        },
      ],
      isForbidden: (vals) =>
        vals.tempC === 180 && vals.catLoading === 2.5
          ? "Rapid catalyst sintering at 180 C and 2.5 mol%"
          : false,
    });

    expect(result.totalCandidates).toBe(48);
    expect(result.feasibleCandidateCount + result.excludedCandidates.length).toBe(48);
    expect(result.excludedCandidates.length).toBeGreaterThan(12);
    expect(result.excludedCandidates[0].candidateIndex).toBe(0);
    expect(result.excludedCandidates[0].reasons).toContain(
      "Catalyst inactive at 60 C / 5 bar / 0.5 mol%"
    );

    // Zero selected runs may violate any safety rule.
    for (const run of result.selectedRuns) {
      expect(run.candidateIndex).not.toBe(0);
      expect(run.values.tempC >= 140 && run.values.h2Bar >= 25).toBe(false);
      expect(run.values.tempC + 4 * run.values.h2Bar).toBeLessThanOrEqual(280);
      expect(run.values.tempC === 180 && run.values.catLoading === 2.5).toBe(false);
    }
    expect(result.converged).toBe(true);
    expect(result.dCriterion).toBeGreaterThan(0);
  });

  it("matches exact brute-force global maximum |X^T X|^(1/p) on an asymmetric constrained 12-candidate polyhedron (C(12,7) = 792 subsets)", () => {
    const factors: FedorovFactorDefinition[] = [
      { name: "T", levels: [40, 80, 120, 160], min: 40, max: 160 },
      { name: "equiv", levels: [1.0, 2.0, 3.0, 4.0], min: 1.0, max: 4.0 },
    ];

    // Exclude asymmetric upper-right hazard wedge: T + 30 * equiv > 215 (excludes 4 of 16 points -> 12 feasible)
    const result = selectFedorovDOptimalDesign({
      factors,
      nRuns: 7,
      model: "quadratic",
      forbiddenRules: [
        {
          kind: "linear",
          coefficients: { T: 1, equiv: 30 },
          operator: ">",
          threshold: 215,
          reason: "Exothermic decomposition wedge",
        },
      ],
    });

    expect(result.feasibleCandidateCount).toBe(12);

    // Brute-force all C(12, 7) = 792 feasible subsets of size 7 in coded [-1, +1]^2 coordinates.
    const feasibleCodedRows: number[][] = [];
    for (const t of [40, 80, 120, 160]) {
      for (const eq of [1.0, 2.0, 3.0, 4.0]) {
        if (t + 30 * eq <= 215) {
          const z1 = (t - 100) / 60;
          const z2 = (eq - 2.5) / 1.5;
          feasibleCodedRows.push([1, z1, z2, z1 * z2, z1 * z1, z2 * z2]);
        }
      }
    }
    expect(feasibleCodedRows).toHaveLength(12);

    let maxBruteDet = 0;
    const choose = (start: number, picked: number[][]): void => {
      if (picked.length === 7) {
        const det = exactDeterminant(buildXtXFromRows(picked));
        if (det > maxBruteDet) {
          maxBruteDet = det;
        }
        return;
      }
      for (let i = start; i <= feasibleCodedRows.length - (7 - picked.length); i += 1) {
        picked.push(feasibleCodedRows[i]);
        choose(i + 1, picked);
        picked.pop();
      }
    };
    choose(0, []);

    expect(result.detXtX).toBeCloseTo(maxBruteDet, 7);
    expect(result.dCriterion).toBeCloseTo(Math.pow(maxBruteDet, 1 / 6), 10);
  });

  it("supports replicate vertex allocation (allowReplicates: true), matching Kiefer's exact 1/3-1/3-1/3 1D quadratic optimum", () => {
    const factors: FedorovFactorDefinition[] = [{ name: "x", levels: [-1, -0.5, 0, 0.5, 1] }];

    // 1D linear model (p = 2), N = 4 runs:
    // Without replicates: {-1, -0.5, 0.5, 1} -> det(X^T X) = 4 * (1 + 0.25 + 0.25 + 1) = 10
    const noRep = selectFedorovDOptimalDesign({
      factors,
      nRuns: 4,
      model: "linear",
      allowReplicates: false,
    });
    expect(noRep.detXtX).toBeCloseTo(10, 10);

    // With replicates: {-1, -1, +1, +1} -> det(X^T X) = 4 * 4 = 16, D_eff = 100%!
    const withRep = selectFedorovDOptimalDesign({
      factors,
      nRuns: 4,
      model: "linear",
      allowReplicates: true,
    });
    expect(withRep.detXtX).toBeCloseTo(16, 10);
    expect(withRep.dEfficiency).toBeCloseTo(1.0, 10);
    expect(withRep.selectedRuns.every((r) => Math.abs(r.values.x) === 1 && r.multiplicity === 2)).toBe(
      true
    );

    // 1D quadratic model (p = 3) with N = 6 runs > 3 candidates {-1, 0, 1}:
    // Kiefer's exact D-optimal design allocates equal weight 1/3 (2 runs each) to {-1, 0, +1}!
    const threeLevelFactor: FedorovFactorDefinition[] = [{ name: "x", levels: [-1, 0, 1] }];
    const quad6 = selectFedorovDOptimalDesign({
      factors: threeLevelFactor,
      nRuns: 6,
      model: "quadratic",
      allowReplicates: true,
    });
    // X^T X for 2x(-1), 2x(0), 2x(+1): sum(1)=6, sum(x^2)=4, sum(x^4)=4 -> det = 4 * (6*4 - 16) = 32
    expect(quad6.detXtX).toBeCloseTo(32, 9);
    expect(quad6.selectedRuns.map((r) => r.values.x)).toEqual([-1, -1, 0, 0, 1, 1]);
  });

  it("satisfies Kiefer-Wolfowitz equivalence, hat-matrix trace (sum h_i = p), and spectral matrix identities", () => {
    const factors: FedorovFactorDefinition[] = [
      { name: "f1", levels: [-1, -0.3, 0.4, 1] },
      { name: "f2", levels: [-1, 0, 0.5, 1] },
      { name: "f3", levels: [-1, -0.5, 0.5, 1] },
    ];
    const res = selectFedorovDOptimalDesign({
      factors,
      nRuns: 15,
      model: "quadratic",
      forbiddenRules: [
        {
          kind: "linear",
          coefficients: { f1: 1, f2: 1, f3: 1 },
          operator: ">",
          threshold: 2.2,
          reason: "Corner sum cap",
        },
      ],
    });

    const p = res.nParameters;
    expect(p).toBe(10);

    // 1. Hat-matrix trace: sum_{i=1}^N h_i === p
    const sumLeverages = res.selectedRuns.reduce((acc, r) => acc + r.leverage, 0);
    expect(sumLeverages).toBeCloseTo(p, 10);

    // 2. X^T X * (X^T X)^(-1) === I_p
    for (let i = 0; i < p; i += 1) {
      for (let j = 0; j < p; j += 1) {
        let dotProd = 0;
        for (let k = 0; k < p; k += 1) {
          dotProd += res.informationMatrix[i][k] * res.dispersionMatrix[k][j];
        }
        expect(dotProd).toBeCloseTo(i === j ? 1 : 0, 10);
      }
    }

    // 3. Eigenvalue sum-of-logs === logDetXtX and sum-of-reciprocals === tr((X^T X)^(-1))
    const logDetFromEig = res.eigenvaluesXtX.reduce((acc, lam) => acc + Math.log(lam), 0);
    expect(logDetFromEig).toBeCloseTo(res.logDetXtX, 9);

    const traceInvFromEig = res.eigenvaluesXtX.reduce((acc, lam) => acc + 1 / lam, 0);
    const traceDispersion = res.dispersionMatrix.reduce((acc, row, i) => acc + row[i], 0);
    expect(traceInvFromEig).toBeCloseTo(traceDispersion, 9);

    // 4. Kiefer-Wolfowitz bound: maxScaledPredictionVariance >= p and 0 < gEfficiency <= 1
    expect(res.maxScaledPredictionVariance).toBeGreaterThanOrEqual(p - 1e-10);
    expect(res.gEfficiency).toBeGreaterThan(0);
    expect(res.gEfficiency).toBeLessThanOrEqual(1 + 1e-10);
  });

  it("supports augmenting locked existing runs (fixedCandidateIndices) and Scheffé constrained mixture designs (includeIntercept: false, coding: 'none')", () => {
    // Part A: Locked existing runs preserved while optimizing remaining runs
    const factors: FedorovFactorDefinition[] = [
      { name: "A", levels: [-1, 0, 1] },
      { name: "B", levels: [-1, 0, 1] },
    ];
    const augmented = selectFedorovDOptimalDesign({
      factors,
      nRuns: 6,
      model: "interaction",
      fixedCandidateIndices: [4, 1], // center (0,0) and edge (-1, 0) already executed
    });
    const lockedIndices = augmented.selectedRuns
      .filter((r) => r.locked)
      .map((r) => r.candidateIndex)
      .sort((a, b) => a - b);
    expect(lockedIndices).toEqual([1, 4]);
    expect(augmented.selectedRuns).toHaveLength(6);

    // Part B: 3-component constrained Scheffé quadratic mixture design (x1 + x2 + x3 = 1, x3 <= 0.6)
    const mixtureFactors: FedorovFactorDefinition[] = [
      { name: "x1" },
      { name: "x2" },
      { name: "x3" },
    ];
    const mixtureCandidates: Record<string, number>[] = [];
    const step = 0.2;
    for (let i = 0; i <= 5; i += 1) {
      for (let j = 0; j <= 5 - i; j += 1) {
        const k = 5 - i - j;
        const x1 = Number((i * step).toFixed(4));
        const x2 = Number((j * step).toFixed(4));
        const x3 = Number((k * step).toFixed(4));
        mixtureCandidates.push({ x1, x2, x3 });
      }
    }

    const mixtureRes = selectFedorovDOptimalDesign({
      factors: mixtureFactors,
      candidates: mixtureCandidates,
      nRuns: 9,
      includeIntercept: false,
      coding: "none",
      model: [
        { kind: "linear", factor: "x1" },
        { kind: "linear", factor: "x2" },
        { kind: "linear", factor: "x3" },
        { kind: "interaction", factors: ["x1", "x2"] },
        { kind: "interaction", factors: ["x1", "x3"] },
        { kind: "interaction", factors: ["x2", "x3"] },
      ],
      forbiddenRules: [
        {
          kind: "zone",
          conditions: [{ factor: "x3", operator: ">", value: 0.6001 }],
          reason: "Co-solvent x3 phase-separation limit (> 60%)",
        },
      ],
    });

    expect(mixtureRes.nParameters).toBe(6);
    expect(mixtureRes.converged).toBe(true);
    expect(mixtureRes.dCriterion).toBeGreaterThan(0);
    for (const run of mixtureRes.selectedRuns) {
      expect(run.values.x1 + run.values.x2 + run.values.x3).toBeCloseTo(1.0, 10);
      expect(run.values.x3).toBeLessThanOrEqual(0.6001);
    }
  });

  it("throws descriptive errors on underdetermined nRuns < p, excessive nRuns without replicates, or rank-deficient candidate sets", () => {
    const twoLevelFactors: FedorovFactorDefinition[] = [
      { name: "A", levels: [-1, 1] },
      { name: "B", levels: [-1, 1] },
    ];

    // 1. nRuns < p (linear + interaction has p = 4, nRuns = 3)
    expect(() =>
      selectFedorovDOptimalDesign({
        factors: twoLevelFactors,
        nRuns: 3,
        model: "interaction",
      })
    ).toThrow(/nRuns \(3\) < nParameters \(4\)/);

    // 2. nRuns > feasibleCandidateCount with allowReplicates: false
    expect(() =>
      selectFedorovDOptimalDesign({
        factors: twoLevelFactors,
        nRuns: 5,
        model: "linear",
        allowReplicates: false,
      })
    ).toThrow(/exceeds feasible candidate count/);

    // 3. Quadratic model on a pure 2-level {-1, +1}^2 candidate set -> A^2 === 1 collinear with intercept!
    expect(() =>
      selectFedorovDOptimalDesign({
        factors: twoLevelFactors,
        nRuns: 6,
        model: "quadratic",
        allowReplicates: true,
      })
    ).toThrow(/rank-deficient/);
  });
});
