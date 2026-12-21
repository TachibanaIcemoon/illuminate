import { it, expect, describe } from "vitest";
import { defaultHplcConfig, type HplcBatch, type HplcResult } from "../../shared/hplc/types";
import { comparisonSeries } from "../reading/series";
import type { Comparison, CompareRow } from "../reading/comparison";
import { chromatographyTable, literatureTable, selectedMeasurements } from "./transfer";
import { makeFormula, blank } from "./document";
import { overlay, paired, pastePairs } from "./observations";
import { compareResiduals } from "./residuals";
import { evaluateSheet } from "./evaluate";
import { calculationCSV } from "./export";
import { captureTemplate, templateDocument } from "./templates";
import { remember } from "./document";

const signal = new AbortController().signal;
describe("project templates", () => {
  it("keeps formula identity linked to the new probe, without copying data or history", () => {
    const doc = overlay(remember(blank("a"), "99+9", 108), pastePairs("0,1100\n1,74920"));
    doc.formulas = [makeFormula("a*x+b")];
    doc.axes.x = "C:\\private\\not-a-name";
    doc.probe = { kind: "slope", lineID: doc.formulas[0]!.id, at: 2 };
    doc.response = 4123;
    doc.manual = { slope: 13, intercept: 531 };
    doc.parameters.a = { min: -5, max: 5, value: 4, step: 0.1 };
    const t = captureTemplate(doc, "line");
    expect(JSON.stringify(t)).not.toMatch(/private|99\+9|74920|4123|manual|observations|history/);
    const copy = templateDocument(t, "a");
    expect(copy.formulas[0]!.id).not.toBe(doc.formulas[0]!.id);
    expect(copy.probe?.lineID).toBe(copy.formulas[0]!.id);
    expect(copy.parameters.a).toEqual(doc.parameters.a);
    expect(copy.id).not.toBe(doc.id);
    expect(() => templateDocument(t, "b")).toThrow("项目");
    expect(() => captureTemplate({ ...doc, formulas: [makeFormula("Ans*2")] }, "test")).toThrow();
  });
});
describe("residuals and source backtracking", () => {
  it("only compares matched rows defined by both models, including zero", async () => {
    const data = pastePairs("t,c\n-1,5\n0,0\n1,1\n4,3\n5,");
    const doc = overlay(blank("p"), data);
    doc.formulas = [makeFormula("sqrt(x)"), makeFormula("x", 1)];
    doc.residuals = true;
    const sheet = evaluateSheet(doc);
    const report = await compareResiduals(paired(data), sheet.curves, signal);
    expect(report.count).toBe(3);
    expect(report.excluded).toBe(1);
    expect(report.lines[0]?.rmse).toBeCloseTo(Math.sqrt(1 / 3), 12);
    expect(report.lines[0]?.worst).toMatchObject({ row: 5, residual: 1, x: 4 });
    expect(report.lines[1]?.mae).toBeCloseTo(1 / 3, 12);
    expect(report.lines[1]?.bias).toBeCloseTo(-1 / 3, 12);
    const csv = calculationCSV(doc, sheet, { from: 0, to: 5, step: 1 });
    expect(csv.match(/^residual,/gm)).toHaveLength(3);
    expect(csv).toContain("residual,5,4,3,1,-1");
  });
  it("keeps a rare outlier while reducing only the display", async () => {
    const rows = Array.from({ length: 10200 }, (_, i) => [i, i === 9576 ? 10 : 0].join(","));
    const data = pastePairs(rows.join("\n")),
      doc = overlay(blank("p"), data);
    doc.formulas = [makeFormula("y=0")];
    const r = await compareResiduals(paired(data), evaluateSheet(doc).curves, signal);
    expect(r.count).toBe(rows.length);
    expect(r.lines[0]!.rmse).toBeCloseTo(10 / Math.sqrt(rows.length), 12);
    expect(r.lines[0]!.points.length).toBeLessThanOrEqual(1200);
    expect(r.lines[0]!.points).toContainEqual(r.lines[0]!.worst);
    expect(r.lines[0]?.worst?.row).toBe(9577);
  });
});

describe("explicit literature transfer", () => {
  const row = (id: string, status: CompareRow["verdict"], x: string, y: string): CompareRow => ({
    ref: { id: "p" + id, title: "not copied", pageCount: 3 },
    page: 2,
    quote: "not copied",
    id,
    original: { 时间: x, 产率: y },
    edits: {},
    verdict: status,
    note: "",
  });
  it("keeps checked cells and their paper pages, never unreviewed values or quotes", () => {
    const rows = [
      row("a", "checked", "0 h", "0%"),
      row("b", "pending", "3 h", "15%"),
      row("c", "excluded", "5 h", "25%"),
      { ...row("d", "checked", "6 h", "30%"), edits: { 产率: "31%" } },
      row("other", "checked", "1 min", "13%"),
      row("e", "checked", "2 h", ""),
    ];
    const fields = ["时间", "产率"];
    const result: Comparison = {
      id: "r",
      time: 1,
      plan: { kind: "reaction", fields, goal: "test" },
      coverage: [],
      rows,
    };
    const source = literatureTable(result, rows, comparisonSeries(rows, fields));
    const data = selectedMeasurements(
      source,
      source.columns.findIndex((c) => c.name === "时间"),
      source.columns.findIndex((c) => c.name === "产率"),
    );
    expect(data.table.rows).toEqual([
      [0, 0],
      [6, 31],
    ]);
    expect(data.rows).toEqual([1, 4]);
    expect(data.links?.[1]).toMatchObject({ paperID: "pd", page: 2, edited: true });
    expect(JSON.stringify(data)).not.toContain("not copied");
  });
});
describe("quantitative result transfer", () => {
  function make(): HplcBatch {
    const results: HplcResult[] = Array.from({ length: 6 }, (_, i) => ({
      id: String(i),
      fileID: "file" + i,
      sample: "sample " + i,
      path: "private/" + i + ".csv",
      excluded: i === 2,
      group: "",
      measurements: [
        {
          role: "product",
          compound: "P",
          analyteID: "p",
          state: i === 3 ? "review" : "matched",
          area: 1000 + i,
          yieldPct: i === 4 ? undefined : i * 10,
          concentrationMgMl: i === 4 ? undefined : i * 0.05,
        },
      ],
    }));
    return {
      schema: 1,
      id: "batch",
      name: "test",
      projectID: "A",
      createdAt: "",
      revision: 4,
      reports: [],
      audit: [],
      curves: [],
      files: results.map((r) => ({ id: r.fileID, path: r.path, format: "peak-table", state: "parsed" })),
      references: [],
      importWarnings: [],
      analysis: {
        results,
        warnings: [
          { code: "qc", severity: "warning", file: results[5]!.path, reason: "需核对", action: "核对" },
        ],
      },
      config: defaultHplcConfig(),
    };
  }
  it("rejects the wrong project, drops failed samples and never treats peak area as a measurement", () => {
    const b = make();
    expect(() => chromatographyTable(b, b.analysis.results, "B")).toThrow("当前项目");
    const source = chromatographyTable(b, b.analysis.results, "A");
    const data = selectedMeasurements(source, 0, 1);
    expect(data.table.rows).toEqual([
      [0, 0],
      [0.05, 10],
    ]);
    expect(data.axes).toMatchObject({ xUnit: "mg/mL", yUnit: "%" });
    expect(data.links?.[0]).toMatchObject({ sample: "sample 0", batchID: "batch", revision: 4 });
    expect(JSON.stringify(data)).not.toMatch(/private|\.csv|1000/);
  });
});
