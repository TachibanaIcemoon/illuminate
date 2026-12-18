import React, { useMemo, useState } from "react";
import {
  auditReactionOrWasteMixture,
  evaluateBinaryIncompatibility,
  getSafeQuenchProcedure,
  REACTIVE_HAZARD_GROUPS,
  type BinaryIncompatibilityEvaluation,
  type ClassifiedReagent,
  type IncompatibilitySeverity,
  type MixtureSafetyAuditReport,
  type SafeQuenchProcedure,
} from "../../../shared/scientific-engines/bio-manuscript/ghsChemicalIncompatibilityMatrix";
import {
  AMBIENT_AIR_O2_PPM,
  computeSchlenkEvacuateBackfillCycles,
  computeSchlenkTraceImpurityQuench,
  formatSchlenkTraceImpurityMarkdown,
  SCHLENK_SOLVENT_PRESETS,
  type CatalystSensitivityClass,
  type PoisoningRiskLevel,
  type SchlenkEvacuateBackfillResult,
  type SchlenkSolventKey,
  type SchlenkTraceImpurityResult,
} from "../../../shared/scientific-engines/cheminfo/schlenkTraceImpurityQuench";
import {
  auditConditionSurvival,
  auditSelectiveDeprotection,
  evaluatePairwiseOrthogonality,
  formatSurvivalMatrixMarkdown,
  planOrthogonalDeprotectionSequence,
  PROTECTING_GROUPS,
  REAGENT_CONDITIONS,
  type CleavageMode,
  type ConditionSurvivalAuditResult,
  type DeprotectionSequencePlan,
  type PairwiseOrthogonalityResult,
  type ProtectedFunctionalGroupClass,
  type ProtectingGroupId,
  type ReagentConditionId,
  type SelectiveDeprotectionAuditResult,
  type SurvivalOutcome,
} from "../../../shared/scientific-engines/cheminfo/protectingGroupOrthogonality";
import {
  BUFFER_CATALOG,
  computeSpeciationCurve,
  prepareBufferRecipe,
  recommendBuffersForPh,
  type BufferBenchRecipe,
  type BufferRecommendation,
  type IonicStrengthModel,
} from "../../../shared/scientific-engines/cheminfo/bufferHendersonSpeciation";
import {
  evaluateDmsoTolerance,
  planHtsSerialDilution,
  planMasterStockPreparation,
  type DilutionScheme,
  type DmsoToleranceAudit,
  type HtsSerialDilutionPlan,
  type LabwareFormat,
  type MasterStockPrepResult,
} from "../../../shared/scientific-engines/cheminfo/htsSerialDilutionPlate";
import "./design.css";

export type SafetyQuenchSubTab =
  | "ghs-quench"
  | "schlenk-airfree"
  | "greene-orthogonality"
  | "buffer-hts";

export interface SafetyQuenchAndSchlenkPanelProps {
  readonly initialTab?: SafetyQuenchSubTab;
  readonly defaultCollapsed?: boolean;
  readonly initialReagents?: ReadonlyArray<string>;
  readonly initialSchlenkPresetId?: string;
  readonly initialGreenePresetId?: string;
  readonly initialBufferHtsPresetId?: string;
  readonly onExportMarkdown?: (markdown: string, filename: string) => void;
  readonly onExportCsv?: (csv: string, filename: string) => void;
}

interface GhsPresetSpec {
  readonly id: string;
  readonly label: string;
  readonly tag: string;
  readonly reagents: ReadonlyArray<string>;
  readonly quenchFocusReagent: string;
}

const GHS_SAFETY_PRESETS: ReadonlyArray<GhsPresetSpec> = [
  {
    id: "nah-dmf-runaway",
    label: "NaH + DMF 热失控与淬灭 (Buckley-Webb)",
    tag: "自催化热失控",
    reagents: ["NaH", "DMF", "THF", "H2O"],
    quenchFocusReagent: "NaH",
  },
  {
    id: "acid-azide-dcm",
    label: "酸 + NaN₃ / DCM 剧毒爆炸性 HN₃ 审计",
    tag: "爆炸性气体",
    reagents: ["NaN3", "HCl", "DCM", "Bleach"],
    quenchFocusReagent: "NaN3",
  },
  {
    id: "peroxide-ethers-rli",
    label: "过氧醚类浓缩与正丁基锂淬灭 (iPr₂O / THF + n-BuLi)",
    tag: "过氧化物排查",
    reagents: ["iPr2O", "THF", "n-BuLi", "Air"],
    quenchFocusReagent: "iPr2O",
  },
  {
    id: "piranha-acetone-waste",
    label: "Piranha 洗液混入丙酮有机废液爆炸排查",
    tag: "废液分流违规",
    reagents: ["Piranha", "Acetone", "MeOH"],
    quenchFocusReagent: "Piranha",
  },
  {
    id: "safe-aqueous-carbonate",
    label: "常规温和偶联体系对照 (EtOAc + Cs₂CO₃ + H₂O)",
    tag: "安全基准",
    reagents: ["EtOAc", "Cs2CO3", "H2O"],
    quenchFocusReagent: "Cs2CO3",
  },
];

const QUICK_REAGENT_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "NaH", label: "NaH (氢化钠 · 强还原金属氢化物)" },
  { value: "LiAlH4", label: "LiAlH4 (四氢铝锂 · Fieser 淬灭)" },
  { value: "n-BuLi", label: "n-BuLi (正丁基锂 · 自燃有机金属)" },
  { value: "Grignard", label: "RMgX (格氏试剂)" },
  { value: "Na", label: "Na / K (碱金属单质)" },
  { value: "Pd/C", label: "Pd/C (钯碳加氢催化剂 · 防干抽自燃)" },
  { value: "DMF", label: "DMF (N,N-二甲基甲酰胺)" },
  { value: "DMSO", label: "DMSO (二甲基亚砜)" },
  { value: "KOtBu", label: "KOtBu (叔丁醇钾)" },
  { value: "NaN3", label: "NaN3 (叠氮化钠 · 严禁遇酸/DCM/漂白水)" },
  { value: "NaCN", label: "NaCN (氰化钠 · 维持 pH >= 12)" },
  { value: "HCl", label: "HCl (浓盐酸)" },
  { value: "AcOH", label: "AcOH (冰醋酸)" },
  { value: "TFA", label: "TFA (三氟乙酸)" },
  { value: "HNO3", label: "HNO3 (浓硝酸 · 强氧化酸)" },
  { value: "Piranha", label: "Piranha (H2SO4/H2O2 食人鱼洗液)" },
  { value: "Bleach", label: "NaOCl (次氯酸钠漂白水)" },
  { value: "THF", label: "THF (四氢呋喃 · Class B 过氧醚)" },
  { value: "Et2O", label: "Et2O (乙醚 · Class B 过氧醚)" },
  { value: "iPr2O", label: "iPr2O (二异丙醚 · Class A 极危过氧醚)" },
  { value: "1,4-dioxane", label: "1,4-Dioxane (二氧六环 · 过氧醚)" },
  { value: "DCM", label: "DCM (二氯甲烷 · 卤代溶剂)" },
  { value: "CHCl3", label: "CHCl3 (氯仿 · 卤代溶剂)" },
  { value: "SOCl2", label: "SOCl2 (二氯亚砜 · 遇水剧烈水解)" },
  { value: "Acetone", label: "Acetone (丙酮)" },
  { value: "MeOH", label: "MeOH (甲醇)" },
  { value: "EtOAc", label: "EtOAc (乙酸乙酯)" },
  { value: "H2O", label: "H2O (水 / 冰水介质)" },
  { value: "Air", label: "Air / O2 (空气 / 氧气)" },
];

interface SchlenkPresetSpec {
  readonly id: string;
  readonly label: string;
  readonly tag: string;
  readonly substrateMmol: number;
  readonly catalystLoadingMolPercent: number;
  readonly solventPreset: SchlenkSolventKey;
  readonly solventVolumeMl: number;
  readonly flaskVolumeMl: number;
  readonly karlFischerWaterPpm: number;
  readonly headspaceO2Ppm: number;
  readonly dissolvedO2Mm: number;
  readonly catalystClass: CatalystSensitivityClass;
  readonly targetWaterPpm: number;
  readonly vacuumPressureTorr: number;
  readonly backfillPressureTorr: number;
  readonly inertGasO2Ppm: number;
  readonly cycles: number;
  readonly targetO2Ppm: number;
}

const SCHLENK_PRESETS: ReadonlyArray<SchlenkPresetSpec> = [
  {
    id: "undried-thf-ni-crisis",
    label: "未除水 THF 微量 Ni(0) 偶联中毒预警 (120 ppm KF, 50 mL 顶空)",
    tag: "微量失活诊断",
    substrateMmol: 0.2,
    catalystLoadingMolPercent: 2.0,
    solventPreset: "THF",
    solventVolumeMl: 4.0,
    flaskVolumeMl: 50.0,
    karlFischerWaterPpm: 120,
    headspaceO2Ppm: 280,
    dissolvedO2Mm: 0.15,
    catalystClass: "general_air_moisture_sensitive",
    targetWaterPpm: 5.0,
    vacuumPressureTorr: 1.5,
    backfillPressureTorr: 760,
    inertGasO2Ppm: 2.0,
    cycles: 3,
    targetO2Ppm: 5.0,
  },
  {
    id: "buchwald-glovebox-ultra",
    label: "手套箱超干 Buchwald-Hartwig 偶联 (THF 4 ppm KF, 0.5 mol% Pd)",
    tag: "超干手套箱",
    substrateMmol: 0.5,
    catalystLoadingMolPercent: 0.5,
    solventPreset: "THF",
    solventVolumeMl: 2.0,
    flaskVolumeMl: 8.0,
    karlFischerWaterPpm: 4.0,
    headspaceO2Ppm: 1.2,
    dissolvedO2Mm: 0,
    catalystClass: "general_air_moisture_sensitive",
    targetWaterPpm: 5.0,
    vacuumPressureTorr: 0.5,
    backfillPressureTorr: 760,
    inertGasO2Ppm: 1.0,
    cycles: 3,
    targetO2Ppm: 3.0,
  },
  {
    id: "rli-dcm-halogenated-guard",
    label: "卤代溶剂 DCM 干燥禁令与有机锂微量水分消耗 (RLi / 3A MS)",
    tag: "严禁金属钠除水",
    substrateMmol: 1.0,
    catalystLoadingMolPercent: 5.0,
    solventPreset: "DCM",
    solventVolumeMl: 10.0,
    flaskVolumeMl: 25.0,
    karlFischerWaterPpm: 45,
    headspaceO2Ppm: 15,
    dissolvedO2Mm: 0,
    catalystClass: "organolithium_grignard",
    targetWaterPpm: 5.0,
    vacuumPressureTorr: 1.0,
    backfillPressureTorr: 760,
    inertGasO2Ppm: 2.0,
    cycles: 4,
    targetO2Ppm: 4.0,
  },
  {
    id: "schrock-metathesis-toluene",
    label: "Schrock Mo/W 复分解高敏体系 (Toluene, 油泵 0.8 Torr × 4 次置换)",
    tag: "双倍 O₂ 化学计量",
    substrateMmol: 0.4,
    catalystLoadingMolPercent: 1.0,
    solventPreset: "toluene",
    solventVolumeMl: 5.0,
    flaskVolumeMl: 25.0,
    karlFischerWaterPpm: 22,
    headspaceO2Ppm: 8.0,
    dissolvedO2Mm: 0,
    catalystClass: "early_tm_metathesis_lanthanide",
    targetWaterPpm: 3.0,
    vacuumPressureTorr: 0.8,
    backfillPressureTorr: 760,
    inertGasO2Ppm: 1.5,
    cycles: 4,
    targetO2Ppm: 3.0,
  },
];

const CATALYST_CLASS_OPTIONS: ReadonlyArray<{
  readonly value: CatalystSensitivityClass;
  readonly label: string;
}> = [
  {
    value: "general_air_moisture_sensitive",
    label: "通用无水无氧过渡金属催化 Pd(0)/Ni(0)/Rh (1:1 H₂O, 1:1 O₂)",
  },
  {
    value: "organolithium_grignard",
    label: "有机锂 / 格氏 / 二烷基锌 RLi/RMgX (1:1 H₂O, 2:1 O₂)",
  },
  {
    value: "early_tm_metathesis_lanthanide",
    label: "前过渡金属 Schrock Mo/W / Cp₂Zr / SmI₂ (1:1 H₂O, 2:1 O₂ μ-oxo)",
  },
  {
    value: "air_sensitive_water_tolerant",
    label: "耐水厌氧偶联 / 光氧化还原 Suzuki/Photoredox (0:1 H₂O, 1:1 O₂)",
  },
];

interface GreenePresetSpec {
  readonly id: string;
  readonly label: string;
  readonly tag: string;
  readonly sequenceGroups: ReadonlyArray<ProtectingGroupId>;
  readonly targetToRemove: ProtectingGroupId;
  readonly survivalCondition: ReagentConditionId;
  readonly pairA: ProtectingGroupId;
  readonly pairB: ProtectingGroupId;
}

const GREENE_PRESETS: ReadonlyArray<GreenePresetSpec> = [
  {
    id: "polyketide-4pg",
    label: "四重正交复杂中间体 (Fmoc + Alloc + TBS + Boc)",
    tag: "4步零冲突脱除",
    sequenceGroups: ["Fmoc", "Alloc", "TBS", "Boc"],
    targetToRemove: "TBS",
    survivalCondition: "n-BuLi",
    pairA: "Fmoc",
    pairB: "Boc",
  },
  {
    id: "glycopeptide-pmb-bn-ac",
    label: "多羟基糖苷正交保护 (Ac + PMB + TBDPS + Bn)",
    tag: "DDQ / TBAF / H₂",
    sequenceGroups: ["Ac", "PMB", "TBDPS", "Bn"],
    targetToRemove: "PMB",
    survivalCondition: "DDQ",
    pairA: "PMB",
    pairB: "Bn",
  },
  {
    id: "spps-orthogonal-amines",
    label: "多胺固相合成正交体系 (Fmoc + Ns + Alloc + Cbz)",
    tag: "Fukuyama Ns / Pd(0)",
    sequenceGroups: ["Fmoc", "Ns", "Alloc", "Cbz"],
    targetToRemove: "Ns",
    survivalCondition: "LiAlH4",
    pairA: "Ns",
    pairB: "Cbz",
  },
  {
    id: "silyl-tuned-hierarchy",
    label: "硅醚梯度单向选择性脱除 (TES → Boc → TBDPS)",
    tag: "单向梯度活性",
    sequenceGroups: ["TES", "Boc", "TBDPS"],
    targetToRemove: "TES",
    survivalCondition: "AcOH/THF/H2O",
    pairA: "TES",
    pairB: "TBDPS",
  },
];

interface BufferHtsPresetSpec {
  readonly id: string;
  readonly label: string;
  readonly tag: string;
  readonly bufferId: string;
  readonly targetPh: number;
  readonly totalConcentrationMm: number;
  readonly finalVolumeMl: number;
  readonly temperatureC: number;
  readonly ionicStrengthModel: IonicStrengthModel;
  readonly includePbsSalts: boolean;
  readonly labwareFormat: LabwareFormat;
  readonly scheme: DilutionScheme;
  readonly numPoints: number;
  readonly replicates: number;
  readonly targetWellVolumeUl: number;
  readonly deadVolumeOveragePct: number;
  readonly assayDilutionFactor: number;
  readonly maxDmsoPercentVv: number;
  readonly includeVehicleControl: boolean;
  readonly normalizeDmso: boolean;
  readonly compoundId: string;
  readonly stockConcentrationMm: number;
  readonly topConcentrationUm: number;
  readonly molecularWeightGPerMol: number;
  readonly purityPercent: number;
  readonly desiredStockVialUl: number;
}

const BUFFER_HTS_PRESETS: ReadonlyArray<BufferHtsPresetSpec> = [
  {
    id: "pbs-kinase-hts",
    label: "1× PBS 生理缓冲 (pH 7.4, 37 °C) + 96孔激酶半对数梯度筛选",
    tag: "pH/T/I 校正 + DMSO 合规",
    bufferId: "phosphate-pbs",
    targetPh: 7.4,
    totalConcentrationMm: 10,
    finalVolumeMl: 1000,
    temperatureC: 37,
    ionicStrengthModel: "davies",
    includePbsSalts: true,
    labwareFormat: "96-well",
    scheme: "half-log",
    numPoints: 8,
    replicates: 2,
    targetWellVolumeUl: 100,
    deadVolumeOveragePct: 10,
    assayDilutionFactor: 10,
    maxDmsoPercentVv: 1.0,
    includeVehicleControl: true,
    normalizeDmso: true,
    compoundId: "KIN-402",
    stockConcentrationMm: 10,
    topConcentrationUm: 100,
    molecularWeightGPerMol: 412.45,
    purityPercent: 98,
    desiredStockVialUl: 500,
  },
  {
    id: "hepes-nhs-conjugation",
    label: "HEPES 无伯胺偶联缓冲 (pH 7.5, 50 mM) + 2倍梯度细胞活性板",
    tag: "NHS-酯兼容",
    bufferId: "hepes",
    targetPh: 7.5,
    totalConcentrationMm: 50,
    finalVolumeMl: 500,
    temperatureC: 25,
    ionicStrengthModel: "davies",
    includePbsSalts: false,
    labwareFormat: "96-well",
    scheme: "2-fold",
    numPoints: 10,
    replicates: 1,
    targetWellVolumeUl: 120,
    deadVolumeOveragePct: 15,
    assayDilutionFactor: 20,
    maxDmsoPercentVv: 0.5,
    includeVehicleControl: true,
    normalizeDmso: true,
    compoundId: "PROTAC-7",
    stockConcentrationMm: 20,
    topConcentrationUm: 50,
    molecularWeightGPerMol: 785.9,
    purityPercent: 97,
    desiredStockVialUl: 250,
  },
  {
    id: "tris-coldroom-dmso-breach",
    label: "Tris 冷室温度漂移 (pH 8.0 @ 4 °C) + 高浓度 DMSO 耐受超标诊断",
    tag: "dpKa/dT + DMSO 预警",
    bufferId: "tris",
    targetPh: 8.0,
    totalConcentrationMm: 50,
    finalVolumeMl: 1000,
    temperatureC: 4,
    ionicStrengthModel: "davies",
    includePbsSalts: false,
    labwareFormat: "96-well",
    scheme: "2-fold",
    numPoints: 6,
    replicates: 1,
    targetWellVolumeUl: 100,
    deadVolumeOveragePct: 10,
    assayDilutionFactor: 1,
    maxDmsoPercentVv: 1.0,
    includeVehicleControl: true,
    normalizeDmso: false,
    compoundId: "FRAG-22",
    stockConcentrationMm: 10,
    topConcentrationUm: 250,
    molecularWeightGPerMol: 248.28,
    purityPercent: 99,
    desiredStockVialUl: 400,
  },
  {
    id: "citrate-24vial-block",
    label: "Citrate 三元宽域缓冲 (pH 4.8, 100 mM) + 24瓶催化筛选块",
    tag: "24-Vial 平行块",
    bufferId: "citrate",
    targetPh: 4.8,
    totalConcentrationMm: 100,
    finalVolumeMl: 250,
    temperatureC: 25,
    ionicStrengthModel: "davies",
    includePbsSalts: false,
    labwareFormat: "24-vial",
    scheme: "2-fold",
    numPoints: 5,
    replicates: 2,
    targetWellVolumeUl: 500,
    deadVolumeOveragePct: 10,
    assayDilutionFactor: 1,
    maxDmsoPercentVv: 5.0,
    includeVehicleControl: true,
    normalizeDmso: false,
    compoundId: "LIG-L3",
    stockConcentrationMm: 50,
    topConcentrationUm: 1000,
    molecularWeightGPerMol: 324.36,
    purityPercent: 99,
    desiredStockVialUl: 1000,
  },
];

const SEVERITY_COLORS: Readonly<
  Record<
    IncompatibilitySeverity,
    { readonly fg: string; readonly bg: string; readonly border: string; readonly cellFill: string; readonly label: string }
  >
> = {
  SAFE: {
    fg: "#15803d",
    bg: "rgba(22, 163, 74, 0.12)",
    border: "rgba(22, 163, 74, 0.34)",
    cellFill: "#dcfce7",
    label: "SAFE · 相容",
  },
  CAUTION: {
    fg: "#b45309",
    bg: "rgba(217, 119, 6, 0.14)",
    border: "rgba(217, 119, 6, 0.38)",
    cellFill: "#fef3c7",
    label: "CAUTION · 需控温排气",
  },
  INCOMPATIBLE: {
    fg: "#c2410c",
    bg: "rgba(234, 88, 12, 0.15)",
    border: "rgba(234, 88, 12, 0.42)",
    cellFill: "#ffedd5",
    label: "INCOMPATIBLE · 严禁混配",
  },
  CRITICAL: {
    fg: "#b91c1c",
    bg: "rgba(220, 38, 38, 0.15)",
    border: "rgba(220, 38, 38, 0.46)",
    cellFill: "#fee2e2",
    label: "CRITICAL · 极高危爆炸/剧毒",
  },
};

const POISON_RISK_STYLE: Readonly<
  Record<PoisoningRiskLevel, { readonly fg: string; readonly bg: string; readonly border: string; readonly label: string }>
> = {
  negligible: {
    fg: "#15803d",
    bg: "rgba(22, 163, 74, 0.12)",
    border: "rgba(22, 163, 74, 0.34)",
    label: "NEGLIGIBLE (<5% 损耗)",
  },
  moderate: {
    fg: "#b45309",
    bg: "rgba(217, 119, 6, 0.14)",
    border: "rgba(217, 119, 6, 0.38)",
    label: "MODERATE (5–20% 损耗)",
  },
  severe: {
    fg: "#c2410c",
    bg: "rgba(234, 88, 12, 0.15)",
    border: "rgba(234, 88, 12, 0.42)",
    label: "SEVERE (20–80% 失活)",
  },
  lethal: {
    fg: "#b91c1c",
    bg: "rgba(220, 38, 38, 0.15)",
    border: "rgba(220, 38, 38, 0.46)",
    label: "LETHAL (>=80% 致命淬灭)",
  },
};

function escapeXml(raw: string): string {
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

function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function buildGhsMatrixSvg(reagents: ReadonlyArray<ClassifiedReagent>): string {
  const n = Math.max(1, reagents.length);
  const labelOffset = 104;
  const cellSize = Math.max(54, Math.min(82, Math.floor(380 / n)));
  const width = labelOffset + n * cellSize + 24;
  const height = 58 + n * cellSize + 36;

  const cells: string[] = [];
  for (let r = 0; r < reagents.length; r++) {
    const rowReagent = reagents[r];
    if (!rowReagent) continue;
    const y = 52 + r * cellSize;
    const shortRow = rowReagent.formulaOrAbbrev.slice(0, 11);
    cells.push(
      `<text x="${labelOffset - 8}" y="${y + cellSize / 2 + 4}" text-anchor="end" font-size="11.5" font-weight="600" fill="#1e293b">${escapeXml(shortRow)}</text>`,
    );
    const colX = labelOffset + r * cellSize;
    cells.push(
      `<text x="${colX + cellSize / 2}" y="42" text-anchor="middle" font-size="11" font-weight="600" fill="#1e3a8a">${escapeXml(shortRow)}</text>`,
    );

    for (let c = 0; c < reagents.length; c++) {
      const colReagent = reagents[c];
      if (!colReagent) continue;
      const x = labelOffset + c * cellSize;
      const isDiag = r === c;
      const ev = isDiag ? null : evaluateBinaryIncompatibility(rowReagent, colReagent);
      const sev: IncompatibilitySeverity = ev ? ev.severity : "SAFE";
      const meta = SEVERITY_COLORS[sev];
      const fill = isDiag ? "#eff6ff" : meta.cellFill;
      const stroke = isDiag ? "#bfdbfe" : meta.fg;
      const code = isDiag
        ? "—"
        : sev === "CRITICAL"
          ? "CRIT"
          : sev === "INCOMPATIBLE"
            ? "INCOMP"
            : sev === "CAUTION"
              ? "CAUT"
              : "SAFE";
      const onsetLine =
        ev?.onsetTemperatureC !== undefined
          ? `<text x="${x + cellSize / 2}" y="${y + cellSize / 2 + 14}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${meta.fg}">&gt;${ev.onsetTemperatureC}°C</text>`
          : "";

      cells.push(
        `<rect x="${x + 2}" y="${y + 2}" width="${cellSize - 4}" height="${cellSize - 4}" rx="8" fill="${fill}" stroke="${stroke}" stroke-opacity="0.45" stroke-width="1.2" />`,
      );
      cells.push(
        `<text x="${x + cellSize / 2}" y="${y + cellSize / 2 + (onsetLine ? 1 : 4)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${isDiag ? "#64748b" : meta.fg}">${escapeXml(code)}</text>`,
      );
      if (onsetLine) {
        cells.push(onsetLine);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" />
    <text x="14" y="20" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#1e3a8a">EPA / Bretherick N×N Binary Incompatibility Heatmap</text>
    <g font-family="system-ui, -apple-system, sans-serif">${cells.join("")}</g>
  </svg>`;
}

function buildSchlenkCycleSvg(
  cycleResult: SchlenkEvacuateBackfillResult,
  traceResult: SchlenkTraceImpurityResult,
): string {
  const width = 520;
  const height = 210;
  const padL = 56;
  const padR = 24;
  const padT = 34;
  const padB = 40;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const profile = cycleResult.cycleProfileO2Ppm;
  const minLog = Math.floor(
    Math.log10(Math.max(0.05, Math.min(...profile, cycleResult.targetO2Ppm, cycleResult.inertGasO2Ppm) * 0.6)),
  );
  const maxLog = Math.ceil(Math.log10(Math.max(10, ...profile, cycleResult.targetO2Ppm) * 1.4));
  const logSpan = Math.max(1, maxLog - minLog);

  const mapX = (idx: number): number =>
    profile.length <= 1 ? padL + plotW / 2 : padL + (idx / (profile.length - 1)) * plotW;
  const mapY = (ppm: number): number => {
    const lv = Math.log10(Math.max(1e-4, ppm));
    const t = (lv - minLog) / logSpan;
    return padT + plotH * (1 - Math.max(0, Math.min(1, t)));
  };

  const gridLines: string[] = [];
  for (let lg = minLog; lg <= maxLog; lg++) {
    const y = padT + plotH * (1 - (lg - minLog) / logSpan);
    const val = Math.pow(10, lg);
    const label = val >= 1 ? `${Math.round(val)}` : val.toString();
    gridLines.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />`,
      `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">${escapeXml(label)}</text>`,
    );
  }

  const targetY = mapY(cycleResult.targetO2Ppm);
  const polyPts = profile.map((ppm, i) => `${mapX(i).toFixed(1)},${mapY(ppm).toFixed(1)}`).join(" ");
  const markers = profile
    .map((ppm, i) => {
      const cx = mapX(i);
      const cy = mapY(ppm);
      const pass = ppm <= cycleResult.targetO2Ppm;
      const label = ppm >= 100 ? `${Math.round(ppm)}` : ppm.toFixed(2);
      return `<g>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="${pass ? "#16a34a" : "#2563eb"}" stroke="#ffffff" stroke-width="1.5" />
        <text x="${cx.toFixed(1)}" y="${Math.max(padT + 10, cy - 8).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#1e293b">${escapeXml(label)}</text>
        <text x="${cx.toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="10" fill="#475569">C${i}</text>
      </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" />
    <text x="16" y="20" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="700" fill="#1e3a8a">Schlenk Evacuate-Backfill O₂ Attenuation (ppm log₁₀) · Poisoned: ${traceResult.percentCatalystPoisoned.toFixed(1)}%</text>
    <g font-family="system-ui, -apple-system, sans-serif">
      ${gridLines.join("")}
      <line x1="${padL}" y1="${targetY.toFixed(1)}" x2="${width - padR}" y2="${targetY.toFixed(1)}" stroke="#16a34a" stroke-dasharray="5 3" stroke-width="1.4" />
      <text x="${width - padR - 4}" y="${Math.max(padT + 11, targetY - 4).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="#15803d">Target &lt;= ${cycleResult.targetO2Ppm} ppm</text>
      <polyline fill="none" stroke="#2563eb" stroke-width="2.4" points="${polyPts}" />
      ${markers}
    </g>
  </svg>`;
}

function buildBufferSpeciationSvg(recipe: BufferBenchRecipe): string {
  const width = 520;
  const height = 205;
  const padL = 46;
  const padR = 20;
  const padT = 32;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const curve = computeSpeciationCurve(recipe.pKaApparent, {
    minPh: 1,
    maxPh: 13,
    stepPh: 0.25,
    speciesCharges: recipe.buffer.speciesCharges,
    speciesLabels: recipe.buffer.speciesLabels,
    totalConcentrationM: recipe.totalConcentrationM,
  });

  const palette = ["#2563eb", "#0891b2", "#16a34a", "#d97706"];
  const mapX = (ph: number): number => padL + ((ph - 1) / 12) * plotW;
  const mapY = (alpha: number): number => padT + plotH * (1 - Math.max(0, Math.min(1, alpha)));

  const speciesCount = recipe.buffer.speciesLabels.length;
  const polylines: string[] = [];
  const legendItems: string[] = [];

  for (let s = 0; s < speciesCount; s++) {
    const color = palette[s % palette.length] ?? "#2563eb";
    const pts = curve
      .map((pt) => `${mapX(pt.pH).toFixed(1)},${mapY(pt.alphas[s] ?? 0).toFixed(1)}`)
      .join(" ");
    polylines.push(`<polyline fill="none" stroke="${color}" stroke-width="2.1" points="${pts}" />`);
    const lx = padL + s * 112;
    const labelText = recipe.buffer.speciesLabels[s] ?? `S${s}`;
    legendItems.push(
      `<line x1="${lx}" y1="17" x2="${lx + 14}" y2="17" stroke="${color}" stroke-width="2.5" />`,
      `<text x="${lx + 18}" y="21" font-size="10.5" font-weight="600" fill="#1e293b">${escapeXml(labelText)}</text>`,
    );
  }

  const targetX = mapX(Math.max(1, Math.min(13, recipe.targetPh)));
  const ticks: string[] = [];
  for (let ph = 2; ph <= 12; ph += 2) {
    const tx = mapX(ph);
    ticks.push(
      `<line x1="${tx.toFixed(1)}" y1="${padT}" x2="${tx.toFixed(1)}" y2="${padT + plotH}" stroke="#f1f5f9" stroke-width="1" />`,
      `<text x="${tx.toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="10" fill="#64748b">pH ${ph}</text>`,
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" />
    <g font-family="system-ui, -apple-system, sans-serif">
      ${legendItems.join("")}
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1" />
      ${ticks.join("")}
      ${polylines.join("")}
      <line x1="${targetX.toFixed(1)}" y1="${padT}" x2="${targetX.toFixed(1)}" y2="${padT + plotH}" stroke="#dc2626" stroke-dasharray="4 3" stroke-width="1.5" />
      <text x="${Math.min(width - 68, Math.max(padL + 6, targetX + 5)).toFixed(1)}" y="${padT + 13}" font-size="10" font-weight="700" fill="#b91c1c">pH ${recipe.targetPh.toFixed(2)}</text>
      <text x="14" y="${padT + 8}" font-size="9.5" fill="#64748b">1.0</text>
      <text x="14" y="${padT + plotH / 2 + 3}" font-size="9.5" fill="#64748b">0.5</text>
      <text x="14" y="${padT + plotH}" font-size="9.5" fill="#64748b">0.0</text>
    </g>
  </svg>`;
}

function buildHtsPlateSvg(plan: HtsSerialDilutionPlan): string {
  const is96 = plan.labwareFormat === "96-well";
  const cellW = is96 ? 38 : 68;
  const cellH = is96 ? 26 : 38;
  const padL = 34;
  const padT = 40;
  const width = padL + plan.numCols * cellW + 18;
  const height = padT + plan.numRows * cellH + 18;

  const maxConc = Math.max(
    1e-6,
    ...plan.steps.map((s) => s.achievedAssayConcentrationUm),
  );

  const elements: string[] = [];
  for (let c = 0; c < plan.numCols; c++) {
    elements.push(
      `<text x="${padL + c * cellW + cellW / 2}" y="31" text-anchor="middle" font-size="10" font-weight="600" fill="#475569">${c + 1}</text>`,
    );
  }

  for (let r = 0; r < plan.numRows; r++) {
    const rowArr = plan.plateGrid[r];
    if (!rowArr) continue;
    const rowLetter = rowArr[0]?.row ?? String.fromCharCode(65 + r);
    const y = padT + r * cellH;
    elements.push(
      `<text x="${padL - 10}" y="${y + cellH / 2 + 4}" text-anchor="end" font-size="10.5" font-weight="700" fill="#1e3a8a">${escapeXml(rowLetter)}</text>`,
    );

    for (let c = 0; c < plan.numCols; c++) {
      const cell = rowArr[c];
      if (!cell) continue;
      const x = padL + c * cellW;
      let fill = "#f8fafc";
      let stroke = "#e2e8f0";
      let textFill = "#94a3b8";
      let label = "—";

      if (cell.occupied) {
        if (cell.role === "vehicle-control") {
          fill = "#dcfce7";
          stroke = "#16a34a";
          textFill = "#166534";
          label = "VEH";
        } else {
          const logRatio =
            cell.assayConcentrationUm > 0
              ? Math.max(0.18, Math.min(1, 1 + Math.log10(cell.assayConcentrationUm / maxConc) / 4.5))
              : 0.2;
          const alpha = (0.14 + 0.68 * logRatio).toFixed(2);
          const violated = cell.assayDmsoPercentVv > plan.dmsoCompliance.toleranceLimitPercentVv + 1e-9;
          fill = violated ? `rgba(220,38,38,${alpha})` : `rgba(37,99,235,${alpha})`;
          stroke = violated ? "#dc2626" : "#2563eb";
          textFill = logRatio > 0.62 ? "#ffffff" : "#0f172a";
          label =
            cell.assayConcentrationUm >= 100
              ? `${Math.round(cell.assayConcentrationUm)}`
              : cell.assayConcentrationUm >= 1
                ? cell.assayConcentrationUm.toFixed(1)
                : cell.assayConcentrationUm.toPrecision(2);
        }
      }

      elements.push(
        `<rect x="${x + 2}" y="${y + 2}" width="${cellW - 4}" height="${cellH - 4}" rx="${is96 ? 6 : 8}" fill="${fill}" stroke="${stroke}" stroke-width="1.1" />`,
        `<text x="${x + cellW / 2}" y="${y + cellH / 2 + 3.5}" text-anchor="middle" font-size="${is96 ? 8.8 : 10}" font-weight="600" fill="${textFill}">${escapeXml(label)}</text>`,
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" />
    <text x="14" y="17" font-family="system-ui, -apple-system, sans-serif" font-size="11.5" font-weight="700" fill="#1e3a8a">${escapeXml(plan.labwareFormat.toUpperCase())} Layout (Assay μM · Occupied ${plan.occupiedWellCount}/${plan.totalCapacity})</text>
    <g font-family="system-ui, -apple-system, sans-serif">${elements.join("")}</g>
  </svg>`;
}

function greeneCellBadgeStyle(outcome: SurvivalOutcome, mode: CleavageMode): {
  readonly label: string;
  readonly fg: string;
  readonly bg: string;
  readonly border: string;
} {
  if (outcome === "stable") {
    return {
      label: "Stable",
      fg: "#15803d",
      bg: "rgba(22, 163, 74, 0.11)",
      border: "rgba(22, 163, 74, 0.32)",
    };
  }
  if (outcome === "partial") {
    return {
      label: "Partial",
      fg: "#b45309",
      bg: "rgba(217, 119, 6, 0.13)",
      border: "rgba(217, 119, 6, 0.35)",
    };
  }
  if (mode === "destructive_reaction") {
    return {
      label: "Destruct",
      fg: "#b91c1c",
      bg: "rgba(220, 38, 38, 0.14)",
      border: "rgba(220, 38, 38, 0.42)",
    };
  }
  return {
    label: "Cleaved",
    fg: "#1d4ed8",
    bg: "rgba(37, 99, 235, 0.13)",
    border: "rgba(37, 99, 235, 0.36)",
  };
}

const LIQUID_GLASS_PANEL_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  padding: "14px 16px",
  background:
    "linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(243,248,255,0.94) 100%)",
  boxShadow:
    "0 10px 28px rgba(37, 99, 235, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.92)",
  backdropFilter: "blur(18px)",
  display: "flex",
  flexDirection: "column",
  gap: 12,
};

const SUB_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  padding: "11px 13px",
  background: "rgba(255, 255, 255, 0.88)",
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

const KPI_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 11,
  padding: "9px 11px",
  background: "linear-gradient(180deg, #ffffff 0%, #f8fbff 100%)",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  minHeight: 30,
  padding: "4px 8px",
  borderRadius: 8,
  border: "1px solid rgba(37,99,235,0.22)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12,
};

const LABEL_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 3,
  fontSize: 11.5,
  fontWeight: 600,
  color: "#334155",
};

export function SafetyQuenchAndSchlenkPanel({
  initialTab = "ghs-quench",
  defaultCollapsed = false,
  initialReagents,
  initialSchlenkPresetId,
  initialGreenePresetId,
  initialBufferHtsPresetId,
  onExportMarkdown,
  onExportCsv,
}: SafetyQuenchAndSchlenkPanelProps): React.ReactElement {
  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<SafetyQuenchSubTab>(initialTab);

  // ==================== TAB 1: EPA / BRETHERICK GHS & SAFE QUENCH ====================
  const defaultGhsPreset = GHS_SAFETY_PRESETS[0]!;
  const [activeGhsPresetId, setActiveGhsPresetId] = useState<string>(
    initialReagents ? "custom" : defaultGhsPreset.id,
  );
  const [reagentList, setReagentList] = useState<string[]>(
    initialReagents && initialReagents.length > 0
      ? [...initialReagents]
      : [...defaultGhsPreset.reagents],
  );
  const [selectedQuickReagent, setSelectedQuickReagent] = useState<string>("KOtBu");
  const [customReagentText, setCustomReagentText] = useState<string>("");
  const [selectedQuenchReagent, setSelectedQuenchReagent] = useState<string>(
    initialReagents?.[0] ?? defaultGhsPreset.quenchFocusReagent,
  );

  const ghsReport: MixtureSafetyAuditReport = useMemo(() => {
    const cleaned = reagentList.map((r) => r.trim()).filter((r) => r.length > 0);
    return auditReactionOrWasteMixture(cleaned.length > 0 ? cleaned : ["THF"]);
  }, [reagentList]);

  const focusedQuenchSop: SafeQuenchProcedure = useMemo(
    () => getSafeQuenchProcedure(selectedQuenchReagent || reagentList[0] || "NaH"),
    [selectedQuenchReagent, reagentList],
  );

  const ghsMatrixSvgUri = useMemo(
    () => toSvgDataUri(buildGhsMatrixSvg(ghsReport.reagents)),
    [ghsReport.reagents],
  );

  const applyGhsPreset = (preset: GhsPresetSpec): void => {
    setActiveGhsPresetId(preset.id);
    setReagentList([...preset.reagents]);
    setSelectedQuenchReagent(preset.quenchFocusReagent);
  };

  const addReagentToAudit = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (!reagentList.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
      setReagentList((prev) => [...prev, trimmed]);
      setActiveGhsPresetId("custom");
    }
    setSelectedQuenchReagent(trimmed);
  };

  const removeReagentFromAudit = (idx: number): void => {
    setReagentList((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, i) => i !== idx);
      return next;
    });
    setActiveGhsPresetId("custom");
  };

  // ==================== TAB 2: AIR-FREE SCHLENK & EVACUATE-BACKFILL ====================
  const startSchlenk =
    SCHLENK_PRESETS.find((p) => p.id === initialSchlenkPresetId) ?? SCHLENK_PRESETS[0]!;
  const [activeSchlenkPresetId, setActiveSchlenkPresetId] = useState<string>(startSchlenk.id);
  const [substrateMmol, setSubstrateMmol] = useState<number>(startSchlenk.substrateMmol);
  const [catalystLoadingMolPercent, setCatalystLoadingMolPercent] = useState<number>(
    startSchlenk.catalystLoadingMolPercent,
  );
  const [solventPreset, setSolventPreset] = useState<SchlenkSolventKey>(
    startSchlenk.solventPreset,
  );
  const [solventVolumeMl, setSolventVolumeMl] = useState<number>(startSchlenk.solventVolumeMl);
  const [flaskVolumeMl, setFlaskVolumeMl] = useState<number>(startSchlenk.flaskVolumeMl);
  const [karlFischerWaterPpm, setKarlFischerWaterPpm] = useState<number>(
    startSchlenk.karlFischerWaterPpm,
  );
  const [headspaceO2Ppm, setHeadspaceO2Ppm] = useState<number>(startSchlenk.headspaceO2Ppm);
  const [dissolvedO2Mm, setDissolvedO2Mm] = useState<number>(startSchlenk.dissolvedO2Mm);
  const [catalystClass, setCatalystClass] = useState<CatalystSensitivityClass>(
    startSchlenk.catalystClass,
  );
  const [targetWaterPpm, setTargetWaterPpm] = useState<number>(startSchlenk.targetWaterPpm);

  const [initialO2Ppm, setInitialO2Ppm] = useState<number>(AMBIENT_AIR_O2_PPM);
  const [vacuumPressureTorr, setVacuumPressureTorr] = useState<number>(
    startSchlenk.vacuumPressureTorr,
  );
  const [backfillPressureTorr, setBackfillPressureTorr] = useState<number>(
    startSchlenk.backfillPressureTorr,
  );
  const [inertGasO2Ppm, setInertGasO2Ppm] = useState<number>(startSchlenk.inertGasO2Ppm);
  const [evacCycles, setEvacCycles] = useState<number>(startSchlenk.cycles);
  const [targetO2Ppm, setTargetO2Ppm] = useState<number>(startSchlenk.targetO2Ppm);

  const applySchlenkPreset = (preset: SchlenkPresetSpec): void => {
    setActiveSchlenkPresetId(preset.id);
    setSubstrateMmol(preset.substrateMmol);
    setCatalystLoadingMolPercent(preset.catalystLoadingMolPercent);
    setSolventPreset(preset.solventPreset);
    setSolventVolumeMl(preset.solventVolumeMl);
    setFlaskVolumeMl(preset.flaskVolumeMl);
    setKarlFischerWaterPpm(preset.karlFischerWaterPpm);
    setHeadspaceO2Ppm(preset.headspaceO2Ppm);
    setDissolvedO2Mm(preset.dissolvedO2Mm);
    setCatalystClass(preset.catalystClass);
    setTargetWaterPpm(preset.targetWaterPpm);
    setVacuumPressureTorr(preset.vacuumPressureTorr);
    setBackfillPressureTorr(preset.backfillPressureTorr);
    setInertGasO2Ppm(preset.inertGasO2Ppm);
    setEvacCycles(preset.cycles);
    setTargetO2Ppm(preset.targetO2Ppm);
  };

  const schlenkTraceCalc = useMemo((): {
    readonly result: SchlenkTraceImpurityResult | null;
    readonly error: string | null;
  } => {
    try {
      const safeSolventVol = Math.max(0.05, Number.isFinite(solventVolumeMl) ? solventVolumeMl : 1);
      const safeFlaskVol = Math.max(
        safeSolventVol,
        Number.isFinite(flaskVolumeMl) ? flaskVolumeMl : safeSolventVol * 2,
      );
      const res = computeSchlenkTraceImpurityQuench({
        substrateMmol: Math.max(0.001, Number.isFinite(substrateMmol) ? substrateMmol : 0.2),
        catalystLoadingMolPercent: Math.max(
          0.001,
          Number.isFinite(catalystLoadingMolPercent) ? catalystLoadingMolPercent : 1.0,
        ),
        solventPreset,
        solventVolumeMl: safeSolventVol,
        flaskVolumeMl: safeFlaskVol,
        karlFischerWaterPpm: Math.max(
          0,
          Math.min(1_000_000, Number.isFinite(karlFischerWaterPpm) ? karlFischerWaterPpm : 50),
        ),
        headspaceO2Ppm: Math.max(
          0,
          Math.min(1_000_000, Number.isFinite(headspaceO2Ppm) ? headspaceO2Ppm : 10),
        ),
        dissolvedO2Mm: Math.max(0, Number.isFinite(dissolvedO2Mm) ? dissolvedO2Mm : 0),
        catalystClass,
        targetWaterPpm: Math.max(0, Number.isFinite(targetWaterPpm) ? targetWaterPpm : 5),
      });
      return { result: res, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : "Schlenk 参数超出物理范围",
      };
    }
  }, [
    substrateMmol,
    catalystLoadingMolPercent,
    solventPreset,
    solventVolumeMl,
    flaskVolumeMl,
    karlFischerWaterPpm,
    headspaceO2Ppm,
    dissolvedO2Mm,
    catalystClass,
    targetWaterPpm,
  ]);

  const schlenkCycleCalc = useMemo((): {
    readonly result: SchlenkEvacuateBackfillResult | null;
    readonly error: string | null;
  } => {
    try {
      const safeBackfill = Math.max(
        10,
        Number.isFinite(backfillPressureTorr) ? backfillPressureTorr : 760,
      );
      const safeVac = Math.max(
        0.001,
        Math.min(safeBackfill - 0.1, Number.isFinite(vacuumPressureTorr) ? vacuumPressureTorr : 1),
      );
      const safeCycles = Math.max(
        0,
        Math.min(20, Math.round(Number.isFinite(evacCycles) ? evacCycles : 3)),
      );
      const res = computeSchlenkEvacuateBackfillCycles({
        initialO2Ppm: Math.max(
          0,
          Math.min(1_000_000, Number.isFinite(initialO2Ppm) ? initialO2Ppm : AMBIENT_AIR_O2_PPM),
        ),
        vacuumPressureTorr: safeVac,
        backfillPressureTorr: safeBackfill,
        inertGasO2Ppm: Math.max(
          0,
          Math.min(1_000_000, Number.isFinite(inertGasO2Ppm) ? inertGasO2Ppm : 2),
        ),
        cycles: safeCycles,
        targetO2Ppm: Math.max(0, Number.isFinite(targetO2Ppm) ? targetO2Ppm : 5),
      });
      return { result: res, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : "置换循环参数无效",
      };
    }
  }, [
    initialO2Ppm,
    vacuumPressureTorr,
    backfillPressureTorr,
    inertGasO2Ppm,
    evacCycles,
    targetO2Ppm,
  ]);

  const schlenkSvgUri = useMemo(() => {
    if (!schlenkCycleCalc.result || !schlenkTraceCalc.result) return null;
    return toSvgDataUri(buildSchlenkCycleSvg(schlenkCycleCalc.result, schlenkTraceCalc.result));
  }, [schlenkCycleCalc.result, schlenkTraceCalc.result]);

  // ==================== TAB 3: GREENE 28-PG ORTHOGONALITY & SEQUENCE PLANNER ====================
  const startGreene =
    GREENE_PRESETS.find((p) => p.id === initialGreenePresetId) ?? GREENE_PRESETS[0]!;
  const [activeGreenePresetId, setActiveGreenePresetId] = useState<string>(startGreene.id);
  const [selectedPgSet, setSelectedPgSet] = useState<ProtectingGroupId[]>([
    ...startGreene.sequenceGroups,
  ]);
  const [enforcePgOrder, setEnforcePgOrder] = useState<boolean>(false);
  const [targetPgToRemove, setTargetPgToRemove] = useState<ProtectingGroupId>(
    startGreene.targetToRemove,
  );
  const [survivalConditionId, setSurvivalConditionId] = useState<ReagentConditionId>(
    startGreene.survivalCondition,
  );
  const [pairGroupA, setPairGroupA] = useState<ProtectingGroupId>(startGreene.pairA);
  const [pairGroupB, setPairGroupB] = useState<ProtectingGroupId>(startGreene.pairB);
  const [matrixClassFilter, setMatrixClassFilter] = useState<
    ProtectedFunctionalGroupClass | "all" | "selected"
  >("selected");

  const applyGreenePreset = (preset: GreenePresetSpec): void => {
    setActiveGreenePresetId(preset.id);
    setSelectedPgSet([...preset.sequenceGroups]);
    setTargetPgToRemove(preset.targetToRemove);
    setSurvivalConditionId(preset.survivalCondition);
    setPairGroupA(preset.pairA);
    setPairGroupB(preset.pairB);
  };

  const togglePgInSequence = (pgId: ProtectingGroupId): void => {
    setSelectedPgSet((prev) => {
      if (prev.includes(pgId)) {
        if (prev.length <= 1) return prev;
        const next = prev.filter((g) => g !== pgId);
        if (targetPgToRemove === pgId && next[0]) {
          setTargetPgToRemove(next[0]);
        }
        return next;
      }
      return [...prev, pgId];
    });
    setActiveGreenePresetId("custom");
  };

  const sequencePlan: DeprotectionSequencePlan = useMemo(
    () =>
      planOrthogonalDeprotectionSequence({
        groups: selectedPgSet,
        enforceInputOrder: enforcePgOrder,
      }),
    [selectedPgSet, enforcePgOrder],
  );

  const selectiveAudit: SelectiveDeprotectionAuditResult = useMemo(() => {
    const activeTarget = selectedPgSet.includes(targetPgToRemove)
      ? targetPgToRemove
      : (selectedPgSet[0] ?? "TBS");
    const spectators = selectedPgSet.filter((g) => g !== activeTarget);
    return auditSelectiveDeprotection({
      targetGroupsToRemove: [activeTarget],
      spectatorGroupsToRetain: spectators,
    });
  }, [selectedPgSet, targetPgToRemove]);

  const conditionSurvival: ConditionSurvivalAuditResult = useMemo(
    () =>
      auditConditionSurvival({
        condition: survivalConditionId,
        presentGroups: selectedPgSet,
      }),
    [survivalConditionId, selectedPgSet],
  );

  const pairwiseOrthogonality: PairwiseOrthogonalityResult | null = useMemo(() => {
    if (pairGroupA === pairGroupB) return null;
    return evaluatePairwiseOrthogonality(pairGroupA, pairGroupB);
  }, [pairGroupA, pairGroupB]);

  const filteredMatrixGroups = useMemo(() => {
    if (matrixClassFilter === "all") return PROTECTING_GROUPS;
    if (matrixClassFilter === "selected") {
      return PROTECTING_GROUPS.filter((g) => selectedPgSet.includes(g.id));
    }
    return PROTECTING_GROUPS.filter((g) => g.functionalGroupClass === matrixClassFilter);
  }, [matrixClassFilter, selectedPgSet]);

  // ==================== TAB 4: 25-BUFFER RECIPE & 96-WELL HTS PLANNER ====================
  const startBufHts =
    BUFFER_HTS_PRESETS.find((p) => p.id === initialBufferHtsPresetId) ?? BUFFER_HTS_PRESETS[0]!;
  const [activeBufHtsPresetId, setActiveBufHtsPresetId] = useState<string>(startBufHts.id);
  const [bufferId, setBufferId] = useState<string>(startBufHts.bufferId);
  const [targetPh, setTargetPh] = useState<number>(startBufHts.targetPh);
  const [bufferConcMm, setBufferConcMm] = useState<number>(startBufHts.totalConcentrationMm);
  const [bufferFinalVolMl, setBufferFinalVolMl] = useState<number>(startBufHts.finalVolumeMl);
  const [bufferTempC, setBufferTempC] = useState<number>(startBufHts.temperatureC);
  const [ionicStrengthModel, setIonicStrengthModel] = useState<IonicStrengthModel>(
    startBufHts.ionicStrengthModel,
  );
  const [includePbsSalts, setIncludePbsSalts] = useState<boolean>(startBufHts.includePbsSalts);
  const [excludePrimaryAmines, setExcludePrimaryAmines] = useState<boolean>(false);

  const [labwareFormat, setLabwareFormat] = useState<LabwareFormat>(startBufHts.labwareFormat);
  const [dilutionScheme, setDilutionScheme] = useState<DilutionScheme>(startBufHts.scheme);
  const [customDilutionFactor, setCustomDilutionFactor] = useState<number>(3.0);
  const [numPoints, setNumPoints] = useState<number>(startBufHts.numPoints);
  const [replicates, setReplicates] = useState<number>(startBufHts.replicates);
  const [targetWellVolumeUl, setTargetWellVolumeUl] = useState<number>(
    startBufHts.targetWellVolumeUl,
  );
  const [deadVolumeOveragePct, setDeadVolumeOveragePct] = useState<number>(
    startBufHts.deadVolumeOveragePct,
  );
  const [assayDilutionFactor, setAssayDilutionFactor] = useState<number>(
    startBufHts.assayDilutionFactor,
  );
  const [maxDmsoPercentVv, setMaxDmsoPercentVv] = useState<number>(startBufHts.maxDmsoPercentVv);
  const [includeVehicleControl, setIncludeVehicleControl] = useState<boolean>(
    startBufHts.includeVehicleControl,
  );
  const [normalizeDmso, setNormalizeDmso] = useState<boolean>(startBufHts.normalizeDmso);
  const [compoundId, setCompoundId] = useState<string>(startBufHts.compoundId);
  const [stockConcentrationMm, setStockConcentrationMm] = useState<number>(
    startBufHts.stockConcentrationMm,
  );
  const [topConcentrationUm, setTopConcentrationUm] = useState<number>(
    startBufHts.topConcentrationUm,
  );
  const [compoundMw, setCompoundMw] = useState<number>(startBufHts.molecularWeightGPerMol);
  const [compoundPurityPct, setCompoundPurityPct] = useState<number>(startBufHts.purityPercent);
  const [desiredStockVialUl, setDesiredStockVialUl] = useState<number>(
    startBufHts.desiredStockVialUl,
  );

  const applyBufHtsPreset = (preset: BufferHtsPresetSpec): void => {
    setActiveBufHtsPresetId(preset.id);
    setBufferId(preset.bufferId);
    setTargetPh(preset.targetPh);
    setBufferConcMm(preset.totalConcentrationMm);
    setBufferFinalVolMl(preset.finalVolumeMl);
    setBufferTempC(preset.temperatureC);
    setIonicStrengthModel(preset.ionicStrengthModel);
    setIncludePbsSalts(preset.includePbsSalts);
    setLabwareFormat(preset.labwareFormat);
    setDilutionScheme(preset.scheme);
    setNumPoints(preset.numPoints);
    setReplicates(preset.replicates);
    setTargetWellVolumeUl(preset.targetWellVolumeUl);
    setDeadVolumeOveragePct(preset.deadVolumeOveragePct);
    setAssayDilutionFactor(preset.assayDilutionFactor);
    setMaxDmsoPercentVv(preset.maxDmsoPercentVv);
    setIncludeVehicleControl(preset.includeVehicleControl);
    setNormalizeDmso(preset.normalizeDmso);
    setCompoundId(preset.compoundId);
    setStockConcentrationMm(preset.stockConcentrationMm);
    setTopConcentrationUm(preset.topConcentrationUm);
    setCompoundMw(preset.molecularWeightGPerMol);
    setCompoundPurityPct(preset.purityPercent);
    setDesiredStockVialUl(preset.desiredStockVialUl);
  };

  const bufferRecipeCalc = useMemo((): {
    readonly recipe: BufferBenchRecipe | null;
    readonly recommendations: ReadonlyArray<BufferRecommendation>;
    readonly error: string | null;
  } => {
    try {
      const safePh = Math.max(0, Math.min(14, Number.isFinite(targetPh) ? targetPh : 7.4));
      const safeTemp = Math.max(
        -5,
        Math.min(100, Number.isFinite(bufferTempC) ? bufferTempC : 25),
      );
      const safeConcM =
        Math.max(0.1, Number.isFinite(bufferConcMm) ? bufferConcMm : 50) / 1000;
      const safeVolMl = Math.max(1, Number.isFinite(bufferFinalVolMl) ? bufferFinalVolMl : 500);

      const recipe = prepareBufferRecipe({
        bufferId,
        targetPh: safePh,
        totalConcentrationM: safeConcM,
        finalVolumeMl: safeVolMl,
        temperatureC: safeTemp,
        ionicStrengthModel,
        includePbsSalts,
      });

      const recommendations = recommendBuffersForPh(safePh, {
        temperatureC: safeTemp,
        ionicStrengthM: recipe.ionicStrengthM,
        totalConcentrationM: safeConcM,
        ionicStrengthModel,
        excludePrimaryAmines,
      }).slice(0, 4);

      return { recipe, recommendations, error: null };
    } catch (err) {
      return {
        recipe: null,
        recommendations: [],
        error: err instanceof Error ? err.message : "缓冲液配方参数超出范围",
      };
    }
  }, [
    bufferId,
    targetPh,
    bufferConcMm,
    bufferFinalVolMl,
    bufferTempC,
    ionicStrengthModel,
    includePbsSalts,
    excludePrimaryAmines,
  ]);

  const bufferSpeciationSvgUri = useMemo(() => {
    if (!bufferRecipeCalc.recipe) return null;
    return toSvgDataUri(buildBufferSpeciationSvg(bufferRecipeCalc.recipe));
  }, [bufferRecipeCalc.recipe]);

  const htsPlanCalc = useMemo((): {
    readonly plan: HtsSerialDilutionPlan | null;
    readonly dmsoAudit: DmsoToleranceAudit | null;
    readonly stockPrep: MasterStockPrepResult | null;
    readonly error: string | null;
  } => {
    try {
      const safeStockMm = Math.max(
        0.01,
        Number.isFinite(stockConcentrationMm) ? stockConcentrationMm : 10,
      );
      const stockUm = safeStockMm * 1000;
      const safeAssayDf = Math.max(
        1,
        Number.isFinite(assayDilutionFactor) ? assayDilutionFactor : 1,
      );
      const safeTopUm = Math.max(
        0.001,
        Number.isFinite(topConcentrationUm) ? topConcentrationUm : 100,
      );
      const safeMaxDmso = Math.max(
        0,
        Number.isFinite(maxDmsoPercentVv) ? maxDmsoPercentVv : 1.0,
      );
      const safeMw = Math.max(10, Number.isFinite(compoundMw) ? compoundMw : 400);
      const safePurity = Math.max(
        1,
        Math.min(100, Number.isFinite(compoundPurityPct) ? compoundPurityPct : 98),
      );
      const safeVialUl = Math.max(
        10,
        Number.isFinite(desiredStockVialUl) ? desiredStockVialUl : 500,
      );

      const stockPrep = planMasterStockPreparation({
        molecularWeightGPerMol: safeMw,
        targetStockConcentrationMm: safeStockMm,
        purityPercent: safePurity,
        desiredVolumeUl: safeVialUl,
      });

      const dmsoAudit = evaluateDmsoTolerance({
        stockConcentrationUm: stockUm,
        topAssayConcentrationUm: safeTopUm,
        stockDmsoPercentVv: 100,
        assayDilutionFactor: safeAssayDf,
        maxDmsoPercentVv: safeMaxDmso,
      });

      const maxCols = labwareFormat === "96-well" ? 12 : 6;
      const maxRows = labwareFormat === "96-well" ? 8 : 4;
      const maxPtsAllowed = Math.max(1, maxCols - (includeVehicleControl ? 1 : 0));
      const safeNumPoints = Math.max(
        1,
        Math.min(maxPtsAllowed, Math.round(Number.isFinite(numPoints) ? numPoints : 8)),
      );
      const safeReps = Math.max(
        1,
        Math.min(maxRows, Math.round(Number.isFinite(replicates) ? replicates : 1)),
      );

      const plan = planHtsSerialDilution({
        labwareFormat,
        scheme: dilutionScheme,
        ...(dilutionScheme === "custom-geometric"
          ? {
              customDilutionFactor: Math.max(
                1.1,
                Number.isFinite(customDilutionFactor) ? customDilutionFactor : 3,
              ),
            }
          : {}),
        numPoints: safeNumPoints,
        replicates: safeReps,
        targetWellVolumeUl: Math.max(
          5,
          Number.isFinite(targetWellVolumeUl) ? targetWellVolumeUl : 100,
        ),
        deadVolumeOveragePct: Math.max(
          0,
          Number.isFinite(deadVolumeOveragePct) ? deadVolumeOveragePct : 10,
        ),
        includeVehicleControl,
        normalizeDmso,
        maxDmsoPercentVv: safeMaxDmso,
        assayDilutionFactor: safeAssayDf,
        compoundId: compoundId.trim() || "CMPD-01",
        stockConcentrationUm: stockUm,
        topConcentrationUm: safeTopUm,
        stockDmsoPercentVv: 100,
        molecularWeightGPerMol: safeMw,
        purityPercent: safePurity,
      });

      return { plan, dmsoAudit, stockPrep, error: null };
    } catch (err) {
      return {
        plan: null,
        dmsoAudit: null,
        stockPrep: null,
        error: err instanceof Error ? err.message : "梯度稀释参数冲突，请提高母液浓度或降低最高测试浓度",
      };
    }
  }, [
    labwareFormat,
    dilutionScheme,
    customDilutionFactor,
    numPoints,
    replicates,
    targetWellVolumeUl,
    deadVolumeOveragePct,
    includeVehicleControl,
    normalizeDmso,
    maxDmsoPercentVv,
    assayDilutionFactor,
    compoundId,
    stockConcentrationMm,
    topConcentrationUm,
    compoundMw,
    compoundPurityPct,
    desiredStockVialUl,
  ]);

  const htsPlateSvgUri = useMemo(() => {
    if (!htsPlanCalc.plan) return null;
    return toSvgDataUri(buildHtsPlateSvg(htsPlanCalc.plan));
  }, [htsPlanCalc.plan]);

  const ghsSevStyle = SEVERITY_COLORS[ghsReport.overallSeverity];
  const schlenkRisk = schlenkTraceCalc.result?.riskLevel ?? "negligible";
  const schlenkBadge = POISON_RISK_STYLE[schlenkRisk];

  const SUB_TAB_DEFS: ReadonlyArray<{
    readonly id: SafetyQuenchSubTab;
    readonly shortNumber: string;
    readonly label: string;
  }> = [
    {
      id: "ghs-quench",
      shortNumber: "1",
      label: "EPA/Bretherick 相容性与安全淬灭 SOP",
    },
    {
      id: "schlenk-airfree",
      shortNumber: "2",
      label: "无水无氧 Schlenk 微量 H₂O/O₂ 与排空置换",
    },
    {
      id: "greene-orthogonality",
      shortNumber: "3",
      label: "Greene 28-保护基正交矩阵与脱保护规划",
    },
    {
      id: "buffer-hts",
      shortNumber: "4",
      label: "25-缓冲液配方 (pH/T/I) 与 96孔梯度稀释/DMSO",
    },
  ];

  return (
    <section
      className="design-card"
      data-testid="safety-quench-schlenk-panel"
      style={LIQUID_GLASS_PANEL_STYLE}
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
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <h3
              style={{
                margin: 0,
                fontSize: 14.5,
                fontWeight: 700,
                color: "#0f172a",
                letterSpacing: "-0.01em",
              }}
            >
              实验前安全审计、无水无氧 Schlenk 与试剂配制工作台
            </h3>
            <span
              data-testid="header-ghs-severity-pill"
              style={{
                padding: "2px 9px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                color: ghsSevStyle.fg,
                background: ghsSevStyle.bg,
                border: `1px solid ${ghsSevStyle.border}`,
              }}
            >
              GHS: {ghsReport.overallSeverity}
            </span>
            {schlenkTraceCalc.result && (
              <span
                data-testid="header-schlenk-poison-pill"
                style={{
                  padding: "2px 9px",
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 650,
                  color: schlenkBadge.fg,
                  background: schlenkBadge.bg,
                  border: `1px solid ${schlenkBadge.border}`,
                }}
              >
                催化失活 {schlenkTraceCalc.result.percentCatalystPoisoned.toFixed(1)}%
              </span>
            )}
            <span
              data-testid="header-greene-feasible-pill"
              style={{
                padding: "2px 9px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 650,
                color: sequencePlan.feasible ? "#1d4ed8" : "#b45309",
                background: sequencePlan.feasible
                  ? "rgba(37, 99, 235, 0.11)"
                  : "rgba(217, 119, 6, 0.13)",
                border: sequencePlan.feasible
                  ? "1px solid rgba(37, 99, 235, 0.30)"
                  : "1px solid rgba(217, 119, 6, 0.35)",
              }}
            >
              Greene {selectedPgSet.length}-PG {sequencePlan.feasible ? "正交可行" : "需调序"}
            </span>
          </div>
          <span style={{ fontSize: 11.5, color: "#475569" }}>
            EPA-600 / Bretherick 18组反应相容性与淬灭 SOP · Karl Fischer H₂O/O₂ 计量失活 · Greene 28×12 正交脱保护 · Davies 离子强度缓冲液与 96孔 DMSO 耐受审计
          </span>
        </div>

        <button
          type="button"
          className="design-btn design-btn-soft"
          data-testid="safety-workbench-collapse-btn"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((prev) => !prev)}
          style={{
            border: "1px solid rgba(37,99,235,0.26)",
            background: "rgba(37,99,235,0.08)",
            color: "#1d4ed8",
            fontWeight: 650,
          }}
        >
          {collapsed ? "展开工作台" : "收起工作台"}
        </button>
      </div>

      {!collapsed && (
        <>
          {/* 4 Sub-Tab Liquid Glass Pill Selector */}
          <div
            role="tablist"
            aria-label="Pre-Experiment Safety, Schlenk & Reagent Prep Sub-Tabs"
            data-testid="safety-workbench-subtabs"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 7,
              padding: "5px",
              borderRadius: 12,
              background: "rgba(37, 99, 235, 0.06)",
              border: "1px solid rgba(37, 99, 235, 0.14)",
            }}
          >
            {SUB_TAB_DEFS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`safety-subtab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    flex: "1 1 200px",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    padding: "7px 11px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37, 99, 235, 0.42)"
                      : "1px solid transparent",
                    background: isActive
                      ? "linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%)"
                      : "rgba(255, 255, 255, 0.72)",
                    color: isActive ? "#ffffff" : "#1e3a8a",
                    fontSize: 12,
                    fontWeight: isActive ? 680 : 580,
                    cursor: "pointer",
                    boxShadow: isActive ? "0 3px 10px rgba(37, 99, 235, 0.24)" : "none",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 18,
                      height: 18,
                      borderRadius: 999,
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: isActive ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.12)",
                      color: isActive ? "#ffffff" : "#1d4ed8",
                    }}
                  >
                    {tab.shortNumber}
                  </span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* ==================== SUB-TAB 1 CONTENT ==================== */}
          {activeTab === "ghs-quench" && (
            <div
              data-testid="subtab-panel-ghs-quench"
              style={{ display: "flex", flexDirection: "column", gap: 11 }}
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
                  <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                    一键高危湿实验相容性 / 淬灭审计场景预设 ({REACTIVE_HAZARD_GROUPS.length} EPA/NOAA 反应活性组)
                  </span>
                  <span style={{ fontSize: 11, color: "#64748b" }}>
                    点击预设或自由增删反应体系与废液组分
                  </span>
                </div>
                <div className="design-preset-bar">
                  {GHS_SAFETY_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="design-preset-chip"
                      data-active={activeGhsPresetId === preset.id}
                      data-testid={`ghs-preset-${preset.id}`}
                      onClick={() => applyGhsPreset(preset)}
                    >
                      <span>{preset.label}</span>
                      <span
                        style={{
                          padding: "1px 6px",
                          borderRadius: 999,
                          fontSize: 10,
                          background: "rgba(37,99,235,0.10)",
                          color: "#1d4ed8",
                        }}
                      >
                        {preset.tag}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Add / Remove Reagents */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: 8,
                    alignItems: "end",
                  }}
                >
                  <label style={LABEL_STYLE}>
                    <span>标准高危试剂库快速添加</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <select
                        aria-label="选择标准试剂"
                        style={INPUT_STYLE}
                        value={selectedQuickReagent}
                        onChange={(e) => setSelectedQuickReagent(e.target.value)}
                      >
                        {QUICK_REAGENT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="design-btn design-btn-soft"
                        onClick={() => addReagentToAudit(selectedQuickReagent)}
                      >
                        + 加入
                      </button>
                    </div>
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>自定义试剂名 / 分子式输入</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        type="text"
                        placeholder="例如: t-BuLi, TMSN3, (COCl)2, iPr2O..."
                        style={INPUT_STYLE}
                        value={customReagentText}
                        onChange={(e) => setCustomReagentText(e.target.value)}
                      />
                      <button
                        type="button"
                        className="design-btn"
                        onClick={() => {
                          addReagentToAudit(customReagentText);
                          setCustomReagentText("");
                        }}
                      >
                        添加
                      </button>
                    </div>
                  </label>
                </div>

                {/* Active Reagent Chips */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ghsReport.reagents.map((reg, idx) => (
                    <span
                      key={`${reg.reagentKey}-${idx}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "3px 10px",
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: 620,
                        background:
                          selectedQuenchReagent.toLowerCase() === reg.input.toLowerCase()
                            ? "rgba(37, 99, 235, 0.16)"
                            : "#f8fafc",
                        border: "1px solid rgba(37, 99, 235, 0.28)",
                        color: "#0f172a",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedQuenchReagent(reg.input)}
                        style={{
                          border: "none",
                          background: "transparent",
                          padding: 0,
                          color: "inherit",
                          fontWeight: 650,
                          cursor: "pointer",
                          fontSize: 11.5,
                        }}
                        title="点击查看该试剂专属安全淬灭 SOP"
                      >
                        {reg.formulaOrAbbrev} ({reg.primaryGroup.replace(/_/g, " ").toLowerCase()})
                      </button>
                      {reg.ghsHazardStatements.length > 0 && (
                        <span style={{ fontSize: 10, color: "#1d4ed8" }}>
                          [{reg.ghsHazardStatements.slice(0, 2).join(",")}]
                        </span>
                      )}
                      {reagentList.length > 1 && (
                        <button
                          type="button"
                          aria-label={`移除 ${reg.formulaOrAbbrev}`}
                          onClick={() => removeReagentFromAudit(idx)}
                          style={{
                            border: "none",
                            background: "transparent",
                            color: "#dc2626",
                            fontWeight: 700,
                            cursor: "pointer",
                            padding: "0 2px",
                          }}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              {/* KPI Summary Row */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: 8,
                }}
              >
                <div style={KPI_CARD_STYLE} data-testid="ghs-kpi-severity">
                  <span style={{ fontSize: 11, color: "#64748b" }}>体系综合风险等级</span>
                  <strong style={{ fontSize: 14, color: ghsSevStyle.fg }}>
                    {ghsSevStyle.label}
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    {ghsReport.isSafeToMix ? "无二元剧烈不相容冲突" : "检测到不相容配伍或失控风险"}
                  </span>
                </div>
                <div style={KPI_CARD_STYLE} data-testid="ghs-kpi-pairs">
                  <span style={{ fontSize: 11, color: "#64748b" }}>二元配伍冲突对数</span>
                  <strong style={{ fontSize: 14, color: "#1e3a8a" }}>
                    {ghsReport.pairwiseFlags.length} / {ghsReport.allPairwiseEvaluations.length} 对告警
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    对称扫描 N(N-1)/2 组主/副反应活性族
                  </span>
                </div>
                <div style={KPI_CARD_STYLE} data-testid="ghs-kpi-peroxides">
                  <span style={{ fontSize: 11, color: "#64748b" }}>过氧化物生成醚类审计</span>
                  <strong
                    style={{
                      fontSize: 14,
                      color: ghsReport.peroxideWarnings.length > 0 ? "#b45309" : "#15803d",
                    }}
                  >
                    {ghsReport.peroxideWarnings.length} 项过氧预警
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    旋蒸/蒸馏前须检测过氧化物 &lt; 20 ppm
                  </span>
                </div>
                <div style={KPI_CARD_STYLE} data-testid="ghs-kpi-waste">
                  <span style={{ fontSize: 11, color: "#64748b" }}>废液桶分流违规项</span>
                  <strong
                    style={{
                      fontSize: 14,
                      color:
                        ghsReport.wasteSegregationWarnings.length > 0 ? "#b91c1c" : "#15803d",
                    }}
                  >
                    {ghsReport.wasteSegregationWarnings.length} 项分流提示
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    卤代/非卤代/氧化酸/碱性叠氮独立收集
                  </span>
                </div>
              </div>

              {/* Matrix SVG + Pairwise Hazard Flags */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 10,
                  alignItems: "start",
                }}
              >
                <div style={SUB_CARD_STYLE}>
                  <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                    N×N 对称化学不相容性热力矩阵 (含热失控起始温度 T_onset)
                  </span>
                  <img
                    alt="EPA Bretherick GHS Binary Incompatibility Matrix"
                    data-testid="ghs-incompatibility-matrix-img"
                    src={ghsMatrixSvgUri}
                    style={{
                      width: "100%",
                      maxWidth: 480,
                      height: "auto",
                      borderRadius: 10,
                      border: "1px solid rgba(37,99,235,0.14)",
                    }}
                  />
                </div>

                <div style={SUB_CARD_STYLE} data-testid="ghs-pairwise-flags-list">
                  <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                    Bretherick / EPA 高后果不相容机理与工程控制清单
                  </span>
                  {ghsReport.pairwiseFlags.length === 0 ? (
                    <div
                      style={{
                        padding: "10px 12px",
                        borderRadius: 9,
                        background: "rgba(22, 163, 74, 0.09)",
                        color: "#166534",
                        fontSize: 12,
                      }}
                    >
                      当前所选组分间未触发二元反应活性冲突，请常规佩戴护目镜并在通风橱内操作。
                    </div>
                  ) : (
                    ghsReport.pairwiseFlags.map((ev: BinaryIncompatibilityEvaluation, i: number) => {
                      const sev = SEVERITY_COLORS[ev.severity];
                      return (
                        <div
                          key={`${ev.reagentA.reagentKey}-${ev.reagentB.reagentKey}-${i}`}
                          style={{
                            padding: "9px 11px",
                            borderRadius: 9,
                            background: sev.bg,
                            border: `1px solid ${sev.border}`,
                            display: "flex",
                            flexDirection: "column",
                            gap: 4,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 6,
                            }}
                          >
                            <strong style={{ fontSize: 12.5, color: sev.fg }}>
                              {ev.reagentA.formulaOrAbbrev} × {ev.reagentB.formulaOrAbbrev} ·{" "}
                              {ev.severity}
                              {ev.onsetTemperatureC !== undefined
                                ? ` (失控起始 T_onset ≈ ${ev.onsetTemperatureC} °C)`
                                : ""}
                            </strong>
                            <span style={{ fontSize: 10.5, color: "#475569" }}>
                              {ev.consequences.join(" / ")}
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: "#1e293b", lineHeight: 1.45 }}>
                            {ev.mechanismSummary}
                          </div>
                          {ev.hazardousProducts.length > 0 && (
                            <div style={{ fontSize: 11, color: "#7f1d1d", fontWeight: 600 }}>
                              高危产物: {ev.hazardousProducts.join(" · ")}
                            </div>
                          )}
                          {ev.safeAlternativesOrMitigation[0] && (
                            <div style={{ fontSize: 11, color: "#1e3a8a" }}>
                              替代/缓解方案: {ev.safeAlternativesOrMitigation[0]}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Peroxide & Waste Segregation Warnings */}
              {(ghsReport.peroxideWarnings.length > 0 ||
                ghsReport.wasteSegregationWarnings.length > 0) && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                    gap: 10,
                  }}
                >
                  {ghsReport.peroxideWarnings.length > 0 && (
                    <div
                      style={{
                        ...SUB_CARD_STYLE,
                        borderColor: "rgba(217, 119, 6, 0.38)",
                        background: "rgba(254, 243, 199, 0.42)",
                      }}
                      data-testid="ghs-peroxide-warnings"
                    >
                      <strong style={{ fontSize: 12, color: "#92400e" }}>
                        过氧醚类储存期限与浓缩前 FeSO₄ / KI 强制排查
                      </strong>
                      {ghsReport.peroxideWarnings.map((pw) => (
                        <div
                          key={pw.reagent.reagentKey}
                          style={{ fontSize: 11.5, color: "#78350f", lineHeight: 1.45 }}
                        >
                          <strong>
                            {pw.reagent.formulaOrAbbrev} ({pw.peroxideClass})
                          </strong>
                          : 开封最长储存 {pw.maxOpenedStorageMonths} 个月，蒸馏安全阈值 &lt;{" "}
                          {pw.safeDistillationThresholdPpm} ppm。{pw.testAndQuenchProtocol}
                        </div>
                      ))}
                    </div>
                  )}

                  {ghsReport.wasteSegregationWarnings.length > 0 && (
                    <div
                      style={{
                        ...SUB_CARD_STYLE,
                        borderColor: "rgba(220, 38, 38, 0.38)",
                        background: "rgba(254, 226, 226, 0.40)",
                      }}
                      data-testid="ghs-waste-warnings"
                    >
                      <strong style={{ fontSize: 12, color: "#991b1b" }}>
                        EHS 废液分流与严禁混装警告
                      </strong>
                      {ghsReport.wasteSegregationWarnings.map((msg, idx) => (
                        <div
                          key={idx}
                          style={{ fontSize: 11.5, color: "#7f1d1d", lineHeight: 1.45 }}
                        >
                          • {msg}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Deterministic Safe Quench SOP Card */}
              <div style={SUB_CARD_STYLE} data-testid="ghs-safe-quench-sop">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e3a8a" }}>
                    试剂专属确定性安全淬灭与废液归类 SOP · {focusedQuenchSop.reagentName} (
                    {focusedQuenchSop.formulaOrAbbrev})
                  </span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {ghsReport.quenchProcedures.map((qp) => (
                      <button
                        key={qp.reagentName}
                        type="button"
                        className="design-preset-chip"
                        data-active={focusedQuenchSop.reagentName === qp.reagentName}
                        onClick={() => setSelectedQuenchReagent(qp.formulaOrAbbrev)}
                        style={{ padding: "2px 9px", fontSize: 11 }}
                      >
                        {qp.formulaOrAbbrev} SOP
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 8,
                    fontSize: 11.5,
                    color: "#334155",
                  }}
                >
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: 6,
                      background: "rgba(37,99,235,0.10)",
                      color: "#1d4ed8",
                      fontWeight: 620,
                    }}
                  >
                    温控窗口: {focusedQuenchSop.recommendedTemperatureC}
                  </span>
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: 6,
                      background: focusedQuenchSop.inertAtmosphereRequired
                        ? "rgba(217,119,6,0.13)"
                        : "rgba(22,163,74,0.12)",
                      color: focusedQuenchSop.inertAtmosphereRequired ? "#b45309" : "#15803d",
                      fontWeight: 620,
                    }}
                  >
                    {focusedQuenchSop.inertAtmosphereRequired
                      ? "必须 N₂ / Ar 惰性气体保护"
                      : "通风橱常压操作"}
                  </span>
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: 6,
                      background: "#f1f5f9",
                      color: "#0f172a",
                      fontWeight: 620,
                    }}
                  >
                    目标废液流: {focusedQuenchSop.wasteStreamCategory}
                  </span>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                    gap: 10,
                  }}
                >
                  <div>
                    <div
                      style={{ fontSize: 11.5, fontWeight: 680, color: "#15803d", marginBottom: 4 }}
                    >
                      递进淬灭试剂加料顺序
                    </div>
                    <ol
                      style={{
                        margin: 0,
                        paddingLeft: 18,
                        fontSize: 11.5,
                        color: "#1e293b",
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                      }}
                    >
                      {focusedQuenchSop.quenchReagentSequence.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  </div>

                  <div>
                    <div
                      style={{ fontSize: 11.5, fontWeight: 680, color: "#b91c1c", marginBottom: 4 }}
                    >
                      严禁使用的淬灭剂 / 违禁操作
                    </div>
                    <ul
                      style={{
                        margin: 0,
                        paddingLeft: 18,
                        fontSize: 11.5,
                        color: "#991b1b",
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                      }}
                    >
                      {focusedQuenchSop.forbiddenQuenchAgents.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "rgba(37, 99, 235, 0.05)",
                    fontSize: 11.5,
                    color: "#1e293b",
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                  }}
                >
                  <strong>标准分步操作规程 & 尾气洗涤:</strong>
                  {focusedQuenchSop.stepByStepProtocol.map((line, i) => (
                    <span key={i}>
                      {i + 1}. {line}
                    </span>
                  ))}
                  <span style={{ color: "#1d4ed8", fontWeight: 600 }}>
                    气体演化控制: {focusedQuenchSop.gasEvolutionAndScrubber}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* ==================== SUB-TAB 2 CONTENT ==================== */}
          {activeTab === "schlenk-airfree" && (
            <div
              data-testid="subtab-panel-schlenk-airfree"
              style={{ display: "flex", flexDirection: "column", gap: 11 }}
            >
              {/* Wet-Lab Schlenk Presets */}
              <div style={SUB_CARD_STYLE}>
                <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                  无水无氧催化 / 有机金属体系微量 H₂O (Karl Fischer) 与顶空 O₂ 预设
                </span>
                <div className="design-preset-bar">
                  {SCHLENK_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="design-preset-chip"
                      data-active={activeSchlenkPresetId === preset.id}
                      data-testid={`schlenk-preset-${preset.id}`}
                      onClick={() => applySchlenkPreset(preset)}
                    >
                      <span>{preset.label}</span>
                      <span
                        style={{
                          padding: "1px 6px",
                          borderRadius: 999,
                          fontSize: 10,
                          background: "rgba(37,99,235,0.10)",
                          color: "#1d4ed8",
                        }}
                      >
                        {preset.tag}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Trace H2O / O2 Numeric & Select Inputs */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label style={LABEL_STYLE}>
                    <span>反应溶剂 (含密度与筛型规则)</span>
                    <select
                      aria-label="Schlenk 溶剂"
                      style={INPUT_STYLE}
                      value={solventPreset}
                      onChange={(e) => {
                        setSolventPreset(e.target.value as SchlenkSolventKey);
                        setActiveSchlenkPresetId("custom");
                      }}
                    >
                      {(Object.keys(SCHLENK_SOLVENT_PRESETS) as SchlenkSolventKey[]).map((key) => {
                        const sp = SCHLENK_SOLVENT_PRESETS[key];
                        return (
                          <option key={key} value={key}>
                            {sp.name} ({sp.recommendedSieveType} MS)
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>催化剂水氧敏感化学计量类别</span>
                    <select
                      aria-label="敏感类别"
                      style={INPUT_STYLE}
                      value={catalystClass}
                      onChange={(e) => {
                        setCatalystClass(e.target.value as CatalystSensitivityClass);
                        setActiveSchlenkPresetId("custom");
                      }}
                    >
                      {CATALYST_CLASS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>底物规模 (mmol)</span>
                    <input
                      type="number"
                      step="0.05"
                      min="0.01"
                      style={INPUT_STYLE}
                      value={substrateMmol}
                      onChange={(e) => setSubstrateMmol(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>催化剂用量 (mol%)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.01"
                      style={INPUT_STYLE}
                      value={catalystLoadingMolPercent}
                      onChange={(e) => setCatalystLoadingMolPercent(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>溶剂体积 V_solv (mL)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      style={INPUT_STYLE}
                      value={solventVolumeMl}
                      onChange={(e) => setSolventVolumeMl(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>Schlenk 瓶总容积 V_flask (mL)</span>
                    <input
                      type="number"
                      step="1"
                      min="0.5"
                      style={INPUT_STYLE}
                      value={flaskVolumeMl}
                      onChange={(e) => setFlaskVolumeMl(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>Karl Fischer 水分 (ppm w/w)</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      style={INPUT_STYLE}
                      value={karlFischerWaterPpm}
                      onChange={(e) => setKarlFischerWaterPpm(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>顶空 O₂ 浓度 (ppmv)</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      style={INPUT_STYLE}
                      value={headspaceO2Ppm}
                      onChange={(e) => setHeadspaceO2Ppm(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>溶解氧浓度 (mM, 未脱气~2.0)</span>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      style={INPUT_STYLE}
                      value={dissolvedO2Mm}
                      onChange={(e) => setDissolvedO2Mm(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>分子筛除水目标 (ppm KF)</span>
                    <input
                      type="number"
                      step="1"
                      min="0.5"
                      style={INPUT_STYLE}
                      value={targetWaterPpm}
                      onChange={(e) => setTargetWaterPpm(Number(e.target.value))}
                    />
                  </label>
                </div>
              </div>

              {/* Evacuate-Backfill Manifold Cycle Controls */}
              <div style={SUB_CARD_STYLE} data-testid="schlenk-evacuate-backfill-card">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                    Schlenk 双排管抽真空-充惰性气体置换残余 O₂ 衰减计算器 (C_k = r·C_(k-1) + (1-r)·C_inert)
                  </span>
                  {schlenkCycleCalc.result && (
                    <button
                      type="button"
                      className="design-btn design-btn-soft"
                      data-testid="sync-backfill-o2-btn"
                      onClick={() =>
                        setHeadspaceO2Ppm(Number(schlenkCycleCalc.result!.finalO2Ppm.toFixed(3)))
                      }
                    >
                      将置换后 O₂ ({schlenkCycleCalc.result.finalO2Ppm.toFixed(2)} ppm) 同步至顶空
                    </button>
                  )}
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label style={LABEL_STYLE}>
                    <span>初始 O₂ (ppmv, 空气 209500)</span>
                    <input
                      type="number"
                      step="100"
                      min="0"
                      style={INPUT_STYLE}
                      value={initialO2Ppm}
                      onChange={(e) => setInitialO2Ppm(Number(e.target.value))}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>油泵真空度 P_vac (Torr)</span>
                    <input
                      type="number"
                      step="0.2"
                      min="0.01"
                      style={INPUT_STYLE}
                      value={vacuumPressureTorr}
                      onChange={(e) => setVacuumPressureTorr(Number(e.target.value))}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>回充惰气压力 P_back (Torr)</span>
                    <input
                      type="number"
                      step="10"
                      min="50"
                      style={INPUT_STYLE}
                      value={backfillPressureTorr}
                      onChange={(e) => setBackfillPressureTorr(Number(e.target.value))}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>N₂/Ar 气源本底 O₂ (ppmv)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      style={INPUT_STYLE}
                      value={inertGasO2Ppm}
                      onChange={(e) => setInertGasO2Ppm(Number(e.target.value))}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>抽充循环次数 N (0..15)</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="15"
                      style={INPUT_STYLE}
                      value={evacCycles}
                      onChange={(e) => setEvacCycles(Number(e.target.value))}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>目标顶空 O₂ 上限 (ppmv)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      style={INPUT_STYLE}
                      value={targetO2Ppm}
                      onChange={(e) => setTargetO2Ppm(Number(e.target.value))}
                    />
                  </label>
                </div>
              </div>

              {(schlenkTraceCalc.error || schlenkCycleCalc.error) && (
                <div
                  style={{
                    padding: "9px 12px",
                    borderRadius: 9,
                    background: "rgba(220,38,38,0.12)",
                    color: "#991b1b",
                    fontSize: 12,
                  }}
                >
                  {schlenkTraceCalc.error ?? schlenkCycleCalc.error}
                </div>
              )}

              {schlenkTraceCalc.result && schlenkCycleCalc.result && (
                <>
                  {/* KPI Summary Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <div style={KPI_CARD_STYLE} data-testid="schlenk-kpi-poisoned">
                      <span style={{ fontSize: 11, color: "#64748b" }}>活性催化剂中毒损失率</span>
                      <strong style={{ fontSize: 15, color: schlenkBadge.fg }}>
                        {schlenkTraceCalc.result.percentCatalystPoisoned.toFixed(1)}% ·{" "}
                        {schlenkTraceCalc.result.riskLevel.toUpperCase()}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        主导毒物: {schlenkTraceCalc.result.dominantPoisonSource} (H₂O{" "}
                        {schlenkTraceCalc.result.waterUmol.toFixed(2)} μmol / O₂{" "}
                        {schlenkTraceCalc.result.totalO2Umol.toFixed(2)} μmol)
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="schlenk-kpi-surviving">
                      <span style={{ fontSize: 11, color: "#64748b" }}>存活催化剂 & 补偿投料</span>
                      <strong style={{ fontSize: 15, color: "#1e3a8a" }}>
                        {schlenkTraceCalc.result.effectiveRemainingCatalystMolPercent.toFixed(3)} mol% (
                        {schlenkTraceCalc.result.remainingActiveCatalystUmol.toFixed(2)} μmol)
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        若不除水需补偿至{" "}
                        {schlenkTraceCalc.result.compensatingCatalystLoadingMolPercent.toFixed(2)} mol%
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="schlenk-kpi-sieves">
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Williams-Lawton 活化分子筛推荐
                      </span>
                      <strong style={{ fontSize: 15, color: "#15803d" }}>
                        {schlenkTraceCalc.result.sieveRecommendation.dryingRequired
                          ? `${schlenkTraceCalc.result.sieveRecommendation.recommendedSieveMassG.toFixed(2)} g (${schlenkTraceCalc.result.sieveRecommendation.recommendedSieveType} MS)`
                          : `无需预除水 (<= ${schlenkTraceCalc.result.sieveRecommendation.targetWaterPpm} ppm)`}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        除水后预计失活降至{" "}
                        {schlenkTraceCalc.result.sieveRecommendation.projectedPercentCatalystPoisonedAfterDrying.toFixed(
                          1,
                        )}
                        %
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="schlenk-kpi-backfill">
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        {schlenkCycleCalc.result.cycles} 次抽真空-充氮后残余 O₂
                      </span>
                      <strong
                        style={{
                          fontSize: 15,
                          color: schlenkCycleCalc.result.meetsTarget ? "#15803d" : "#b91c1c",
                        }}
                      >
                        {schlenkCycleCalc.result.finalO2Ppm.toFixed(2)} ppmv (
                        {schlenkCycleCalc.result.meetsTarget ? "达标" : "未达标"})
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        达标 (&lt;={schlenkCycleCalc.result.targetO2Ppm} ppm) 最少需{" "}
                        {schlenkCycleCalc.result.minimumCyclesForTarget !== null
                          ? `${schlenkCycleCalc.result.minimumCyclesForTarget} 次`
                          : "提升气源纯度"}
                      </span>
                    </div>
                  </div>

                  {/* SVG Attenuation Chart + Molecular Sieve SOP & Warnings */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                      gap: 10,
                      alignItems: "start",
                    }}
                  >
                    <div style={SUB_CARD_STYLE}>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                          抽充置换逐轮 O₂ 衰减曲线
                        </span>
                        <button
                          type="button"
                          className="design-btn"
                          data-testid="export-schlenk-md-btn"
                          onClick={() => {
                            const md = formatSchlenkTraceImpurityMarkdown(schlenkTraceCalc.result!);
                            if (onExportMarkdown) {
                              onExportMarkdown(md, "schlenk-impurity-audit.md");
                            } else {
                              triggerFileDownload(
                                "schlenk-impurity-audit.md",
                                md,
                                "text/markdown;charset=utf-8",
                              );
                            }
                          }}
                          style={{ minHeight: 26, padding: "2px 9px", fontSize: 11 }}
                        >
                          导出 ELN Markdown
                        </button>
                      </div>
                      {schlenkSvgUri && (
                        <img
                          alt="Schlenk Evacuate-Backfill O2 Attenuation Curve"
                          data-testid="schlenk-attenuation-img"
                          src={schlenkSvgUri}
                          style={{
                            width: "100%",
                            height: "auto",
                            borderRadius: 10,
                            border: "1px solid rgba(37,99,235,0.14)",
                          }}
                        />
                      )}
                    </div>

                    <div style={SUB_CARD_STYLE}>
                      <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                        分子筛活化规程与无水无氧工程诊断建议
                      </span>
                      <div style={{ fontSize: 11.5, color: "#1e293b", lineHeight: 1.45 }}>
                        <strong>溶剂干燥说明:</strong>{" "}
                        {schlenkTraceCalc.result.sieveRecommendation.dryingNote}
                      </div>
                      <div style={{ fontSize: 11.5, color: "#334155", lineHeight: 1.45 }}>
                        <strong>分子筛活化 SOP:</strong>{" "}
                        {schlenkTraceCalc.result.sieveRecommendation.activationProtocol}
                      </div>
                      {schlenkTraceCalc.result.warnings.length > 0 && (
                        <div
                          data-testid="schlenk-warnings-box"
                          style={{
                            padding: "8px 10px",
                            borderRadius: 8,
                            background: "rgba(217, 119, 6, 0.11)",
                            border: "1px solid rgba(217, 119, 6, 0.34)",
                            display: "flex",
                            flexDirection: "column",
                            gap: 4,
                            fontSize: 11.5,
                            color: "#92400e",
                          }}
                        >
                          {schlenkTraceCalc.result.warnings.map((w, idx) => (
                            <span key={idx}>• {w}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ==================== SUB-TAB 3 CONTENT ==================== */}
          {activeTab === "greene-orthogonality" && (
            <div
              data-testid="subtab-panel-greene-orthogonality"
              style={{ display: "flex", flexDirection: "column", gap: 11 }}
            >
              {/* Presets & 28-PG Selector */}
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
                  <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                    Greene 28-保护基 × 12-标准裂解/反应条件正交体系预设
                  </span>
                  <button
                    type="button"
                    className="design-btn"
                    data-testid="export-greene-md-btn"
                    onClick={() => {
                      const md = formatSurvivalMatrixMarkdown({ groups: selectedPgSet });
                      if (onExportMarkdown) {
                        onExportMarkdown(md, "greene-orthogonality-matrix.md");
                      } else {
                        triggerFileDownload(
                          "greene-orthogonality-matrix.md",
                          md,
                          "text/markdown;charset=utf-8",
                        );
                      }
                    }}
                    style={{ minHeight: 26, padding: "2px 10px", fontSize: 11 }}
                  >
                    导出 Greene 矩阵 Markdown
                  </button>
                </div>

                <div className="design-preset-bar">
                  {GREENE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="design-preset-chip"
                      data-active={activeGreenePresetId === preset.id}
                      data-testid={`greene-preset-${preset.id}`}
                      onClick={() => applyGreenePreset(preset)}
                    >
                      <span>{preset.label}</span>
                      <span
                        style={{
                          padding: "1px 6px",
                          borderRadius: 999,
                          fontSize: 10,
                          background: "rgba(37,99,235,0.10)",
                          color: "#1d4ed8",
                        }}
                      >
                        {preset.tag}
                      </span>
                    </button>
                  ))}
                </div>

                <div style={{ fontSize: 11.5, color: "#475569" }}>
                  点击切换多官能团底物携带的保护基集合 (共 {PROTECTING_GROUPS.length} 种，当前已选{" "}
                  <strong>{selectedPgSet.length}</strong> 种):
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {PROTECTING_GROUPS.map((pg) => {
                    const active = selectedPgSet.includes(pg.id);
                    return (
                      <button
                        key={pg.id}
                        type="button"
                        onClick={() => togglePgInSequence(pg.id)}
                        title={`${pg.fullName} (${pg.structuralFormula}, +${pg.molecularWeightDeltaDa} Da)`}
                        style={{
                          padding: "3px 8px",
                          borderRadius: 7,
                          fontSize: 11,
                          fontWeight: active ? 700 : 550,
                          cursor: "pointer",
                          border: active
                            ? "1px solid #2563eb"
                            : "1px solid rgba(148, 163, 184, 0.4)",
                          background: active ? "rgba(37, 99, 235, 0.14)" : "#ffffff",
                          color: active ? "#1d4ed8" : "#475569",
                        }}
                      >
                        {pg.id}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Multi-Step Sequential Deprotection Plan + Selective / Condition / Pairwise Auditors */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 10,
                  alignItems: "start",
                }}
              >
                <div style={SUB_CARD_STYLE} data-testid="greene-sequence-planner-card">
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
                      零冲突多步选择性脱保护序列规划器 (Kahn 单调旁观剥离算法)
                    </span>
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 11,
                        color: "#334155",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={enforcePgOrder}
                        onChange={(e) => setEnforcePgOrder(e.target.checked)}
                      />
                      强制按点击顺序校验
                    </label>
                  </div>

                  <div
                    style={{
                      padding: "7px 10px",
                      borderRadius: 8,
                      background: sequencePlan.feasible
                        ? "rgba(22, 163, 74, 0.10)"
                        : "rgba(217, 119, 6, 0.13)",
                      border: sequencePlan.feasible
                        ? "1px solid rgba(22, 163, 74, 0.32)"
                        : "1px solid rgba(217, 119, 6, 0.36)",
                      fontSize: 11.5,
                      color: sequencePlan.feasible ? "#166534" : "#92400e",
                      fontWeight: 620,
                    }}
                  >
                    {sequencePlan.summary}
                  </div>

                  {sequencePlan.steps.map((st) => (
                    <div
                      key={st.stepNumber}
                      style={{
                        padding: "7px 10px",
                        borderRadius: 8,
                        border: "1px solid rgba(37,99,235,0.16)",
                        background: "#f8fbff",
                        fontSize: 11.5,
                        display: "flex",
                        flexDirection: "column",
                        gap: 2,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <strong style={{ color: "#1d4ed8" }}>
                          Step {st.stepNumber}: 脱除 {st.targetGroupId} → {st.conditionId}
                        </strong>
                        <span style={{ color: "#15803d", fontSize: 11 }}>
                          保留旁观基:{" "}
                          {st.retainedSpectatorGroupIds.length > 0
                            ? st.retainedSpectatorGroupIds.join(", ")
                            : "全部脱除完毕"}
                        </span>
                      </div>
                      <span style={{ color: "#334155" }}>条件: {st.standardProtocol}</span>
                      <span style={{ color: "#64748b", fontSize: 11 }}>{st.note}</span>
                    </div>
                  ))}
                </div>

                {/* Right Column: Condition Survival + Selective Deprotection + Pairwise Orthogonality */}
                <div style={SUB_CARD_STYLE} data-testid="greene-survival-pairwise-card">
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#1e3a8a" }}>
                    反应步骤耐受性、单步选择性评分与成对正交性诊断
                  </span>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>拟检验合成反应条件</span>
                      <select
                        aria-label="检验反应条件"
                        style={INPUT_STYLE}
                        value={survivalConditionId}
                        onChange={(e) =>
                          setSurvivalConditionId(e.target.value as ReagentConditionId)
                        }
                      >
                        {REAGENT_CONDITIONS.map((cond) => (
                          <option key={cond.id} value={cond.id}>
                            {cond.id} ({cond.label})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>单步目标脱除基团</span>
                      <select
                        aria-label="目标脱除基团"
                        style={INPUT_STYLE}
                        value={
                          selectedPgSet.includes(targetPgToRemove)
                            ? targetPgToRemove
                            : (selectedPgSet[0] ?? "TBS")
                        }
                        onChange={(e) =>
                          setTargetPgToRemove(e.target.value as ProtectingGroupId)
                        }
                      >
                        {selectedPgSet.map((pgId) => (
                          <option key={pgId} value={pgId}>
                            脱除 {pgId} (保留其余)
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Reaction Survival Result */}
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: conditionSurvival.isFullyCompatible
                        ? "rgba(22,163,74,0.09)"
                        : "rgba(220,38,38,0.09)",
                      border: conditionSurvival.isFullyCompatible
                        ? "1px solid rgba(22,163,74,0.28)"
                        : "1px solid rgba(220,38,38,0.30)",
                      fontSize: 11.5,
                    }}
                  >
                    <div>
                      <strong>{conditionSurvival.conditionId} 耐受审计:</strong> 稳定 [
                      {conditionSurvival.stableGroupIds.join(", ") || "无"}] · 部分风险 [
                      {conditionSurvival.partialRiskGroupIds.join(", ") || "无"}] · 裂解/破坏 [
                      {conditionSurvival.cleavedOrDestroyedGroupIds.join(", ") || "无"}]
                    </div>
                    {conditionSurvival.conflictWarnings[0] && (
                      <div style={{ color: "#991b1b", marginTop: 3 }}>
                        {conditionSurvival.conflictWarnings[0]}
                      </div>
                    )}
                  </div>

                  {/* Selective Deprotection Top Recommendations */}
                  <div style={{ fontSize: 11.5, color: "#1e293b" }}>
                    <strong>
                      选择性脱除 {selectiveAudit.targetGroupIds.join(", ")} 推荐试剂:
                    </strong>{" "}
                    {selectiveAudit.recommendedConditionIds.length > 0
                      ? selectiveAudit.recommendedConditionIds.join(" / ")
                      : selectiveAudit.cautionFallbackConditionIds.length > 0
                        ? `次选 (需控时): ${selectiveAudit.cautionFallbackConditionIds.join(" / ")}`
                        : "标准 12 条件中无完全正交单步方案"}
                  </div>

                  {/* Pairwise Orthogonality Selector */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 8,
                      paddingTop: 4,
                      borderTop: "1px solid rgba(37,99,235,0.12)",
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>成对正交比较 Group A</span>
                      <select
                        style={INPUT_STYLE}
                        value={pairGroupA}
                        onChange={(e) => setPairGroupA(e.target.value as ProtectingGroupId)}
                      >
                        {PROTECTING_GROUPS.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.id} ({g.functionalGroupClass})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={LABEL_STYLE}>
                      <span>成对正交比较 Group B</span>
                      <select
                        style={INPUT_STYLE}
                        value={pairGroupB}
                        onChange={(e) => setPairGroupB(e.target.value as ProtectingGroupId)}
                      >
                        {PROTECTING_GROUPS.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.id} ({g.functionalGroupClass})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {pairwiseOrthogonality && (
                    <div
                      style={{
                        padding: "7px 9px",
                        borderRadius: 8,
                        background: "rgba(37, 99, 235, 0.06)",
                        fontSize: 11.5,
                        color: "#1e3a8a",
                      }}
                    >
                      <strong>[{pairwiseOrthogonality.classification}]</strong>{" "}
                      {pairwiseOrthogonality.summary}
                    </div>
                  )}
                </div>
              </div>

              {/* Filterable Greene 28 × 12 Matrix Table */}
              <div style={SUB_CARD_STYLE} data-testid="greene-matrix-table-card">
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
                    Greene 裂解与耐受矩阵 ({filteredMatrixGroups.length} / {PROTECTING_GROUPS.length} 保护基 ×{" "}
                    {REAGENT_CONDITIONS.length} 条件)
                  </span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {(
                      [
                        { id: "selected", label: `当前已选 (${selectedPgSet.length})` },
                        { id: "all", label: "全部 28 种" },
                        { id: "alcohol", label: "醇羟基 (14)" },
                        { id: "amine", label: "胺基 (7)" },
                        { id: "carboxylic_acid", label: "羧酸酯 (5)" },
                        { id: "diol", label: "二醇/羰基" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className="design-preset-chip"
                        data-active={matrixClassFilter === f.id}
                        onClick={() => setMatrixClassFilter(f.id)}
                        style={{ padding: "2px 8px", fontSize: 11 }}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 11,
                      minWidth: 780,
                    }}
                  >
                    <thead>
                      <tr style={{ background: "rgba(37, 99, 235, 0.06)", color: "#1e3a8a" }}>
                        <th style={{ textAlign: "left", padding: "6px 8px" }}>PG (ΔMW)</th>
                        <th style={{ textAlign: "left", padding: "6px 6px" }}>类别</th>
                        {REAGENT_CONDITIONS.map((cond) => (
                          <th
                            key={cond.id}
                            title={cond.standardProtocol}
                            style={{ textAlign: "center", padding: "6px 4px", whiteSpace: "nowrap" }}
                          >
                            {cond.id}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMatrixGroups.map((pg) => (
                        <tr
                          key={pg.id}
                          style={{ borderTop: "1px solid rgba(226, 232, 240, 0.9)" }}
                        >
                          <td
                            style={{
                              padding: "5px 8px",
                              fontWeight: 700,
                              color: "#0f172a",
                              whiteSpace: "nowrap",
                            }}
                            title={`${pg.fullName} · 上保护: ${pg.canonicalInstallation}`}
                          >
                            {pg.id}{" "}
                            <span style={{ fontWeight: 400, color: "#64748b", fontSize: 10 }}>
                              (+{pg.molecularWeightDeltaDa.toFixed(0)})
                            </span>
                          </td>
                          <td style={{ padding: "5px 6px", color: "#475569" }}>
                            {pg.functionalGroupClass}
                          </td>
                          {REAGENT_CONDITIONS.map((cond) => {
                            const cell = pg.matrix[cond.id];
                            const badge = greeneCellBadgeStyle(cell.outcome, cell.cleavageMode);
                            return (
                              <td
                                key={cond.id}
                                title={`${pg.id} @ ${cond.id}: ${cell.note}`}
                                style={{ textAlign: "center", padding: "4px 3px" }}
                              >
                                <span
                                  style={{
                                    display: "inline-block",
                                    padding: "1px 5px",
                                    borderRadius: 5,
                                    fontSize: 10,
                                    fontWeight: 650,
                                    color: badge.fg,
                                    background: badge.bg,
                                    border: `1px solid ${badge.border}`,
                                  }}
                                >
                                  {badge.label}
                                </span>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== SUB-TAB 4 CONTENT ==================== */}
          {activeTab === "buffer-hts" && (
            <div
              data-testid="subtab-panel-buffer-hts"
              style={{ display: "flex", flexDirection: "column", gap: 11 }}
            >
              {/* Combined Buffer + HTS Wet-Lab Presets */}
              <div style={SUB_CARD_STYLE}>
                <span style={{ fontSize: 12, fontWeight: 680, color: "#1e3a8a" }}>
                  25-缓冲体系 (pH/T/I 自洽活度校正) 与 96孔/24瓶高通量梯度稀释联动预设
                </span>
                <div className="design-preset-bar">
                  {BUFFER_HTS_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="design-preset-chip"
                      data-active={activeBufHtsPresetId === preset.id}
                      data-testid={`buffer-hts-preset-${preset.id}`}
                      onClick={() => applyBufHtsPreset(preset)}
                    >
                      <span>{preset.label}</span>
                      <span
                        style={{
                          padding: "1px 6px",
                          borderRadius: 999,
                          fontSize: 10,
                          background: "rgba(37,99,235,0.10)",
                          color: "#1d4ed8",
                        }}
                      >
                        {preset.tag}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Part A: 25-Buffer Recipe & Speciation */}
              <div style={SUB_CARD_STYLE} data-testid="buffer-recipe-section">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e3a8a" }}>
                    A. 25-标准缓冲液精确称量配方 (dpKa/dT 温漂 + Davies / Debye-Hückel 离子强度校正)
                  </span>
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 11,
                      color: "#334155",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={excludePrimaryAmines}
                      onChange={(e) => setExcludePrimaryAmines(e.target.checked)}
                    />
                    智能推荐排除含伯胺缓冲液 (NHS 偶联兼容)
                  </label>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label style={LABEL_STYLE}>
                    <span>缓冲液体系 (共 {BUFFER_CATALOG.length} 种)</span>
                    <select
                      aria-label="选择缓冲液"
                      style={INPUT_STYLE}
                      value={bufferId}
                      onChange={(e) => {
                        setBufferId(e.target.value);
                        setActiveBufHtsPresetId("custom");
                      }}
                    >
                      {BUFFER_CATALOG.map((buf) => (
                        <option key={buf.id} value={buf.id}>
                          {buf.name} (pKa₂₅ {buf.pKa25.map((p) => p.toFixed(2)).join("/")})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>目标 pH (pH 计读数)</span>
                    <input
                      type="number"
                      step="0.05"
                      min="1"
                      max="13"
                      style={INPUT_STYLE}
                      value={targetPh}
                      onChange={(e) => setTargetPh(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>总浓度 C_tot (mM)</span>
                    <input
                      type="number"
                      step="5"
                      min="1"
                      style={INPUT_STYLE}
                      value={bufferConcMm}
                      onChange={(e) => setBufferConcMm(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>配制终体积 (mL)</span>
                    <input
                      type="number"
                      step="50"
                      min="10"
                      style={INPUT_STYLE}
                      value={bufferFinalVolMl}
                      onChange={(e) => setBufferFinalVolMl(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>工作温度 T (°C)</span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="95"
                      style={INPUT_STYLE}
                      value={bufferTempC}
                      onChange={(e) => setBufferTempC(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>活度系数模型</span>
                    <select
                      aria-label="离子强度模型"
                      style={INPUT_STYLE}
                      value={ionicStrengthModel}
                      onChange={(e) =>
                        setIonicStrengthModel(e.target.value as IonicStrengthModel)
                      }
                    >
                      <option value="davies">Davies 模型 (I &lt;= 0.5 M)</option>
                      <option value="debye-huckel">Extended Debye-Hückel</option>
                      <option value="debye-huckel-limiting">Limiting Debye-Hückel</option>
                      <option value="none">不校正 (理想稀释 I = 0)</option>
                    </select>
                  </label>
                </div>

                {bufferId === "phosphate-pbs" && (
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 11.5,
                      color: "#1e3a8a",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={includePbsSalts}
                      onChange={(e) => setIncludePbsSalts(e.target.checked)}
                    />
                    加入标准 1× PBS 等渗背景盐 (137 mM NaCl + 2.7 mM KCl, ΔI = +0.1397 M)
                  </label>
                )}

                {bufferRecipeCalc.recommendations.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 11,
                      color: "#475569",
                    }}
                  >
                    <span>pH {targetPh.toFixed(2)} @ {bufferTempC} °C 高缓冲容量推荐:</span>
                    {bufferRecipeCalc.recommendations.map((rec) => (
                      <button
                        key={rec.buffer.id}
                        type="button"
                        className="design-preset-chip"
                        data-active={rec.buffer.id === bufferId}
                        onClick={() => setBufferId(rec.buffer.id)}
                        style={{ padding: "2px 8px", fontSize: 11 }}
                      >
                        {rec.buffer.name} (pKa&apos; {rec.activePkaApparent.toFixed(2)})
                      </button>
                    ))}
                  </div>
                )}

                {bufferRecipeCalc.error && (
                  <div style={{ color: "#b91c1c", fontSize: 12 }}>{bufferRecipeCalc.error}</div>
                )}

                {bufferRecipeCalc.recipe && (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                      gap: 10,
                      alignItems: "start",
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
                          gap: 7,
                        }}
                      >
                        <div style={KPI_CARD_STYLE} data-testid="buffer-kpi-pka">
                          <span style={{ fontSize: 10.5, color: "#64748b" }}>
                            表观 pKa&apos;(T, I) 校正
                          </span>
                          <strong style={{ fontSize: 13.5, color: "#1d4ed8" }}>
                            pKa&apos; = {bufferRecipeCalc.recipe.activePkaApparent.toFixed(3)}
                          </strong>
                          <span style={{ fontSize: 10.5, color: "#475569" }}>
                            pKa₂₅{" "}
                            {bufferRecipeCalc.recipe.pKa25[
                              bufferRecipeCalc.recipe.activeStepIndex
                            ]?.toFixed(3)}{" "}
                            · I = {bufferRecipeCalc.recipe.ionicStrengthM.toFixed(4)} M
                          </span>
                        </div>

                        <div style={KPI_CARD_STYLE} data-testid="buffer-kpi-capacity">
                          <span style={{ fontSize: 10.5, color: "#64748b" }}>
                            Van Slyke 缓冲容量 β
                          </span>
                          <strong
                            style={{
                              fontSize: 13.5,
                              color: bufferRecipeCalc.recipe.withinEffectiveBufferingRange
                                ? "#15803d"
                                : "#b45309",
                            }}
                          >
                            {(bufferRecipeCalc.recipe.bufferCapacityVanSlykeM * 1000).toFixed(2)}{" "}
                            mM/pH
                          </strong>
                          <span style={{ fontSize: 10.5, color: "#475569" }}>
                            主物种: {bufferRecipeCalc.recipe.speciation.dominantSpeciesLabel}
                          </span>
                        </div>
                      </div>

                      <div
                        data-testid="buffer-dry-solid-recipe"
                        style={{
                          padding: "9px 11px",
                          borderRadius: 9,
                          background: "rgba(37, 99, 235, 0.05)",
                          border: "1px solid rgba(37, 99, 235, 0.16)",
                          fontSize: 11.5,
                          color: "#0f172a",
                          display: "flex",
                          flexDirection: "column",
                          gap: 3,
                        }}
                      >
                        <strong style={{ color: "#1e3a8a" }}>
                          固体/纯液天平称量配方 (终体积 {bufferRecipeCalc.recipe.finalVolumeMl} mL):
                        </strong>
                        <span>
                          • 共轭酸{" "}
                          <strong>{bufferRecipeCalc.recipe.drySolidRecipe.acidReagentName}</strong>:{" "}
                          <strong>
                            {bufferRecipeCalc.recipe.drySolidRecipe.acidMassGrams.toFixed(4)} g
                          </strong>
                          {bufferRecipeCalc.recipe.drySolidRecipe.acidNeatLiquidVolumeMl !== null
                            ? ` (纯液体 ${bufferRecipeCalc.recipe.drySolidRecipe.acidNeatLiquidVolumeMl.toFixed(3)} mL)`
                            : ""}
                        </span>
                        <span>
                          • 共轭碱{" "}
                          <strong>{bufferRecipeCalc.recipe.drySolidRecipe.baseReagentName}</strong>:{" "}
                          <strong>
                            {bufferRecipeCalc.recipe.drySolidRecipe.baseMassGrams.toFixed(4)} g
                          </strong>
                        </span>
                        {(bufferRecipeCalc.recipe.drySolidRecipe.naclMassGrams > 0 ||
                          bufferRecipeCalc.recipe.drySolidRecipe.kclMassGrams > 0) && (
                          <span>
                            • 背景盐: NaCl{" "}
                            <strong>
                              {bufferRecipeCalc.recipe.drySolidRecipe.naclMassGrams.toFixed(4)} g
                            </strong>
                            {bufferRecipeCalc.recipe.drySolidRecipe.kclMassGrams > 0
                              ? ` + KCl ${bufferRecipeCalc.recipe.drySolidRecipe.kclMassGrams.toFixed(4)} g`
                              : ""}
                          </span>
                        )}
                        <span style={{ color: "#475569", fontSize: 11 }}>
                          母液混配替代:{" "}
                          {bufferRecipeCalc.recipe.stockSolutionRecipe.acidStockVolumeMl.toFixed(2)}{" "}
                          mL ({bufferRecipeCalc.recipe.stockSolutionRecipe.acidStockConcentrationM}{" "}
                          M 酸) +{" "}
                          {bufferRecipeCalc.recipe.stockSolutionRecipe.baseStockVolumeMl.toFixed(2)}{" "}
                          mL ({bufferRecipeCalc.recipe.stockSolutionRecipe.baseStockConcentrationM}{" "}
                          M 碱) +{" "}
                          {bufferRecipeCalc.recipe.stockSolutionRecipe.diluentWaterVolumeMl.toFixed(
                            2,
                          )}{" "}
                          mL 纯水
                        </span>
                      </div>

                      {bufferRecipeCalc.recipe.warnings.map((w, idx) => (
                        <div
                          key={idx}
                          style={{
                            padding: "6px 9px",
                            borderRadius: 7,
                            background: "rgba(217,119,6,0.12)",
                            color: "#92400e",
                            fontSize: 11,
                          }}
                        >
                          • {w}
                        </div>
                      ))}
                      <div style={{ fontSize: 11, color: "#64748b" }}>
                        实验备注: {bufferRecipeCalc.recipe.buffer.notes}
                      </div>
                    </div>

                    <div>
                      {bufferSpeciationSvgUri && (
                        <img
                          alt="Buffer Polyprotic Speciation Alpha Curve"
                          data-testid="buffer-speciation-img"
                          src={bufferSpeciationSvgUri}
                          style={{
                            width: "100%",
                            height: "auto",
                            borderRadius: 10,
                            border: "1px solid rgba(37,99,235,0.14)",
                          }}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Part B: 96-Well / 24-Vial HTS Serial Dilution & DMSO Tolerance Planner */}
              <div style={SUB_CARD_STYLE} data-testid="hts-dilution-section">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e3a8a" }}>
                    B. 96孔板 / 24瓶梯度稀释移液工作表与终体系 DMSO 耐受审计
                  </span>
                  {htsPlanCalc.plan && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      <button
                        type="button"
                        className="design-btn"
                        data-testid="export-hts-layout-csv-btn"
                        onClick={() => {
                          const csv = htsPlanCalc.plan!.plateLayoutCsv;
                          if (onExportCsv) {
                            onExportCsv(csv, "hts-plate-layout.csv");
                          } else {
                            triggerFileDownload(
                              "hts-plate-layout.csv",
                              csv,
                              "text/csv;charset=utf-8",
                            );
                          }
                        }}
                        style={{ minHeight: 26, padding: "2px 9px", fontSize: 11 }}
                      >
                        导出孔板矩阵 CSV
                      </button>
                      <button
                        type="button"
                        className="design-btn design-btn-soft"
                        data-testid="export-hts-worklist-csv-btn"
                        onClick={() => {
                          const csv = htsPlanCalc.plan!.pipettingWorklistCsv;
                          if (onExportCsv) {
                            onExportCsv(csv, "hts-pipetting-worklist.csv");
                          } else {
                            triggerFileDownload(
                              "hts-pipetting-worklist.csv",
                              csv,
                              "text/csv;charset=utf-8",
                            );
                          }
                        }}
                        style={{ minHeight: 26, padding: "2px 9px", fontSize: 11 }}
                      >
                        导出移液清单 CSV
                      </button>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label style={LABEL_STYLE}>
                    <span>板型规格</span>
                    <select
                      aria-label="孔板规格"
                      style={INPUT_STYLE}
                      value={labwareFormat}
                      onChange={(e) => setLabwareFormat(e.target.value as LabwareFormat)}
                    >
                      <option value="96-well">96-Well 微孔板 (8×12)</option>
                      <option value="24-vial">24-Vial 平行反应块 (4×6)</option>
                    </select>
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>梯度稀释模式</span>
                    <select
                      aria-label="梯度稀释模式"
                      style={INPUT_STYLE}
                      value={dilutionScheme}
                      onChange={(e) => setDilutionScheme(e.target.value as DilutionScheme)}
                    >
                      <option value="2-fold">2-Fold 等比倍比 (1:2)</option>
                      <option value="half-log">Half-Log 半对数 (1:3.162)</option>
                      <option value="10-fold">10-Fold 十倍梯度 (1:10)</option>
                      <option value="linear">Linear 等差线性梯度</option>
                      <option value="custom-geometric">Custom 自定义倍数</option>
                    </select>
                  </label>

                  {dilutionScheme === "custom-geometric" && (
                    <label style={LABEL_STYLE}>
                      <span>自定义稀释倍数 (&gt;1)</span>
                      <input
                        type="number"
                        step="0.5"
                        min="1.2"
                        style={INPUT_STYLE}
                        value={customDilutionFactor}
                        onChange={(e) => setCustomDilutionFactor(Number(e.target.value))}
                      />
                    </label>
                  )}

                  <label style={LABEL_STYLE}>
                    <span>浓度梯度点数</span>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      max="12"
                      style={INPUT_STYLE}
                      value={numPoints}
                      onChange={(e) => setNumPoints(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>平行重复行数</span>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      max="8"
                      style={INPUT_STYLE}
                      value={replicates}
                      onChange={(e) => setReplicates(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>化合物编号</span>
                    <input
                      type="text"
                      style={INPUT_STYLE}
                      value={compoundId}
                      onChange={(e) => setCompoundId(e.target.value)}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>DMSO 母液浓度 (mM)</span>
                    <input
                      type="number"
                      step="1"
                      min="0.1"
                      style={INPUT_STYLE}
                      value={stockConcentrationMm}
                      onChange={(e) => setStockConcentrationMm(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>终体系最高浓度 (μM)</span>
                    <input
                      type="number"
                      step="5"
                      min="0.1"
                      style={INPUT_STYLE}
                      value={topConcentrationUm}
                      onChange={(e) => setTopConcentrationUm(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>中间板→终体系稀释倍数</span>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      style={INPUT_STYLE}
                      value={assayDilutionFactor}
                      onChange={(e) => setAssayDilutionFactor(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>终体系 DMSO 容忍上限 (%)</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.05"
                      style={INPUT_STYLE}
                      value={maxDmsoPercentVv}
                      onChange={(e) => setMaxDmsoPercentVv(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>单孔目标体积 (μL)</span>
                    <input
                      type="number"
                      step="10"
                      min="10"
                      style={INPUT_STYLE}
                      value={targetWellVolumeUl}
                      onChange={(e) => setTargetWellVolumeUl(Number(e.target.value))}
                    />
                  </label>

                  <label style={LABEL_STYLE}>
                    <span>分子量 MW (g/mol)</span>
                    <input
                      type="number"
                      step="1"
                      min="20"
                      style={INPUT_STYLE}
                      value={compoundMw}
                      onChange={(e) => setCompoundMw(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 11.5 }}>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={includeVehicleControl}
                      onChange={(e) => setIncludeVehicleControl(e.target.checked)}
                    />
                    末尾追加 0 μM 溶剂空白对照孔 (Vehicle Control)
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={normalizeDmso}
                      onChange={(e) => setNormalizeDmso(e.target.checked)}
                    />
                    启用全孔恒定 % DMSO 回补归一化 (消除溶剂梯度伪影)
                  </label>
                </div>

                {htsPlanCalc.error && (
                  <div
                    style={{
                      padding: "8px 11px",
                      borderRadius: 8,
                      background: "rgba(220,38,38,0.12)",
                      color: "#991b1b",
                      fontSize: 11.5,
                    }}
                  >
                    {htsPlanCalc.error}
                  </div>
                )}

                {htsPlanCalc.plan && htsPlanCalc.dmsoAudit && htsPlanCalc.stockPrep && (
                  <>
                    {/* HTS KPI Cards */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                        gap: 8,
                      }}
                    >
                      <div style={KPI_CARD_STYLE} data-testid="hts-kpi-dmso">
                        <span style={{ fontSize: 10.5, color: "#64748b" }}>
                          终体系 DMSO 耐受合规审计
                        </span>
                        <strong
                          style={{
                            fontSize: 14,
                            color: htsPlanCalc.plan.dmsoCompliance.passed ? "#15803d" : "#b91c1c",
                          }}
                        >
                          {htsPlanCalc.plan.dmsoCompliance.maxObservedAssayDmsoPercentVv.toFixed(3)}
                          % v/v (
                          {htsPlanCalc.plan.dmsoCompliance.passed
                            ? `合规 <= ${htsPlanCalc.plan.dmsoCompliance.toleranceLimitPercentVv}%`
                            : `超标 > ${htsPlanCalc.plan.dmsoCompliance.toleranceLimitPercentVv}%`}
                          )
                        </strong>
                        <span style={{ fontSize: 10.5, color: "#475569" }}>
                          合规最低母液要求:{" "}
                          {htsPlanCalc.dmsoAudit.minimumRequiredStockConcentrationMm.toFixed(2)} mM
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE} data-testid="hts-kpi-stock-weigh">
                        <span style={{ fontSize: 10.5, color: "#64748b" }}>
                          母液固体称量 ({desiredStockVialUl} μL @ {stockConcentrationMm} mM)
                        </span>
                        <strong style={{ fontSize: 14, color: "#1d4ed8" }}>
                          {htsPlanCalc.stockPrep.requiredMassMg.toFixed(3)} mg
                        </strong>
                        <span style={{ fontSize: 10.5, color: "#475569" }}>
                          板内实际消耗母液:{" "}
                          {htsPlanCalc.plan.reagentTotals.totalMasterStockDispensedUl.toFixed(2)} μL
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE} data-testid="hts-kpi-buffer-totals">
                        <span style={{ fontSize: 10.5, color: "#64748b" }}>
                          稀释缓冲液与 DMSO 回补总量
                        </span>
                        <strong style={{ fontSize: 14, color: "#0f172a" }}>
                          缓冲液{" "}
                          {(
                            htsPlanCalc.plan.reagentTotals.recommendedBaseBufferPrepUl / 1000
                          ).toFixed(3)}{" "}
                          mL
                        </strong>
                        <span style={{ fontSize: 10.5, color: "#475569" }}>
                          纯 DMSO 回补:{" "}
                          {htsPlanCalc.plan.reagentTotals.recommendedDmsoBackfillPrepUl.toFixed(1)}{" "}
                          μL (含 {deadVolumeOveragePct}% 死体积)
                        </span>
                      </div>
                    </div>

                    {/* Plate SVG + First Series Pipetting Steps Table */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                        gap: 10,
                        alignItems: "start",
                      }}
                    >
                      <div>
                        {htsPlateSvgUri && (
                          <img
                            alt="HTS 96-Well Serial Dilution Plate Layout"
                            data-testid="hts-plate-layout-img"
                            src={htsPlateSvgUri}
                            style={{
                              width: "100%",
                              height: "auto",
                              borderRadius: 10,
                              border: "1px solid rgba(37,99,235,0.14)",
                            }}
                          />
                        )}
                        {htsPlanCalc.plan.warnings.length > 0 && (
                          <div
                            data-testid="hts-warnings-list"
                            style={{
                              marginTop: 7,
                              padding: "7px 10px",
                              borderRadius: 8,
                              background: "rgba(220,38,38,0.09)",
                              border: "1px solid rgba(220,38,38,0.28)",
                              fontSize: 11,
                              color: "#991b1b",
                              display: "flex",
                              flexDirection: "column",
                              gap: 2,
                            }}
                          >
                            {htsPlanCalc.plan.warnings.slice(0, 4).map((w, idx) => (
                              <span key={idx}>
                                • [{w.code}] {w.message}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div style={{ overflowX: "auto" }}>
                        <table
                          data-testid="hts-pipetting-table"
                          style={{
                            width: "100%",
                            borderCollapse: "collapse",
                            fontSize: 11,
                          }}
                        >
                          <thead>
                            <tr
                              style={{
                                background: "rgba(37, 99, 235, 0.06)",
                                color: "#1e3a8a",
                              }}
                            >
                              <th style={{ textAlign: "left", padding: "5px 6px" }}>孔位</th>
                              <th style={{ textAlign: "left", padding: "5px 6px" }}>来源</th>
                              <th style={{ textAlign: "right", padding: "5px 6px" }}>移入 μL</th>
                              <th style={{ textAlign: "right", padding: "5px 6px" }}>缓冲 μL</th>
                              <th style={{ textAlign: "right", padding: "5px 6px" }}>DMSO μL</th>
                              <th style={{ textAlign: "right", padding: "5px 6px" }}>终浓度 μM</th>
                              <th style={{ textAlign: "right", padding: "5px 6px" }}>DMSO%</th>
                            </tr>
                          </thead>
                          <tbody>
                            {htsPlanCalc.plan.steps
                              .filter((s) => s.replicate === 1)
                              .map((st) => (
                                <tr
                                  key={st.wellId}
                                  style={{
                                    borderTop: "1px solid rgba(226, 232, 240, 0.9)",
                                    color: st.dmsoCompliant ? "#0f172a" : "#b91c1c",
                                  }}
                                >
                                  <td style={{ padding: "4px 6px", fontWeight: 700 }}>
                                    {st.wellId}
                                  </td>
                                  <td style={{ padding: "4px 6px", color: "#475569" }}>
                                    {st.sourceLabel}
                                  </td>
                                  <td style={{ padding: "4px 6px", textAlign: "right" }}>
                                    {st.transferInVolumeUl.toFixed(2)}
                                  </td>
                                  <td style={{ padding: "4px 6px", textAlign: "right" }}>
                                    {st.preFillBufferVolumeUl.toFixed(2)}
                                  </td>
                                  <td style={{ padding: "4px 6px", textAlign: "right" }}>
                                    {st.preFillDmsoBackfillVolumeUl.toFixed(2)}
                                  </td>
                                  <td
                                    style={{
                                      padding: "4px 6px",
                                      textAlign: "right",
                                      fontWeight: 650,
                                    }}
                                  >
                                    {st.achievedAssayConcentrationUm >= 1
                                      ? st.achievedAssayConcentrationUm.toFixed(2)
                                      : st.achievedAssayConcentrationUm.toPrecision(3)}
                                  </td>
                                  <td style={{ padding: "4px 6px", textAlign: "right" }}>
                                    {st.assayDmsoPercentVv.toFixed(3)}%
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
          )}
        </>
      )}
    </section>
  );
}

export default SafetyQuenchAndSchlenkPanel;
