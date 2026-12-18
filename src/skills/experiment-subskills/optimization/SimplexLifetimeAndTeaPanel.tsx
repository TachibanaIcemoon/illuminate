import React, { useCallback, useMemo, useState } from "react";
import {
  adviseNextSimplexTrial,
  applyShrinkEvaluations,
  DEFAULT_NELDER_MEAD_COEFFICIENTS,
  generateInitialBenchSimplex,
  type InitialSimplexDesignMethod,
  type NelderMeadCoefficients,
  type OptimizationGoal,
  type SimplexAdvisorResult,
  type SimplexFactorSpec,
  type SimplexMoveOperation,
  type SimplexStageEvaluation,
  type SimplexVertex,
} from "../../../shared/scientific-engines/chemometrics/nelderMeadBenchSimplex";
import {
  DEFAULT_RANDOM_BETA_TOLERANCE,
  fitWeibullCensoredLifetime,
  weibullHazardRateAt,
  weibullReliabilityAt,
  type MedianRankMethod,
  type MrrRegressionDirection,
  type WeibullCensoredLifetimeResult,
  type WeibullFailureRegime,
  type WeibullLifetimeSample,
} from "../../../shared/scientific-engines/chemometrics/weibullCensoredLifetime";
import {
  comparePowerLawDeactivationModels,
  DEFAULT_REGENERATION_ACTIVITY_THRESHOLD,
  fitConversionCorrectedStability,
  fitVoorhiesCokingLaw,
  predictDeactivatingReactorConversion,
  predictPowerLawActivity,
  type ConversionCorrectedStabilityResult,
  type PowerLawModelComparisonResult,
  type StabilityReactorModel,
  type TosActivityPoint,
  type TosConversionPoint,
  type VoorhiesCokingFitResult,
  type VoorhiesCokingPoint,
} from "../../../shared/scientific-engines/kinetics/catalystDeactivationTos";
import {
  CATALYTIC_METAL_CATALOG,
  evaluateEarlyStageCatalystTeaCarbon,
  formatEarlyStageCatalystTeaMarkdown,
  GRID_CARBON_INTENSITY_KG_CO2E_PER_KWH,
  lookupCatalyticMetal,
  SOLVENT_LCA_CARBON_CATALOG,
  type EarlyStageCatalystTeaResult,
  type EarlyStageTeaFeasibilityStatus,
  type GridCarbonPresetId,
  type SolventUsageCarbonInput,
  type TeaReactantInput,
} from "../../../shared/scientific-engines/bio-manuscript/earlyStageCatalystTeaCarbon";

export type SimplexLifetimeTeaSubTab = "simplex" | "deactivation" | "weibull" | "tea";

export interface SimplexLifetimeAndTeaPanelProps {
  readonly defaultExpanded?: boolean;
  readonly initialTab?: SimplexLifetimeTeaSubTab;
  readonly initialSimplexPresetId?: string;
  readonly initialDeactivationPresetId?: string;
  readonly initialWeibullPresetId?: string;
  readonly initialTeaPresetId?: string;
  readonly topicTitle?: string;
  readonly onApplySimplexTrial?: (
    factorSettings: Readonly<Record<string, number>>,
    operation: SimplexMoveOperation,
  ) => void;
}

// ============================================================================
// Presets: (1) Wet-Lab Nelder-Mead Simplex
// ============================================================================

export interface SimplexBenchPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly description: string;
  readonly goal: OptimizationGoal;
  readonly responseName: string;
  readonly responseUnit: string;
  readonly factors: readonly SimplexFactorSpec[];
  readonly vertices: readonly SimplexVertex[];
}

export const SIMPLEX_BENCH_PRESETS: readonly SimplexBenchPreset[] = [
  {
    id: "hmf-dff-2d",
    label: "HMF → DFF 有氧氧化 2D 寻优 (温度 × 停留时间)",
    badge: "2D 产率最大化",
    description: "连续流微通道 CuOx/CeO₂ 有氧催化氧化 5-HMF 制 DFF，基于 3 个初始顶点推进反射实验。",
    goal: "maximize",
    responseName: "DFF 收率",
    responseUnit: "%",
    factors: [
      { name: "Temperature", min: 45, max: 110, unit: "°C", resolution: 0.5 },
      { name: "Residence Time", min: 15, max: 180, unit: "min", resolution: 1 },
    ],
    vertices: [
      { id: "V1", coordinates: [60, 45], response: 72.4, label: "低温短时初筛" },
      { id: "V2", coordinates: [80, 60], response: 86.2, label: "中温优势顶点" },
      { id: "V3", coordinates: [70, 95], response: 81.5, label: "延长停留对照" },
    ],
  },
  {
    id: "cn-coupling-3d-clamped",
    label: "Buchwald–Hartwig 偶联 3D 边界截断 (T × Pd mol% × 碱当量)",
    badge: "3D 边界钳制",
    description: "3 因子 4 顶点偶联体系，反射步触及反应器最高温度上限 (120 °C) 自动触发物理安全钳制与仪器分辨率舍入。",
    goal: "maximize",
    responseName: "分离收率",
    responseUnit: "%",
    factors: [
      { name: "Temperature", min: 60, max: 120, unit: "°C", resolution: 0.5 },
      { name: "Pd Loading", min: 0.1, max: 2.0, unit: "mol%", resolution: 0.05 },
      { name: "Base Equiv", min: 1.0, max: 3.0, unit: "eq", resolution: 0.05 },
    ],
    vertices: [
      { id: "V1", coordinates: [75, 0.35, 1.3], response: 61.8, label: "欠转化最差顶点" },
      { id: "V2", coordinates: [105, 1.2, 2.1], response: 89.4, label: "当前最高收率" },
      { id: "V3", coordinates: [110, 0.95, 2.3], response: 85.1, label: "低载量高温点" },
      { id: "V4", coordinates: [100, 1.1, 1.9], response: 83.7, label: "中等碱量顶点" },
    ],
  },
  {
    id: "flow-impurity-minimize",
    label: "过氧化副产物极小化 (温度 × 氧化剂当量)",
    badge: "2D 杂质最小化",
    description: "以过氧化酸副产物面积百分比最小化 (Minimize) 为目标，自动排斥高杂质顶点向温和化学计量推进。",
    goal: "minimize",
    responseName: "副产物占比",
    responseUnit: "%",
    factors: [
      { name: "Reactor Temp", min: 20, max: 90, unit: "°C", resolution: 0.5 },
      { name: "Oxidant Equiv", min: 1.0, max: 2.5, unit: "eq", resolution: 0.02 },
    ],
    vertices: [
      { id: "V1", coordinates: [65, 1.8], response: 8.4, label: "高过氧化杂质点" },
      { id: "V2", coordinates: [45, 1.25], response: 2.1, label: "当前最低杂质点" },
      { id: "V3", coordinates: [50, 1.4], response: 3.6, label: "中间对照顶点" },
    ],
  },
];

// ============================================================================
// Presets: (2) Time-on-Stream Catalyst Deactivation & Schüth Stability
// ============================================================================

export interface TosDeactivationPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly reactorModel: StabilityReactorModel;
  readonly equilibriumConversion: number;
  readonly regenerationActivityThreshold: number;
  readonly molarFeedRate: number;
  readonly activeSitesMol: number;
  readonly initialTof: number;
  readonly residualActivityFraction: number;
  readonly maxCokeLimit: number;
  readonly conversionPoints: readonly TosConversionPoint[];
  readonly activityPoints: readonly TosActivityPoint[];
  readonly cokingPoints: readonly VoorhiesCokingPoint[];
}

export const TOS_DEACTIVATION_PRESETS: readonly TosDeactivationPreset[] = [
  {
    id: "schuth-high-conv-cstr",
    label: "高转化率掩蔽效应诊断 (X₀ ≈ 92%, Schüth/Scott 真实 k_d 校正)",
    badge: "高转化掩蔽预警",
    reactorModel: "cstr",
    equilibriumConversion: 0.98,
    regenerationActivityThreshold: DEFAULT_REGENERATION_ACTIVITY_THRESHOLD,
    molarFeedRate: 0.12,
    activeSitesMol: 0.0006,
    initialTof: 2940,
    residualActivityFraction: 0,
    maxCokeLimit: 6.5,
    conversionPoints: [
      { time: 0, conversion: 0.9188 },
      { time: 10, conversion: 0.8872 },
      { time: 20, conversion: 0.842 },
      { time: 35, conversion: 0.7413 },
      { time: 50, conversion: 0.6002 },
      { time: 70, conversion: 0.3835 },
    ],
    activityPoints: [
      { time: 0, tof: 2940 },
      { time: 10, tof: 1875 },
      { time: 20, tof: 1195 },
      { time: 35, tof: 609 },
      { time: 50, tof: 310 },
      { time: 70, tof: 126 },
    ],
    cokingPoints: [
      { time: 2, cokeContent: 0.85 },
      { time: 10, cokeContent: 1.92 },
      { time: 20, cokeContent: 2.74 },
      { time: 35, cokeContent: 3.65 },
      { time: 50, cokeContent: 4.38 },
      { time: 70, cokeContent: 5.2 },
    ],
  },
  {
    id: "pd-sintering-2nd-order",
    label: "Pd/Al₂O₃ 纳米颗粒热烧结 (d = 2 双曲幂律衰减 & 累计 TON)",
    badge: "二级烧结机理",
    reactorModel: "pfr",
    equilibriumConversion: 1.0,
    regenerationActivityThreshold: 0.25,
    molarFeedRate: 0.08,
    activeSitesMol: 0.00025,
    initialTof: 1800,
    residualActivityFraction: 0,
    maxCokeLimit: 4.0,
    conversionPoints: [
      { time: 0, conversion: 0.72 },
      { time: 10, conversion: 0.61 },
      { time: 25, conversion: 0.49 },
      { time: 45, conversion: 0.38 },
      { time: 75, conversion: 0.28 },
      { time: 110, conversion: 0.21 },
    ],
    activityPoints: [
      { time: 0, tof: 1800 },
      { time: 10, tof: 1333 },
      { time: 25, tof: 960 },
      { time: 45, tof: 700 },
      { time: 75, tof: 496 },
      { time: 110, tof: 371 },
    ],
    cokingPoints: [
      { time: 5, cokeContent: 0.42 },
      { time: 15, cokeContent: 0.74 },
      { time: 35, cokeContent: 1.15 },
      { time: 70, cokeContent: 1.64 },
      { time: 110, cokeContent: 2.06 },
    ],
  },
  {
    id: "hzsm5-coking-fouling",
    label: "HZSM-5 分子筛积碳失活 (Voorhies n ≈ 0.53 + 固定床再生窗口)",
    badge: "积碳孔口堵塞",
    reactorModel: "pfr",
    equilibriumConversion: 0.99,
    regenerationActivityThreshold: 0.2,
    molarFeedRate: 0.2,
    activeSitesMol: 0.001,
    initialTof: 950,
    residualActivityFraction: 0,
    maxCokeLimit: 8.0,
    conversionPoints: [
      { time: 0, conversion: 0.88 },
      { time: 4, conversion: 0.82 },
      { time: 8, conversion: 0.75 },
      { time: 14, conversion: 0.63 },
      { time: 20, conversion: 0.49 },
      { time: 28, conversion: 0.34 },
    ],
    activityPoints: [
      { time: 0, tof: 950 },
      { time: 4, tof: 710 },
      { time: 8, tof: 525 },
      { time: 14, tof: 335 },
      { time: 20, tof: 215 },
      { time: 28, tof: 120 },
    ],
    cokingPoints: [
      { time: 1, cokeContent: 1.35 },
      { time: 4, cokeContent: 2.82 },
      { time: 8, cokeContent: 4.1 },
      { time: 14, cokeContent: 5.56 },
      { time: 20, cokeContent: 6.75 },
      { time: 28, cokeContent: 8.12 },
    ],
  },
];

// ============================================================================
// Presets: (3) Right-Censored Weibull Reliability
// ============================================================================

export interface WeibullReliabilityPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly missionHours: number;
  readonly samples: readonly WeibullLifetimeSample[];
}

export const WEIBULL_RELIABILITY_PRESETS: readonly WeibullReliabilityPreset[] = [
  {
    id: "pem-electrolyzer-wearout",
    label: "PEM 膜电极 / 催化床老化磨损失效 (β > 2.4, 含在运右删失样本)",
    badge: "磨损失效 (β > 1)",
    missionHours: 500,
    samples: [
      { id: "MEA-01", lifetime: 430, censored: false },
      { id: "MEA-02", lifetime: 545, censored: false },
      { id: "MEA-03", lifetime: 620, censored: false },
      { id: "MEA-04", lifetime: 660, censored: true },
      { id: "MEA-05", lifetime: 715, censored: false },
      { id: "MEA-06", lifetime: 810, censored: false },
      { id: "MEA-07", lifetime: 880, censored: true },
      { id: "MEA-08", lifetime: 960, censored: true },
    ],
  },
  {
    id: "catalyst-breakin-early",
    label: "催化剂磨合期中毒 / 装填缺陷早期失效 (β < 0.75, 风险率递减)",
    badge: "早期失效 (β < 1)",
    missionHours: 200,
    samples: [
      { id: "CH-01", lifetime: 10, censored: false },
      { id: "CH-02", lifetime: 28, censored: false },
      { id: "CH-03", lifetime: 82, censored: false },
      { id: "CH-04", lifetime: 210, censored: false },
      { id: "CH-05", lifetime: 420, censored: true },
      { id: "CH-06", lifetime: 560, censored: true },
      { id: "CH-07", lifetime: 640, censored: true },
    ],
  },
  {
    id: "feed-spike-random",
    label: "原料杂质随机冲击恒定风险区 (β ≈ 1.0, 指数分布 LRT 检验)",
    badge: "随机失效 (β ≈ 1)",
    missionHours: 300,
    samples: [
      { id: "RX-01", lifetime: 28, censored: false },
      { id: "RX-02", lifetime: 95, censored: false },
      { id: "RX-03", lifetime: 210, censored: false },
      { id: "RX-04", lifetime: 380, censored: false },
      { id: "RX-05", lifetime: 500, censored: true },
      { id: "RX-06", lifetime: 620, censored: false },
      { id: "RX-07", lifetime: 820, censored: true },
      { id: "RX-08", lifetime: 1080, censored: false },
    ],
  },
];

// ============================================================================
// Presets: (4) Early-Stage Catalyst TEA & Carbon Footprint
// ============================================================================

export interface EarlyStageTeaPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly processTitle: string;
  readonly productName: string;
  readonly productMw: number;
  readonly isolatedYieldPercent: number;
  readonly sellingPriceUsdPerKg: number;
  readonly targetGrossMarginRatio: number;
  readonly metal: string;
  readonly metalPriceUsdPerG: number;
  readonly singlePassTon: number;
  readonly metalLoadingWtPercent: number;
  readonly recycleFraction: number;
  readonly refiningLossPercent: number;
  readonly unrecoveredLigandUsdPerMolMetal: number;
  readonly solidAuxiliaryMassKgPerKgProduct: number;
  readonly gridPreset: GridCarbonPresetId;
  readonly electricityKwhPerKgProduct: number;
  readonly thermalEnergyMjPerKgProduct: number;
  readonly reactants: readonly TeaReactantInput[];
  readonly solvents: readonly SolventUsageCarbonInput[];
}

export const EARLY_STAGE_TEA_PRESETS: readonly EarlyStageTeaPreset[] = [
  {
    id: "pd-biaryl-pharma",
    label: "Pd 催化联芳基医药中间体偶联 (贵金属回收与最低可行 TON 核算)",
    badge: "贵金属 Pd 评估",
    processTitle: "Pd-Catalyzed Suzuki-Miyaura Biaryl Pharmaceutical Intermediate",
    productName: "Biaryl Pharma Intermediate",
    productMw: 255.3,
    isolatedYieldPercent: 88,
    sellingPriceUsdPerKg: 140,
    targetGrossMarginRatio: 0.4,
    metal: "Pd",
    metalPriceUsdPerG: 35.0,
    singlePassTon: 176,
    metalLoadingWtPercent: 5.0,
    recycleFraction: 0.45,
    refiningLossPercent: 4.0,
    unrecoveredLigandUsdPerMolMetal: 180,
    solidAuxiliaryMassKgPerKgProduct: 0.6,
    gridPreset: "eu_average",
    electricityKwhPerKgProduct: 2.4,
    thermalEnergyMjPerKgProduct: 9.5,
    reactants: [
      {
        name: "Aryl Bromide",
        molecularWeightGPerMol: 185.0,
        priceUsdPerKg: 28.0,
        stoichiometricCoeff: 1.0,
        excessPercent: 0,
        assayWtFraction: 0.99,
      },
      {
        name: "Aryl Boronic Acid",
        molecularWeightGPerMol: 136.9,
        priceUsdPerKg: 42.0,
        stoichiometricCoeff: 1.0,
        excessPercent: 15,
        assayWtFraction: 0.98,
      },
      {
        name: "K2CO3 Base",
        molecularWeightGPerMol: 138.21,
        priceUsdPerKg: 2.4,
        stoichiometricCoeff: 1.5,
        excessPercent: 0,
        assayWtFraction: 0.99,
      },
    ],
    solvents: [
      {
        name: "2-MeTHF",
        massKgPerKgProduct: 6.5,
        recycleFraction: 0.65,
        priceUsdPerKg: 5.2,
      },
      {
        name: "Water",
        massKgPerKgProduct: 4.0,
        recycleFraction: 0,
        priceUsdPerKg: 0.05,
      },
    ],
  },
  {
    id: "cu-hmf-dff-green",
    label: "丰产金属 Cu 催化 HMF → DFF 绿色有氧氧化 (高毛利低排放路线)",
    badge: "丰产金属可行路线",
    processTitle: "Earth-Abundant CuOx/CeO2 Aerobic Oxidation of 5-HMF to DFF",
    productName: "2,5-Diformylfuran (DFF)",
    productMw: 124.09,
    isolatedYieldPercent: 93,
    sellingPriceUsdPerKg: 85,
    targetGrossMarginRatio: 0.35,
    metal: "Cu",
    metalPriceUsdPerG: 0.01,
    singlePassTon: 465,
    metalLoadingWtPercent: 8.0,
    recycleFraction: 0.9,
    refiningLossPercent: 0,
    unrecoveredLigandUsdPerMolMetal: 0,
    solidAuxiliaryMassKgPerKgProduct: 0.15,
    gridPreset: "renewable",
    electricityKwhPerKgProduct: 1.5,
    thermalEnergyMjPerKgProduct: 4.2,
    reactants: [
      {
        name: "5-HMF",
        molecularWeightGPerMol: 126.11,
        priceUsdPerKg: 18.0,
        stoichiometricCoeff: 1.0,
        excessPercent: 0,
        assayWtFraction: 0.98,
      },
      {
        name: "Molecular O2",
        molecularWeightGPerMol: 32.0,
        priceUsdPerKg: 0.35,
        stoichiometricCoeff: 0.5,
        excessPercent: 50,
        assayWtFraction: 1.0,
      },
    ],
    solvents: [
      {
        name: "EtOAc",
        massKgPerKgProduct: 3.8,
        recycleFraction: 0.88,
        priceUsdPerKg: 1.6,
      },
    ],
  },
  {
    id: "rh-chiral-hydrogenation",
    label: "Rh 手性不对称氢化初筛 (高载量成本瓶颈 vs 目标 TON 门槛)",
    badge: "Rh 成本瓶颈预警",
    processTitle: "Rh-Phosphine Asymmetric Enamide Hydrogenation Screening",
    productName: "Chiral Amide API Building Block",
    productMw: 219.28,
    isolatedYieldPercent: 95,
    sellingPriceUsdPerKg: 220,
    targetGrossMarginRatio: 0.45,
    metal: "Rh",
    metalPriceUsdPerG: 155.0,
    singlePassTon: 190,
    metalLoadingWtPercent: 100,
    recycleFraction: 0.5,
    refiningLossPercent: 5.0,
    unrecoveredLigandUsdPerMolMetal: 520,
    solidAuxiliaryMassKgPerKgProduct: 0.8,
    gridPreset: "us_average",
    electricityKwhPerKgProduct: 4.2,
    thermalEnergyMjPerKgProduct: 12.0,
    reactants: [
      {
        name: "Prochiral Enamide",
        molecularWeightGPerMol: 217.26,
        priceUsdPerKg: 68.0,
        stoichiometricCoeff: 1.0,
        excessPercent: 0,
        assayWtFraction: 0.99,
      },
      {
        name: "Hydrogen (H2)",
        molecularWeightGPerMol: 2.016,
        priceUsdPerKg: 4.5,
        stoichiometricCoeff: 1.0,
        excessPercent: 20,
        assayWtFraction: 1.0,
      },
    ],
    solvents: [
      {
        name: "THF",
        massKgPerKgProduct: 8.5,
        recycleFraction: 0.3,
        priceUsdPerKg: 3.4,
      },
    ],
  },
];

// ============================================================================
// Pure Deterministic SVG String Builders (Rendered Strictly via <img src="data:image/svg+xml;..." />)
// ============================================================================

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function svgToDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

/**
 * Builds a 2D projection SVG of the active Nelder-Mead simplex, centroid excluding worst,
 * and recommended bound-clamped next bench trial.
 */
export function buildSimplex2dProjectionSvg(
  factors: readonly SimplexFactorSpec[],
  result: SimplexAdvisorResult,
): string {
  const width = 620;
  const height = 270;
  const padL = 58;
  const padR = 26;
  const padT = 26;
  const padB = 44;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const f0 = factors[0] ?? { name: "Factor 1", min: 0, max: 1 };
  const f1 = factors[1] ?? { name: "Normalized Index", min: 0, max: 1 };
  const hasSecondFactor = factors.length >= 2;

  const sx = (val: number): number => {
    const span = Math.max(1e-9, f0.max - f0.min);
    const t = Math.max(0, Math.min(1, (val - f0.min) / span));
    return padL + t * plotW;
  };
  const sy = (val: number): number => {
    const span = Math.max(1e-9, f1.max - f1.min);
    const t = Math.max(0, Math.min(1, (val - f1.min) / span));
    return padT + plotH - t * plotH;
  };

  const geom = result.activeGeometry;
  const vertices = geom.rankedVertices;
  const getX = (coords: readonly number[]): number => coords[0] ?? f0.min;
  const getY = (coords: readonly number[], fallbackIdx = 0.5): number =>
    hasSecondFactor ? (coords[1] ?? f1.min) : f1.min + fallbackIdx * (f1.max - f1.min);

  const gridLines: string[] = [];
  for (let i = 0; i <= 4; i += 1) {
    const t = i / 4;
    const gx = padL + t * plotW;
    const gy = padT + (1 - t) * plotH;
    const xv = f0.min + t * (f0.max - f0.min);
    const yv = f1.min + t * (f1.max - f1.min);
    gridLines.push(
      `<line x1="${gx.toFixed(1)}" y1="${padT}" x2="${gx.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="0.8" />`,
      `<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${gy.toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="0.8" />`,
      `<text x="${gx.toFixed(1)}" y="${(padT + plotH + 16).toFixed(1)}" text-anchor="middle" font-size="10" fill="#475569">${xv.toFixed(1)}</text>`,
      `<text x="${(padL - 8).toFixed(1)}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#475569">${yv.toFixed(1)}</text>`,
    );
  }

  const polyPts = vertices
    .map((v, idx) => `${sx(getX(v.coordinates)).toFixed(1)},${sy(getY(v.coordinates, (idx + 1) / (vertices.length + 1))).toFixed(1)}`)
    .join(" ");

  const worst = geom.worstVertex;
  const centroid = geom.centroidExcludingWorst;
  const rec = result.recommendedTrial;

  const wx = sx(getX(worst.coordinates));
  const wy = sy(getY(worst.coordinates, 0.25));
  const cx = sx(getX(centroid));
  const cy = sy(getY(centroid, 0.5));
  const rx = sx(getX(rec.benchRoundedCoordinates));
  const ry = sy(getY(rec.benchRoundedCoordinates, 0.75));

  const vertexDots = vertices
    .map((v, idx) => {
      const vx = sx(getX(v.coordinates));
      const vy = sy(getY(v.coordinates, (idx + 1) / (vertices.length + 1)));
      const fill =
        v.role === "best"
          ? "#10b981"
          : v.role === "worst"
            ? "#ef4444"
            : "#2563eb";
      return [
        `<circle cx="${vx.toFixed(1)}" cy="${vy.toFixed(1)}" r="5.8" fill="${fill}" stroke="#ffffff" stroke-width="1.6" />`,
        `<text x="${vx.toFixed(1)}" y="${(vy - 9).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#0f172a">${escapeXml(`${v.id} (${v.response.toFixed(1)})`)}</text>`,
      ].join("");
    })
    .join("");

  const xAxisTitle = `${f0.name}${f0.unit ? ` (${f0.unit})` : ""}`;
  const yAxisTitle = hasSecondFactor
    ? `${f1.name}${f1.unit ? ` (${f1.unit})` : ""}`
    : "1D Projection Band";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fbff;">`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="rgba(37,99,235,0.28)" stroke-width="1.2" rx="4" />`,
    gridLines.join(""),
    `<polygon points="${polyPts}" fill="rgba(37,99,235,0.10)" stroke="#2563eb" stroke-width="1.6" />`,
    `<line x1="${wx.toFixed(1)}" y1="${wy.toFixed(1)}" x2="${rx.toFixed(1)}" y2="${ry.toFixed(1)}" stroke="#f59e0b" stroke-width="1.8" stroke-dasharray="5 3" />`,
    `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="#64748b" stroke="#ffffff" stroke-width="1.4" />`,
    `<text x="${(cx + 8).toFixed(1)}" y="${(cy + 4).toFixed(1)}" font-size="9.5" fill="#475569">Centroid</text>`,
    vertexDots,
    `<polygon points="${rx.toFixed(1)},${(ry - 7.5).toFixed(1)} ${(rx + 7.5).toFixed(1)},${ry.toFixed(1)} ${rx.toFixed(1)},${(ry + 7.5).toFixed(1)} ${(rx - 7.5).toFixed(1)},${ry.toFixed(1)}" fill="#f59e0b" stroke="#b45309" stroke-width="1.6" />`,
    `<text x="${rx.toFixed(1)}" y="${(ry + 17).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#b45309">${escapeXml(`Next: ${rec.operation}${rec.wasClamped ? " [Clamped]" : ""}`)}</text>`,
    `<text x="${(padL + plotW / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="11" font-weight="600" fill="#1e3a8a">${escapeXml(xAxisTitle)}</text>`,
    `<text x="15" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="#1e3a8a" transform="rotate(-90 15 ${(padT + plotH / 2).toFixed(1)})">${escapeXml(yAxisTitle)}</text>`,
    `</svg>`,
  ].join("");
}

/**
 * Builds a dual-panel Time-on-Stream SVG comparing (Left) Apparent Conversion Ratio X(t)/X0
 * vs Schüth/Scott True Intrinsic Activity a_true(t), and (Right) Power-Law TOF/Activity decay.
 */
export function buildDeactivationAndStabilitySvg(
  stability: ConversionCorrectedStabilityResult | null,
  powerLaw: PowerLawModelComparisonResult | null,
): string {
  const width = 660;
  const height = 260;
  const leftX = 48;
  const rightX = 366;
  const panelW = 266;
  const topY = 30;
  const panelH = 186;

  const elements: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fbff;">`,
    `<rect x="${leftX}" y="${topY}" width="${panelW}" height="${panelH}" fill="#ffffff" stroke="rgba(37,99,235,0.24)" rx="4" />`,
    `<rect x="${rightX}" y="${topY}" width="${panelW}" height="${panelH}" fill="#ffffff" stroke="rgba(37,99,235,0.24)" rx="4" />`,
    `<text x="${leftX + panelW / 2}" y="18" text-anchor="middle" font-size="11" font-weight="650" fill="#1e3a8a">Schüth Conversion Masking vs True a(t)</text>`,
    `<text x="${rightX + panelW / 2}" y="18" text-anchor="middle" font-size="11" font-weight="650" fill="#1e3a8a">Power-Law Activity / TOF Decay &amp; t_regen</text>`,
  ];

  // Left panel: Stability
  if (stability && stability.predictedPoints.length >= 2) {
    const maxT = Math.max(
      1,
      ...stability.predictedPoints.map((p) => p.time),
      stability.halfLife ?? 0,
    );
    const sx = (t: number) => leftX + Math.min(1, Math.max(0, t / maxT)) * panelW;
    const sy = (y: number) => topY + panelH - Math.min(1.05, Math.max(0, y)) * panelH;

    for (const tick of [0, 0.25, 0.5, 0.75, 1.0]) {
      const gy = sy(tick);
      elements.push(
        `<line x1="${leftX}" y1="${gy.toFixed(1)}" x2="${leftX + panelW}" y2="${gy.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8" />`,
        `<text x="${leftX - 6}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#64748b">${(tick * 100).toFixed(0)}%</text>`,
      );
    }

    const apparentPath: string[] = [];
    const truePath: string[] = [];
    for (let i = 0; i <= 32; i += 1) {
      const t = (i / 32) * maxT;
      const xPred = predictDeactivatingReactorConversion(
        {
          initialDamkohlerNumber: stability.initialDamkohlerNumber,
          kd: stability.kd,
          equilibriumConversion: stability.equilibriumConversion,
          reactorModel: stability.reactorModel,
        },
        t,
      );
      const appRatio =
        stability.fittedInitialConversion > 0
          ? xPred / stability.fittedInitialConversion
          : 0;
      const trueAct = Math.exp(-stability.kd * t);
      apparentPath.push(`${i === 0 ? "M" : "L"}${sx(t).toFixed(1)},${sy(appRatio).toFixed(1)}`);
      truePath.push(`${i === 0 ? "M" : "L"}${sx(t).toFixed(1)},${sy(trueAct).toFixed(1)}`);
    }

    elements.push(
      `<path d="${apparentPath.join(" ")}" fill="none" stroke="#f59e0b" stroke-width="2" stroke-dasharray="5 3" />`,
      `<path d="${truePath.join(" ")}" fill="none" stroke="#2563eb" stroke-width="2.2" />`,
    );

    for (const pt of stability.predictedPoints) {
      elements.push(
        `<circle cx="${sx(pt.time).toFixed(1)}" cy="${sy(pt.apparentConversionRatio).toFixed(1)}" r="3.4" fill="#f59e0b" />`,
        `<circle cx="${sx(pt.time).toFixed(1)}" cy="${sy(pt.trueIntrinsicActivity).toFixed(1)}" r="3.6" fill="#2563eb" />`,
      );
    }

    elements.push(
      `<text x="${leftX + 8}" y="${topY + panelH - 18}" font-size="9.5" font-weight="600" fill="#b45309">-- Apparent X(t)/X₀</text>`,
      `<text x="${leftX + 8}" y="${topY + panelH - 6}" font-size="9.5" font-weight="600" fill="#1d4ed8">— True Intrinsic a(t)</text>`,
      `<text x="${leftX + panelW / 2}" y="${height - 10}" text-anchor="middle" font-size="10.5" fill="#334155">Time-on-Stream (0 – ${maxT.toFixed(0)} h)</text>`,
    );
  }

  // Right panel: Power-Law Comparison
  if (powerLaw) {
    const best = powerLaw.bestModel;
    const pts = best.predictedPoints;
    const maxT = Math.max(1, ...pts.map((p) => p.time));
    const maxY = Math.max(1e-6, best.initialValue, ...pts.map((p) => p.observedValue)) * 1.06;
    const sx = (t: number) => rightX + Math.min(1, Math.max(0, t / maxT)) * panelW;
    const sy = (v: number) => topY + panelH - Math.min(1, Math.max(0, v / maxY)) * panelH;

    for (const frac of [0, 0.25, 0.5, 0.75, 1.0]) {
      const gy = topY + panelH - frac * panelH;
      elements.push(
        `<line x1="${rightX}" y1="${gy.toFixed(1)}" x2="${rightX + panelW}" y2="${gy.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8" />`,
        `<text x="${rightX - 5}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${(frac * maxY).toFixed(0)}</text>`,
      );
    }

    const curvePath: string[] = [];
    for (let i = 0; i <= 32; i += 1) {
      const t = (i / 32) * maxT;
      const yVal = predictPowerLawActivity(
        {
          kd: best.kd,
          order: best.order,
          initialValue: best.initialValue,
          residualActivityFraction: best.residualActivityFraction,
        },
        t,
      );
      curvePath.push(`${i === 0 ? "M" : "L"}${sx(t).toFixed(1)},${sy(yVal).toFixed(1)}`);
    }
    elements.push(`<path d="${curvePath.join(" ")}" fill="none" stroke="#059669" stroke-width="2.2" />`);

    for (const pt of pts) {
      elements.push(
        `<circle cx="${sx(pt.time).toFixed(1)}" cy="${sy(pt.observedValue).toFixed(1)}" r="3.8" fill="#059669" stroke="#ffffff" stroke-width="1" />`,
      );
    }

    if (best.halfLife !== undefined && best.halfLife <= maxT) {
      const hx = sx(best.halfLife);
      elements.push(
        `<line x1="${hx.toFixed(1)}" y1="${topY}" x2="${hx.toFixed(1)}" y2="${topY + panelH}" stroke="#2563eb" stroke-dasharray="4 3" stroke-width="1.3" />`,
        `<text x="${(hx + 4).toFixed(1)}" y="${topY + 14}" font-size="9.5" font-weight="600" fill="#1d4ed8">t₁/₂=${best.halfLife.toFixed(1)}h</text>`,
      );
    }

    elements.push(
      `<text x="${rightX + panelW - 8}" y="${topY + 14}" text-anchor="end" font-size="9.5" font-weight="600" fill="#047857">${escapeXml(`Best: d=${best.order.toFixed(2)} (R²=${best.rSquared.toFixed(3)})`)}</text>`,
      `<text x="${rightX + panelW / 2}" y="${height - 10}" text-anchor="middle" font-size="10.5" fill="#334155">Time-on-Stream (0 – ${maxT.toFixed(0)} h)</text>`,
    );
  }

  elements.push(`</svg>`);
  return elements.join("");
}

/**
 * Builds a dual-panel Weibull Reliability SVG: (Left) Linearized Weibull Probability Plot
 * (ln(t) vs Weibit) and (Right) Survival Function R(t) with B10, B50, and censored ticks.
 */
export function buildWeibullReliabilitySvg(
  weibull: WeibullCensoredLifetimeResult,
  missionHours?: number,
): string {
  const width = 660;
  const height = 260;
  const leftX = 48;
  const rightX = 366;
  const panelW = 266;
  const topY = 30;
  const panelH = 186;

  const elements: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fbff;">`,
    `<rect x="${leftX}" y="${topY}" width="${panelW}" height="${panelH}" fill="#ffffff" stroke="rgba(37,99,235,0.24)" rx="4" />`,
    `<rect x="${rightX}" y="${topY}" width="${panelW}" height="${panelH}" fill="#ffffff" stroke="rgba(37,99,235,0.24)" rx="4" />`,
    `<text x="${leftX + panelW / 2}" y="18" text-anchor="middle" font-size="11" font-weight="650" fill="#1e3a8a">Weibull Probability Plot (Weibit vs ln t)</text>`,
    `<text x="${rightX + panelW / 2}" y="18" text-anchor="middle" font-size="11" font-weight="650" fill="#1e3a8a">Survival Reliability Curve R(t) &amp; B10/B50</text>`,
  ];

  // Left: Weibit vs ln(t)
  const pts = weibull.plotPoints;
  if (pts.length >= 2) {
    const xs = pts.map((p) => p.lnLifetime);
    const ys = pts.flatMap((p) => [p.weibit, p.predictedWeibitMle, p.predictedWeibit]);
    const minX = Math.min(...xs) - 0.18;
    const maxX = Math.max(...xs) + 0.18;
    const minY = Math.min(...ys) - 0.35;
    const maxY = Math.max(...ys) + 0.35;

    const sx = (x: number) => leftX + ((x - minX) / Math.max(1e-6, maxX - minX)) * panelW;
    const sy = (y: number) => topY + panelH - ((y - minY) / Math.max(1e-6, maxY - minY)) * panelH;

    const x0 = minX;
    const x1 = maxX;
    const mleY0 = weibull.beta * (x0 - Math.log(weibull.eta));
    const mleY1 = weibull.beta * (x1 - Math.log(weibull.eta));
    const mrrY0 = weibull.medianRank.weibitSlope * x0 + weibull.medianRank.weibitIntercept;
    const mrrY1 = weibull.medianRank.weibitSlope * x1 + weibull.medianRank.weibitIntercept;

    elements.push(
      `<line x1="${sx(x0).toFixed(1)}" y1="${sy(mrrY0).toFixed(1)}" x2="${sx(x1).toFixed(1)}" y2="${sy(mrrY1).toFixed(1)}" stroke="#94a3b8" stroke-width="1.6" stroke-dasharray="4 3" />`,
      `<line x1="${sx(x0).toFixed(1)}" y1="${sy(mleY0).toFixed(1)}" x2="${sx(x1).toFixed(1)}" y2="${sy(mleY1).toFixed(1)}" stroke="#2563eb" stroke-width="2.1" />`,
    );

    for (const pt of pts) {
      elements.push(
        `<circle cx="${sx(pt.lnLifetime).toFixed(1)}" cy="${sy(pt.weibit).toFixed(1)}" r="4" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.2" />`,
      );
    }

    elements.push(
      `<text x="${leftX + 8}" y="${topY + 15}" font-size="9.5" font-weight="600" fill="#1d4ed8">— MLE β=${weibull.beta.toFixed(2)}</text>`,
      `<text x="${leftX + 8}" y="${topY + 28}" font-size="9.5" fill="#64748b">-- MRR R²=${weibull.medianRank.rSquared.toFixed(3)}</text>`,
      `<text x="${leftX + panelW / 2}" y="${height - 10}" text-anchor="middle" font-size="10.5" fill="#334155">ln(Lifetime t)</text>`,
    );
  }

  // Right: Survival R(t)
  const maxT = Math.max(weibull.b90 * 1.15, missionHours ? missionHours * 1.15 : 0, 10);
  const sxR = (t: number) => rightX + Math.min(1, Math.max(0, t / maxT)) * panelW;
  const syR = (r: number) => topY + panelH - Math.min(1, Math.max(0, r)) * panelH;

  for (const rTick of [0, 0.25, 0.5, 0.75, 0.9, 1.0]) {
    const gy = syR(rTick);
    elements.push(
      `<line x1="${rightX}" y1="${gy.toFixed(1)}" x2="${rightX + panelW}" y2="${gy.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.8" />`,
      `<text x="${rightX - 5}" y="${(gy + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${(rTick * 100).toFixed(0)}%</text>`,
    );
  }

  const survPath: string[] = [];
  for (let i = 0; i <= 40; i += 1) {
    const t = (i / 40) * maxT;
    const rVal = weibullReliabilityAt(weibull.beta, weibull.eta, t);
    survPath.push(`${i === 0 ? "M" : "L"}${sxR(t).toFixed(1)},${syR(rVal).toFixed(1)}`);
  }
  elements.push(`<path d="${survPath.join(" ")}" fill="none" stroke="#2563eb" stroke-width="2.3" />`);

  const b10X = sxR(weibull.b10);
  const b50X = sxR(weibull.b50);
  elements.push(
    `<circle cx="${b10X.toFixed(1)}" cy="${syR(0.9).toFixed(1)}" r="4.2" fill="#059669" stroke="#ffffff" stroke-width="1.2" />`,
    `<text x="${(b10X + 5).toFixed(1)}" y="${(syR(0.9) - 4).toFixed(1)}" font-size="9.5" font-weight="600" fill="#047857">B10=${weibull.b10.toFixed(0)}h</text>`,
    `<circle cx="${b50X.toFixed(1)}" cy="${syR(0.5).toFixed(1)}" r="4.2" fill="#d97706" stroke="#ffffff" stroke-width="1.2" />`,
    `<text x="${(b50X + 5).toFixed(1)}" y="${(syR(0.5) - 4).toFixed(1)}" font-size="9.5" font-weight="600" fill="#b45309">B50=${weibull.b50.toFixed(0)}h</text>`,
  );

  if (missionHours !== undefined && missionHours > 0 && missionHours <= maxT) {
    const mx = sxR(missionHours);
    const mr = weibullReliabilityAt(weibull.beta, weibull.eta, missionHours);
    elements.push(
      `<line x1="${mx.toFixed(1)}" y1="${topY}" x2="${mx.toFixed(1)}" y2="${topY + panelH}" stroke="#7c3aed" stroke-dasharray="3 3" stroke-width="1.3" />`,
      `<circle cx="${mx.toFixed(1)}" cy="${syR(mr).toFixed(1)}" r="3.8" fill="#7c3aed" />`,
    );
  }

  elements.push(
    `<text x="${rightX + panelW / 2}" y="${height - 10}" text-anchor="middle" font-size="10.5" fill="#334155">Operating Time t (0 – ${maxT.toFixed(0)} h)</text>`,
    `</svg>`,
  );
  return elements.join("");
}

/**
 * Builds a dual-bar TEA Cost ($/kg product) & Carbon Footprint (kg CO2e/kg product) SVG chart.
 */
export function buildTeaCostAndCarbonSvg(tea: EarlyStageCatalystTeaResult): string {
  const width = 660;
  const height = 228;
  const barX = 158;
  const barMaxW = 468;

  const rawCost = tea.rawMaterialCostUsdPerKg;
  const catCost = tea.catalystCostUsdPerKg;
  const utilCost = tea.solventAndEnergyCostUsdPerKg;
  const sellPrice = tea.productSellingPriceUsdPerKg ?? tea.totalVariableCostUsdPerKg * 1.25;
  const costScale = Math.max(1e-3, tea.totalVariableCostUsdPerKg, sellPrice) * 1.08;

  const wCost = (v: number) => Math.max(0, (v / costScale) * barMaxW);
  const rawW = wCost(rawCost);
  const catW = wCost(catCost);
  const utilW = wCost(utilCost);
  const sellX = barX + wCost(sellPrice);

  const cef = tea.carbonAndEFactor;
  const virginCo2 = cef.solventVirginKgCo2ePerKgProduct;
  const recCo2 = cef.solventRecoveryKgCo2ePerKgProduct;
  const dispCo2 = cef.solventDisposalKgCo2ePerKgProduct;
  const elecCo2 = cef.electricityKgCo2ePerKgProduct;
  const thermCo2 = cef.thermalKgCo2ePerKgProduct;
  const co2Scale = Math.max(0.5, tea.totalSolventEnergyKgCo2ePerKgProduct) * 1.12;
  const wCo2 = (v: number) => Math.max(0, (v / co2Scale) * barMaxW);

  const vW = wCo2(virginCo2);
  const rW = wCo2(recCo2);
  const dW = wCo2(dispCo2);
  const eW = wCo2(elecCo2);
  const tW = wCo2(thermCo2);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fbff;">`,
    `<text x="16" y="24" font-size="11.5" font-weight="700" fill="#1e3a8a">1. Variable Cost Attribution ($/kg Isolated Product)</text>`,
    `<text x="16" y="64" font-size="10.5" font-weight="600" fill="#334155">Total: $${tea.totalVariableCostUsdPerKg.toFixed(2)}/kg</text>`,
    `<rect x="${barX}" y="44" width="${barMaxW}" height="30" rx="6" fill="#e2e8f0" />`,
    `<rect x="${barX.toFixed(1)}" y="44" width="${rawW.toFixed(1)}" height="30" fill="#2563eb" />`,
    `<rect x="${(barX + rawW).toFixed(1)}" y="44" width="${catW.toFixed(1)}" height="30" fill="#f59e0b" />`,
    `<rect x="${(barX + rawW + catW).toFixed(1)}" y="44" width="${utilW.toFixed(1)}" height="30" fill="#0ea5e9" />`,
    `<line x1="${sellX.toFixed(1)}" y1="36" x2="${sellX.toFixed(1)}" y2="82" stroke="#059669" stroke-width="2.2" stroke-dasharray="4 2" />`,
    `<text x="${Math.min(width - 8, sellX).toFixed(1)}" y="33" text-anchor="end" font-size="9.5" font-weight="700" fill="#047857">${escapeXml(`Price $${sellPrice.toFixed(0)}/kg`)}</text>`,
    `<text x="${barX}" y="94" font-size="9.8" fill="#1d4ed8">■ Raw Mat. $${rawCost.toFixed(2)}</text>`,
    `<text x="${barX + 148}" y="94" font-size="9.8" fill="#b45309">■ Catalyst (${escapeXml(tea.catalyst.metalSymbol)}) $${catCost.toFixed(2)} (${tea.catalystShareOfVariableCostPercent.toFixed(1)}%)</text>`,
    `<text x="${barX + 362}" y="94" font-size="9.8" fill="#0369a1">■ Solvent/Util. $${utilCost.toFixed(2)}</text>`,

    `<text x="16" y="132" font-size="11.5" font-weight="700" fill="#1e3a8a">2. Lifecycle Carbon Footprint (kg CO2e / kg Product)</text>`,
    `<text x="16" y="172" font-size="10.5" font-weight="600" fill="#334155">${tea.totalSolventEnergyKgCo2ePerKgProduct.toFixed(2)} kg CO2e/kg</text>`,
    `<rect x="${barX}" y="152" width="${barMaxW}" height="30" rx="6" fill="#e2e8f0" />`,
    `<rect x="${barX.toFixed(1)}" y="152" width="${vW.toFixed(1)}" height="30" fill="#3b82f6" />`,
    `<rect x="${(barX + vW).toFixed(1)}" y="152" width="${rW.toFixed(1)}" height="30" fill="#10b981" />`,
    `<rect x="${(barX + vW + rW).toFixed(1)}" y="152" width="${dW.toFixed(1)}" height="30" fill="#ef4444" />`,
    `<rect x="${(barX + vW + rW + dW).toFixed(1)}" y="152" width="${eW.toFixed(1)}" height="30" fill="#6366f1" />`,
    `<rect x="${(barX + vW + rW + dW + eW).toFixed(1)}" y="152" width="${tW.toFixed(1)}" height="30" fill="#f97316" />`,
    `<text x="${barX}" y="204" font-size="9.5" fill="#1d4ed8">■ Virgin Solv. ${virginCo2.toFixed(2)}</text>`,
    `<text x="${barX + 112}" y="204" font-size="9.5" fill="#047857">■ Distill. ${recCo2.toFixed(2)}</text>`,
    `<text x="${barX + 198}" y="204" font-size="9.5" fill="#b91c1c">■ Disposal ${dispCo2.toFixed(2)}</text>`,
    `<text x="${barX + 292}" y="204" font-size="9.5" fill="#4338ca">■ Elec. ${elecCo2.toFixed(2)}</text>`,
    `<text x="${barX + 372}" y="204" font-size="9.5" fill="#c2410c">■ Thermal ${thermCo2.toFixed(2)}</text>`,
    `</svg>`,
  ].join("");
}

// ============================================================================
// UI Metadata & Liquid Glass Inline Style Tokens
// ============================================================================

const WEIBULL_REGIME_META: Readonly<
  Record<
    WeibullFailureRegime,
    { readonly label: string; readonly color: string; readonly bg: string; readonly border: string }
  >
> = {
  early_failure: {
    label: "早期磨合失效 (β < 1 · 递减风险率)",
    color: "#b45309",
    bg: "rgba(245,158,11,0.12)",
    border: "rgba(245,158,11,0.34)",
  },
  random_failure: {
    label: "随机恒定风险 (β ≈ 1 · 记忆无关指数区)",
    color: "#1d4ed8",
    bg: "rgba(37,99,235,0.10)",
    border: "rgba(37,99,235,0.28)",
  },
  wear_out: {
    label: "老化磨损失效 (β > 1 · 递增风险率)",
    color: "#b91c1c",
    bg: "rgba(239,68,68,0.11)",
    border: "rgba(239,68,68,0.32)",
  },
};

const TEA_STATUS_META: Readonly<
  Record<
    EarlyStageTeaFeasibilityStatus,
    { readonly label: string; readonly color: string; readonly bg: string; readonly border: string }
  >
> = {
  viable: {
    label: "✓ 经济可行 · 满足目标毛利率与 TON 门槛",
    color: "#047857",
    bg: "rgba(16,185,129,0.12)",
    border: "rgba(16,185,129,0.35)",
  },
  marginal_ton_limited: {
    label: "⚠ 边际受限 · 需提升 TON 或回收率达标毛利",
    color: "#b45309",
    bg: "rgba(245,158,11,0.13)",
    border: "rgba(245,158,11,0.36)",
  },
  catalyst_cost_prohibitive: {
    label: "✕ 催化剂成本超限 · 低于盈亏平衡 TON",
    color: "#b91c1c",
    bg: "rgba(239,68,68,0.12)",
    border: "rgba(239,68,68,0.36)",
  },
  raw_material_negative_margin: {
    label: "✕ 原料倒挂 · 非催化成本已超产品售价",
    color: "#991b1b",
    bg: "rgba(185,28,28,0.14)",
    border: "rgba(185,28,28,0.42)",
  },
};

const GLASS_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  background: "linear-gradient(180deg, rgba(255,255,255,0.94) 0%, rgba(244,248,255,0.92) 100%)",
  backdropFilter: "blur(18px) saturate(145%)",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.85), 0 8px 24px rgba(15,23,42,0.05)",
  padding: "14px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 12,
  color: "#0f172a",
};

const SUB_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  background: "rgba(255,255,255,0.86)",
  padding: "11px 13px",
  display: "flex",
  flexDirection: "column",
  gap: 9,
};

const KPI_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.15)",
  borderRadius: 11,
  background: "linear-gradient(180deg, #ffffff 0%, #f8fbff 100%)",
  padding: "9px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const INPUT_STYLE: React.CSSProperties = {
  height: 30,
  padding: "0 8px",
  borderRadius: 8,
  border: "1px solid rgba(37,99,235,0.24)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12,
};

const PILL_BTN_BASE: React.CSSProperties = {
  padding: "5px 12px",
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 620,
  cursor: "pointer",
  transition: "all 120ms ease",
};

// ============================================================================
// Main Workbench Component
// ============================================================================

export function SimplexLifetimeAndTeaPanel({
  defaultExpanded = true,
  initialTab = "simplex",
  initialSimplexPresetId,
  initialDeactivationPresetId,
  initialWeibullPresetId,
  initialTeaPresetId,
  topicTitle,
  onApplySimplexTrial,
}: SimplexLifetimeAndTeaPanelProps): React.ReactElement {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<SimplexLifetimeTeaSubTab>(initialTab);

  // --------------------------------------------------------------------------
  // Tab 1 State: Nelder-Mead Bench Simplex Advisor
  // --------------------------------------------------------------------------
  const startSimplexPreset =
    SIMPLEX_BENCH_PRESETS.find((p) => p.id === initialSimplexPresetId) ??
    SIMPLEX_BENCH_PRESETS[0];

  const [simplexPresetId, setSimplexPresetId] = useState<string>(startSimplexPreset.id);
  const [simplexGoal, setSimplexGoal] = useState<OptimizationGoal>(startSimplexPreset.goal);
  const [simplexResponseUnit, setSimplexResponseUnit] = useState<string>(
    startSimplexPreset.responseUnit,
  );
  const [simplexFactors, setSimplexFactors] = useState<SimplexFactorSpec[]>(() => [
    ...startSimplexPreset.factors,
  ]);
  const [simplexVertices, setSimplexVertices] = useState<SimplexVertex[]>(() =>
    startSimplexPreset.vertices.map((v) => ({
      ...v,
      coordinates: [...v.coordinates],
    })),
  );
  const [simplexCoeffs, setSimplexCoeffs] = useState<NelderMeadCoefficients>(
    DEFAULT_NELDER_MEAD_COEFFICIENTS,
  );
  const [initMethod, setInitMethod] = useState<InitialSimplexDesignMethod>("spendley-regular");
  const [initStepFraction, setInitStepFraction] = useState<number>(0.25);
  const [probeReflectionY, setProbeReflectionY] = useState<string>("");
  const [probeSecondaryY, setProbeSecondaryY] = useState<string>("");
  const [shrinkResponses, setShrinkResponses] = useState<string[]>([]);

  const handleLoadSimplexPreset = useCallback((preset: SimplexBenchPreset) => {
    setSimplexPresetId(preset.id);
    setSimplexGoal(preset.goal);
    setSimplexResponseUnit(preset.responseUnit);
    setSimplexFactors([...preset.factors]);
    setSimplexVertices(
      preset.vertices.map((v) => ({
        ...v,
        coordinates: [...v.coordinates],
      })),
    );
    setProbeReflectionY("");
    setProbeSecondaryY("");
    setShrinkResponses([]);
  }, []);

  const handleGenerateInitialSimplex = useCallback(() => {
    try {
      const design = generateInitialBenchSimplex({
        factors: simplexFactors,
        method: initMethod,
        stepFraction: Math.min(1, Math.max(0.05, initStepFraction)),
      });
      setSimplexVertices(
        design.trials.map((t, idx) => ({
          id: t.trialId,
          coordinates: [...t.benchRoundedCoordinates],
          response: simplexGoal === "maximize" ? 70 + idx * 4 : 6 - idx * 0.8,
          label: `${design.method} #${idx + 1}`,
        })),
      );
      setProbeReflectionY("");
      setProbeSecondaryY("");
      setShrinkResponses([]);
    } catch {
      // Invalid factor bounds handled by live evaluation banner
    }
  }, [simplexFactors, initMethod, initStepFraction, simplexGoal]);

  // First pass without secondary probe to know which secondary probe (if any) is requested
  const reflectionStagePreview = useMemo(() => {
    try {
      const yR = probeReflectionY.trim() !== "" ? Number(probeReflectionY) : undefined;
      const stage: SimplexStageEvaluation | undefined =
        yR !== undefined && Number.isFinite(yR) ? { reflection: { response: yR } } : undefined;
      const res = adviseNextSimplexTrial({
        factors: simplexFactors,
        vertices: simplexVertices,
        goal: simplexGoal,
        coefficients: simplexCoeffs,
        stageEvaluation: stage,
      });
      return { ok: true as const, result: res };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [simplexFactors, simplexVertices, simplexGoal, simplexCoeffs, probeReflectionY]);

  const simplexEvaluation = useMemo(() => {
    if (!reflectionStagePreview.ok) {
      return reflectionStagePreview;
    }
    const preview = reflectionStagePreview.result;
    const yR = probeReflectionY.trim() !== "" ? Number(probeReflectionY) : undefined;
    const ySec = probeSecondaryY.trim() !== "" ? Number(probeSecondaryY) : undefined;

    if (
      yR === undefined ||
      !Number.isFinite(yR) ||
      ySec === undefined ||
      !Number.isFinite(ySec) ||
      preview.simplexUpdated
    ) {
      return reflectionStagePreview;
    }

    const op = preview.recommendedTrial.operation;
    if (
      op !== "expansion" &&
      op !== "outside-contraction" &&
      op !== "inside-contraction"
    ) {
      return reflectionStagePreview;
    }

    try {
      const stageEvaluation: SimplexStageEvaluation =
        op === "expansion"
          ? { reflection: { response: yR }, expansion: { response: ySec } }
          : op === "outside-contraction"
            ? { reflection: { response: yR }, outsideContraction: { response: ySec } }
            : { reflection: { response: yR }, insideContraction: { response: ySec } };

      const fullRes = adviseNextSimplexTrial({
        factors: simplexFactors,
        vertices: simplexVertices,
        goal: simplexGoal,
        coefficients: simplexCoeffs,
        stageEvaluation,
      });
      return { ok: true as const, result: fullRes };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    reflectionStagePreview,
    probeReflectionY,
    probeSecondaryY,
    simplexFactors,
    simplexVertices,
    simplexGoal,
    simplexCoeffs,
  ]);

  const handleCommitSimplexStep = useCallback(() => {
    if (!simplexEvaluation.ok) return;
    const res = simplexEvaluation.result;
    if (res.simplexUpdated) {
      setSimplexVertices(
        res.activeSimplex.map((v) => ({
          id: v.id,
          coordinates: [...v.coordinates],
          response: v.response,
          label: v.label,
        })),
      );
      setProbeReflectionY("");
      setProbeSecondaryY("");
      setShrinkResponses([]);
      return;
    }
    if (res.stepResolution.status === "shrink-required") {
      const k = simplexFactors.length;
      const evaluatedShrink: SimplexVertex[] = res.recommendedBatchTrials.map((trial, idx) => {
        const parsed = Number(shrinkResponses[idx]);
        return {
          id: `S${idx + 1}`,
          coordinates: [...trial.benchRoundedCoordinates],
          response: Number.isFinite(parsed) ? parsed : res.inputGeometry.bestVertex.response,
        };
      });
      if (evaluatedShrink.length === k) {
        const shrunkVertices = applyShrinkEvaluations(
          simplexFactors,
          res.inputGeometry.bestVertex,
          evaluatedShrink,
        );
        setSimplexVertices(shrunkVertices);
        setProbeReflectionY("");
        setProbeSecondaryY("");
        setShrinkResponses([]);
      }
    }
  }, [simplexEvaluation, simplexFactors, shrinkResponses]);

  // --------------------------------------------------------------------------
  // Tab 2 State: Time-on-Stream Catalyst Deactivation & Schüth Stability
  // --------------------------------------------------------------------------
  const startDeactPreset =
    TOS_DEACTIVATION_PRESETS.find((p) => p.id === initialDeactivationPresetId) ??
    TOS_DEACTIVATION_PRESETS[0];

  const [deactPresetId, setDeactPresetId] = useState<string>(startDeactPreset.id);
  const [reactorModel, setReactorModel] = useState<StabilityReactorModel>(
    startDeactPreset.reactorModel,
  );
  const [equilibriumConversion, setEquilibriumConversion] = useState<number>(
    startDeactPreset.equilibriumConversion,
  );
  const [regenThreshold, setRegenThreshold] = useState<number>(
    startDeactPreset.regenerationActivityThreshold,
  );
  const [molarFeedRate, setMolarFeedRate] = useState<number>(startDeactPreset.molarFeedRate);
  const [activeSitesMol, setActiveSitesMol] = useState<number>(startDeactPreset.activeSitesMol);
  const [initialTofInput, setInitialTofInput] = useState<number>(startDeactPreset.initialTof);
  const [residualActivity, setResidualActivity] = useState<number>(
    startDeactPreset.residualActivityFraction,
  );
  const [maxCokeLimit, setMaxCokeLimit] = useState<number>(startDeactPreset.maxCokeLimit);
  const [conversionRows, setConversionRows] = useState<TosConversionPoint[]>(() => [
    ...startDeactPreset.conversionPoints,
  ]);
  const [activityRows, setActivityRows] = useState<TosActivityPoint[]>(() => [
    ...startDeactPreset.activityPoints,
  ]);
  const [cokingRows, setCokingRows] = useState<VoorhiesCokingPoint[]>(() => [
    ...startDeactPreset.cokingPoints,
  ]);

  const handleLoadDeactPreset = useCallback((preset: TosDeactivationPreset) => {
    setDeactPresetId(preset.id);
    setReactorModel(preset.reactorModel);
    setEquilibriumConversion(preset.equilibriumConversion);
    setRegenThreshold(preset.regenerationActivityThreshold);
    setMolarFeedRate(preset.molarFeedRate);
    setActiveSitesMol(preset.activeSitesMol);
    setInitialTofInput(preset.initialTof);
    setResidualActivity(preset.residualActivityFraction);
    setMaxCokeLimit(preset.maxCokeLimit);
    setConversionRows([...preset.conversionPoints]);
    setActivityRows([...preset.activityPoints]);
    setCokingRows([...preset.cokingPoints]);
  }, []);

  const stabilityEval = useMemo(() => {
    try {
      const result = fitConversionCorrectedStability(conversionRows, {
        equilibriumConversion,
        reactorModel,
        regenerationActivityThreshold: regenThreshold,
        ...(molarFeedRate > 0 ? { molarFeedRate } : {}),
        ...(activeSitesMol > 0 ? { activeSitesMol } : {}),
        ...(initialTofInput > 0 ? { initialTof: initialTofInput } : {}),
      });
      return { ok: true as const, result };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    conversionRows,
    equilibriumConversion,
    reactorModel,
    regenThreshold,
    molarFeedRate,
    activeSitesMol,
    initialTofInput,
  ]);

  const powerLawEval = useMemo(() => {
    try {
      const result = comparePowerLawDeactivationModels(activityRows, {
        residualActivityFraction: residualActivity,
        regenerationActivityThreshold: regenThreshold,
        ...(initialTofInput > 0 ? { initialTof: initialTofInput } : {}),
      });
      return { ok: true as const, result };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [activityRows, residualActivity, regenThreshold, initialTofInput]);

  const voorhiesEval = useMemo(():
    | { readonly ok: true; readonly result: VoorhiesCokingFitResult }
    | { readonly ok: false; readonly error: string } => {
    try {
      const result = fitVoorhiesCokingLaw(cokingRows, {
        fitMethod: "nonlinear",
        ...(maxCokeLimit > 0 ? { maxCokeLimit } : {}),
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }, [cokingRows, maxCokeLimit]);

  // --------------------------------------------------------------------------
  // Tab 3 State: Right-Censored Weibull Reliability
  // --------------------------------------------------------------------------
  const startWeibullPreset =
    WEIBULL_RELIABILITY_PRESETS.find((p) => p.id === initialWeibullPresetId) ??
    WEIBULL_RELIABILITY_PRESETS[0];

  const [weibullPresetId, setWeibullPresetId] = useState<string>(startWeibullPreset.id);
  const [weibullSamples, setWeibullSamples] = useState<WeibullLifetimeSample[]>(() => [
    ...startWeibullPreset.samples,
  ]);
  const [medianRankMethod, setMedianRankMethod] = useState<MedianRankMethod>("benard");
  const [mrrDirection, setMrrDirection] = useState<MrrRegressionDirection>("y_on_x");
  const [randomBetaTolerance, setRandomBetaTolerance] = useState<number>(
    DEFAULT_RANDOM_BETA_TOLERANCE,
  );
  const [missionHours, setMissionHours] = useState<number>(startWeibullPreset.missionHours);

  const handleLoadWeibullPreset = useCallback((preset: WeibullReliabilityPreset) => {
    setWeibullPresetId(preset.id);
    setWeibullSamples([...preset.samples]);
    setMissionHours(preset.missionHours);
  }, []);

  const weibullEval = useMemo(() => {
    try {
      const result = fitWeibullCensoredLifetime(weibullSamples, {
        medianRankMethod,
        mrrDirection,
        randomBetaTolerance,
      });
      const missionReliability =
        missionHours > 0 ? weibullReliabilityAt(result.beta, result.eta, missionHours) : 1;
      const missionHazard =
        missionHours > 0 ? weibullHazardRateAt(result.beta, result.eta, missionHours) : 0;
      return {
        ok: true as const,
        result,
        missionReliability,
        missionHazard,
      };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [weibullSamples, medianRankMethod, mrrDirection, randomBetaTolerance, missionHours]);

  // --------------------------------------------------------------------------
  // Tab 4 State: Early-Stage Catalyst TEA & E-Factor Carbon Footprint
  // --------------------------------------------------------------------------
  const startTeaPreset =
    EARLY_STAGE_TEA_PRESETS.find((p) => p.id === initialTeaPresetId) ??
    EARLY_STAGE_TEA_PRESETS[0];

  const [teaPresetId, setTeaPresetId] = useState<string>(startTeaPreset.id);
  const [teaTitle, setTeaTitle] = useState<string>(startTeaPreset.processTitle);
  const [teaProductName, setTeaProductName] = useState<string>(startTeaPreset.productName);
  const [teaProductMw, setTeaProductMw] = useState<number>(startTeaPreset.productMw);
  const [teaYieldPct, setTeaYieldPct] = useState<number>(startTeaPreset.isolatedYieldPercent);
  const [teaSellingPrice, setTeaSellingPrice] = useState<number>(
    startTeaPreset.sellingPriceUsdPerKg,
  );
  const [teaTargetMargin, setTeaTargetMargin] = useState<number>(
    startTeaPreset.targetGrossMarginRatio,
  );
  const [teaMetal, setTeaMetal] = useState<string>(startTeaPreset.metal);
  const [teaMetalPriceG, setTeaMetalPriceG] = useState<number>(startTeaPreset.metalPriceUsdPerG);
  const [teaSinglePassTon, setTeaSinglePassTon] = useState<number>(
    startTeaPreset.singlePassTon,
  );
  const [teaMetalWtPct, setTeaMetalWtPct] = useState<number>(
    startTeaPreset.metalLoadingWtPercent,
  );
  const [teaRecycleFrac, setTeaRecycleFrac] = useState<number>(startTeaPreset.recycleFraction);
  const [teaRefiningLossPct, setTeaRefiningLossPct] = useState<number>(
    startTeaPreset.refiningLossPercent,
  );
  const [teaLigandUsdPerMol, setTeaLigandUsdPerMol] = useState<number>(
    startTeaPreset.unrecoveredLigandUsdPerMolMetal,
  );
  const [teaSolidAuxKg, setTeaSolidAuxKg] = useState<number>(
    startTeaPreset.solidAuxiliaryMassKgPerKgProduct,
  );
  const [teaGridPreset, setTeaGridPreset] = useState<GridCarbonPresetId>(
    startTeaPreset.gridPreset,
  );
  const [teaElecKwh, setTeaElecKwh] = useState<number>(
    startTeaPreset.electricityKwhPerKgProduct,
  );
  const [teaThermalMj, setTeaThermalMj] = useState<number>(
    startTeaPreset.thermalEnergyMjPerKgProduct,
  );
  const [teaReactants, setTeaReactants] = useState<TeaReactantInput[]>(() => [
    ...startTeaPreset.reactants,
  ]);
  const [teaSolvents, setTeaSolvents] = useState<SolventUsageCarbonInput[]>(() => [
    ...startTeaPreset.solvents,
  ]);
  const [showTeaMarkdown, setShowTeaMarkdown] = useState<boolean>(false);

  const handleLoadTeaPreset = useCallback((preset: EarlyStageTeaPreset) => {
    setTeaPresetId(preset.id);
    setTeaTitle(preset.processTitle);
    setTeaProductName(preset.productName);
    setTeaProductMw(preset.productMw);
    setTeaYieldPct(preset.isolatedYieldPercent);
    setTeaSellingPrice(preset.sellingPriceUsdPerKg);
    setTeaTargetMargin(preset.targetGrossMarginRatio);
    setTeaMetal(preset.metal);
    setTeaMetalPriceG(preset.metalPriceUsdPerG);
    setTeaSinglePassTon(preset.singlePassTon);
    setTeaMetalWtPct(preset.metalLoadingWtPercent);
    setTeaRecycleFrac(preset.recycleFraction);
    setTeaRefiningLossPct(preset.refiningLossPercent);
    setTeaLigandUsdPerMol(preset.unrecoveredLigandUsdPerMolMetal);
    setTeaSolidAuxKg(preset.solidAuxiliaryMassKgPerKgProduct);
    setTeaGridPreset(preset.gridPreset);
    setTeaElecKwh(preset.electricityKwhPerKgProduct);
    setTeaThermalMj(preset.thermalEnergyMjPerKgProduct);
    setTeaReactants([...preset.reactants]);
    setTeaSolvents([...preset.solvents]);
  }, []);

  const handleChangeCatalyticMetal = useCallback((symbol: string) => {
    setTeaMetal(symbol);
    const entry = lookupCatalyticMetal(symbol);
    if (entry) {
      setTeaMetalPriceG(entry.benchmarkPriceUsdPerG);
      setTeaRefiningLossPct(entry.typicalRefiningLossPercent);
    }
  }, []);

  const teaEval = useMemo(() => {
    try {
      const result = evaluateEarlyStageCatalystTeaCarbon({
        processTitle: teaTitle,
        reactants: teaReactants,
        product: {
          name: teaProductName,
          molecularWeightGPerMol: teaProductMw,
          isolatedYieldPercent: teaYieldPct,
          ...(teaSellingPrice > 0 ? { sellingPriceUsdPerKg: teaSellingPrice } : {}),
        },
        catalyst: {
          metal: teaMetal,
          metalPriceUsdPerG: teaMetalPriceG,
          ton: teaSinglePassTon,
          metalLoadingWtPercent: teaMetalWtPct,
          recycleFraction: teaRecycleFrac,
          refiningLossPercent: teaRefiningLossPct,
          unrecoveredLigandOrSupportUsdPerMolMetal: teaLigandUsdPerMol,
        },
        solvents: teaSolvents,
        solidAuxiliaryMassKgPerKgProduct: teaSolidAuxKg,
        energy: {
          gridPreset: teaGridPreset,
          electricityKwhPerKgProduct: teaElecKwh,
          thermalEnergyMjPerKgProduct: teaThermalMj,
        },
        targetGrossMarginRatio: teaTargetMargin,
      });
      return {
        ok: true as const,
        result,
        markdown: formatEarlyStageCatalystTeaMarkdown(result),
      };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    teaTitle,
    teaReactants,
    teaProductName,
    teaProductMw,
    teaYieldPct,
    teaSellingPrice,
    teaMetal,
    teaMetalPriceG,
    teaSinglePassTon,
    teaMetalWtPct,
    teaRecycleFrac,
    teaRefiningLossPct,
    teaLigandUsdPerMol,
    teaSolvents,
    teaSolidAuxKg,
    teaGridPreset,
    teaElecKwh,
    teaThermalMj,
    teaTargetMargin,
  ]);

  const tabItems: ReadonlyArray<{
    readonly id: SimplexLifetimeTeaSubTab;
    readonly label: string;
    readonly badge: string;
  }> = [
    { id: "simplex", label: "1. 湿实验单纯形下一步顾问", badge: "Nelder-Mead" },
    { id: "deactivation", label: "2. 催化剂失活与 Schüth 稳定性", badge: "k_d · TON" },
    { id: "weibull", label: "3. 右删失 Weibull 寿命可靠性", badge: "β · B10/B50" },
    { id: "tea", label: "4. 早期催化 TEA 与碳足迹", badge: "$/kg · CO2e" },
  ];

  return (
    <section
      style={GLASS_CARD_STYLE}
      data-testid="simplex-lifetime-tea-panel"
      aria-label="湿实验单纯形寻优、催化剂寿命与早期技术经济性工作台"
    >
      {/* Collapsible Liquid Glass Header */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              style={{
                padding: "3px 10px",
                borderRadius: 999,
                fontSize: 11.5,
                fontWeight: 680,
                background: "rgba(37,99,235,0.12)",
                color: "#1d4ed8",
                border: "1px solid rgba(37,99,235,0.25)",
              }}
            >
              Simplex · Deactivation · Weibull · TEA
            </span>
            <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "#0f172a" }}>
              湿实验单纯形下一步顾问、催化剂失活寿命与早期技术经济性 (TEA) 工作台
              {topicTitle ? ` · ${topicTitle}` : ""}
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#475569" }}>
            覆盖边界钳制 Nelder–Mead 序列寻优、Schüth 高转化率掩蔽校正与累计 TON、含右删失幸存样本 Weibull 可靠性 (B10/B50/MTTF) 及催化路线 $/kg 与碳足迹核算。
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          data-testid="simplex-lifetime-tea-collapse-btn"
          aria-expanded={expanded}
          style={{
            ...PILL_BTN_BASE,
            border: "1px solid rgba(37,99,235,0.28)",
            background: expanded ? "rgba(37,99,235,0.08)" : "#2563eb",
            color: expanded ? "#1d4ed8" : "#ffffff",
          }}
        >
          {expanded ? "收起工作台 ▴" : "展开工作台 ▾"}
        </button>
      </div>

      {expanded && (
        <>
          {/* Sub-Tab Pill Bar */}
          <div
            role="tablist"
            aria-label="优化与寿命经济性子模块"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              padding: "6px",
              borderRadius: 12,
              background: "rgba(37,99,235,0.06)",
              border: "1px solid rgba(37,99,235,0.14)",
            }}
          >
            {tabItems.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`slt-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    ...PILL_BTN_BASE,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    border: isActive
                      ? "1px solid rgba(37,99,235,0.45)"
                      : "1px solid transparent",
                    background: isActive ? "#2563eb" : "rgba(255,255,255,0.75)",
                    color: isActive ? "#ffffff" : "#1e3a8a",
                    boxShadow: isActive ? "0 2px 8px rgba(37,99,235,0.25)" : "none",
                  }}
                >
                  <span>{tab.label}</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: isActive ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.10)",
                      color: isActive ? "#ffffff" : "#1d4ed8",
                    }}
                  >
                    {tab.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: Wet-Lab Nelder-Mead Simplex Next-Condition Advisor
              ================================================================ */}
          {activeTab === "simplex" && (
            <div
              data-testid="slt-panel-simplex"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Presets Row */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 7 }}>
                <span style={{ fontSize: 11.5, fontWeight: 650, color: "#475569" }}>
                  湿实验典型单纯形预设：
                </span>
                {SIMPLEX_BENCH_PRESETS.map((preset) => {
                  const active = simplexPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`simplex-preset-${preset.id}`}
                      onClick={() => handleLoadSimplexPreset(preset)}
                      style={{
                        ...PILL_BTN_BASE,
                        fontSize: 11.5,
                        padding: "4px 10px",
                        border: active
                          ? "1px solid rgba(37,99,235,0.48)"
                          : "1px solid rgba(37,99,235,0.18)",
                        background: active ? "rgba(37,99,235,0.13)" : "#ffffff",
                        color: "#1e3a8a",
                      }}
                    >
                      {preset.badge} · {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* KPI Summary Strip */}
              {simplexEvaluation.ok ? (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                      gap: 9,
                    }}
                  >
                    <div style={KPI_CARD_STYLE} data-testid="simplex-kpi-next-move">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        推荐下一步实验动作 (Operation)
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#1d4ed8" }}>
                        {simplexEvaluation.result.recommendedTrial.operation.toUpperCase()}
                      </span>
                      <span style={{ fontSize: 11, color: "#334155" }}>
                        {simplexFactors
                          .map(
                            (f, j) =>
                              `${f.name}: ${simplexEvaluation.result.recommendedTrial.benchRoundedCoordinates[j]}${f.unit ? ` ${f.unit}` : ""}`,
                          )
                          .join(" · ")}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="simplex-kpi-best-worst">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        当前最优 vs 最差顶点 ({simplexGoal === "maximize" ? "Maximize" : "Minimize"})
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#047857" }}>
                        {simplexEvaluation.result.activeGeometry.bestVertex.id}:{" "}
                        {simplexEvaluation.result.activeGeometry.bestVertex.response.toFixed(2)}
                        {simplexResponseUnit}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        排斥最差 {simplexEvaluation.result.activeGeometry.worstVertex.id} (
                        {simplexEvaluation.result.activeGeometry.worstVertex.response.toFixed(2)}
                        {simplexResponseUnit}) · 极差 Δy ={" "}
                        {simplexEvaluation.result.activeGeometry.diagnostics.responseSpread.toFixed(
                          2,
                        )}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="simplex-kpi-regularity">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        单纯形几何质量与超体积
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#0f172a" }}>
                        质量比 {simplexEvaluation.result.activeGeometry.diagnostics.regularityRatio.toFixed(3)}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        归一化体积{" "}
                        {simplexEvaluation.result.activeGeometry.diagnostics.normalizedSimplexVolume.toExponential(
                          2,
                        )}{" "}
                        · 最大边长{" "}
                        {simplexEvaluation.result.activeGeometry.diagnostics.maxNormalizedEdgeLength.toFixed(
                          3,
                        )}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="simplex-kpi-clamping">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        边界安全钳制 &amp; 步骤状态
                      </span>
                      <span
                        style={{
                          fontSize: 15.5,
                          fontWeight: 730,
                          color: simplexEvaluation.result.recommendedTrial.wasClamped
                            ? "#b45309"
                            : "#047857",
                        }}
                      >
                        {simplexEvaluation.result.recommendedTrial.wasClamped
                          ? `已触发边界钳制 (${simplexEvaluation.result.recommendedTrial.clampedFactors.length} 项)`
                          : "✓ 安全操作区间内"}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        状态: {simplexEvaluation.result.stepResolution.status}
                        {simplexEvaluation.result.activeGeometry.diagnostics.isConverged
                          ? " · 已收敛"
                          : ""}
                      </span>
                    </div>
                  </div>

                  {/* Rationale & Boundary Warnings */}
                  <div
                    data-testid="simplex-rationale-banner"
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      border: "1px solid rgba(37,99,235,0.22)",
                      background: "rgba(37,99,235,0.06)",
                      fontSize: 12,
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <div>
                      <strong>决策依据：</strong> {simplexEvaluation.result.rationale}
                      {simplexEvaluation.result.recommendedTrial.wasClamped && (
                        <span style={{ color: "#b45309", marginLeft: 8 }}>
                          (钳制详情:{" "}
                          {simplexEvaluation.result.recommendedTrial.clampedFactors
                            .map(
                              (cf) =>
                                `${cf.factorName} ${cf.unclampedValue.toFixed(2)} → ${cf.clampedValue} [${cf.boundHit}]`,
                            )
                            .join(", ")}
                          )
                        </span>
                      )}
                    </div>
                    {onApplySimplexTrial && (
                      <button
                        type="button"
                        data-testid="simplex-apply-trial-btn"
                        onClick={() =>
                          onApplySimplexTrial(
                            simplexEvaluation.result.recommendedTrial.factorSettings,
                            simplexEvaluation.result.recommendedTrial.operation,
                          )
                        }
                        style={{
                          ...PILL_BTN_BASE,
                          border: "1px solid #2563eb",
                          background: "#2563eb",
                          color: "#ffffff",
                        }}
                      >
                        导入该推荐条件
                      </button>
                    )}
                  </div>

                  {simplexEvaluation.result.activeGeometry.diagnostics.warnings.length > 0 && (
                    <div
                      role="alert"
                      data-testid="simplex-warnings-box"
                      style={{
                        padding: "8px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(217,119,6,0.36)",
                        background: "rgba(245,158,11,0.11)",
                        color: "#92400e",
                        fontSize: 12,
                      }}
                    >
                      {simplexEvaluation.result.activeGeometry.diagnostics.warnings.map(
                        (w, idx) => (
                          <div key={idx}>⚠ {w}</div>
                        ),
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div
                  role="alert"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(239,68,68,0.35)",
                    background: "rgba(239,68,68,0.09)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  单纯形参数校验提示：{simplexEvaluation.error}
                </div>
              )}

              {/* Two-Column Controls + 2D Projection SVG */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
                  gap: 12,
                  alignItems: "start",
                }}
              >
                {/* Left: Factors, Vertices, and Sequential Probe Input */}
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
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
                      <strong style={{ fontSize: 12.5 }}>
                        A. 优化目标与初始单纯形生成 (k = {simplexFactors.length})
                      </strong>
                      <button
                        type="button"
                        data-testid="simplex-generate-initial-btn"
                        onClick={handleGenerateInitialSimplex}
                        style={{
                          ...PILL_BTN_BASE,
                          fontSize: 11.5,
                          padding: "3px 10px",
                          border: "1px solid rgba(37,99,235,0.32)",
                          background: "rgba(37,99,235,0.09)",
                          color: "#1d4ed8",
                        }}
                      >
                        生成初始 k+1 顶点
                      </button>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                        gap: 8,
                      }}
                    >
                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                        <span>优化方向 Goal</span>
                        <select
                          aria-label="单纯形优化方向"
                          data-testid="simplex-goal-select"
                          style={INPUT_STYLE}
                          value={simplexGoal}
                          onChange={(e) => setSimplexGoal(e.target.value as OptimizationGoal)}
                        >
                          <option value="maximize">最大化 (Maximize)</option>
                          <option value="minimize">最小化 (Minimize)</option>
                        </select>
                      </label>

                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                        <span>构型方法 Method</span>
                        <select
                          aria-label="初始单纯形构型"
                          style={INPUT_STYLE}
                          value={initMethod}
                          onChange={(e) =>
                            setInitMethod(e.target.value as InitialSimplexDesignMethod)
                          }
                        >
                          <option value="spendley-regular">Spendley 正则等边</option>
                          <option value="orthogonal-corner">Orthogonal 直角顶点</option>
                        </select>
                      </label>

                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                        <span>步长跨度比 (0–1)</span>
                        <input
                          type="number"
                          step="0.05"
                          min={0.05}
                          max={1}
                          aria-label="初始单纯形步长比例"
                          style={INPUT_STYLE}
                          value={initStepFraction}
                          onChange={(e) => setInitStepFraction(Number(e.target.value))}
                        />
                      </label>

                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                        <span>反射/扩张 α / γ</span>
                        <div style={{ display: "flex", gap: 4 }}>
                          <input
                            type="number"
                            step="0.1"
                            min={0.1}
                            aria-label="反射系数 alpha"
                            style={{ ...INPUT_STYLE, width: "50%" }}
                            value={simplexCoeffs.alpha}
                            onChange={(e) =>
                              setSimplexCoeffs((c) => ({ ...c, alpha: Number(e.target.value) }))
                            }
                          />
                          <input
                            type="number"
                            step="0.1"
                            min={1.1}
                            aria-label="扩张系数 gamma"
                            style={{ ...INPUT_STYLE, width: "50%" }}
                            value={simplexCoeffs.gamma}
                            onChange={(e) =>
                              setSimplexCoeffs((c) => ({ ...c, gamma: Number(e.target.value) }))
                            }
                          />
                        </div>
                      </label>
                    </div>

                    {/* Factor Bounds Table */}
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.16)", textAlign: "left" }}>
                            <th style={{ padding: "4px" }}>因子名称</th>
                            <th style={{ padding: "4px" }}>下限 min</th>
                            <th style={{ padding: "4px" }}>上限 max</th>
                            <th style={{ padding: "4px" }}>单位</th>
                            <th style={{ padding: "4px" }}>分辨率</th>
                          </tr>
                        </thead>
                        <tbody>
                          {simplexFactors.map((factor, fIdx) => (
                            <tr key={fIdx}>
                              <td style={{ padding: "3px" }}>
                                <input
                                  aria-label={`因子${fIdx + 1}名称`}
                                  style={{ ...INPUT_STYLE, width: 105 }}
                                  value={factor.name}
                                  onChange={(e) =>
                                    setSimplexFactors((prev) =>
                                      prev.map((item, i) =>
                                        i === fIdx ? { ...item, name: e.target.value } : item,
                                      ),
                                    )
                                  }
                                />
                              </td>
                              <td style={{ padding: "3px" }}>
                                <input
                                  type="number"
                                  aria-label={`因子${fIdx + 1}下限`}
                                  style={{ ...INPUT_STYLE, width: 64 }}
                                  value={factor.min}
                                  onChange={(e) =>
                                    setSimplexFactors((prev) =>
                                      prev.map((item, i) =>
                                        i === fIdx ? { ...item, min: Number(e.target.value) } : item,
                                      ),
                                    )
                                  }
                                />
                              </td>
                              <td style={{ padding: "3px" }}>
                                <input
                                  type="number"
                                  aria-label={`因子${fIdx + 1}上限`}
                                  style={{ ...INPUT_STYLE, width: 64 }}
                                  value={factor.max}
                                  onChange={(e) =>
                                    setSimplexFactors((prev) =>
                                      prev.map((item, i) =>
                                        i === fIdx ? { ...item, max: Number(e.target.value) } : item,
                                      ),
                                    )
                                  }
                                />
                              </td>
                              <td style={{ padding: "3px" }}>
                                <input
                                  aria-label={`因子${fIdx + 1}单位`}
                                  style={{ ...INPUT_STYLE, width: 50 }}
                                  value={factor.unit ?? ""}
                                  onChange={(e) =>
                                    setSimplexFactors((prev) =>
                                      prev.map((item, i) =>
                                        i === fIdx ? { ...item, unit: e.target.value } : item,
                                      ),
                                    )
                                  }
                                />
                              </td>
                              <td style={{ padding: "3px" }}>
                                <input
                                  type="number"
                                  step="0.05"
                                  aria-label={`因子${fIdx + 1}分辨率`}
                                  style={{ ...INPUT_STYLE, width: 58 }}
                                  value={factor.resolution ?? 0.1}
                                  onChange={(e) =>
                                    setSimplexFactors((prev) =>
                                      prev.map((item, i) =>
                                        i === fIdx
                                          ? { ...item, resolution: Number(e.target.value) }
                                          : item,
                                      ),
                                    )
                                  }
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Vertices & Sequential Stage Probe */}
                  <div style={SUB_CARD_STYLE}>
                    <strong style={{ fontSize: 12.5 }}>
                      B. 已测 k+1 顶点响应与单步湿实验反馈录入
                    </strong>
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.16)", textAlign: "left" }}>
                            <th style={{ padding: "4px" }}>顶点</th>
                            {simplexFactors.map((f, idx) => (
                              <th key={idx} style={{ padding: "4px" }}>
                                {f.name}
                              </th>
                            ))}
                            <th style={{ padding: "4px" }}>实测响应 ({simplexResponseUnit})</th>
                          </tr>
                        </thead>
                        <tbody>
                          {simplexVertices.map((v, vIdx) => (
                            <tr key={v.id ?? vIdx}>
                              <td style={{ padding: "3px", fontWeight: 650 }}>{v.id ?? `V${vIdx + 1}`}</td>
                              {simplexFactors.map((_, fIdx) => (
                                <td key={fIdx} style={{ padding: "3px" }}>
                                  <input
                                    type="number"
                                    step="0.1"
                                    aria-label={`顶点${vIdx + 1}因子${fIdx + 1}`}
                                    style={{ ...INPUT_STYLE, width: 68 }}
                                    value={v.coordinates[fIdx] ?? 0}
                                    onChange={(e) => {
                                      const val = Number(e.target.value);
                                      setSimplexVertices((prev) =>
                                        prev.map((item, idx) => {
                                          if (idx !== vIdx) return item;
                                          const nextCoords = [...item.coordinates];
                                          nextCoords[fIdx] = val;
                                          return { ...item, coordinates: nextCoords };
                                        }),
                                      );
                                    }}
                                  />
                                </td>
                              ))}
                              <td style={{ padding: "3px" }}>
                                <input
                                  type="number"
                                  step="0.1"
                                  aria-label={`顶点${vIdx + 1}响应`}
                                  style={{ ...INPUT_STYLE, width: 76, fontWeight: 650 }}
                                  value={v.response}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    setSimplexVertices((prev) =>
                                      prev.map((item, idx) =>
                                        idx === vIdx ? { ...item, response: val } : item,
                                      ),
                                    );
                                  }}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Stage Probe Feedback */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
                        gap: 8,
                        alignItems: "end",
                        paddingTop: 4,
                      }}
                    >
                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                        <span>反射点 y_R 实测响应 (选填)</span>
                        <input
                          type="number"
                          step="0.1"
                          placeholder="回填反射实验结果..."
                          aria-label="反射点实测响应"
                          data-testid="simplex-probe-reflection-input"
                          style={INPUT_STYLE}
                          value={probeReflectionY}
                          onChange={(e) => {
                            setProbeReflectionY(e.target.value);
                            setProbeSecondaryY("");
                          }}
                        />
                      </label>

                      {reflectionStagePreview.ok &&
                        probeReflectionY.trim() !== "" &&
                        !reflectionStagePreview.result.simplexUpdated && (
                          <label
                            style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}
                          >
                            <span>
                              二阶探测 ({reflectionStagePreview.result.recommendedTrial.operation}) 响应
                            </span>
                            <input
                              type="number"
                              step="0.1"
                              placeholder="回填扩张/收缩结果..."
                              aria-label="二阶探测点实测响应"
                              data-testid="simplex-probe-secondary-input"
                              style={INPUT_STYLE}
                              value={probeSecondaryY}
                              onChange={(e) => setProbeSecondaryY(e.target.value)}
                            />
                          </label>
                        )}

                      {simplexEvaluation.ok &&
                        (simplexEvaluation.result.simplexUpdated ||
                          simplexEvaluation.result.stepResolution.status === "shrink-required") && (
                          <button
                            type="button"
                            data-testid="simplex-commit-step-btn"
                            onClick={handleCommitSimplexStep}
                            style={{
                              ...PILL_BTN_BASE,
                              height: 30,
                              border: "1px solid #059669",
                              background: "#059669",
                              color: "#ffffff",
                            }}
                          >
                            确认替换最差顶点并进入下一轮
                          </button>
                        )}
                    </div>
                  </div>
                </div>

                {/* Right: 2D Projection SVG via <img src="data:image/svg+xml;..." /> & Candidate Table */}
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {simplexEvaluation.ok && (
                    <>
                      <div style={SUB_CARD_STYLE}>
                        <strong style={{ fontSize: 12.5 }}>
                          C. 单纯形几何投影与下一步试验射线图
                        </strong>
                        <img
                          data-testid="simplex-geometry-svg-img"
                          alt="Nelder-Mead 单纯形顶点排序与下一步推荐实验投影图"
                          src={svgToDataUri(
                            buildSimplex2dProjectionSvg(simplexFactors, simplexEvaluation.result),
                          )}
                          style={{
                            width: "100%",
                            height: "auto",
                            borderRadius: 8,
                            border: "1px solid rgba(37,99,235,0.16)",
                            display: "block",
                          }}
                        />
                      </div>

                      <div style={SUB_CARD_STYLE}>
                        <strong style={{ fontSize: 12.5 }}>
                          D. 当前几何候选探测点速览 (仪器分辨率已舍入)
                        </strong>
                        <div style={{ overflowX: "auto" }}>
                          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                            <thead>
                              <tr
                                style={{
                                  borderBottom: "1px solid rgba(37,99,235,0.16)",
                                  textAlign: "left",
                                }}
                              >
                                <th style={{ padding: "4px" }}>候选操作</th>
                                <th style={{ padding: "4px" }}>推荐仪器设定坐标</th>
                                <th style={{ padding: "4px" }}>边界状态</th>
                              </tr>
                            </thead>
                            <tbody>
                              {[
                                simplexEvaluation.result.activeGeometry.candidates.reflection,
                                simplexEvaluation.result.activeGeometry.candidates.expansion,
                                simplexEvaluation.result.activeGeometry.candidates.outsideContraction,
                                simplexEvaluation.result.activeGeometry.candidates.insideContraction,
                              ].map((cand) => (
                                <tr
                                  key={cand.operation}
                                  style={{
                                    background:
                                      cand.operation ===
                                      simplexEvaluation.result.recommendedTrial.operation
                                        ? "rgba(37,99,235,0.08)"
                                        : "transparent",
                                  }}
                                >
                                  <td style={{ padding: "4px", fontWeight: 620 }}>{cand.operation}</td>
                                  <td style={{ padding: "4px" }}>
                                    {simplexFactors
                                      .map(
                                        (f, j) =>
                                          `${f.name}=${cand.benchRoundedCoordinates[j]}${f.unit ?? ""}`,
                                      )
                                      .join(", ")}
                                  </td>
                                  <td
                                    style={{
                                      padding: "4px",
                                      color: cand.wasClamped ? "#b45309" : "#047857",
                                    }}
                                  >
                                    {cand.wasClamped ? "边界钳制" : "区间内"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: Time-on-Stream Catalyst Deactivation & Schüth Stability
              ================================================================ */}
          {activeTab === "deactivation" && (
            <div
              data-testid="slt-panel-deactivation"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 7 }}>
                <span style={{ fontSize: 11.5, fontWeight: 650, color: "#475569" }}>
                  连续流 TOS 失活预设：
                </span>
                {TOS_DEACTIVATION_PRESETS.map((preset) => {
                  const active = deactPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`deact-preset-${preset.id}`}
                      onClick={() => handleLoadDeactPreset(preset)}
                      style={{
                        ...PILL_BTN_BASE,
                        fontSize: 11.5,
                        padding: "4px 10px",
                        border: active
                          ? "1px solid rgba(37,99,235,0.48)"
                          : "1px solid rgba(37,99,235,0.18)",
                        background: active ? "rgba(37,99,235,0.13)" : "#ffffff",
                        color: "#1e3a8a",
                      }}
                    >
                      {preset.badge} · {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* High-Conversion Masking Alert */}
              {stabilityEval.ok && stabilityEval.result.isHighConversionMasked && (
                <div
                  role="alert"
                  data-testid="deact-high-conversion-masking-warning"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(217,119,6,0.42)",
                    background: "rgba(245,158,11,0.13)",
                    color: "#92400e",
                    fontSize: 12,
                  }}
                >
                  <strong>⚠ Schüth / Scott 高转化率失活掩蔽预警：</strong> 初始转化率与平衡极限比值{" "}
                  X₀/X_eq ={" "}
                  {(
                    (stabilityEval.result.fittedInitialConversion /
                      stabilityEval.result.equilibriumConversion) *
                    100
                  ).toFixed(1)}
                  % (≥ 80%，Da₀ = {stabilityEval.result.initialDamkohlerNumber.toFixed(2)})。表观转化率衰减严重低估了催化剂失活，真实本征{" "}
                  k_d 是表观斜率的{" "}
                  <strong>
                    {stabilityEval.result.deactivationMaskingFactor !== undefined
                      ? `${stabilityEval.result.deactivationMaskingFactor.toFixed(2)}×`
                      : "显著倍数"}
                  </strong>
                  ！
                </div>
              )}

              {/* KPI Strip */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                  gap: 9,
                }}
              >
                <div style={KPI_CARD_STYLE} data-testid="deact-kpi-true-kd">
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    Schüth 转化率校正真实 k_d
                  </span>
                  <span style={{ fontSize: 16.5, fontWeight: 750, color: "#1d4ed8" }}>
                    {stabilityEval.ok
                      ? `${stabilityEval.result.kd.toFixed(4)} h⁻¹`
                      : "待校验"}
                  </span>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    {stabilityEval.ok
                      ? `表观 k_d,app = ${stabilityEval.result.apparentKdFromRawConversion.toFixed(4)} h⁻¹ · R² = ${stabilityEval.result.rSquared.toFixed(4)}`
                      : stabilityEval.error}
                  </span>
                </div>

                <div style={KPI_CARD_STYLE} data-testid="deact-kpi-halflife">
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    本征半衰期 t₁/₂ &amp; 再生周期 t_regen
                  </span>
                  <span style={{ fontSize: 16.5, fontWeight: 750, color: "#0f172a" }}>
                    {stabilityEval.ok && stabilityEval.result.halfLife !== undefined
                      ? `t₁/₂ = ${stabilityEval.result.halfLife.toFixed(1)} h`
                      : "—"}
                  </span>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    {stabilityEval.ok
                      ? `再生 t_regen = ${stabilityEval.result.timeToRegeneration?.toFixed(1) ?? "—"} h · 表观减半 ${stabilityEval.result.apparentConversionHalfTime?.toFixed(1) ?? "—"} h`
                      : "检查转化率区间 (0, X_eq)"}
                  </span>
                </div>

                <div style={KPI_CARD_STYLE} data-testid="deact-kpi-cumulative-ton">
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    再生前累计周转数 Cumulative TON
                  </span>
                  <span style={{ fontSize: 16.5, fontWeight: 750, color: "#047857" }}>
                    {stabilityEval.ok &&
                    stabilityEval.result.totalTonBeforeRegeneration !== undefined
                      ? Math.round(
                          stabilityEval.result.totalTonBeforeRegeneration,
                        ).toLocaleString("en-US")
                      : powerLawEval.ok &&
                          powerLawEval.result.bestModel.totalTonBeforeRegeneration !== undefined
                        ? Math.round(
                            powerLawEval.result.bestModel.totalTonBeforeRegeneration,
                          ).toLocaleString("en-US")
                        : "—"}
                  </span>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    {stabilityEval.ok &&
                    stabilityEval.result.reactorCumulativeTonBeforeRegeneration !== undefined
                      ? `床层实际转化 TON = ${Math.round(stabilityEval.result.reactorCumulativeTonBeforeRegeneration).toLocaleString("en-US")} · TTON = ${Math.round(stabilityEval.result.maxTheoreticalTotalTon ?? 0).toLocaleString("en-US")}`
                      : "积分 ∫ TOF(t) dt"}
                  </span>
                </div>

                <div style={KPI_CARD_STYLE} data-testid="deact-kpi-powerlaw-voorhies">
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    AICc 最优幂律阶数 d &amp; Voorhies 积碳
                  </span>
                  <span style={{ fontSize: 15.5, fontWeight: 730, color: "#1e3a8a" }}>
                    {powerLawEval.ok
                      ? `d = ${powerLawEval.result.bestModel.order.toFixed(2)} (${powerLawEval.result.bestModelName})`
                      : "—"}
                  </span>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    {voorhiesEval.ok
                      ? `积碳 C_c = ${voorhiesEval.result.voorhiesConstantA.toFixed(2)}·t^${voorhiesEval.result.voorhiesExponentN.toFixed(2)} (烧焦再生 ${voorhiesEval.result.timeToRegenerationByCoke?.toFixed(1) ?? "—"} h)`
                      : voorhiesEval.error}
                  </span>
                </div>
              </div>

              {/* Dual-Subplot SVG Chart via <img src="data:image/svg+xml;..." /> */}
              <div style={SUB_CARD_STYLE}>
                <img
                  data-testid="deactivation-stability-svg-img"
                  alt="Schüth 转化率掩蔽校正本征活性与幂律失活拟合双联图"
                  src={svgToDataUri(
                    buildDeactivationAndStabilitySvg(
                      stabilityEval.ok ? stabilityEval.result : null,
                      powerLawEval.ok ? powerLawEval.result : null,
                    ),
                  )}
                  style={{
                    width: "100%",
                    height: "auto",
                    borderRadius: 8,
                    border: "1px solid rgba(37,99,235,0.16)",
                    display: "block",
                  }}
                />
              </div>

              {/* Reactor & Kinetic Parameters + Editable Tables */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                  alignItems: "start",
                }}
              >
                <div style={SUB_CARD_STYLE}>
                  <strong style={{ fontSize: 12.5 }}>
                    A. 反应器模型参数与 Schüth 转化率序列 X(t)
                  </strong>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(115px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>反应器模型</span>
                      <select
                        aria-label="失活校正反应器模型"
                        data-testid="deact-reactor-model-select"
                        style={INPUT_STYLE}
                        value={reactorModel}
                        onChange={(e) =>
                          setReactorModel(e.target.value as StabilityReactorModel)
                        }
                      >
                        <option value="cstr">CSTR (Logit 线性化)</option>
                        <option value="pfr">PFR (积分平推流床)</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>平衡转化率 X_eq</span>
                      <input
                        type="number"
                        step="0.01"
                        min={0.05}
                        max={1}
                        aria-label="热力学平衡转化率 X_eq"
                        style={INPUT_STYLE}
                        value={equilibriumConversion}
                        onChange={(e) => setEquilibriumConversion(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>再生阈值 a_regen</span>
                      <input
                        type="number"
                        step="0.05"
                        min={0.05}
                        max={0.95}
                        aria-label="催化剂再生阈值"
                        style={INPUT_STYLE}
                        value={regenThreshold}
                        onChange={(e) => setRegenThreshold(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>本征初频 TOF₀ (h⁻¹)</span>
                      <input
                        type="number"
                        step="50"
                        min={1}
                        aria-label="初始周转频率 TOF0"
                        style={INPUT_STYLE}
                        value={initialTofInput}
                        onChange={(e) => setInitialTofInput(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>进料速率 F_A0 (mol/h)</span>
                      <input
                        type="number"
                        step="0.01"
                        min={0.001}
                        aria-label="底物摩尔进料速率"
                        style={INPUT_STYLE}
                        value={molarFeedRate}
                        onChange={(e) => setMolarFeedRate(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>活性位摩尔数 (mol)</span>
                      <input
                        type="number"
                        step="0.0001"
                        min={0.00001}
                        aria-label="催化剂床层活性位摩尔数"
                        style={INPUT_STYLE}
                        value={activeSitesMol}
                        onChange={(e) => setActiveSitesMol(Number(e.target.value))}
                      />
                    </label>
                  </div>

                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.16)", textAlign: "left" }}>
                          <th style={{ padding: "4px" }}>TOS t (h)</th>
                          <th style={{ padding: "4px" }}>实测转化率 X(t)</th>
                          <th style={{ padding: "4px" }}>真实活性 a_true</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conversionRows.map((row, idx) => {
                          const pred = stabilityEval.ok
                            ? stabilityEval.result.predictedPoints[idx]
                            : undefined;
                          return (
                            <tr key={idx}>
                              <td style={{ padding: "3px" }}>
                                <input
                                  type="number"
                                  min={0}
                                  aria-label={`转化点${idx + 1}时间`}
                                  style={{ ...INPUT_STYLE, width: 72 }}
                                  value={row.time}
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, time: Number(e.target.value) } : item,
                                      ),
                                    )
                                  }
                                />
                              </td>
                              <td style={{ padding: "3px" }}>
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0.001}
                                  max={0.999}
                                  aria-label={`转化点${idx + 1}转化率`}
                                  style={{ ...INPUT_STYLE, width: 88 }}
                                  value={row.conversion}
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((item, i) =>
                                        i === idx
                                          ? { ...item, conversion: Number(e.target.value) }
                                          : item,
                                      ),
                                    )
                                  }
                                />
                              </td>
                              <td style={{ padding: "3px", fontWeight: 620, color: "#1d4ed8" }}>
                                {pred ? `${(pred.trueIntrinsicActivity * 100).toFixed(1)}%` : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div style={SUB_CARD_STYLE}>
                  <strong style={{ fontSize: 12.5 }}>
                    B. 幂律失活机理 AICc 判别 (1 级 / 2 级烧结 / 自由阶 d)
                  </strong>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>残余稳态活性平台 a_inf (0–0.9)</span>
                      <input
                        type="number"
                        step="0.02"
                        min={0}
                        max={0.9}
                        aria-label="Fuentes残余活性比例"
                        style={INPUT_STYLE}
                        value={residualActivity}
                        onChange={(e) => setResidualActivity(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>积碳再生上限 C_c,max (wt%)</span>
                      <input
                        type="number"
                        step="0.5"
                        min={0.5}
                        aria-label="最大允许积碳量"
                        style={INPUT_STYLE}
                        value={maxCokeLimit}
                        onChange={(e) => setMaxCokeLimit(Number(e.target.value))}
                      />
                    </label>
                  </div>

                  {powerLawEval.ok && (
                    <>
                      <div
                        style={{
                          padding: "7px 10px",
                          borderRadius: 8,
                          background: "rgba(16,185,129,0.10)",
                          border: "1px solid rgba(16,185,129,0.28)",
                          fontSize: 11.5,
                          color: "#065f46",
                        }}
                      >
                        机理归属：<strong>{powerLawEval.result.bestModel.mechanismClassification}</strong>
                      </div>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.16)", textAlign: "left" }}>
                            <th style={{ padding: "4px" }}>候选模型</th>
                            <th style={{ padding: "4px" }}>阶数 d</th>
                            <th style={{ padding: "4px" }}>k_d (h⁻¹)</th>
                            <th style={{ padding: "4px" }}>R²</th>
                            <th style={{ padding: "4px" }}>AICc / AIC</th>
                          </tr>
                        </thead>
                        <tbody>
                          {powerLawEval.result.ranking.map((r, rIdx) => (
                            <tr
                              key={r.name}
                              style={{
                                background: rIdx === 0 ? "rgba(37,99,235,0.08)" : "transparent",
                                fontWeight: rIdx === 0 ? 650 : 400,
                              }}
                            >
                              <td style={{ padding: "4px" }}>{r.name}</td>
                              <td style={{ padding: "4px" }}>{r.order.toFixed(2)}</td>
                              <td style={{ padding: "4px" }}>{r.kd.toFixed(4)}</td>
                              <td style={{ padding: "4px" }}>{r.rSquared.toFixed(4)}</td>
                              <td style={{ padding: "4px" }}>
                                {(r.aicc ?? r.aic).toFixed(1)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: Right-Censored Weibull Catalyst/Device Reliability
              ================================================================ */}
          {activeTab === "weibull" && (
            <div
              data-testid="slt-panel-weibull"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 7 }}>
                <span style={{ fontSize: 11.5, fontWeight: 650, color: "#475569" }}>
                  催化剂与电解槽寿命样本预设：
                </span>
                {WEIBULL_RELIABILITY_PRESETS.map((preset) => {
                  const active = weibullPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`weibull-preset-${preset.id}`}
                      onClick={() => handleLoadWeibullPreset(preset)}
                      style={{
                        ...PILL_BTN_BASE,
                        fontSize: 11.5,
                        padding: "4px 10px",
                        border: active
                          ? "1px solid rgba(37,99,235,0.48)"
                          : "1px solid rgba(37,99,235,0.18)",
                        background: active ? "rgba(37,99,235,0.13)" : "#ffffff",
                        color: "#1e3a8a",
                      }}
                    >
                      {preset.badge} · {preset.label}
                    </button>
                  );
                })}
              </div>

              {weibullEval.ok ? (
                <>
                  {/* KPI Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                      gap: 9,
                    }}
                  >
                    <div style={KPI_CARD_STYLE} data-testid="weibull-kpi-beta-regime">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Weibull 形状参数 β (MLE)
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#1d4ed8" }}>
                        β = {weibullEval.result.beta.toFixed(3)} ±{" "}
                        {weibullEval.result.mle.betaStdErr.toFixed(3)}
                      </span>
                      <span
                        data-testid="weibull-regime-badge"
                        style={{
                          fontSize: 11,
                          padding: "2px 7px",
                          borderRadius: 999,
                          alignSelf: "flex-start",
                          color: WEIBULL_REGIME_META[weibullEval.result.regime].color,
                          background: WEIBULL_REGIME_META[weibullEval.result.regime].bg,
                          border: `1px solid ${WEIBULL_REGIME_META[weibullEval.result.regime].border}`,
                          fontWeight: 640,
                        }}
                      >
                        {WEIBULL_REGIME_META[weibullEval.result.regime].label}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="weibull-kpi-b10-b50">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        高可靠寿命 B10 &amp; 中位寿命 B50
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#047857" }}>
                        B10 = {weibullEval.result.b10.toFixed(1)} h · B50 ={" "}
                        {weibullEval.result.b50.toFixed(1)} h
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        B10 95% CI [{weibullEval.result.mle.b10Ci95[0].toFixed(0)},{" "}
                        {weibullEval.result.mle.b10Ci95[1].toFixed(0)}] h
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="weibull-kpi-mttf-eta">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        平均失效前时间 MTTF &amp; 特征寿命 η
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#0f172a" }}>
                        MTTF = {weibullEval.result.mttf.toFixed(1)} h
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        η (B63.2) = {weibullEval.result.eta.toFixed(1)} h · SD ={" "}
                        {weibullEval.result.lifetimeStdDev.toFixed(1)} h
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="weibull-kpi-censoring-mission">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        右删失统计 &amp; t={missionHours}h 可靠度
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#7c3aed" }}>
                        R({missionHours}h) = {(weibullEval.missionReliability * 100).toFixed(1)}%
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        失效 {weibullEval.result.failedCount} / 在运右删失{" "}
                        {weibullEval.result.censoredCount} (LRT p ={" "}
                        {weibullEval.result.mle.exponentialityPValue.toExponential(2)})
                      </span>
                    </div>
                  </div>

                  {/* Mechanistic Summary Banner */}
                  <div
                    data-testid="weibull-mechanistic-summary"
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      border: "1px solid rgba(37,99,235,0.20)",
                      background: "rgba(37,99,235,0.05)",
                      fontSize: 12,
                      color: "#1e293b",
                    }}
                  >
                    <strong>退化机理解读：</strong> {weibullEval.result.mechanisticSummary}
                  </div>

                  {/* Dual-Panel Weibull SVG via <img src="data:image/svg+xml;..." /> */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      data-testid="weibull-reliability-svg-img"
                      alt="右删失 Weibull 概率图与生存可靠度曲线 R(t)"
                      src={svgToDataUri(
                        buildWeibullReliabilitySvg(weibullEval.result, missionHours),
                      )}
                      style={{
                        width: "100%",
                        height: "auto",
                        borderRadius: 8,
                        border: "1px solid rgba(37,99,235,0.16)",
                        display: "block",
                      }}
                    />
                  </div>
                </>
              ) : (
                <div
                  role="alert"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(239,68,68,0.35)",
                    background: "rgba(239,68,68,0.09)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  Weibull 拟合校验提示：{weibullEval.error} (需至少 2 个不同失效寿命点且 t &gt; 0)
                </div>
              )}

              {/* Controls & Censored Sample Table */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 12,
                  alignItems: "start",
                }}
              >
                <div style={SUB_CARD_STYLE}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <strong style={{ fontSize: 12.5 }}>
                      A. 通道/电池寿命样本表 (支持在运未失效右删失 +)
                    </strong>
                    <button
                      type="button"
                      data-testid="weibull-add-sample-btn"
                      onClick={() =>
                        setWeibullSamples((prev) => [
                          ...prev,
                          {
                            id: `CH-0${prev.length + 1}`,
                            lifetime: 600,
                            censored: true,
                          },
                        ])
                      }
                      style={{
                        ...PILL_BTN_BASE,
                        fontSize: 11,
                        padding: "3px 9px",
                        border: "1px solid rgba(37,99,235,0.30)",
                        background: "rgba(37,99,235,0.08)",
                        color: "#1d4ed8",
                      }}
                    >
                      ＋ 新增样本
                    </button>
                  </div>

                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.16)", textAlign: "left" }}>
                          <th style={{ padding: "4px" }}>编号 ID</th>
                          <th style={{ padding: "4px" }}>时长 t (h)</th>
                          <th style={{ padding: "4px" }}>状态 (右删失幸存)</th>
                          <th style={{ padding: "4px" }} />
                        </tr>
                      </thead>
                      <tbody>
                        {weibullSamples.map((s, idx) => (
                          <tr key={idx}>
                            <td style={{ padding: "3px" }}>
                              <input
                                aria-label={`样本${idx + 1}编号`}
                                style={{ ...INPUT_STYLE, width: 82 }}
                                value={s.id ?? `S-${idx + 1}`}
                                onChange={(e) =>
                                  setWeibullSamples((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, id: e.target.value } : item,
                                    ),
                                  )
                                }
                              />
                            </td>
                            <td style={{ padding: "3px" }}>
                              <input
                                type="number"
                                min={0.1}
                                step="10"
                                aria-label={`样本${idx + 1}寿命小时`}
                                style={{ ...INPUT_STYLE, width: 84 }}
                                value={s.lifetime}
                                onChange={(e) =>
                                  setWeibullSamples((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? { ...item, lifetime: Number(e.target.value) }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </td>
                            <td style={{ padding: "3px" }}>
                              <label
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 5,
                                  cursor: "pointer",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`样本${idx + 1}是否右删失`}
                                  checked={Boolean(s.censored)}
                                  onChange={(e) =>
                                    setWeibullSamples((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, censored: e.target.checked } : item,
                                      ),
                                    )
                                  }
                                />
                                <span
                                  style={{
                                    color: s.censored ? "#047857" : "#b91c1c",
                                    fontWeight: 600,
                                  }}
                                >
                                  {s.censored ? "在运幸存 (+)" : "已失效 (×)"}
                                </span>
                              </label>
                            </td>
                            <td style={{ padding: "3px" }}>
                              <button
                                type="button"
                                disabled={weibullSamples.length <= 2}
                                aria-label={`删除样本${idx + 1}`}
                                onClick={() =>
                                  setWeibullSamples((prev) => prev.filter((_, i) => i !== idx))
                                }
                                style={{
                                  border: "none",
                                  background: "transparent",
                                  color: "#64748b",
                                  cursor: "pointer",
                                }}
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div style={SUB_CARD_STYLE}>
                  <strong style={{ fontSize: 12.5 }}>
                    B. 估计器选项与 MLE vs Johnson 修正中位秩回归对比
                  </strong>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>考核任务时长 t_mission (h)</span>
                      <input
                        type="number"
                        min={1}
                        step="50"
                        aria-label="目标考核运行时间"
                        data-testid="weibull-mission-hours-input"
                        style={INPUT_STYLE}
                        value={missionHours}
                        onChange={(e) => setMissionHours(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>随机区容差 |β − 1| ≤ Δ</span>
                      <input
                        type="number"
                        min={0.01}
                        max={0.3}
                        step="0.01"
                        aria-label="随机失效容差"
                        style={INPUT_STYLE}
                        value={randomBetaTolerance}
                        onChange={(e) => setRandomBetaTolerance(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>中位秩公式 (MRR)</span>
                      <select
                        aria-label="中位秩计算公式"
                        style={INPUT_STYLE}
                        value={medianRankMethod}
                        onChange={(e) => setMedianRankMethod(e.target.value as MedianRankMethod)}
                      >
                        <option value="benard">Benard (j−0.3)/(N+0.4)</option>
                        <option value="exact_beta">Exact Incomplete Beta (IEC 61649)</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>概率图回归方向</span>
                      <select
                        aria-label="中位秩回归方向"
                        style={INPUT_STYLE}
                        value={mrrDirection}
                        onChange={(e) => setMrrDirection(e.target.value as MrrRegressionDirection)}
                      >
                        <option value="y_on_x">Weibit Y on ln(t) (OLS)</option>
                        <option value="x_on_y">ln(t) X on Weibit (IEC 61649 RRX)</option>
                      </select>
                    </label>
                  </div>

                  {weibullEval.ok && (
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.16)", textAlign: "left" }}>
                          <th style={{ padding: "4px" }}>估计方法</th>
                          <th style={{ padding: "4px" }}>形状 β</th>
                          <th style={{ padding: "4px" }}>尺度 η (h)</th>
                          <th style={{ padding: "4px" }}>B10 (h)</th>
                          <th style={{ padding: "4px" }}>MTTF (h)</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td style={{ padding: "4px", fontWeight: 650 }}>MLE (Fisher 精确)</td>
                          <td style={{ padding: "4px" }}>{weibullEval.result.mle.beta.toFixed(3)}</td>
                          <td style={{ padding: "4px" }}>{weibullEval.result.mle.eta.toFixed(1)}</td>
                          <td style={{ padding: "4px" }}>{weibullEval.result.mle.b10.toFixed(1)}</td>
                          <td style={{ padding: "4px" }}>{weibullEval.result.mle.mttf.toFixed(1)}</td>
                        </tr>
                        <tr>
                          <td style={{ padding: "4px", fontWeight: 600 }}>Johnson MRR</td>
                          <td style={{ padding: "4px" }}>
                            {weibullEval.result.medianRank.beta.toFixed(3)}
                          </td>
                          <td style={{ padding: "4px" }}>
                            {weibullEval.result.medianRank.eta.toFixed(1)}
                          </td>
                          <td style={{ padding: "4px" }}>
                            {weibullEval.result.medianRank.b10.toFixed(1)}
                          </td>
                          <td style={{ padding: "4px" }}>
                            {weibullEval.result.medianRank.mttf.toFixed(1)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: Early-Stage Catalyst TEA & E-Factor Carbon Footprint
              ================================================================ */}
          {activeTab === "tea" && (
            <div
              data-testid="slt-panel-tea"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 7 }}>
                <span style={{ fontSize: 11.5, fontWeight: 650, color: "#475569" }}>
                  催化技术经济性 (Simple TEA) 预设：
                </span>
                {EARLY_STAGE_TEA_PRESETS.map((preset) => {
                  const active = teaPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`tea-preset-${preset.id}`}
                      onClick={() => handleLoadTeaPreset(preset)}
                      style={{
                        ...PILL_BTN_BASE,
                        fontSize: 11.5,
                        padding: "4px 10px",
                        border: active
                          ? "1px solid rgba(37,99,235,0.48)"
                          : "1px solid rgba(37,99,235,0.18)",
                        background: active ? "rgba(37,99,235,0.13)" : "#ffffff",
                        color: "#1e3a8a",
                      }}
                    >
                      {preset.badge} · {preset.label}
                    </button>
                  );
                })}
              </div>

              {teaEval.ok ? (
                <>
                  {/* Feasibility Status Header Banner */}
                  <div
                    data-testid="tea-feasibility-banner"
                    style={{
                      padding: "9px 13px",
                      borderRadius: 11,
                      border: `1px solid ${TEA_STATUS_META[teaEval.result.feasibilityStatus].border}`,
                      background: TEA_STATUS_META[teaEval.result.feasibilityStatus].bg,
                      color: TEA_STATUS_META[teaEval.result.feasibilityStatus].color,
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      fontSize: 12.5,
                      fontWeight: 650,
                    }}
                  >
                    <span>
                      {TEA_STATUS_META[teaEval.result.feasibilityStatus].label} ·{" "}
                      {teaEval.result.processTitle}
                    </span>
                    <button
                      type="button"
                      data-testid="tea-toggle-markdown-btn"
                      onClick={() => setShowTeaMarkdown((s) => !s)}
                      style={{
                        ...PILL_BTN_BASE,
                        fontSize: 11,
                        padding: "3px 9px",
                        border: "1px solid rgba(37,99,235,0.35)",
                        background: "#ffffff",
                        color: "#1d4ed8",
                      }}
                    >
                      {showTeaMarkdown ? "隐藏 SI 报告预览" : "预览 SI Markdown 报告"}
                    </button>
                  </div>

                  {/* 4 Core KPI Summary Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                      gap: 9,
                    }}
                  >
                    <div style={KPI_CARD_STYLE} data-testid="tea-kpi-variable-cost">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        总可变生产成本 ($/kg 产品)
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#0f172a" }}>
                        ${teaEval.result.totalVariableCostUsdPerKg.toFixed(2)} / kg
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        原料 ${teaEval.result.rawMaterialCostUsdPerKg.toFixed(2)} + 催化剂 $
                        {teaEval.result.catalystCostUsdPerKg.toFixed(2)} (
                        {teaEval.result.catalystShareOfVariableCostPercent.toFixed(1)}%)
                        {teaEval.result.grossMarginPercent !== undefined
                          ? ` · 毛利 ${teaEval.result.grossMarginPercent.toFixed(1)}%`
                          : ""}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="tea-kpi-min-ton">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        最低可行单程 TON 门槛
                      </span>
                      <span
                        style={{
                          fontSize: 16.5,
                          fontWeight: 750,
                          color:
                            teaEval.result.catalyst.singlePassTon >=
                            teaEval.result.minimumViableTon
                              ? "#047857"
                              : "#b45309",
                        }}
                      >
                        {Number.isFinite(teaEval.result.minimumViableTon)
                          ? `TON ≥ ${Math.ceil(teaEval.result.minimumViableTon).toLocaleString("en-US")}`
                          : "原料超预算 (∞)"}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        当前 TON = {teaEval.result.catalyst.singlePassTon.toFixed(0)} (最大允许载量{" "}
                        {teaEval.result.maxViableLoadingMolPercent.toFixed(4)} mol%{" "}
                        {teaEval.result.catalyst.metalSymbol})
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="tea-kpi-efactor">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Sheldon Complete E-Factor &amp; PMI
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#1d4ed8" }}>
                        cEF = {teaEval.result.carbonAndEFactor.eFactorCompleteNet.toFixed(2)} kg/kg
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        净 PMI = {teaEval.result.carbonAndEFactor.processMassIntensityNet.toFixed(2)}{" "}
                        · 有机 EF = {teaEval.result.carbonAndEFactor.eFactorOrganicNet.toFixed(2)} · AE{" "}
                        {teaEval.result.rawMaterials.atomEconomyPercent.toFixed(1)}%
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="tea-kpi-carbon">
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        溶剂 + 能耗碳足迹 (kg CO2e/kg)
                      </span>
                      <span style={{ fontSize: 16.5, fontWeight: 750, color: "#047857" }}>
                        {teaEval.result.totalSolventEnergyKgCo2ePerKgProduct.toFixed(2)} kg CO2e/kg
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        溶剂 {teaEval.result.solventKgCo2ePerKgProduct.toFixed(2)} + 能耗{" "}
                        {teaEval.result.energyKgCo2ePerKgProduct.toFixed(2)} · 热点:{" "}
                        {teaEval.result.dominantCarbonHotspot}
                      </span>
                    </div>
                  </div>

                  {/* Cost & Carbon Stacked Bar SVG via <img src="data:image/svg+xml;..." /> */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      data-testid="tea-cost-carbon-svg-img"
                      alt="催化过程可变生产成本构成与溶剂能耗碳足迹分解图"
                      src={svgToDataUri(buildTeaCostAndCarbonSvg(teaEval.result))}
                      style={{
                        width: "100%",
                        height: "auto",
                        borderRadius: 8,
                        border: "1px solid rgba(37,99,235,0.16)",
                        display: "block",
                      }}
                    />
                  </div>

                  {/* Warnings & Actionable Process Recommendations */}
                  {(teaEval.result.warnings.length > 0 ||
                    teaEval.result.recommendations.length > 0) && (
                    <div
                      data-testid="tea-warnings-recommendations"
                      style={{
                        padding: "9px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(37,99,235,0.18)",
                        background: "rgba(255,255,255,0.9)",
                        fontSize: 12,
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      {teaEval.result.warnings.map((w, i) => (
                        <div key={`w-${i}`} style={{ color: "#b45309", fontWeight: 600 }}>
                          ⚠ {w}
                        </div>
                      ))}
                      {teaEval.result.recommendations.map((rec, i) => (
                        <div key={`r-${i}`} style={{ color: "#1e3a8a" }}>
                          → {rec}
                        </div>
                      ))}
                    </div>
                  )}

                  {showTeaMarkdown && (
                    <pre
                      data-testid="tea-markdown-preview"
                      style={{
                        margin: 0,
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(37,99,235,0.20)",
                        background: "#f8fafc",
                        fontSize: 11.5,
                        whiteSpace: "pre-wrap",
                        color: "#0f172a",
                      }}
                    >
                      {teaEval.markdown}
                    </pre>
                  )}
                </>
              ) : (
                <div
                  role="alert"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(239,68,68,0.35)",
                    background: "rgba(239,68,68,0.09)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  TEA 参数校验提示：{teaEval.error}
                </div>
              )}

              {/* Structured Inputs Grid */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                  alignItems: "start",
                }}
              >
                <div style={SUB_CARD_STYLE}>
                  <strong style={{ fontSize: 12.5 }}>
                    A. 产物经济指标与催化金属循环参数
                  </strong>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>产物分子量 (g/mol)</span>
                      <input
                        type="number"
                        min={1}
                        step="0.1"
                        aria-label="目标产物分子量"
                        style={INPUT_STYLE}
                        value={teaProductMw}
                        onChange={(e) => setTeaProductMw(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>分离收率 Yield (%)</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        step="0.5"
                        aria-label="分离摩尔收率"
                        style={INPUT_STYLE}
                        value={teaYieldPct}
                        onChange={(e) => setTeaYieldPct(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>目标售价 ($/kg)</span>
                      <input
                        type="number"
                        min={0.5}
                        step="5"
                        aria-label="目标产品售价"
                        style={INPUT_STYLE}
                        value={teaSellingPrice}
                        onChange={(e) => setTeaSellingPrice(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>目标毛利率 (0–0.9)</span>
                      <input
                        type="number"
                        min={0}
                        max={0.95}
                        step="0.05"
                        aria-label="目标毛利率比例"
                        style={INPUT_STYLE}
                        value={teaTargetMargin}
                        onChange={(e) => setTeaTargetMargin(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>催化金属种类</span>
                      <select
                        aria-label="催化活性金属"
                        data-testid="tea-metal-select"
                        style={INPUT_STYLE}
                        value={teaMetal}
                        onChange={(e) => handleChangeCatalyticMetal(e.target.value)}
                      >
                        {CATALYTIC_METAL_CATALOG.map((m) => (
                          <option key={m.symbol} value={m.symbol}>
                            {m.symbol} ({m.name} · ${m.benchmarkPriceUsdPerG}/g)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>金属单价 ($/g)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        aria-label="金属价格美元每克"
                        style={INPUT_STYLE}
                        value={teaMetalPriceG}
                        onChange={(e) => setTeaMetalPriceG(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>单程周转数 TON</span>
                      <input
                        type="number"
                        min={1}
                        step="10"
                        aria-label="催化剂单程周转数 TON"
                        data-testid="tea-ton-input"
                        style={INPUT_STYLE}
                        value={teaSinglePassTon}
                        onChange={(e) => setTeaSinglePassTon(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>金属回收率 (0–1)</span>
                      <input
                        type="number"
                        min={0}
                        max={1}
                        step="0.05"
                        aria-label="贵金属回收比例"
                        style={INPUT_STYLE}
                        value={teaRecycleFrac}
                        onChange={(e) => setTeaRecycleFrac(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>精炼损耗 (%)</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        aria-label="冶炼精炼损耗百分比"
                        style={INPUT_STYLE}
                        value={teaRefiningLossPct}
                        onChange={(e) => setTeaRefiningLossPct(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>未回收配体 ($/mol M)</span>
                      <input
                        type="number"
                        min={0}
                        step="10"
                        aria-label="每摩尔金属配体损耗成本"
                        style={INPUT_STYLE}
                        value={teaLigandUsdPerMol}
                        onChange={(e) => setTeaLigandUsdPerMol(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </div>

                <div style={SUB_CARD_STYLE}>
                  <strong style={{ fontSize: 12.5 }}>
                    B. 原料计量成本与溶剂/电网生命周期碳因子
                  </strong>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.16)", textAlign: "left" }}>
                          <th style={{ padding: "3px" }}>原料</th>
                          <th style={{ padding: "3px" }}>MW</th>
                          <th style={{ padding: "3px" }}>$/kg</th>
                          <th style={{ padding: "3px" }}>过量%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {teaReactants.map((r, idx) => (
                          <tr key={idx}>
                            <td style={{ padding: "3px" }}>
                              <input
                                aria-label={`原料${idx + 1}名称`}
                                style={{ ...INPUT_STYLE, width: 108 }}
                                value={r.name}
                                onChange={(e) =>
                                  setTeaReactants((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, name: e.target.value } : item,
                                    ),
                                  )
                                }
                              />
                            </td>
                            <td style={{ padding: "3px" }}>
                              <input
                                type="number"
                                aria-label={`原料${idx + 1}分子量`}
                                style={{ ...INPUT_STYLE, width: 64 }}
                                value={r.molecularWeightGPerMol}
                                onChange={(e) =>
                                  setTeaReactants((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            molecularWeightGPerMol: Number(e.target.value),
                                          }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </td>
                            <td style={{ padding: "3px" }}>
                              <input
                                type="number"
                                aria-label={`原料${idx + 1}单价`}
                                style={{ ...INPUT_STYLE, width: 62 }}
                                value={r.priceUsdPerKg}
                                onChange={(e) =>
                                  setTeaReactants((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? { ...item, priceUsdPerKg: Number(e.target.value) }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </td>
                            <td style={{ padding: "3px" }}>
                              <input
                                type="number"
                                aria-label={`原料${idx + 1}过量百分比`}
                                style={{ ...INPUT_STYLE, width: 56 }}
                                value={r.excessPercent ?? 0}
                                onChange={(e) =>
                                  setTeaReactants((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? { ...item, excessPercent: Number(e.target.value) }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(115px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>主溶剂种类</span>
                      <select
                        aria-label="主反应溶剂"
                        style={INPUT_STYLE}
                        value={teaSolvents[0]?.name ?? "EtOAc"}
                        onChange={(e) =>
                          setTeaSolvents((prev) =>
                            prev.length > 0
                              ? [{ ...prev[0], name: e.target.value }, ...prev.slice(1)]
                              : [{ name: e.target.value, massKgPerKgProduct: 5, recycleFraction: 0.7 }],
                          )
                        }
                      >
                        {SOLVENT_LCA_CARBON_CATALOG.map((s) => (
                          <option key={s.id} value={s.canonicalName}>
                            {s.canonicalName} ({s.cradleToGateKgCo2ePerKg} CO2e/kg)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>溶剂用量 (kg/kg)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        aria-label="主溶剂质量比"
                        style={INPUT_STYLE}
                        value={teaSolvents[0]?.massKgPerKgProduct ?? 0}
                        onChange={(e) =>
                          setTeaSolvents((prev) =>
                            prev.length > 0
                              ? [
                                  { ...prev[0], massKgPerKgProduct: Number(e.target.value) },
                                  ...prev.slice(1),
                                ]
                              : [],
                          )
                        }
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>溶剂蒸馏回收率</span>
                      <input
                        type="number"
                        min={0}
                        max={1}
                        step="0.05"
                        aria-label="主溶剂回收率"
                        style={INPUT_STYLE}
                        value={teaSolvents[0]?.recycleFraction ?? 0}
                        onChange={(e) =>
                          setTeaSolvents((prev) =>
                            prev.length > 0
                              ? [
                                  { ...prev[0], recycleFraction: Number(e.target.value) },
                                  ...prev.slice(1),
                                ]
                              : [],
                          )
                        }
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>电网碳强度预设</span>
                      <select
                        aria-label="电力电网碳排放强度预设"
                        data-testid="tea-grid-preset-select"
                        style={INPUT_STYLE}
                        value={teaGridPreset}
                        onChange={(e) => setTeaGridPreset(e.target.value as GridCarbonPresetId)}
                      >
                        {(
                          Object.keys(
                            GRID_CARBON_INTENSITY_KG_CO2E_PER_KWH,
                          ) as GridCarbonPresetId[]
                        ).map((gid) => (
                          <option key={gid} value={gid}>
                            {gid} ({GRID_CARBON_INTENSITY_KG_CO2E_PER_KWH[gid]} kg/kWh)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>电耗 (kWh/kg)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        aria-label="每千克产品直接电耗"
                        style={INPUT_STYLE}
                        value={teaElecKwh}
                        onChange={(e) => setTeaElecKwh(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      <span>热负荷 (MJ/kg)</span>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        aria-label="每千克产品蒸汽热负荷"
                        style={INPUT_STYLE}
                        value={teaThermalMj}
                        onChange={(e) => setTeaThermalMj(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default SimplexLifetimeAndTeaPanel;
