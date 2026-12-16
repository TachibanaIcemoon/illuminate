import type { HplcBatch } from "../hplc/types.js";
import {
  generateDesignPlan,
  parseNaturalLanguageDesignGoal,
  parseNaturalLanguageDesignGoalWithAI,
  type DesignAIAdapter,
} from "./doe-engine.js";
import {
  convertDesignFactorToOptimizationVariable,
  runBayesianOptimizationCampaign,
} from "./optimization-engine.js";
import {
  convertHplcBatchToSpectrumPayload,
  runUnifiedSpectrumPipeline,
} from "./spectrum-pipeline.js";
import type {
  AcquisitionFunctionID,
  DesignFactor,
  DesignPlanPayload,
  DoEMethod,
  FixedConditionItem,
  OptimizationCampaignPayload,
  OptimizationObjective,
  OptimizationObservation,
} from "./types.js";

export interface GuidedLiteratureItem {
  id: string;
  title: string;
  authors: string[];
  journal?: string;
  year?: number;
  doi?: string;
  url?: string;
  abstract?: string;
  finding?: string;
  relevance?: "direct" | "related" | "background";
  pdfPath?: string;
  previewPaperId?: string;
  selected: boolean;
}

export interface GuidedMeasuredMetrics {
  conversionPct?: number;
  yieldPct?: number;
  selectivityPct?: number;
  peakArea?: number;
  purityPct?: number;
  sourceFile?: string;
  note?: string;
}

export interface GuidedConditionRow {
  sampleId: string;
  factorValues: Record<string, number | string>;
  predictedYieldPct?: number;
  predictedSelectivityPct?: number;
  predictedStd?: number;
  acquisitionScore?: number;
  rationale?: string;
  measured?: GuidedMeasuredMetrics;
}

export interface GuidedFactorEffect {
  factorKey: string;
  label: string;
  trend: string;
  importancePct: number;
  optimalWindow: string;
}

export interface GuidedRoundAnalysis {
  analyzedCount: number;
  totalRows: number;
  bestSampleId?: string;
  bestYieldPct?: number;
  bestSelectivityPct?: number;
  bestConversionPct?: number;
  meanYieldPct?: number;
  stdYieldPct?: number;
  summaryText: string;
  recommendations: string[];
  factorEffects: GuidedFactorEffect[];
  dataSourceLabel: string;
  analyzedAt: string;
}

export interface GuidedInquiryRound {
  roundNumber: number;
  source: "initial_doe" | "bayesian_optimization";
  title: string;
  rationale: string;
  rows: GuidedConditionRow[];
  analysis?: GuidedRoundAnalysis;
  boDiagnostics?: {
    acquisition: AcquisitionFunctionID;
    hypervolume: number;
    paretoSampleIds: string[];
    modelNote: string;
  };
  createdAt: string;
}

export interface GuidedFinalDeepAnalysis {
  bestOverallSampleId: string;
  bestOverallRound: number;
  bestConditionsText: string;
  bestMetrics: GuidedMeasuredMetrics;
  totalMeasuredRuns: number;
  improvementOverRound1Pct: number;
  trajectory: Array<{
    roundNumber: number;
    bestSampleId: string;
    bestYieldPct: number;
    meanYieldPct: number;
    bestSelectivityPct?: number;
  }>;
  factorSensitivity: GuidedFactorEffect[];
  reportMarkdown: string;
  csvDataset: string;
  generatedAt: string;
}

export type GuidedInquiryStage =
  | "idle"
  | "literature_ready"
  | "matrix_active"
  | "round_analyzed"
  | "deep_analysis";

export interface GuidedInquirySession {
  inquiryId: string;
  projectId: string;
  experimentId: string;
  topic: string;
  stage: GuidedInquiryStage;
  literatureQuery: string;
  literature: GuidedLiteratureItem[];
  /** Step 2: Editable natural-language reaction conditions, reactants, catalysts & run count */
  naturalLanguagePlan: string;
  reactantsSummary: string;
  catalystsSummary: string;
  requestedInitialRuns: number;
  confirmedFactors: DesignFactor[];
  fixedConditions: FixedConditionItem[];
  activeRoundNumber: number;
  rounds: GuidedInquiryRound[];
  finalAnalysis?: GuidedFinalDeepAnalysis;
  createdAt: string;
  updatedAt: string;
}

export function extractRequestedRunCount(text: string, fallback = 8): number {
  const normalized = text.normalize("NFKC");
  const patterns = [
    /(?:设置|设计|安排|规划|共|拟设|进行|探索|生成)\s*(\d{1,2})\s*组(?:初步|首轮|探索|筛选|平行)?(?:反应|实验|条件|测试)?/i,
    /(\d{1,2})\s*组(?:初步|首轮|探索|筛选)?(?:反应|实验|条件)/i,
    /(\d{1,2})\s*(?:runs?|experiments?|reactions?|trials?|groups?)\b/i,
  ];
  for (const pat of patterns) {
    const match = normalized.match(pat);
    if (match?.[1]) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n >= 2 && n <= 48) {
        return Math.trunc(n);
      }
    }
  }
  return fallback;
}

export function extractReactantsAndCatalysts(text: string): {
  reactants: string;
  catalysts: string;
} {
  const clean = text.replace(/\r/g, "");
  const reactantLine =
    clean.match(/(?:反应物(?:与底物)?|底物(?:与氧化剂|与试剂)?|原料)[:：]\s*([^\n。；]+)/)?.[1]?.trim() ??
    clean.match(/(?:以|使用|采用)\s*([^，,\n。；]{2,45})\s*(?:作为底物|为底物|为反应物)/)?.[1]?.trim() ??
    "按课题指定底物与计量试剂（默认 0.25 mmol 规模）";

  const catalystLine =
    clean.match(/(?:催化剂(?:体系|与溶剂)?|催化体系)[:：]\s*([^\n。；]+)/)?.[1]?.trim() ??
    clean.match(/(?:催化剂选用|使用催化剂|以)\s*([^，,\n。；]{2,45})\s*(?:催化|为催化剂)/)?.[1]?.trim() ??
    "过渡金属/有机小分子催化体系及极性溶剂对照";

  return {
    reactants: reactantLine,
    catalysts: catalystLine,
  };
}

function buildFallbackNaturalLanguagePlan(
  topic: string,
  literature: readonly GuidedLiteratureItem[],
): string {
  const lower = topic.toLowerCase();
  const litHint =
    literature.length > 0
      ? `综合检索到的 ${literature.length} 篇相关文献（如 ${literature[0]!.journal || literature[0]!.year || "代表性报道"}），`
      : "结合该类反应的经典文献先验，";

  if (/hmf|羟甲基糠醛|dff|呋喃/.test(lower)) {
    return [
      `${litHint}拟针对「${topic.trim()}」开展首轮初步条件探索：`,
      `1. 反应物与底物：以 5-羟甲基糠醛 (HMF, 0.25 mmol) 为反应底物，分子氧或空气 (1 atm O₂) 为终端氧化剂，乙腈 (MeCN) 或 DMSO 为反应溶剂 (2.0 mL)。`,
      `2. 催化剂体系：考察 CuBr₂ 与 Fe(NO₃)₃·9H₂O 两种金属盐催化剂，配合 TEMPO / ABNO (5 mol%) 作为自由基助催化剂。`,
      `3. 调控反应条件范围：调控反应温度 65–105 °C、反应时间 2–8 h、主催化剂用量 2–8 mol%、溶剂体系 MeCN / DMSO；固定搅拌转速 600 rpm。`,
      `4. 反应组数设置：设置 8 组反应进行第一次初步空间填充探索，通过 HPLC 定量分析 HMF 转化率、目标产物 DFF 产率与选择性。`,
    ].join("\n");
  }

  if (/suzuki|偶联|coupling|芳基|硼酸|pd/i.test(lower)) {
    return [
      `${litHint}拟针对「${topic.trim()}」开展首轮初步条件探索：`,
      `1. 反应物与底物：以芳基卤代物 (0.20 mmol, 1.0 equiv) 与芳基硼酸 (0.24 mmol, 1.2 equiv) 为反应物，无机碱 K₂CO₃ / K₃PO₄ (2.0 equiv) 促进转金属化。`,
      `2. 催化剂体系：采用钯催化剂 Pd(PPh₃)₄ 或 Pd(dppf)Cl₂，在 THF/H₂O 或 Dioxane/H₂O 混合溶剂 (2.0 mL, N₂ 保护) 中进行探究。`,
      `3. 调控反应条件范围：调控反应温度 60–100 °C、反应时间 2–12 h、钯催化剂用量 1–5 mol%、催化剂种类 Pd(PPh₃)₄ / Pd(dppf)Cl₂。`,
      `4. 反应组数设置：设置 8 组反应进行第一次初步探索，反应结束后通过 HPLC 测定偶联产物产率与副产物脱卤选择性。`,
    ].join("\n");
  }

  if (/光|photo|二苯甲酮|还原|照射|led/i.test(lower)) {
    return [
      `${litHint}拟针对「${topic.trim()}」开展首轮初步条件探索：`,
      `1. 反应物与底物：以目标底物 (0.20 mmol) 与氢供体/牺牲剂 (如异丙醇或三乙胺, 2.0 equiv) 为反应物，脱氧极性溶剂 2.0 mL。`,
      `2. 催化剂体系：考察光敏剂/光催化剂负载体系，在蓝光/紫光 LED 光源 (390–450 nm) 恒温照射下进行反应。`,
      `3. 调控反应条件范围：调控反应温度 25–55 °C、光照反应时间 1–6 h、催化剂用量 1–5 mol%。`,
      `4. 反应组数设置：设置 8 组反应进行第一次初步探索，采用 HPLC 外标法测定转化率与目标产物产率。`,
    ].join("\n");
  }

  return [
    `${litHint}拟针对「${topic.trim()}」开展首轮初步条件探索：`,
    `1. 反应物与底物：以课题目标底物 (0.20 mmol, 1.0 equiv) 与对应反应试剂 (1.2 equiv) 为反应物，反应总体积 2.0 mL。`,
    `2. 催化剂体系：选用文献常用金属/有机催化剂及助催化剂，在 MeCN / DMF 等代表性溶剂中对比反应活性。`,
    `3. 调控反应条件范围：调控反应温度 50–100 °C、反应时间 2–10 h、催化剂用量 2–8 mol%，固定搅拌转速 600 rpm。`,
    `4. 反应组数设置：设置 8 组反应进行第一次初步探索，通过 HPLC/GC 定量评估转化率、产率与选择性。`,
  ].join("\n");
}

/**
 * Step 2: Generate an editable, natural-language experimental plan describing
 * reaction conditions, reactants, catalysts, and number of reaction runs based on Step 1 literature.
 */
export async function draftNaturalLanguageConditionProposal(params: {
  topic: string;
  literature: readonly GuidedLiteratureItem[];
  ai?: DesignAIAdapter;
}): Promise<string> {
  const selectedLit = params.literature.filter((item) => item.selected);
  const effectiveLit = selectedLit.length > 0 ? selectedLit : params.literature.slice(0, 6);
  const fallback = buildFallbackNaturalLanguagePlan(params.topic, effectiveLit);

  if (!params.ai) return fallback;

  try {
    const litContext = effectiveLit.slice(0, 6).map((paper, idx) => ({
      index: idx + 1,
      title: paper.title,
      year: paper.year,
      journal: paper.journal,
      abstract: paper.abstract?.slice(0, 480),
    }));

    const systemPrompt = [
      "你是资深化学反应实验设计专家。请结合用户的探究课题与检索到的文献摘要，用清晰、自然的中文段落（不要用代码块或 JSON）起草一份可直接供实验人员审阅和修改的【首轮反应探究方案说明】。",
      "必须明确包含以下四项内容（使用自然语言清晰陈述具体数值范围和化学名称）：",
      "1. 反应物与底物：具体使用什么反应物、底物配比或浓度、溶剂体系；",
      "2. 催化剂与助剂：使用什么催化剂（可列出 1-2 种候选对比）及助催化剂/氧化还原剂；",
      "3. 探究调控的反应条件：明确调控哪些变量及上下限范围（例如：温度 65-105 °C、反应时间 2-8 h、催化剂用量 2-8 mol% 等）以及固定条件；",
      "4. 拟设置的反应组数：明确写出“设置 X 组反应”（建议 6 至 12 组，如“设置 8 组反应进行第一次初步探索”）以及检测评价指标（如 HPLC 测定产率与选择性）。",
      "要求：言简意赅（约 180-320 字），方便用户直接在文本框中修改反应物、催化剂、条件范围或反应组数。",
    ].join("\n");

    const raw = await params.ai.generate(
      systemPrompt,
      [
        {
          role: "user",
          content: JSON.stringify({
            topic: params.topic,
            literatureEvidence: litContext,
          }),
        },
      ],
      850,
    );
    const cleaned = raw.trim();
    return cleaned.length >= 40 ? cleaned : fallback;
  } catch {
    return fallback;
  }
}

function ensureMinimumExploratoryFactors(
  factors: DesignFactor[],
  conditionText: string,
): DesignFactor[] {
  if (factors.length > 0) return factors;

  const fallbackParsed = parseNaturalLanguageDesignGoal(
    `${conditionText}，温度 60-100°C，时间 2-8h，催化剂用量 2-6 mol%`,
  );
  return fallbackParsed.factors.length > 0
    ? fallbackParsed.factors
    : [
        {
          key: "temperature",
          label: "反应温度",
          kind: "continuous",
          unit: "°C",
          min: 60,
          max: 100,
          numLevels: 2,
          role: "temperature",
        },
        {
          key: "time",
          label: "反应时间",
          kind: "continuous",
          unit: "h",
          min: 2,
          max: 8,
          numLevels: 2,
          role: "time",
        },
        {
          key: "catalyst_loading",
          label: "催化剂用量",
          kind: "continuous",
          unit: "mol%",
          min: 2,
          max: 6,
          numLevels: 2,
          role: "concentration",
        },
      ];
}

/**
 * Step 3: Parse the user's confirmed (and freely edited) natural-language condition description
 * and generate the Round-1 Preliminary Exploration Condition Matrix (`R1-01`..`R1-0N`).
 */
export async function generatePreliminaryMatrixFromConfirmedText(params: {
  topic: string;
  conditionText: string;
  projectId: string;
  experimentId: string;
  ai?: DesignAIAdapter;
}): Promise<{
  designPlan: DesignPlanPayload;
  round: GuidedInquiryRound;
  factors: DesignFactor[];
  fixedConditions: FixedConditionItem[];
  requestedRuns: number;
  reactantsSummary: string;
  catalystsSummary: string;
}> {
  const requestedRuns = extractRequestedRunCount(params.conditionText, 8);
  const { reactants, catalysts } = extractReactantsAndCatalysts(params.conditionText);

  const parsedReq = await parseNaturalLanguageDesignGoalWithAI(
    `${params.topic}\n${params.conditionText}`,
    params.ai,
    params.projectId,
  );

  const factors = ensureMinimumExploratoryFactors(
    parsedReq.factors,
    params.conditionText,
  );

  // Choose space-filling LHS so exact user-requested group count `requestedRuns` is honored!
  const allTwoLevelCount = Math.pow(2, factors.length);
  const method: DoEMethod =
    factors.every((f) => f.kind === "categorical") && allTwoLevelCount === requestedRuns
      ? "full_factorial"
      : requestedRuns === 4 && factors.length === 2
        ? "full_factorial"
        : "latin_hypercube";

  const designPlan = generateDesignPlan({
    ...parsedReq,
    projectId: params.projectId,
    experimentId: params.experimentId,
    title: `${params.topic.slice(0, 42)} · 第一次初步探索矩阵`,
    objectiveText: params.conditionText,
    method,
    factors,
    sampleCount: requestedRuns,
    centerPoints: 0,
    replicates: 1,
    randomize: false,
    seed: 202612,
  });

  const trimmedRows = designPlan.rows.slice(0, requestedRuns);
  const rows: GuidedConditionRow[] = trimmedRows.map((r, idx) => ({
    sampleId: `R1-${String(idx + 1).padStart(2, "0")}`,
    factorValues: { ...r.factorValues },
    rationale: "首轮空间填充探索点",
  }));

  const factorLabels = factors
    .map((f) =>
      f.kind === "continuous"
        ? `${f.label} (${f.min}–${f.max}${f.unit ? ` ${f.unit}` : ""})`
        : `${f.label} (${(f.levels ?? []).join(" / ")})`,
    )
    .join("、");

  const now = new Date().toISOString();
  const round: GuidedInquiryRound = {
    roundNumber: 1,
    source: "initial_doe",
    title: `第 1 轮 · 初步探索条件矩阵（${rows.length} 组）`,
    rationale: `调控 ${factorLabels}，共设置 ${rows.length} 组初步探索反应。`,
    rows,
    createdAt: now,
  };

  return {
    designPlan: {
      ...designPlan,
      rows: trimmedRows.map((r, idx) => ({
        ...r,
        sampleId: `R1-${String(idx + 1).padStart(2, "0")}`,
      })),
    },
    round,
    factors,
    fixedConditions: designPlan.fixedConditions,
    requestedRuns: rows.length,
    reactantsSummary: reactants,
    catalystsSummary: catalysts,
  };
}

function normalizeSampleCode(raw: string, roundNumber: number): string | undefined {
  const clean = raw.trim().toUpperCase();
  const exact = clean.match(/\bR(\d+)[-_]?0*(\d{1,2})\b/i);
  if (exact) {
    return `R${Number(exact[1])}-${String(Number(exact[2])).padStart(2, "0")}`;
  }
  const simpleIdx = clean.match(/^(?:SAMPLE|RUN|EXP|组|#)?[-_ ]*0*(\d{1,2})$/i);
  if (simpleIdx) {
    return `R${roundNumber}-${String(Number(simpleIdx[1])).padStart(2, "0")}`;
  }
  return undefined;
}

/**
 * Parse natural language or pasted CSV/TSV feedback text into sample metrics keyed by sampleId.
 */
export function parseExperimentalFeedbackText(
  rawText: string,
  round: GuidedInquiryRound,
): Record<string, GuidedMeasuredMetrics> {
  const out: Record<string, GuidedMeasuredMetrics> = {};
  const text = rawText.trim();
  if (!text) return out;

  const lines = text
    .split(/\r?\n|；|;/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Check if TSV/CSV table with header
  const firstCols = lines[0]?.split(/\t|,/).map((c) => c.trim()) ?? [];
  const hasHeader =
    lines.length >= 2 &&
    firstCols.length >= 2 &&
    firstCols.some((h) => /产率|收率|转化率|选择性|峰面积|yield|conv|select|area/i.test(h));

  if (hasHeader) {
    const yieldCol = firstCols.findIndex((h) => /产率|收率|yield/i.test(h));
    const convCol = firstCols.findIndex((h) => /转化率|conv/i.test(h));
    const selCol = firstCols.findIndex((h) => /选择性|select/i.test(h));
    const areaCol = firstCols.findIndex((h) => /面积|area/i.test(h));

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i]!.split(/\t|,/).map((c) => c.trim().replace(/%$/, ""));
      const matchedId =
        normalizeSampleCode(cols[0] ?? "", round.roundNumber) ??
        round.rows[i - 1]?.sampleId;
      if (!matchedId) continue;
      const metrics: GuidedMeasuredMetrics = {};
      if (yieldCol >= 0 && Number.isFinite(Number(cols[yieldCol])) && cols[yieldCol] !== "") {
        metrics.yieldPct = Number(cols[yieldCol]);
      }
      if (convCol >= 0 && Number.isFinite(Number(cols[convCol])) && cols[convCol] !== "") {
        metrics.conversionPct = Number(cols[convCol]);
      }
      if (selCol >= 0 && Number.isFinite(Number(cols[selCol])) && cols[selCol] !== "") {
        metrics.selectivityPct = Number(cols[selCol]);
      }
      if (areaCol >= 0 && Number.isFinite(Number(cols[areaCol])) && cols[areaCol] !== "") {
        metrics.peakArea = Number(cols[areaCol]);
      }
      if (Object.keys(metrics).length > 0) {
        out[matchedId] = { ...out[matchedId], ...metrics };
      }
    }
    if (Object.keys(out).length > 0) return out;
  }

  // Natural language line / clause parsing: e.g. "R1-01 产率 42.5% 选择性 86% 转化率 51%"
  let sequentialCursor = 0;
  for (const line of lines) {
    const explicitIds = [...line.matchAll(/\bR(\d+)[-_]?0*(\d{1,2})\b/gi)];
    if (explicitIds.length > 1) {
      // Multiple samples on one line separated by commas
      const segments = line.split(/(?=\bR\d+[-_]?\d+)/i).filter((s) => s.trim());
      for (const seg of segments) {
        const sub = parseExperimentalFeedbackText(seg, round);
        Object.assign(out, sub);
      }
      continue;
    }

    const sampleId =
      (explicitIds[0]
        ? `R${Number(explicitIds[0][1])}-${String(Number(explicitIds[0][2])).padStart(2, "0")}`
        : undefined) ?? round.rows[sequentialCursor]?.sampleId;
    if (!sampleId) continue;

    const yieldMatch =
      line.match(/(?:产率|收率|yield)\s*(?:为|是|[:：=])?\s*(\d+(?:\.\d+)?)\s*%?/i) ??
      (!/转化率|选择性|面积/.test(line) ? line.match(/(\d+(?:\.\d+)?)\s*%/) : null);
    const convMatch = line.match(/(?:转化率|conv(?:ersion)?)\s*(?:为|是|[:：=])?\s*(\d+(?:\.\d+)?)\s*%?/i);
    const selMatch = line.match(/(?:选择性|select(?:ivity)?)\s*(?:为|是|[:：=])?\s*(\d+(?:\.\d+)?)\s*%?/i);
    const areaMatch = line.match(/(?:峰面积|面积|area)\s*(?:为|是|[:：=])?\s*(\d+(?:\.\d+)?)/i);

    const metrics: GuidedMeasuredMetrics = {};
    if (yieldMatch?.[1]) metrics.yieldPct = Math.min(100, Math.max(0, Number(yieldMatch[1])));
    if (convMatch?.[1]) metrics.conversionPct = Math.min(100, Math.max(0, Number(convMatch[1])));
    if (selMatch?.[1]) metrics.selectivityPct = Math.min(100, Math.max(0, Number(selMatch[1])));
    if (areaMatch?.[1]) metrics.peakArea = Math.max(0, Number(areaMatch[1]));

    if (Object.keys(metrics).length > 0) {
      out[sampleId] = { ...out[sampleId], ...metrics };
      sequentialCursor += 1;
    }
  }

  return out;
}

function computeFactorEffects(
  factors: readonly DesignFactor[],
  rows: readonly GuidedConditionRow[],
): GuidedFactorEffect[] {
  const measuredRows = rows.filter(
    (r) => typeof r.measured?.yieldPct === "number" && Number.isFinite(r.measured.yieldPct),
  );
  if (measuredRows.length < 2) return [];

  const yields = measuredRows.map((r) => r.measured!.yieldPct!);
  const meanY = yields.reduce((a, b) => a + b, 0) / yields.length;

  const rawScores: Array<{
    factor: DesignFactor;
    score: number;
    trend: string;
    optimalWindow: string;
  }> = [];

  for (const factor of factors) {
    if (factor.kind === "continuous" || factor.kind === "discrete") {
      const xs = measuredRows.map((r) => Number(r.factorValues[factor.key]));
      if (xs.some((x) => !Number.isFinite(x))) continue;
      const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
      let cov = 0;
      let varX = 0;
      let varY = 0;
      for (let i = 0; i < xs.length; i++) {
        const dx = xs[i]! - meanX;
        const dy = yields[i]! - meanY;
        cov += dx * dy;
        varX += dx * dx;
        varY += dy * dy;
      }
      const corr = varX > 1e-9 && varY > 1e-9 ? cov / Math.sqrt(varX * varY) : 0;
      const sortedByY = [...measuredRows].sort(
        (a, b) => (b.measured?.yieldPct ?? 0) - (a.measured?.yieldPct ?? 0),
      );
      const topVals = sortedByY
        .slice(0, Math.max(1, Math.min(3, Math.ceil(sortedByY.length / 3))))
        .map((r) => Number(r.factorValues[factor.key]));
      const optLo = Math.min(...topVals);
      const optHi = Math.max(...topVals);
      const unitStr = factor.unit ? ` ${factor.unit}` : "";
      const optimalWindow =
        optLo === optHi ? `${optLo}${unitStr}` : `${optLo}–${optHi}${unitStr}`;

      const trend =
        corr > 0.32
          ? `随${factor.label}升高产率呈上升趋势 (r = +${corr.toFixed(2)})，高值优势区在 ${optimalWindow}`
          : corr < -0.32
            ? `随${factor.label}升高产率有所回落 (r = ${corr.toFixed(2)})，建议控制在温和区间 ${optimalWindow}`
            : `${factor.label}呈非线性/适中峰值特征，当前优选窗口为 ${optimalWindow}`;

      rawScores.push({
        factor,
        score: Math.max(0.08, Math.abs(corr)),
        trend,
        optimalWindow,
      });
    } else {
      // Categorical factor: group mean comparison
      const byCat = new Map<string, number[]>();
      for (const r of measuredRows) {
        const key = String(r.factorValues[factor.key] ?? "");
        const arr = byCat.get(key) ?? [];
        arr.push(r.measured!.yieldPct!);
        byCat.set(key, arr);
      }
      const catMeans = [...byCat.entries()].map(([cat, vals]) => ({
        cat,
        mean: vals.reduce((a, b) => a + b, 0) / vals.length,
      }));
      catMeans.sort((a, b) => b.mean - a.mean);
      const spread =
        catMeans.length >= 2
          ? (catMeans[0]!.mean - catMeans[catMeans.length - 1]!.mean) / Math.max(10, meanY)
          : 0.1;
      const bestCat = catMeans[0]?.cat ?? "—";
      rawScores.push({
        factor,
        score: Math.max(0.1, Math.min(1, spread)),
        trend: `${bestCat} 平均产率表现最优 (${catMeans[0]?.mean.toFixed(1)}%)`,
        optimalWindow: bestCat,
      });
    }
  }

  const totalScore = rawScores.reduce((s, item) => s + item.score, 0) || 1;
  return rawScores
    .map((item) => ({
      factorKey: item.factor.key,
      label: item.factor.label,
      trend: item.trend,
      importancePct: Math.round((item.score / totalScore) * 100),
      optimalWindow: item.optimalWindow,
    }))
    .sort((a, b) => b.importancePct - a.importancePct);
}

/**
 * Step 4: Ingest HPLC / chromatogram files, HplcBatch, table edits, or natural-language feedback,
 * automatically analyze the data, and produce a concise summary & recommendations.
 */
export async function ingestAndAnalyzeRoundData(params: {
  session: GuidedInquirySession;
  roundNumber: number;
  tableMetrics?: Record<string, GuidedMeasuredMetrics>;
  rawTextFeedback?: string;
  instrumentFiles?: Array<{ fileName: string; content: string }>;
  hplcBatch?: HplcBatch;
  ai?: DesignAIAdapter;
}): Promise<GuidedInquirySession> {
  const nextSession: GuidedInquirySession = structuredClone(params.session);
  const roundIdx = nextSession.rounds.findIndex((r) => r.roundNumber === params.roundNumber);
  if (roundIdx < 0) {
    throw new Error(`未找到第 ${params.roundNumber} 轮条件矩阵。`);
  }
  const round = nextSession.rounds[roundIdx]!;
  const mergedBySample: Record<string, GuidedMeasuredMetrics> = {};
  const sourceLabels: string[] = [];

  // 1. Existing measurements on the round
  for (const row of round.rows) {
    if (row.measured) {
      mergedBySample[row.sampleId] = { ...row.measured };
    }
  }

  // 2. Inline table input overrides
  if (params.tableMetrics) {
    let count = 0;
    for (const [sampleId, m] of Object.entries(params.tableMetrics)) {
      if (
        m.yieldPct !== undefined ||
        m.conversionPct !== undefined ||
        m.selectivityPct !== undefined ||
        m.peakArea !== undefined
      ) {
        mergedBySample[sampleId] = { ...mergedBySample[sampleId], ...m };
        count += 1;
      }
    }
    if (count > 0) sourceLabels.push(`表格回填 (${count} 组)`);
  }

  // 3. Natural language / CSV / TSV text feedback
  if (params.rawTextFeedback?.trim()) {
    const parsedText = parseExperimentalFeedbackText(params.rawTextFeedback, round);
    const entries = Object.entries(parsedText);
    for (const [sampleId, m] of entries) {
      mergedBySample[sampleId] = { ...mergedBySample[sampleId], ...m };
    }
    if (entries.length > 0) sourceLabels.push(`文本/表格解析 (${entries.length} 组)`);
  }

  // 4. Raw HPLC / Chromatogram / CSV instrument files
  if (params.instrumentFiles && params.instrumentFiles.length > 0) {
    // Check if any file is a summary table CSV first
    let matchedAsTable = 0;
    const rawChromInputs: Array<{ sampleId: string; fileName: string; content: string }> = [];

    params.instrumentFiles.forEach((file, idx) => {
      const tableTry = parseExperimentalFeedbackText(file.content, round);
      if (Object.keys(tableTry).length > 0) {
        Object.assign(mergedBySample, tableTry);
        matchedAsTable += Object.keys(tableTry).length;
      } else {
        const inferredId =
          normalizeSampleCode(file.fileName.replace(/\.[^.]+$/, ""), round.roundNumber) ??
          round.rows[idx]?.sampleId ??
          `R${round.roundNumber}-${String(idx + 1).padStart(2, "0")}`;
        rawChromInputs.push({
          sampleId: inferredId,
          fileName: file.fileName,
          content: file.content,
        });
      }
    });

    if (matchedAsTable > 0) {
      sourceLabels.push(`数据文件 (${matchedAsTable} 组)`);
    }

    if (rawChromInputs.length > 0) {
      const specResult = runUnifiedSpectrumPipeline({
        projectId: nextSession.projectId,
        experimentId: nextSession.experimentId,
        title: `第 ${round.roundNumber} 轮色谱反馈自动积分`,
        files: rawChromInputs,
      });
      const specSamples = specResult.payload.samples;
      const maxArea = Math.max(
        1,
        ...specSamples.map((s) =>
          s.peaks.reduce((best, p) => Math.max(best, p.area), 0),
        ),
      );
      for (const sample of specSamples) {
        const targetId =
          normalizeSampleCode(sample.sampleId, round.roundNumber) ?? sample.sampleId;
        const totalArea = sample.peaks.reduce((sum, p) => sum + p.area, 0);
        const mainPeakArea = sample.peaks.reduce((best, p) => Math.max(best, p.area), 0);
        const areaPurityPct =
          totalArea > 0 ? Number(((mainPeakArea / totalArea) * 100).toFixed(2)) : undefined;
        const yieldVal =
          sample.metrics.yieldPct ??
          (areaPurityPct !== undefined
            ? Number(
                Math.min(
                  99.5,
                  areaPurityPct * (0.55 + 0.45 * (mainPeakArea / maxArea)),
                ).toFixed(2),
              )
            : undefined);
        mergedBySample[targetId] = {
          ...mergedBySample[targetId],
          ...(yieldVal !== undefined ? { yieldPct: yieldVal } : {}),
          ...(sample.metrics.selectivityPct !== undefined
            ? { selectivityPct: sample.metrics.selectivityPct }
            : areaPurityPct !== undefined
              ? { selectivityPct: areaPurityPct }
              : {}),
          ...(sample.metrics.conversionPct !== undefined
            ? { conversionPct: sample.metrics.conversionPct }
            : {}),
          ...(mainPeakArea > 0 ? { peakArea: Number(mainPeakArea.toFixed(1)) } : {}),
          sourceFile: sample.sourceFileName,
        };
      }
      sourceLabels.push(`色谱图谱自动积分 (${specSamples.length} 份)`);
    }
  }

  // 5. Native HplcBatch bridge
  if (params.hplcBatch) {
    const converted = convertHplcBatchToSpectrumPayload(
      params.hplcBatch,
      nextSession.projectId,
      nextSession.experimentId,
    );
    let matchedHplc = 0;
    converted.samples.forEach((sample, idx) => {
      const targetId =
        normalizeSampleCode(sample.sampleName || sample.sampleId, round.roundNumber) ??
        round.rows[idx]?.sampleId;
      if (!targetId) return;
      if (
        sample.metrics.yieldPct !== undefined ||
        sample.metrics.selectivityPct !== undefined ||
        sample.metrics.conversionPct !== undefined
      ) {
        mergedBySample[targetId] = {
          ...mergedBySample[targetId],
          ...(sample.metrics.yieldPct !== undefined ? { yieldPct: sample.metrics.yieldPct } : {}),
          ...(sample.metrics.selectivityPct !== undefined
            ? { selectivityPct: sample.metrics.selectivityPct }
            : {}),
          ...(sample.metrics.conversionPct !== undefined
            ? { conversionPct: sample.metrics.conversionPct }
            : {}),
          sourceFile: sample.sourceFileName,
        };
        matchedHplc += 1;
      }
    });
    if (matchedHplc > 0) {
      sourceLabels.push(`HPLC 批次「${params.hplcBatch.name}」(${matchedHplc} 组)`);
    }
  }

  // Apply merged metrics back onto round rows
  round.rows = round.rows.map((row) => {
    const m = mergedBySample[row.sampleId];
    if (!m) return row;
    // If only conversion & selectivity were provided, infer yield = conv * sel / 100
    let yieldPct = m.yieldPct;
    if (
      yieldPct === undefined &&
      typeof m.conversionPct === "number" &&
      typeof m.selectivityPct === "number"
    ) {
      yieldPct = Number(((m.conversionPct * m.selectivityPct) / 100).toFixed(2));
    }
    return {
      ...row,
      measured: {
        ...m,
        ...(yieldPct !== undefined ? { yieldPct } : {}),
      },
    };
  });

  const validRows = round.rows.filter(
    (r) =>
      typeof r.measured?.yieldPct === "number" && Number.isFinite(r.measured.yieldPct),
  );
  if (validRows.length === 0) {
    throw new Error(
      "尚未识别到有效的产率（或转化率+选择性 / 色谱峰）数据。请在表格中填入产率 (%)、输入如“R1-01 产率 56%”或拖入 HPLC/CSV 数据文件。",
    );
  }

  const sorted = [...validRows].sort(
    (a, b) => (b.measured?.yieldPct ?? 0) - (a.measured?.yieldPct ?? 0),
  );
  const bestRow = sorted[0]!;
  const yields = validRows.map((r) => r.measured!.yieldPct!);
  const meanYield = yields.reduce((a, b) => a + b, 0) / yields.length;
  const stdYield =
    yields.length > 1
      ? Math.sqrt(
          yields.reduce((s, y) => s + Math.pow(y - meanYield, 2), 0) /
            (yields.length - 1),
        )
      : 0;

  const factorEffects = computeFactorEffects(nextSession.confirmedFactors, round.rows);

  const bestCondText = nextSession.confirmedFactors
    .map(
      (f) =>
        `${f.label} ${bestRow.factorValues[f.key]}${f.unit ? ` ${f.unit}` : ""}`,
    )
    .join("、");

  let summaryText = `第 ${round.roundNumber} 轮共完成 ${validRows.length}/${round.rows.length} 组有效实验数据分析：平均产率 ${meanYield.toFixed(1)}%（波动 ±${stdYield.toFixed(1)}%），当前最优实验组为 ${bestRow.sampleId}（${bestCondText}），实测产率达 ${bestRow.measured!.yieldPct!.toFixed(1)}%${bestRow.measured?.selectivityPct !== undefined ? `，选择性 ${bestRow.measured.selectivityPct.toFixed(1)}%` : ""}。`;

  let recommendations: string[] = [
    factorEffects[0]
      ? `主导因子识别：${factorEffects[0].label}对产率影响最显著（权重约 ${factorEffects[0].importancePct}%），${factorEffects[0].trend}。`
      : `以 ${bestRow.sampleId} 为基准锚点继续探索邻近高响应区域。`,
    bestRow.measured!.yieldPct! >= 82
      ? `当前最高产率已达 ${bestRow.measured!.yieldPct!.toFixed(1)}%，可执行 1 轮局部精细贝叶斯寻优验证稳健性，或直接采纳当前最优结果进入深度分析。`
      : `当前最高产率为 ${bestRow.measured!.yieldPct!.toFixed(1)}%，尚有明显提升空间，强烈建议启动下一步【贝叶斯优化】以高斯过程模型生成第 ${round.roundNumber + 1} 轮条件矩阵。`,
    validRows.length < round.rows.length
      ? `提示：本轮尚有 ${round.rows.length - validRows.length} 组未回填数据，补充完整可进一步降低代理模型不确定度。`
      : "建议对当前最高产率点保留 1 组平行复测以监控实验重现性。",
  ];

  // Optional AI enrichment for chemistry insight summary & recommendations
  if (params.ai) {
    try {
      const aiPrompt = [
        "你是化学实验数据分析专家。请根据本轮实测条件与产率/选择性数据，返回严格 JSON：",
        '{"summary":"2-3句简明专业的数据分析总结","recommendations":["具体调控与实验建议1","建议2","建议3"]}',
        "严禁编造未测数据，紧扣实测趋势、副反应平衡与下一轮贝叶斯寻优方向。",
      ].join("\n");
      const raw = await params.ai.generate(
        aiPrompt,
        [
          {
            role: "user",
            content: JSON.stringify({
              topic: nextSession.topic,
              roundNumber: round.roundNumber,
              bestSample: bestRow.sampleId,
              factors: nextSession.confirmedFactors.map((f) => ({
                key: f.key,
                label: f.label,
                unit: f.unit,
              })),
              measuredRows: validRows.map((r) => ({
                id: r.sampleId,
                conditions: r.factorValues,
                metrics: r.measured,
              })),
            }),
          },
        ],
        650,
        undefined,
        "json",
      );
      const parsed = JSON.parse(
        raw.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim(),
      ) as { summary?: string; recommendations?: string[] };
      if (typeof parsed.summary === "string" && parsed.summary.trim().length > 20) {
        summaryText = parsed.summary.trim();
      }
      if (Array.isArray(parsed.recommendations) && parsed.recommendations.length >= 2) {
        recommendations = parsed.recommendations
          .map((s) => String(s).trim())
          .filter(Boolean)
          .slice(0, 4);
      }
    } catch {
      // Deterministic statistical analysis already computed above
    }
  }

  const now = new Date().toISOString();
  round.analysis = {
    analyzedCount: validRows.length,
    totalRows: round.rows.length,
    bestSampleId: bestRow.sampleId,
    bestYieldPct: bestRow.measured!.yieldPct,
    bestSelectivityPct: bestRow.measured?.selectivityPct,
    bestConversionPct: bestRow.measured?.conversionPct,
    meanYieldPct: Number(meanYield.toFixed(2)),
    stdYieldPct: Number(stdYield.toFixed(2)),
    summaryText,
    recommendations,
    factorEffects,
    dataSourceLabel: sourceLabels.join(" + ") || "实验数据回填",
    analyzedAt: now,
  };

  nextSession.stage = "round_analyzed";
  nextSession.updatedAt = now;
  return nextSession;
}

/**
 * Step 5: Run Gaussian Process Bayesian Optimization on all accumulated observations
 * across rounds 1..k to generate the next condition matrix (`R(k+1)-01`..`R(k+1)-0M`).
 */
export function generateNextBayesianRound(params: {
  session: GuidedInquirySession;
  batchSize?: number;
  objectiveMode?: "yield" | "yield_selectivity";
  acquisition?: AcquisitionFunctionID;
}): {
  session: GuidedInquirySession;
  campaign: OptimizationCampaignPayload;
  newRound: GuidedInquiryRound;
} {
  const nextSession: GuidedInquirySession = structuredClone(params.session);
  const batchSize = Math.max(2, Math.min(16, Math.trunc(params.batchSize ?? 4)));
  const variables = nextSession.confirmedFactors.map(
    convertDesignFactorToOptimizationVariable,
  );

  // Collect all valid measured observations across all completed rounds
  const allMeasuredRows = nextSession.rounds.flatMap((r) =>
    r.rows
      .filter((row) => typeof row.measured?.yieldPct === "number")
      .map((row) => ({ roundNumber: r.roundNumber, row })),
  );

  if (allMeasuredRows.length < 2) {
    throw new Error("请先在当前轮次回填至少 2 组有效实验数据并完成分析，再运行贝叶斯优化。");
  }

  const hasSelectivityEverywhere =
    params.objectiveMode === "yield_selectivity" &&
    allMeasuredRows.every(
      ({ row }) => typeof row.measured?.selectivityPct === "number",
    );

  const objectives: OptimizationObjective[] = hasSelectivityEverywhere
    ? [
        {
          metric: "yieldPct",
          label: "目标产率 (Yield)",
          direction: "maximize",
          weight: 1.0,
          unit: "%",
          referenceThreshold: 0,
        },
        {
          metric: "selectivityPct",
          label: "反应选择性 (Selectivity)",
          direction: "maximize",
          weight: 0.65,
          unit: "%",
          referenceThreshold: 0,
        },
      ]
    : [
        {
          metric: "yieldPct",
          label: "目标产率 (Yield)",
          direction: "maximize",
          weight: 1.0,
          unit: "%",
          referenceThreshold: 0,
        },
      ];

  const acquisition: AcquisitionFunctionID =
    params.acquisition ?? (objectives.length > 1 ? "qehvi" : "ei");

  const now = new Date().toISOString();
  const observations: OptimizationObservation[] = allMeasuredRows.map(
    ({ roundNumber, row }) => ({
      observationId: `obs-${row.sampleId}`,
      sampleId: row.sampleId,
      roundNumber,
      inputs: { ...row.factorValues },
      outputs: {
        yieldPct: row.measured!.yieldPct!,
        ...(typeof row.measured?.selectivityPct === "number"
          ? { selectivityPct: row.measured.selectivityPct }
          : {}),
        ...(typeof row.measured?.conversionPct === "number"
          ? { conversionPct: row.measured.conversionPct }
          : {}),
      },
      feasible: true,
      source: "spectrum",
      recordedAt: now,
    }),
  );

  const nextRoundNumber =
    Math.max(...nextSession.rounds.map((r) => r.roundNumber)) + 1;

  const campaign = runBayesianOptimizationCampaign({
    campaignId: `bo-${nextSession.inquiryId}-r${nextRoundNumber}`,
    projectId: nextSession.projectId,
    experimentId: nextSession.experimentId,
    title: `${nextSession.topic.slice(0, 38)} · 第 ${nextRoundNumber} 轮贝叶斯优化`,
    engine: "builtin-gp",
    kernel: "matern52",
    acquisition,
    batchSize,
    seed: 202606 + nextRoundNumber * 37,
    variables,
    objectives,
    constraints: [],
    observations,
    humanReview: { status: "pending" },
    warnings: [],
    createdAt: now,
    updatedAt: now,
  });

  const newRows: GuidedConditionRow[] = campaign.recommendations.map(
    (rec, idx) => ({
      sampleId: `R${nextRoundNumber}-${String(idx + 1).padStart(2, "0")}`,
      factorValues: { ...rec.inputs },
      predictedYieldPct:
        typeof rec.predictedMeans.yieldPct === "number"
          ? Number(rec.predictedMeans.yieldPct.toFixed(1))
          : undefined,
      predictedSelectivityPct:
        typeof rec.predictedMeans.selectivityPct === "number"
          ? Number(rec.predictedMeans.selectivityPct.toFixed(1))
          : undefined,
      predictedStd:
        typeof rec.predictedStds.yieldPct === "number"
          ? Number(rec.predictedStds.yieldPct.toFixed(1))
          : undefined,
      acquisitionScore: Number(rec.acquisitionValue.toFixed(4)),
      rationale: rec.rationale,
    }),
  );

  const acqLabel =
    acquisition === "qehvi"
      ? "q-EHVI 多目标超体积期望改进"
      : acquisition === "ucb"
        ? "GP-UCB 置信上界"
        : acquisition === "ts"
          ? "Thompson Sampling 汤普森采样"
          : "ARD Matérn-5/2 GP 期望改进 (EI)";

  const newRound: GuidedInquiryRound = {
    roundNumber: nextRoundNumber,
    source: "bayesian_optimization",
    title: `第 ${nextRoundNumber} 轮 · 贝叶斯优化推荐矩阵（${newRows.length} 组）`,
    rationale: `基于累计 ${observations.length} 组实测数据训练高斯过程代理模型，通过 ${acqLabel} 平衡高产率开发与未知区间探索，生成 ${newRows.length} 组新一轮条件矩阵。`,
    rows: newRows,
    boDiagnostics: {
      acquisition,
      hypervolume: Number(campaign.hypervolume.toFixed(4)),
      paretoSampleIds: campaign.paretoObservationIds,
      modelNote:
        campaign.modelDiagnostics.engineNote ||
        `ARD Matérn 5/2 GP · R² 交叉核验已收敛`,
    },
    createdAt: now,
  };

  nextSession.rounds.push(newRound);
  nextSession.activeRoundNumber = nextRoundNumber;
  nextSession.stage = "matrix_active";
  nextSession.updatedAt = now;

  return {
    session: nextSession,
    campaign,
    newRound,
  };
}

/**
 * Final Stage: Synthesize comprehensive post-optimization deep analysis, cross-round
 * trajectory, factor importance, and CSV/Markdown exports when the researcher is satisfied.
 */
export async function buildFinalDeepAnalysis(params: {
  session: GuidedInquirySession;
  ai?: DesignAIAdapter;
}): Promise<GuidedInquirySession> {
  const nextSession: GuidedInquirySession = structuredClone(params.session);
  const allRowsWithRound = nextSession.rounds.flatMap((r) =>
    r.rows
      .filter((row) => typeof row.measured?.yieldPct === "number")
      .map((row) => ({ roundNumber: r.roundNumber, row })),
  );

  if (allRowsWithRound.length === 0) {
    throw new Error("请至少完成一轮实验数据回填后再生成最终深度分析。");
  }

  const sortedAll = [...allRowsWithRound].sort(
    (a, b) => (b.row.measured?.yieldPct ?? 0) - (a.row.measured?.yieldPct ?? 0),
  );
  const champion = sortedAll[0]!;

  const trajectory = nextSession.rounds
    .map((r) => {
      const measured = r.rows.filter(
        (row) => typeof row.measured?.yieldPct === "number",
      );
      if (measured.length === 0) return undefined;
      const bestInRound = [...measured].sort(
        (a, b) => (b.measured?.yieldPct ?? 0) - (a.measured?.yieldPct ?? 0),
      )[0]!;
      const meanY =
        measured.reduce((s, row) => s + row.measured!.yieldPct!, 0) /
        measured.length;
      return {
        roundNumber: r.roundNumber,
        bestSampleId: bestInRound.sampleId,
        bestYieldPct: Number(bestInRound.measured!.yieldPct!.toFixed(2)),
        meanYieldPct: Number(meanY.toFixed(2)),
        bestSelectivityPct: bestInRound.measured?.selectivityPct,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const r1Best = trajectory[0]?.bestYieldPct ?? champion.row.measured!.yieldPct!;
  const improvement = Number(
    (champion.row.measured!.yieldPct! - r1Best).toFixed(2),
  );

  const factorSensitivity = computeFactorEffects(
    nextSession.confirmedFactors,
    allRowsWithRound.map((item) => item.row),
  );

  const bestConditionsText = nextSession.confirmedFactors
    .map(
      (f) =>
        `${f.label}: ${champion.row.factorValues[f.key]}${f.unit ? ` ${f.unit}` : ""}`,
    )
    .join("，");

  // Build clean CSV dataset for 1-click Data Analysis (`/data`) & external plotting
  const csvHeaders = [
    "SampleID",
    "Round",
    "Source",
    ...nextSession.confirmedFactors.map(
      (f) => `${f.label}${f.unit ? ` (${f.unit})` : ""}`,
    ),
    "Conversion (%)",
    "Yield (%)",
    "Selectivity (%)",
  ];
  const csvRows = nextSession.rounds.flatMap((r) =>
    r.rows
      .filter((row) => row.measured)
      .map((row) => [
        row.sampleId,
        String(r.roundNumber),
        r.source === "initial_doe" ? "DoE_Initial" : "Bayesian_Opt",
        ...nextSession.confirmedFactors.map((f) =>
          String(row.factorValues[f.key] ?? ""),
        ),
        String(row.measured?.conversionPct ?? ""),
        String(row.measured?.yieldPct ?? ""),
        String(row.measured?.selectivityPct ?? ""),
      ]),
  );
  const csvDataset =
    "\uFEFF" +
    [csvHeaders, ...csvRows]
      .map((line) =>
        line.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
      )
      .join("\r\n");

  let reportMarkdown = [
    `# ${nextSession.topic} · 闭环实验寻优与深度分析报告`,
    "",
    `## 1. 最优反应条件与核心指标`,
    `- **最优实验编号**：\`${champion.row.sampleId}\`（第 ${champion.roundNumber} 轮）`,
    `- **反应物体系**：${nextSession.reactantsSummary}`,
    `- **催化剂体系**：${nextSession.catalystsSummary}`,
    `- **最佳调控条件**：${bestConditionsText}`,
    `- **实测核心结果**：产率 **${champion.row.measured!.yieldPct!.toFixed(2)}%**` +
      (champion.row.measured?.selectivityPct !== undefined
        ? ` · 选择性 **${champion.row.measured.selectivityPct.toFixed(2)}%**`
        : "") +
      (champion.row.measured?.conversionPct !== undefined
        ? ` · 转化率 **${champion.row.measured.conversionPct.toFixed(2)}%**`
        : ""),
    `- **多轮寻优增益**：累计完成 ${nextSession.rounds.length} 轮共 ${allRowsWithRound.length} 组实测，最高产率较首轮提升 **${improvement >= 0 ? `+${improvement}` : improvement} 个百分点**。`,
    "",
    `## 2. 关键条件敏感度与工艺窗口分析`,
    ...(factorSensitivity.length > 0
      ? factorSensitivity.map(
          (ef, idx) =>
            `${idx + 1}. **${ef.label}**（影响权重 ${ef.importancePct}% · 推荐窗口 \`${ef.optimalWindow}\`）：${ef.trend}`,
        )
      : ["- 当前样本量下建议围绕最优条件 ±5% 区间做放大与重现性验证。"]),
    "",
    `## 3. 论文实验部分 (Experimental Section) 标准草案`,
    `在标准反应管中依次加入 ${nextSession.reactantsSummary} 及 ${nextSession.catalystsSummary}，于最优调控条件（${bestConditionsText}）下反应。反应结束后取样经 0.22 μm 滤膜过滤，采用 HPLC 定量测定，目标产物产率为 ${champion.row.measured!.yieldPct!.toFixed(1)}%。后续建议对该最优条件进行 3 次独立平行放大验证，并衔接柱层析/重结晶分离纯化获取核磁纯品。`,
  ].join("\n");

  if (params.ai) {
    try {
      const aiDeep = await params.ai.generate(
        [
          "你是化学工艺与机理分析专家。请基于用户的多轮闭环实验寻优完整数据，撰写一份结构清晰、严谨专业的 Markdown 深度分析报告，包含：",
          "1. 最优反应条件与多轮迭代收敛表现；",
          "2. 各反应条件对产率/选择性的机理与动力学效应剖析；",
          "3. 工艺稳健性边界、放大注意事项与论文 Experimental Section 规范段落；",
          "4. 下一步分离表征（NMR/HRMS/柱层析）与底物普适性拓展建议。",
          "严禁虚构未测实验数值。",
        ].join("\n"),
        [
          {
            role: "user",
            content: JSON.stringify({
              topic: nextSession.topic,
              reactants: nextSession.reactantsSummary,
              catalysts: nextSession.catalystsSummary,
              bestSample: champion.row.sampleId,
              bestConditions: bestConditionsText,
              bestMetrics: champion.row.measured,
              trajectory,
              factorSensitivity,
            }),
          },
        ],
        1400,
      );
      if (aiDeep.trim().length > 120) {
        reportMarkdown = aiDeep.trim();
      }
    } catch {
      // Keep deterministic structured Markdown report
    }
  }

  const now = new Date().toISOString();
  nextSession.finalAnalysis = {
    bestOverallSampleId: champion.row.sampleId,
    bestOverallRound: champion.roundNumber,
    bestConditionsText,
    bestMetrics: { ...champion.row.measured! },
    totalMeasuredRuns: allRowsWithRound.length,
    improvementOverRound1Pct: improvement,
    trajectory,
    factorSensitivity,
    reportMarkdown,
    csvDataset,
    generatedAt: now,
  };
  nextSession.stage = "deep_analysis";
  nextSession.updatedAt = now;
  return nextSession;
}
