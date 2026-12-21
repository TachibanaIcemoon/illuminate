import { describe, it, expect } from "vitest";
import { blank } from "./document";
import { advancedRequest, interpolant, matrixValues, startMatrix, startOde } from "./advanced";
import { mathIntent } from "./intent";
import { propose } from "./tool";
import { evaluateSheet, withResult } from "./evaluate";
import { calculationCSV } from "./export";
import { isCalculationRequest } from "../../shared/calculator/protocol";

describe("linear algebra and initial-value problems", () => {
  it("accepts numeric arrays and spreadsheet columns without evaluating code", () => {
    expect(matrixValues("2 1\n1 2")).toEqual([
      [2, 1],
      [1, 2],
    ]);
    expect(matrixValues("[[2,1],[1,2]]")).toEqual([
      [2, 1],
      [1, 2],
    ]);
    expect(matrixValues("1/2\t2\n3\t4")).toEqual([
      [0.5, 2],
      [3, 4],
    ]);
    expect(() => matrixValues("1 2\n3")).toThrow("列数");
    expect(() => matrixValues("NaN 2\n3 -")).toThrow("数值");
    expect(() => matrixValues("1,2,\n3,4,5")).toThrow("数值");
    expect(() => matrixValues("foo(4)")).toThrow();
  });
  it("extracts a plot and grid from a numerical solution", () => {
    const doc = startOde(blank("qa"), {
      start: 0,
      end: 1,
      rhs: "x-y",
      initial: 1,
      tolerance: 1e-7,
      step: 0.05,
    });
    const result = {
      kind: "ode" as const,
      error: 1e-11,
      evaluations: 70,
      points: [
        [0, 1],
        [0.5, 1.3],
        [1, 2],
      ] as [number, number][],
    };
    const s = withResult(doc, evaluateSheet(doc), result);
    const f = interpolant(result.points);
    expect(f(0.25)).toBeCloseTo(1.15);
    expect(f(1.01)).toBeNaN();
    expect(s.curves).toHaveLength(1);
    expect(s.view.y1).toBeGreaterThan(2);
    expect(calculationCSV(doc, s, { from: 0, to: 1, step: 0.5 }, result)).toContain("ode,3,1,2");
  });
  it("validates both request types before dispatch", () => {
    for (const doc of [startOde(blank("q")), startMatrix(blank("q"))]) {
      const { request } = advancedRequest(doc);
      expect(
        isCalculationRequest({
          ...request,
          projectID: "q",
          documentID: doc.id,
          revision: doc.revision,
          jobID: "fixture",
        }),
      ).toBe(true);
    }
    const bad = startOde(blank("q"), { rhs: "y", start: 1, end: 0, initial: 0, step: 1, tolerance: 1e-6 });
    expect(evaluateSheet(bad).error).toMatch(/终点/);
    const base = { projectID: "q", documentID: "d", revision: "r", jobID: "j", bindings: {}, angle: "rad" };
    expect(
      isCalculationRequest({ ...base, task: { operation: "matrix", method: "det", a: [new Array(1)] } }),
    ).toBe(false);
    expect(
      isCalculationRequest({
        ...base,
        task: { operation: "solve", variables: ["x"], equations: new Array(1) },
      }),
    ).toBe(false);
  });
  it("routes natural requests to the corresponding operations", () => {
    const q = "求矩阵 [[2,1],[1,2]] 的行列式";
    const call = mathIntent(q);
    expect(call?.arguments).toEqual({
      action: "matrix",
      matrix: {
        method: "det",
        a: [
          [2, 1],
          [1, 2],
        ],
      },
    });
    const cmd = "求解 dy/dx=x-y，y(0)=1，在[0,2]，步长为0.01";
    const ode = mathIntent(cmd);
    expect(ode?.arguments).toMatchObject({
      action: "ode",
      ode: { rhs: "x-y", start: 0, end: 2, initial: 1, step: 0.01 },
    });
    const doc = propose(blank("q"), ode!.arguments as Parameters<typeof propose>[1], cmd);
    expect(evaluateSheet(doc).request?.task.operation).toBe("ode");
  });
});
