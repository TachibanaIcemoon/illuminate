import { describe, expect, it } from "vitest";
import { hplcSampleStatistics, hplcStatisticsAnomaly, resolveHplcStatisticsPreset } from "./statistics.js";
import { hplcTrendData, hplcTrendSegments } from "./trends.js";
import type { HplcStatisticsPreset } from "./statistics-layout.js";
import { defaultHplcConfig, type HplcBatch, type HplcReference } from "./types.js";

function example(references: HplcReference[] = []): HplcBatch {
  return {
    schema: 1, id: "sample-batch", name: "样品批次", createdAt: "", revision: 0, files: [], reports: [], curves: [],
    references, importWarnings: [], audit: [],
    config: defaultHplcConfig([{ id: "a", name: "组分 A", role: "product" }, { id: "b", name: "组分 B", role: "substrate" }]),
    analysis: {
      warnings: [], results: [{
        id: "row", fileID: "source", path: "source.pdf", sample: "样品1", group: "", excluded: false,
        conversionPct: 95, remainingPct: 5, measurements: [
          { analyteID: "a", compound: "组分 A", role: "product", state: "matched", concentrationMgMl: .113, yieldPct: 127.42, area: 1060 },
          { analyteID: "b", compound: "组分 B", role: "substrate", state: "matched", concentrationMgMl: .003, retentionMin: 2.3 },
        ],
      }],
    },
  };
}

const template = {
  fileID: "template", source: "其他体系.xlsx", name: "Sheet1",
  preview: "其他体系\n样品\t组分 A\t\t组分 B\n编号\t峰面积\tHPLC (mg/mL)\t保留时间 (min)",
};

const preset: HplcStatisticsPreset = {
  id: "example", name: "其他体系", autoMatch: true,
  groups: [
    { compound: "组分 A", title: "产物", columns: [{ metric: "yield", label: "终点结果" }] },
    { compound: "组分 B", title: "底物", columns: [{ metric: "conversion" }] },
  ],
};

describe("statistical worksheet layouts", () => {
  it("detects variable-length metric groups and preserves the measurement mapping", () => {
    const table = hplcSampleStatistics([example([template])]);
    expect(table.compounds.map((group) => group.headers)).toEqual([["峰面积", "HPLC (mg/mL)"], ["保留时间 (min)"]]);
    expect(table.rows[0].values.slice(0, 5)).toEqual(["样品1", 1060, .113, 2.3, 95]);
  });

  it("preserves percentage formatting and actual values when a preset renames columns", () => {
    const table = hplcSampleStatistics([example()], preset);
    expect(table.headers.slice(0, 4)).toEqual(["编号", "终点结果", "转化率 (%)", "峰数"]);
    expect(table.rows[0].values.slice(0, 3)).toEqual(["样品1", 127.42, 95]);
    expect(table.formats[1]).toMatchObject({ digits: 2, percentage: true });
  });

  it("chooses only an exact, unique automatic match and gives supplied templates precedence", () => {
    expect(resolveHplcStatisticsPreset(example(), { selectedPresetId: null, presets: [preset] })).toEqual(preset);
    expect(resolveHplcStatisticsPreset(example([template]), { selectedPresetId: null, presets: [preset] })).toBeUndefined();
    expect(resolveHplcStatisticsPreset(example([template]), { selectedPresetId: preset.id, presets: [preset] })).toEqual(preset);
    expect(resolveHplcStatisticsPreset(example(), { selectedPresetId: null, presets: [preset, { ...preset, id: "other" }] })).toBeUndefined();
  });
});

describe("HPLC sample trends", () => {
  it("uses the saved measurements and preset names in natural sample order", () => {
    const batch = example();
    const [sample] = batch.analysis.results;
    batch.analysis.results = [
      { ...sample, id: "10", sample: "样品10" },
      { ...sample, id: "3", sample: "样品3", measurements: [] },
      { ...sample, id: "2", sample: "样品2", measurements: [{ ...sample.measurements[0], yieldPct: 0 }] },
    ];
    const data = hplcTrendData(batch, preset);
    expect(data.samples.map((item) => item.sample)).toEqual(["样品2", "样品3", "样品10"]);
    const indicator = data.indicators.find((item) => item.id === "yield")!;
    expect(indicator.series).toMatchObject([{ title: "产物", values: [0, undefined, 127.42] }]);
    expect(hplcStatisticsAnomaly(127.42, indicator.percentage)).toBe(true);
    expect(hplcStatisticsAnomaly(100, indicator.percentage)).toBe(false);
  });

  it("keeps zero and splits lines wherever stored measurements are missing", () => {
    expect(hplcTrendSegments([undefined, 0, 3, undefined, 127.42, Number.NaN, 4])).toEqual([
      [{ index: 1, value: 0 }, { index: 2, value: 3 }],
      [{ index: 4, value: 127.42 }],
      [{ index: 6, value: 4 }],
    ]);
  });
});

import { findHplcStatisticsTemplate } from "./statistics-template.js";
import { qualityLabels } from "./statistics.js";

const photoTemplate = {
  fileID: "t", source: "batch.rar/光反应结果统计数据.xlsx", name: "Sheet1",
  preview: [
    "二苯甲酮光反应的结果统计（二苯甲酮（36.4 mg, 0.2 mmol），超干乙腈 2 mL，反应结束是直接取反应液10 uL，加入液相乙腈990 uL）",
    "2025年底学生样品，2026年暑假才测\t二苯甲醇\t\t\t二苯甲酮\t\t\t四苯基乙二醇（即:苯嚬哪醇）",
    "编号\tHPLC (mg/mL)\t折算为反应液里总质量\t产率（%）\tHPLC (mg/mL)\t折算为反应液里总质量\t剩余量（%）（或者设为conversion (%)）\tHPLC (mg/mL)\t折算为反应液里总质量\t产率（%）",
  ].join("\n"),
};

function photoBatch(references: HplcReference[] = []): HplcBatch {
  const batch = example(references);
  batch.config = defaultHplcConfig([
    { id: "h", name: "benzhydrol", role: "product" }, { id: "k", name: "benzophenone", role: "substrate" },
    { id: "p", name: "benzopinacole", role: "product" },
  ]);
  batch.reports = [{ id: "row", fileID: "source", path: "325B-A-1.pdf", sampleName: "329B-A-1", format: "external-standard", mismatched: true, peaks: [] }];
  batch.analysis = {
    warnings: [
      { code: "name-mismatch", severity: "error", file: "325B-A-1.pdf", sample: "329B-A-1", reason: "", action: "" },
      { code: "missing-curve", severity: "warning", file: "325B-A-1.pdf", sample: "329B-A-1", reason: "", action: "" },
    ],
    results: [{
      id: "row", fileID: "source", path: "325B-A-1.pdf", sample: "329B-A-1", group: "329B-A", excluded: true, conversionPct: 97, remainingPct: 3,
      measurements: [
        { analyteID: "h", compound: "benzhydrol", role: "product", state: "matched", concentrationMgMl: .007, massMg: 1.4, yieldPct: 3.7 },
        { analyteID: "k", compound: "benzophenone", role: "substrate", state: "matched", concentrationMgMl: .004, massMg: .8 },
        { analyteID: "p", compound: "benzopinacole", role: "product", state: "matched", concentrationMgMl: .127, massMg: 25.3, yieldPct: 69 },
      ],
    }],
  };
  return batch;
}

describe("photoreaction statistics workbook layout", () => {
  it("keeps the A2 note and original subheadings, and puts conversion next to the remaining amount", () => {
    const template = findHplcStatisticsTemplate([photoTemplate])!;
    expect(template.batchNote).toBe("2025年底学生样品，2026年暑假才测");
    expect(template.notes).toMatch(/^二苯甲酮光反应的结果统计/);
    const table = hplcSampleStatistics([photoBatch([photoTemplate])]);
    expect(table.batchNote).toBe(template.batchNote);
    expect(table.compounds.map((group) => group.title)).toEqual(["二苯甲醇", "二苯甲酮", "四苯基乙二醇（即:苯嚬哪醇）"]);
    expect(table.compounds[1].headers).toEqual(["HPLC (mg/mL)", "折算为反应液里总质量", "剩余量（%）（或者设为conversion (%)）", "转化率 (%)"]);
    expect(table.rows[0].values.slice(0, 9)).toEqual(["329B-A-1", .007, 1.4, 3.7, .004, .8, 3, 97, .127]);
  });

  it("uses the built-in photoreaction layout without a template and separates file and report sample IDs", () => {
    const table = hplcSampleStatistics([photoBatch()]);
    expect(table.compounds.map((group) => group.title)).toEqual(["二苯甲醇", "二苯甲酮", "四苯基乙二醇（即:苯频哪醇）"]);
    expect(table.compounds[0].headers).toEqual(["HPLC (mg/mL)", "折算为反应液里总质量", "产率（%）"]);
    expect(table.compounds[1].headers).toEqual(["HPLC (mg/mL)", "折算为反应液里总质量", "剩余量（%）", "转化率 (%)"]);
    const row = table.rows[0].values;
    const column = (label: string) => row[table.headers.indexOf(label)];
    expect(column("报告原编号")).toBe("329B-A-1");
    expect(column("文件名编号")).toBe("325B-A-1");
    expect(column("样品状态")).toBe("编号待核对");
    expect(String(column("定量及质量提示"))).toContain("文件名编号 325B-A-1 ≠ 报告内 Sample Name 329B-A-1");
    expect(String(column("定量及质量提示"))).toContain("缺少标准曲线");
  });

  it("labels every analysis warning code used in the quantitation notes", () => {
    for (const code of ["missing-curve", "ambiguous-peak", "rt-outside", "rt-missing", "missing-dilution", "missing-volume",
      "missing-initial", "missing-mw", "missing-stoichiometry", "name-mismatch"]) expect(qualityLabels[code]).toBeTruthy();
  });
});
