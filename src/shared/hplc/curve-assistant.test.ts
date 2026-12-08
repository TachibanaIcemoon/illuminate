import { describe, expect, it } from "vitest";
import {
  buildHplcDatasetDigest, buildLocalHplcCommentary, datasetFromHplcBatch, datasetFromTrendInput, extractHplcJsonObject,
  hplcCurveToCsv, hplcLinearFit, inferHplcSampleGroup, parseLocalHplcCurveQuery, resolveHplcCurve, suggestHplcCurvePrompts,
  validateAndNormalizeCurvePlan, type HplcCurveDataset,
} from "./curve-assistant.js";
import { defaultHplcConfig, type HplcBatch, type HplcResult } from "./types.js";

const analytes = [
  { id: "bh", name: "二苯甲醇", role: "product" as const },
  { id: "bp", name: "二苯甲酮", role: "substrate" as const },
  { id: "pin", name: "四苯基乙二醇（即:苯频哪醇）", role: "product" as const },
];

function result(sample: string, index: number, excluded = false): HplcResult {
  const conversion = 40 + index * 6;
  const benzhydrol = 10 + index * 2;
  const pinacol = 20 + index * 3.5;
  return {
    id: "r" + index, fileID: "f" + index, path: "2025/" + sample + ".pdf", sample, group: "", excluded,
    conversionPct: conversion, remainingPct: 100 - conversion,
    measurements: [
      { analyteID: "bh", compound: "二苯甲醇", role: "product", state: "matched", concentrationMgMl: 0.01 * index + 0.02, yieldPct: benzhydrol, area: 200 + index * 10 },
      { analyteID: "bp", compound: "二苯甲酮", role: "substrate", state: "matched", concentrationMgMl: 0.18 - 0.01 * index, area: 1800 - index * 50 },
      { analyteID: "pin", compound: "四苯基乙二醇（即:苯频哪醇）", role: "product", state: "matched", concentrationMgMl: 0.05 + 0.005 * index, yieldPct: pinacol, area: 700 + index * 40 },
    ],
  };
}

const sampleNames = ["329A-A-1", "329A-A-2", "329A-A-3", "329A-B-1", "329A-B-2", "330A-A01", "330A-A02", "330A-A03"];

function batch(): HplcBatch {
  return {
    schema: 1, id: "b1", name: "2025 光反应", createdAt: "", revision: 0, files: [], reports: [], curves: [], references: [],
    importWarnings: [], audit: [], config: defaultHplcConfig(analytes),
    analysis: { warnings: [], results: sampleNames.map((name, index) => result(name, index, index === 7)) },
  };
}

const dataset = datasetFromHplcBatch(batch());
const keys = (spec: { series: { metric: string; compound?: string }[] }) => spec.series.map((item) => item.metric + ":" + (item.compound ?? "-"));

describe("curve dataset", () => {
  it("builds compounds, roles and inferred groups from a batch", () => {
    expect(dataset.compounds.map((item) => item.key).sort()).toEqual(["benzhydrol", "benzophenone", "benzopinacole"]);
    expect(dataset.compounds.find((item) => item.key === "benzophenone")?.role).toBe("substrate");
    expect(dataset.samples[0]).toMatchObject({ label: "329A-A-1", file: "329A-A-1.pdf", inferredGroup: "329A-A" });
    expect(dataset.samples[7].excluded).toBe(true);
    expect(dataset.groups.map((item) => item.name)).toEqual(["329A-A", "329A-B", "330A-A"]);
    expect(inferHplcSampleGroup("325B-A02.pdf")).toBe("325B-A");
    expect(inferHplcSampleGroup("329A01")).toBe("329A");
  });

  it("builds a compact digest with verified statistics and no invented values", () => {
    const digest = buildHplcDatasetDigest(dataset);
    expect(digest.length).toBeLessThanOrEqual(8_000);
    const parsed = JSON.parse(digest);
    expect(parsed.samples).toBe(8);
    expect(parsed.excluded).toBe(1);
    const yieldMetric = parsed.metrics.find((item: { metric: string }) => item.metric === "yieldPct");
    const benzhydrol = yieldMetric.series.find((item: { compound: string }) => item.compound === "benzhydrol");
    expect(benzhydrol).toMatchObject({ n: 7, min: 10, max: 22 });
    expect(digest).toContain("329A-A");
  });

  it("maps workbook headings to canonical metrics", () => {
    const workbook = datasetFromTrendInput({
      id: "wb", title: "光反应结果统计", sourceKind: "workbook",
      samples: [{ id: "4", label: "325B-A-1.pdf", path: "325B-A-1.pdf" }, { id: "5", label: "325B-A-2.pdf", path: "325B-A-2.pdf" }],
      indicators: [
        { id: "产率（%）:percentage", label: "产率（%）", digits: 2, percentage: true, series: [
          { id: "3", title: "二苯甲醇", values: [12, 15] }, { id: "9", title: "四苯基乙二醇（即:苯频哪醇）", values: [30, 33] }] },
        { id: "转化率（%）:percentage", label: "转化率（%）", digits: 2, percentage: true, series: [{ id: "7", title: "转化率（%）", values: [55, 60] }] },
      ],
    });
    expect(workbook.indicators.map((item) => item.metric)).toEqual(["yieldPct", "conversionPct"]);
    const spec = parseLocalHplcCurveQuery("苯频哪醇产率随文件变化", workbook);
    expect(keys(spec)).toEqual(["yieldPct:benzopinacole"]);
    expect(spec.xAxis).toBe("file");
    const resolved = resolveHplcCurve(workbook, { chartKind: "line", xAxis: "file", series: [{ metric: "conversionPct", compound: "二苯甲酮" }] });
    expect(resolved.series[0].values).toEqual([55, 60]);
  });
});

describe("local natural-language parser", () => {
  it("parses a single-compound yield curve against PDF numbers", () => {
    const spec = parseLocalHplcCurveQuery("生成二苯甲醇的产率随着各个pdf编号的曲线", dataset);
    expect(spec).toMatchObject({ chartKind: "line", xAxis: "file" });
    expect(keys(spec)).toEqual(["yieldPct:benzhydrol"]);
  });

  it("parses a three-series cross-percentage overlay", () => {
    const spec = parseLocalHplcCurveQuery("对比二苯甲醇和苯频哪醇的产率以及二苯甲酮转化率随样品编号变化曲线", dataset);
    expect(spec).toMatchObject({ chartKind: "line", xAxis: "sample" });
    expect(keys(spec)).toEqual(["yieldPct:benzhydrol", "yieldPct:benzopinacole", "conversionPct:benzophenone"]);
    const resolved = resolveHplcCurve(dataset, spec);
    expect(resolved.series).toHaveLength(3);
    expect(resolved.percentage).toBe(true);
    expect(resolved.mixedUnits).toBe(false);
    expect(resolved.yLabel).toBe("百分比 (%)");
  });

  it("parses grouped bar comparisons", () => {
    const spec = parseLocalHplcCurveQuery("对比329A和330A组四苯基乙二醇产率柱状图", dataset);
    expect(spec).toMatchObject({ chartKind: "bar", xAxis: "group", groups: ["329A", "330A"] });
    expect(keys(spec)).toEqual(["yieldPct:benzopinacole"]);
  });

  it("parses scatter correlation with trendline", () => {
    const spec = parseLocalHplcCurveQuery("绘制底物转化率与苯频哪醇产率的散点相关性图", dataset);
    expect(spec).toMatchObject({ chartKind: "scatter", showTrendline: true });
    expect(keys(spec)).toEqual(["conversionPct:benzophenone", "yieldPct:benzopinacole"]);
  });

  it("honours includeExcluded and concentration units", () => {
    const spec = parseLocalHplcCurveQuery("查看所有样品二苯甲酮HPLC浓度(mg/mL)随PDF文件的变化并包含异常排除样品", dataset);
    expect(spec).toMatchObject({ xAxis: "file", includeExcluded: true });
    expect(keys(spec)).toEqual(["concentrationMgMl:benzophenone"]);
    expect(resolveHplcCurve(dataset, spec).categories).toHaveLength(8);
    expect(resolveHplcCurve(dataset, { ...spec, includeExcluded: false }).categories).toHaveLength(7);
  });

  it("parses English prompts", () => {
    const spec = parseLocalHplcCurveQuery("Plot benzhydrol and benzopinacol yield vs sample with trend line", dataset);
    expect(keys(spec)).toEqual(["yieldPct:benzhydrol", "yieldPct:benzopinacole"]);
    expect(spec.showTrendline).toBe(true);
    const scatter = parseLocalHplcCurveQuery("scatter of conversion versus benzopinacole yield", dataset);
    expect(scatter.chartKind).toBe("scatter");
    expect(keys(scatter)).toEqual(["conversionPct:benzophenone", "yieldPct:benzopinacole"]);
  });

  it("handles metric-first phrasing and mixed metrics per compound", () => {
    expect(keys(parseLocalHplcCurveQuery("产率：二苯甲醇和苯频哪醇", dataset))).toEqual(["yieldPct:benzhydrol", "yieldPct:benzopinacole"]);
    expect(keys(parseLocalHplcCurveQuery("二苯甲醇产率和二苯甲酮浓度", dataset))).toEqual(["yieldPct:benzhydrol", "concentrationMgMl:benzophenone"]);
    expect(keys(parseLocalHplcCurveQuery("各产物的产率按组比较", dataset))).toEqual(["yieldPct:benzhydrol", "yieldPct:benzopinacole"]);
  });

  it("defaults sensibly for compound-only or vague prompts", () => {
    expect(keys(parseLocalHplcCurveQuery("频哪醇", dataset))).toEqual(["yieldPct:benzopinacole"]);
    expect(keys(parseLocalHplcCurveQuery("二苯甲酮的变化", dataset))).toEqual(["conversionPct:benzophenone"]);
    const vague = parseLocalHplcCurveQuery("画个图", dataset);
    expect(vague.series.length).toBeGreaterThan(0);
    expect(vague.series.every((item) => item.metric === "yieldPct")).toBe(true);
  });

  it("filters samples by group in line charts and by quoted query", () => {
    const spec = parseLocalHplcCurveQuery("330A-A组二苯甲醇峰面积曲线", dataset);
    expect(spec).toMatchObject({ xAxis: "sample", groups: ["330A-A"] });
    expect(keys(spec)).toEqual(["area:benzhydrol"]);
    expect(resolveHplcCurve(dataset, spec).categories.map((item) => item.label)).toEqual(["330A-A01", "330A-A02"]);
    const quoted = parseLocalHplcCurveQuery("样品 \"329A-B\" 的二苯甲醇产率", dataset);
    expect(resolveHplcCurve(dataset, quoted).categories.map((item) => item.label)).toEqual(["329A-B-1", "329A-B-2"]);
  });
});

describe("curve resolution", () => {
  it("aggregates group means ± SD for bar charts", () => {
    const resolved = resolveHplcCurve(dataset, { chartKind: "bar", xAxis: "group", groups: ["329A", "330A"], series: [{ metric: "yieldPct", compound: "benzopinacole" }] });
    expect(resolved.categories.map((item) => [item.label, item.count])).toEqual([["329A", 5], ["330A", 2]]);
    const pinacol = [0, 1, 2, 3, 4].map((index) => 20 + index * 3.5);
    expect(resolved.series[0].values[0]).toBeCloseTo(pinacol.reduce((a, b) => a + b) / 5);
    expect(resolved.series[0].sd?.[0]).toBeCloseTo(5.5340, 3);
    expect(resolved.series[0].values[1]).toBeCloseTo((20 + 5 * 3.5 + 20 + 6 * 3.5) / 2);
    expect(resolved.series[0].counts).toEqual([5, 2]);
    const commentary = buildLocalHplcCommentary(resolved);
    expect(commentary.findings.join("\n")).toContain("组均值最高为 330A");
  });

  it("computes scatter pairs and linear fit R²", () => {
    const resolved = resolveHplcCurve(dataset, parseLocalHplcCurveQuery("绘制底物转化率与苯频哪醇产率的散点相关性图", dataset));
    expect(resolved.chartKind).toBe("scatter");
    expect(resolved.scatter?.points).toHaveLength(7);
    expect(resolved.scatter?.fit?.r2).toBeCloseTo(1, 6);
    expect(resolved.scatter?.fit?.slope).toBeCloseTo(3.5 / 6, 6);
    expect(buildLocalHplcCommentary(resolved).headline).toContain("强正相关");
  });

  it("flags percentage anomalies and computes verified stats", () => {
    const custom = datasetFromHplcBatch({
      ...batch(),
      analysis: { warnings: [], results: sampleNames.slice(0, 6).map((name, index) => {
        const item = result(name, index);
        if (index === 2) item.measurements[0].yieldPct = 127.4;
        return item;
      }) },
    });
    const resolved = resolveHplcCurve(custom, { chartKind: "line", xAxis: "sample", series: [{ metric: "yieldPct", compound: "二苯甲醇" }], showTrendline: true });
    expect(resolved.series[0].stats).toMatchObject({ n: 6, max: 127.4, maxLabel: "329A-A-3", anomalies: 1 });
    expect(resolved.series[0].trend).toBeDefined();
    const commentary = buildLocalHplcCommentary(resolved);
    expect(commentary.source).toBe("local");
    expect(commentary.anomalies[0]).toContain("329A-A-3");
    expect(commentary.limitations.join("")).toContain("> 100%");
  });

  it("exports CSV for sample and group axes", () => {
    const sample = hplcCurveToCsv(resolveHplcCurve(dataset, { chartKind: "line", xAxis: "file", series: [{ metric: "yieldPct", compound: "benzhydrol" }] }));
    expect(sample.split("\r\n")[0]).toBe("文件,实验组,来源文件,二苯甲醇 产率 (%)");
    expect(sample.split("\r\n")[1]).toBe("329A-A-1.pdf,329A-A,2025/329A-A-1.pdf,10");
    const grouped = hplcCurveToCsv(resolveHplcCurve(dataset, { chartKind: "bar", xAxis: "group", series: [{ metric: "conversionPct" }] }));
    expect(grouped.split("\r\n")[0]).toBe("实验组,二苯甲酮 转化率 (%) 均值,二苯甲酮 转化率 (%) SD,二苯甲酮 转化率 (%) n");
  });

  it("linear fit handles degenerate input", () => {
    expect(hplcLinearFit([{ x: 1, y: 2 }])).toBeUndefined();
    expect(hplcLinearFit([{ x: 1, y: 2 }, { x: 1, y: 3 }])).toBeUndefined();
    expect(hplcLinearFit([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])).toMatchObject({ slope: 2, intercept: 1, r2: 1 });
  });

  it("suggests dataset-specific prompts", () => {
    const prompts = suggestHplcCurvePrompts(dataset);
    expect(prompts).toHaveLength(5);
    expect(prompts[0]).toContain("二苯甲醇");
    for (const prompt of prompts) expect(resolveHplcCurve(dataset, parseLocalHplcCurveQuery(prompt, dataset)).series.length).toBeGreaterThan(0);
  });
});

describe("AI plan validation", () => {
  it("accepts fenced JSON with fuzzy metric and compound aliases", () => {
    const raw = "好的，以下是方案：\n```json\n{\"spec\":{\"title\":\"产率对比\",\"chartKind\":\"折线图\",\"xAxis\":\"PDF文件\",\"series\":[{\"metric\":\"yield\",\"compound\":\"苯频哪醇\"},{\"metric\":\"产率 (%)\",\"compound\":\"Benzhydrol\"},{\"metric\":\"conversion\",\"compound\":\"底物\"}]},\"commentary\":{\"headline\":\"苯频哪醇产率更高\",\"findings\":[\"a\",\"b\"],\"anomalies\":[],\"limitations\":\"样本少\"}}\n```";
    const { spec, commentary } = validateAndNormalizeCurvePlan(raw, dataset);
    expect(spec).toMatchObject({ chartKind: "line", xAxis: "file", title: "产率对比" });
    expect(keys(spec)).toEqual(["yieldPct:benzopinacole", "yieldPct:benzhydrol", "conversionPct:benzophenone"]);
    expect(commentary).toEqual({ headline: "苯频哪醇产率更高", findings: ["a", "b"], anomalies: [], limitations: ["样本少"] });
  });

  it("recovers from DSML wrappers, trailing commas and flat shapes", () => {
    const raw = "<｜DSML｜function_calls>思考…{\"chartKind\":\"bar\",\"xAxis\":\"group\",\"groups\":[\"329a\",\"999Z\"],\"series\":[{\"metric\":\"yieldPct\",\"compound\":\"四苯基乙二醇\"},],\"headline\":\"组间对比\",}</｜DSML｜function_calls>";
    const { spec, commentary } = validateAndNormalizeCurvePlan(raw, dataset);
    expect(spec).toMatchObject({ chartKind: "bar", xAxis: "group", groups: ["329A"] });
    expect(keys(spec)).toEqual(["yieldPct:benzopinacole"]);
    expect(commentary.headline).toBe("组间对比");
  });

  it("drops hallucinated metrics/compounds and downgrades invalid scatter", () => {
    const raw = JSON.stringify({ spec: { chartKind: "scatter", xAxis: "sample", series: [{ metric: "enantiomeric excess" }, { metric: "yieldPct", compound: "二苯甲醇" }, { metric: "selectivityPct", compound: "二苯甲醇" }] } });
    const { spec } = validateAndNormalizeCurvePlan(raw, dataset);
    expect(spec.chartKind).toBe("line");
    expect(keys(spec)).toEqual(["yieldPct:benzhydrol"]);
  });

  it("throws on unusable output so callers can fall back locally", () => {
    expect(() => validateAndNormalizeCurvePlan("抱歉，我无法完成。", dataset)).toThrow(/JSON/u);
    expect(() => validateAndNormalizeCurvePlan("{\"series\":[{\"metric\":\"ee\"}]}", dataset)).toThrow();
    expect(extractHplcJsonObject("x {\"a\": \"}{\"} y")).toEqual({ a: "}{" });
  });

  it("returns an empty-safe resolution for empty datasets", () => {
    const empty: HplcCurveDataset = { id: "e", title: "空", sourceKind: "batch", samples: [], indicators: [], compounds: [], groups: [] };
    const spec = parseLocalHplcCurveQuery("二苯甲醇产率", empty);
    const resolved = resolveHplcCurve(empty, spec);
    expect(resolved.series).toHaveLength(0);
    expect(buildLocalHplcCommentary(resolved).headline).toContain("没有");
  });
});
