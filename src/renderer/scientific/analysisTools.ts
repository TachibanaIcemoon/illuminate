import { defaultAnalysis, type AnalysisSettings } from "./analysisSettings";
import {
  analyzeTable,
  diagnostics,
  heatmap,
  histogram,
  optionalBound,
} from "./math";
import { heatmapStops, validateRGB } from "./heatmapSurface";
import {
  booleanValue,
  boundValue,
  enumValue,
  finiteNumber,
  knownKeys,
  type WorkspaceToolCall,
} from "../ai/toolContracts";
import type { NumericTable } from "./types";

export const ANALYSIS_TOOL_SPECIFICATION = `固定数据工作区工具（只操作当前绑定文件，列名可原样传入；数字列索引从0开始）：
inspect_data {}：读取当前表列名、单位、样例与参数。
select_table {index:number}：切换当前文件的工作表（从0开始）并实际分析。
analyze_data {x?:列名或索引,ys?:[列名或索引],lower?:number|string,upper?:number|string,kind?:line|scatter|bar,fit?:boolean}：实际计算选区统计/OLS并更新曲线；x=-1使用行号，最多6个Y列。
plot_distribution {column?:列名或索引,bins?:2..100,density?:boolean}：计算完整列分布并更新图。
plot_heatmap {x?,y?,z?,aggregation?:mean|count|probability,binsX?:2..160,binsY?:2..160,xLower?,xUpper?,yLower?,yUpper?,colorLower?,colorUpper?,rendering?:smooth|grid,smoothing?:0.3..2.5,palette?:blue|viridis|thermal|diverging|custom,reversePalette?:boolean,lowRGB?:[R,G,B],middleRGB?:[R,G,B],highRGB?:[R,G,B]}：实际计算分箱并更新热图，平滑仅用于显示。
diagnose_data {mode?:overview|trend|correlation,columns?:[列名或索引]}：完整数据诊断并切换诊断面板。
reset_analysis {}：恢复当前表默认参数并实际分析。
只有这些工具可执行；无任意文件访问、网络、代码执行或删除。每个修改工具成功后同时保留设置。`;

function column(
  table: NumericTable,
  value: unknown,
  name: string,
  allowRows = false,
): number {
  const at =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? table.columns.indexOf(value)
        : -2;
  if (typeof value === "string" && at < 0)
    throw new Error(`${name}列名不存在。`);
  if (
    !Number.isInteger(at) ||
    at < (allowRows ? -1 : 0) ||
    at >= table.columns.length
  )
    throw new Error(`${name}列不存在，请使用实际列名或索引。`);
  return at;
}
function columns(table: NumericTable, value: unknown): number[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6)
    throw new Error("请选择1–6个数值列。");
  const selected = value.map((item) => column(table, item, "Y"));
  if (new Set(selected).size !== selected.length)
    throw new Error("列选择不能重复。");
  return selected;
}
export function analysisSummary(
  table: NumericTable,
  settings: AnalysisSettings,
): string {
  if (settings.mode === "curve")
    return analyzeTable(
      table,
      settings.x,
      settings.ys,
      optionalBound(settings.lower),
      optionalBound(settings.upper),
    ).summary;
  if (settings.mode === "distribution") {
    const result = histogram(
      table,
      settings.histColumn,
      settings.bins,
      settings.density,
    );
    return `${result.column}：完整列n=${result.count}，缺失${result.missing}，${result.bins.length}个箱。\n${result.csv}`;
  }
  if (settings.mode === "heatmap") {
    const result = heatmap(table, settings.heatmap);
    heatmapStops(
      settings.palette,
      settings.customColors,
      settings.reversePalette,
    );
    return `${result.valueLabel}：${result.settings.binsX}×${result.settings.binsY}，有效${result.usedRows}行，缺失${result.missingRows}行，范围外${result.outsideRows}行；显示=${result.settings.rendering}，σ=${result.settings.smoothing}。平滑不改变CSV分箱。\n${result.csv.slice(0, 12_000)}`;
  }
  return diagnostics(table, settings.ys, settings.diagnosticMode);
}
export function prepareAnalysisTool(
  tables: NumericTable[],
  current: AnalysisSettings,
  call: WorkspaceToolCall,
): {
  settings?: AnalysisSettings;
  text: string;
} {
  const args = call.arguments,
    table = tables[current.tableIndex] ?? tables[0];
  if (!table) throw new Error("当前文件没有可分析数据表。");
  if (call.tool === "inspect_data") {
    knownKeys(args, []);
    return {
      text: `${table.title}；${table.rows.length}行；列：${table.columns.join(" | ")}\n可切换表：${tables.map((item, i) => `${i}:${item.title}`).join("；")}\n参数：${JSON.stringify(current)}\n说明：${table.notes.join("\n")}\n前5行：${JSON.stringify(table.rows.slice(0, 5))}`,
    };
  }
  let next: AnalysisSettings = { ...current, heatmap: { ...current.heatmap } };
  let selectedTable = table;
  if (call.tool === "select_table") {
    knownKeys(args, ["index"]);
    const index = finiteNumber(args.index, "index");
    if (!Number.isInteger(index) || !tables[index])
      throw new Error("工作表索引不存在。");
    selectedTable = tables[index];
    next = { ...defaultAnalysis(selectedTable), tableIndex: index };
  } else if (call.tool === "analyze_data") {
    knownKeys(args, ["x", "ys", "lower", "upper", "kind", "fit"]);
    next.mode = "curve";
    if (args.x !== undefined) next.x = column(table, args.x, "X", true);
    if (args.ys !== undefined) next.ys = columns(table, args.ys);
    if (args.lower !== undefined) next.lower = boundValue(args.lower, "lower");
    if (args.upper !== undefined) next.upper = boundValue(args.upper, "upper");
    if (args.kind !== undefined)
      next.kind = enumValue(args.kind, ["line", "scatter", "bar"], "kind");
    if (args.fit !== undefined) next.fit = booleanValue(args.fit, "fit");
  } else if (call.tool === "plot_distribution") {
    knownKeys(args, ["column", "bins", "density"]);
    next.mode = "distribution";
    if (args.column !== undefined)
      next.histColumn = column(table, args.column, "分布");
    if (args.bins !== undefined) next.bins = finiteNumber(args.bins, "bins");
    if (args.density !== undefined)
      next.density = booleanValue(args.density, "density");
  } else if (call.tool === "plot_heatmap") {
    knownKeys(args, [
      "x",
      "y",
      "z",
      "aggregation",
      "binsX",
      "binsY",
      "xLower",
      "xUpper",
      "yLower",
      "yUpper",
      "colorLower",
      "colorUpper",
      "rendering",
      "smoothing",
      "palette",
      "reversePalette",
      "lowRGB",
      "middleRGB",
      "highRGB",
    ]);
    next.mode = "heatmap";
    for (const key of ["x", "y", "z"] as const)
      if (args[key] !== undefined)
        next.heatmap[key] = column(table, args[key], key);
    for (const key of ["binsX", "binsY", "smoothing"] as const)
      if (args[key] !== undefined)
        next.heatmap[key] = finiteNumber(args[key], key);
    for (const key of [
      "xLower",
      "xUpper",
      "yLower",
      "yUpper",
      "colorLower",
      "colorUpper",
    ] as const)
      if (args[key] !== undefined)
        next.heatmap[key] = boundValue(args[key], key);
    if (args.aggregation !== undefined)
      next.heatmap.aggregation = enumValue(
        args.aggregation,
        ["mean", "count", "probability"],
        "aggregation",
      );
    if (args.rendering !== undefined)
      next.heatmap.rendering = enumValue(
        args.rendering,
        ["smooth", "grid"],
        "rendering",
      );
    if (args.palette !== undefined)
      next.palette = enumValue(
        args.palette,
        ["blue", "viridis", "thermal", "diverging", "custom"],
        "palette",
      );
    if (args.reversePalette !== undefined)
      next.reversePalette = booleanValue(args.reversePalette, "reversePalette");
    next.customColors = [
      ...(next.customColors ?? defaultAnalysis().customColors),
    ];
    for (const [i, key] of ["lowRGB", "middleRGB", "highRGB"].entries()) {
      if (args[key] !== undefined) {
        next.customColors[i] = validateRGB(args[key]);
        next.palette = "custom";
      }
    }
  } else if (call.tool === "diagnose_data") {
    knownKeys(args, ["mode", "columns"]);
    next.mode = "diagnostics";
    if (args.mode !== undefined)
      next.diagnosticMode = enumValue(
        args.mode,
        ["overview", "trend", "correlation"],
        "mode",
      );
    if (args.columns !== undefined) next.ys = columns(table, args.columns);
  } else if (call.tool === "reset_analysis") {
    knownKeys(args, []);
    next = { ...defaultAnalysis(table), tableIndex: current.tableIndex };
  } else throw new Error(`未授权的数据工具：${call.tool}`);
  const text = analysisSummary(selectedTable, next);
  return { settings: next, text: `已实际计算：${call.tool}\n${text}` };
}
