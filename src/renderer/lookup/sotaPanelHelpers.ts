import type {
  LiteratureSotaPoint,
  LiteratureVsMeasuredDiagnosis,
  LiteratureWatchDigest,
  LiteratureWatchKind,
  LiteratureWatchSubscription,
  MeasuredExperimentPoint,
} from "../../shared/literature/advancedLookupContracts";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import {
  extractMeasuredPointsFromUnifiedSnapshot,
  requestLiteratureBenchmarkHandoff,
} from "../../shared/literature/sotaBenchmarkDiagnosis";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import {
  runPublicPaperLookupClient,
  type PublicLiteratureCapableAPI,
} from "./paperLookupEngine";
import {
  listWatchSubscriptions,
  markWatchSubscriptionRead,
  runProjectWatchDigestCheck,
  upsertWatchSubscription,
} from "./topicWatchStore";

export const WATCH_KIND_LABELS: Readonly<Record<LiteratureWatchKind, string>> =
  {
    topic: "课题关键词",
    author: "作者 ORCID",
    journal: "期刊 ISSN",
  };

export const WATCH_KIND_PLACEHOLDERS: Readonly<
  Record<LiteratureWatchKind, string>
> = {
  topic: "输入课题关键词（如 HMF selective oxidation DFF catalyst）…",
  author: "输入学者姓名或 ORCID（如 0000-0002-1825-0097）…",
  journal: "输入期刊名或 ISSN（如 ACS Catalysis 或 2155-5435）…",
};

export const SOTA_STATUS_META: Readonly<
  Record<
    LiteratureVsMeasuredDiagnosis["status"],
    { readonly label: string; readonly badgeClass: string }
  >
> = {
  surpassed_sota: {
    label: "🏆 已超越文献 SOTA",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
  },
  approaching_sota: {
    label: "⚡ 逼近文献 SOTA",
    badgeClass: "paper-lookup-badge paper-lookup-badge--venue",
  },
  gap_identified: {
    label: "🔍 识别到收率优化空间",
    badgeClass: "paper-lookup-badge paper-lookup-badge--erratum",
  },
  no_measured_data: {
    label: "📊 待关联本项目实测数据",
    badgeClass: "paper-lookup-badge paper-lookup-badge--source",
  },
};

export interface SotaChartPointGeometry {
  readonly key: string;
  readonly kind: "literature" | "measured";
  readonly cx: number;
  readonly cy: number;
  readonly label: string;
  readonly tooltip: string;
  readonly yieldPercent: number;
  readonly xValueLabel: string;
  readonly surpassesSota?: boolean;
}

export interface SotaScatterChartGeometry {
  readonly width: number;
  readonly height: number;
  readonly plotLeft: number;
  readonly plotTop: number;
  readonly plotWidth: number;
  readonly plotHeight: number;
  readonly xAxisLabel: string;
  readonly xTicks: ReadonlyArray<{ readonly x: number; readonly label: string }>;
  readonly yTicks: ReadonlyArray<{ readonly y: number; readonly label: string }>;
  readonly sotaBestY?: number;
  readonly literatureMarkers: readonly SotaChartPointGeometry[];
  readonly measuredMarkers: readonly SotaChartPointGeometry[];
}

function clampYield(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export function buildSotaScatterGeometry(options: {
  readonly literaturePoints: readonly LiteratureSotaPoint[];
  readonly measuredPoints: readonly MeasuredExperimentPoint[];
  readonly literatureBestYield?: number;
}): SotaScatterChartGeometry {
  const width = 640;
  const height = 236;
  const plotLeft = 52;
  const plotRight = 24;
  const plotTop = 24;
  const plotBottom = 38;
  const plotWidth = width - plotLeft - plotRight;
  const plotHeight = height - plotTop - plotBottom;

  const toY = (yieldPercent: number) =>
    Number(
      (plotTop + plotHeight * (1 - clampYield(yieldPercent) / 100)).toFixed(2),
    );

  const yTicks = [0, 25, 50, 75, 100].map((val) => ({
    y: toY(val),
    label: `${val}%`,
  }));

  const allTemps = [
    ...options.literaturePoints.map((p) => p.temperatureC),
    ...options.measuredPoints.map((p) => p.temperatureC),
  ].filter((t): t is number => typeof t === "number" && Number.isFinite(t));

  const useTempAxis = allTemps.length >= 2;
  let minTemp = 20;
  let maxTemp = 120;
  if (useTempAxis) {
    const rawMin = Math.min(...allTemps);
    const rawMax = Math.max(...allTemps);
    const pad = Math.max(10, (rawMax - rawMin) * 0.16);
    minTemp = Math.floor((rawMin - pad) / 5) * 5;
    maxTemp = Math.ceil((rawMax + pad) / 5) * 5;
    if (maxTemp <= minTemp) {
      minTemp -= 15;
      maxTemp += 15;
    }
  }

  const totalCount = Math.max(
    1,
    options.literaturePoints.length + options.measuredPoints.length,
  );
  const toXByIndex = (idx: number) => {
    if (totalCount === 1) return Number((plotLeft + plotWidth / 2).toFixed(2));
    return Number(
      (plotLeft + ((idx + 0.5) / totalCount) * plotWidth).toFixed(2),
    );
  };
  const toXByTemp = (tempC: number | undefined, fallbackIdx: number) => {
    if (typeof tempC !== "number" || !Number.isFinite(tempC)) {
      return toXByIndex(fallbackIdx);
    }
    const ratio = (tempC - minTemp) / (maxTemp - minTemp);
    return Number(
      (plotLeft + Math.max(0.03, Math.min(0.97, ratio)) * plotWidth).toFixed(2),
    );
  };

  const xTicks = useTempAxis
    ? [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
        x: Number((plotLeft + ratio * plotWidth).toFixed(2)),
        label: `${Math.round(minTemp + ratio * (maxTemp - minTemp))} °C`,
      }))
    : Array.from(
        {
          length: Math.min(
            6,
            options.literaturePoints.length + options.measuredPoints.length,
          ),
        },
        (_, idx) => ({ x: toXByIndex(idx), label: `#${idx + 1}` }),
      );

  const bestSota =
    options.literatureBestYield ??
    (options.literaturePoints.length > 0
      ? Math.max(...options.literaturePoints.map((p) => p.yieldPercent))
      : undefined);

  const literatureMarkers: SotaChartPointGeometry[] =
    options.literaturePoints.map((pt, idx) => {
      const cx = useTempAxis
        ? toXByTemp(pt.temperatureC, idx)
        : toXByIndex(idx);
      const cy = toY(pt.yieldPercent);
      const xValueLabel =
        typeof pt.temperatureC === "number"
          ? `${pt.temperatureC} °C`
          : `文献样本 #${idx + 1}`;
      const detailParts = [
        pt.sourceRef,
        `收率 ${pt.yieldPercent.toFixed(1)}%`,
        pt.catalyst ? `催化剂 ${pt.catalyst}` : "",
        pt.solvent ? `溶剂 ${pt.solvent}` : "",
        typeof pt.temperatureC === "number" ? `${pt.temperatureC} °C` : "",
        typeof pt.timeHours === "number" ? `${pt.timeHours} h` : "",
      ].filter(Boolean);
      return {
        key: `lit-${pt.id || idx}`,
        kind: "literature",
        cx,
        cy,
        label: `${pt.sourceRef} ${pt.yieldPercent.toFixed(0)}%`,
        tooltip: detailParts.join(" · "),
        yieldPercent: pt.yieldPercent,
        xValueLabel,
      };
    });

  const measuredMarkers: SotaChartPointGeometry[] = options.measuredPoints.map(
    (pt, mIdx) => {
      const globalIdx = options.literaturePoints.length + mIdx;
      const cx = useTempAxis
        ? toXByTemp(pt.temperatureC, globalIdx)
        : toXByIndex(globalIdx);
      const cy = toY(pt.yieldPercent);
      const xValueLabel =
        typeof pt.temperatureC === "number"
          ? `${pt.temperatureC} °C`
          : `实测 #${mIdx + 1}`;
      const detailParts = [
        `${pt.label} (${pt.runId})`,
        `实测收率 ${pt.yieldPercent.toFixed(1)}%`,
        pt.catalyst ? `催化剂 ${pt.catalyst}` : "",
        pt.solvent ? `溶剂 ${pt.solvent}` : "",
        typeof pt.temperatureC === "number" ? `${pt.temperatureC} °C` : "",
        typeof pt.timeHours === "number" ? `${pt.timeHours} h` : "",
      ].filter(Boolean);
      return {
        key: `meas-${pt.runId || mIdx}`,
        kind: "measured",
        cx,
        cy,
        label: `${pt.label} ${pt.yieldPercent.toFixed(0)}%`,
        tooltip: detailParts.join(" · "),
        yieldPercent: pt.yieldPercent,
        xValueLabel,
        surpassesSota:
          typeof bestSota === "number" && pt.yieldPercent >= bestSota,
      };
    },
  );

  return {
    width,
    height,
    plotLeft,
    plotTop,
    plotWidth,
    plotHeight,
    xAxisLabel: useTempAxis
      ? "反应温度 Temperature (°C)"
      : "文献基准与本项目实测样本序号",
    xTicks,
    yTicks,
    sotaBestY:
      typeof bestSota === "number" && options.literaturePoints.length > 0
        ? toY(bestSota)
        : undefined,
    literatureMarkers,
    measuredMarkers,
  };
}

export function resolveProjectSnapshotLoader(unifiedSkills?: {
  readonly loadProjectSnapshot?: (projectId: string) => Promise<unknown>;
}): ((projectId: string) => Promise<unknown>) | undefined {
  const loader =
    unifiedSkills?.loadProjectSnapshot ??
    (typeof window !== "undefined"
      ? window.illuminate?.unifiedSkills?.loadProjectSnapshot
      : undefined);
  return typeof loader === "function" ? loader : undefined;
}

export async function loadProjectMeasuredPoints(options: {
  readonly projectId: string;
  readonly unifiedSkills?: {
    readonly loadProjectSnapshot?: (projectId: string) => Promise<unknown>;
  };
}): Promise<MeasuredExperimentPoint[]> {
  const loader = resolveProjectSnapshotLoader(options.unifiedSkills);
  if (!loader) return [];
  const snapshot = await loader(options.projectId);
  return extractMeasuredPointsFromUnifiedSnapshot(snapshot);
}

export function triggerSotaOptimizationHandoff(options: {
  readonly projectId: string;
  readonly topicQuery: string;
  readonly sotaPoints: readonly LiteratureSotaPoint[];
  readonly onNavigateWorkspace?: (ws: string, sub?: string) => void;
}): void {
  const effectiveTopic =
    options.topicQuery.trim() || "文献反应体系 SOTA 基准";
  requestLiteratureBenchmarkHandoff({
    projectId: options.projectId,
    topicQuery: effectiveTopic,
    sotaPoints: options.sotaPoints,
    createdAt: Date.now(),
  });
  if (options.onNavigateWorkspace) {
    options.onNavigateWorkspace("experiment", "optimization");
  } else if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("illuminate:skill-route-navigate", {
        detail: { skillId: "experiment", subpageId: "optimization" },
      }),
    );
  }
}

export async function executeWatchLookupRequest(
  req: { query: string; expandedQueries?: string[]; limit?: number },
  context: {
    readonly lookupFn?: (req: {
      query: string;
      expandedQueries?: string[];
      limit?: number;
    }) => Promise<{ items: PublicLookupPaperItem[] }>;
    readonly literature?: PublicLiteratureCapableAPI;
    readonly localPapers?: readonly Paper[];
    readonly literatureRecords?: readonly UnifiedLiteratureRecord[];
  },
): Promise<{ items: PublicLookupPaperItem[] }> {
  if (context.lookupFn) return context.lookupFn(req);
  const res = await runPublicPaperLookupClient(
    {
      query: req.query,
      expandedQueries: req.expandedQueries,
      limit: req.limit ?? 12,
      includeFullTextSnippets: false,
    },
    {
      literature: context.literature,
      localPapers: context.localPapers,
      literatureRecords: context.literatureRecords,
    },
  );
  return { items: res.items };
}

export function collectUniqueWatchDigestItems(
  digest: LiteratureWatchDigest | undefined,
  subscriptions: readonly LiteratureWatchSubscription[],
): PublicLookupPaperItem[] {
  const items: PublicLookupPaperItem[] = [];
  const seen = new Set<string>();
  const sourceLists = digest
    ? digest.entries.map((entry) => entry.newItems)
    : subscriptions.map((sub) => sub.latestNewItems);
  for (const list of sourceLists) {
    for (const item of list) {
      const key = (item.doi || item.id || item.title).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        items.push(item);
      }
    }
  }
  return items;
}

export async function ensureAndRunWatchDigest(params: {
  readonly projectId: string;
  readonly identifierInput: string;
  readonly currentQuery: string;
  readonly kind: LiteratureWatchKind;
  readonly labelInput: string;
  readonly intervalHours: number;
  readonly lookupFn: (req: {
    query: string;
    expandedQueries?: string[];
    limit?: number;
  }) => Promise<{ items: PublicLookupPaperItem[] }>;
}): Promise<
  | { readonly ok: false; readonly message: string }
  | {
      readonly ok: true;
      readonly digest: LiteratureWatchDigest;
      readonly subscriptions: LiteratureWatchSubscription[];
    }
> {
  if (listWatchSubscriptions(params.projectId).length === 0) {
    const fallbackTarget =
      params.identifierInput.trim() || params.currentQuery.trim();
    if (!fallbackTarget) {
      return {
        ok: false,
        message:
          "请先添加至少 1 条课题关键词、作者 ORCID 或期刊 ISSN 追踪订阅。",
      };
    }
    upsertWatchSubscription({
      projectId: params.projectId,
      kind: params.identifierInput.trim() ? params.kind : "topic",
      label: params.labelInput.trim() || fallbackTarget,
      queryOrIdentifier: fallbackTarget,
      enabled: true,
      intervalHours: params.intervalHours,
    });
  }

  const generated = await runProjectWatchDigestCheck({
    projectId: params.projectId,
    forceAll: true,
    lookupFn: params.lookupFn,
  });
  return {
    ok: true,
    digest: generated,
    subscriptions: listWatchSubscriptions(params.projectId),
  };
}

export function mergeWatchItemsAndRefresh(params: {
  readonly projectId: string;
  readonly items: readonly PublicLookupPaperItem[];
  readonly subscriptionIdsToMarkRead: readonly string[];
  readonly onMergeItems?: (items: readonly PublicLookupPaperItem[]) => void;
  readonly onMergeSingleItem?: (item: PublicLookupPaperItem) => void;
}): LiteratureWatchSubscription[] {
  params.onMergeItems?.(params.items);
  if (params.onMergeSingleItem) {
    for (const item of params.items) params.onMergeSingleItem(item);
  }
  for (const subId of params.subscriptionIdsToMarkRead) {
    markWatchSubscriptionRead(params.projectId, subId);
  }
  return listWatchSubscriptions(params.projectId);
}

export async function writeTextToClipboardSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
    return true;
  } catch {
    return false;
  }
}
