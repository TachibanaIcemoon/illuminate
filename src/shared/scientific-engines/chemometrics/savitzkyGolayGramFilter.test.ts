import { describe, expect, it } from "vitest";
import {
  buildSavitzkyGolayStencilTable,
  evaluateDiscreteGramPolynomial,
  savitzkyGolayFilter,
  savitzkyGolaySmoothAndDifferentiate,
  solveGramSavitzkyGolayWeights,
  solveVandermondeSavitzkyGolayWeights,
} from "./savitzkyGolayGramFilter.js";

function expectArrayClose(
  actual: readonly number[],
  expected: readonly number[],
  tol = 1e-11,
): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(tol);
  }
}

describe("savitzkyGolayGramFilter — Exact Vandermonde & Gram Savitzky-Golay Engine", () => {
  it("matches exact published Savitzky-Golay (1964) & Gorry (1990) rational center and asymmetric edge stencils", () => {
    const table5p2 = buildSavitzkyGolayStencilTable({
      windowSize: 5,
      polyOrder: 2,
      derivativeOrder: 0,
      dx: 1,
    });

    // Asymmetric leading edge (t = -2, -1), symmetric center (t = 0), trailing edge (t = +1, +2)
    expectArrayClose(
      table5p2.leadingEdgeWeights[0],
      [31, 9, -3, -5, 3].map((v) => v / 35),
      1e-13,
    );
    expectArrayClose(
      table5p2.leadingEdgeWeights[1],
      [9, 13, 12, 6, -5].map((v) => v / 35),
      1e-13,
    );
    expectArrayClose(
      table5p2.centerWeights,
      [-3, 12, 17, 12, -3].map((v) => v / 35),
      1e-13,
    );
    expectArrayClose(
      table5p2.trailingEdgeWeights[0],
      [-5, 6, 12, 13, 9].map((v) => v / 35),
      1e-13,
    );
    expectArrayClose(
      table5p2.trailingEdgeWeights[1],
      [3, -5, -3, 9, 31].map((v) => v / 35),
      1e-13,
    );

    // 7-point quadratic & quartic central smoothers (Savitzky & Golay 1964 Table I)
    expectArrayClose(
      solveVandermondeSavitzkyGolayWeights({ windowSize: 7, polyOrder: 2, derivativeOrder: 0 }),
      [-2, 3, 6, 7, 6, 3, -2].map((v) => v / 21),
      1e-13,
    );
    expectArrayClose(
      solveVandermondeSavitzkyGolayWeights({ windowSize: 7, polyOrder: 4, derivativeOrder: 0 }),
      [5, -30, 75, 131, 75, -30, 5].map((v) => v / 231),
      1e-13,
    );

    // 5-point degree-4 exact 1st..4th derivative stencils with dx = 0.5
    const dx = 0.5;
    expectArrayClose(
      solveVandermondeSavitzkyGolayWeights({ windowSize: 5, polyOrder: 4, derivativeOrder: 1, dx }),
      [1, -8, 0, 8, -1].map((v) => v / (12 * dx)),
      1e-12,
    );
    expectArrayClose(
      solveVandermondeSavitzkyGolayWeights({ windowSize: 5, polyOrder: 4, derivativeOrder: 2, dx }),
      [-1, 16, -30, 16, -1].map((v) => v / (12 * dx * dx)),
      1e-12,
    );
    expectArrayClose(
      solveVandermondeSavitzkyGolayWeights({ windowSize: 5, polyOrder: 4, derivativeOrder: 3, dx }),
      [-1, 2, 0, -2, 1].map((v) => v / (2 * Math.pow(dx, 3))),
      1e-12,
    );
    expectArrayClose(
      solveVandermondeSavitzkyGolayWeights({ windowSize: 5, polyOrder: 4, derivativeOrder: 4, dx }),
      [1, -4, 6, -4, 1].map((v) => v / Math.pow(dx, 4)),
      1e-11,
    );
  });

  it("verifies Vandermonde (J^T J)^(-1) J^T and discrete Gram orthogonal polynomials agree across windows 5..51 and orders 2..6", () => {
    const windows = [5, 11, 23, 37, 51];
    const polyOrders = [2, 3, 4, 5, 6];
    const dx = 0.8;

    for (const windowSize of windows) {
      const m = (windowSize - 1) / 2;
      for (const polyOrder of polyOrders) {
        if (polyOrder >= windowSize) continue;

        // Verify explicit matrix identities: ((J^T J)^(-1) J^T) * J = I_{p+1} and (J^T J)^(-1) * J^T = pseudoInverse
        const table = buildSavitzkyGolayStencilTable({
          windowSize,
          polyOrder,
          derivativeOrder: 0,
          dx,
        });
        const cols = polyOrder + 1;
        for (let r = 0; r < cols; r++) {
          for (let c = 0; c < cols; c++) {
            let prod = 0;
            for (let i = 0; i < windowSize; i++) {
              prod += table.pseudoInverseMatrix[r][i] * table.vandermondeMatrix[i][c];
            }
            const scaleTol = 1e-12 * Math.pow(m, Math.max(0, c - r));
            expect(Math.abs(prod - (r === c ? 1 : 0))).toBeLessThan(Math.max(1e-11, scaleTol));
          }
          for (let i = 0; i < windowSize; i++) {
            let reconstructed = 0;
            for (let s = 0; s < cols; s++) {
              reconstructed += table.gramInverseMatrix[r][s] * table.vandermondeMatrix[i][s];
            }
            expect(Math.abs(reconstructed - table.pseudoInverseMatrix[r][i])).toBeLessThan(1e-11);
          }
        }

        const maxDeriv = Math.min(4, polyOrder);
        for (let d = 0; d <= maxDeriv; d++) {
          for (const targetOffset of [-m, -1, 0, 1, m]) {
            const wVandermonde = solveVandermondeSavitzkyGolayWeights({
              windowSize,
              polyOrder,
              derivativeOrder: d,
              dx,
              targetOffset,
            });
            const wGram = solveGramSavitzkyGolayWeights({
              windowSize,
              polyOrder,
              derivativeOrder: d,
              dx,
              targetOffset,
            });
            expectArrayClose(wVandermonde, wGram, 1e-10);
          }
        }
      }
    }

    // Verify discrete Gram orthogonality on {-m, ..., +m}
    const m = 6;
    for (let k1 = 0; k1 <= 5; k1++) {
      for (let k2 = 0; k2 <= 5; k2++) {
        let dot = 0;
        for (let t = -m; t <= m; t++) {
          dot +=
            evaluateDiscreteGramPolynomial(m, k1, t, 0) *
            evaluateDiscreteGramPolynomial(m, k2, t, 0);
        }
        if (k1 === k2) {
          expect(dot).toBeGreaterThan(0);
        } else {
          expect(Math.abs(dot)).toBeLessThan(1e-12);
        }
      }
    }
  });

  it("reproduces a full degree-6 polynomial and its 1st..4th derivatives exactly at every edge and interior sample", () => {
    // P(x) = 2.5 - 1.4 x + 0.85 x^2 - 0.32 x^3 + 0.11 x^4 - 0.025 x^5 + 0.004 x^6
    const poly = (x: number): number =>
      2.5 -
      1.4 * x +
      0.85 * x ** 2 -
      0.32 * x ** 3 +
      0.11 * x ** 4 -
      0.025 * x ** 5 +
      0.004 * x ** 6;
    const d1 = (x: number): number =>
      -1.4 +
      1.7 * x -
      0.96 * x ** 2 +
      0.44 * x ** 3 -
      0.125 * x ** 4 +
      0.024 * x ** 5;
    const d2 = (x: number): number =>
      1.7 - 1.92 * x + 1.32 * x ** 2 - 0.5 * x ** 3 + 0.12 * x ** 4;
    const d3 = (x: number): number => -1.92 + 2.64 * x - 1.5 * x ** 2 + 0.48 * x ** 3;
    const d4 = (x: number): number => 2.64 - 3.0 * x + 1.44 * x ** 2;

    const dx = 0.25;
    const xs = Array.from({ length: 45 }, (_, i) => -5.0 + i * dx);
    const ys = xs.map(poly);

    const windowSize = 19;
    const polyOrder = 6;

    const res0 = savitzkyGolayFilter(ys, { windowSize, polyOrder, derivativeOrder: 0, dx });
    const res1 = savitzkyGolayFilter(ys, { windowSize, polyOrder, derivativeOrder: 1, dx });
    const res2 = savitzkyGolayFilter(ys, { windowSize, polyOrder, derivativeOrder: 2, dx });
    const res3 = savitzkyGolayFilter(ys, { windowSize, polyOrder, derivativeOrder: 3, dx });
    const res4 = savitzkyGolayFilter(ys, { windowSize, polyOrder, derivativeOrder: 4, dx });

    // Includes leading edge [0..8], interior [9..35], and trailing edge [36..44]
    expectArrayClose(res0.values, xs.map(poly), 1e-10);
    expectArrayClose(res1.values, xs.map(d1), 1e-10);
    expectArrayClose(res2.values, xs.map(d2), 1e-9);
    expectArrayClose(res3.values, xs.map(d3), 1e-8);
    expectArrayClose(res4.values, xs.map(d4), 1e-7);
    expect(res0.smoothingResidualRms).not.toBeNull();
    expect(res0.smoothingResidualRms!).toBeLessThan(1e-11);
    expect(res2.smoothingResidualRms).toBeNull();
  });

  it("satisfies polynomial moment conditions, edge reflection symmetry, and central parity theorems", () => {
    const windowSize = 13;
    const m = (windowSize - 1) / 2;
    const polyOrder = 5;
    const dx = 0.4;
    const factorials = [1, 1, 2, 6, 24];

    for (let d = 0; d <= 4; d++) {
      const table = buildSavitzkyGolayStencilTable({
        windowSize,
        polyOrder,
        derivativeOrder: d,
        dx,
      });

      for (const stencil of table.stencilsByOffset) {
        const t = stencil.targetOffset;
        // Moment check: sum_i w_i * ((i - m - t) * dx)^q == d! * delta_{q, d} for q = 0..polyOrder
        for (let q = 0; q <= polyOrder; q++) {
          let moment = 0;
          for (let i = 0; i < windowSize; i++) {
            moment += stencil.weights[i] * Math.pow((i - m - t) * dx, q);
          }
          const expected = q === d ? factorials[d] : 0;
          expect(Math.abs(moment - expected)).toBeLessThan(1e-9);
        }
      }

      // Edge reflection symmetry: w_i^{(d)}(-t) == (-1)^d * w_{W - 1 - i}^{(d)}(+t)
      const sign = d % 2 === 0 ? 1 : -1;
      for (let t = 0; t <= m; t++) {
        const leftStencil = table.stencilsByOffset[m - t].weights;
        const rightStencil = table.stencilsByOffset[m + t].weights;
        for (let i = 0; i < windowSize; i++) {
          expect(Math.abs(leftStencil[i] - sign * rightStencil[windowSize - 1 - i])).toBeLessThan(
            1e-12,
          );
        }
      }
    }

    // Savitzky-Golay central parity theorem: (p=2 vs p=3) match at t=0 for even d=0,2; (p=3 vs p=4) match for odd d=1,3
    for (const evenD of [0, 2]) {
      expectArrayClose(
        solveVandermondeSavitzkyGolayWeights({ windowSize: 11, polyOrder: 2, derivativeOrder: evenD }),
        solveVandermondeSavitzkyGolayWeights({ windowSize: 11, polyOrder: 3, derivativeOrder: evenD }),
        1e-13,
      );
    }
    for (const oddD of [1, 3]) {
      expectArrayClose(
        solveVandermondeSavitzkyGolayWeights({ windowSize: 11, polyOrder: 3, derivativeOrder: oddD }),
        solveVandermondeSavitzkyGolayWeights({ windowSize: 11, polyOrder: 4, derivativeOrder: oddD }),
        1e-13,
      );
    }
    expectArrayClose(
      solveVandermondeSavitzkyGolayWeights({ windowSize: 11, polyOrder: 4, derivativeOrder: 4 }),
      solveVandermondeSavitzkyGolayWeights({ windowSize: 11, polyOrder: 5, derivativeOrder: 4 }),
      1e-12,
    );
  });

  it("enforces exact dx^(-d) physical grid-spacing scaling across derivative orders 0..4", () => {
    const signal = Array.from({ length: 31 }, (_, i) => Math.sin(0.2 * i) + 0.1 * i * i);
    const windowSize = 11;
    const polyOrder = 5;
    const dxValues = [0.05, 0.5, 2.5];

    for (let d = 0; d <= 4; d++) {
      const base = savitzkyGolayFilter(signal, {
        windowSize,
        polyOrder,
        derivativeOrder: d,
        dx: 1,
      });

      for (const dx of dxValues) {
        const scaled = savitzkyGolayFilter(signal, {
          windowSize,
          polyOrder,
          derivativeOrder: d,
          dx,
        });
        const factor = Math.pow(dx, -d);
        expectArrayClose(
          scaled.centerWeights,
          base.centerWeights.map((w) => w * factor),
          1e-11 * Math.max(1, factor),
        );
        expectArrayClose(
          scaled.values,
          base.values.map((v) => v * factor),
          1e-10 * Math.max(1, factor),
        );
      }
    }
  });

  it("maintains numerical stability at maximum windowSize = 51 and polyOrder = 6 up to 4th derivative", () => {
    const windowSize = 51;
    const polyOrder = 6;
    const dx = 0.5;
    const xs = Array.from({ length: 75 }, (_, i) => -18 + i * dx);

    // Degree-6 test polynomial scaled to avoid huge dynamic range over [-18, +19]
    const s = 0.08;
    const poly = (x: number): number => {
      const u = s * x;
      return 1.2 - 0.9 * u + 1.5 * u ** 2 - 0.7 * u ** 3 + 0.4 * u ** 4 - 0.15 * u ** 5 + 0.06 * u ** 6;
    };
    const d2Exact = (x: number): number => {
      const u = s * x;
      return s ** 2 * (3.0 - 4.2 * u + 4.8 * u ** 2 - 3.0 * u ** 3 + 1.8 * u ** 4);
    };
    const d4Exact = (x: number): number => {
      const u = s * x;
      return s ** 4 * (9.6 - 18.0 * u + 21.6 * u ** 2);
    };

    const ys = xs.map(poly);
    const multi = savitzkyGolaySmoothAndDifferentiate(ys, { windowSize, polyOrder, dx });

    expectArrayClose(multi.smoothed, ys, 1e-11);
    expectArrayClose(multi.secondDerivative, xs.map(d2Exact), 1e-10);
    expect(multi.fourthDerivative).not.toBeNull();
    expectArrayClose(multi.fourthDerivative!, xs.map(d4Exact), 1e-9);
  });

  it("attenuates spectroscopic band noise and extracts 1st..4th derivative Gaussian peak signatures", () => {
    const amplitude = 1.5;
    const center = 100;
    const sigma = 14;
    const dx = 1.0;
    const xs = Array.from({ length: 201 }, (_, i) => i * dx);
    const cleanGaussian = xs.map((x) =>
      amplitude * Math.exp(-0.5 * Math.pow((x - center) / sigma, 2)),
    );

    // Deterministic high-frequency pseudo-random noise via incommensurate harmonics
    const noisy = cleanGaussian.map(
      (g, i) => g + 0.04 * (Math.sin(1.73 * i) + Math.cos(2.91 * i) + 0.5 * Math.sin(4.37 * i)),
    );

    const smoothed = savitzkyGolayFilter(noisy, {
      windowSize: 25,
      polyOrder: 3,
      derivativeOrder: 0,
      dx,
    });

    const rawRmse = Math.sqrt(
      noisy.reduce((acc, val, i) => acc + (val - cleanGaussian[i]) ** 2, 0) / noisy.length,
    );
    const smoothRmse = Math.sqrt(
      smoothed.values.reduce((acc, val, i) => acc + (val - cleanGaussian[i]) ** 2, 0) /
        noisy.length,
    );

    expect(smoothed.interiorNoiseStdFactor).toBeLessThan(0.5);
    expect(smoothed.interiorSnrGainDb).toBeGreaterThan(6.0);
    expect(smoothRmse).toBeLessThan(rawRmse * 0.35);

    // Derivative spectroscopy peak signatures at peak apex x = center (index 100)
    const derivs = savitzkyGolaySmoothAndDifferentiate(cleanGaussian, {
      windowSize: 17,
      polyOrder: 6,
      dx,
    });
    const apex = 100;
    expect(Math.abs(derivs.firstDerivative[apex])).toBeLessThan(1e-12);
    expect(derivs.firstDerivative[apex - 5]).toBeGreaterThan(0);
    expect(derivs.firstDerivative[apex + 5]).toBeLessThan(0);

    // Analytical g''(x_0) = -A / sigma^2, g'''(x_0) = 0, g''''(x_0) = +3 A / sigma^4
    const expectedD2Apex = -amplitude / (sigma * sigma);
    const expectedD4Apex = (3 * amplitude) / Math.pow(sigma, 4);
    expect(Math.abs(derivs.secondDerivative[apex] - expectedD2Apex)).toBeLessThan(1e-5);
    expect(Math.abs(derivs.thirdDerivative![apex])).toBeLessThan(1e-12);
    expect(Math.abs(derivs.fourthDerivative![apex] - expectedD4Apex)).toBeLessThan(1e-6);
  });

  it("eliminates edge artifacts compared with clamped-boundary symmetric convolution on curved baselines", () => {
    const dx = 0.5;
    const windowSize = 15;
    const m = (windowSize - 1) / 2;
    const xs = Array.from({ length: 40 }, (_, i) => i * dx);
    const baseline = xs.map((x) => 4.0 + 2.5 * x + 0.6 * x * x);
    const exactSlope = xs.map((x) => 2.5 + 1.2 * x);

    const sgSmooth = savitzkyGolayFilter(baseline, {
      windowSize,
      polyOrder: 2,
      derivativeOrder: 0,
      dx,
    });
    const sgSlope = savitzkyGolayFilter(baseline, {
      windowSize,
      polyOrder: 2,
      derivativeOrder: 1,
      dx,
    });

    // Naive clamped-edge symmetric convolution at index 0 for comparison
    let clampedSmooth0 = 0;
    let clampedSlope0 = 0;
    for (let j = 0; j < windowSize; j++) {
      const clampedIdx = Math.max(0, Math.min(baseline.length - 1, j - m));
      clampedSmooth0 += sgSmooth.centerWeights[j] * baseline[clampedIdx];
      clampedSlope0 += sgSlope.centerWeights[j] * baseline[clampedIdx];
    }

    expect(Math.abs(sgSmooth.values[0] - baseline[0])).toBeLessThan(1e-12);
    expect(Math.abs(sgSlope.values[0] - exactSlope[0])).toBeLessThan(1e-12);
    expect(Math.abs(clampedSmooth0 - baseline[0])).toBeGreaterThan(0.8);
    expect(Math.abs(clampedSlope0 - exactSlope[0])).toBeCloseTo(0.41, 10);
  });

  it("rejects invalid window sizes, polynomial/derivative orders, non-positive dx, and malformed signals", () => {
    const validY = Array.from({ length: 15 }, (_, i) => i);

    // Even or out-of-range window sizes
    expect(() => savitzkyGolayFilter(validY, { windowSize: 4, polyOrder: 2 })).toThrow(RangeError);
    expect(() => savitzkyGolayFilter(validY, { windowSize: 10, polyOrder: 2 })).toThrow(RangeError);
    expect(() => savitzkyGolayFilter(validY, { windowSize: 3, polyOrder: 2 })).toThrow(RangeError);
    expect(() => savitzkyGolayFilter(validY, { windowSize: 53, polyOrder: 2 })).toThrow(RangeError);

    // Out-of-range or inconsistent polyOrder / derivativeOrder
    expect(() => savitzkyGolayFilter(validY, { windowSize: 7, polyOrder: 1 })).toThrow(RangeError);
    expect(() => savitzkyGolayFilter(validY, { windowSize: 7, polyOrder: 7 })).toThrow(RangeError);
    expect(() => savitzkyGolayFilter(validY, { windowSize: 5, polyOrder: 5 })).toThrow(RangeError);
    expect(() =>
      savitzkyGolayFilter(validY, { windowSize: 7, polyOrder: 2, derivativeOrder: 3 }),
    ).toThrow(RangeError);
    expect(() =>
      savitzkyGolayFilter(validY, { windowSize: 7, polyOrder: 6, derivativeOrder: 5 }),
    ).toThrow(RangeError);
    expect(() =>
      savitzkyGolayFilter(validY, { windowSize: 7, polyOrder: 3, derivativeOrder: -1 }),
    ).toThrow(RangeError);

    // Invalid dx, targetOffset, short signal, or non-finite samples
    expect(() => savitzkyGolayFilter(validY, { windowSize: 7, polyOrder: 2, dx: 0 })).toThrow(
      RangeError,
    );
    expect(() => savitzkyGolayFilter(validY, { windowSize: 7, polyOrder: 2, dx: -1 })).toThrow(
      RangeError,
    );
    expect(() =>
      solveVandermondeSavitzkyGolayWeights({ windowSize: 7, polyOrder: 2, targetOffset: 4 }),
    ).toThrow(RangeError);
    expect(() => savitzkyGolayFilter([1, 2, 3, 4], { windowSize: 5, polyOrder: 2 })).toThrow(
      RangeError,
    );
    expect(() =>
      savitzkyGolayFilter([1, 2, Number.NaN, 4, 5], { windowSize: 5, polyOrder: 2 }),
    ).toThrow(RangeError);
  });
});
