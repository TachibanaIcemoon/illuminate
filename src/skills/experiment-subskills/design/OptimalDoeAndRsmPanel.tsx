import React, { useCallback, useMemo, useState } from "react";
import {
  expandModelTerms,
  generateCandidateGrid,
  selectFedorovDOptimalDesign,
  type FedorovComparisonOperator,
  type FedorovDesignResult,
  type FedorovFactorDefinition,
  type FedorovForbiddenRule,
  type FedorovModelPreset,
} from "../../../shared/scientific-engines/chemometrics/fedorovDOptimalDesign";
import {
  analyzeRsmExperiment,
  evaluateQuadraticRsm,
  generateBoxBehnkenDesign,
  generateCentralCompositeDesign,
  quadraticParameterCount,
  type CcdAlphaPreset,
  type RsmDesignTable,
  type RsmFactorSpec,
  type StationaryPointClassification,
} from "../../../shared/scientific-engines/chemometrics/rsmBoxBehnkenCcdContour";
import {
  compareYieldVarianceStabilizers,
  fitBoxCoxYieldTransform,
  fitSmithsonVerkuilenLogit,
  type BoxCoxYieldResult,
  type SmithsonVerkuilenLogitResult,
  type VarianceEstimatorKind,
  type YieldScale,
  type YieldTransformComparisonResult,
} from "../../../shared/scientific-engines/chemometrics/logitBoxCoxYieldTransform";

export type OptimalDoeAndRsmTabId = "fedorov" | "rsm" | "transform";

export interface OptimalDoeAndRsmPanelProps {
  /** Initial active sub-tab (defaults to "fedorov"). */
  readonly initialTab?: OptimalDoeAndRsmTabId;
  /** Whether the collapsible Liquid Glass workbench starts expanded (defaults to true). */
  readonly defaultExpanded?: boolean;
  /** Optional reaction or campaign title passed from DesignWorkspace. */
  readonly projectTitle?: string;
  /** Optional initial Fedorov D-Optimal preset ID. */
  readonly initialFedorovPresetId?: string;
  /** Optional initial RSM Box-Behnken / CCD preset ID. */
  readonly initialRsmPresetId?: string;
  /** Optional initial Bounded-Yield Transform preset ID. */
  readonly initialTransformPresetId?: string;
}

// ============================================================================
// Sub-Tab 1 Types & Wet-Lab Presets: Safety-Constrained Fedorov D-Optimal DoE
// ============================================================================

interface EditableFedorovFactorRow {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  readonly levelsCsv: string;
}

interface EditableZoneSafetyRule {
  readonly enabled: boolean;
  readonly factorA: string;
  readonly opA: FedorovComparisonOperator;
  readonly thresholdA: number;
  readonly factorB: string;
  readonly opB: FedorovComparisonOperator;
  readonly thresholdB: number;
  readonly reason: string;
}

interface EditableLinearSafetyRule {
  readonly enabled: boolean;
  readonly factorA: string;
  readonly coeffA: number;
  readonly factorB: string;
  readonly coeffB: number;
  readonly operator: FedorovComparisonOperator;
  readonly threshold: number;
  readonly reason: string;
}

interface FedorovPresetConfig {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly description: string;
  readonly factors: readonly EditableFedorovFactorRow[];
  readonly model: FedorovModelPreset;
  readonly nRuns: number;
  readonly allowReplicates: boolean;
  readonly coding: "range" | "none";
  readonly nStarts: number;
  readonly lockedIndicesCsv: string;
  readonly zoneRule: EditableZoneSafetyRule;
  readonly linearRule: EditableLinearSafetyRule;
}

const FEDOROV_PRESETS: readonly FedorovPresetConfig[] = [
  {
    id: "autoclave-hmf",
    label: "高压釜 HMF → DMF 加氢脱氧 (T/P 热失控禁区)",
    badge: "3F · Quadratic · MAWP Safety",
    description:
      "Ru/C 催化 5-HMF 高压加氢制 2,5-二甲基呋喃：剔除高温高压同时触发的釜体超压/呋喃开环焦化角点，并锁定 2 组历史探路实验。",
    factors: [
      { id: "ff-t", name: "Temperature", unit: "°C", levelsCsv: "100, 140, 180" },
      { id: "ff-p", name: "H2_Pressure", unit: "bar", levelsCsv: "5, 15, 30" },
      { id: "ff-c", name: "Ru_Loading", unit: "mol%", levelsCsv: "0.5, 1.5, 3.0" },
    ],
    model: "quadratic",
    nRuns: 12,
    allowReplicates: false,
    coding: "range",
    nStarts: 5,
    lockedIndicesCsv: "0, 13",
    zoneRule: {
      enabled: true,
      factorA: "Temperature",
      opA: ">=",
      thresholdA: 180,
      factorB: "H2_Pressure",
      opB: ">=",
      thresholdB: 30,
      reason: "高压釜 MAWP 超压与呋喃环热裂解失控禁区 (T ≥ 180 °C & P ≥ 30 bar)",
    },
    linearRule: {
      enabled: true,
      factorA: "Temperature",
      coeffA: 1,
      factorB: "Ru_Loading",
      coeffB: 12,
      operator: ">=",
      threshold: 215,
      reason: "高载量催化绝热放热速率上限 (T + 12·Ru ≥ 215)",
    },
  },
  {
    id: "suzuki-4f",
    label: "四因子双相 Suzuki–Miyaura 偶联筛选",
    badge: "4F · Interaction · Protodeboronation",
    description:
      "芳基氯与杂环硼酸双相偶联：约束高温强碱下快速脱硼酸与钯黑聚沉失效区，在 72 个可行候选中优选 14 轮交互作用实验。",
    factors: [
      { id: "sf-t", name: "Temperature", unit: "°C", levelsCsv: "60, 85, 110" },
      { id: "sf-pd", name: "Pd_Catalyst", unit: "mol%", levelsCsv: "0.2, 1.0, 2.5" },
      { id: "sf-b", name: "K3PO4_Base", unit: "eq", levelsCsv: "1.2, 2.0, 3.0" },
      { id: "sf-w", name: "Water_Frac", unit: "vol%", levelsCsv: "5, 15, 30" },
    ],
    model: "interaction",
    nRuns: 14,
    allowReplicates: false,
    coding: "range",
    nStarts: 5,
    lockedIndicesCsv: "0, 40",
    zoneRule: {
      enabled: true,
      factorA: "Temperature",
      opA: ">=",
      thresholdA: 110,
      factorB: "K3PO4_Base",
      opB: ">=",
      thresholdB: 3.0,
      reason: "高温强碱加速杂环硼酸水解脱硼与 Pd 黑失活 (T ≥ 110 °C & Base ≥ 3.0 eq)",
    },
    linearRule: {
      enabled: false,
      factorA: "Temperature",
      coeffA: 1,
      factorB: "K3PO4_Base",
      coeffB: 10,
      operator: ">=",
      threshold: 145,
      reason: "线性苛刻度阈值",
    },
  },
  {
    id: "photoredox-flow",
    label: "微流控光氧化还原脱羧偶联 (允许纯误差重复)",
    badge: "3F · Quadratic · Replicated",
    description:
      "蓝光 LED 微通道停留时间与辐照强度优化：通过线性热光通量约束排除过辐照自由基二聚区，并允许顶点重复以估计纯误差。",
    factors: [
      { id: "pf-rt", name: "Residence_Time", unit: "min", levelsCsv: "2, 6, 12" },
      { id: "pf-ir", name: "Blue_LED_Flux", unit: "mW/cm²", levelsCsv: "25, 60, 100" },
      { id: "pf-cat", name: "Ir_Photocat", unit: "mol%", levelsCsv: "0.5, 1.5, 3.0" },
    ],
    model: "quadratic",
    nRuns: 13,
    allowReplicates: true,
    coding: "range",
    nStarts: 5,
    lockedIndicesCsv: "4",
    zoneRule: {
      enabled: false,
      factorA: "Residence_Time",
      opA: ">=",
      thresholdA: 12,
      factorB: "Blue_LED_Flux",
      opB: ">=",
      thresholdB: 100,
      reason: "长停留高光强副反应禁区",
    },
    linearRule: {
      enabled: true,
      factorA: "Residence_Time",
      coeffA: 1.0,
      factorB: "Blue_LED_Flux",
      coeffB: 0.1,
      operator: ">=",
      threshold: 21.5,
      reason: "微通道光热温升与自由基偶联上限 (t_R + 0.1·I ≥ 21.5)",
    },
  },
];

// ============================================================================
// Sub-Tab 2 Types & Wet-Lab Presets: Box-Behnken / CCD Quadratic RSM & Contour
// ============================================================================

interface RsmPresetConfig {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly responseLabel: string;
  readonly responseUnit: string;
  readonly designType: "box-behnken" | "central-composite";
  readonly alphaPreset: CcdAlphaPreset;
  readonly centerPoints: number;
  readonly factors: readonly RsmFactorSpec[];
  /** Evaluates realistic synthetic wet-lab response from coded coordinates & 0-based run index. */
  readonly synthesizeResponses: (table: RsmDesignTable) => number[];
}

const DETERMINISTIC_RSM_NOISE = [
  0.22, -0.28, 0.18, -0.15, 0.31, -0.24, 0.14, -0.19, 0.26, -0.21,
  0.17, -0.25, 0.29, -0.31, 0.08, -0.16, 0.23, -0.12, 0.19, -0.22,
  0.15, -0.18, 0.21, -0.14, 0.11, -0.27, 0.24, -0.13, 0.16, -0.2,
] as const;

const RSM_PRESETS: readonly RsmPresetConfig[] = [
  {
    id: "buchwald-bbd-max",
    label: "Buchwald–Hartwig C–N 偶联收率寻优 (Box-Behnken 极大值面)",
    badge: "BBD · 15 Runs · Maximum",
    responseLabel: "Isolated Yield",
    responseUnit: "%",
    designType: "box-behnken",
    alphaPreset: "rotatable",
    centerPoints: 3,
    factors: [
      { name: "Temperature", unit: "°C", low: 70, high: 110 },
      { name: "Pd_BrettPhos", unit: "mol%", low: 0.5, high: 2.5 },
      { name: "KOtBu_Base", unit: "eq", low: 1.1, high: 1.9 },
    ],
    synthesizeResponses: (table) =>
      table.runs.map((run, idx) => {
        const [x1 = 0, x2 = 0, x3 = 0] = run.coded;
        const clean =
          93.2 +
          3.1 * x1 +
          3.9 * x2 +
          1.6 * x3 -
          8.4 * x1 * x1 -
          7.2 * x2 * x2 -
          5.6 * x3 * x3 -
          2.3 * x1 * x2 +
          1.4 * x1 * x3 -
          0.9 * x2 * x3;
        const jitter = DETERMINISTIC_RSM_NOISE[idx % DETERMINISTIC_RSM_NOISE.length] ?? 0;
        return Number(Math.min(99.4, Math.max(40, clean + jitter)).toFixed(2));
      }),
  },
  {
    id: "hdo-ccd-min",
    label: "催化加氢脱氧过度裂解副产物抑制 (Rotatable CCD 极小值面)",
    badge: "CCD Rotatable · 20 Runs · Minimum",
    responseLabel: "Cracking Byproduct",
    responseUnit: "wt%",
    designType: "central-composite",
    alphaPreset: "rotatable",
    centerPoints: 6,
    factors: [
      { name: "Reactor_Temp", unit: "°C", low: 170, high: 210 },
      { name: "WHSV", unit: "h⁻¹", low: 1.0, high: 3.0 },
      { name: "H2_Feed_Ratio", unit: "mol/mol", low: 12, high: 28 },
    ],
    synthesizeResponses: (table) =>
      table.runs.map((run, idx) => {
        const [x1 = 0, x2 = 0, x3 = 0] = run.coded;
        const clean =
          2.18 +
          0.95 * x1 -
          0.78 * x2 -
          0.52 * x3 +
          2.15 * x1 * x1 +
          1.75 * x2 * x2 +
          1.35 * x3 * x3 -
          0.62 * x1 * x2 -
          0.35 * x1 * x3;
        const jitter = 0.25 * (DETERMINISTIC_RSM_NOISE[idx % DETERMINISTIC_RSM_NOISE.length] ?? 0);
        return Number(Math.max(0.2, clean + jitter).toFixed(2));
      }),
  },
  {
    id: "decarb-ccd-saddle",
    label: "酯化 vs 脱羧竞争反应选择性曲面 (Face-Centered CCD 鞍点)",
    badge: "CCF (α=1) · 20 Runs · Saddle Point",
    responseLabel: "Chemoselectivity",
    responseUnit: "%",
    designType: "central-composite",
    alphaPreset: "face-centered",
    centerPoints: 6,
    factors: [
      { name: "Reaction_Temp", unit: "°C", low: 90, high: 150 },
      { name: "Bronsted_Acid", unit: "mol%", low: 1.0, high: 5.0 },
      { name: "Hold_Time", unit: "h", low: 1.0, high: 5.0 },
    ],
    synthesizeResponses: (table) =>
      table.runs.map((run, idx) => {
        const [x1 = 0, x2 = 0, x3 = 0] = run.coded;
        const clean =
          74.4 +
          2.1 * x1 -
          1.4 * x2 +
          1.1 * x3 -
          7.6 * x1 * x1 +
          5.4 * x2 * x2 -
          4.1 * x3 * x3 -
          3.4 * x1 * x2 +
          1.2 * x2 * x3;
        const jitter = DETERMINISTIC_RSM_NOISE[idx % DETERMINISTIC_RSM_NOISE.length] ?? 0;
        return Number(Math.min(98.5, Math.max(25, clean + jitter)).toFixed(2));
      }),
  },
];

// ============================================================================
// Sub-Tab 3 Types & Wet-Lab Presets: Bounded-Yield [0, 100%] Variance Transform
// ============================================================================

interface YieldTransformPresetConfig {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly description: string;
  readonly scale: YieldScale;
  readonly lowerBound: number;
  readonly upperBound: number;
  readonly yields: readonly number[];
}

const YIELD_TRANSFORM_PRESETS: readonly YieldTransformPresetConfig[] = [
  {
    id: "dual-wall-plate",
    label: "微孔板 Ni/Ir 光氧化还原双边界筛选 [0% .. 100%]",
    badge: "Dual 0% & 100% Walls · Logit Squeeze",
    description:
      "同时包含失活孔 (0.0%) 与定量转化孔 (100.0%)：Smithson–Verkuilen 收缩 p* = (p(n-1)+0.5)/n 避免 ±∞ 发散，Box-Cox 自动触发正向边界平移。",
    scale: "percent",
    lowerBound: 0,
    upperBound: 100,
    yields: [0, 0, 4.2, 16.8, 41.5, 68.4, 88.2, 96.5, 100, 100],
  },
  {
    id: "skewed-ch-activation",
    label: "惰性 C(sp³)–H 活化微量发现右偏收率 [0.8% .. 44.5%]",
    badge: "Right-Skewed · Box-Cox ln(y)",
    description:
      "低收率探索期典型强右偏长尾分布：剖面似然 MLE 优选接近对数变换 (λ ≈ 0)，并量化二阶 Taylor 与 Duan Smearing 对 Jensen 不等式逆变换偏差的校正。",
    scale: "percent",
    lowerBound: 0,
    upperBound: 100,
    yields: [0.8, 1.3, 1.9, 2.7, 4.1, 6.2, 9.8, 15.6, 26.4, 44.5],
  },
  {
    id: "ceiling-hydrogenation",
    label: "不对称氢化高转化率天花板压缩 [85.4% .. 99.7%]",
    badge: "Near-100% Ceiling · Left-Skewed",
    description:
      "接近 100% 化学计量上限时方差受边界强烈压缩呈左偏分布：对比经验 Logit 双侧拉伸与高幂次 Box-Cox 正态化效果。",
    scale: "percent",
    lowerBound: 0,
    upperBound: 100,
    yields: [85.4, 90.8, 93.9, 95.8, 97.1, 98.0, 98.7, 99.1, 99.5, 99.7],
  },
];

// ============================================================================
// Pure Formatting, Parsing & Safe Data-URI SVG Builders
// ============================================================================

function parseFiniteNumbersCsv(csv: string): number[] {
  return csv
    .split(/[\s,;]+/)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length > 0)
    .map((tok) => Number(tok))
    .filter((val) => Number.isFinite(val));
}

function parseNonNegativeIntegersCsv(csv: string): number[] {
  return csv
    .split(/[\s,;]+/)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length > 0)
    .map((tok) => Number(tok))
    .filter((val) => Number.isInteger(val) && val >= 0);
}

function escapeSvgText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

function formatPValue(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return "N/A";
  if (p < 0.0001) return "< 0.0001";
  return p.toFixed(4);
}

/**
 * Generates a crisp standalone SVG chart of Fedorov Scaled Prediction Variance (N * h_i)
 * across selected runs compared against the Kiefer-Wolfowitz p optimum line.
 */
export function renderFedorovSpvDiagnosticSvg(result: FedorovDesignResult): string {
  const width = 560;
  const height = 210;
  const pad = { top: 32, right: 24, bottom: 40, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const runs = result.selectedRuns;
  const maxY = Math.max(
    result.nParameters * 1.25,
    result.maxScaledPredictionVariance * 1.08,
    ...runs.map((r) => r.scaledPredictionVariance * 1.1),
  );

  const toY = (v: number): number => pad.top + (1 - Math.min(maxY, Math.max(0, v)) / maxY) * plotH;
  const barSlot = plotW / Math.max(1, runs.length);
  const barW = Math.max(8, Math.min(28, barSlot * 0.62));

  const bars = runs.map((run, idx) => {
    const cx = pad.left + (idx + 0.5) * barSlot;
    const bx = cx - 0.5 * barW;
    const by = toY(run.scaledPredictionVariance);
    const bh = Math.max(2, pad.top + plotH - by);
    const fill = run.locked ? "#0284c7" : "#2563eb";
    return [
      `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${fill}" fill-opacity="${run.locked ? "0.95" : "0.78"}"/>`,
      `<text x="${cx.toFixed(1)}" y="${(pad.top + plotH + 15).toFixed(1)}" font-size="10" font-family="system-ui, sans-serif" fill="#334155" text-anchor="middle">#${run.runNumber}${run.locked ? "★" : ""}</text>`,
    ].join("");
  });

  const pY = toY(result.nParameters);
  const dMaxY = toY(result.maxScaledPredictionVariance);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="10" fill="#f8fafc"/>`,
    `<text x="${(pad.left + 0.5 * plotW).toFixed(1)}" y="19" font-size="12" font-weight="700" font-family="system-ui, sans-serif" fill="#0f172a" text-anchor="middle">Selected Runs Scaled Prediction Variance N·h_i vs Kiefer-Wolfowitz Bound p = ${result.nParameters}</text>`,
    `<line x1="${pad.left}" y1="${pY.toFixed(1)}" x2="${pad.left + plotW}" y2="${pY.toFixed(1)}" stroke="#059669" stroke-width="1.4" stroke-dasharray="5,3"/>`,
    `<text x="${pad.left + plotW - 4}" y="${(pY - 4).toFixed(1)}" font-size="9.5" font-weight="600" font-family="system-ui, sans-serif" fill="#059669" text-anchor="end">G-Optimal Lower Bound p = ${result.nParameters}</text>`,
    `<line x1="${pad.left}" y1="${dMaxY.toFixed(1)}" x2="${pad.left + plotW}" y2="${dMaxY.toFixed(1)}" stroke="#d97706" stroke-width="1.2" stroke-dasharray="3,3"/>`,
    `<text x="${pad.left + 4}" y="${(dMaxY - 4).toFixed(1)}" font-size="9.5" font-weight="600" font-family="system-ui, sans-serif" fill="#b45309">Feasible Max SPV = ${result.maxScaledPredictionVariance.toFixed(2)}</text>`,
    bars.join(""),
    `<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#64748b" stroke-width="1.1"/>`,
    `<line x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="#64748b" stroke-width="1.1"/>`,
    `<text x="${pad.left - 6}" y="${(pad.top + 8).toFixed(1)}" font-size="9.5" font-family="system-ui, sans-serif" fill="#475569" text-anchor="end">${maxY.toFixed(1)}</text>`,
    `<text x="${pad.left - 6}" y="${(pad.top + plotH).toFixed(1)}" font-size="9.5" font-family="system-ui, sans-serif" fill="#475569" text-anchor="end">0</text>`,
    `<text x="${(pad.left + 0.5 * plotW).toFixed(1)}" y="${height - 7}" font-size="10.5" font-family="system-ui, sans-serif" fill="#475569" text-anchor="middle">Run Order (★ indicates locked historical run)</text>`,
    `</svg>`,
  ].join("\n");
}

/**
 * Generates a standalone SVG plot of the Box-Cox Profile Log-Likelihood Curve ell_p(lambda)
 * showing optimal MLE lambda_hat, Wilks chi-square LR confidence cutoff, and canonical lambda.
 */
export function renderBoxCoxProfileSvg(boxCox: BoxCoxYieldResult): string {
  const width = 560;
  const height = 240;
  const pad = { top: 34, right: 24, bottom: 42, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const pts = boxCox.profileCurve;
  const lamMin = pts[0]?.lambda ?? -2;
  const lamMax = pts[pts.length - 1]?.lambda ?? 2;
  const lamSpan = Math.max(1e-9, lamMax - lamMin);

  let llMin = Infinity;
  let llMax = -Infinity;
  for (const pt of pts) {
    if (pt.profileLogLikelihood < llMin) llMin = pt.profileLogLikelihood;
    if (pt.profileLogLikelihood > llMax) llMax = pt.profileLogLikelihood;
  }
  llMax = Math.max(llMax, boxCox.maxProfileLogLikelihood);
  llMin = Math.min(llMin, boxCox.ciCutoffLogLikelihood - 1.5);
  const llSpan = Math.max(1e-6, (llMax - llMin) * 1.08);
  const yTopVal = llMin + llSpan;

  const toX = (lam: number): number => pad.left + ((lam - lamMin) / lamSpan) * plotW;
  const toY = (ll: number): number => pad.top + (1 - (ll - llMin) / llSpan) * plotH;

  const pathD = pts
    .map((pt, i) => `${i === 0 ? "M" : "L"}${toX(pt.lambda).toFixed(2)},${toY(pt.profileLogLikelihood).toFixed(2)}`)
    .join(" ");

  const [ciL, ciU] = boxCox.lambdaConfidenceInterval;
  const ciX1 = toX(Math.max(lamMin, ciL));
  const ciX2 = toX(Math.min(lamMax, ciU));
  const cutoffY = toY(boxCox.ciCutoffLogLikelihood);
  const optX = toX(Math.min(lamMax, Math.max(lamMin, boxCox.optimalLambda)));
  const optY = toY(boxCox.maxProfileLogLikelihood);

  const ticks = [-2, -1, 0, 0.5, 1, 2].filter((v) => v >= lamMin && v <= lamMax);
  const tickEls = ticks
    .map((v) => {
      const tx = toX(v);
      return [
        `<line x1="${tx.toFixed(1)}" y1="${pad.top + plotH}" x2="${tx.toFixed(1)}" y2="${pad.top + plotH + 4}" stroke="#475569" stroke-width="1"/>`,
        `<text x="${tx.toFixed(1)}" y="${pad.top + plotH + 16}" font-size="10" font-family="system-ui, sans-serif" fill="#334155" text-anchor="middle">${v}</text>`,
      ].join("");
    })
    .join("");

  const title = escapeSvgText(
    `Box-Cox Profile Log-Likelihood: λ* = ${boxCox.optimalLambda.toFixed(3)} (CI [${ciL.toFixed(2)}, ${ciU.toFixed(2)}])`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="10" fill="#f8fafc"/>`,
    `<text x="${(pad.left + 0.5 * plotW).toFixed(1)}" y="20" font-size="12" font-weight="700" font-family="system-ui, sans-serif" fill="#0f172a" text-anchor="middle">${title}</text>`,
    `<rect x="${ciX1.toFixed(1)}" y="${pad.top}" width="${Math.max(2, ciX2 - ciX1).toFixed(1)}" height="${plotH}" fill="#dbeafe" fill-opacity="0.65"/>`,
    `<line x1="${pad.left}" y1="${cutoffY.toFixed(1)}" x2="${pad.left + plotW}" y2="${cutoffY.toFixed(1)}" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="5,3"/>`,
    `<text x="${pad.left + plotW - 4}" y="${(cutoffY - 4).toFixed(1)}" font-size="9.5" font-weight="600" font-family="system-ui, sans-serif" fill="#dc2626" text-anchor="end">Wilks LR Cutoff (${boxCox.ciCutoffLogLikelihood.toFixed(2)})</text>`,
    `<path d="${pathD}" fill="none" stroke="#2563eb" stroke-width="2.3"/>`,
    `<line x1="${optX.toFixed(1)}" y1="${optY.toFixed(1)}" x2="${optX.toFixed(1)}" y2="${pad.top + plotH}" stroke="#1d4ed8" stroke-width="1.3" stroke-dasharray="3,2"/>`,
    `<circle cx="${optX.toFixed(1)}" cy="${optY.toFixed(1)}" r="4.5" fill="#ffffff" stroke="#1d4ed8" stroke-width="2.2"/>`,
    `<rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="none" stroke="#94a3b8" stroke-width="1"/>`,
    tickEls,
    `<text x="${pad.left - 6}" y="${(pad.top + 9).toFixed(1)}" font-size="9.5" font-family="system-ui, sans-serif" fill="#475569" text-anchor="end">${yTopVal.toFixed(1)}</text>`,
    `<text x="${pad.left - 6}" y="${(pad.top + plotH).toFixed(1)}" font-size="9.5" font-family="system-ui, sans-serif" fill="#475569" text-anchor="end">${llMin.toFixed(1)}</text>`,
    `<text x="${(pad.left + 0.5 * plotW).toFixed(1)}" y="${height - 7}" font-size="10.5" font-weight="600" font-family="system-ui, sans-serif" fill="#334155" text-anchor="middle">Power Parameter λ (Shaded = Wilks Confidence Interval)</text>`,
    `</svg>`,
  ].join("\n");
}

function buildRsmTableForConfig(
  designType: "box-behnken" | "central-composite",
  factors: readonly RsmFactorSpec[],
  centerPoints: number,
  alphaPreset: CcdAlphaPreset,
  ccdFraction: "full" | "half",
): RsmDesignTable {
  const mutableFactors: RsmFactorSpec[] = factors.map((f) => ({ ...f }));
  const safeCenters = Math.max(1, Math.round(centerPoints));
  if (designType === "box-behnken") {
    return generateBoxBehnkenDesign({
      factors: mutableFactors,
      centerPoints: safeCenters,
    });
  }
  return generateCentralCompositeDesign({
    factors: mutableFactors,
    centerPoints: safeCenters,
    alpha: alphaPreset,
    fraction: factors.length === 5 ? ccdFraction : "full",
  });
}

// ============================================================================
// Shared Liquid Glass UI Style Constants (macOS 26 Blue & White)
// ============================================================================

const GLASS_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37, 99, 235, 0.16)",
  borderRadius: 16,
  background: "linear-gradient(180deg, rgba(255, 255, 255, 0.94) 0%, rgba(244, 248, 255, 0.92) 100%)",
  boxShadow: "0 8px 28px rgba(30, 64, 175, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
  padding: "14px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 14,
  color: "#0f172a",
};

const SUB_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37, 99, 235, 0.14)",
  borderRadius: 12,
  background: "rgba(255, 255, 255, 0.86)",
  padding: "12px 14px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const KPI_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37, 99, 235, 0.14)",
  borderRadius: 11,
  background: "linear-gradient(180deg, #ffffff 0%, #f8fbff 100%)",
  padding: "9px 11px",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const INPUT_STYLE: React.CSSProperties = {
  padding: "5px 8px",
  borderRadius: 8,
  border: "1px solid rgba(37, 99, 235, 0.22)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
  outline: "none",
  minWidth: 0,
};

const LABEL_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11.5,
  fontWeight: 600,
  color: "#334155",
};

const STATIONARY_BADGE_META: Readonly<
  Record<
    StationaryPointClassification,
    { readonly label: string; readonly bg: string; readonly fg: string; readonly border: string }
  >
> = {
  maximum: {
    label: "极大值驻点 (Maximum · H 负定)",
    bg: "#ecfdf5",
    fg: "#047857",
    border: "rgba(5, 150, 105, 0.32)",
  },
  minimum: {
    label: "极小值驻点 (Minimum · H 正定)",
    bg: "#eff6ff",
    fg: "#1d4ed8",
    border: "rgba(37, 99, 235, 0.32)",
  },
  saddle: {
    label: "鞍点曲面 (Saddle · H 正负特征值混合)",
    bg: "#fffbeb",
    fg: "#b45309",
    border: "rgba(217, 119, 6, 0.36)",
  },
  ridge: {
    label: "脊线奇异面 (Ridge · H 奇异)",
    bg: "#fef2f2",
    fg: "#b91c1c",
    border: "rgba(220, 38, 38, 0.32)",
  },
};

// ============================================================================
// Main Component: OptimalDoeAndRsmPanel
// ============================================================================

export function OptimalDoeAndRsmPanel({
  initialTab = "fedorov",
  defaultExpanded = true,
  projectTitle,
  initialFedorovPresetId = "autoclave-hmf",
  initialRsmPresetId = "buchwald-bbd-max",
  initialTransformPresetId = "dual-wall-plate",
}: OptimalDoeAndRsmPanelProps): React.ReactElement {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<OptimalDoeAndRsmTabId>(initialTab);

  // --------------------------------------------------------------------------
  // Tab 1 State: Safety-Constrained Fedorov D-Optimal Design
  // --------------------------------------------------------------------------
  const initialFedorovPreset =
    FEDOROV_PRESETS.find((p) => p.id === initialFedorovPresetId) ?? FEDOROV_PRESETS[0]!;

  const [activeFedorovPresetId, setActiveFedorovPresetId] = useState<string>(initialFedorovPreset.id);
  const [fedorovFactors, setFedorovFactors] = useState<readonly EditableFedorovFactorRow[]>(
    initialFedorovPreset.factors,
  );
  const [fedorovModel, setFedorovModel] = useState<FedorovModelPreset>(initialFedorovPreset.model);
  const [fedorovNRuns, setFedorovNRuns] = useState<number>(initialFedorovPreset.nRuns);
  const [fedorovAllowReplicates, setFedorovAllowReplicates] = useState<boolean>(
    initialFedorovPreset.allowReplicates,
  );
  const [fedorovCoding, setFedorovCoding] = useState<"range" | "none">(initialFedorovPreset.coding);
  const [fedorovNStarts, setFedorovNStarts] = useState<number>(initialFedorovPreset.nStarts);
  const [fedorovLockedCsv, setFedorovLockedCsv] = useState<string>(
    initialFedorovPreset.lockedIndicesCsv,
  );
  const [zoneRule, setZoneRule] = useState<EditableZoneSafetyRule>(initialFedorovPreset.zoneRule);
  const [linearRule, setLinearRule] = useState<EditableLinearSafetyRule>(
    initialFedorovPreset.linearRule,
  );

  const handleApplyFedorovPreset = useCallback((preset: FedorovPresetConfig) => {
    setActiveFedorovPresetId(preset.id);
    setFedorovFactors(preset.factors);
    setFedorovModel(preset.model);
    setFedorovNRuns(preset.nRuns);
    setFedorovAllowReplicates(preset.allowReplicates);
    setFedorovCoding(preset.coding);
    setFedorovNStarts(preset.nStarts);
    setFedorovLockedCsv(preset.lockedIndicesCsv);
    setZoneRule(preset.zoneRule);
    setLinearRule(preset.linearRule);
  }, []);

  const handleUpdateFedorovFactor = useCallback(
    (id: string, field: keyof Omit<EditableFedorovFactorRow, "id">, value: string) => {
      setFedorovFactors((prev) =>
        prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
      );
    },
    [],
  );

  const handleAddFedorovFactor = useCallback(() => {
    setFedorovFactors((prev) => {
      if (prev.length >= 6) return prev;
      const idx = prev.length + 1;
      return [
        ...prev,
        {
          id: `ff-custom-${idx}`,
          name: `Factor_${idx}`,
          unit: "eq",
          levelsCsv: "1.0, 2.0, 3.0",
        },
      ];
    });
  }, []);

  const handleRemoveFedorovFactor = useCallback((id: string) => {
    setFedorovFactors((prev) => (prev.length > 2 ? prev.filter((f) => f.id !== id) : prev));
  }, []);

  const fedorovEvaluation = useMemo(() => {
    try {
      const parsedFactors: FedorovFactorDefinition[] = fedorovFactors.map((row) => {
        const levels = parseFiniteNumbersCsv(row.levelsCsv);
        return {
          name: row.name.trim(),
          unit: row.unit.trim() || undefined,
          levels,
        };
      });

      const candidates = generateCandidateGrid(parsedFactors);
      const factorNameSet = new Set(parsedFactors.map((f) => f.name));
      const rules: FedorovForbiddenRule[] = [];

      if (
        zoneRule.enabled &&
        factorNameSet.has(zoneRule.factorA) &&
        factorNameSet.has(zoneRule.factorB) &&
        Number.isFinite(zoneRule.thresholdA) &&
        Number.isFinite(zoneRule.thresholdB)
      ) {
        rules.push({
          kind: "zone",
          conditions: [
            { factor: zoneRule.factorA, operator: zoneRule.opA, value: zoneRule.thresholdA },
            { factor: zoneRule.factorB, operator: zoneRule.opB, value: zoneRule.thresholdB },
          ],
          reason: zoneRule.reason.trim() || "Safety forbidden zone",
        });
      }

      if (
        linearRule.enabled &&
        factorNameSet.has(linearRule.factorA) &&
        factorNameSet.has(linearRule.factorB) &&
        Number.isFinite(linearRule.coeffA) &&
        Number.isFinite(linearRule.coeffB) &&
        Number.isFinite(linearRule.threshold)
      ) {
        const coeffs: Record<string, number> = {};
        coeffs[linearRule.factorA] = linearRule.coeffA;
        coeffs[linearRule.factorB] =
          linearRule.factorA === linearRule.factorB
            ? linearRule.coeffA + linearRule.coeffB
            : linearRule.coeffB;
        rules.push({
          kind: "linear",
          coefficients: coeffs,
          operator: linearRule.operator,
          threshold: linearRule.threshold,
          reason: linearRule.reason.trim() || "Linear safety boundary",
        });
      }

      const fixedCandidateIndices = parseNonNegativeIntegersCsv(fedorovLockedCsv);
      const expandedTerms = expandModelTerms(parsedFactors, fedorovModel, true);
      const result = selectFedorovDOptimalDesign({
        factors: parsedFactors,
        candidates,
        nRuns: Math.max(1, Math.round(fedorovNRuns)),
        model: fedorovModel,
        coding: fedorovCoding,
        forbiddenRules: rules,
        allowReplicates: fedorovAllowReplicates,
        fixedCandidateIndices,
        nStarts: Math.max(1, Math.min(20, Math.round(fedorovNStarts))),
        seed: 20261218,
      });

      const spvSvg = renderFedorovSpvDiagnosticSvg(result);
      const maxVif = result.parameterDiagnostics.reduce(
        (acc, d) => Math.max(acc, d.vif),
        1,
      );

      return {
        ok: true as const,
        result,
        spvSvg,
        maxVif,
        minRequiredRuns: expandedTerms.termSpecs.length,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    fedorovFactors,
    fedorovModel,
    fedorovNRuns,
    fedorovCoding,
    fedorovAllowReplicates,
    fedorovNStarts,
    fedorovLockedCsv,
    zoneRule,
    linearRule,
  ]);

  // --------------------------------------------------------------------------
  // Tab 2 State: Box-Behnken / Central Composite RSM & 2D Contour SVG
  // --------------------------------------------------------------------------
  const initialRsmPreset =
    RSM_PRESETS.find((p) => p.id === initialRsmPresetId) ?? RSM_PRESETS[0]!;
  const initialRsmTable = useMemo(
    () =>
      buildRsmTableForConfig(
        initialRsmPreset.designType,
        initialRsmPreset.factors,
        initialRsmPreset.centerPoints,
        initialRsmPreset.alphaPreset,
        "full",
      ),
    [initialRsmPreset],
  );

  const [activeRsmPresetId, setActiveRsmPresetId] = useState<string>(initialRsmPreset.id);
  const [rsmResponseLabel, setRsmResponseLabel] = useState<string>(initialRsmPreset.responseLabel);
  const [rsmResponseUnit, setRsmResponseUnit] = useState<string>(initialRsmPreset.responseUnit);
  const [rsmDesignType, setRsmDesignType] = useState<"box-behnken" | "central-composite">(
    initialRsmPreset.designType,
  );
  const [rsmAlphaPreset, setRsmAlphaPreset] = useState<CcdAlphaPreset>(initialRsmPreset.alphaPreset);
  const [rsmCcdFraction, setRsmCcdFraction] = useState<"full" | "half">("full");
  const [rsmCenterPoints, setRsmCenterPoints] = useState<number>(initialRsmPreset.centerPoints);
  const [rsmFactors, setRsmFactors] = useState<readonly RsmFactorSpec[]>(initialRsmPreset.factors);
  const [rsmResponses, setRsmResponses] = useState<readonly number[]>(() =>
    initialRsmPreset.synthesizeResponses(initialRsmTable),
  );

  const [contourXIdx, setContourXIdx] = useState<number>(0);
  const [contourYIdx, setContourYIdx] = useState<number>(1);
  const [contourAxisUnits, setContourAxisUnits] = useState<"natural" | "coded">("natural");
  const [holdAtStationary, setHoldAtStationary] = useState<boolean>(true);
  const [contourLevelsCount, setContourLevelsCount] = useState<number>(10);

  const rsmDesignResult = useMemo(() => {
    try {
      const table = buildRsmTableForConfig(
        rsmDesignType,
        rsmFactors,
        rsmCenterPoints,
        rsmAlphaPreset,
        rsmCcdFraction,
      );
      return { ok: true as const, table };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [rsmDesignType, rsmFactors, rsmCenterPoints, rsmAlphaPreset, rsmCcdFraction]);

  const handleApplyRsmPreset = useCallback((preset: RsmPresetConfig) => {
    const table = buildRsmTableForConfig(
      preset.designType,
      preset.factors,
      preset.centerPoints,
      preset.alphaPreset,
      "full",
    );
    setActiveRsmPresetId(preset.id);
    setRsmResponseLabel(preset.responseLabel);
    setRsmResponseUnit(preset.responseUnit);
    setRsmDesignType(preset.designType);
    setRsmAlphaPreset(preset.alphaPreset);
    setRsmCcdFraction("full");
    setRsmCenterPoints(preset.centerPoints);
    setRsmFactors(preset.factors);
    setRsmResponses(preset.synthesizeResponses(table));
    setContourXIdx(0);
    setContourYIdx(1);
  }, []);

  const handleSwitchRsmArchitecture = useCallback(
    (nextType: "box-behnken" | "central-composite", nextAlpha: CcdAlphaPreset, nextCenters: number) => {
      setRsmDesignType(nextType);
      setRsmAlphaPreset(nextAlpha);
      setRsmCenterPoints(nextCenters);
      try {
        const nextTable = buildRsmTableForConfig(
          nextType,
          rsmFactors,
          nextCenters,
          nextAlpha,
          rsmCcdFraction,
        );
        const preset = RSM_PRESETS.find((p) => p.id === activeRsmPresetId) ?? RSM_PRESETS[0]!;
        setRsmResponses(preset.synthesizeResponses(nextTable));
      } catch {
        // Keep current responses if factor bounds are mid-edit
      }
    },
    [rsmFactors, rsmCcdFraction, activeRsmPresetId],
  );

  const handleChangeRsmFactorCount = useCallback(
    (nextCount: 3 | 4 | 5) => {
      const defaults: readonly RsmFactorSpec[] = [
        { name: "Temperature", unit: "°C", low: 70, high: 110 },
        { name: "Catalyst_Load", unit: "mol%", low: 0.5, high: 2.5 },
        { name: "Base_Equiv", unit: "eq", low: 1.1, high: 1.9 },
        { name: "Residence_Time", unit: "h", low: 1.0, high: 5.0 },
        { name: "Concentration", unit: "M", low: 0.1, high: 0.5 },
      ];
      const nextFactors = Array.from({ length: nextCount }, (_, i) => rsmFactors[i] ?? defaults[i]!);
      const nextCenters = nextCount === 5 ? 6 : 3;
      setRsmFactors(nextFactors);
      setRsmCenterPoints(nextCenters);
      if (contourXIdx >= nextCount) setContourXIdx(0);
      if (contourYIdx >= nextCount) setContourYIdx(1);
      try {
        const nextTable = buildRsmTableForConfig(
          rsmDesignType,
          nextFactors,
          nextCenters,
          rsmAlphaPreset,
          nextCount === 5 ? rsmCcdFraction : "full",
        );
        const synthesized = nextTable.runs.map((run, idx) => {
          const quadPenalty = run.coded.reduce((acc, c, m) => acc + (6.5 - m * 0.8) * c * c, 0);
          const linBoost = run.coded.reduce((acc, c, m) => acc + (2.5 - m * 0.5) * c, 0);
          const jitter = DETERMINISTIC_RSM_NOISE[idx % DETERMINISTIC_RSM_NOISE.length] ?? 0;
          return Number(Math.max(10, 91.5 + linBoost - quadPenalty + jitter).toFixed(2));
        });
        setRsmResponses(synthesized);
      } catch {
        // Ignore transient invalid bounds
      }
    },
    [rsmFactors, rsmDesignType, rsmAlphaPreset, rsmCcdFraction, contourXIdx, contourYIdx],
  );

  const handleUpdateRsmFactor = useCallback(
    (idx: number, field: keyof RsmFactorSpec, value: string) => {
      setRsmFactors((prev) =>
        prev.map((f, i) => {
          if (i !== idx) return f;
          if (field === "low" || field === "high") {
            const num = Number(value);
            return { ...f, [field]: Number.isFinite(num) ? num : f[field] };
          }
          return { ...f, [field]: value };
        }),
      );
    },
    [],
  );

  const handleUpdateSingleResponse = useCallback((runIdx: number, rawVal: string) => {
    const parsed = Number(rawVal);
    if (!Number.isFinite(parsed)) return;
    setRsmResponses((prev) => prev.map((v, i) => (i === runIdx ? parsed : v)));
  }, []);

  const rsmEvaluation = useMemo(() => {
    if (!rsmDesignResult.ok) {
      return { ok: false as const, error: rsmDesignResult.error };
    }
    const table = rsmDesignResult.table;
    const alignedY = table.runs.map((_, idx) => rsmResponses[idx] ?? 80);
    const safeXIdx = contourXIdx >= 0 && contourXIdx < table.factorCount ? contourXIdx : 0;
    const safeYIdx =
      contourYIdx >= 0 && contourYIdx < table.factorCount && contourYIdx !== safeXIdx
        ? contourYIdx
        : safeXIdx === 0
          ? 1
          : 0;

    try {
      const report = analyzeRsmExperiment(table.codedMatrix, alignedY, {
        factors: table.factors,
        inputSpace: "coded",
        contour: {
          xFactorIndex: safeXIdx,
          yFactorIndex: safeYIdx,
          holdAtStationaryPoint: holdAtStationary,
          axisUnits: contourAxisUnits,
          contourLevels: Math.max(4, Math.min(20, Math.round(contourLevelsCount))),
          showStationaryPoint: true,
          width: 620,
          height: 460,
          title: `${rsmResponseLabel} (${rsmResponseUnit}) — ${table.factors[safeXIdx]!.name} vs ${table.factors[safeYIdx]!.name}`,
        },
      });
      const originPrediction = evaluateQuadraticRsm(
        report.model,
        new Array<number>(table.factorCount).fill(0),
      );
      return {
        ok: true as const,
        table,
        alignedY,
        report,
        originPrediction,
        safeXIdx,
        safeYIdx,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    rsmDesignResult,
    rsmResponses,
    contourXIdx,
    contourYIdx,
    holdAtStationary,
    contourAxisUnits,
    contourLevelsCount,
    rsmResponseLabel,
    rsmResponseUnit,
  ]);

  // --------------------------------------------------------------------------
  // Tab 3 State: Bounded-Yield [0, 100%] Smithson-Verkuilen Logit & Box-Cox
  // --------------------------------------------------------------------------
  const initialTransformPreset =
    YIELD_TRANSFORM_PRESETS.find((p) => p.id === initialTransformPresetId) ??
    YIELD_TRANSFORM_PRESETS[0]!;

  const [activeTransformPresetId, setActiveTransformPresetId] = useState<string>(
    initialTransformPreset.id,
  );
  const [yieldScale, setYieldScale] = useState<YieldScale>(initialTransformPreset.scale);
  const [customLowerBound, setCustomLowerBound] = useState<number>(
    initialTransformPreset.lowerBound,
  );
  const [customUpperBound, setCustomUpperBound] = useState<number>(
    initialTransformPreset.upperBound,
  );
  const [yieldList, setYieldList] = useState<readonly number[]>(initialTransformPreset.yields);
  const [newYieldPointInput, setNewYieldPointInput] = useState<string>("75.0");
  const [varianceEstimator, setVarianceEstimator] = useState<VarianceEstimatorKind>("unbiased");
  const [confidenceLevel, setConfidenceLevel] = useState<number>(0.95);
  const [unsqueezeInverse, setUnsqueezeInverse] = useState<boolean>(true);
  const [clampBackTransform, setClampBackTransform] = useState<boolean>(true);
  const [useFixedLambda, setUseFixedLambda] = useState<boolean>(false);
  const [fixedLambdaValue, setFixedLambdaValue] = useState<number>(0);

  const handleApplyTransformPreset = useCallback((preset: YieldTransformPresetConfig) => {
    setActiveTransformPresetId(preset.id);
    setYieldScale(preset.scale);
    setCustomLowerBound(preset.lowerBound);
    setCustomUpperBound(preset.upperBound);
    setYieldList(preset.yields);
    setUseFixedLambda(false);
  }, []);

  const handleUpdateYieldObservation = useCallback((index: number, raw: string) => {
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    setYieldList((prev) => prev.map((v, i) => (i === index ? num : v)));
  }, []);

  const handleAddYieldObservation = useCallback(() => {
    const num = Number(newYieldPointInput);
    if (!Number.isFinite(num)) return;
    setYieldList((prev) => [...prev, num]);
  }, [newYieldPointInput]);

  const handleRemoveYieldObservation = useCallback((index: number) => {
    setYieldList((prev) => (prev.length > 3 ? prev.filter((_, i) => i !== index) : prev));
  }, []);

  const transformEvaluation = useMemo(() => {
    try {
      const boundsOpts =
        yieldScale === "custom"
          ? { scale: yieldScale, lowerBound: customLowerBound, upperBound: customUpperBound }
          : { scale: yieldScale };

      const comparison: YieldTransformComparisonResult = compareYieldVarianceStabilizers(
        yieldList,
        boundsOpts,
      );
      const logit: SmithsonVerkuilenLogitResult = fitSmithsonVerkuilenLogit(yieldList, {
        ...boundsOpts,
        unsqueezeOnInverse: unsqueezeInverse,
        clampToBounds: clampBackTransform,
        varianceEstimator,
      });
      const boxCox: BoxCoxYieldResult = fitBoxCoxYieldTransform(yieldList, {
        ...boundsOpts,
        confidenceLevel,
        clampToBounds: clampBackTransform,
        varianceEstimator,
        fixedLambda: useFixedLambda ? fixedLambdaValue : undefined,
      });

      const profileSvg = renderBoxCoxProfileSvg(boxCox);
      return {
        ok: true as const,
        comparison,
        logit,
        boxCox,
        profileSvg,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    yieldList,
    yieldScale,
    customLowerBound,
    customUpperBound,
    unsqueezeInverse,
    clampBackTransform,
    varianceEstimator,
    confidenceLevel,
    useFixedLambda,
    fixedLambdaValue,
  ]);

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------
  return (
    <section
      style={GLASS_CARD_STYLE}
      data-testid="optimal-doe-and-rsm-panel"
      aria-label="约束 D-最优实验设计、响应面等高线与有界收率变换工作台"
    >
      {/* Collapsible Header */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "10px 14px",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "2px 10px",
                borderRadius: 999,
                background: "rgba(37, 99, 235, 0.1)",
                border: "1px solid rgba(37, 99, 235, 0.24)",
                color: "#1d4ed8",
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: "0.01em",
              }}
            >
              Chemometrics · Constrained DoE · RSM · Bounded Yield
            </span>
            <h3
              style={{
                margin: 0,
                fontSize: 15,
                fontWeight: 700,
                color: "#0f172a",
                letterSpacing: "-0.01em",
              }}
            >
              约束 D-最优实验设计、二次响应面等高线与有界收率变换工作台
              {projectTitle ? ` · ${projectTitle}` : ""}
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#475569", lineHeight: 1.45 }}>
            集成安全禁区 Fedorov 秩-2 交换 D-最优设计、Box–Behnken / CCD 二次多项式驻点特征分解等高线，以及 [0, 100%] 收率 Smithson–Verkuilen 经验 Logit 与 Box–Cox 方差稳定化变换。
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          data-testid="optimal-doe-collapse-toggle"
          style={{
            padding: "6px 12px",
            borderRadius: 999,
            border: "1px solid rgba(37, 99, 235, 0.24)",
            background: expanded ? "rgba(37, 99, 235, 0.08)" : "#ffffff",
            color: "#1d4ed8",
            fontSize: 12,
            fontWeight: 600,
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {expanded ? "▾ 收起工作台" : "▸ 展开工作台"}
        </button>
      </div>

      {expanded && (
        <>
          {/* Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="化学计量学实验设计子工作台"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              padding: 5,
              borderRadius: 12,
              background: "rgba(37, 99, 235, 0.06)",
              border: "1px solid rgba(37, 99, 235, 0.12)",
            }}
          >
            {(
              [
                {
                  id: "fedorov",
                  title: "1. 安全约束 Fedorov D-最优设计",
                  subtitle: "禁区剔除 · 历史运行锁定 · D/A/G 效率 & VIF",
                },
                {
                  id: "rsm",
                  title: "2. Box-Behnken / CCD 响应面与驻点等高线",
                  subtitle: "QR 二次拟合 · Hessian 特征值分类 · 2D Contour",
                },
                {
                  id: "transform",
                  title: "3. 有界收率 [0, 100%] Logit & Box-Cox 变换",
                  subtitle: "Smithson-Verkuilen 边界收缩 · Taylor / Duan 纠偏",
                },
              ] as const
            ).map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`optimal-doe-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    flex: "1 1 220px",
                    textAlign: "left",
                    padding: "8px 12px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37, 99, 235, 0.34)"
                      : "1px solid transparent",
                    background: isActive ? "#ffffff" : "transparent",
                    boxShadow: isActive ? "0 2px 8px rgba(37, 99, 235, 0.1)" : "none",
                    color: isActive ? "#1e3a8a" : "#475569",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 2,
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 700 }}>{tab.title}</span>
                  <span style={{ fontSize: 11, color: isActive ? "#2563eb" : "#64748b" }}>
                    {tab.subtitle}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ================================================================ */}
          {/* SUB-TAB 1: SAFETY-CONSTRAINED FEDOROV D-OPTIMAL DESIGN           */}
          {/* ================================================================ */}
          {activeTab === "fedorov" && (
            <div
              data-testid="subtab-fedorov-panel"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Wet-Lab Presets */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1e3a8a" }}>
                    典型湿实验安全约束 D-最优预设 (1-Click Wet-Lab Presets)
                  </span>
                  <span style={{ fontSize: 11, color: "#64748b" }}>
                    支持高温/高压禁区规则、已执行探路批次锁定与多起点秩-2 交换
                  </span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {FEDOROV_PRESETS.map((preset) => {
                    const active = activeFedorovPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`fedorov-preset-${preset.id}`}
                        onClick={() => handleApplyFedorovPreset(preset)}
                        style={{
                          padding: "7px 11px",
                          borderRadius: 10,
                          border: active
                            ? "1px solid rgba(37, 99, 235, 0.45)"
                            : "1px solid rgba(148, 163, 184, 0.35)",
                          background: active ? "rgba(37, 99, 235, 0.09)" : "#ffffff",
                          color: active ? "#1d4ed8" : "#334155",
                          fontSize: 12,
                          fontWeight: active ? 700 : 500,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span>{preset.label}</span>
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 6px",
                            borderRadius: 999,
                            background: active ? "#2563eb" : "#e2e8f0",
                            color: active ? "#ffffff" : "#475569",
                          }}
                        >
                          {preset.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Factor Grid + Model Controls */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Factor Definitions */}
                <div style={SUB_CARD_STYLE}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                      候选网格因子与离散水平 (Cartesian Candidate Factors)
                    </span>
                    <button
                      type="button"
                      onClick={handleAddFedorovFactor}
                      data-testid="fedorov-add-factor-btn"
                      style={{
                        padding: "3px 9px",
                        borderRadius: 7,
                        border: "1px solid rgba(37, 99, 235, 0.28)",
                        background: "#eff6ff",
                        color: "#1d4ed8",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      + 添加因子
                    </button>
                  </div>

                  {fedorovFactors.map((factor, idx) => (
                    <div
                      key={factor.id}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1.2fr 0.7fr 1.6fr auto",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      <input
                        type="text"
                        aria-label={`因子 ${idx + 1} 名称`}
                        value={factor.name}
                        onChange={(e) =>
                          handleUpdateFedorovFactor(factor.id, "name", e.target.value)
                        }
                        style={INPUT_STYLE}
                      />
                      <input
                        type="text"
                        aria-label={`因子 ${idx + 1} 单位`}
                        value={factor.unit}
                        placeholder="单位"
                        onChange={(e) =>
                          handleUpdateFedorovFactor(factor.id, "unit", e.target.value)
                        }
                        style={INPUT_STYLE}
                      />
                      <input
                        type="text"
                        aria-label={`因子 ${idx + 1} 离散水平`}
                        value={factor.levelsCsv}
                        placeholder="如 100, 140, 180"
                        onChange={(e) =>
                          handleUpdateFedorovFactor(factor.id, "levelsCsv", e.target.value)
                        }
                        style={INPUT_STYLE}
                      />
                      <button
                        type="button"
                        disabled={fedorovFactors.length <= 2}
                        onClick={() => handleRemoveFedorovFactor(factor.id)}
                        aria-label={`移除因子 ${factor.name}`}
                        style={{
                          padding: "4px 8px",
                          borderRadius: 7,
                          border: "1px solid rgba(148, 163, 184, 0.35)",
                          background: fedorovFactors.length <= 2 ? "#f1f5f9" : "#ffffff",
                          color: fedorovFactors.length <= 2 ? "#94a3b8" : "#dc2626",
                          fontSize: 11.5,
                          cursor: fedorovFactors.length <= 2 ? "not-allowed" : "pointer",
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))",
                      gap: 8,
                      marginTop: 4,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>多项式模型阶次</span>
                      <select
                        aria-label="Fedorov 模型阶次"
                        value={fedorovModel}
                        onChange={(e) => setFedorovModel(e.target.value as FedorovModelPreset)}
                        style={INPUT_STYLE}
                      >
                        <option value="linear">Linear (主效应)</option>
                        <option value="interaction">Interaction (含二阶交互)</option>
                        <option value="quadratic">Quadratic (完整二阶曲面)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>目标实验轮数 N</span>
                      <input
                        type="number"
                        min={2}
                        max={200}
                        aria-label="目标实验轮数 N"
                        value={fedorovNRuns}
                        onChange={(e) => setFedorovNRuns(Number(e.target.value))}
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>多起点轨迹数</span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        aria-label="多起点轨迹数"
                        value={fedorovNStarts}
                        onChange={(e) => setFedorovNStarts(Number(e.target.value))}
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>因子编码方式</span>
                      <select
                        aria-label="因子编码方式"
                        value={fedorovCoding}
                        onChange={(e) => setFedorovCoding(e.target.value as "range" | "none")}
                        style={INPUT_STYLE}
                      >
                        <option value="range">[-1, +1] 正交区间编码</option>
                        <option value="none">原始物理量纲</option>
                      </select>
                    </label>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                        color: "#334155",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={fedorovAllowReplicates}
                        onChange={(e) => setFedorovAllowReplicates(e.target.checked)}
                      />
                      <span>允许候选点重复 (Pure-Error / 顶点复制)</span>
                    </label>

                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                        color: "#334155",
                      }}
                    >
                      <span>锁定历史运行索引 (0-based):</span>
                      <input
                        type="text"
                        aria-label="锁定历史运行索引"
                        value={fedorovLockedCsv}
                        onChange={(e) => setFedorovLockedCsv(e.target.value)}
                        placeholder="如 0, 13"
                        style={{ ...INPUT_STYLE, width: 110 }}
                      />
                    </label>
                  </div>
                </div>

                {/* Safety Forbidden Rules */}
                <div style={SUB_CARD_STYLE}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                    安全禁区与工艺包络约束 (Safety Exclusion Rules)
                  </span>

                  {/* Zone Rule (High-T / High-P corner) */}
                  <div
                    style={{
                      padding: "9px 10px",
                      borderRadius: 9,
                      border: "1px solid rgba(217, 119, 6, 0.28)",
                      background: "rgba(255, 251, 235, 0.72)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 7,
                    }}
                  >
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 700,
                        color: "#92400e",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={zoneRule.enabled}
                        onChange={(e) =>
                          setZoneRule((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                      />
                      <span>规则 A：联合角点危险禁区 (Zone Envelope · 如高温 + 高压同时触发)</span>
                    </label>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 64px 76px",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      <select
                        aria-label="禁区因子 A"
                        value={zoneRule.factorA}
                        onChange={(e) =>
                          setZoneRule((prev) => ({ ...prev, factorA: e.target.value }))
                        }
                        style={INPUT_STYLE}
                      >
                        {fedorovFactors.map((f) => (
                          <option key={f.id} value={f.name}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="禁区操作符 A"
                        value={zoneRule.opA}
                        onChange={(e) =>
                          setZoneRule((prev) => ({
                            ...prev,
                            opA: e.target.value as FedorovComparisonOperator,
                          }))
                        }
                        style={INPUT_STYLE}
                      >
                        <option value=">=">&gt;=</option>
                        <option value=">">&gt;</option>
                        <option value="<=">&lt;=</option>
                        <option value="<">&lt;</option>
                      </select>
                      <input
                        type="number"
                        aria-label="禁区阈值 A"
                        value={zoneRule.thresholdA}
                        onChange={(e) =>
                          setZoneRule((prev) => ({
                            ...prev,
                            thresholdA: Number(e.target.value),
                          }))
                        }
                        style={INPUT_STYLE}
                      />
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 64px 76px",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      <select
                        aria-label="禁区因子 B"
                        value={zoneRule.factorB}
                        onChange={(e) =>
                          setZoneRule((prev) => ({ ...prev, factorB: e.target.value }))
                        }
                        style={INPUT_STYLE}
                      >
                        {fedorovFactors.map((f) => (
                          <option key={f.id} value={f.name}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="禁区操作符 B"
                        value={zoneRule.opB}
                        onChange={(e) =>
                          setZoneRule((prev) => ({
                            ...prev,
                            opB: e.target.value as FedorovComparisonOperator,
                          }))
                        }
                        style={INPUT_STYLE}
                      >
                        <option value=">=">&gt;=</option>
                        <option value=">">&gt;</option>
                        <option value="<=">&lt;=</option>
                        <option value="<">&lt;</option>
                      </select>
                      <input
                        type="number"
                        aria-label="禁区阈值 B"
                        value={zoneRule.thresholdB}
                        onChange={(e) =>
                          setZoneRule((prev) => ({
                            ...prev,
                            thresholdB: Number(e.target.value),
                          }))
                        }
                        style={INPUT_STYLE}
                      />
                    </div>
                  </div>

                  {/* Linear Rule */}
                  <div
                    style={{
                      padding: "9px 10px",
                      borderRadius: 9,
                      border: "1px solid rgba(37, 99, 235, 0.2)",
                      background: "rgba(239, 246, 255, 0.65)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 7,
                    }}
                  >
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 700,
                        color: "#1e40af",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={linearRule.enabled}
                        onChange={(e) =>
                          setLinearRule((prev) => ({ ...prev, enabled: e.target.checked }))
                        }
                      />
                      <span>规则 B：线性苛刻度超平面约束 (c₁·X₁ + c₂·X₂ ≥ Threshold)</span>
                    </label>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "62px 1fr 62px 1fr 60px 72px",
                        gap: 5,
                        alignItems: "center",
                      }}
                    >
                      <input
                        type="number"
                        step="0.1"
                        aria-label="线性系数 A"
                        value={linearRule.coeffA}
                        onChange={(e) =>
                          setLinearRule((prev) => ({ ...prev, coeffA: Number(e.target.value) }))
                        }
                        style={INPUT_STYLE}
                      />
                      <select
                        aria-label="线性因子 A"
                        value={linearRule.factorA}
                        onChange={(e) =>
                          setLinearRule((prev) => ({ ...prev, factorA: e.target.value }))
                        }
                        style={INPUT_STYLE}
                      >
                        {fedorovFactors.map((f) => (
                          <option key={f.id} value={f.name}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        step="0.1"
                        aria-label="线性系数 B"
                        value={linearRule.coeffB}
                        onChange={(e) =>
                          setLinearRule((prev) => ({ ...prev, coeffB: Number(e.target.value) }))
                        }
                        style={INPUT_STYLE}
                      />
                      <select
                        aria-label="线性因子 B"
                        value={linearRule.factorB}
                        onChange={(e) =>
                          setLinearRule((prev) => ({ ...prev, factorB: e.target.value }))
                        }
                        style={INPUT_STYLE}
                      >
                        {fedorovFactors.map((f) => (
                          <option key={f.id} value={f.name}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="线性比较符"
                        value={linearRule.operator}
                        onChange={(e) =>
                          setLinearRule((prev) => ({
                            ...prev,
                            operator: e.target.value as FedorovComparisonOperator,
                          }))
                        }
                        style={INPUT_STYLE}
                      >
                        <option value=">=">&gt;=</option>
                        <option value=">">&gt;</option>
                        <option value="<=">&lt;=</option>
                      </select>
                      <input
                        type="number"
                        aria-label="线性阈值"
                        value={linearRule.threshold}
                        onChange={(e) =>
                          setLinearRule((prev) => ({
                            ...prev,
                            threshold: Number(e.target.value),
                          }))
                        }
                        style={INPUT_STYLE}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Fedorov Results or Validation Error */}
              {!fedorovEvaluation.ok ? (
                <div
                  role="alert"
                  data-testid="fedorov-error-banner"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    background: "#fef2f2",
                    color: "#991b1b",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  ⚠ D-最优设计求解校验提示：{fedorovEvaluation.error}
                </div>
              ) : (
                <>
                  {/* KPI Cards */}
                  <div
                    data-testid="fedorov-kpi-grid"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 9,
                    }}
                  >
                    <div style={KPI_CARD_STYLE} data-testid="fedorov-kpi-deff">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        D-Efficiency (|XᵀX|^(1/p)/N)
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 800, color: "#1d4ed8" }}>
                        {fedorovEvaluation.result.dEfficiencyPercent.toFixed(2)}%
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        D-Criterion = {fedorovEvaluation.result.dCriterion.toFixed(3)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="fedorov-kpi-aeff">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        A-Efficiency (迹最优效率)
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 800, color: "#0f172a" }}>
                        {fedorovEvaluation.result.aEfficiencyPercent.toFixed(2)}%
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        p = {fedorovEvaluation.result.nParameters} 参数 / N ={" "}
                        {fedorovEvaluation.result.nRuns} 轮
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="fedorov-kpi-geff">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        G-Efficiency (Kiefer-Wolfowitz)
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 800, color: "#047857" }}>
                        {fedorovEvaluation.result.gEfficiencyPercent.toFixed(2)}%
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        Max SPV = {fedorovEvaluation.result.maxScaledPredictionVariance.toFixed(2)}{" "}
                        (Mean {fedorovEvaluation.result.meanScaledPredictionVariance.toFixed(2)})
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="fedorov-kpi-vif">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Max VIF &amp; 条件数 κ(XᵀX)
                      </span>
                      <span
                        style={{
                          fontSize: 18,
                          fontWeight: 800,
                          color: fedorovEvaluation.maxVif > 4 ? "#b45309" : "#0f172a",
                        }}
                      >
                        VIF {fedorovEvaluation.maxVif.toFixed(2)}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        κ(XᵀX) = {fedorovEvaluation.result.conditionNumberXtX.toFixed(2)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="fedorov-kpi-feasibility">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        安全可行域 / 候选总数
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 800, color: "#1e3a8a" }}>
                        {fedorovEvaluation.result.feasibleCandidateCount} /{" "}
                        {fedorovEvaluation.result.totalCandidates}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#b45309", fontWeight: 600 }}>
                        已剔除 {fedorovEvaluation.result.excludedCandidates.length} 个危险角点
                      </span>
                    </div>
                  </div>

                  {/* Safety & Collinearity Warnings */}
                  {(fedorovEvaluation.result.excludedCandidates.length > 0 ||
                    fedorovEvaluation.maxVif > 4) && (
                    <div
                      data-testid="fedorov-safety-warning"
                      style={{
                        padding: "9px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(217, 119, 6, 0.3)",
                        background: "#fffbeb",
                        color: "#92400e",
                        fontSize: 12,
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                      }}
                    >
                      {fedorovEvaluation.result.excludedCandidates.length > 0 && (
                        <div>
                          ✓ 安全禁区引擎已自动拦截{" "}
                          <strong>{fedorovEvaluation.result.excludedCandidates.length}</strong>{" "}
                          组高危候选条件（例如{" "}
                          {fedorovEvaluation.result.excludedCandidates
                            .slice(0, 3)
                            .map((c) => `#${c.candidateIndex}`)
                            .join(", ")}
                          ），并在不规则截断多面体上完成秩-2 交换收敛（迭代{" "}
                          {fedorovEvaluation.result.iterations} 步，最优起点 #
                          {fedorovEvaluation.result.winningStartIndex}）。
                        </div>
                      )}
                      {fedorovEvaluation.maxVif > 4 && (
                        <div>
                          ⚠ 受非对称安全禁区削角影响，部分二次项/交互项最大方差膨胀因子 VIF ={" "}
                          {fedorovEvaluation.maxVif.toFixed(2)} &gt; 4.0；建议适当增加 1–2 轮边界支撑实验以降低共线性。
                        </div>
                      )}
                    </div>
                  )}

                  {/* SPV Diagnostic SVG via Safe <img src="data:image/svg+xml..." /> */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      alt="Fedorov D-optimal scaled prediction variance bar chart"
                      data-testid="fedorov-spv-svg-img"
                      src={toSvgDataUri(fedorovEvaluation.spvSvg)}
                      style={{
                        width: "100%",
                        maxWidth: 640,
                        height: "auto",
                        borderRadius: 8,
                        border: "1px solid rgba(148, 163, 184, 0.25)",
                      }}
                    />
                  </div>

                  {/* Selected Runs & Parameter VIF Tables */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                      gap: 12,
                    }}
                  >
                    {/* Selected Runs Table */}
                    <div style={SUB_CARD_STYLE}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        D-最优入选实验方案表 (Selected {fedorovEvaluation.result.nRuns}-Run Matrix)
                      </span>
                      <div style={{ overflowX: "auto" }}>
                        <table
                          data-testid="fedorov-selected-runs-table"
                          style={{
                            width: "100%",
                            borderCollapse: "collapse",
                            fontSize: 11.5,
                          }}
                        >
                          <thead>
                            <tr
                              style={{
                                borderBottom: "1px solid rgba(37, 99, 235, 0.18)",
                                textAlign: "left",
                                color: "#475569",
                              }}
                            >
                              <th style={{ padding: "5px 6px" }}>Run</th>
                              <th style={{ padding: "5px 6px" }}>Cand</th>
                              {fedorovFactors.map((f) => (
                                <th key={f.id} style={{ padding: "5px 6px" }}>
                                  {f.name}
                                  {f.unit ? ` (${f.unit})` : ""}
                                </th>
                              ))}
                              <th style={{ padding: "5px 6px" }}>h_i</th>
                              <th style={{ padding: "5px 6px" }}>SPV</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fedorovEvaluation.result.selectedRuns.map((run) => (
                              <tr
                                key={`${run.runNumber}-${run.candidateIndex}`}
                                style={{
                                  borderBottom: "1px solid rgba(226, 232, 240, 0.8)",
                                  background: run.locked ? "rgba(224, 242, 254, 0.45)" : "transparent",
                                }}
                              >
                                <td style={{ padding: "5px 6px", fontWeight: 700 }}>
                                  #{run.runNumber}{" "}
                                  {run.locked && (
                                    <span
                                      title="已锁定的历史实验运行"
                                      style={{
                                        fontSize: 10,
                                        padding: "1px 5px",
                                        borderRadius: 999,
                                        background: "#0284c7",
                                        color: "#ffffff",
                                      }}
                                    >
                                      Locked
                                    </span>
                                  )}
                                </td>
                                <td style={{ padding: "5px 6px", color: "#64748b" }}>
                                  #{run.candidateIndex}
                                  {run.multiplicity > 1 ? ` (×${run.multiplicity})` : ""}
                                </td>
                                {fedorovFactors.map((f) => (
                                  <td key={f.id} style={{ padding: "5px 6px", fontWeight: 600 }}>
                                    {run.values[f.name.trim()] ?? "-"}
                                  </td>
                                ))}
                                <td style={{ padding: "5px 6px" }}>{run.leverage.toFixed(3)}</td>
                                <td style={{ padding: "5px 6px" }}>
                                  {run.scaledPredictionVariance.toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Parameter VIF & Standard Error Multipliers */}
                    <div style={SUB_CARD_STYLE}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        模型项标准误乘子与方差膨胀因子 (SE Multipliers &amp; VIFs)
                      </span>
                      <div style={{ overflowX: "auto" }}>
                        <table
                          data-testid="fedorov-vif-table"
                          style={{
                            width: "100%",
                            borderCollapse: "collapse",
                            fontSize: 11.5,
                          }}
                        >
                          <thead>
                            <tr
                              style={{
                                borderBottom: "1px solid rgba(37, 99, 235, 0.18)",
                                textAlign: "left",
                                color: "#475569",
                              }}
                            >
                              <th style={{ padding: "5px 6px" }}>Model Term</th>
                              <th style={{ padding: "5px 6px" }}>(XᵀX)⁻¹_jj</th>
                              <th style={{ padding: "5px 6px" }}>SE Mult</th>
                              <th style={{ padding: "5px 6px" }}>VIF</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fedorovEvaluation.result.parameterDiagnostics.map((diag) => (
                              <tr
                                key={diag.termLabel}
                                style={{ borderBottom: "1px solid rgba(226, 232, 240, 0.8)" }}
                              >
                                <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                                  {diag.termLabel}
                                </td>
                                <td style={{ padding: "5px 6px" }}>
                                  {diag.varianceMultiplier.toFixed(4)}
                                </td>
                                <td style={{ padding: "5px 6px" }}>
                                  {diag.stdErrMultiplier.toFixed(4)}
                                </td>
                                <td
                                  style={{
                                    padding: "5px 6px",
                                    fontWeight: 700,
                                    color:
                                      diag.vif > 4
                                        ? "#b45309"
                                        : diag.vif <= 1.25
                                          ? "#047857"
                                          : "#1e3a8a",
                                  }}
                                >
                                  {diag.vif.toFixed(3)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 2: BOX-BEHNKEN / CCD QUADRATIC RSM & 2D CONTOUR SVG      */}
          {/* ================================================================ */}
          {activeTab === "rsm" && (
            <div
              data-testid="subtab-rsm-panel"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* RSM Wet-Lab Presets */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1e3a8a" }}>
                    响应面湿实验基准预设 (极大值 / 极小值 / 鞍点典型曲面)
                  </span>
                  <span style={{ fontSize: 11, color: "#64748b" }}>
                    Householder QR 二阶最小二乘 · Jacobi 对称 Hessian 特征分解 · Marching-Squares 等高线
                  </span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {RSM_PRESETS.map((preset) => {
                    const active = activeRsmPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`rsm-preset-${preset.id}`}
                        onClick={() => handleApplyRsmPreset(preset)}
                        style={{
                          padding: "7px 11px",
                          borderRadius: 10,
                          border: active
                            ? "1px solid rgba(37, 99, 235, 0.45)"
                            : "1px solid rgba(148, 163, 184, 0.35)",
                          background: active ? "rgba(37, 99, 235, 0.09)" : "#ffffff",
                          color: active ? "#1d4ed8" : "#334155",
                          fontSize: 12,
                          fontWeight: active ? 700 : 500,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span>{preset.label}</span>
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 6px",
                            borderRadius: 999,
                            background: active ? "#2563eb" : "#e2e8f0",
                            color: active ? "#ffffff" : "#475569",
                          }}
                        >
                          {preset.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Design Generator & Slice Controls */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                <div style={SUB_CARD_STYLE}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                    实验设计拓扑与物理因子区间 (BBD / CCD Architecture)
                  </span>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>设计矩阵类型</span>
                      <select
                        aria-label="RSM 设计矩阵类型"
                        value={rsmDesignType}
                        onChange={(e) =>
                          handleSwitchRsmArchitecture(
                            e.target.value as "box-behnken" | "central-composite",
                            rsmAlphaPreset,
                            rsmCenterPoints,
                          )
                        }
                        style={INPUT_STYLE}
                      >
                        <option value="box-behnken">Box-Behnken (BBD 棱中点)</option>
                        <option value="central-composite">Central Composite (CCD 星点)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>因子维度 k (p={quadraticParameterCount(rsmFactors.length)})</span>
                      <select
                        aria-label="RSM 因子个数"
                        value={rsmFactors.length}
                        onChange={(e) =>
                          handleChangeRsmFactorCount(Number(e.target.value) as 3 | 4 | 5)
                        }
                        style={INPUT_STYLE}
                      >
                        <option value={3}>3 因子 (p = 10)</option>
                        <option value={4}>4 因子 (p = 15)</option>
                        <option value={5}>5 因子 (p = 21)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>中心点重复数 n_c</span>
                      <input
                        type="number"
                        min={1}
                        max={12}
                        aria-label="中心点重复数"
                        value={rsmCenterPoints}
                        onChange={(e) =>
                          handleSwitchRsmArchitecture(
                            rsmDesignType,
                            rsmAlphaPreset,
                            Math.max(1, Number(e.target.value)),
                          )
                        }
                        style={INPUT_STYLE}
                      />
                    </label>

                    {rsmDesignType === "central-composite" && (
                      <label style={LABEL_STYLE}>
                        <span>CCD 轴向星臂 α</span>
                        <select
                          aria-label="CCD 轴向距离 alpha"
                          value={rsmAlphaPreset}
                          onChange={(e) =>
                            handleSwitchRsmArchitecture(
                              rsmDesignType,
                              e.target.value as CcdAlphaPreset,
                              rsmCenterPoints,
                            )
                          }
                          style={INPUT_STYLE}
                        >
                          <option value="rotatable">Rotatable (旋转性 n_f^1/4)</option>
                          <option value="face-centered">Face-Centered (面心 α=1)</option>
                          <option value="spherical">Spherical (球面 √k)</option>
                          <option value="orthogonal">Orthogonal (正交区组)</option>
                        </select>
                      </label>
                    )}

                    {rsmDesignType === "central-composite" && rsmFactors.length === 5 && (
                      <label style={LABEL_STYLE}>
                        <span>5 因子立方体分式</span>
                        <select
                          aria-label="CCD 分式阶次"
                          value={rsmCcdFraction}
                          onChange={(e) => setRsmCcdFraction(e.target.value as "full" | "half")}
                          style={INPUT_STYLE}
                        >
                          <option value="full">Full 2⁵ (43 Runs)</option>
                          <option value="half">Half 2⁵⁻¹ Res-V (27 Runs)</option>
                        </select>
                      </label>
                    )}
                  </div>

                  {/* Factor Low/High Inputs */}
                  {rsmFactors.map((factor, idx) => (
                    <div
                      key={`rsm-f-${idx}`}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1.3fr 0.7fr 0.8fr 0.8fr",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      <input
                        type="text"
                        aria-label={`RSM 因子 ${idx + 1} 名称`}
                        value={factor.name}
                        onChange={(e) => handleUpdateRsmFactor(idx, "name", e.target.value)}
                        style={INPUT_STYLE}
                      />
                      <input
                        type="text"
                        aria-label={`RSM 因子 ${idx + 1} 单位`}
                        value={factor.unit ?? ""}
                        placeholder="单位"
                        onChange={(e) => handleUpdateRsmFactor(idx, "unit", e.target.value)}
                        style={INPUT_STYLE}
                      />
                      <input
                        type="number"
                        step="any"
                        aria-label={`RSM 因子 ${idx + 1} 低水平 (-1)`}
                        value={factor.low}
                        onChange={(e) => handleUpdateRsmFactor(idx, "low", e.target.value)}
                        style={INPUT_STYLE}
                      />
                      <input
                        type="number"
                        step="any"
                        aria-label={`RSM 因子 ${idx + 1} 高水平 (+1)`}
                        value={factor.high}
                        onChange={(e) => handleUpdateRsmFactor(idx, "high", e.target.value)}
                        style={INPUT_STYLE}
                      />
                    </div>
                  ))}
                </div>

                {/* 2D Contour Slice Controls */}
                <div style={SUB_CARD_STYLE}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                    2D 等高线切片投影控制 (Marching-Squares Contour Slice)
                  </span>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>横轴因子 (X-Axis)</span>
                      <select
                        aria-label="等高线横轴因子"
                        value={contourXIdx}
                        onChange={(e) => setContourXIdx(Number(e.target.value))}
                        style={INPUT_STYLE}
                      >
                        {rsmFactors.map((f, idx) => (
                          <option key={`cx-${idx}`} value={idx}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>纵轴因子 (Y-Axis)</span>
                      <select
                        aria-label="等高线纵轴因子"
                        value={contourYIdx}
                        onChange={(e) => setContourYIdx(Number(e.target.value))}
                        style={INPUT_STYLE}
                      >
                        {rsmFactors.map((f, idx) => (
                          <option key={`cy-${idx}`} value={idx}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>坐标轴刻度单位</span>
                      <select
                        aria-label="等高线坐标轴单位"
                        value={contourAxisUnits}
                        onChange={(e) =>
                          setContourAxisUnits(e.target.value as "natural" | "coded")
                        }
                        style={INPUT_STYLE}
                      >
                        <option value="natural">Natural (真实物理量纲)</option>
                        <option value="coded">Coded ([-1, +1] 编码坐标)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>等值线密度</span>
                      <input
                        type="number"
                        min={4}
                        max={20}
                        aria-label="等值线数量"
                        value={contourLevelsCount}
                        onChange={(e) => setContourLevelsCount(Number(e.target.value))}
                        style={INPUT_STYLE}
                      />
                    </label>
                  </div>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      fontWeight: 600,
                      color: "#334155",
                      marginTop: 4,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={holdAtStationary}
                      onChange={(e) => setHoldAtStationary(e.target.checked)}
                    />
                    <span>其余未绘图因子固定在全局驻点 x*（取消则固定在中心原点 0）</span>
                  </label>

                  {/* Compact Editable Measured Response Vector */}
                  <div
                    style={{
                      maxHeight: 158,
                      overflowY: "auto",
                      border: "1px solid rgba(37, 99, 235, 0.14)",
                      borderRadius: 8,
                      padding: "6px 8px",
                      background: "#f8fafc",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: "#475569",
                        marginBottom: 4,
                      }}
                    >
                      实测响应值编辑 ({rsmResponseLabel}, {rsmResponseUnit})
                    </div>
                    {rsmDesignResult.ok && (
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))",
                          gap: 5,
                        }}
                      >
                        {rsmDesignResult.table.runs.map((run, idx) => (
                          <label
                            key={run.standardOrder}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 4,
                              fontSize: 11,
                              color: "#334155",
                            }}
                          >
                            <span>
                              #{run.standardOrder} ({run.pointType.slice(0, 3)}):
                            </span>
                            <input
                              type="number"
                              step="0.1"
                              aria-label={`Run ${run.standardOrder} 响应值`}
                              value={rsmResponses[idx] ?? 80}
                              onChange={(e) => handleUpdateSingleResponse(idx, e.target.value)}
                              style={{ ...INPUT_STYLE, width: 62, padding: "2px 5px" }}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {!rsmEvaluation.ok ? (
                <div
                  role="alert"
                  data-testid="rsm-error-banner"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    background: "#fef2f2",
                    color: "#991b1b",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  ⚠ 响应面二次模型拟合校验提示：{rsmEvaluation.error}
                </div>
              ) : (
                <>
                  {/* Stationary Point & Goodness-of-Fit KPIs */}
                  <div
                    data-testid="rsm-kpi-grid"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                      gap: 9,
                    }}
                  >
                    {(() => {
                      const cls = rsmEvaluation.report.stationaryPoint.classification;
                      const badge = STATIONARY_BADGE_META[cls];
                      return (
                        <div
                          style={{
                            ...KPI_CARD_STYLE,
                            background: badge.bg,
                            border: `1px solid ${badge.border}`,
                          }}
                          data-testid="rsm-stationary-classification-card"
                          data-classification={cls}
                        >
                          <span style={{ fontSize: 11, color: badge.fg, fontWeight: 700 }}>
                            Hessian 驻点拓扑分类
                          </span>
                          <span style={{ fontSize: 14.5, fontWeight: 800, color: badge.fg }}>
                            {badge.label}
                          </span>
                          <span style={{ fontSize: 10.5, color: "#334155" }}>
                            λ(H) = [
                            {rsmEvaluation.report.stationaryPoint.hessianEigenvalues
                              .map((v) => v.toFixed(2))
                              .join(", ")}
                            ]
                          </span>
                        </div>
                      );
                    })()}

                    <div style={KPI_CARD_STYLE} data-testid="rsm-kpi-predicted-opt">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        驻点预测响应 ŷ(x*)
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 800, color: "#1d4ed8" }}>
                        {rsmEvaluation.report.stationaryPoint.predictedResponse.toFixed(2)}{" "}
                        {rsmResponseUnit}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        中心原点 b₀ = {rsmEvaluation.originPrediction.toFixed(2)} {rsmResponseUnit}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="rsm-kpi-rsquared">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        R² / Adj R² / 预测 Q² (LOOCV)
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 800, color: "#0f172a" }}>
                        {(rsmEvaluation.report.model.rSquared * 100).toFixed(1)}% /{" "}
                        {(rsmEvaluation.report.model.predRSquared * 100).toFixed(1)}%
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        Adj R² = {(rsmEvaluation.report.model.adjRSquared * 100).toFixed(1)}% ·
                        RMSE = {rsmEvaluation.report.model.rmse.toFixed(3)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="rsm-kpi-anova">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        回归 ANOVA F &amp; 失拟检验 (LoF)
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 800, color: "#047857" }}>
                        F = {rsmEvaluation.report.model.anova.fStat.toFixed(1)} (p{" "}
                        {formatPValue(rsmEvaluation.report.model.anova.pValue)})
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        LoF p = {formatPValue(rsmEvaluation.report.model.anova.lackOfFitPValue)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="rsm-kpi-coordinates">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        驻点物理坐标 x* (||x*||₂ ={" "}
                        {rsmEvaluation.report.stationaryPoint.distanceFromOrigin.toFixed(2)})
                      </span>
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: "#1e3a8a" }}>
                        {rsmEvaluation.report.model.factors
                          .map(
                            (f, i) =>
                              `${f.name}: ${rsmEvaluation.report.stationaryPoint.natural[i]!.toFixed(2)}${f.unit ? ` ${f.unit}` : ""}`,
                          )
                          .join(" · ")}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        {rsmEvaluation.report.stationaryPoint.isWithinCubeBounds
                          ? "✓ 位于 [-1, +1]^k 立方实验域内"
                          : rsmEvaluation.report.stationaryPoint.isWithinDesignSphere
                            ? "✓ 位于设计超球半径 √k 内"
                            : "⚠ 驻点超出实验域，需沿脊线外推验证"}
                      </span>
                    </div>
                  </div>

                  {/* Saddle or Extrapolation Guidance Banner */}
                  {(rsmEvaluation.report.stationaryPoint.classification === "saddle" ||
                    !rsmEvaluation.report.stationaryPoint.isWithinDesignSphere) && (
                    <div
                      data-testid="rsm-diagnostic-warning"
                      style={{
                        padding: "9px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(217, 119, 6, 0.32)",
                        background: "#fffbeb",
                        color: "#92400e",
                        fontSize: 12,
                      }}
                    >
                      {rsmEvaluation.report.stationaryPoint.classification === "saddle"
                        ? "⚠ 检测到鞍点曲面 (Saddle Surface)：对称 Hessian 矩阵同时具有正负特征值，驻点并非全局极值；请沿最大正特征向量主轴 (Canonical Ridge Ascent) 在实验边界寻找最优工艺点。"
                        : "⚠ 驻点距离中心 ||x*||₂ 超出实验球半径 √k：禁止直接外推采信预测极值，建议以当前边界最优点为中心开展下一轮平移 CCD 实验。"}
                    </div>
                  )}

                  {/* 2D Contour SVG + Quadratic OLS Coefficients Table */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                      gap: 12,
                      alignItems: "start",
                    }}
                  >
                    {rsmEvaluation.report.contourSvg && (
                      <div style={SUB_CARD_STYLE}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                          2D 响应面等高线与热力切片图 (Viridis Marching-Squares Contour)
                        </span>
                        <img
                          alt="RSM 2D response surface contour and heatmap plot"
                          data-testid="rsm-contour-svg-img"
                          src={toSvgDataUri(rsmEvaluation.report.contourSvg)}
                          style={{
                            width: "100%",
                            height: "auto",
                            borderRadius: 10,
                            border: "1px solid rgba(148, 163, 184, 0.3)",
                          }}
                        />
                      </div>
                    )}

                    <div style={SUB_CARD_STYLE}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        二阶多项式回归系数与 Student-t 显著性表
                      </span>
                      <div style={{ overflowX: "auto" }}>
                        <table
                          data-testid="rsm-coefficients-table"
                          style={{
                            width: "100%",
                            borderCollapse: "collapse",
                            fontSize: 11.5,
                          }}
                        >
                          <thead>
                            <tr
                              style={{
                                borderBottom: "1px solid rgba(37, 99, 235, 0.18)",
                                textAlign: "left",
                                color: "#475569",
                              }}
                            >
                              <th style={{ padding: "5px 6px" }}>Term</th>
                              <th style={{ padding: "5px 6px" }}>Estimate</th>
                              <th style={{ padding: "5px 6px" }}>Std.Err</th>
                              <th style={{ padding: "5px 6px" }}>t-Stat</th>
                              <th style={{ padding: "5px 6px" }}>p-Value</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rsmEvaluation.report.model.coefficients.map((coef) => {
                              const sig = Number.isFinite(coef.pValue) && coef.pValue < 0.05;
                              return (
                                <tr
                                  key={coef.term}
                                  style={{ borderBottom: "1px solid rgba(226, 232, 240, 0.8)" }}
                                >
                                  <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                                    {coef.term}
                                  </td>
                                  <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                                    {coef.estimate.toFixed(3)}
                                  </td>
                                  <td style={{ padding: "5px 6px" }}>
                                    {coef.stdError.toFixed(3)}
                                  </td>
                                  <td style={{ padding: "5px 6px" }}>
                                    {Number.isFinite(coef.tStat) ? coef.tStat.toFixed(2) : "∞"}
                                  </td>
                                  <td
                                    style={{
                                      padding: "5px 6px",
                                      fontWeight: sig ? 700 : 400,
                                      color: sig ? "#047857" : "#64748b",
                                    }}
                                  >
                                    {formatPValue(coef.pValue)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 3: BOUNDED-YIELD [0, 100%] LOGIT & BOX-COX TRANSFORM     */}
          {/* ================================================================ */}
          {activeTab === "transform" && (
            <div
              data-testid="subtab-transform-panel"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Yield Transform Presets */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1e3a8a" }}>
                    有界收率 / 选择性 [0, 100%] 典型分布预设
                  </span>
                  <span style={{ fontSize: 11, color: "#64748b" }}>
                    自动处理 0% / 100% 精确边界值与逆变换 Jensen 不等式均值偏差
                  </span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {YIELD_TRANSFORM_PRESETS.map((preset) => {
                    const active = activeTransformPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`transform-preset-${preset.id}`}
                        onClick={() => handleApplyTransformPreset(preset)}
                        style={{
                          padding: "7px 11px",
                          borderRadius: 10,
                          border: active
                            ? "1px solid rgba(37, 99, 235, 0.45)"
                            : "1px solid rgba(148, 163, 184, 0.35)",
                          background: active ? "rgba(37, 99, 235, 0.09)" : "#ffffff",
                          color: active ? "#1d4ed8" : "#334155",
                          fontSize: 12,
                          fontWeight: active ? 700 : 500,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span>{preset.label}</span>
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 6px",
                            borderRadius: 999,
                            background: active ? "#2563eb" : "#e2e8f0",
                            color: active ? "#ffffff" : "#475569",
                          }}
                        >
                          {preset.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transform Parameters & Structured Observation Inputs */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                <div style={SUB_CARD_STYLE}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                    有界域尺度、置信区间与逆变换纠偏参数
                  </span>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>收率定义域尺度</span>
                      <select
                        aria-label="收率尺度"
                        value={yieldScale}
                        onChange={(e) => setYieldScale(e.target.value as YieldScale)}
                        style={INPUT_STYLE}
                      >
                        <option value="percent">Percent [0, 100%]</option>
                        <option value="proportion">Proportion [0, 1]</option>
                        <option value="custom">Custom [L, U]</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>方差估计子 σ²_z</span>
                      <select
                        aria-label="方差估计子"
                        value={varianceEstimator}
                        onChange={(e) =>
                          setVarianceEstimator(e.target.value as VarianceEstimatorKind)
                        }
                        style={INPUT_STYLE}
                      >
                        <option value="unbiased">Unbiased (RSS / df)</option>
                        <option value="mle">MLE (RSS / n)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>Wilks 似然比置信水平</span>
                      <select
                        aria-label="Wilks 置信水平"
                        value={confidenceLevel}
                        onChange={(e) => setConfidenceLevel(Number(e.target.value))}
                        style={INPUT_STYLE}
                      >
                        <option value={0.9}>90% CI</option>
                        <option value={0.95}>95% CI</option>
                        <option value={0.99}>99% CI</option>
                      </select>
                    </label>
                  </div>

                  {yieldScale === "custom" && (
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: 8,
                      }}
                    >
                      <label style={LABEL_STYLE}>
                        <span>下界 Lower Bound</span>
                        <input
                          type="number"
                          step="any"
                          value={customLowerBound}
                          onChange={(e) => setCustomLowerBound(Number(e.target.value))}
                          style={INPUT_STYLE}
                        />
                      </label>
                      <label style={LABEL_STYLE}>
                        <span>上界 Upper Bound</span>
                        <input
                          type="number"
                          step="any"
                          value={customUpperBound}
                          onChange={(e) => setCustomUpperBound(Number(e.target.value))}
                          style={INPUT_STYLE}
                        />
                      </label>
                    </div>
                  )}

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 2 }}>
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                        color: "#334155",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={unsqueezeInverse}
                        onChange={(e) => setUnsqueezeInverse(e.target.checked)}
                      />
                      <span>Logit 逆变换精确解收缩 (Unsqueeze 0%/100%)</span>
                    </label>

                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                        color: "#334155",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={clampBackTransform}
                        onChange={(e) => setClampBackTransform(e.target.checked)}
                      />
                      <span>逆变换物理边界截断 [L, U]</span>
                    </label>

                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                        color: "#334155",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={useFixedLambda}
                        onChange={(e) => setUseFixedLambda(e.target.checked)}
                      />
                      <span>手动锁定 Box-Cox λ:</span>
                      <input
                        type="number"
                        step="0.25"
                        min={-2}
                        max={2}
                        disabled={!useFixedLambda}
                        aria-label="固定 Box-Cox lambda"
                        value={fixedLambdaValue}
                        onChange={(e) => setFixedLambdaValue(Number(e.target.value))}
                        style={{ ...INPUT_STYLE, width: 68 }}
                      />
                    </label>
                  </div>
                </div>

                {/* Structured Yield Observations Editor */}
                <div style={SUB_CARD_STYLE}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                      实验收率观测序列 (n = {yieldList.length} Observations)
                    </span>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <input
                        type="number"
                        step="0.1"
                        aria-label="新增收率观测值"
                        value={newYieldPointInput}
                        onChange={(e) => setNewYieldPointInput(e.target.value)}
                        style={{ ...INPUT_STYLE, width: 74 }}
                      />
                      <button
                        type="button"
                        onClick={handleAddYieldObservation}
                        data-testid="transform-add-yield-btn"
                        style={{
                          padding: "4px 9px",
                          borderRadius: 7,
                          border: "1px solid rgba(37, 99, 235, 0.28)",
                          background: "#eff6ff",
                          color: "#1d4ed8",
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        + 添加点
                      </button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(105px, 1fr))",
                      gap: 6,
                    }}
                  >
                    {yieldList.map((val, idx) => (
                      <div
                        key={`y-obs-${idx}`}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                          padding: "3px 6px",
                          borderRadius: 8,
                          border: "1px solid rgba(37, 99, 235, 0.16)",
                          background: "#f8fafc",
                        }}
                      >
                        <span style={{ fontSize: 10.5, color: "#64748b", fontWeight: 600 }}>
                          #{idx + 1}
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          aria-label={`收率观测 #${idx + 1}`}
                          value={val}
                          onChange={(e) => handleUpdateYieldObservation(idx, e.target.value)}
                          style={{
                            ...INPUT_STYLE,
                            width: "100%",
                            padding: "2px 4px",
                            fontSize: 12,
                          }}
                        />
                        <button
                          type="button"
                          disabled={yieldList.length <= 3}
                          onClick={() => handleRemoveYieldObservation(idx)}
                          aria-label={`删除观测 #${idx + 1}`}
                          style={{
                            border: "none",
                            background: "transparent",
                            color: yieldList.length <= 3 ? "#cbd5e1" : "#dc2626",
                            cursor: yieldList.length <= 3 ? "not-allowed" : "pointer",
                            fontSize: 12,
                            padding: 0,
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {!transformEvaluation.ok ? (
                <div
                  role="alert"
                  data-testid="transform-error-banner"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    background: "#fef2f2",
                    color: "#991b1b",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  ⚠ 有界收率方差稳定化校验提示：{transformEvaluation.error}
                </div>
              ) : (
                <>
                  {/* Recommendation Banner */}
                  <div
                    data-testid="transform-recommendation-banner"
                    data-recommended={transformEvaluation.comparison.recommendedTransform}
                    style={{
                      padding: "10px 13px",
                      borderRadius: 11,
                      border: "1px solid rgba(37, 99, 235, 0.28)",
                      background: "linear-gradient(90deg, #eff6ff 0%, #f8fafc 100%)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 3,
                    }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          padding: "2px 9px",
                          borderRadius: 999,
                          background: "#1d4ed8",
                          color: "#ffffff",
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        引擎推荐尺度:{" "}
                        {transformEvaluation.comparison.recommendedTransform ===
                        "smithson-verkuilen-logit"
                          ? "Smithson–Verkuilen 经验 Logit"
                          : transformEvaluation.comparison.recommendedTransform === "box-cox"
                            ? `Box–Cox 幂变换 (λ* = ${transformEvaluation.boxCox.optimalLambda.toFixed(3)})`
                            : "原始线性收率尺度 (λ = 1)"}
                      </span>
                      {transformEvaluation.boxCox.autoShiftedForBoundary && (
                        <span
                          data-testid="boxcox-autoshift-badge"
                          style={{
                            padding: "2px 8px",
                            borderRadius: 999,
                            background: "#fef3c7",
                            color: "#92400e",
                            fontSize: 11,
                            fontWeight: 600,
                          }}
                        >
                          ⚠ 含 0% 边界点：Box-Cox 已自动平移 +
                          {transformEvaluation.boxCox.appliedShift.toFixed(3)}
                        </span>
                      )}
                    </div>
                    <span style={{ fontSize: 12, color: "#1e3a8a" }}>
                      {transformEvaluation.comparison.rationale}
                    </span>
                  </div>

                  {/* KPI Grid */}
                  <div
                    data-testid="transform-kpi-grid"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 9,
                    }}
                  >
                    <div style={KPI_CARD_STYLE} data-testid="transform-kpi-sv-logit">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Smithson–Verkuilen 逆变换均值
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 800, color: "#1d4ed8" }}>
                        Duan:{" "}
                        {(
                          transformEvaluation.logit.backTransformedMean.duanSmearingUnbiased ??
                          transformEvaluation.logit.backTransformedMean.taylorSecondOrderUnbiased
                        ).toFixed(2)}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        Taylor:{" "}
                        {transformEvaluation.logit.backTransformedMean.taylorSecondOrderUnbiased.toFixed(
                          2,
                        )}{" "}
                        · Naive 中位数:{" "}
                        {transformEvaluation.logit.backTransformedMean.naiveMedian.toFixed(2)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="transform-kpi-boundaries">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        边界碰壁计数 (0% / 100%)
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 800, color: "#0f172a" }}>
                        下界 {transformEvaluation.logit.boundaryCountLower} / 上界{" "}
                        {transformEvaluation.logit.boundaryCountUpper}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        收缩有效样本量 n_eff = {transformEvaluation.logit.effectiveSampleSize}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="transform-kpi-boxcox-lambda">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Box–Cox 最优幂参数 λ*
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 800, color: "#047857" }}>
                        λ* = {transformEvaluation.boxCox.optimalLambda.toFixed(3)}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        Wilks CI: [
                        {transformEvaluation.boxCox.lambdaConfidenceInterval[0].toFixed(2)},{" "}
                        {transformEvaluation.boxCox.lambdaConfidenceInterval[1].toFixed(2)}]
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="transform-kpi-canonical">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        最接近可解释幂变换 &amp; Duan 均值
                      </span>
                      <span style={{ fontSize: 13.5, fontWeight: 800, color: "#1e3a8a" }}>
                        {transformEvaluation.boxCox.suggestedCanonicalLambda.label}
                      </span>
                      <span style={{ fontSize: 10.5, color: "#475569" }}>
                        Box-Cox Duan:{" "}
                        {(
                          transformEvaluation.boxCox.backTransformedMean.duanSmearingUnbiased ??
                          transformEvaluation.boxCox.backTransformedMean.taylorSecondOrderUnbiased
                        ).toFixed(2)}{" "}
                        (Naive{" "}
                        {transformEvaluation.boxCox.backTransformedMean.naiveMedian.toFixed(2)})
                      </span>
                    </div>
                  </div>

                  {/* Box-Cox Profile Log-Likelihood SVG + Normality Audit Table */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
                      gap: 12,
                      alignItems: "start",
                    }}
                  >
                    <div style={SUB_CARD_STYLE}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        Box–Cox 剖面似然曲线与 Wilks 似然比置信带
                      </span>
                      <img
                        alt="Box-Cox profile log-likelihood curve and Wilks confidence interval"
                        data-testid="boxcox-profile-svg-img"
                        src={toSvgDataUri(transformEvaluation.profileSvg)}
                        style={{
                          width: "100%",
                          height: "auto",
                          borderRadius: 10,
                          border: "1px solid rgba(148, 163, 184, 0.3)",
                        }}
                      />
                    </div>

                    <div style={SUB_CARD_STYLE}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        正态性高阶矩对比审计表 (Skewness / Kurtosis / Jarque–Bera)
                      </span>
                      <div style={{ overflowX: "auto" }}>
                        <table
                          data-testid="transform-normality-audit-table"
                          style={{
                            width: "100%",
                            borderCollapse: "collapse",
                            fontSize: 11.5,
                          }}
                        >
                          <thead>
                            <tr
                              style={{
                                borderBottom: "1px solid rgba(37, 99, 235, 0.18)",
                                textAlign: "left",
                                color: "#475569",
                              }}
                            >
                              <th style={{ padding: "5px 6px" }}>Scale</th>
                              <th style={{ padding: "5px 6px" }}>Mean</th>
                              <th style={{ padding: "5px 6px" }}>StdDev</th>
                              <th style={{ padding: "5px 6px" }}>Skewness</th>
                              <th style={{ padding: "5px 6px" }}>Ex.Kurt</th>
                              <th style={{ padding: "5px 6px" }}>JB Stat</th>
                            </tr>
                          </thead>
                          <tbody>
                            {[
                              {
                                label: "原始收率 (Raw y)",
                                m: transformEvaluation.logit.normalityAudit.raw,
                              },
                              {
                                label: "S–V 经验 Logit (z_logit)",
                                m: transformEvaluation.logit.normalityAudit.transformed,
                              },
                              {
                                label: `Box–Cox (λ=${transformEvaluation.boxCox.optimalLambda.toFixed(2)})`,
                                m: transformEvaluation.boxCox.normalityAudit.transformed,
                              },
                            ].map((row) => (
                              <tr
                                key={row.label}
                                style={{ borderBottom: "1px solid rgba(226, 232, 240, 0.8)" }}
                              >
                                <td style={{ padding: "5px 6px", fontWeight: 700 }}>{row.label}</td>
                                <td style={{ padding: "5px 6px" }}>{row.m.mean.toFixed(3)}</td>
                                <td style={{ padding: "5px 6px" }}>{row.m.stdDev.toFixed(3)}</td>
                                <td style={{ padding: "5px 6px" }}>{row.m.skewness.toFixed(3)}</td>
                                <td style={{ padding: "5px 6px" }}>
                                  {row.m.excessKurtosis.toFixed(3)}
                                </td>
                                <td style={{ padding: "5px 6px", fontWeight: 700, color: "#1d4ed8" }}>
                                  {row.m.jarqueBeraStatistic.toFixed(3)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <span
                        style={{
                          fontSize: 11,
                          color: "#475569",
                          lineHeight: 1.4,
                          marginTop: 4,
                        }}
                      >
                        注：直接对变换域均值 g⁻¹(μ_z) 逆映射仅能估计条件中位数（Jensen 不等式偏差）；在汇报平均产率预测时应优先采用二阶 Taylor 曲率修正项或 Duan (1983) 非参数残差涂抹无偏均值。
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default OptimalDoeAndRsmPanel;
