import type { NumericTable } from "../scientific/types";
import {
  defaultAnalysis,
  type AnalysisSettings,
} from "../scientific/analysisSettings";
import type { SpectralRecord } from "../spectroscopy/types";
import { listDocuments } from "../workbench/persistence";
import { argumentString, boundedJSON } from "./context";
import type { ResearchToolCall } from "./types";

function integer(
  call: ResearchToolCall,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const value = call.arguments[key];
  if (value === undefined) return fallback;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < minimum ||
    value > maximum
  )
    throw new Error(`${key} 须为${minimum}–${maximum}的整数。`);
  return value;
}

function bound(call: ResearchToolCall, key: string): number | undefined {
  const value = call.arguments[key];
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`${key} 必须是有限数值。`);
  return value;
}

/** Calls the very same full-data algorithms used by the scientific workspaces, never a language-model estimate. */
export async function executeScientificReadTool(
  call: ResearchToolCall,
  projectID: string,
): Promise<string> {
  if (call.tool === "analyze_spectrum") {
    const records = await listDocuments<SpectralRecord>("spectroscopy", projectID);
    const id = call.arguments.id === undefined ? undefined : argumentString(call, "id");
    if (id === undefined && records.length !== 1) {
      throw new Error(records.length ? "当前项目有多份谱图，请先在对话资料中绑定本次要分析的谱图。" : "当前项目还没有谱图，请先在谱图工作区导入。");
    }
    const record = id === undefined ? records[0] : records.find((item) => item.id === id);
    if (!record) throw new Error("当前项目中没有此谱图，先读取资源列表。");
    const spectrumIndex = integer(
      call,
      "spectrumIndex",
      record.spectrumIndex,
      0,
      record.spectra.length - 1,
    );
    const spectrum = record.spectra[spectrumIndex];
    if (!spectrum) throw new Error("谱图编号无效。");
    const [{ analyzeSpectrum, spectralSummary }, { settingsForSpectrum }] =
      await Promise.all([
        import("../spectroscopy/processing"),
        import("../spectroscopy/types"),
      ]);
    const settings = {
      ...settingsForSpectrum(spectrum),
      ...record.settings[spectrum.id],
    };
    // Only a requested integration range changes the calculation; all other saved settings are preserved.
    const lower = bound(call, "lower"),
      upper = bound(call, "upper");
    if (call.arguments.lower !== undefined)
      settings.integrationLower = lower === undefined ? "" : String(lower);
    if (call.arguments.upper !== undefined)
      settings.integrationUpper = upper === undefined ? "" : String(upper);
    const result = analyzeSpectrum(spectrum, settings);
    return `文件：${record.sourceName}\n谱图：${spectrum.title}\n格式/谱种标签：${spectrum.kind}（不自动证明化学归属）\n使用完整数值谱、本地算法，未写回处理设置。\n${spectralSummary(result)}`;
  }
  const id = argumentString(call, "id");
  if (call.tool !== "analyze_data") throw new Error("此科学计算工具尚未接入。");
  const record = (
    await listDocuments<{
      id: string;
      title: string;
      sourceName: string;
      tables: NumericTable[];
      settings?: AnalysisSettings;
    }>("analysis", projectID)
  ).find((item) => item.id === id);
  if (!record) throw new Error("当前项目中没有此数据表，先读取资源列表。");
  const tableIndex = integer(
    call,
    "tableIndex",
    record.settings?.tableIndex ?? 0,
    0,
    record.tables.length - 1,
  );
  const table = record.tables[tableIndex];
  if (!table) throw new Error("数据表编号无效。");
  const { analyzeTable, histogram, numericColumns, optionalBound } =
    await import("../scientific/math");
  const columns = numericColumns(table);
  if (!columns.length) throw new Error("此数据表没有可计算的数值列。");
  const defaults = defaultAnalysis(table);
  const settings =
    record.settings && tableIndex === record.settings.tableIndex
      ? { ...defaults, ...record.settings }
      : defaults;
  const x = integer(call, "x", settings.x, -1, table.columns.length - 1);
  const mode = call.arguments.mode ?? "statistics";
  if (mode === "distribution") {
    const column = integer(
      call,
      "column",
      settings.histColumn,
      0,
      table.columns.length - 1,
    );
    const bins = integer(call, "bins", settings.bins, 2, 100);
    if (
      call.arguments.density !== undefined &&
      typeof call.arguments.density !== "boolean"
    )
      throw new Error("density 必须为布尔值。");
    const density =
      call.arguments.density === undefined
        ? settings.density
        : (call.arguments.density as boolean);
    const distribution = histogram(table, column, bins, density);
    return `文件：${record.sourceName}\n数据表：${table.title}\n完整数据本地等宽分箱，未生成/修改图形或写回设置；末箱包含最大值。\n${boundedJSON(distribution)}`;
  }
  if (mode !== "statistics")
    throw new Error("mode 支持statistics或distribution。");
  const requested = call.arguments.ys;
  if (
    requested !== undefined &&
    (!Array.isArray(requested) ||
      !requested.length ||
      requested.length > 6 ||
      requested.some(
        (value) =>
          typeof value !== "number" ||
          !Number.isInteger(value) ||
          value < 0 ||
          value >= table.columns.length,
      ))
  )
    throw new Error("ys须为1–6个有效列下标（从0开始）。");
  const ys = requested === undefined ? settings.ys : (requested as number[]);
  const lower =
    call.arguments.lower === undefined
      ? optionalBound(settings.lower)
      : bound(call, "lower");
  const upper =
    call.arguments.upper === undefined
      ? optionalBound(settings.upper)
      : bound(call, "upper");
  const result = analyzeTable(table, x, ys, lower, upper);
  return `文件：${record.sourceName}\n数据表：${table.title}\n列下标从0开始；X=${x === -1 ? "行号" : table.columns[x]}；Y=${ys.map((column) => table.columns[column]).join("、")}\n使用完整数据进行本地统计/普通最小二乘，未写回设置、未生成新的图。缺失值逐列排除，标准差使用n−1；R²不代表因果关系。\n${result.summary}`;
}
