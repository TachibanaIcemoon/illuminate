import {agentKernel} from "../../core/agents/runtime/kernel";
import { describe, expect, it, vi } from "vitest";
import { defaultAnalysis } from "./analysisSettings";
import { prepareAnalysisTool } from "./analysisTools";
import {
  gradientColor,
  heatmapPixels,
  heatmapStops,
  makeHeatmapSurface,
  validateRGB,
} from "./heatmapSurface";
import { defaultHeatmap, heatmap, sampled } from "./math";
import { runWorkspaceConversation } from "./workspaceTools";
import { analyzeSpectrum } from "../spectroscopy/processing";
import { calculateSpectrum } from "../spectroscopy/calculateSpectrum";
import {
  mergeSpectralSettings,
  prepareSpectralTool,
} from "../spectroscopy/assistantTools";
import { defaultSettings, type Spectrum } from "../spectroscopy/types";
import type { NumericTable } from "./types";

const table: NumericTable = {
  id: "data",
  title: "experiment",
  format: "CSV",
  columns: ["time (s)", "signal (mV)", "y"],
  rows: [
    [0, 1, 0],
    [1, 3, 1],
    [2, 5, 0],
    [3, 7, 1],
  ],
  notes: [],
};
describe("heatmap display preserves scientific bins", () => {
  it("ports weighted Gaussian smoothing and leaves far empty regions transparent", () => {
    const data = {
      ...table,
      columns: ["x", "y", "z"],
      rows: [
        [0, 0, 5],
        [19, 19, 5],
      ],
    };
    const result = heatmap(data, {
      ...defaultHeatmap(),
      binsX: 20,
      binsY: 20,
      xLower: "0",
      xUpper: "20",
      yLower: "0",
      yUpper: "20",
    });
    const csv = result.csv,
      surface = makeHeatmapSurface(result);
    for (let i = 0; i < surface.values.length; i++) {
      if (surface.coverage[i] > 1e-12)
        expect(surface.values[i]).toBeCloseTo(5, 12);
    }
    expect(surface.coverage[10 * 20 + 10]).toBe(0);
    const pixels = heatmapPixels(
      surface,
      [0, 10],
      heatmapStops("viridis"),
      100,
    );
    expect(pixels[(50 * 100 + 50) * 4 + 3]).toBe(0);
    expect(result.csv).toBe(csv);
    expect(result.cells.map((cell) => cell.value)).toEqual([5, 5]);
  });
  it("supports the original palettes, reverse and validated custom RGB", () => {
    const custom: [number, number, number][] = [
      [10, 20, 30],
      [120, 130, 140],
      [240, 250, 255],
    ];
    expect(gradientColor(heatmapStops("custom", custom), 0)).toEqual(custom[0]);
    expect(gradientColor(heatmapStops("custom", custom), 0.5)).toEqual(
      custom[1],
    );
    expect(gradientColor(heatmapStops("custom", custom, true), 0)).toEqual(
      custom[2],
    );
    expect(heatmapStops("viridis")).toHaveLength(5);
    expect(() => validateRGB([256, 0, 0])).toThrow();
    expect(() => validateRGB([true, 0, 0])).toThrow();
  });
  it("does not create reversed sample order when a bucket crosses a segment boundary", () => {
    const points = Array.from({ length: 200 }, (_, x) => ({
      x,
      y: x === 120 ? 99 : x === 80 ? -99 : 0,
      segment: x < 100 ? 0 : 1,
    }));
    const result = sampled(points, 6);
    expect(result.every((point, i) => !i || point.x >= result[i - 1].x)).toBe(
      true,
    );
    expect(result.some((point) => point.x === 99)).toBe(true);
    expect(result.some((point) => point.x === 100)).toBe(true);
  });
});

describe("workspace assistant actions execute fixed numerical tools", () => {
  it("changes actual scatter/fit/distribution/heatmap settings and reports computed values", () => {
    const initial = defaultAnalysis(table);
    const scatter = prepareAnalysisTool([table], initial, {
      tool: "analyze_data",
      arguments: {
        x: "time (s)",
        ys: ["signal (mV)"],
        kind: "scatter",
        fit: true,
      },
    });
    expect(scatter.settings?.kind).toBe("scatter");
    expect(scatter.settings?.fit).toBe(true);
    expect(scatter.text).toContain("OLS斜率2");
    const distribution = prepareAnalysisTool([table], initial, {
      tool: "plot_distribution",
      arguments: { column: "signal (mV)", bins: 3, density: true },
    });
    expect(distribution.settings?.mode).toBe("distribution");
    expect(distribution.text).toContain("n=4");
    const map = prepareAnalysisTool([table], initial, {
      tool: "plot_heatmap",
      arguments: {
        x: 0,
        y: 2,
        z: 1,
        binsX: 3,
        binsY: 2,
        rendering: "smooth",
        smoothing: 1.5,
        lowRGB: [0, 10, 20],
        highRGB: [240, 250, 255],
      },
    });
    expect(map.settings?.palette).toBe("custom");
    expect(map.settings?.heatmap.smoothing).toBe(1.5);
    expect(map.text).toContain("有效4行");
    expect(() =>
      prepareAnalysisTool([table], initial, {
        tool: "analyze_data",
        arguments: { x: "invented" },
      }),
    ).toThrow();
    expect(() =>
      prepareAnalysisTool([table], initial, {
        tool: "execute_code",
        arguments: {},
      }),
    ).toThrow("未授权");
  });
  it("strictly merges spectral parameters and executes true normalization", () => {
    const settings = mergeSpectralSettings(defaultSettings(), {
      normalization: "maximum",
      smoothing: 3,
      colorRGB: [30, 120, 240],
    });
    expect(settings.color).toBe("#1e78f0");
    const spectrum: Spectrum = {
      id: "s",
      title: "measured",
      kind: "generic",
      xLabel: "x",
      yLabel: "y",
      sticks: false,
      metadata: {},
      notes: [],
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1000 },
        { x: 2, y: 0 },
      ],
    };
    const output = analyzeSpectrum(spectrum, { ...settings, smoothing: 1 });
    expect(output.processed[1].y).toBe(1);
    expect(output.normalizationDivisor).toBe(1000);
    expect(output.raw[1].y).toBe(1000);
    expect(() =>
      mergeSpectralSettings(defaultSettings(), {
        baseline: "run arbitrary code",
      }),
    ).toThrow();
    expect(() =>
      mergeSpectralSettings(defaultSettings(), { smoothing: true }),
    ).toThrow();
    expect(() =>
      prepareSpectralTool(defaultSettings(), {
        tool: "delete_spectrum",
        arguments: {},
      }),
    ).toThrow("未授权");
    expect(
      prepareSpectralTool(defaultSettings(), {
        tool: "compare_spectra",
        arguments: { ids: ["a", "b", "c", "d", "e", "f"], limit: 6 },
      }).kind,
    ).toBe("compare");
  });
  it("runs a bounded AI tool exchange and commits only a validated numerical action", async () => {
    let settings = defaultAnalysis(table);
    const generate = vi
      .fn()
      .mockResolvedValueOnce(
        '{"tool":"analyze_data","arguments":{"x":"time (s)","ys":["signal (mV)"],"kind":"scatter","fit":true}}',
      )
      .mockResolvedValueOnce('{"answer":"已根据实际结果更新散点与OLS拟合。"}');
    const results: unknown[] = [];
    const answer = await runWorkspaceConversation({
      ai: { generate, cancel: vi.fn() },
      projectID:"journal-spectral",context: () => "真实x/y数据",
      messages: [{ role: "user", content: "画散点并拟合" }],
      signal: new AbortController().signal,
      tools: {
        specification: "analyze_data",
        execute: async (call) => {
          const prepared = prepareAnalysisTool([table], settings, call);
          if (prepared.settings) settings = prepared.settings;
          return prepared.text;
        },
      },
      onResult: (result) => results.push(result),
      onStatus: () => {},
    });
    expect(settings.kind).toBe("scatter");
    expect(settings.fit).toBe(true);
    expect(results).toMatchObject([{ tool: "analyze_data", ok: true }]);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(answer).toContain("实际结果");
    const trace=agentKernel.list("journal-spectral")[0];
    expect(trace.state).toMatchObject({status:"complete",path:"workspace",requests:2,actions:1});
    expect(JSON.stringify(trace)).not.toContain("真实x/y数据");
    expect(generate.mock.calls[1][1].at(-1).content).toContain("OLS斜率2");
  });
  it("cancels waiting AI and pending spectrum computation without later tool commits", async () => {
    const controller = new AbortController(),
      execute = vi.fn();
    const work = runWorkspaceConversation({
      ai: { generate: () => new Promise(() => {}), cancel: vi.fn() },
      context: () => "data",
      messages: [],
      signal: controller.signal,
      tools: { specification: "none", execute },
      onResult: () => {},
      onStatus: () => {},
    });
    controller.abort();
    await expect(work).rejects.toMatchObject({ name: "AbortError" });
    expect(execute).not.toHaveBeenCalled();
    const signal = new AbortController();
    const spectrum: Spectrum = {
      id: "s",
      title: "signal",
      kind: "generic",
      xLabel: "x",
      yLabel: "y",
      sticks: false,
      metadata: {},
      notes: [],
      points: [{ x: 0, y: 1 }],
    };
    const calculation = calculateSpectrum(
      spectrum,
      defaultSettings(),
      signal.signal,
    );
    signal.abort();
    await expect(calculation).rejects.toMatchObject({ name: "AbortError" });
  });
});
