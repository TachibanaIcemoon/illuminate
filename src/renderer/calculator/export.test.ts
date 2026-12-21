import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, it, expect } from "vitest";
import { blank, makeFormula, renamed, type Calculation } from "./document";
import { pastePairs, overlay } from "./observations";
import { evaluateSheet } from "./evaluate";
import { startModel } from "./models";
import { pythonFor } from "./reproduce";
import { calculationCSV, exportLabel, exportName } from "./export";
import { parseCSV } from "../scientific/parsers";

describe("reproducible calculator results", () => {
  it("keeps original samples separate from a prescribed export grid", () => {
    const doc = overlay(blank("p"), pastePairs("X (s),Y\n0,0\n2,4\n3,\n5,25"));
    doc.formulas = [makeFormula("y=x²"), { ...makeFormula("x+42"), hidden: true }];
    const sheet = evaluateSheet(doc);
    const rows = parseCSV(
      calculationCSV(doc, sheet, { from: 0, to: 3, step: 1 })
        .replace(/\r/g, "")
        .replace(/^\uFEFF/, ""),
      ",",
    );
    expect(rows[0]).toEqual(["source", "row", "X (s)", "Y", "y=x²", "说明"]);
    expect(rows.filter((r) => r[0] === "observed").map((r) => r.slice(1, 4))).toEqual([
      ["2", "0", "0"],
      ["3", "2", "4"],
      ["4", "3", ""],
      ["5", "5", "25"],
    ]);
    expect(rows.filter((r) => r[0] === "prediction").map((r) => r.slice(2, 5))).toEqual([
      ["0", "", "0"],
      ["1", "", "1"],
      ["2", "", "4"],
      ["3", "", "9"],
    ]);
    expect(() => calculationCSV(doc, sheet, { from: 0, to: 1, step: 0 })).toThrow();
    expect(() => calculationCSV(doc, sheet, { from: 0, to: 1, step: 1e-10 })).toThrow();
  });
  it("redacts filesystem and credential labels, quotes CSV and excludes hidden graphs", () => {
    const doc = renamed(blank("p"), "C:\\private\\sample");
    expect(exportName(doc)).toBe("计算结果");
    expect(exportName(renamed(doc, "CON.txt"))).toBe("计算结果");
    expect(exportLabel("token=test-value")).toBe("数据");
    expect(exportLabel("Authorization: Bearer placeholder")).toBe("数据");
    for (const separator of ["_", "-"]) {
      expect(exportLabel(["github", "pat", "synthetic-test-marker"].join(separator))).toBe("数据");
    }
    expect(exportLabel("密码：不应留在标签中")).toBe("数据");
    expect(exportLabel("浓度 (mmol/L)")).toBe("浓度 (mmol/L)");
    doc.axes = { x: '=TEST("one")', y: "C:\\private", xUnit: "", yUnit: "" };
    const csv = calculationCSV(doc, evaluateSheet(doc), { from: 0, to: 1, step: 0.01 });
    expect(csv).not.toContain("private");
    expect(csv).toContain("'=TEST(");
    expect(pythonFor(doc, evaluateSheet(doc))).not.toContain("TEST");
  });
  it("emits a figure-independent summary of fitted values and external estimates", () => {
    const doc = startModel(blank("demo"), "calibration");
    doc.response = 0.82;
    const result = calculationCSV(doc, evaluateSheet(doc), { from: 0, to: 4, step: 0.5 });
    expect(result).toContain("inverse,");
    expect(result).toContain("外推");
    expect(result).toContain("simulated,");
    expect(result).not.toContain("observed,");
  });
});

const python = resolve("resources/atomic-runtime/python.exe");
it.skipIf(process.platform !== "win32" || !existsSync(python))(
  "can reproduce the displayed recipes in the distributed interpreter",
  async () => {
    const example = (...lines: string[]): Calculation => ({
      ...blank("p"),
      formulas: lines.map(makeFormula),
    });
    const tangent = example("x³−3x"),
      area = example("sin(x)"),
      root = example("cos(x)=x");
    tangent.probe = { kind: "slope", at: 1.5, lineID: tangent.formulas[0]!.id };
    area.probe = { kind: "integral", interval: [0, Math.PI], lineID: area.formulas[0]!.id };
    root.interval = [0, 1];
    const recipes = [
      [example("sqrt(2)^2+sin(pi/2)"), "3.000"],
      [example("x²−5x+6=0"), "{2, 3}"],
      [example("2x+y=5", "x-y=1"), "(2, 1)"],
      [example("y=a sin(x)+b", "cos(2x)"), "f2"],
      [root, "0.739085"],
      [tangent, "3.750"],
      [area, "2.0"],
      [startModel(blank("p"), "heat"), "0.37270"],
      [startModel(blank("p"), "wave"), "midpoint: -1"],
      [startModel(blank("p"), "damped"), "displacement: -"],
      [startModel(blank("p"), "laplace"), "midpoint: 0.19926"],
      [startModel(blank("p"), "kinetics"), "6.93147"],
      [startModel(blank("p"), "growth"), "0.40600"],
      [startModel(blank("p"), "calibration"), "1.5"],
    ] as const;
    const code = recipes.map(([d]) => "print('---')\n" + pythonFor(d, evaluateSheet(d))).join("\n");
    const run = await promisify(execFile)(python, ["-I", "-B", "-c", code], {
      windowsHide: true,
      timeout: 27000,
    });
    const receipts = run.stdout.split("---").slice(1);
    for (const [i, [doc, want]] of recipes.entries())
      expect(receipts[i], doc.model ?? doc.formulas[0]?.text).toContain(want);
  },
  35000,
);
