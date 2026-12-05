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
