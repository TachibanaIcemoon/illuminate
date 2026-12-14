import {
  buildHplcDatasetDigest,
  buildLocalHplcCommentary,
  datasetFromHplcBatch,
  parseLocalHplcCurveQuery,
  resolveHplcCurve,
  suggestHplcCurvePrompts,
  type HplcCurveCommentary,
  type HplcCurveDataset,
  type HplcCurveSeriesSpec,
  type HplcCurveSpec,
} from "../../shared/hplc/curve-assistant";
import {
  HPLC_SINGLE_LIMIT,
  type HplcAPI,
  type HplcUpload,
} from "../../shared/hplc/ipc";
import {
  hplcSampleStatistics,
  hplcStatisticsAnomaly,
  resolveHplcStatisticsPreset,
} from "../../shared/hplc/statistics";
import {
  HPLC_LOCAL_BATCH_ROUTE,
  type HplcStatisticsSettings,
} from "../../shared/hplc/statistics-layout";
import type { HplcBatch, HplcBatchSummary } from "../../shared/hplc/types";
import { isLocalWorkbookHost } from "../../shared/hplc/workbook-source";
import type { IlluminateAPI } from "../../shared/ipc";
import type { ProjectFilesAPI } from "../../shared/projectFiles";
import { isHplcCandidateFileName } from "../hplc/dropFiles";
import { generateHplcCurveFromPrompt, readHplcSessionAIConfig } from "../hplc/hplcAIClient";
import { argumentString, boundedJSON, summarizeHplcBatch } from "./context";
import type {
  ResearchConversation,
  ResearchHplcBatchResult,
  ResearchToolCall,
} from "./types";

export interface HplcClientSubset {
  list(): Promise<HplcBatchSummary[]>;
  get(id: string): Promise<HplcBatch>;
  drop(files: HplcUpload[]): Promise<HplcBatch>;
  statisticsSettings?(id: string): Promise<HplcStatisticsSettings>;
}

async function localWebHplcRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(HPLC_LOCAL_BATCH_ROUTE + path, {
    cache: "no-store",
    ...init,
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("本机 HPLC 批次服务尚未连接。");
  }
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.error || "本机 HPLC 操作未完成。");
  }
  return payload as T;
}

export function resolveHplcClient(
  explicit?: Partial<HplcAPI>,
): HplcClientSubset | undefined {
  const desktop =
    explicit ??
    (typeof window !== "undefined" ? window.illuminate?.hplc : undefined);
  if (desktop?.get && desktop?.list && desktop?.drop) {
    return desktop as HplcClientSubset;
  }
  if (
    typeof window !== "undefined" &&
    isLocalWorkbookHost(window.location.hostname)
  ) {
    return {
      list: () => localWebHplcRequest<HplcBatchSummary[]>("/batches"),
      get: (id) =>
        localWebHplcRequest<HplcBatch>("/batches/" + encodeURIComponent(id)),
      statisticsSettings: (id) =>
        localWebHplcRequest<HplcStatisticsSettings>(
          "/batches/" + encodeURIComponent(id) + "/statistics",
        ),
      drop: async (uploads) => {
        const form = new FormData();
        for (const item of uploads) {
          const filename = item.path.split(/[/\\]/).pop() || item.path;
          form.append("files", new Blob([item.bytes as BlobPart]), filename);
        }
        return localWebHplcRequest<HplcBatch>("/imports", {
          method: "POST",
          body: form,
        });
      },
    };
  }
  return undefined;
}

export function computeHplcBatchStats(batch: HplcBatch): {
  sampleCount: number;
  quantifiedCount: number;
  anomalyCount: number;
  mismatchedCount: number;
} {
  const table = hplcSampleStatistics([batch]);
  const noteColumn = table.headers.indexOf("定量及质量提示");
  const sampleCount = batch.analysis.results.length || batch.reports.length;
  const quantifiedCount = batch.analysis.results.filter(
    (sample) =>
      !sample.excluded &&
      sample.measurements.some(
        (item) =>
          item.state === "matched" &&
          (item.concentrationMgMl !== undefined ||
            item.yieldPct !== undefined ||
            item.amountMmol !== undefined),
      ),
  ).length;
  const anomalyRows = table.rows.filter((row) => {
    if (row.sample.excluded) return true;
    if (noteColumn >= 0 && Boolean(row.values[noteColumn])) return true;
    return row.values.some(
      (value, index) =>
        typeof value === "number" &&
        hplcStatisticsAnomaly(value, table.formats[index]?.percentage),
    );
  }).length;
  const mismatchedCount = batch.reports.filter((report) => report.mismatched).length;
  return {
    sampleCount,
    quantifiedCount,
    anomalyCount: Math.max(anomalyRows, mismatchedCount),
    mismatchedCount,
  };
}

const CURVE_INTENT_PATTERN =
  /曲线|折线|柱状|柱形|散点|相关|趋势|对比|变化|随.*编号|随.*文件|按组|实验组|产率|收率|转化率|剩余量|浓度|峰面积|保留时间|plot|chart|curve|trend|scatter|bar|yield|conversion/iu;

export function selectHplcCurvePrompt(
  dataset: HplcCurveDataset,
  userText?: string,
): string {
  const cleaned = (userText ?? "")
    .replace(/^\/\S+\s*/u, "")
    .trim();
  if (cleaned && CURVE_INTENT_PATTERN.test(cleaned)) {
    return cleaned;
  }
  const suggestions = suggestHplcCurvePrompts(dataset);
  return suggestions[0] ?? "生成主要指标随样品编号变化的曲线";
}

export function formatHplcBatchAssistantMarkdown(
  batch: HplcBatch,
  stats: ReturnType<typeof computeHplcBatchStats>,
  commentary?: HplcCurveCommentary,
  fallbackReason?: string,
): string {
  const lines: string[] = [
    `已完成 HPLC 批次 **${batch.name}** 的自动解包、峰匹配与定量汇总：`,
    "",
    `- **样品与报告**：共解析 **${batch.reports.length}** 份色谱报告（**${stats.sampleCount}** 个样品，其中 **${stats.quantifiedCount}** 个已完成定量${stats.anomalyCount > 0 ? `，**${stats.anomalyCount}** 个含质量/复核提示` : ""}）。`,
  ];
  if (batch.curves.length > 0) {
    const curveSummary = batch.curves
      .slice(0, 6)
      .map(
        (curve) =>
          `${curve.compound}${curve.retentionMin !== undefined ? ` (RT ${curve.retentionMin.toFixed(3)} min)` : ""}`,
      )
      .join("、");
    lines.push(`- **校准曲线**：已加载 ${batch.curves.length} 条标准曲线（${curveSummary}）。`);
  }
  const reaction = batch.config.reaction;
  if (reaction.initialMmol !== undefined || reaction.volumeMl !== undefined || reaction.conditionNotes) {
    const details = [
      reaction.initialMassMg !== undefined ? `初始质量 ${reaction.initialMassMg} mg` : "",
      reaction.initialMmol !== undefined ? `投料量 ${reaction.initialMmol} mmol` : "",
      reaction.volumeMl !== undefined ? `反应体积 ${reaction.volumeMl} mL` : "",
      reaction.sampleVolumeUl && reaction.solventVolumeUl
        ? `稀释 ${reaction.sampleVolumeUl} μL + ${reaction.solventVolumeUl} μL`
        : reaction.dilutionFactor
          ? `稀释倍数 ×${reaction.dilutionFactor}`
          : "",
    ].filter(Boolean);
    if (details.length > 0) lines.push(`- **反应计量参数**：${details.join("，")}。`);
  }
  if (commentary) {
    lines.push("", `### 数据曲线结论（${commentary.source === "ai" ? `DeepSeek · ${commentary.model ?? "AI"}` : "本地统计核验"}）`, "");
    lines.push(`**${commentary.headline}**`);
    for (const finding of commentary.findings.slice(0, 4)) {
      lines.push(`- ${finding}`);
    }
    if (commentary.anomalies.length > 0) {
      lines.push(`- **异常点提示**：${commentary.anomalies.slice(0, 3).join("；")}`);
    }
    if (fallbackReason) {
      lines.push(`- *注：已使用本地确定性生图引擎（${fallbackReason}）。*`);
    }
  }
  return lines.join("\n");
}

export async function importAndAnalyzeHplcUploads(options: {
  uploads: HplcUpload[];
  localOnly?: boolean;
  prompt?: string;
  hplcAPI?: Partial<HplcAPI>;
  ai?: IlluminateAPI["ai"];
  modelLabel?: string;
  signal: AbortSignal;
}): Promise<{
  batch: HplcBatch;
  batchResult: ResearchHplcBatchResult;
  markdown: string;
  receiptSummary: string;
}> {
  const { uploads, prompt, hplcAPI, ai, modelLabel, signal } = options;
  signal.throwIfAborted();
  const client = resolveHplcClient(hplcAPI);
  if (!client) {
    throw new Error("当前环境未连接 HPLC 批次解析服务，请在桌面版或本地服务中运行。");
  }
  const batch = await client.drop(uploads);
  signal.throwIfAborted();
  let preset;
  if (client.statisticsSettings) {
    try {
      const settings = await client.statisticsSettings(batch.id);
      preset = resolveHplcStatisticsPreset(batch, settings);
    } catch {
      /* Optional preset lookup */
    }
  }
  signal.throwIfAborted();
  const dataset = datasetFromHplcBatch(batch, preset);
  const stats = computeHplcBatchStats(batch);
  let spec: HplcCurveSpec | undefined;
  let commentary: HplcCurveCommentary | undefined;
  let fallbackReason: string | undefined;

  if (dataset.samples.length > 0 && dataset.indicators.length > 0) {
    const curvePrompt = selectHplcCurvePrompt(dataset, prompt);
    if (options.localOnly) {
      const local = resolveHplcCurve(dataset, parseLocalHplcCurveQuery(curvePrompt, dataset));
      spec = local.spec;
      commentary = buildLocalHplcCommentary(local);
    } else {
      const outcome = await generateHplcCurveFromPrompt({
        prompt: curvePrompt,
        dataset,
        desktopAI: ai,
        modelLabel,
        sessionWebConfig: typeof window !== "undefined" ? readHplcSessionAIConfig() : undefined,
        signal,
      });
      spec = outcome.resolved.spec;
      commentary = outcome.commentary;
      fallbackReason = outcome.fallbackReason;
    }
  }

  const batchResult: ResearchHplcBatchResult = {
    batchID: batch.id,
    batchName: batch.name,
    sampleCount: stats.sampleCount,
    quantifiedCount: stats.quantifiedCount,
    anomalyCount: stats.anomalyCount,
    ...(spec ? { spec } : {}),
    ...(commentary ? { commentary } : {}),
  };

  const markdown = formatHplcBatchAssistantMarkdown(
    batch,
    stats,
    commentary,
    fallbackReason,
  );
  const receiptSummary = boundedJSON({
    hplcBatchResult: batchResult,
    batchID: batch.id,
    batchName: batch.name,
    filesParsed: batch.files.length,
    reportsCount: batch.reports.length,
    ...stats,
    analytes: batch.config.analytes.map((item) => item.name),
  });

  return { batch, batchResult, markdown, receiptSummary };
}

export interface HplcToolExecutionContext {
  hplcAPI?: Partial<HplcAPI>;
  projectFiles?: ProjectFilesAPI;
  ai?: IlluminateAPI["ai"];
  modelLabel?: string;
  question?: string;
}

async function resolveTargetBatchID(
  call: ResearchToolCall,
  conversation: ResearchConversation,
  client: HplcClientSubset,
): Promise<string> {
  if (typeof call.arguments.id === "string" && call.arguments.id.trim()) {
    return argumentString(call, "id", 200);
  }
  if (conversation.context?.kind === "hplc" && conversation.context.sourceID) {
    return conversation.context.sourceID;
  }
  const batches = await client.list();
  if (!batches.length) {
    throw new Error("当前尚无已导入的 HPLC 批次。请先直接将 .rar/.zip/.pdf/.xlsx 拖入对话输入框。");
  }
  return batches[0].id;
}

export const hplcToolNames = [
  "list_hplc_batches",
  "read_hplc_batch",
  "import_hplc_archive",
  "plot_hplc_curve",
] as const;

export function isHplcToolName(tool: string): boolean {
  return (hplcToolNames as readonly string[]).includes(tool);
}

export async function executeHplcTool(
  call: ResearchToolCall,
  conversation: ResearchConversation,
  extra: HplcToolExecutionContext,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const client = resolveHplcClient(extra.hplcAPI);
  if (!client) {
    throw new Error("当前桌面环境未提供 HPLC 批次接口。");
  }

  if (call.tool === "list_hplc_batches") {
    const batches = await client.list();
    signal.throwIfAborted();
    return boundedJSON({
      count: batches.length,
      batches,
    });
  }

  if (call.tool === "read_hplc_batch") {
    const batchID = await resolveTargetBatchID(call, conversation, client);
    const batch = await client.get(batchID);
    signal.throwIfAborted();
    const dataset = datasetFromHplcBatch(batch);
    const group =
      typeof call.arguments.group === "string" ? call.arguments.group : undefined;
    const sampleQuery =
      typeof call.arguments.sampleQuery === "string"
        ? call.arguments.sampleQuery
        : undefined;
    const limit =
      typeof call.arguments.limit === "number" && Number.isFinite(call.arguments.limit)
        ? call.arguments.limit
        : 35;
    return (
      summarizeHplcBatch(batch, { group, sampleQuery, limit }) +
      "\n数据集统计摘要：\n" +
      buildHplcDatasetDigest(dataset)
    );
  }

  if (call.tool === "import_hplc_archive") {
    if (conversation.mode !== "workspace") {
      throw new Error("导入 HPLC 数据包需要「工作区内修改」权限模式，或直接将文件拖入对话输入框发送。");
    }
    if (!extra.projectFiles) {
      throw new Error("当前环境不支持读取项目目录文件；请直接将 .rar/.zip/.pdf/.xlsx 拖入对话输入框。");
    }
    const path = argumentString(call, "path", 1024);
    if (!isHplcCandidateFileName(path)) {
      throw new Error("仅支持导入 .rar、.zip、.7z、.pdf、.xlsx、.xls、.csv、.png 格式的 HPLC 文件。");
    }
    const file = await extra.projectFiles.read(conversation.projectID, path);
    signal.throwIfAborted();
    if (file.bytes.byteLength > HPLC_SINGLE_LIMIT) {
      throw new Error("文件超过单项 64 MiB 限制。");
    }
    const outcome = await importAndAnalyzeHplcUploads({
      uploads: [{ path: file.path, bytes: file.bytes }],
      prompt: extra.question,
      hplcAPI: extra.hplcAPI,
      ai: extra.ai,
      modelLabel: extra.modelLabel,
      signal,
    });
    return outcome.receiptSummary;
  }

  if (call.tool === "plot_hplc_curve") {
    const batchID = await resolveTargetBatchID(call, conversation, client);
    const batch = await client.get(batchID);
    signal.throwIfAborted();
    let preset;
    if (client.statisticsSettings) {
      try {
        const settings = await client.statisticsSettings(batch.id);
        preset = resolveHplcStatisticsPreset(batch, settings);
      } catch {
        /* Optional preset lookup */
      }
    }
    const dataset = datasetFromHplcBatch(batch, preset);
    const stats = computeHplcBatchStats(batch);
    const rawPrompt =
      typeof call.arguments.prompt === "string" && call.arguments.prompt.trim()
        ? call.arguments.prompt.trim()
        : undefined;
    const rawSeries = Array.isArray(call.arguments.series)
      ? (call.arguments.series as HplcCurveSeriesSpec[])
      : undefined;

    let resolved;
    let commentary: HplcCurveCommentary;

    if (!rawPrompt && rawSeries && rawSeries.length > 0) {
      const explicitSpec: HplcCurveSpec = {
        title:
          typeof call.arguments.title === "string"
            ? call.arguments.title
            : undefined,
        chartKind:
          call.arguments.chartKind === "bar" ||
          call.arguments.chartKind === "scatter"
            ? call.arguments.chartKind
            : "line",
        xAxis:
          call.arguments.xAxis === "file" || call.arguments.xAxis === "group"
            ? call.arguments.xAxis
            : "sample",
        series: rawSeries,
        groups: Array.isArray(call.arguments.groups)
          ? call.arguments.groups.map(String)
          : undefined,
        sampleQuery:
          typeof call.arguments.sampleQuery === "string"
            ? call.arguments.sampleQuery
            : undefined,
        includeExcluded: call.arguments.includeExcluded === true ? true : undefined,
        showTrendline: call.arguments.showTrendline === true ? true : undefined,
      };
      resolved = resolveHplcCurve(dataset, explicitSpec);
      commentary = buildLocalHplcCommentary(resolved);
    } else {
      const prompt = rawPrompt ?? selectHplcCurvePrompt(dataset, extra.question);
      const outcome = await generateHplcCurveFromPrompt({
        prompt,
        dataset,
        desktopAI: extra.ai,
        modelLabel: extra.modelLabel,
        sessionWebConfig: typeof window !== "undefined" ? readHplcSessionAIConfig() : undefined,
        signal,
      });
      resolved = outcome.resolved;
      commentary = outcome.commentary;
    }

    const hplcBatchResult: ResearchHplcBatchResult = {
      batchID: batch.id,
      batchName: batch.name,
      sampleCount: stats.sampleCount,
      quantifiedCount: stats.quantifiedCount,
      anomalyCount: stats.anomalyCount,
      spec: resolved.spec,
      commentary,
    };

    return boundedJSON({
      hplcBatchResult,
      title: resolved.title,
      chartKind: resolved.chartKind,
      xAxis: resolved.xAxis,
      filteredSamples: resolved.filteredSamples,
      commentary,
      series: resolved.series.map((item) => ({
        label: item.label,
        metric: item.metric,
        compound: item.compoundTitle ?? item.compound,
        stats: item.stats,
      })),
    });
  }

  throw new Error("未知的 HPLC 工具调用。");
}

export function extractHplcBatchReceipt(
  tool: string,
  rawResult: string,
): ResearchHplcBatchResult | undefined {
  if (tool !== "import_hplc_archive" && tool !== "plot_hplc_curve" && tool !== "analyze_project_file") return undefined;
  try {
    const parsed = JSON.parse(rawResult) as {
      hplcBatchResult?: ResearchHplcBatchResult;
    };
    const item = parsed?.hplcBatchResult;
    if (
      item &&
      typeof item.batchID === "string" &&
      typeof item.batchName === "string"
    ) {
      return item;
    }
  } catch {
    /* Non-JSON or truncated receipt */
  }
  return undefined;
}
