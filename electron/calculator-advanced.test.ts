import { afterAll, describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { execFile } from "node:child_process";
import { CalculatorService } from "./calculator-service.js";
import type { MatrixSpec, MathTask } from "../src/shared/calculator/protocol.js";
import { parseMath } from "../src/shared/calculator/expression.js";

const python = resolve("resources/atomic-runtime/python.exe");
const service = new CalculatorService(resolve("resources"));
const execute = async (task: MathTask) => {
  const request = {
    projectID: "test",
    documentID: "example",
    jobID: crypto.randomUUID(),
    revision: "1",
    angle: "rad" as const,
    bindings: {},
    task,
  };
  return (await service.compute(3, request)).result;
};
const matrix = (m: MatrixSpec) => execute({ operation: "matrix", ...m });
const ode = (rhs: string, start = 0, initial = 1, end = 1, step = 0.025) =>
  execute({ operation: "ode", expression: parseMath(rhs).left, start, end, initial, step, tolerance: 1e-8 });

describe.skipIf(process.platform !== "win32" || !existsSync(python))(
  "advanced operations with bundled SciPy, SymPy and NumPy",
  () => {
    afterAll(() => service.dispose());
    it("computes matrix product, rank, determinant and conjugate eigenvalues", async () => {
      const a = [
        [2, 1],
        [1, 2],
      ];
      expect(await matrix({ method: "det", a })).toMatchObject({ determinant: 3, rank: 2 });
      expect(
        await matrix({
          method: "multiply",
          a,
          b: [
            [1, -2],
            [3, 0],
          ],
        }),
      ).toMatchObject({
        values: [
          [5, -4],
          [7, -2],
        ],
      });
      expect(
        await matrix({
          method: "rank",
          a: [
            [1, 0, 1],
            [0, 0, 0],
          ],
        }),
      ).toMatchObject({ rank: 1 });
      expect(
        await matrix({
          method: "eigen",
          a: [
            [0, -1],
            [1, 0],
          ],
        }),
      ).toMatchObject({
        eigenvalues: [
          [0, 1],
          [0, -1],
        ],
      });
    }, 35000);
    it("verifies inverse and solution with real residuals", async () => {
      const a = [
        [2, 1],
        [1, 2],
      ];
      const inverse = await matrix({ method: "inverse", a });
      if (inverse.kind !== "matrix") throw Error();
      expect(inverse.residual).toBeLessThan(1e-12);
      expect(inverse.values?.[0]?.[0]).toBeCloseTo(2 / 3, 12);
      expect(await matrix({ method: "linear", a, b: [[5], [4]] })).toMatchObject({ values: [[2], [1]] });
      expect(
        await matrix({
          method: "inverse",
          a: [
            [1, 2],
            [2, 4],
          ],
        }),
      ).toMatchObject({ note: expect.stringContaining("奇异") });
      expect(
        await matrix({
          method: "linear",
          a: [
            [1, 2],
            [2, 4],
          ],
          b: [[5], [4]],
        }),
      ).toMatchObject({ note: expect.stringContaining("无解") });
      await expect(matrix({ method: "inverse", a: [[1, 2]] })).rejects.toThrow("方阵");
      await expect(
        matrix({
          method: "rank",
          a: [
            [1, 2],
            [3, Infinity],
          ],
        }),
      ).rejects.toThrow();
    });
    it("handles explicit initial conditions with two integrators", async () => {
      const r = await ode("-2y", 0, 3, 1);
      if (r.kind !== "ode") throw Error();
      expect(r.points[0]).toEqual([0, 3]);
      expect(r.points).toHaveLength(41);
      expect(r.points.at(-1)?.[1]).toBeCloseTo(3 * Math.exp(-2), 9);
      expect(r.error).toBeLessThan(1e-7);
      const s = await ode("x-y", 0, 1, 2);
      if (s.kind !== "ode") throw Error();
      expect(s.points.at(-1)?.[1]).toBeCloseTo(1 + 2 * Math.exp(-2), 9);
      await expect(ode("1/(x-.5)")).rejects.toThrow();
      await expect(ode("1", 0, 1, 3, 0.0001)).rejects.toThrow();
      await expect(ode("sqrt(-x)")).rejects.toThrow();
    }, 20000);
    it("independently rejects unexpected worker operations, names and oversized powers", async () => {
      const worker = resolve("resources/atomic-modeling/calculator_worker.py");
      const body = { jobID: "negative", angle: "rad", bindings: {} };
      const cases = [
        { operation: "unknown" },
        { operation: "slope", expression: { t: "sym", v: "other" }, at: 0 },
        { operation: "solve", variables: ["x"], equations: [{ left: parseMath("2^(10^6)").left }] },
        { operation: "matrix", method: "rank", a: [[1, 2], [3]] },
        { operation: "matrix", method: "det", a: [[false]] },
      ];
      const tasks = cases.map((task) => JSON.stringify({ ...body, task })).join("\n") + "\n";
      await new Promise<void>((ok, fail) => {
        const cp = execFile(
          python,
          ["-I", "-B", worker],
          { windowsHide: true, timeout: 21000 },
          (err, stdout) => {
            if (err) return fail(err);
            try {
              const replies = stdout
                .trim()
                .split(/\r?\n/)
                .map((line) => JSON.parse(line));
              expect(replies).toHaveLength(cases.length);
              for (const response of replies) expect(response.error).toBeTruthy();
              ok();
            } catch (e) {
              fail(e);
            }
          },
        );
        cp.stdin?.end(tasks);
      });
    }, 26000);
  },
);
