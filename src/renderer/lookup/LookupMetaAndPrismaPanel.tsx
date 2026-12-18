import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import {
  evaluatePublicationBias,
  renderFunnelPlotSvg,
  type EvaluatePublicationBiasOptions,
  type FunnelPlotSvgOptions,
  type FunnelStudyInput,
  type PublicationBiasEvaluationResult,
  type TrimFillEstimator,
} from "../../shared/literature/intel/funnelEggerBias";
import {
  renderForestPlotSvg,
  runMetaAnalysis,
  type ForestPlotSvgOptions,
  type MetaAnalysisOptions,
  type MetaAnalysisResult,
  type MetaAnalysisStudyInput,
} from "../../shared/literature/intel/metaAnalysisForestPlot";
import {
  buildPrisma2020FlowCounts,
  renderPrisma2020FlowSvg,
  type Prisma2020ExclusionReason,
  type Prisma2020FlowCounts,
  type Prisma2020FlowInput,
  type Prisma2020SourceCount,
  type Prisma2020SvgOptions,
  type Prisma2020SvgTheme,
} from "../../shared/literature/intel/prisma2020FlowSvg";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";

// ============================================================================
// Public Types & Presets
// ============================================================================

export type LookupMetaPrismaTabId = "forest" | "funnel" | "prisma";

export interface MetaAnalysisPreset {
  readonly id: string;
  readonly labelZh: string;
  readonly descriptionZh: string;
  readonly plotTitle: string;
  readonly effectLabel: string;
  readonly nullEffect: number;
  readonly studies: readonly MetaAnalysisStudyInput[];
}

export interface PrismaWorkbenchDraft {
  readonly databaseBreakdown: readonly Prisma2020SourceCount[];
  readonly registerHits: number;
  readonly otherSourceHits: number;
  readonly duplicatesRemoved: number;
  readonly automationIneligibleRemoved: number;
  readonly otherPreScreeningRemoved: number;
  readonly screeningExcluded: number;
  readonly reportsNotRetrieved: number;
  readonly retractedExcluded: number;
  readonly exclusionReasons: readonly Prisma2020ExclusionReason[];
  readonly fullTextExcludedOther: number;
  readonly includeMetaCount: boolean;
  readonly metaAnalysisIncluded: number;
}

export interface PrismaFlowPreset {
  readonly id: string;
  readonly labelZh: string;
  readonly title: string;
  readonly subtitle: string;
  readonly draft: PrismaWorkbenchDraft;
}

export interface LookupMetaAndPrismaPanelProps {
  readonly projectId?: string;
  readonly topicQuery?: string;
  readonly initialTab?: LookupMetaPrismaTabId;
  readonly initialCollapsed?: boolean;
  readonly initialStudies?: readonly MetaAnalysisStudyInput[];
  readonly initialDatabaseCounts?: Readonly<Record<string, number>>;
  readonly onFeedback?: (message: string) => void;
}

export const META_ANALYSIS_PRESETS: readonly MetaAnalysisPreset[] = [
  {
    id: "hmf-oxidation-catalysis",
    labelZh: "催化预设：HMF 有氧氧化收率效应 (k=7)",
    descriptionZh: "贵金属与非贵金属双金属催化剂相对于基准体系的标准化效应量 (SMD)",
    plotTitle: "HMF Selective Aerobic Oxidation Catalyst Meta-Analysis",
    effectLabel: "Standardized Mean Difference (SMD)",
    nullEffect: 0,
    studies: [
      { label: "Au-Pd/TiO2 (Chen et al. 2022)", effect: 0.84, se: 0.18 },
      { label: "Ru/CeO2-Nanorod (Wang et al. 2023)", effect: 1.12, se: 0.21 },
      { label: "MnO2-CeO2 Lattice (Li et al. 2023)", effect: 0.96, se: 0.15 },
      { label: "CuBr2/TEMPO-MeCN (Zhao et al. 2024)", effect: 0.51, se: 0.19 },
      { label: "Pt-Bi/C Aqueous (Muller et al. 2024)", effect: 0.73, se: 0.16 },
      { label: "Fe-N-C Single-Atom (Sun et al. 2025)", effect: 1.25, se: 0.26 },
      { label: "Co3O4 Spinel Air (Park et al. 2025)", effect: 0.64, se: 0.17 },
    ],
  },
  {
    id: "small-study-asymmetry-bias",
    labelZh: "偏倚预设：小样本阳性发表偏倚集 (k=10)",
    descriptionZh: "大样本效应温和而小样本高标准误研究显著右偏，触发 Egger 检验与 Trim-and-Fill 填补",
    plotTitle: "Small-Study Asymmetry & Publication Bias Benchmark",
    effectLabel: "Log Odds Ratio (log-OR)",
    nullEffect: 0,
    studies: [
      { label: "Multicenter Cohort A 2021", effect: 0.22, se: 0.06 },
      { label: "Multicenter Cohort B 2022", effect: 0.25, se: 0.07 },
      { label: "Registry Trial C 2022", effect: 0.19, se: 0.08 },
      { label: "Regional RCT D 2023", effect: 0.31, se: 0.11 },
      { label: "Academic Trial E 2023", effect: 0.44, se: 0.15 },
      { label: "Single-Center F 2023", effect: 0.62, se: 0.19 },
      { label: "Pilot Study G 2024", effect: 0.88, se: 0.24 },
      { label: "Pilot Study H 2024", effect: 1.08, se: 0.29 },
      { label: "Exploratory Series I 2025", effect: 1.34, se: 0.35 },
      { label: "Micro-Cohort J 2025", effect: 1.56, se: 0.41 },
    ],
  },
  {
    id: "homogeneous-photocatalysis",
    labelZh: "同质预设：光催化 CO2 还原重现性 (k=6)",
    descriptionZh: "多中心平行复现高度一致，Cochran Q 低、I² = 0%、τ² = 0",
    plotTitle: "Inter-Laboratory Photocatalytic CO2RR Reproducibility",
    effectLabel: "Log Rate Enhancement Ratio",
    nullEffect: 0,
    studies: [
      { label: "Lab-1 Flow Reactor 2023", effect: 0.52, se: 0.14 },
      { label: "Lab-2 Batch Xenon 2023", effect: 0.49, se: 0.15 },
      { label: "Lab-3 LED Array 2024", effect: 0.55, se: 0.12 },
      { label: "Lab-4 Gas-Solid 2024", effect: 0.47, se: 0.16 },
      { label: "Lab-5 Isotope 13CO2 2025", effect: 0.53, se: 0.13 },
      { label: "Lab-6 Scale-Up Cell 2025", effect: 0.51, se: 0.11 },
    ],
  },
];

export const PRISMA_FLOW_PRESETS: readonly PrismaFlowPreset[] = [
  {
    id: "catalysis-systematic-review",
    labelZh: "催化系统综述标准预设 (N=1,120)",
    title: "PRISMA 2020 Systematic Review Flow Diagram",
    subtitle: "Selective Biomass Oxidation & Quantitative Meta-Analysis",
    draft: {
      databaseBreakdown: [
        { source: "OpenAlex", count: 420 },
        { source: "Crossref", count: 340 },
        { source: "PubMed", count: 190 },
        { source: "Semantic Scholar", count: 110 },
      ],
      registerHits: 25,
      otherSourceHits: 35,
      duplicatesRemoved: 248,
      automationIneligibleRemoved: 42,
      otherPreScreeningRemoved: 10,
      screeningExcluded: 672,
      reportsNotRetrieved: 14,
      retractedExcluded: 2,
      exclusionReasons: [
        { reason: "缺乏可提取标准误或重复次数 (Missing SE / replicates)", count: 54 },
        { reason: "反应底物或对照体系不匹配 (Incompatible control system)", count: 36 },
        { reason: "综述或会议摘要无原始实验数据 (Review / conference abstract)", count: 18 },
      ],
      fullTextExcludedOther: 0,
      includeMetaCount: true,
      metaAnalysisIncluded: 18,
    },
  },
  {
    id: "rapid-evidence-synthesis",
    labelZh: "专题快速证据综述预设 (N=165)",
    title: "PRISMA 2020 Rapid Evidence Synthesis Flow",
    subtitle: "Electrochemical CO2-to-Formate Faradaic Efficiency Benchmark",
    draft: {
      databaseBreakdown: [
        { source: "OpenAlex", count: 78 },
        { source: "Crossref", count: 54 },
        { source: "arXiv / ChemRxiv", count: 23 },
      ],
      registerHits: 0,
      otherSourceHits: 10,
      duplicatesRemoved: 34,
      automationIneligibleRemoved: 6,
      otherPreScreeningRemoved: 0,
      screeningExcluded: 86,
      reportsNotRetrieved: 3,
      retractedExcluded: 1,
      exclusionReasons: [
        { reason: "未报告法拉第效率误差棒 (No FE uncertainty reported)", count: 14 },
        { reason: "非连续流电解池构型 (Non-flow cell architecture)", count: 9 },
      ],
      fullTextExcludedOther: 0,
      includeMetaCount: true,
      metaAnalysisIncluded: 12,
    },
  },
];

// ============================================================================
// Pure Exported Helpers
// ============================================================================

/**
 * Safely encodes a standalone `<svg>` markup string as a UTF-8 `data:image/svg+xml` URI
 * for rendering inside `<img src={...} />` without `dangerouslySetInnerHTML`.
 */
export function encodeSvgDataUri(svgString: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
}

const HEADER_KEYWORD_PATTERN =
  /^(study|studies|label|author|authors|trial|paper|source|研究|文献|样本|编号)/i;

const TRAILING_TWO_NUMBERS_PATTERN =
  /^(.+?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/;

/**
 * Parses TSV, CSV/semicolon, or whitespace-delimited study effect rows (`label`, `effect`, `se`).
 * Automatically ignores blank lines, `#` comments, and optional column header lines.
 */
export function parseMetaStudyTsv(rawText: string): {
  readonly studies: MetaAnalysisStudyInput[];
  readonly skippedLines: string[];
} {
  if (!rawText || !rawText.trim()) {
    return { studies: [], skippedLines: [] };
  }

  const lines = rawText.split(/\r?\n/);
  const studies: MetaAnalysisStudyInput[] = [];
  const skippedLines: string[] = [];
  let sawFirstDataLine = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) {
      continue;
    }

    let label = "";
    let effectVal = Number.NaN;
    let seVal = Number.NaN;

    if (trimmed.includes("\t")) {
      const cols = trimmed.split("\t").map((c) => c.trim());
      if (cols.length >= 3) {
        label = cols.slice(0, cols.length - 2).join(" ").trim();
        effectVal = Number(cols[cols.length - 2]);
        seVal = Number(cols[cols.length - 1]);
      }
    } else if (trimmed.includes(",") || trimmed.includes(";")) {
      const delimiter = trimmed.includes("\t")
        ? "\t"
        : trimmed.includes(";")
          ? ";"
          : ",";
      const cols = trimmed.split(delimiter).map((c) => c.trim());
      if (cols.length >= 3) {
        label = cols
          .slice(0, cols.length - 2)
          .join(delimiter)
          .replace(/^["']|["']$/g, "")
          .trim();
        effectVal = Number(cols[cols.length - 2]);
        seVal = Number(cols[cols.length - 1]);
      }
    }

    if (!label || !Number.isFinite(effectVal) || !Number.isFinite(seVal)) {
      const match = TRAILING_TWO_NUMBERS_PATTERN.exec(trimmed);
      if (match) {
        label = match[1]!.trim();
        effectVal = Number(match[2]);
        seVal = Number(match[3]);
      }
    }

    const isValidNumeric =
      label.length > 0 &&
      Number.isFinite(effectVal) &&
      Number.isFinite(seVal) &&
      seVal > 0;

    if (isValidNumeric) {
      sawFirstDataLine = true;
      studies.push({
        label,
        effect: effectVal,
        se: seVal,
      });
    } else if (!sawFirstDataLine && HEADER_KEYWORD_PATTERN.test(trimmed)) {
      sawFirstDataLine = true;
    } else {
      skippedLines.push(trimmed);
    }
  }

  return { studies, skippedLines };
}

/**
 * Formats an array of `MetaAnalysisStudyInput` rows into a clean TSV string with header.
 */
export function formatMetaStudiesToTsv(
  studies: readonly MetaAnalysisStudyInput[],
): string {
  const header = "Study\tEffect\tSE";
  const rows = studies.map(
    (s) => `${s.label.replace(/\t/g, " ").trim()}\t${s.effect}\t${s.se}`,
  );
  return [header, ...rows].join("\n");
}

export interface HeterogeneityGrade {
  readonly level: "low" | "moderate" | "substantial" | "considerable";
  readonly labelZh: string;
  readonly badgeClass: string;
}

/**
 * Classifies Higgins & Thompson `I²` heterogeneity percentage according to Cochrane guidelines.
 */
export function classifyHeterogeneityI2(i2: number): HeterogeneityGrade {
  if (!Number.isFinite(i2) || i2 < 25) {
    return {
      level: "low",
      labelZh: "低异质性 (I² < 25%)",
      badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
    };
  }
  if (i2 < 50) {
    return {
      level: "moderate",
      labelZh: "中度异质性 (25%–50%)",
      badgeClass: "paper-lookup-badge paper-lookup-badge--venue",
    };
  }
  if (i2 < 75) {
    return {
      level: "substantial",
      labelZh: "显著异质性 (50%–75%)",
      badgeClass: "paper-lookup-badge paper-lookup-badge--erratum",
    };
  }
  return {
    level: "considerable",
    labelZh: "高度异质性 (I² ≥ 75%)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--retracted",
  };
}

export type MetaAndForestBundleResult =
  | {
      readonly ok: true;
      readonly result: MetaAnalysisResult;
      readonly svg: string;
      readonly dataUri: string;
      readonly markdownSummary: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

/**
 * Runs fixed-effect (IV) and DerSimonian-Laird random-effects (DL-RE) meta-analysis,
 * renders the standalone Forest Plot SVG, and generates a Markdown report table.
 */
export function computeMetaAndForestBundle(
  studies: readonly MetaAnalysisStudyInput[],
  options: MetaAnalysisOptions &
    ForestPlotSvgOptions & {
      readonly scrubText?: (raw: string) => string;
    } = {},
): MetaAndForestBundleResult {
  const scrub = options.scrubText ?? ((v: string) => v);
  if (!Array.isArray(studies) || studies.length === 0) {
    return {
      ok: false,
      error: "请至少录入 1 项包含有效效应量与正标准误 (SE > 0) 的研究。",
    };
  }

  try {
    const scrubbedStudies: MetaAnalysisStudyInput[] = studies.map((s, idx) => ({
      label: scrub(s.label.trim() || `Study ${idx + 1}`),
      effect: Number(s.effect),
      se: Number(s.se),
    }));

    const result = runMetaAnalysis(scrubbedStudies, {
      confidenceLevel: options.confidenceLevel,
      nullEffect: options.nullEffect,
    });

    const svg = renderForestPlotSvg(result, {
      title: options.title ? scrub(options.title) : "Meta-Analysis Forest Plot",
      effectLabel: options.effectLabel
        ? scrub(options.effectLabel)
        : "Effect Size",
      width: options.width ?? 860,
      decimals: options.decimals ?? 2,
      showFixedEffect: options.showFixedEffect ?? true,
      showRandomEffects: options.showRandomEffects ?? true,
      weightDisplay: options.weightDisplay ?? "random",
    });

    const dec = options.decimals ?? 2;
    const ciPct = `${Math.round(result.confidenceLevel * 1000) / 10}% CI`;
    const mdLines: string[] = [
      `### 定量 Meta 分析汇总报告 (k = ${result.k})`,
      "",
      `| 研究 (Study) | 效应量 (Effect) | 标准误 (SE) | ${ciPct} | FE 权重 | DL-RE 权重 |`,
      "| --- | ---: | ---: | --- | ---: | ---: |",
      ...result.studies.map(
        (s) =>
          `| ${s.label} | ${s.effect.toFixed(dec)} | ${s.se.toFixed(dec)} | [${s.ciLower.toFixed(dec)}, ${s.ciUpper.toFixed(dec)}] | ${s.fixedWeightPct.toFixed(1)}% | ${s.randomWeightPct.toFixed(1)}% |`,
      ),
      `| **Fixed-Effect (IV)** | **${result.fixedEffect.estimate.toFixed(dec)}** | **${result.fixedEffect.se.toFixed(dec)}** | **[${result.fixedEffect.ciLower.toFixed(dec)}, ${result.fixedEffect.ciUpper.toFixed(dec)}]** | **100.0%** | — |`,
      `| **Random-Effects (DL)** | **${result.randomEffects.estimate.toFixed(dec)}** | **${result.randomEffects.se.toFixed(dec)}** | **[${result.randomEffects.ciLower.toFixed(dec)}, ${result.randomEffects.ciUpper.toFixed(dec)}]** | — | **100.0%** |`,
      "",
      `- **异质性检验**: Cochran's Q = ${result.cochranQ.toFixed(2)} (df = ${result.df}, p = ${result.heterogeneity.pValue.toFixed(4)}), I² = ${result.i2.toFixed(1)}%, τ² = ${result.tau2.toFixed(4)}`,
    ];

    return {
      ok: true,
      result,
      svg,
      dataUri: encodeSvgDataUri(svg),
      markdownSummary: mdLines.join("\n"),
    };
  } catch (cause) {
    return {
      ok: false,
      error:
        cause instanceof Error
          ? `Meta 分析参数校验未通过：${cause.message}`
          : "Meta 分析计算失败，请检查效应量与标准误输入。",
    };
  }
}

export type PublicationBiasBundleResult =
  | {
      readonly ok: true;
      readonly result: PublicationBiasEvaluationResult;
      readonly svg: string;
      readonly dataUri: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

/**
 * Evaluates Egger regression, Begg-Mazumdar rank correlation, and Duval-Tweedie
 * Trim-and-Fill publication bias diagnostics and renders the standalone Funnel Plot SVG.
 */
export function computePublicationBiasBundle(
  studies: readonly FunnelStudyInput[],
  options: EvaluatePublicationBiasOptions &
    FunnelPlotSvgOptions & {
      readonly scrubText?: (raw: string) => string;
    } = {},
): PublicationBiasBundleResult {
  const scrub = options.scrubText ?? ((v: string) => v);
  if (!Array.isArray(studies) || studies.length === 0) {
    return {
      ok: false,
      error: "请至少提供 1 项有效研究以执行漏斗图与发表偏倚评估。",
    };
  }

  try {
    const scrubbedStudies: FunnelStudyInput[] = studies.map((s, idx) => ({
      label: scrub(s.label.trim() || `Study ${idx + 1}`),
      effect: Number(s.effect),
      se: Number(s.se),
    }));

    const result = evaluatePublicationBias(scrubbedStudies, {
      alpha: options.alpha,
      trimFillEstimator: options.trimFillEstimator,
      trimFillSide: options.trimFillSide,
      maxTrimFillIterations: options.maxTrimFillIterations,
      beggContinuityCorrection: options.beggContinuityCorrection,
    });

    const svg = renderFunnelPlotSvg(result, {
      width: options.width ?? 760,
      height: options.height ?? 500,
      title: options.title
        ? scrub(options.title)
        : "Publication Bias Funnel Plot (Pseudo-95% CI & Trim-and-Fill)",
      xAxisLabel: options.xAxisLabel ? scrub(options.xAxisLabel) : "Effect Size",
      yAxisLabel: options.yAxisLabel
        ? scrub(options.yAxisLabel)
        : "Standard Error (SE)",
      showStudyLabels: options.showStudyLabels ?? false,
      showImputedStudies: options.showImputedStudies ?? true,
    });

    return {
      ok: true,
      result,
      svg,
      dataUri: encodeSvgDataUri(svg),
    };
  } catch (cause) {
    return {
      ok: false,
      error:
        cause instanceof Error
          ? `发表偏倚检验参数异常：${cause.message}`
          : "发表偏倚与漏斗图生成失败，请检查输入数据。",
    };
  }
}

/**
 * Pre-fills a guaranteed flow-conserving PRISMA 2020 4-stage draft from optional
 * `/lookup` database hit counts (`initialDatabaseCounts`), scaling stage removals
 * proportionally so conservation equations hold for any total hit count `N >= 0`.
 */
export function buildPrismaDraftFromDatabaseCounts(
  initialDatabaseCounts?: Readonly<Record<string, number>>,
  metaStudyCount?: number,
): PrismaWorkbenchDraft {
  if (!initialDatabaseCounts) {
    return PRISMA_FLOW_PRESETS[0]!.draft;
  }

  const normalizedBreakdown: Prisma2020SourceCount[] = [];
  for (const [rawSource, rawCount] of Object.entries(initialDatabaseCounts)) {
    const source = rawSource.trim();
    if (
      source.length > 0 &&
      typeof rawCount === "number" &&
      Number.isFinite(rawCount) &&
      rawCount >= 0
    ) {
      normalizedBreakdown.push({
        source,
        count: Math.max(0, Math.round(rawCount)),
      });
    }
  }

  if (normalizedBreakdown.length === 0) {
    return PRISMA_FLOW_PRESETS[0]!.draft;
  }

  const totalDbHits = normalizedBreakdown.reduce((sum, s) => sum + s.count, 0);
  const duplicatesRemoved = Math.floor(totalDbHits * 0.18);
  const automationIneligibleRemoved = Math.floor(totalDbHits * 0.04);
  const otherPreScreeningRemoved = 0;

  const recordsScreened =
    totalDbHits -
    duplicatesRemoved -
    automationIneligibleRemoved -
    otherPreScreeningRemoved;

  const screeningExcluded = Math.floor(recordsScreened * 0.52);
  const reportsSought = recordsScreened - screeningExcluded;
  const reportsNotRetrieved =
    reportsSought >= 10 ? Math.max(1, Math.floor(reportsSought * 0.06)) : 0;

  const fullTextAssessed = reportsSought - reportsNotRetrieved;
  const targetFullTextExcluded = Math.floor(fullTextAssessed * 0.42);
  const retractedExcluded = targetFullTextExcluded >= 8 ? 1 : 0;
  const nonRetractedExcluded = targetFullTextExcluded - retractedExcluded;

  const reason1Count = Math.ceil(nonRetractedExcluded * 0.55);
  const reason2Count = nonRetractedExcluded - reason1Count;

  const studiesIncluded =
    fullTextAssessed - retractedExcluded - nonRetractedExcluded;

  const resolvedMetaIncluded =
    typeof metaStudyCount === "number" &&
    Number.isFinite(metaStudyCount) &&
    metaStudyCount >= 0
      ? Math.min(studiesIncluded, Math.round(metaStudyCount))
      : studiesIncluded;

  return {
    databaseBreakdown: normalizedBreakdown,
    registerHits: 0,
    otherSourceHits: 0,
    duplicatesRemoved,
    automationIneligibleRemoved,
    otherPreScreeningRemoved,
    screeningExcluded,
    reportsNotRetrieved,
    retractedExcluded,
    exclusionReasons: [
      {
        reason: "缺乏可提取定量效应量或标准误 (Missing effect size / SE)",
        count: reason1Count,
      },
      {
        reason: "实验对照或催化条件不匹配 (Incompatible control condition)",
        count: reason2Count,
      },
    ],
    fullTextExcludedOther: 0,
    includeMetaCount: true,
    metaAnalysisIncluded: resolvedMetaIncluded,
  };
}

export type PrismaFlowBundleResult =
  | {
      readonly ok: true;
      readonly counts: Prisma2020FlowCounts;
      readonly svg: string;
      readonly dataUri: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

/**
 * Validates PRISMA 2020 4-stage flow conservation arithmetic and renders the
 * standalone publication-grade PRISMA 2020 SVG flowchart.
 */
export function computePrismaFlowBundle(
  draft: PrismaWorkbenchDraft,
  options: Prisma2020SvgOptions & {
    readonly scrubText?: (raw: string) => string;
  } = {},
): PrismaFlowBundleResult {
  const scrub = options.scrubText ?? ((v: string) => v);
  try {
    const cleanedDatabases = draft.databaseBreakdown
      .map((item, idx) => ({
        source: scrub(item.source.trim() || `Database ${idx + 1}`),
        count: Math.trunc(Number(item.count) || 0),
      }))
      .filter((item) => item.source.length > 0);

    const cleanedReasons = draft.exclusionReasons
      .map((item, idx) => ({
        reason: scrub(item.reason.trim() || `Exclusion reason ${idx + 1}`),
        count: Math.trunc(Number(item.count) || 0),
      }))
      .filter((item) => item.reason.length > 0);

    const flowInput: Prisma2020FlowInput = {
      ...(cleanedDatabases.length > 0
        ? { databaseBreakdown: cleanedDatabases }
        : { databaseHits: 0 }),
      registerHits: Math.trunc(Number(draft.registerHits) || 0),
      otherSourceHits: Math.trunc(Number(draft.otherSourceHits) || 0),
      duplicatesRemoved: Math.trunc(Number(draft.duplicatesRemoved) || 0),
      automationIneligibleRemoved: Math.trunc(
        Number(draft.automationIneligibleRemoved) || 0,
      ),
      otherPreScreeningRemoved: Math.trunc(
        Number(draft.otherPreScreeningRemoved) || 0,
      ),
      screeningExcluded: Math.trunc(Number(draft.screeningExcluded) || 0),
      reportsNotRetrieved: Math.trunc(Number(draft.reportsNotRetrieved) || 0),
      retractedExcluded: Math.trunc(Number(draft.retractedExcluded) || 0),
      ...(cleanedReasons.length > 0
        ? { fullTextExclusionReasons: cleanedReasons }
        : {}),
      fullTextExcludedOther: Math.trunc(
        Number(draft.fullTextExcludedOther) || 0,
      ),
      ...(draft.includeMetaCount
        ? {
            metaAnalysisIncluded: Math.trunc(
              Number(draft.metaAnalysisIncluded) || 0,
            ),
          }
        : {}),
    };

    const counts = buildPrisma2020FlowCounts(flowInput);
    const svg = renderPrisma2020FlowSvg(counts, {
      title:
        options.title !== undefined
          ? scrub(options.title)
          : "PRISMA 2020 Flow Diagram",
      subtitle: options.subtitle ? scrub(options.subtitle) : undefined,
      theme: options.theme ?? "academic",
      showRetrievalStep: options.showRetrievalStep ?? true,
      thousandSeparator: options.thousandSeparator ?? true,
    });

    return {
      ok: true,
      counts,
      svg,
      dataUri: encodeSvgDataUri(svg),
    };
  } catch (cause) {
    return {
      ok: false,
      error:
        cause instanceof Error
          ? `PRISMA 2020 流量守恒校验提示：${cause.message}`
          : "PRISMA 2020 流程图数量校验未通过，请确认各阶段剔除数不超过流入文献总数。",
    };
  }
}

// ============================================================================
// Liquid Glass Styling Constants
// ============================================================================

const LIQUID_GLASS_PANEL_STYLE: CSSProperties = {
  borderRadius: 14,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background:
    "linear-gradient(180deg, rgba(255, 255, 255, 0.92) 0%, rgba(239, 246, 255, 0.78) 100%)",
  backdropFilter: "blur(18px) saturate(148%)",
  WebkitBackdropFilter: "blur(18px) saturate(148%)",
  boxShadow:
    "0 10px 28px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.65)",
};

const KPI_GRID_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
  gap: 10,
};

const KPI_CARD_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: "10px 12px",
  borderRadius: 11,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background: "rgba(255, 255, 255, 0.84)",
};

const SUB_CARD_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 10,
  padding: "12px 14px",
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "rgba(255, 255, 255, 0.78)",
};

const SVG_PREVIEW_FRAME_STYLE: CSSProperties = {
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  padding: 12,
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background: "#ffffff",
  overflowX: "auto",
};

function formatPVal(p: number): string {
  if (!Number.isFinite(p)) return "—";
  if (p < 0.0001) return "< 0.0001";
  return p.toFixed(4);
}

function formatPct(rate: number): string {
  if (!Number.isFinite(rate)) return "0.0%";
  return `${(rate * 100).toFixed(1)}%`;
}

// ============================================================================
// Main Workbench Component
// ============================================================================

export function LookupMetaAndPrismaPanel({
  topicQuery = "",
  initialTab = "forest",
  initialCollapsed = false,
  initialStudies,
  initialDatabaseCounts,
  onFeedback,
}: LookupMetaAndPrismaPanelProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = useCallback(
    (value: string) =>
      blindReview.enabled
        ? anonymizeText(value, {
            enabled: true,
            customTerms: blindReview.customTerms,
          })
        : value,
    [blindReview],
  );

  const defaultPreset = META_ANALYSIS_PRESETS[0]!;
  const resolvedInitialStudies =
    initialStudies && initialStudies.length > 0
      ? [...initialStudies]
      : [...defaultPreset.studies];

  const [collapsed, setCollapsed] = useState<boolean>(initialCollapsed);
  const [activeTab, setActiveTab] = useState<LookupMetaPrismaTabId>(initialTab);
  const [statusMessage, setStatusMessage] = useState<string>("");

  // Shared Quantitative Study Dataset (Sub-tab 1 & Sub-tab 2)
  const [studies, setStudies] = useState<MetaAnalysisStudyInput[]>(
    resolvedInitialStudies,
  );
  const [tsvText, setTsvText] = useState<string>(() =>
    formatMetaStudiesToTsv(resolvedInitialStudies),
  );
  const [showTsvDrawer, setShowTsvDrawer] = useState<boolean>(false);

  // Sub-tab 1: Forest Plot & Pooling Options
  const [forestTitle, setForestTitle] = useState<string>(() =>
    topicQuery.trim()
      ? `${topicQuery.trim()} — Meta-Analysis Forest Plot`
      : defaultPreset.plotTitle,
  );
  const [effectLabel, setEffectLabel] = useState<string>(
    defaultPreset.effectLabel,
  );
  const [confidenceLevel, setConfidenceLevel] = useState<number>(0.95);
  const [nullEffect, setNullEffect] = useState<number>(
    defaultPreset.nullEffect,
  );
  const [weightDisplay, setWeightDisplay] = useState<"random" | "fixed">(
    "random",
  );
  const [showFixedDiamond, setShowFixedDiamond] = useState<boolean>(true);
  const [showRandomDiamond, setShowRandomDiamond] = useState<boolean>(true);

  // Sub-tab 2: Publication Bias & Funnel Plot Options
  const [biasAlpha, setBiasAlpha] = useState<number>(0.05);
  const [trimFillEstimator, setTrimFillEstimator] =
    useState<TrimFillEstimator>("L0");
  const [trimFillSide, setTrimFillSide] = useState<"auto" | "left" | "right">(
    "auto",
  );
  const [beggContinuity, setBeggContinuity] = useState<boolean>(false);
  const [showImputedPoints, setShowImputedPoints] = useState<boolean>(true);
  const [showFunnelLabels, setShowFunnelLabels] = useState<boolean>(false);

  // Sub-tab 3: PRISMA 2020 4-Stage Flow Options
  const [prismaDraft, setPrismaDraft] = useState<PrismaWorkbenchDraft>(() =>
    buildPrismaDraftFromDatabaseCounts(
      initialDatabaseCounts,
      resolvedInitialStudies.length,
    ),
  );
  const [prismaTitle, setPrismaTitle] = useState<string>(
    "PRISMA 2020 Flow Diagram",
  );
  const [prismaSubtitle, setPrismaSubtitle] = useState<string>(() =>
    topicQuery.trim()
      ? `Systematic Literature Review: ${topicQuery.trim()}`
      : PRISMA_FLOW_PRESETS[0]!.subtitle,
  );
  const [prismaTheme, setPrismaTheme] =
    useState<Prisma2020SvgTheme>("academic");
  const [prismaShowRetrieval, setPrismaShowRetrieval] = useState<boolean>(true);
  const [prismaThousandSep, setPrismaThousandSep] = useState<boolean>(true);

  const hasInitialDbProp = Boolean(
    initialDatabaseCounts && Object.keys(initialDatabaseCounts).length > 0,
  );

  useEffect(() => {
    if (initialDatabaseCounts && Object.keys(initialDatabaseCounts).length > 0) {
      setPrismaDraft(
        buildPrismaDraftFromDatabaseCounts(
          initialDatabaseCounts,
          studies.length,
        ),
      );
    }
    // Only re-sync automatically when external initialDatabaseCounts prop updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDatabaseCounts]);

  const notify = useCallback(
    (msg: string) => {
      const safeMsg = scrub(msg);
      setStatusMessage(safeMsg);
      onFeedback?.(safeMsg);
    },
    [onFeedback, scrub],
  );

  // Computed bundles
  const metaBundle = useMemo(
    () =>
      computeMetaAndForestBundle(studies, {
        confidenceLevel,
        nullEffect,
        title: forestTitle,
        effectLabel,
        showFixedEffect: showFixedDiamond,
        showRandomEffects: showRandomDiamond,
        weightDisplay,
        scrubText: scrub,
      }),
    [
      confidenceLevel,
      effectLabel,
      forestTitle,
      nullEffect,
      scrub,
      showFixedDiamond,
      showRandomDiamond,
      studies,
      weightDisplay,
    ],
  );

  const biasBundle = useMemo(
    () =>
      computePublicationBiasBundle(studies, {
        alpha: biasAlpha,
        trimFillEstimator,
        trimFillSide,
        beggContinuityCorrection: beggContinuity,
        title: `${forestTitle} — Funnel Plot & Trim-and-Fill`,
        xAxisLabel: effectLabel,
        showImputedStudies: showImputedPoints,
        showStudyLabels: showFunnelLabels,
        scrubText: scrub,
      }),
    [
      beggContinuity,
      biasAlpha,
      effectLabel,
      forestTitle,
      scrub,
      showFunnelLabels,
      showImputedPoints,
      studies,
      trimFillEstimator,
      trimFillSide,
    ],
  );

  const prismaBundle = useMemo(
    () =>
      computePrismaFlowBundle(prismaDraft, {
        title: prismaTitle,
        subtitle: prismaSubtitle,
        theme: prismaTheme,
        showRetrievalStep: prismaShowRetrieval,
        thousandSeparator: prismaThousandSep,
        scrubText: scrub,
      }),
    [
      prismaDraft,
      prismaShowRetrieval,
      prismaSubtitle,
      prismaTheme,
      prismaThousandSep,
      prismaTitle,
      scrub,
    ],
  );

  // Handlers for Study Dataset & Presets
  const handleApplyMetaPreset = useCallback(
    (preset: MetaAnalysisPreset) => {
      const nextStudies = [...preset.studies];
      setStudies(nextStudies);
      setTsvText(formatMetaStudiesToTsv(nextStudies));
      setForestTitle(preset.plotTitle);
      setEffectLabel(preset.effectLabel);
      setNullEffect(preset.nullEffect);
      notify(`已加载预设数据集：${preset.labelZh}`);
    },
    [notify],
  );

  const handleUpdateStudy = useCallback(
    (index: number, patch: Partial<MetaAnalysisStudyInput>) => {
      setStudies((prev) => {
        const next = prev.map((item, idx) =>
          idx === index ? { ...item, ...patch } : item,
        );
        setTsvText(formatMetaStudiesToTsv(next));
        return next;
      });
    },
    [],
  );

  const handleAddStudyRow = useCallback(() => {
    setStudies((prev) => {
      const next: MetaAnalysisStudyInput[] = [
        ...prev,
        {
          label: `New Study ${prev.length + 1} (2026)`,
          effect: 0.5,
          se: 0.15,
        },
      ];
      setTsvText(formatMetaStudiesToTsv(next));
      return next;
    });
  }, []);

  const handleRemoveStudyRow = useCallback((index: number) => {
    setStudies((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, idx) => idx !== index);
      setTsvText(formatMetaStudiesToTsv(next));
      return next;
    });
  }, []);

  const handleImportTsv = useCallback(
    (mode: "replace" | "append") => {
      const parsed = parseMetaStudyTsv(tsvText);
      if (parsed.studies.length === 0) {
        notify(
          "未能从粘贴文本中解析出有效行，请使用“研究名称 [Tab/空格/逗号] 效应量 [Tab/空格/逗号] 标准误(SE>0)”格式。",
        );
        return;
      }
      setStudies((prev) => {
        const next =
          mode === "append" ? [...prev, ...parsed.studies] : parsed.studies;
        setTsvText(formatMetaStudiesToTsv(next));
        return next;
      });
      const skipNotice =
        parsed.skippedLines.length > 0
          ? `（已跳过 ${parsed.skippedLines.length} 行格式不符文本）`
          : "";
      notify(
        `已${mode === "append" ? "追加" : "覆盖"}导入 ${parsed.studies.length} 项研究数据${skipNotice}。`,
      );
    },
    [notify, tsvText],
  );

  // Handlers for PRISMA 2020 Draft
  const updatePrismaField = useCallback(
    <K extends keyof PrismaWorkbenchDraft>(
      key: K,
      value: PrismaWorkbenchDraft[K],
    ) => {
      setPrismaDraft((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handleSyncFromInitialDbCounts = useCallback(() => {
    if (!initialDatabaseCounts) return;
    setPrismaDraft(
      buildPrismaDraftFromDatabaseCounts(initialDatabaseCounts, studies.length),
    );
    notify("已根据当前检索数据库命中数预填 PRISMA 2020 四阶段流量表。");
  }, [initialDatabaseCounts, notify, studies.length]);

  const handleApplyPrismaPreset = useCallback(
    (preset: PrismaFlowPreset) => {
      setPrismaDraft(preset.draft);
      setPrismaTitle(preset.title);
      setPrismaSubtitle(preset.subtitle);
      notify(`已切换 PRISMA 2020 预设：${preset.labelZh}`);
    },
    [notify],
  );

  const heterogeneityGrade = metaBundle.ok
    ? classifyHeterogeneityI2(metaBundle.result.i2)
    : undefined;

  return (
    <section
      className="paper-lookup-glass-panel"
      style={LIQUID_GLASS_PANEL_STYLE}
      data-testid="lookup-meta-and-prisma-panel"
      aria-label="定量 Meta 分析森林图、发表偏倚漏斗图与 PRISMA 2020 系统综述流程图工作台"
    >
      {/* Collapsible Header */}
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon name="chart" size={16} />
          <strong>
            定量 Meta 分析森林图 · Egger/Begg 发表偏倚漏斗图 · PRISMA 2020 流程图
          </strong>
          <span className="paper-lookup-badge paper-lookup-badge--source">
            k = {studies.length} 项纳入研究
          </span>
          {metaBundle.ok && heterogeneityGrade && (
            <span className={heterogeneityGrade.badgeClass}>
              {heterogeneityGrade.labelZh}
            </span>
          )}
          {prismaBundle.ok && (
            <span className="paper-lookup-badge paper-lookup-badge--venue">
              PRISMA 纳入 n = {prismaBundle.counts.studiesIncluded}
            </span>
          )}
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            className="paper-lookup-action-btn"
            data-testid="lookup-meta-prisma-collapse-btn"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            <Icon name={collapsed ? "expand" : "chevron"} size={12} />
            <span>{collapsed ? "展开定量综述工作台" : "收起面板"}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* 3 Sub-Tabs Pill Bar */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <div
              className="paper-lookup-tabs"
              role="tablist"
              aria-label="定量综述与 PRISMA 2020 子工作台切换"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "forest"}
                data-testid="lookup-meta-tab-forest"
                className="paper-lookup-tab"
                onClick={() => setActiveTab("forest")}
              >
                <Icon name="chart" size={13} />
                <span>1. 定量 Meta 分析与森林图 (FE / DL-RE)</span>
                <span className="paper-lookup-tab-count">{studies.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "funnel"}
                data-testid="lookup-meta-tab-funnel"
                className="paper-lookup-tab"
                onClick={() => setActiveTab("funnel")}
              >
                <Icon name="sliders" size={13} />
                <span>2. 发表偏倚 Egger/Begg 与剪补漏斗图</span>
                {biasBundle.ok && biasBundle.result.trimAndFill.k0 > 0 && (
                  <span className="paper-lookup-tab-count">
                    +{biasBundle.result.trimAndFill.k0}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "prisma"}
                data-testid="lookup-meta-tab-prisma"
                className="paper-lookup-tab"
                onClick={() => setActiveTab("prisma")}
              >
                <Icon name="network" size={13} />
                <span>3. PRISMA 2020 四阶段系统综述流程图</span>
                {prismaBundle.ok && (
                  <span className="paper-lookup-tab-count">
                    {prismaBundle.counts.totalIdentified}
                  </span>
                )}
              </button>
            </div>

            {statusMessage && (
              <span
                role="status"
                style={{
                  fontSize: 12,
                  color: "var(--system-blue-strong, #1d4ed8)",
                  fontWeight: 560,
                }}
              >
                {statusMessage}
              </span>
            )}
          </div>

          {/* ================================================================
              SUB-TAB 1: Quantitative Meta-Analysis & Forest Plot SVG
             ================================================================ */}
          {activeTab === "forest" && (
            <div
              data-testid="lookup-meta-forest-pane"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Sample Presets + TSV Toggle + Export Bar */}
              <div className="paper-lookup-scope-row">
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  一键科研预设：
                </span>
                {META_ANALYSIS_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="paper-lookup-action-btn"
                    data-testid={`meta-preset-${preset.id}`}
                    title={preset.descriptionZh}
                    onClick={() => handleApplyMetaPreset(preset)}
                  >
                    <Icon name="flask" size={12} />
                    <span>{preset.labelZh}</span>
                  </button>
                ))}

                <button
                  type="button"
                  className="paper-lookup-action-btn"
                  data-testid="meta-toggle-tsv-btn"
                  onClick={() => setShowTsvDrawer((prev) => !prev)}
                >
                  <Icon name="import" size={12} />
                  <span>{showTsvDrawer ? "收起 TSV 批量粘贴" : "TSV / 表格批量粘贴"}</span>
                </button>

                {metaBundle.ok && (
                  <>
                    <button
                      type="button"
                      className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                      data-testid="meta-download-forest-svg-btn"
                      onClick={() => {
                        downloadText(
                          "meta-analysis-forest-plot.svg",
                          metaBundle.svg,
                          "image/svg+xml;charset=utf-8",
                        );
                        notify("已导出出版级矢量森林图 meta-analysis-forest-plot.svg");
                      }}
                    >
                      <Icon name="download" size={12} />
                      <span>下载森林图 .svg</span>
                    </button>

                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      data-testid="meta-download-summary-md-btn"
                      onClick={() => {
                        downloadText(
                          "meta-analysis-summary.md",
                          metaBundle.markdownSummary,
                          "text/markdown;charset=utf-8",
                        );
                        notify("已导出定量 Meta 分析汇总报告 (.md)");
                      }}
                    >
                      <Icon name="document" size={12} />
                      <span>导出统计表 .md</span>
                    </button>
                  </>
                )}
              </div>

              {/* TSV Bulk Paste Drawer */}
              {showTsvDrawer && (
                <div style={SUB_CARD_STYLE} data-testid="meta-tsv-drawer">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: 12.5 }}>
                      TSV / CSV / 空格分隔研究效应量批量粘贴（格式：研究标签 [Tab] 效应量 [Tab] 标准误 SE）
                    </strong>
                    <div className="paper-lookup-matrix-actions">
                      <button
                        type="button"
                        className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                        data-testid="meta-tsv-replace-btn"
                        onClick={() => handleImportTsv("replace")}
                      >
                        <Icon name="check" size={12} />
                        <span>解析并覆盖当前表</span>
                      </button>
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        data-testid="meta-tsv-append-btn"
                        onClick={() => handleImportTsv("append")}
                      >
                        <Icon name="plus" size={12} />
                        <span>追加至末尾</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    aria-label="TSV 批量粘贴研究效应量输入区"
                    data-testid="meta-tsv-textarea"
                    rows={5}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      borderRadius: 8,
                      border: "1px solid rgba(37, 99, 235, 0.22)",
                      fontFamily:
                        "ui-monospace, SFMono-Regular, Consolas, monospace",
                      fontSize: 12,
                    }}
                    value={scrub(tsvText)}
                    onChange={(e) => setTsvText(e.target.value)}
                  />
                </div>
              )}

              {/* Pooling Model & Plot Controls */}
              <div className="paper-lookup-scope-row" style={SUB_CARD_STYLE}>
                <div className="paper-lookup-scope-row">
                  <label className="paper-lookup-field">
                    <span>森林图标题</span>
                    <input
                      type="text"
                      className="paper-lookup-inline-filter"
                      aria-label="森林图标题"
                      style={{ minWidth: 230, height: 30 }}
                      value={scrub(forestTitle)}
                      onChange={(e) => setForestTitle(e.target.value)}
                    />
                  </label>

                  <label className="paper-lookup-field">
                    <span>效应量横轴名称</span>
                    <input
                      type="text"
                      className="paper-lookup-inline-filter"
                      aria-label="效应量横轴名称"
                      style={{ minWidth: 190, height: 30 }}
                      value={scrub(effectLabel)}
                      onChange={(e) => setEffectLabel(e.target.value)}
                    />
                  </label>

                  <label className="paper-lookup-field">
                    <span>置信水平</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="置信区间水平"
                      value={confidenceLevel}
                      onChange={(e) =>
                        setConfidenceLevel(Number(e.target.value) || 0.95)
                      }
                    >
                      <option value={0.9}>90% CI</option>
                      <option value={0.95}>95% CI</option>
                      <option value={0.99}>99% CI</option>
                    </select>
                  </label>

                  <label className="paper-lookup-field">
                    <span>无效参考线 (Null)</span>
                    <input
                      type="number"
                      step="0.1"
                      className="paper-lookup-inline-filter"
                      aria-label="无效假设效应值"
                      style={{ width: 78, height: 30 }}
                      value={nullEffect}
                      onChange={(e) =>
                        setNullEffect(Number(e.target.value) || 0)
                      }
                    />
                  </label>

                  <label className="paper-lookup-field">
                    <span>方块面积权重模型</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="森林图权重展示模型"
                      value={weightDisplay}
                      onChange={(e) =>
                        setWeightDisplay(
                          e.target.value === "fixed" ? "fixed" : "random",
                        )
                      }
                    >
                      <option value="random">DL 随机效应权重 (RE)</option>
                      <option value="fixed">IV 固定效应权重 (FE)</option>
                    </select>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={showFixedDiamond}
                      onChange={(e) => setShowFixedDiamond(e.target.checked)}
                    />
                    <span>显示 FE 汇总菱形</span>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={showRandomDiamond}
                      onChange={(e) => setShowRandomDiamond(e.target.checked)}
                    />
                    <span>显示 DL-RE 汇总菱形</span>
                  </label>
                </div>
              </div>

              {/* KPI Summary Cards */}
              {metaBundle.ok ? (
                <div style={KPI_GRID_STYLE} data-testid="meta-kpi-cards">
                  <div style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11.5, color: "#475569" }}>
                      固定效应合并值 (Fixed-Effect IV)
                    </span>
                    <strong style={{ fontSize: 15, color: "#0f766e" }}>
                      {metaBundle.result.fixedEffect.estimate.toFixed(3)} [
                      {metaBundle.result.fixedEffect.ciLower.toFixed(3)},{" "}
                      {metaBundle.result.fixedEffect.ciUpper.toFixed(3)}]
                    </strong>
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>
                      Z = {metaBundle.result.fixedEffect.z.toFixed(2)}, p ={" "}
                      {formatPVal(metaBundle.result.fixedEffect.pValue)}
                    </span>
                  </div>

                  <div style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11.5, color: "#475569" }}>
                      随机效应合并值 (DerSimonian-Laird RE)
                    </span>
                    <strong style={{ fontSize: 15, color: "#1d4ed8" }}>
                      {metaBundle.result.randomEffects.estimate.toFixed(3)} [
                      {metaBundle.result.randomEffects.ciLower.toFixed(3)},{" "}
                      {metaBundle.result.randomEffects.ciUpper.toFixed(3)}]
                    </strong>
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>
                      Z = {metaBundle.result.randomEffects.z.toFixed(2)}, p ={" "}
                      {formatPVal(metaBundle.result.randomEffects.pValue)}
                    </span>
                  </div>

                  <div style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11.5, color: "#475569" }}>
                      异质性检验 Cochran&apos;s Q &amp; I²
                    </span>
                    <strong style={{ fontSize: 15, color: "#0f172a" }}>
                      Q = {metaBundle.result.cochranQ.toFixed(2)} · I² ={" "}
                      {metaBundle.result.i2.toFixed(1)}%
                    </strong>
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>
                      df = {metaBundle.result.df}, p_Q ={" "}
                      {formatPVal(metaBundle.result.heterogeneity.pValue)}
                    </span>
                  </div>

                  <div style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11.5, color: "#475569" }}>
                      研究间方差 τ² (Between-Study Variance)
                    </span>
                    <strong style={{ fontSize: 15, color: "#0f172a" }}>
                      τ² = {metaBundle.result.tau2.toFixed(4)}
                    </strong>
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>
                      τ = {metaBundle.result.heterogeneity.tau.toFixed(4)} · H² ={" "}
                      {metaBundle.result.heterogeneity.h2.toFixed(2)}
                    </span>
                  </div>
                </div>
              ) : (
                <div
                  role="alert"
                  className="paper-lookup-banner"
                  style={{ margin: 0 }}
                >
                  {metaBundle.error}
                </div>
              )}

              {/* Editable Study Table */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 13 }}>
                    可编辑纳入研究效应量矩阵（实时联动森林图与发表偏倚检验）
                  </strong>
                  <button
                    type="button"
                    className="paper-lookup-action-btn"
                    data-testid="meta-add-study-btn"
                    onClick={handleAddStudyRow}
                  >
                    <Icon name="plus" size={12} />
                    <span>新增研究行</span>
                  </button>
                </div>

                <div style={{ overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 12,
                    }}
                    aria-label="定量 Meta 分析纳入研究编辑表"
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom: "1px solid rgba(37, 99, 235, 0.18)",
                          textAlign: "left",
                          color: "#334155",
                        }}
                      >
                        <th style={{ padding: "6px 8px" }}>#</th>
                        <th style={{ padding: "6px 8px" }}>研究标识 (Study Label)</th>
                        <th style={{ padding: "6px 8px" }}>效应量 (Effect)</th>
                        <th style={{ padding: "6px 8px" }}>标准误 (SE &gt; 0)</th>
                        <th style={{ padding: "6px 8px" }}>置信区间 CI</th>
                        <th style={{ padding: "6px 8px" }}>FE / RE 权重</th>
                        <th style={{ padding: "6px 8px" }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {studies.map((study, idx) => {
                        const computed = metaBundle.ok
                          ? metaBundle.result.studies[idx]
                          : undefined;
                        return (
                          <tr
                            key={`study-row-${idx}`}
                            style={{
                              borderBottom:
                                "1px solid rgba(148, 163, 184, 0.18)",
                            }}
                          >
                            <td style={{ padding: "5px 8px", color: "#64748b" }}>
                              {idx + 1}
                            </td>
                            <td style={{ padding: "5px 8px" }}>
                              <input
                                type="text"
                                className="paper-lookup-inline-filter"
                                aria-label={`研究 ${idx + 1} 标识`}
                                style={{ width: "100%", minWidth: 180, height: 28 }}
                                value={scrub(study.label)}
                                onChange={(e) =>
                                  handleUpdateStudy(idx, {
                                    label: e.target.value,
                                  })
                                }
                              />
                            </td>
                            <td style={{ padding: "5px 8px" }}>
                              <input
                                type="number"
                                step="0.01"
                                className="paper-lookup-inline-filter"
                                aria-label={`研究 ${idx + 1} 效应量`}
                                style={{ width: 88, height: 28 }}
                                value={study.effect}
                                onChange={(e) =>
                                  handleUpdateStudy(idx, {
                                    effect: Number(e.target.value),
                                  })
                                }
                              />
                            </td>
                            <td style={{ padding: "5px 8px" }}>
                              <input
                                type="number"
                                step="0.01"
                                min="0.001"
                                className="paper-lookup-inline-filter"
                                aria-label={`研究 ${idx + 1} 标准误`}
                                style={{ width: 88, height: 28 }}
                                value={study.se}
                                onChange={(e) =>
                                  handleUpdateStudy(idx, {
                                    se: Number(e.target.value),
                                  })
                                }
                              />
                            </td>
                            <td
                              style={{
                                padding: "5px 8px",
                                fontFamily:
                                  "ui-monospace, SFMono-Regular, Consolas, monospace",
                                color: "#1e293b",
                              }}
                            >
                              {computed
                                ? `[${computed.ciLower.toFixed(2)}, ${computed.ciUpper.toFixed(2)}]`
                                : "—"}
                            </td>
                            <td
                              style={{
                                padding: "5px 8px",
                                fontFamily:
                                  "ui-monospace, SFMono-Regular, Consolas, monospace",
                                color: "#475569",
                              }}
                            >
                              {computed
                                ? `${computed.fixedWeightPct.toFixed(1)}% / ${computed.randomWeightPct.toFixed(1)}%`
                                : "—"}
                            </td>
                            <td style={{ padding: "5px 8px" }}>
                              <button
                                type="button"
                                className="paper-lookup-action-btn"
                                disabled={studies.length <= 1}
                                aria-label={`移除研究 ${idx + 1}`}
                                onClick={() => handleRemoveStudyRow(idx)}
                              >
                                移除
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Standalone Forest Plot SVG via safe <img data:image/svg+xml> */}
              {metaBundle.ok && (
                <div style={SVG_PREVIEW_FRAME_STYLE}>
                  <img
                    data-testid="meta-forest-svg-img"
                    alt={`${scrub(forestTitle)} 森林图矢量预览`}
                    src={metaBundle.dataUri}
                    style={{ maxWidth: "100%", height: "auto", display: "block" }}
                  />
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: Publication Bias Egger/Begg & Trim-and-Fill Funnel SVG
             ================================================================ */}
          {activeTab === "funnel" && (
            <div
              data-testid="lookup-meta-funnel-pane"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Quick Preset Bar + Download Funnel SVG */}
              <div className="paper-lookup-scope-row">
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  偏倚对比预设：
                </span>
                {META_ANALYSIS_PRESETS.map((preset) => (
                  <button
                    key={`funnel-${preset.id}`}
                    type="button"
                    className="paper-lookup-action-btn"
                    onClick={() => handleApplyMetaPreset(preset)}
                  >
                    <Icon name="flask" size={12} />
                    <span>{preset.labelZh}</span>
                  </button>
                ))}

                {biasBundle.ok && (
                  <button
                    type="button"
                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                    data-testid="funnel-download-svg-btn"
                    onClick={() => {
                      downloadText(
                        "publication-bias-funnel-plot.svg",
                        biasBundle.svg,
                        "image/svg+xml;charset=utf-8",
                      );
                      notify(
                        "已导出发表偏倚剪补漏斗图 publication-bias-funnel-plot.svg",
                      );
                    }}
                  >
                    <Icon name="download" size={12} />
                    <span>下载漏斗图 .svg</span>
                  </button>
                )}
              </div>

              {/* Publication Bias Diagnostics Controls */}
              <div style={SUB_CARD_STYLE}>
                <div className="paper-lookup-scope-row">
                  <label className="paper-lookup-field">
                    <span>显著性水平 α</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="发表偏倚显著性阈值"
                      value={biasAlpha}
                      onChange={(e) =>
                        setBiasAlpha(Number(e.target.value) || 0.05)
                      }
                    >
                      <option value={0.01}>α = 0.01</option>
                      <option value={0.05}>α = 0.05 (标准)</option>
                      <option value={0.1}>α = 0.10 (Cochrane 宽阈值)</option>
                    </select>
                  </label>

                  <label className="paper-lookup-field">
                    <span>Duval-Tweedie 剪补估计量</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="Trim-and-Fill 缺失研究数估计量"
                      value={trimFillEstimator}
                      onChange={(e) =>
                        setTrimFillEstimator(
                          e.target.value as TrimFillEstimator,
                        )
                      }
                    >
                      <option value="L0">L₀ 秩和线性估计量 (推荐)</option>
                      <option value="R0">R₀ 极端游程估计量</option>
                      <option value="Q0">Q₀ 二次秩估计量</option>
                    </select>
                  </label>

                  <label className="paper-lookup-field">
                    <span>假设缺失方向</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="漏斗图缺失研究方向"
                      value={trimFillSide}
                      onChange={(e) =>
                        setTrimFillSide(
                          e.target.value as "auto" | "left" | "right",
                        )
                      }
                    >
                      <option value="auto">自动判定 (由 Egger 截距符号)</option>
                      <option value="left">左侧缺失 (抑制阴性/低效应)</option>
                      <option value="right">右侧缺失 (抑制高值效应)</option>
                    </select>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={beggContinuity}
                      onChange={(e) => setBeggContinuity(e.target.checked)}
                    />
                    <span>Begg 连续性校正</span>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={showImputedPoints}
                      onChange={(e) => setShowImputedPoints(e.target.checked)}
                    />
                    <span>显示剪补镜像填补点 (Imputed)</span>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={showFunnelLabels}
                      onChange={(e) => setShowFunnelLabels(e.target.checked)}
                    />
                    <span>标注研究名称</span>
                  </label>
                </div>
              </div>

              {/* Egger / Begg / Trim-and-Fill KPI Cards */}
              {biasBundle.ok ? (
                <>
                  <div style={KPI_GRID_STYLE} data-testid="funnel-kpi-cards">
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        发表偏倚综合诊断结论
                      </span>
                      <strong
                        style={{
                          fontSize: 14.5,
                          color: biasBundle.result.overallBiasDetected
                            ? "#b45309"
                            : "#047857",
                        }}
                      >
                        {biasBundle.result.overallBiasDetected
                          ? "⚠️ 检出漏斗图不对称 / 潜在发表偏倚"
                          : "✅ 未检出显著漏斗图不对称"}
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        样本数 k = {biasBundle.result.studyCount} · 阈值 α ={" "}
                        {biasBundle.result.alpha}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        Egger 加权线性回归检验 (BMJ 1997)
                      </span>
                      <strong style={{ fontSize: 14.5, color: "#0f172a" }}>
                        截距 β₀ = {biasBundle.result.egger.intercept.toFixed(3)}{" "}
                        (p = {formatPVal(biasBundle.result.egger.pValueTwoTailed)})
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        t = {biasBundle.result.egger.tStat.toFixed(2)} (df ={" "}
                        {biasBundle.result.egger.df}) · 95% CI [
                        {biasBundle.result.egger.interceptCi95[0].toFixed(2)},{" "}
                        {biasBundle.result.egger.interceptCi95[1].toFixed(2)}]
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        Begg &amp; Mazumdar 秩相关检验
                      </span>
                      <strong style={{ fontSize: 14.5, color: "#0f172a" }}>
                        Kendall τ = {biasBundle.result.begg.kendallTau.toFixed(3)}{" "}
                        (p = {formatPVal(biasBundle.result.begg.pValueTwoTailed)})
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        S = {biasBundle.result.begg.scoreS} · Z ={" "}
                        {biasBundle.result.begg.zStat.toFixed(2)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        Duval-Tweedie 剪补法 ({biasBundle.result.trimAndFill.estimator})
                      </span>
                      <strong style={{ fontSize: 14.5, color: "#1d4ed8" }}>
                        缺失估计 k₀ = {biasBundle.result.trimAndFill.k0} (
                        {biasBundle.result.trimAndFill.missingSide === "left"
                          ? "左侧缺失"
                          : biasBundle.result.trimAndFill.missingSide === "right"
                            ? "右侧缺失"
                            : "对称无缺失"}
                        )
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        校正后 FE:{" "}
                        {biasBundle.result.trimAndFill.adjustedFixedEffect.effect.toFixed(
                          3,
                        )}{" "}
                        · RE:{" "}
                        {biasBundle.result.trimAndFill.adjustedRandomEffects.effect.toFixed(
                          3,
                        )}
                      </span>
                    </div>
                  </div>

                  {biasBundle.result.warnings.length > 0 && (
                    <div
                      style={{
                        ...SUB_CARD_STYLE,
                        padding: "8px 12px",
                        fontSize: 12,
                        color: "#92400e",
                        background: "rgba(254, 243, 199, 0.52)",
                        borderColor: "rgba(217, 119, 6, 0.28)",
                      }}
                    >
                      {biasBundle.result.warnings.map((w, idx) => (
                        <div key={`bias-warn-${idx}`}>• {scrub(w)}</div>
                      ))}
                    </div>
                  )}

                  {/* Standalone Funnel Plot SVG via safe <img data:image/svg+xml> */}
                  <div style={SVG_PREVIEW_FRAME_STYLE}>
                    <img
                      data-testid="funnel-plot-svg-img"
                      alt={`${scrub(forestTitle)} 发表偏倚漏斗图矢量预览`}
                      src={biasBundle.dataUri}
                      style={{
                        maxWidth: "100%",
                        height: "auto",
                        display: "block",
                      }}
                    />
                  </div>

                  {biasBundle.result.trimAndFill.imputedStudies.length > 0 && (
                    <div style={SUB_CARD_STYLE}>
                      <strong style={{ fontSize: 12.5 }}>
                        剪补法镜像填补虚拟研究明细 (k₀ ={" "}
                        {biasBundle.result.trimAndFill.imputedStudies.length}，对称中心 θ* ={" "}
                        {biasBundle.result.trimAndFill.mirrorCenterEffect.toFixed(
                          3,
                        )}
                        )
                      </strong>
                      <div className="paper-lookup-scope-row">
                        {biasBundle.result.trimAndFill.imputedStudies.map(
                          (imp, idx) => (
                            <span
                              key={`imp-${idx}`}
                              className="paper-lookup-badge paper-lookup-badge--erratum"
                            >
                              {scrub(imp.label)}: {imp.effect.toFixed(3)} (SE{" "}
                              {imp.se.toFixed(3)})
                            </span>
                          ),
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div
                  role="alert"
                  className="paper-lookup-banner"
                  style={{ margin: 0 }}
                >
                  {biasBundle.error}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: PRISMA 2020 4-Stage Systematic Review Flow Diagram SVG
             ================================================================ */}
          {activeTab === "prisma" && (
            <div
              data-testid="lookup-meta-prisma-pane"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* PRISMA Presets + Sync from initialDatabaseCounts + SVG Download */}
              <div className="paper-lookup-scope-row">
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  PRISMA 预设：
                </span>
                {PRISMA_FLOW_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="paper-lookup-action-btn"
                    data-testid={`prisma-preset-${preset.id}`}
                    onClick={() => handleApplyPrismaPreset(preset)}
                  >
                    <Icon name="library" size={12} />
                    <span>{preset.labelZh}</span>
                  </button>
                ))}

                {hasInitialDbProp && (
                  <button
                    type="button"
                    className="paper-lookup-action-btn"
                    data-testid="prisma-sync-initial-db-btn"
                    onClick={handleSyncFromInitialDbCounts}
                  >
                    <Icon name="refresh" size={12} />
                    <span>从当前检索库命中数预填</span>
                  </button>
                )}

                <button
                  type="button"
                  className="paper-lookup-action-btn"
                  data-testid="prisma-sync-meta-k-btn"
                  onClick={() => {
                    updatePrismaField("includeMetaCount", true);
                    updatePrismaField("metaAnalysisIncluded", studies.length);
                    notify(
                      `已将定量 Meta 分析研究数 (n = ${studies.length}) 同步至 PRISMA 第四阶段。`,
                    );
                  }}
                >
                  <Icon name="check" size={12} />
                  <span>同步 Meta 纳入数 (k={studies.length})</span>
                </button>

                {prismaBundle.ok && (
                  <button
                    type="button"
                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                    data-testid="prisma-download-svg-btn"
                    onClick={() => {
                      downloadText(
                        "prisma-2020-flow-diagram.svg",
                        prismaBundle.svg,
                        "image/svg+xml;charset=utf-8",
                      );
                      notify(
                        "已导出出版级 PRISMA 2020 流程图 prisma-2020-flow-diagram.svg",
                      );
                    }}
                  >
                    <Icon name="download" size={12} />
                    <span>下载 PRISMA 流程图 .svg</span>
                  </button>
                )}
              </div>

              {/* Diagram Title, Theme & Formatting Bar */}
              <div style={SUB_CARD_STYLE}>
                <div className="paper-lookup-scope-row">
                  <label className="paper-lookup-field">
                    <span>流程图主标题</span>
                    <input
                      type="text"
                      className="paper-lookup-inline-filter"
                      aria-label="PRISMA 流程图主标题"
                      style={{ minWidth: 210, height: 30 }}
                      value={scrub(prismaTitle)}
                      onChange={(e) => setPrismaTitle(e.target.value)}
                    />
                  </label>

                  <label className="paper-lookup-field">
                    <span>副标题 / 检索课题</span>
                    <input
                      type="text"
                      className="paper-lookup-inline-filter"
                      aria-label="PRISMA 流程图副标题"
                      style={{ minWidth: 220, height: 30 }}
                      value={scrub(prismaSubtitle)}
                      onChange={(e) => setPrismaSubtitle(e.target.value)}
                    />
                  </label>

                  <label className="paper-lookup-field">
                    <span>出版配色主题</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="PRISMA 配色主题"
                      value={prismaTheme}
                      onChange={(e) =>
                        setPrismaTheme(e.target.value as Prisma2020SvgTheme)
                      }
                    >
                      <option value="academic">Academic 标准学术蓝金配色</option>
                      <option value="monochrome">Monochrome 期刊黑白印刷版</option>
                    </select>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={prismaShowRetrieval}
                      onChange={(e) =>
                        setPrismaShowRetrieval(e.target.checked)
                      }
                    />
                    <span>显示全文获取行</span>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={prismaThousandSep}
                      onChange={(e) =>
                        setPrismaThousandSep(e.target.checked)
                      }
                    />
                    <span>千分位分隔符</span>
                  </label>
                </div>
              </div>

              {/* 4-Stage Structured Editors */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 10,
                }}
              >
                {/* Stage 1 Editor */}
                <div style={SUB_CARD_STYLE}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <strong style={{ fontSize: 12.5 }}>
                      阶段 1：文献识别与初筛前去重 (Identification)
                    </strong>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() =>
                        updatePrismaField("databaseBreakdown", [
                          ...prismaDraft.databaseBreakdown,
                          {
                            source: `Database ${prismaDraft.databaseBreakdown.length + 1}`,
                            count: 20,
                          },
                        ])
                      }
                    >
                      <Icon name="plus" size={11} />
                      <span>添加数据库</span>
                    </button>
                  </div>

                  {prismaDraft.databaseBreakdown.map((db, idx) => (
                    <div
                      key={`prisma-db-${idx}`}
                      className="paper-lookup-scope-row"
                    >
                      <input
                        type="text"
                        className="paper-lookup-inline-filter"
                        aria-label={`数据库 ${idx + 1} 名称`}
                        style={{ flex: "1 1 130px", height: 28 }}
                        value={scrub(db.source)}
                        onChange={(e) => {
                          const next = prismaDraft.databaseBreakdown.map(
                            (item, i) =>
                              i === idx
                                ? { ...item, source: e.target.value }
                                : item,
                          );
                          updatePrismaField("databaseBreakdown", next);
                        }}
                      />
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        aria-label={`数据库 ${idx + 1} 命中数`}
                        style={{ width: 86, height: 28 }}
                        value={db.count}
                        onChange={(e) => {
                          const next = prismaDraft.databaseBreakdown.map(
                            (item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    count: Math.max(
                                      0,
                                      Math.trunc(Number(e.target.value) || 0),
                                    ),
                                  }
                                : item,
                          );
                          updatePrismaField("databaseBreakdown", next);
                        }}
                      />
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        disabled={prismaDraft.databaseBreakdown.length <= 1}
                        onClick={() =>
                          updatePrismaField(
                            "databaseBreakdown",
                            prismaDraft.databaseBreakdown.filter(
                              (_, i) => i !== idx,
                            ),
                          )
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}

                  <div className="paper-lookup-scope-row">
                    <label className="paper-lookup-field">
                      <span>注册库 (Registers)</span>
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        style={{ width: 76, height: 28 }}
                        value={prismaDraft.registerHits}
                        onChange={(e) =>
                          updatePrismaField(
                            "registerHits",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </label>
                    <label className="paper-lookup-field">
                      <span>引文追踪/其他</span>
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        style={{ width: 76, height: 28 }}
                        value={prismaDraft.otherSourceHits}
                        onChange={(e) =>
                          updatePrismaField(
                            "otherSourceHits",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </label>
                    <label className="paper-lookup-field">
                      <span>去重剔除数</span>
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        aria-label="重复文献剔除数"
                        style={{ width: 82, height: 28 }}
                        value={prismaDraft.duplicatesRemoved}
                        onChange={(e) =>
                          updatePrismaField(
                            "duplicatesRemoved",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </label>
                    <label className="paper-lookup-field">
                      <span>自动化预筛剔除</span>
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        style={{ width: 76, height: 28 }}
                        value={prismaDraft.automationIneligibleRemoved}
                        onChange={(e) =>
                          updatePrismaField(
                            "automationIneligibleRemoved",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </label>
                  </div>
                </div>

                {/* Stage 2, 3, 4 Editor */}
                <div style={SUB_CARD_STYLE}>
                  <strong style={{ fontSize: 12.5 }}>
                    阶段 2–4：初筛 (Screening)、全文资格 (Eligibility) 与最终纳入
                  </strong>

                  <div className="paper-lookup-scope-row">
                    <label className="paper-lookup-field">
                      <span>题录/摘要初筛排除</span>
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        aria-label="初筛排除文献数"
                        style={{ width: 86, height: 28 }}
                        value={prismaDraft.screeningExcluded}
                        onChange={(e) =>
                          updatePrismaField(
                            "screeningExcluded",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </label>

                    <label className="paper-lookup-field">
                      <span>全文无法获取</span>
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        style={{ width: 80, height: 28 }}
                        value={prismaDraft.reportsNotRetrieved}
                        onChange={(e) =>
                          updatePrismaField(
                            "reportsNotRetrieved",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </label>

                    <label className="paper-lookup-field">
                      <span>撤稿文献剔除 (Retracted)</span>
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        aria-label="撤稿文献剔除数"
                        style={{ width: 76, height: 28 }}
                        value={prismaDraft.retractedExcluded}
                        onChange={(e) =>
                          updatePrismaField(
                            "retractedExcluded",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    </label>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 600 }}>
                      全文精读排除原因明细：
                    </span>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() =>
                        updatePrismaField("exclusionReasons", [
                          ...prismaDraft.exclusionReasons,
                          {
                            reason: `补充排除原因 ${prismaDraft.exclusionReasons.length + 1}`,
                            count: 0,
                          },
                        ])
                      }
                    >
                      <Icon name="plus" size={11} />
                      <span>添加原因</span>
                    </button>
                  </div>

                  {prismaDraft.exclusionReasons.map((item, idx) => (
                    <div
                      key={`prisma-reason-${idx}`}
                      className="paper-lookup-scope-row"
                    >
                      <input
                        type="text"
                        className="paper-lookup-inline-filter"
                        aria-label={`全文排除原因 ${idx + 1}`}
                        style={{ flex: "1 1 160px", height: 28 }}
                        value={scrub(item.reason)}
                        onChange={(e) => {
                          const next = prismaDraft.exclusionReasons.map(
                            (r, i) =>
                              i === idx ? { ...r, reason: e.target.value } : r,
                          );
                          updatePrismaField("exclusionReasons", next);
                        }}
                      />
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        aria-label={`全文排除原因 ${idx + 1} 篇数`}
                        style={{ width: 78, height: 28 }}
                        value={item.count}
                        onChange={(e) => {
                          const next = prismaDraft.exclusionReasons.map(
                            (r, i) =>
                              i === idx
                                ? {
                                    ...r,
                                    count: Math.max(
                                      0,
                                      Math.trunc(Number(e.target.value) || 0),
                                    ),
                                  }
                                : r,
                          );
                          updatePrismaField("exclusionReasons", next);
                        }}
                      />
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        disabled={prismaDraft.exclusionReasons.length <= 1}
                        onClick={() =>
                          updatePrismaField(
                            "exclusionReasons",
                            prismaDraft.exclusionReasons.filter(
                              (_, i) => i !== idx,
                            ),
                          )
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}

                  <div className="paper-lookup-scope-row">
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 12,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={prismaDraft.includeMetaCount}
                        onChange={(e) =>
                          updatePrismaField(
                            "includeMetaCount",
                            e.target.checked,
                          )
                        }
                      />
                      <span>标注进入定量 Meta 分析子集篇数：</span>
                    </label>
                    {prismaDraft.includeMetaCount && (
                      <input
                        type="number"
                        min={0}
                        className="paper-lookup-inline-filter"
                        aria-label="定量 Meta 分析纳入篇数"
                        style={{ width: 82, height: 28 }}
                        value={prismaDraft.metaAnalysisIncluded}
                        onChange={(e) =>
                          updatePrismaField(
                            "metaAnalysisIncluded",
                            Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                          )
                        }
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* PRISMA KPI Cards + SVG Preview */}
              {prismaBundle.ok ? (
                <>
                  <div style={KPI_GRID_STYLE} data-testid="prisma-kpi-cards">
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        Stage 1 初始识别文献总数
                      </span>
                      <strong style={{ fontSize: 15, color: "#0f172a" }}>
                        n = {prismaBundle.counts.totalIdentified}
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        去重率 {formatPct(prismaBundle.counts.rates.deduplicationRate)} (去重{" "}
                        {prismaBundle.counts.duplicatesRemoved} 篇)
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        Stage 2 题录/摘要初筛
                      </span>
                      <strong style={{ fontSize: 15, color: "#1d4ed8" }}>
                        n = {prismaBundle.counts.recordsScreened} →{" "}
                        {prismaBundle.counts.reportsSoughtForRetrieval}
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        初筛通过率{" "}
                        {formatPct(prismaBundle.counts.rates.screeningPassRate)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        Stage 3 全文资格审查
                      </span>
                      <strong style={{ fontSize: 15, color: "#0f172a" }}>
                        评估 {prismaBundle.counts.fullTextAssessed} · 排除{" "}
                        {prismaBundle.counts.totalFullTextExcluded}
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        撤稿拦截 {prismaBundle.counts.retractedExcluded} 篇 · 合格率{" "}
                        {formatPct(prismaBundle.counts.rates.eligibilityPassRate)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11.5, color: "#475569" }}>
                        Stage 4 最终纳入综述
                      </span>
                      <strong style={{ fontSize: 15, color: "#047857" }}>
                        纳入 n = {prismaBundle.counts.studiesIncluded}
                        {prismaBundle.counts.metaAnalysisIncluded !== undefined
                          ? ` (Meta n = ${prismaBundle.counts.metaAnalysisIncluded})`
                          : ""}
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#64748b" }}>
                        总纳入率{" "}
                        {formatPct(prismaBundle.counts.rates.overallInclusionRate)}
                      </span>
                    </div>
                  </div>

                  {/* Standalone PRISMA 2020 Flow Diagram SVG via safe <img data:image/svg+xml> */}
                  <div style={SVG_PREVIEW_FRAME_STYLE}>
                    <img
                      data-testid="prisma-flow-svg-img"
                      alt={`${scrub(prismaTitle)} PRISMA 2020 系统综述流程图预览`}
                      src={prismaBundle.dataUri}
                      style={{
                        maxWidth: "100%",
                        height: "auto",
                        display: "block",
                      }}
                    />
                  </div>
                </>
              ) : (
                <div
                  role="alert"
                  className="paper-lookup-banner"
                  data-testid="prisma-validation-alert"
                  style={{ margin: 0 }}
                >
                  {prismaBundle.error}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default LookupMetaAndPrismaPanel;
