import { defaultHeatmap, numericColumns, type HeatmapSettings } from "./math";
import { DEFAULT_HEATMAP_COLORS, type RGB } from "./heatmapSurface";
import type { NumericTable } from "./types";

export interface AnalysisSettings {
  tableIndex: number;
  mode: "curve" | "distribution" | "heatmap" | "diagnostics";
  x: number;
  ys: number[];
  lower: string;
  upper: string;
  kind: "line" | "scatter" | "bar";
  fit: boolean;
  histColumn: number;
  bins: number;
  density: boolean;
  heatmap: HeatmapSettings;
  palette: string;
  reversePalette: boolean;
  diagnosticMode: "overview" | "trend" | "correlation";
  customColors: [RGB, RGB, RGB];
}
export function defaultAnalysis(table?: NumericTable): AnalysisSettings {
  const columns = table ? numericColumns(table) : [0, 1];
  return {
    tableIndex: 0,
    mode: "curve",
    x: columns.length > 1 ? columns[0] : -1,
    ys: [columns.length > 1 ? columns[1] : columns[0]],
    lower: "",
    upper: "",
    kind: "line",
    fit: false,
    histColumn: columns.length > 1 ? columns[1] : columns[0],
    bins: 20,
    density: false,
    heatmap: {
      ...defaultHeatmap(),
      x: columns[0] ?? 0,
      y: columns[1] ?? 0,
      z: columns[2] ?? columns[1] ?? 0,
      aggregation: columns.length < 3 ? "count" : "mean",
    },
    palette: "viridis",
    reversePalette: false,
    diagnosticMode: "overview",
    customColors: DEFAULT_HEATMAP_COLORS,
  };
}
