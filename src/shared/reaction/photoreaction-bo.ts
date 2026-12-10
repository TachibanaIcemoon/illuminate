import {
  BENZOPHENONE_PHOTOREACTION_PRESET,
  photoreactionProfile,
  type PhotoreactionAnalyteKey,
  type PhotoreactionCalibrationProfile,
} from "../hplc/photoreaction-presets.js";
import type { Metric } from "./optimizer.js";
import {
  applyReactionCommand,
  createProjectInput,
  newProject,
  projectSchema,
  validateProjectReferences,
  type CreateProject,
  type ReactionCommand,
  type ReactionProject,
} from "./project.js";
import type {
  CalibrationInput,
  ChemicalSpace,
  ConditionValues,
  ExperimentBatch,
} from "./schema.js";
import { conditionKey } from "./space.js";

export const photoreactionTemplate: CreateProject = {
  name: "二苯甲酮光还原偶联 · 多目标优化",
  template: "photoreaction-bo",
  isDemo: true,
  reaction: {
    name: "可见光/光敏化二苯甲酮光还原偶联反应",
    reactants: "二苯甲酮 (0.200 mmol, 36.4 mg) + 牺牲电子给体 i-Pr2NEt + 质子源 HOAc",
    product: "苯频哪醇",
    catalyst: "有机/过渡金属光敏剂 (0.5–4.0 mg)",
    solvent: "超干乙腈 (MeCN) / 无水异丙醇 (i-PrOH), 2.00 mL 定容",
    oxidant: "氮气保护 / 旋盖密封防挥发",
    temperatureC: 25,
    durationMin: 120,
    otherVariables:
      "光源功率 15–100%，反应后取 10 µL + 990 µL 液相乙腈 (DF = 100) 于 210 nm 外标定量苯频哪醇 (ν=0.5)、二苯甲醇 (ν=1.0) 与残余二苯甲酮。",
    goal: "最大化单电子偶联主产物苯频哪醇产率与选择性，抑制双电子过度还原副产物二苯甲醇并缩短课时",
  },
};

const CALIBRATION_SPECS: ReadonlyArray<{
  key: PhotoreactionAnalyteKey;
  analyte: string;
  molecularWeight: number;
  toleranceMin: number;
}> = [
  { key: "benzopinacole", analyte: "苯频哪醇", molecularWeight: 366.46, toleranceMin: 0.15 },
  { key: "benzophenone", analyte: "二苯甲酮", molecularWeight: 182.22, toleranceMin: 0.12 },
  { key: "benzhydrol", analyte: "二苯甲醇", molecularWeight: 184.23, toleranceMin: 0.10 },
];

export function photoreactionCalibrationInputs(
  profileId: PhotoreactionCalibrationProfile["id"] = "photoreaction-2025",
): CalibrationInput[] {
  const profile = photoreactionProfile(profileId);
  return CALIBRATION_SPECS.map((spec) => {
    const entry = profile.curves.find((curve) => curve.analyte === spec.key);
    if (!entry) {
      throw new Error(`校准配置缺少 ${spec.analyte} 曲线参数。`);
    }
    return {
      name: `${spec.analyte} · ${profile.label}`,
      analyte: spec.analyte,
      method: "external",
      retentionMin: entry.retentionMin,
      toleranceMin: spec.toleranceMin,
      source: `${BENZOPHENONE_PHOTOREACTION_PRESET.name} · ${profile.label} · ${profile.source}`.slice(0, 180),
      points: entry.points.map((point) => ({
        concentrationMm: Number(((point.concentrationMgMl * 1000) / spec.molecularWeight).toFixed(6)),
        area: point.area,
      })),
    };
  });
}

export const photoreactionSpace: ChemicalSpace = {
  reagents: [
    {
      code: "BP",
      name: "二苯甲酮",
      category: "底物",
      formula: "C13H10O",
      molarMass: 182.22,
      cas: "119-61-9",
      charge: { basis: "amountMmol", value: 0.2 },
      available: true,
      notes: "标准底物投料 0.200 mmol (36.4 mg)",
    },
    {
      code: "MECN",
      name: "超干乙腈 (MeCN)",
      category: "溶剂",
      formula: "C2H3N",
      molarMass: 41.05,
      densityGmL: 0.786,
      cas: "75-05-8",
      charge: { basis: "neatMl", value: 2 },
      available: true,
      notes: "2.00 mL 定容极性非质子溶剂",
    },
    {
      code: "IPROH",
      name: "无水异丙醇 (i-PrOH)",
      category: "溶剂",
      formula: "C3H8O",
      molarMass: 60.1,
      densityGmL: 0.785,
      cas: "67-63-0",
      charge: { basis: "neatMl", value: 2 },
      available: true,
      notes: "2.00 mL 定容供氢溶剂",
    },
    {
      code: "DIPEA",
      name: "N,N-二异丙基乙胺 (i-Pr2NEt)",
      category: "电子给体",
      formula: "C8H19N",
      molarMass: 129.24,
      densityGmL: 0.742,
      cas: "7087-68-5",
      available: true,
      notes: "牺牲电子给体，探索范围 1–4 eq",
    },
    {
      code: "HOAC",
      name: "冰醋酸 (HOAc)",
      category: "质子源",
      formula: "C2H4O2",
      molarMass: 60.05,
      densityGmL: 1.049,
      cas: "64-19-7",
      available: true,
      notes: "质子调控添加剂，探索范围 0–12 eq",
    },
    {
      code: "PS",
      name: "可见光光敏剂",
      category: "光敏剂",
      available: true,
      notes: "有机或过渡金属光敏剂，探索范围 0.5–4.0 mg",
    },
    {
      code: "BPIN",
      name: "四苯基乙二醇（苯频哪醇）",
      category: "主产物标准品",
      formula: "C26H22O2",
      molarMass: 366.46,
      cas: "464-72-2",
      available: true,
      notes: "单电子自由基偶联主产物，化学计量比 ν = 0.5",
    },
    {
      code: "BH",
      name: "二苯甲醇",
      category: "副产物标准品",
      formula: "C13H12O",
      molarMass: 184.23,
      cas: "91-01-0",
      available: true,
      notes: "双电子深度还原副产物，化学计量比 ν = 1.0",
    },
  ],
  factors: [
    { key: "solventCode", label: "溶剂体系", kind: "reagent", levels: ["MECN", "IPROH"] },
    { key: "dipeaEquiv", label: "i-Pr2NEt 当量 (eq)", kind: "numeric", levels: [1, 2, 3, 4] },
    { key: "hoacEquiv", label: "HOAc 当量 (eq)", kind: "numeric", levels: [0, 2, 4, 8, 12] },
    { key: "sensitizerMg", label: "光敏剂用量 (mg)", kind: "numeric", levels: [0.5, 1, 2, 4] },
    { key: "lightIntensityPct", label: "光源功率 (%)", kind: "numeric", levels: [15, 30, 50, 75, 100] },
    { key: "timeMin", label: "照射时间 (min)", kind: "numeric", levels: [30, 60, 90, 120, 180] },
  ],
  rules: [
    {
      type: "safety",
      label: "高功率长时温升限制（100% 光强禁止连续照射 180 min）",
      when: { lightIntensityPct: 100, timeMin: 180 },
    },
    {
      type: "feasibility",
      label: "高酸高胺过饱和析盐限制（4 eq DIPEA + 12 eq HOAc）",
      when: { dipeaEquiv: 4, hoacEquiv: 12 },
    },
  ],
};

interface SeedObservationSpec {
  values: ConditionValues;
  bpinYieldPct: number;
  bhYieldPct: number;
  remainingBpPct: number;
  note: string;
}

const INITIAL_EXPLORATION_SEEDS: readonly SeedObservationSpec[] = [
  {
    values: {
      solventCode: "MECN",
      dipeaEquiv: 2,
      hoacEquiv: 8,
      sensitizerMg: 2,
      lightIntensityPct: 30,
      timeMin: 120,
    },
    bpinYieldPct: 71.0,
    bhYieldPct: 8.5,
    remainingBpPct: 18.0,
    note: "教学标准基准条件，偶联主产物占优，溶液澄清微黄",
  },
  {
    values: {
      solventCode: "MECN",
      dipeaEquiv: 3,
      hoacEquiv: 0,
      sensitizerMg: 2,
      lightIntensityPct: 50,
      timeMin: 120,
    },
    bpinYieldPct: 34.0,
    bhYieldPct: 30.0,
    remainingBpPct: 32.0,
    note: "无外加质子源对照，自由基阴离子双电子还原副产物二苯甲醇明显上升",
  },
  {
    values: {
      solventCode: "MECN",
      dipeaEquiv: 1,
      hoacEquiv: 2,
      sensitizerMg: 0.5,
      lightIntensityPct: 15,
      timeMin: 30,
    },
    bpinYieldPct: 15.0,
    bhYieldPct: 7.0,
    remainingBpPct: 76.0,
    note: "低光强短时动力学欠转化点，大量底物二苯甲酮残余",
  },
  {
    values: {
      solventCode: "IPROH",
      dipeaEquiv: 2,
      hoacEquiv: 2,
      sensitizerMg: 1,
      lightIntensityPct: 50,
      timeMin: 90,
    },
    bpinYieldPct: 52.0,
    bhYieldPct: 19.0,
    remainingBpPct: 26.0,
    note: "异丙醇供氢溶剂体系，转化加快但双电子还原副产物比例偏高",
  },
  {
    values: {
      solventCode: "MECN",
      dipeaEquiv: 2,
      hoacEquiv: 8,
      sensitizerMg: 2,
      lightIntensityPct: 75,
      timeMin: 60,
    },
    bpinYieldPct: 79.0,
    bhYieldPct: 6.8,
    remainingBpPct: 12.0,
    note: "中高光强与充足质子源协同，60 min 紧凑课时内获得高偶联产率与高选择性",
  },
  {
    values: {
      solventCode: "MECN",
      dipeaEquiv: 2,
      hoacEquiv: 12,
      sensitizerMg: 4,
      lightIntensityPct: 50,
      timeMin: 90,
    },
    bpinYieldPct: 83.0,
    bhYieldPct: 6.5,
    remainingBpPct: 9.0,
    note: "高酸度与高光敏剂载量促进单电子自由基偶联，抑制过度还原",
  },
  {
    values: {
      solventCode: "IPROH",
      dipeaEquiv: 4,
      hoacEquiv: 4,
      sensitizerMg: 2,
      lightIntensityPct: 100,
      timeMin: 60,
    },
    bpinYieldPct: 46.0,
    bhYieldPct: 35.0,
    remainingBpPct: 15.0,
    note: "强给电子与满功率照射诱导深度还原，二苯甲醇显著累积",
  },
  {
    values: {
      solventCode: "IPROH",
      dipeaEquiv: 1,
      hoacEquiv: 8,
      sensitizerMg: 1,
      lightIntensityPct: 30,
      timeMin: 180,
    },
    bpinYieldPct: 53.0,
    bhYieldPct: 10.0,
    remainingBpPct: 34.0,
    note: "低电子给体长时温和照射，选择性改善但反应速率偏慢",
  },
];

export interface PhotoreactionOptimizationPreset {
  id: string;
  label: string;
  description: string;
  analyte: string;
  count: number;
  objectives: ReadonlyArray<{
    metric: Metric;
    direction: "maximize" | "minimize";
    weight: number;
  }>;
}

export const PHOTOREACTION_OPTIMIZATION_PRESETS: ReadonlyArray<PhotoreactionOptimizationPreset> = [
  {
    id: "pinacol-coupling",
    label: "正向偶联高产率高选择性寻优",
    description: "最大化单电子自由基偶联主产物苯频哪醇产率与选择性，兼顾缩短照射时间",
    analyte: "苯频哪醇",
    count: 6,
    objectives: [
      { metric: "yieldPct", direction: "maximize", weight: 1 },
      { metric: "selectivityPct", direction: "maximize", weight: 0.8 },
      { metric: "durationMin", direction: "minimize", weight: 0.2 },
    ],
  },
  {
    id: "compact-session",
    label: "紧凑学时高产率寻优",
    description: "面向紧凑实验课时，高权重压缩照射时间并提升苯频哪醇产率与转化率",
    analyte: "苯频哪醇",
    count: 6,
    objectives: [
      { metric: "yieldPct", direction: "maximize", weight: 1 },
      { metric: "durationMin", direction: "minimize", weight: 0.8 },
      { metric: "conversionPct", direction: "maximize", weight: 0.4 },
    ],
  },
  {
    id: "overreduction-probe",
    label: "双电子还原竞争机理反向探查",
    description: "以副产物二苯甲醇为目标待测物，反向探查诱导双电子过度还原的机理边界条件",
    analyte: "二苯甲醇",
    count: 6,
    objectives: [
      { metric: "yieldPct", direction: "maximize", weight: 1 },
      { metric: "selectivityPct", direction: "maximize", weight: 0.6 },
    ],
  },
];

function mergeTemplateInput(input?: Partial<CreateProject>) {
  const baseReaction = photoreactionTemplate.reaction;
  const custom = input?.reaction;
  const pick = (value: string | undefined, fallback: string | undefined) =>
    value && value.trim() ? value : (fallback ?? "");

  return createProjectInput.parse({
    ...photoreactionTemplate,
    ...input,
    name: input?.name?.trim() || photoreactionTemplate.name,
    isDemo: input?.isDemo ?? true,
    reaction: custom
      ? {
          name: custom.name?.trim() && custom.name.trim() !== "新反应" ? custom.name : baseReaction.name,
          reactants: pick(custom.reactants, baseReaction.reactants),
          product: pick(custom.product, baseReaction.product),
          catalyst: pick(custom.catalyst, baseReaction.catalyst),
          solvent: pick(custom.solvent, baseReaction.solvent),
          oxidant: pick(custom.oxidant, baseReaction.oxidant),
          temperatureC: custom.temperatureC ?? baseReaction.temperatureC,
          durationMin: custom.durationMin ?? baseReaction.durationMin,
          otherVariables: pick(custom.otherVariables, baseReaction.otherVariables),
          goal: pick(custom.goal, baseReaction.goal),
        }
      : baseReaction,
  });
}

export function photoreactionProject(
  input?: Partial<CreateProject>,
  at = new Date().toISOString(),
): ReactionProject {
  const project = newProject(mergeTemplateInput(input), at);
  const apply = (command: ReactionCommand) => applyReactionCommand(project, command, at);

  apply({ type: "space", confirmRemoval: false, space: photoreactionSpace });
  for (const calibration of photoreactionCalibrationInputs("photoreaction-2025")) {
    apply({ type: "calibration", input: calibration });
  }

  apply({
    type: "screen",
    request: { design: "cartesian", sampleSize: 24, repeats: 1 },
  });
  const screen = project.screenings[0];

  const seedKeys = INITIAL_EXPLORATION_SEEDS.map((seed) => conditionKey(seed.values));
  apply({
    type: "batch",
    request: {
      name: "第 1 轮 · 教学基准与 DoE 初始探索批次",
      source: "screening",
      sourceId: screen.id,
      keys: seedKeys,
      repeats: 1,
      mode: "manual",
      placement: "tubes",
      fixedCodes: ["BP"],
      referenceMmol: 0.2,
      operator: "实验教学组",
      protocol:
        "20 mL 带磁子旋盖西林瓶按 2000 µL 恒定总体积配液，氮气置换后立即旋盖密封防乙腈挥发；按设定功率与时长照射后，取 10 µL 反应液 + 990 µL 液相乙腈混匀（DF = 100），于 210 nm 进行 HPLC 外标定量。",
    },
  });

  const batch = project.batches[0];
  apply({ type: "approveBatch", batchId: batch.id, reviewer: "课程质控复核" });
  apply({ type: "startBatch", batchId: batch.id });

  const bpinCurve = project.curves.find((curve) => curve.analyte === "苯频哪醇")!;
  const bpCurve = project.curves.find((curve) => curve.analyte === "二苯甲酮")!;
  const bhCurve = project.curves.find((curve) => curve.analyte === "二苯甲醇")!;

  const initialSubstrateMmol = 0.2;
  const reactionVolumeMl = 2;
  const dilutionFactor = 100;
  // sampleConcMm = (amountMmol * 1000 / reactionVolumeMl) / dilutionFactor = amountMmol * 5
  const areaForMmol = (curve: { slope: number; intercept: number }, amountMmol: number) => {
    const sampleConcMm = (amountMmol * 1000) / reactionVolumeMl / dilutionFactor;
    return Number((curve.slope * sampleConcMm + curve.intercept).toFixed(2));
  };

  for (const [index, condition] of batch.conditions.entries()) {
    const seed = INITIAL_EXPLORATION_SEEDS[index];
    const solventCode = String(condition.values.solventCode);
    const durationMin = Number(condition.values.timeMin);

    apply({
      type: "saveRecord",
      batchId: batch.id,
      conditionId: condition.id,
      record: {
        operator: "实验教学组",
        observations: seed.note,
        actualCharges: [
          { code: "BP", value: 36.4, unit: "mg" },
          { code: solventCode, value: 2, unit: "mL" },
        ],
        durationMin,
      },
    });

    const bpinMmol = (seed.bpinYieldPct / 100) * initialSubstrateMmol * 0.5;
    const bpRemainingMmol = (seed.remainingBpPct / 100) * initialSubstrateMmol;
    const bhMmol = (seed.bhYieldPct / 100) * initialSubstrateMmol * 1.0;

    const peaks = [
      { retentionMin: bhCurve.retentionMin!, area: areaForMmol(bhCurve, bhMmol) },
      { retentionMin: bpCurve.retentionMin!, area: areaForMmol(bpCurve, bpRemainingMmol) },
      { retentionMin: bpinCurve.retentionMin!, area: areaForMmol(bpinCurve, bpinMmol) },
    ];
    const peakText = ["RT(min)\tArea", ...peaks.map((peak) => `${peak.retentionMin}\t${peak.area}`)].join("\n");

    apply({
      type: "quantify",
      input: {
        conditionId: condition.id,
        raw: { kind: "peakTable", name: `HPLC 210 nm · ${condition.number}`, text: peakText },
        peaks,
        product: { curveId: bpinCurve.id, peakIndex: 2 },
        substrate: { curveId: bpCurve.id, peakIndex: 1 },
        byproducts: [{ curveId: bhCurve.id, peakIndex: 0 }],
        initialSubstrateMmol,
        reactionVolumeMl,
        dilutionFactor,
        productPerSubstrate: 0.5,
        samplePreparation: "取 10 µL 反应液 + 990 µL HPLC 乙腈稀释混匀（DF = 100，VWD 210 nm）",
      },
    });
  }

  apply({ type: "finishBatch", batchId: batch.id });

  const defaultPreset = PHOTOREACTION_OPTIMIZATION_PRESETS[0];
  apply({
    type: "optimize",
    input: {
      screeningId: screen.id,
      count: defaultPreset.count,
      analyte: defaultPreset.analyte,
      objectives: defaultPreset.objectives.map((objective) => ({ ...objective })),
    },
  });

  const validated = projectSchema.parse(project);
  validateProjectReferences(validated);
  const firstOpt = validated.optimizationRuns[0];
  if (!firstOpt || firstOpt.strategy !== "matern-ei" || firstOpt.modelConditions !== 8) {
    throw new Error("光还原多目标贝叶斯优化模板初始化未满足 8 组有效 GP-EI 建模要求。");
  }
  return validated;
}

const PHOTOREACTION_FACTOR_KEYS = new Set([
  "dipeaEquiv",
  "hoacEquiv",
  "sensitizerMg",
  "lightIntensityPct",
]);

export function isPhotoreactionProject(
  project: Pick<ReactionProject, "name" | "reaction" | "space">,
): boolean {
  const factorHits = project.space.factors.filter((factor) => PHOTOREACTION_FACTOR_KEYS.has(factor.key)).length;
  if (factorHits >= 2) return true;
  const reagentCodes = new Set(project.space.reagents.map((reagent) => reagent.code));
  if (reagentCodes.has("BP") && (reagentCodes.has("BPIN") || reagentCodes.has("DIPEA"))) return true;
  const text = `${project.name} ${project.reaction.name} ${project.reaction.reactants} ${project.reaction.product}`.toLowerCase();
  return (
    text.includes("二苯甲酮") ||
    text.includes("苯频哪醇") ||
    text.includes("四苯基乙二醇") ||
    text.includes("benzophenone") ||
    text.includes("benzopinacol")
  );
}

export interface PhotoreactionDispensingOptions {
  totalVolumeUl?: number;
  bpStockMolL?: number;
  psStockMgMl?: number;
  dipeaStockMolL?: number;
  hoacStockMolL?: number;
}

export interface PhotoreactionDispensingRow {
  conditionId: string;
  conditionNumber: string;
  position: string;
  replicate: number;
  solventCode: string;
  solventLabel: string;
  dipeaEquiv: number;
  hoacEquiv: number;
  sensitizerMg: number;
  lightIntensityPct: number;
  timeMin: number;
  conditionSummary: string;
  referenceMmol: number;
  bpStockUl: number;
  psStockUl: number;
  dipeaStockUl: number;
  hoacStockUl: number;
  pureSolventTopUpUl: number;
  totalVolumeUl: number;
  bpSolidMg: number;
  dipeaNeatUl: number;
  hoacNeatUl: number;
  sealingMode: string;
  hplcDilutionNote: string;
}

const BP_MW = 182.22;
const DIPEA_MW = 129.24;
const DIPEA_DENSITY = 0.742;
const HOAC_MW = 60.05;
const HOAC_DENSITY = 1.049;

const round1 = (value: number): number => Math.round(value * 10) / 10;

const SOLVENT_LABELS: Readonly<Record<string, string>> = {
  MECN: "超干乙腈 (MeCN)",
  IPROH: "无水异丙醇 (i-PrOH)",
};

const SEALING_MODE = "20 mL 带磁子旋盖西林瓶自动加盖密封（防乙腈挥发）";
const HPLC_DILUTION_NOTE = "反应后取 10 µL 反应液 + 990 µL HPLC 乙腈混匀（DF=100, 210 nm）";

export function buildPhotoreactionDispensingRows(
  batch: ExperimentBatch,
  options?: PhotoreactionDispensingOptions,
): PhotoreactionDispensingRow[] {
  const totalVolumeUl = options?.totalVolumeUl ?? 2000;
  const bpStockMolL = options?.bpStockMolL ?? 0.5;
  const psStockMgMl = options?.psStockMgMl ?? 20;
  const dipeaStockMolL = options?.dipeaStockMolL ?? 2.0;
  const hoacStockMolL = options?.hoacStockMolL ?? 4.0;
  const referenceMmol = batch.request.referenceMmol > 0 ? batch.request.referenceMmol : 0.2;

  if (
    !(totalVolumeUl > 0) ||
    !(bpStockMolL > 0) ||
    !(psStockMgMl > 0) ||
    !(dipeaStockMolL > 0) ||
    !(hoacStockMolL > 0)
  ) {
    throw new Error("母液浓度与目标定容总体积必须为正数。");
  }

  return batch.conditions.map((condition) => {
    const solventCode = typeof condition.values.solventCode === "string" ? condition.values.solventCode : "MECN";
    const solventLabel = SOLVENT_LABELS[solventCode] ?? solventCode;
    const dipeaEquiv = typeof condition.values.dipeaEquiv === "number" ? condition.values.dipeaEquiv : 2;
    const hoacEquiv = typeof condition.values.hoacEquiv === "number" ? condition.values.hoacEquiv : 8;
    const sensitizerMg = typeof condition.values.sensitizerMg === "number" ? condition.values.sensitizerMg : 2;
    const lightIntensityPct =
      typeof condition.values.lightIntensityPct === "number" ? condition.values.lightIntensityPct : 30;
    const timeMin = typeof condition.values.timeMin === "number" ? condition.values.timeMin : 120;

    const bpStockUl = round1((referenceMmol / bpStockMolL) * 1000);
    const psStockUl = round1((sensitizerMg / psStockMgMl) * 1000);
    const dipeaMmol = dipeaEquiv * referenceMmol;
    const hoacMmol = hoacEquiv * referenceMmol;
    const dipeaStockUl = round1((dipeaMmol / dipeaStockMolL) * 1000);
    const hoacStockUl = round1((hoacMmol / hoacStockMolL) * 1000);
    const pureSolventTopUpUl = round1(totalVolumeUl - (bpStockUl + psStockUl + dipeaStockUl + hoacStockUl));

    if (pureSolventTopUpUl < 0) {
      throw new Error(`${condition.number} 的母液分液体积总和超过目标总体积 ${totalVolumeUl} µL。`);
    }

    const bpSolidMg = round1(referenceMmol * BP_MW);
    const dipeaNeatUl = round1((dipeaMmol * DIPEA_MW) / DIPEA_DENSITY);
    const hoacNeatUl = round1((hoacMmol * HOAC_MW) / HOAC_DENSITY);

    const conditionSummary = `${solventCode} / DIPEA ${dipeaEquiv} eq / HOAc ${hoacEquiv} eq / 光敏剂 ${sensitizerMg} mg / 光强 ${lightIntensityPct}% / ${timeMin} min`;

    return {
      conditionId: condition.id,
      conditionNumber: condition.number,
      position: condition.position,
      replicate: condition.replicate,
      solventCode,
      solventLabel,
      dipeaEquiv,
      hoacEquiv,
      sensitizerMg,
      lightIntensityPct,
      timeMin,
      conditionSummary,
      referenceMmol,
      bpStockUl,
      psStockUl,
      dipeaStockUl,
      hoacStockUl,
      pureSolventTopUpUl,
      totalVolumeUl,
      bpSolidMg,
      dipeaNeatUl,
      hoacNeatUl,
      sealingMode: SEALING_MODE,
      hplcDilutionNote: HPLC_DILUTION_NOTE,
    };
  });
}

export function photoreactionDispensingTable(
  batch: ExperimentBatch,
  options?: PhotoreactionDispensingOptions,
): (string | number)[][] {
  const rows = buildPhotoreactionDispensingRows(batch, options);
  return [
    [
      "实验编号",
      "瓶位",
      "平行",
      "溶剂体系",
      "i-Pr2NEt (eq)",
      "HOAc (eq)",
      "光敏剂 (mg)",
      "光源功率 (%)",
      "照射时间 (min)",
      "条件摘要",
      "BP 母液 (µL)",
      "光敏剂母液 (µL)",
      "DIPEA 母液 (µL)",
      "HOAc 母液 (µL)",
      "纯溶剂补足 (µL)",
      "总体积 (µL)",
      "等效固体 BP (mg)",
      "等效纯 DIPEA (µL)",
      "等效纯 HOAc (µL)",
      "防挥发密封方式",
      "HPLC 取样说明",
    ],
    ...rows.map((row) => [
      row.conditionNumber,
      row.position,
      row.replicate,
      row.solventLabel,
      row.dipeaEquiv,
      row.hoacEquiv,
      row.sensitizerMg,
      row.lightIntensityPct,
      row.timeMin,
      row.conditionSummary,
      row.bpStockUl,
      row.psStockUl,
      row.dipeaStockUl,
      row.hoacStockUl,
      row.pureSolventTopUpUl,
      row.totalVolumeUl,
      row.bpSolidMg,
      row.dipeaNeatUl,
      row.hoacNeatUl,
      row.sealingMode,
      row.hplcDilutionNote,
    ]),
  ];
}
