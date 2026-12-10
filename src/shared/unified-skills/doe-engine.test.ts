import { describe, expect, it } from "vitest";
import {
  DESIGN_PRESET_TEMPLATES,
  exportDesignToCsv,
  exportDesignToJson,
  exportDesignToTsv,
  generateDesignPlan,
  generateFractionalFactorialCodedMatrix,
  generateLatinHypercubeUnitMatrix,
  generatePlackettBurmanCodedMatrix,
  generateSobolUnitMatrix,
  MAX_FULL_FACTORIAL_RUNS,
  parseNaturalLanguageDesignGoal,
  parseNaturalLanguageDesignGoalWithAI,
  recalculateDesignPlan,
} from "./doe-engine.js";
import type { DesignFactor } from "./types.js";

describe("Phase 4 Design DoE Scientific Engine", () => {
  it("generates exact mixed-level Full Factorial grids and caps safely at MAX_FULL_FACTORIAL_RUNS", () => {
    const factors: DesignFactor[] = [
      { key: "temp", label: "温度", kind: "continuous", min: 60, max: 100, numLevels: 3, unit: "°C" },
      { key: "solvent", label: "溶剂", kind: "categorical", levels: ["MeCN", "DMSO"] },
      { key: "cat", label: "催化剂", kind: "categorical", levels: ["CuBr2", "Fe(NO3)3"] },
    ];

    const plan = generateDesignPlan({
      projectId: "proj-hmf",
      title: "Mixed Full Factorial",
      method: "full_factorial",
      factors,
      fixedConditions: [],
      centerPoints: 0,
      replicates: 1,
      randomize: false,
    });

    // 3 * 2 * 2 = 12 runs
    expect(plan.rows).toHaveLength(12);
    expect(plan.warnings).toHaveLength(0);

    // Every level of temp (60, 80, 100) appears exactly 4 times
    const tempCounts = new Map<number, number>();
    for (const row of plan.rows) {
      const t = Number(row.factorValues.temp);
      tempCounts.set(t, (tempCounts.get(t) ?? 0) + 1);
    }
    expect(tempCounts.get(60)).toBe(4);
    expect(tempCounts.get(80)).toBe(4);
    expect(tempCounts.get(100)).toBe(4);

    // Cap check: 4^5 = 1024 > 256
    const hugeFactors: DesignFactor[] = Array.from({ length: 5 }, (_, i) => ({
      key: `f${i}`,
      label: `F${i}`,
      kind: "continuous",
      min: 0,
      max: 30,
      numLevels: 4,
    }));
    const capped = generateDesignPlan({
      projectId: "proj-cap",
      title: "Huge Grid",
      method: "full_factorial",
      factors: hugeFactors,
      fixedConditions: [],
      randomize: false,
    });
    expect(capped.rows).toHaveLength(MAX_FULL_FACTORIAL_RUNS);
    expect(capped.warnings.some((w) => w.includes(String(MAX_FULL_FACTORIAL_RUNS)))).toBe(true);
  });

  it("verifies Box-Hunter Fractional Factorial 2^(4-1) (Res IV) and 2^(5-2) (Res III) orthogonality", () => {
    const ff41 = generateFractionalFactorialCodedMatrix(4, 1);
    expect(ff41.codedMatrix).toHaveLength(8);
    expect(ff41.resolution).toBe(4);
    expect(ff41.resolutionNote).toContain("Resolution IV");
    expect(ff41.resolutionNote).toContain("D = ABC");

    const ff52 = generateFractionalFactorialCodedMatrix(5, 2);
    expect(ff52.codedMatrix).toHaveLength(8);
    expect(ff52.resolution).toBe(3);
    expect(ff52.resolutionNote).toContain("Resolution III");
    expect(ff52.resolutionNote).toContain("D = AB");
    expect(ff52.resolutionNote).toContain("E = AC");

    // Verify strict column balance and pairwise main-effect orthogonality for both designs
    for (const matrix of [ff41.codedMatrix, ff52.codedMatrix]) {
      const nRows = matrix.length;
      const nCols = matrix[0].length;
      for (let a = 0; a < nCols; a += 1) {
        const colSum = matrix.reduce((acc, row) => acc + row[a], 0);
        expect(colSum).toBe(0);
        for (let b = a + 1; b < nCols; b += 1) {
          const dot = matrix.reduce((acc, row) => acc + row[a] * row[b], 0);
          expect(dot).toBe(0);
        }
        const selfDot = matrix.reduce((acc, row) => acc + row[a] * row[a], 0);
        expect(selfDot).toBe(nRows);
      }
    }
  });

  it("verifies Plackett-Burman Hadamard orthogonality (H^T H = N I) across N = 4, 8, 12, 16, 20, 24", () => {
    const sizes: Array<4 | 8 | 12 | 16 | 20 | 24> = [4, 8, 12, 16, 20, 24];
    for (const targetN of sizes) {
      const k = targetN - 1;
      const pb = generatePlackettBurmanCodedMatrix(k, targetN);
      expect(pb.runCountN).toBe(targetN);
      expect(pb.codedMatrix).toHaveLength(targetN);

      for (let a = 0; a < k; a += 1) {
        const sum = pb.codedMatrix.reduce((acc, r) => acc + r[a], 0);
        expect(sum).toBe(0);
        for (let b = a + 1; b < k; b += 1) {
          const dot = pb.codedMatrix.reduce((acc, r) => acc + r[a] * r[b], 0);
          expect(dot).toBe(0);
        }
      }
    }
  });

  it("verifies Maximin Latin Hypercube exact 1D stratification and deterministic seeding", () => {
    const N = 16;
    const D = 5;
    const m1 = generateLatinHypercubeUnitMatrix(N, D, 2026);
    const m2 = generateLatinHypercubeUnitMatrix(N, D, 2026);
    expect(m1).toEqual(m2);

    for (let col = 0; col < D; col += 1) {
      const strataVisited = new Set<number>();
      for (let row = 0; row < N; row += 1) {
        const u = m1[row][col];
        expect(u).toBeGreaterThanOrEqual(0);
        expect(u).toBeLessThan(1);
        strataVisited.add(Math.floor(u * N));
      }
      // Every single stratum 0..N-1 must contain exactly 1 sample
      expect(strataVisited.size).toBe(N);
    }
  });

  it("verifies Joe-Kuo Sobol low-discrepancy sequence across 16 dimensions (1D & 2D dyadic net balance)", () => {
    const N = 16; // 2^4
    const D = 16;
    const sobol = generateSobolUnitMatrix(N, D, 12345);
    expect(sobol).toHaveLength(N);

    // Every single one of the 16 dimensions is a (0, 4, 1)-net: exact 1 point per [k/16, (k+1)/16) bin!
    for (let dim = 0; dim < D; dim += 1) {
      const bins = new Set<number>();
      for (let row = 0; row < N; row += 1) {
        const u = sobol[row][dim];
        expect(u).toBeGreaterThanOrEqual(0);
        expect(u).toBeLessThan(1);
        bins.add(Math.floor(u * N));
      }
      expect(bins.size).toBe(N);
    }

    // Dim 1 & Dim 2 form an exact (0, 4, 2)-net: every 4x4 sub-square [a/4,(a+1)/4) x [b/4,(b+1)/4) has 1 point!
    const cells4x4 = new Set<string>();
    for (let row = 0; row < N; row += 1) {
      const gx = Math.floor(sobol[row][0] * 4);
      const gy = Math.floor(sobol[row][1] * 4);
      cells4x4.add(`${gx},${gy}`);
    }
    expect(cells4x4.size).toBe(16);
  });

  it("handles center points, replicates, seeded randomization, stoichiometry dispensing & inline recalculation", () => {
    const template = DESIGN_PRESET_TEMPLATES[0].request; // HMF -> DFF preset
    const plan = generateDesignPlan({
      ...template,
      projectId: "proj-doe-1",
      method: "fractional_factorial",
      fractionPower: 2, // 2^(5-2) = 8 base runs
      centerPoints: 2, // + 2 center points = 10 per replicate
      replicates: 2, // * 2 replicates = 20 runs total
      randomize: true,
      seed: 77,
    });

    expect(plan.rows).toHaveLength(20);
    const centerRows = plan.rows.filter((r) => r.isCenterPoint);
    expect(centerRows).toHaveLength(4);
    for (const cp of centerRows) {
      expect(cp.factorValues.temperature).toBe(85); // midpoint of 60..110
      expect(cp.factorValues.time).toBe(6); // midpoint of 2..10
      expect(cp.factorValues.catalyst_loading).toBe(5); // midpoint of 2..8
    }

    // Canonical sample IDs EXP-R1-001 .. EXP-R1-020 ordered by runOrder
    expect(plan.rows[0].sampleId).toBe("EXP-R1-001");
    expect(plan.rows[19].sampleId).toBe("EXP-R1-020");
    // Ensure randomization actually permuted standardOrder
    const isStrictlySequential = plan.rows.every((r, idx) => r.standardOrder === idx + 1);
    expect(isStrictlySequential).toBe(false);

    // Check dispensing volume balance to totalVolumeUl (2000 uL)
    for (const row of plan.rows) {
      const totalUl = row.dispensing.reduce(
        (acc, d) => acc + (d.stockVolumeUl ?? d.pureVolumeUl ?? 0),
        0,
      );
      expect(totalUl).toBeCloseTo(2000, 1);
    }

    // Inline human edit of catalyst_loading in row 0 -> live recalculation updates catalyst stock uL & solvent balance
    const edited = structuredClone(plan);
    edited.rows[0].factorValues.catalyst_loading = 10; // 10 mol% of 0.25 mmol = 0.025 mmol -> 250 uL of 0.1 M stock
    const recalculated = recalculateDesignPlan(edited);
    const catDisp = recalculated.rows[0].dispensing.find((d) => d.reagentCode === "CAT-TM");
    expect(catDisp?.amountMmol).toBeCloseTo(0.025, 4);
    expect(catDisp?.stockVolumeUl).toBeCloseTo(250, 1);
    const sumAfterEdit = recalculated.rows[0].dispensing.reduce(
      (acc, d) => acc + (d.stockVolumeUl ?? d.pureVolumeUl ?? 0),
      0,
    );
    expect(sumAfterEdit).toBeCloseTo(2000, 1);
    expect(recalculated.sopMarkdown).toContain("EXP-R1-001");
  });

  it("parses Chinese and English natural-language DoE goals and exports CSV/TSV/JSON", async () => {
    const zhPrompt =
      "帮我设计 HMF 到 DFF 选择性氧化的首轮实验，考察温度 60-110°C、时间 2-10h、催化剂用量 1-5 mol%、催化剂 CuBr2/Fe(NO3)3、溶剂 MeCN/DMSO，固定氧气 1 atm";
    const parsedZh = parseNaturalLanguageDesignGoal(zhPrompt, "proj-nl");

    expect(parsedZh.title).toContain("HMF");
    const keys = parsedZh.factors.map((f) => f.key);
    expect(keys).toEqual(
      expect.arrayContaining(["temperature", "time", "catalyst_loading", "catalyst", "solvent"]),
    );
    const tempF = parsedZh.factors.find((f) => f.key === "temperature");
    expect(tempF?.min).toBe(60);
    expect(tempF?.max).toBe(110);
    const catF = parsedZh.factors.find((f) => f.key === "catalyst");
    expect(catF?.levels).toEqual(["CuBr2", "Fe(NO3)3"]);
    const solvF = parsedZh.factors.find((f) => f.key === "solvent");
    expect(solvF?.levels).toEqual(["MeCN", "DMSO"]);
    expect(parsedZh.fixedConditions.length).toBeGreaterThanOrEqual(1);

    // English photoreduction prompt + optional AI refinement
    const enPrompt =
      "Design initial experiments for benzophenone photoreduction exploring wavelength 365/395/420 nm, time 20-90 min, concentration 0.05-0.20 M, solvent iPrOH/MeCN using Sobol sampling";
    const parsedEn = await parseNaturalLanguageDesignGoalWithAI(
      enPrompt,
      {
        async generate() {
          return JSON.stringify({
            title: "Benzophenone Photoreduction Round-1 Sobol DoE",
            method: "sobol",
          });
        },
      },
      "proj-photo",
    );
    expect(parsedEn.title).toBe("Benzophenone Photoreduction Round-1 Sobol DoE");
    expect(parsedEn.method).toBe("sobol");
    expect(parsedEn.factors.find((f) => f.key === "wavelength")?.levels).toEqual([365, 395, 420]);

    const plan = generateDesignPlan(parsedZh);
    const csv = exportDesignToCsv(plan);
    const tsv = exportDesignToTsv(plan);
    const json = exportDesignToJson(plan);
    expect(csv.split("\n").length).toBe(plan.rows.length + 1);
    expect(tsv).toContain("EXP-R1-001");
    const parsed = JSON.parse(json);
    expect(parsed.designId).toBe(plan.designId);
  });

  it("verifies higher-order Box-Hunter 2^(6-2), 2^(7-3), and 2^(8-4) Resolution IV designs and non-power-of-2 Sobol warnings", () => {
    for (const [k, p] of [
      [6, 2],
      [7, 3],
      [8, 4],
    ] as const) {
      const res = generateFractionalFactorialCodedMatrix(k, p);
      expect(res.codedMatrix).toHaveLength(16);
      expect(res.resolution).toBe(4);
      expect(res.resolutionNote).toContain("Resolution IV");
      for (let a = 0; a < k; a += 1) {
        for (let b = a + 1; b < k; b += 1) {
          const dot = res.codedMatrix.reduce((acc, r) => acc + r[a] * r[b], 0);
          expect(dot).toBe(0);
        }
      }
    }

    const nonPow2Sobol = generateDesignPlan({
      projectId: "proj-sobol-warn",
      title: "Sobol N=10",
      method: "sobol",
      sampleCount: 10,
      factors: [
        { key: "x1", label: "X1", kind: "continuous", min: 0, max: 1 },
        { key: "x2", label: "X2", kind: "continuous", min: 0, max: 1 },
      ],
      fixedConditions: [],
    });
    expect(nonPow2Sobol.rows).toHaveLength(10);
    expect(nonPow2Sobol.warnings.some((w) => w.includes("2 的幂"))).toBe(true);
  });
});
