/**
 * Phase 4 (`Design` / `/design`): Initial Design of Experiments (DoE) Scientific Engine.
 *
 * Clean-room TypeScript implementation following PyDOE (BSD-3-Clause), Box-Hunter
 * minimum-aberration fractional factorial tables, Plackett-Burman (1946) Hadamard/Paley
 * cyclic screening matrices, Maximin Latin Hypercube Sampling, and SciPy QMC / Joe-Kuo
 * base-2 Sobol low-discrepancy sequences (BSD-3-Clause).
 *
 * Strictly dedicated to Round-1 systematic experimental design (no Bayesian optimization).
 */

import type {
  DesignFactor,
  DesignMatrixRow,
  DesignPlanPayload,
  DesignPlanRequest,
  DispensingCalculation,
  DoEMethod,
  FixedConditionItem,
  ReagentSpec,
} from "./types.js";

export interface DesignAIAdapter {
  generate(
    system: string,
    messages: Array<{ role: "user" | "assistant"; content: string }>,
    maxTokens?: number,
    onProgress?: (progress: { type: "text" | "reasoning"; delta: string }) => void,
    responseFormat?: "json",
  ): Promise<string>;
}

export interface DesignPresetTemplate {
  id: string;
  label: string;
  badge: string;
  promptText: string;
  request: Omit<DesignPlanRequest, "projectId">;
}

export const MAX_FULL_FACTORIAL_RUNS = 256;

// ============================================================================
// Preset Chemistry Templates for 1-Click First-Round DoE Setup
// ============================================================================

export const DESIGN_PRESET_TEMPLATES: readonly DesignPresetTemplate[] = [
  {
    id: "hmf_dff_oxidation",
    label: "HMF → DFF 选择性氧化",
    badge: "催化氧化 · 混合变量",
    promptText:
      "帮我设计 HMF 到 DFF 选择性氧化的首轮实验，考察温度 60-110°C、时间 2-10h、催化剂用量 2-8 mol%、催化剂 CuBr2/Fe(NO3)3、溶剂 MeCN/DMSO，固定氧气 1 atm，转速 600 rpm",
    request: {
      title: "HMF → DFF 选择性有氧氧化首轮实验设计",
      objectiveText:
        "系统考察反应温度、时间、过渡金属催化剂种类及负载量、极性非质子溶剂对 HMF 选择性氧化生成 DFF（抑制过度氧化为 FFCA/FDCA）的影响。",
      reactionSmilesOrSummary: "OCC1=CC=C(C=O)O1 >> O=CC1=CC=C(C=O)O1 (HMF -> DFF, O2 / TEMPO)",
      method: "latin_hypercube",
      sampleCount: 12,
      centerPoints: 2,
      replicates: 1,
      randomize: true,
      seed: 202604,
      referenceScaleMmol: 0.25,
      totalVolumeUl: 2000,
      factors: [
        {
          key: "temperature",
          label: "反应温度",
          kind: "continuous",
          unit: "°C",
          min: 60,
          max: 110,
          numLevels: 2,
          role: "temperature",
        },
        {
          key: "time",
          label: "反应时间",
          kind: "continuous",
          unit: "h",
          min: 2,
          max: 10,
          numLevels: 2,
          role: "time",
        },
        {
          key: "catalyst_loading",
          label: "催化剂用量",
          kind: "continuous",
          unit: "mol%",
          min: 2,
          max: 8,
          numLevels: 2,
          role: "concentration",
        },
        {
          key: "catalyst",
          label: "金属催化剂",
          kind: "categorical",
          levels: ["CuBr2", "Fe(NO3)3"],
          role: "catalyst",
        },
        {
          key: "solvent",
          label: "反应溶剂",
          kind: "categorical",
          levels: ["MeCN", "DMSO"],
          role: "solvent",
        },
      ],
      fixedConditions: [
        { key: "oxidant_pressure", label: "氧气压力", value: 1, unit: "atm" },
        { key: "tempo_loading", label: "TEMPO 助催化剂", value: 5, unit: "mol%" },
        { key: "stirring_rpm", label: "磁力搅拌转速", value: 600, unit: "rpm" },
      ],
      reagents: [
        {
          code: "SUB-HMF",
          name: "5-羟甲基糠醛 (HMF)",
          smiles: "OCC1=CC=C(C=O)O1",
          molecularWeight: 126.11,
          stockConcentrationM: 0.5,
          equivalents: 1.0,
          isLimiting: true,
          role: "substrate",
        },
        {
          code: "CAT-TM",
          name: "过渡金属催化剂",
          molecularWeight: 223.35,
          stockConcentrationM: 0.1,
          equivalents: 0.05,
          role: "catalyst",
          factorKey: "catalyst_loading",
        },
        {
          code: "COCAT-TEMPO",
          name: "TEMPO 自由基助催化剂",
          smiles: "CC1(C)CCCC(C)(C)N1[O]",
          molecularWeight: 156.25,
          stockConcentrationM: 0.25,
          equivalents: 0.05,
          role: "reagent",
        },
        {
          code: "IS-BIPHENYL",
          name: "联苯 (HPLC 内标)",
          smiles: "c1ccc(-c2ccccc2)cc1",
          molecularWeight: 154.21,
          stockConcentrationM: 0.25,
          equivalents: 0.2,
          role: "internal_standard",
        },
        {
          code: "SOLV-MAIN",
          name: "主溶剂补足",
          molecularWeight: 41.05,
          densityGPerMl: 0.786,
          equivalents: 1,
          role: "solvent",
          factorKey: "solvent",
        },
      ],
    },
  },
  {
    id: "benzophenone_photoreduction",
    label: "二苯甲酮光还原",
    badge: "光化学 · Sobol QMC",
    promptText:
      "设计二苯甲酮光还原首轮实验，考察波长 365/395/420 nm、光照时间 15-120 min、底物浓度 0.02-0.10 M、溶剂 iPrOH/MeCN-iPrOH，固定氮气除氧 15 min 与 25°C",
    request: {
      title: "二苯甲酮光化学还原首轮实验设计",
      objectiveText:
        "探究激发波长、光照时长、底物浓度与氢供体溶剂体系对二苯甲酮还原生成二苯甲醇与频哪醇偶联副产物比例的分布规律。",
      reactionSmilesOrSummary: "O=C(c1ccccc1)c2ccccc2 >> OC(c1ccccc1)c2ccccc2 (hv, iPrOH)",
      method: "sobol",
      sampleCount: 8,
      centerPoints: 1,
      replicates: 1,
      randomize: true,
      seed: 365,
      referenceScaleMmol: 0.1,
      totalVolumeUl: 2000,
      factors: [
        {
          key: "wavelength",
          label: "LED 波长",
          kind: "discrete",
          unit: "nm",
          levels: [365, 395, 420],
          role: "wavelength",
        },
        {
          key: "time",
          label: "光照时间",
          kind: "continuous",
          unit: "min",
          min: 15,
          max: 120,
          numLevels: 2,
          role: "time",
        },
        {
          key: "concentration",
          label: "底物浓度",
          kind: "continuous",
          unit: "M",
          min: 0.02,
          max: 0.1,
          numLevels: 2,
          role: "concentration",
        },
        {
          key: "solvent",
          label: "溶剂体系",
          kind: "categorical",
          levels: ["iPrOH", "MeCN/iPrOH(1:1)"],
          role: "solvent",
        },
      ],
      fixedConditions: [
        { key: "degas", label: "N2 鼓泡除氧", value: 15, unit: "min" },
        { key: "led_power", label: "光源电功率", value: 15, unit: "W" },
        { key: "bath_temp", label: "恒温水浴温度", value: 25, unit: "°C" },
      ],
      reagents: [
        {
          code: "SUB-BP",
          name: "二苯甲酮 (Benzophenone)",
          smiles: "O=C(c1ccccc1)c2ccccc2",
          molecularWeight: 182.22,
          stockConcentrationM: 0.25,
          equivalents: 1.0,
          isLimiting: true,
          role: "substrate",
        },
        {
          code: "IS-NAPH",
          name: "萘 (HPLC 内标)",
          smiles: "c1ccc2ccccc2c1",
          molecularWeight: 128.17,
          stockConcentrationM: 0.2,
          equivalents: 0.25,
          role: "internal_standard",
        },
        {
          code: "SOLV-PR",
          name: "氢供体溶剂补足",
          molecularWeight: 60.1,
          densityGPerMl: 0.786,
          equivalents: 1,
          role: "solvent",
          factorKey: "solvent",
        },
      ],
    },
  },
  {
    id: "buchwald_hartwig_cn",
    label: "Buchwald-Hartwig 偶联",
    badge: "交叉偶联 · 部分因子",
    promptText:
      "设计 Buchwald-Hartwig C-N 偶联首轮筛选实验，考察温度 70-110°C、时间 4-16h、Pd催化剂用量 0.5-3.0 mol%、配体 RuPhos/BrettPhos、碱 NaOtBu/Cs2CO3",
    request: {
      title: "Buchwald-Hartwig C–N 交叉偶联首轮因子筛选",
      objectiveText:
        "利用最小低阶混杂部分因子设计快速识别温度、反应时间、钯负载量、富电子膦配体和强弱碱的主效应及关键二阶交互作用。",
      reactionSmilesOrSummary: "COc1ccc(Br)cc1 + C1COCCN1 >> COc1ccc(N2CCOCC2)cc1 (Pd / Ligand / Base)",
      method: "fractional_factorial",
      fractionPower: 2,
      centerPoints: 1,
      replicates: 1,
      randomize: true,
      seed: 108,
      referenceScaleMmol: 0.2,
      totalVolumeUl: 1500,
      factors: [
        {
          key: "temperature",
          label: "反应温度",
          kind: "continuous",
          unit: "°C",
          min: 70,
          max: 110,
          numLevels: 2,
          role: "temperature",
        },
        {
          key: "time",
          label: "反应时间",
          kind: "continuous",
          unit: "h",
          min: 4,
          max: 16,
          numLevels: 2,
          role: "time",
        },
        {
          key: "catalyst_loading",
          label: "Pd 催化剂用量",
          kind: "continuous",
          unit: "mol%",
          min: 0.5,
          max: 3.0,
          numLevels: 2,
          role: "concentration",
        },
        {
          key: "ligand",
          label: "膦配体",
          kind: "categorical",
          levels: ["RuPhos", "BrettPhos"],
          role: "catalyst",
        },
        {
          key: "base",
          label: "无机/有机碱",
          kind: "categorical",
          levels: ["NaOtBu", "Cs2CO3"],
          role: "additive",
        },
      ],
      fixedConditions: [
        { key: "atmosphere", label: "惰性保护气", value: "Ar" },
        { key: "amine_eq", label: "吗啉当量", value: 1.2, unit: "eq" },
        { key: "solvent_fixed", label: "无水溶剂", value: "1,4-Dioxane" },
      ],
      reagents: [
        {
          code: "SUB-ARYLBR",
          name: "4-溴苯甲醚",
          smiles: "COc1ccc(Br)cc1",
          molecularWeight: 187.03,
          densityGPerMl: 1.494,
          stockConcentrationM: 0.5,
          equivalents: 1.0,
          isLimiting: true,
          role: "substrate",
        },
        {
          code: "REG-MORPH",
          name: "吗啉 (Morpholine)",
          smiles: "C1COCCN1",
          molecularWeight: 87.12,
          densityGPerMl: 0.996,
          stockConcentrationM: 0.6,
          equivalents: 1.2,
          role: "reagent",
        },
        {
          code: "CAT-PD",
          name: "Pd(OAc)2 母液",
          molecularWeight: 224.51,
          stockConcentrationM: 0.04,
          equivalents: 0.02,
          role: "catalyst",
          factorKey: "catalyst_loading",
        },
        {
          code: "BASE-MAIN",
          name: "固体碱",
          molecularWeight: 96.11,
          equivalents: 1.5,
          role: "base",
          factorKey: "base",
        },
        {
          code: "SOLV-DIOX",
          name: "1,4-Dioxane 补足",
          molecularWeight: 88.11,
          densityGPerMl: 1.033,
          equivalents: 1,
          role: "solvent",
        },
      ],
    },
  },
];

// ============================================================================
// Deterministic Seeded PRNG & Rounding Utilities
// ============================================================================

export function createSeededRng(seed = 42): () => number {
  let state = (Math.trunc(seed) ^ 0x9e3779b9) >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundSmart(value: number, span?: number): number {
  if (!Number.isFinite(value)) return 0;
  const effectiveSpan = span !== undefined && span > 0 ? span : Math.abs(value) || 1;
  const decimals = effectiveSpan >= 50 ? 1 : effectiveSpan >= 5 ? 2 : effectiveSpan >= 0.5 ? 3 : 4;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function roundFixed(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

// ============================================================================
// Natural-Language Objective Parser (Deterministic + Optional DeepSeek JSON)
// ============================================================================

function splitCategoryTokens(raw: string): string[] {
  // Clean trailing punctuation or clauses before splitting by '/', '、', ',', '或', 'or'
  const cleaned = raw
    .replace(/[。；;！!？?].*$/, "")
    .replace(/\s*(?:固定|在\s*\d|考察|以及|并且|并).*$/, "")
    .trim();
  const tokens: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === "(" || ch === "（" || ch === "[") {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ")" || ch === "）" || ch === "]") {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (depth === 0 && (ch === "/" || ch === "、" || ch === "," || ch === "，")) {
      if (current.trim()) tokens.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) tokens.push(current.trim());

  const expanded = tokens.flatMap((token) =>
    token
      .split(/\s+(?:or|或)\s+/i)
      .map((item) => item.trim())
      .filter(Boolean),
  );
  return Array.from(new Set(expanded)).filter(
    (item) => item.length > 0 && item.length <= 40 && !/^\d+\s*-\s*\d+$/.test(item),
  );
}

export function parseNaturalLanguageDesignGoal(
  prompt: string,
  projectId = "default",
): DesignPlanRequest {
  const normalized = prompt.trim();
  const factors: DesignFactor[] = [];
  const fixedConditions: FixedConditionItem[] = [];
  const seenKeys = new Set<string>();

  const addFactor = (factor: DesignFactor): void => {
    if (seenKeys.has(factor.key)) return;
    seenKeys.add(factor.key);
    factors.push(factor);
  };

  // 1. Reaction / title extraction
  let reactionSummary = normalized || "首轮条件探索反应";
  let title = "首轮实验设计 (Initial DoE)";
  const zhTargetMatch =
    normalized.match(/(?:设计|研究|优化|探索)\s*([^，,。；;]+?)\s*(?:的)?(?:首轮实验|实验方案|因子筛选|条件|反应)/) ??
    normalized.match(/([A-Za-z0-9\u4e00-\u9fa5\-]+\s*(?:到|->|→|至|转化为)\s*[A-Za-z0-9\u4e00-\u9fa5\-]+[^，,。；;]*)/);
  const enTargetMatch = normalized.match(
    /(?:design|screen|explore|study)\s+(?:initial\s+experiments?\s+for\s+)?([^,.;]+?)(?:\s+varying|\s+exploring|\s+with|\s+at|$)/i,
  );
  if (zhTargetMatch?.[1]) {
    const core = zhTargetMatch[1].trim();
    title = `${core} · 首轮实验设计`;
    reactionSummary = core;
  } else if (enTargetMatch?.[1]) {
    const core = enTargetMatch[1].trim();
    title = `${core} - Initial DoE`;
    reactionSummary = core;
  }

  // Extract fixed clauses first so fixed values are not mistaken for factor ranges
  const fixedTempMatch = normalized.match(/(?:固定|恒定|fixed)\s*(?:反应)?(?:温度|temperature|temp)\s*[:：=]?\s*(-?\d+(?:\.\d+)?)\s*(?:°C|℃|C)\b/i);
  if (fixedTempMatch) {
    fixedConditions.push({
      key: "fixed_temperature",
      label: "固定温度",
      value: Number(fixedTempMatch[1]),
      unit: "°C",
    });
  }
  const fixedO2Match = normalized.match(/(?:固定)?\s*(?:氧气|O2|氮气|N2|氩气|Ar)\s*(\d+(?:\.\d+)?)\s*(atm|bar|MPa|min)/i);
  if (fixedO2Match) {
    fixedConditions.push({
      key: "atmosphere_condition",
      label: "气氛/气体条件",
      value: Number(fixedO2Match[1]),
      unit: fixedO2Match[2],
    });
  }
  const rpmMatch = normalized.match(/(?:转速|搅拌|stirring)\s*(\d{2,4})\s*rpm/i);
  if (rpmMatch) {
    fixedConditions.push({
      key: "stirring_rpm",
      label: "搅拌转速",
      value: Number(rpmMatch[1]),
      unit: "rpm",
    });
  }

  // 2. Continuous & discrete quantitative factors
  // Temperature range: e.g. "温度 60-110°C", "temperature 50 to 100 C"
  const tempRangeMatch = normalized.match(
    /(?:温度|temperature|temp)\s*[:：]?\s*(-?\d+(?:\.\d+)?)\s*(?:-|~|～|—|–|到|至|to)\s*(-?\d+(?:\.\d+)?)\s*(?:°C|℃|C)?/i,
  );
  if (tempRangeMatch) {
    const a = Number(tempRangeMatch[1]);
    const b = Number(tempRangeMatch[2]);
    addFactor({
      key: "temperature",
      label: "反应温度",
      kind: "continuous",
      unit: "°C",
      min: Math.min(a, b),
      max: Math.max(a, b),
      numLevels: 2,
      role: "temperature",
    });
  }

  // Time range: e.g. "时间 2-10h", "光照时间 15-120 min", "time 1-6 h"
  const timeRangeMatch = normalized.match(
    /(?:光照时间|反应时间|时间|时长|time)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:-|~|～|—|–|到|至|to)\s*(\d+(?:\.\d+)?)\s*(min|mins|分钟|h|hr|hrs|小时)/i,
  );
  if (timeRangeMatch) {
    const a = Number(timeRangeMatch[1]);
    const b = Number(timeRangeMatch[2]);
    const rawUnit = timeRangeMatch[3].toLowerCase();
    const unit = rawUnit.startsWith("m") || rawUnit === "分钟" ? "min" : "h";
    addFactor({
      key: "time",
      label: "反应时间",
      kind: "continuous",
      unit,
      min: Math.min(a, b),
      max: Math.max(a, b),
      numLevels: 2,
      role: "time",
    });
  }

  // Catalyst mol% range: e.g. "催化剂用量 1-5 mol%", "catalyst loading 0.5-3 mol%"
  const catMolPctMatch = normalized.match(
    /(?:催化剂(?:用量|负载量?)?|catalyst(?:\s+loading)?)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:-|~|～|—|–|到|至|to)\s*(\d+(?:\.\d+)?)\s*mol\s*%/i,
  );
  if (catMolPctMatch) {
    const a = Number(catMolPctMatch[1]);
    const b = Number(catMolPctMatch[2]);
    addFactor({
      key: "catalyst_loading",
      label: "催化剂用量",
      kind: "continuous",
      unit: "mol%",
      min: Math.min(a, b),
      max: Math.max(a, b),
      numLevels: 2,
      role: "concentration",
    });
  }

  // Concentration range: e.g. "浓度 0.02-0.10 M", "concentration 10-100 mM"
  const concRangeMatch = normalized.match(
    /(?:底物浓度|浓度|concentration|conc\.?)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:-|~|～|—|–|到|至|to)\s*(\d+(?:\.\d+)?)\s*(mM|M|mol\/L)/i,
  );
  if (concRangeMatch) {
    const a = Number(concRangeMatch[1]);
    const b = Number(concRangeMatch[2]);
    const unit = concRangeMatch[3] === "mM" ? "mM" : "M";
    addFactor({
      key: "concentration",
      label: "底物浓度",
      kind: "continuous",
      unit,
      min: Math.min(a, b),
      max: Math.max(a, b),
      numLevels: 2,
      role: "concentration",
    });
  }

  // Equivalents range: e.g. "当量 1.0-3.0 eq", "equivalents 1.2-2.5 equiv"
  const eqRangeMatch = normalized.match(
    /(?:试剂当量|碱当量|氧化剂当量|当量|equivalents?|equiv\.?|eq\.?)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:-|~|～|—|–|到|至|to)\s*(\d+(?:\.\d+)?)\s*(?:eq|equiv|当量)?/i,
  );
  if (eqRangeMatch) {
    const a = Number(eqRangeMatch[1]);
    const b = Number(eqRangeMatch[2]);
    addFactor({
      key: "equivalents",
      label: "试剂当量",
      kind: "continuous",
      unit: "eq",
      min: Math.min(a, b),
      max: Math.max(a, b),
      numLevels: 2,
      role: "equivalent",
    });
  }

  // Wavelength (continuous range or discrete slash list): e.g. "波长 365-455 nm" or "波长 365/395/420 nm"
  const waveDiscreteMatch = normalized.match(
    /(?:波长|wavelength)\s*[:：]?\s*(\d{3}(?:\s*[/、,]\s*\d{3})+)\s*nm/i,
  );
  const waveRangeMatch = normalized.match(
    /(?:波长|wavelength)\s*[:：]?\s*(\d{3})\s*(?:-|~|～|—|–|到|至|to)\s*(\d{3})\s*nm/i,
  );
  if (waveDiscreteMatch) {
    const nums = waveDiscreteMatch[1]
      .split(/[/、,]/)
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isFinite(v));
    if (nums.length >= 2) {
      addFactor({
        key: "wavelength",
        label: "激发波长",
        kind: "discrete",
        unit: "nm",
        levels: nums,
        role: "wavelength",
      });
    }
  } else if (waveRangeMatch) {
    const a = Number(waveRangeMatch[1]);
    const b = Number(waveRangeMatch[2]);
    addFactor({
      key: "wavelength",
      label: "激发波长",
      kind: "continuous",
      unit: "nm",
      min: Math.min(a, b),
      max: Math.max(a, b),
      numLevels: 2,
      role: "wavelength",
    });
  }

  // 3. Categorical factors (Catalyst, Solvent, Ligand, Base, Additive)
  const categoricalPatterns: Array<{
    key: string;
    label: string;
    role: DesignFactor["role"];
    regex: RegExp;
  }> = [
    {
      key: "catalyst",
      label: "催化剂",
      role: "catalyst",
      regex: /(?:金属催化剂|光催化剂|催化剂|catalyst)\s*(?!用量|负载|loading)[:：]?\s*([A-Za-z0-9()[\]\-+α-ωΑ-Ω\u4e00-\u9fa5]+(?:\s*[/]\s*[A-Za-z0-9()[\]\-+α-ωΑ-Ω\u4e00-\u9fa5]+)+)/i,
    },
    {
      key: "solvent",
      label: "溶剂",
      role: "solvent",
      regex: /(?:反应溶剂|溶剂体系|溶剂|solvent)\s*[:：]?\s*([A-Za-z0-9()[\]\-:+\u4e00-\u9fa5]+(?:\s*[/]\s*[A-Za-z0-9()[\]\-:+\u4e00-\u9fa5]+)+)/i,
    },
    {
      key: "ligand",
      label: "配体",
      role: "catalyst",
      regex: /(?:膦配体|配体|ligand)\s*[:：]?\s*([A-Za-z0-9()[\]\-+\u4e00-\u9fa5]+(?:\s*[/]\s*[A-Za-z0-9()[\]\-+\u4e00-\u9fa5]+)+)/i,
    },
    {
      key: "base",
      label: "碱",
      role: "additive",
      regex: /(?:无机碱|有机碱|碱|base)\s*(?!当量)[:：]?\s*([A-Za-z0-9()[\]\-+\u4e00-\u9fa5]+(?:\s*[/]\s*[A-Za-z0-9()[\]\-+\u4e00-\u9fa5]+)+)/i,
    },
    {
      key: "additive",
      label: "添加剂",
      role: "additive",
      regex: /(?:助催化剂|氧化剂|添加剂|additive|oxidant)\s*[:：]?\s*([A-Za-z0-9()[\]\-+\u4e00-\u9fa5]+(?:\s*[/]\s*[A-Za-z0-9()[\]\-+\u4e00-\u9fa5]+)+)/i,
    },
  ];

  for (const spec of categoricalPatterns) {
    const match = normalized.match(spec.regex);
    if (match?.[1]) {
      const levels = splitCategoryTokens(match[1]);
      if (levels.length >= 2) {
        addFactor({
          key: spec.key,
          label: spec.label,
          kind: "categorical",
          levels,
          role: spec.role,
        });
      }
    }
  }

  // Fallback smart preset / default factors if prompt was high-level only (e.g., "帮我设计 HMF 到 DFF 选择性氧化的首轮实验")
  if (factors.length === 0) {
    if (/hmf|dff|糠醛/i.test(normalized)) {
      const preset = DESIGN_PRESET_TEMPLATES[0].request;
      return {
        ...preset,
        projectId,
        objectiveText: normalized || preset.objectiveText,
      };
    }
    if (/二苯甲酮|benzophenone|光还原|photoreduction/i.test(normalized)) {
      const preset = DESIGN_PRESET_TEMPLATES[1].request;
      return {
        ...preset,
        projectId,
        objectiveText: normalized || preset.objectiveText,
      };
    }
    if (/buchwald|hartwig|偶联|coupling/i.test(normalized)) {
      const preset = DESIGN_PRESET_TEMPLATES[2].request;
      return {
        ...preset,
        projectId,
        objectiveText: normalized || preset.objectiveText,
      };
    }

    // Generic balanced 3-factor exploratory design
    addFactor({
      key: "temperature",
      label: "反应温度",
      kind: "continuous",
      unit: "°C",
      min: 40,
      max: 100,
      numLevels: 2,
      role: "temperature",
    });
    addFactor({
      key: "time",
      label: "反应时间",
      kind: "continuous",
      unit: "h",
      min: 2,
      max: 12,
      numLevels: 2,
      role: "time",
    });
    addFactor({
      key: "solvent",
      label: "反应溶剂",
      kind: "categorical",
      levels: ["MeCN", "DMF"],
      role: "solvent",
    });
  }

  // 4. Scale & Method selection from prompt cues
  const scaleMatch = normalized.match(/(\d+(?:\.\d+)?)\s*mmol/i);
  const referenceScaleMmol = scaleMatch ? Number(scaleMatch[1]) : 0.2;

  const volMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:mL|毫升)/i);
  const ulMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:uL|μL|µL|微升)/i);
  const totalVolumeUl = ulMatch
    ? Number(ulMatch[1])
    : volMatch
      ? Math.round(Number(volMatch[1]) * 1000)
      : 2000;

  let method: DoEMethod = "latin_hypercube";
  if (/全因子|full[\s_-]*factorial/i.test(normalized)) {
    method = "full_factorial";
  } else if (/部分因子|fractional[\s_-]*factorial/i.test(normalized)) {
    method = "fractional_factorial";
  } else if (/plackett|burman|\bpb\b/i.test(normalized)) {
    method = "plackett_burman";
  } else if (/sobol|准蒙特卡洛|低差异/i.test(normalized)) {
    method = "sobol";
  } else if (/拉丁超立方|latin[\s_-]*hypercube|\blhs\b/i.test(normalized)) {
    method = "latin_hypercube";
  } else if (factors.length <= 3) {
    method = "full_factorial";
  } else if (factors.every((f) => (f.levels?.length ?? f.numLevels ?? 2) === 2) && factors.length >= 5) {
    method = "fractional_factorial";
  }

  // Default matching reagents so dispensing table works out-of-the-box
  const reagents: ReagentSpec[] = [
    {
      code: "SUB-01",
      name: /hmf/i.test(normalized) ? "5-羟甲基糠醛 (HMF)" : "限制性底物 (Substrate)",
      smiles: /hmf/i.test(normalized) ? "OCC1=CC=C(C=O)O1" : undefined,
      molecularWeight: /hmf/i.test(normalized) ? 126.11 : 150.0,
      stockConcentrationM: 0.5,
      equivalents: 1.0,
      isLimiting: true,
      role: "substrate",
    },
  ];
  if (factors.some((f) => f.key === "catalyst" || f.key === "catalyst_loading")) {
    reagents.push({
      code: "CAT-01",
      name: "催化剂母液",
      molecularWeight: 223.35,
      stockConcentrationM: 0.1,
      equivalents: 0.05,
      role: "catalyst",
      factorKey: factors.some((f) => f.key === "catalyst_loading") ? "catalyst_loading" : "catalyst",
    });
  }
  reagents.push({
    code: "IS-01",
    name: "联苯 (HPLC 定量内标)",
    molecularWeight: 154.21,
    stockConcentrationM: 0.25,
    equivalents: 0.2,
    role: "internal_standard",
  });
  reagents.push({
    code: "SOLV-01",
    name: "反应溶剂补足",
    molecularWeight: 41.05,
    densityGPerMl: 0.786,
    equivalents: 1,
    role: "solvent",
    factorKey: factors.some((f) => f.key === "solvent") ? "solvent" : undefined,
  });

  return {
    projectId,
    title,
    objectiveText: normalized || title,
    reactionSmilesOrSummary: reactionSummary,
    method,
    factors,
    fixedConditions,
    reagents,
    referenceScaleMmol,
    totalVolumeUl,
    sampleCount: method === "sobol" ? 8 : 12,
    centerPoints: factors.some((f) => f.kind === "continuous") ? 2 : 0,
    replicates: 1,
    randomize: true,
    seed: 42,
  };
}

export async function parseNaturalLanguageDesignGoalWithAI(
  prompt: string,
  ai?: DesignAIAdapter,
  projectId = "default",
): Promise<DesignPlanRequest> {
  const deterministic = parseNaturalLanguageDesignGoal(prompt, projectId);
  if (!ai) return deterministic;

  try {
    const systemPrompt = [
      "You are an expert chemical Design of Experiments (DoE) planner.",
      "Extract strictly first-round experimental design parameters (NOT Bayesian optimization) into valid JSON.",
      "JSON schema: {",
      '  "title": string,',
      '  "reactionSmilesOrSummary": string,',
      '  "method": "full_factorial" | "fractional_factorial" | "plackett_burman" | "latin_hypercube" | "sobol",',
      '  "factors": Array<{ "key": string, "label": string, "kind": "continuous" | "discrete" | "categorical", "unit"?: string, "min"?: number, "max"?: number, "levels"?: Array<string | number>, "role"?: string }>,',
      '  "fixedConditions": Array<{ "key": string, "label": string, "value": string | number, "unit"?: string }>',
      "}",
    ].join("\n");

    const raw = await ai.generate(
      systemPrompt,
      [{ role: "user", content: prompt }],
      900,
      undefined,
      "json",
    );
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    const parsed = JSON.parse(cleaned) as Partial<DesignPlanRequest>;

    const validMethods: ReadonlySet<string> = new Set([
      "full_factorial",
      "fractional_factorial",
      "plackett_burman",
      "latin_hypercube",
      "sobol",
    ]);

    const aiFactors = Array.isArray(parsed.factors)
      ? parsed.factors.filter(
          (f): f is DesignFactor =>
            Boolean(f && typeof f.key === "string" && typeof f.label === "string") &&
            ((f.kind === "continuous" && typeof f.min === "number" && typeof f.max === "number") ||
              ((f.kind === "categorical" || f.kind === "discrete") &&
                Array.isArray(f.levels) &&
                f.levels.length >= 2)),
        )
      : [];

    return {
      ...deterministic,
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : deterministic.title,
      reactionSmilesOrSummary:
        typeof parsed.reactionSmilesOrSummary === "string" && parsed.reactionSmilesOrSummary.trim()
          ? parsed.reactionSmilesOrSummary.trim()
          : deterministic.reactionSmilesOrSummary,
      method:
        typeof parsed.method === "string" && validMethods.has(parsed.method)
          ? (parsed.method as DoEMethod)
          : deterministic.method,
      factors: aiFactors.length > 0 ? aiFactors : deterministic.factors,
      fixedConditions:
        Array.isArray(parsed.fixedConditions) && parsed.fixedConditions.length > 0
          ? parsed.fixedConditions
          : deterministic.fixedConditions,
    };
  } catch {
    return deterministic;
  }
}

// ============================================================================
// 1. Full Factorial Generator
// ============================================================================

function getFactorGridLevels(factor: DesignFactor): Array<number | string> {
  if ((factor.kind === "categorical" || factor.kind === "discrete") && factor.levels && factor.levels.length > 0) {
    return [...factor.levels];
  }
  const min = factor.min ?? 0;
  const max = factor.max ?? (min + 1);
  const count = Math.max(2, Math.min(10, Math.trunc(factor.numLevels ?? 2)));
  if (count === 1 || max === min) return [min];
  const span = max - min;
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(roundSmart(min + (i * span) / (count - 1), span));
  }
  return out;
}

function getFactorTwoCornerLevels(
  factor: DesignFactor,
  warnings: string[],
): [number | string, number | string] {
  if ((factor.kind === "categorical" || factor.kind === "discrete") && factor.levels && factor.levels.length > 0) {
    if (factor.levels.length === 1) {
      return [factor.levels[0], factor.levels[0]];
    }
    if (factor.levels.length > 2) {
      warnings.push(
        `二水平筛选设计将因子「${factor.label}」投影至首尾两水平 (${String(factor.levels[0])} vs ${String(factor.levels[factor.levels.length - 1])})；如需考察全部 ${factor.levels.length} 水平请选用全因子、拉丁超立方或 Sobol 采样。`,
      );
    }
    return [factor.levels[0], factor.levels[factor.levels.length - 1]];
  }
  const min = factor.min ?? 0;
  const max = factor.max ?? (min + 1);
  return [roundSmart(min, max - min), roundSmart(max, max - min)];
}

function getFactorCenterValue(factor: DesignFactor): number | string {
  if ((factor.kind === "categorical" || factor.kind === "discrete") && factor.levels && factor.levels.length > 0) {
    if (factor.kind === "discrete" && factor.levels.every((v) => typeof v === "number")) {
      const sorted = [...(factor.levels as number[])].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    }
    return factor.levels[0];
  }
  const min = factor.min ?? 0;
  const max = factor.max ?? (min + 1);
  return roundSmart((min + max) / 2, max - min);
}

function generateFullFactorialRows(
  factors: DesignFactor[],
  warnings: string[],
): Array<Record<string, number | string>> {
  if (factors.length === 0) return [];
  const grids = factors.map((f) => getFactorGridLevels(f));
  const totalProduct = grids.reduce((acc, g) => acc * g.length, 1);

  if (totalProduct > MAX_FULL_FACTORIAL_RUNS) {
    warnings.push(
      `全因子组合总数 (${totalProduct}) 超过单轮安全上限 ${MAX_FULL_FACTORIAL_RUNS}，已截断前 ${MAX_FULL_FACTORIAL_RUNS} 组；建议改用部分因子、拉丁超立方或 Sobol 采样。`,
    );
  }

  const rows: Array<Record<string, number | string>> = [];
  const current: Record<string, number | string> = {};

  const backtrack = (idx: number): void => {
    if (rows.length >= MAX_FULL_FACTORIAL_RUNS) return;
    if (idx === factors.length) {
      rows.push({ ...current });
      return;
    }
    const key = factors[idx].key;
    for (const val of grids[idx]) {
      if (rows.length >= MAX_FULL_FACTORIAL_RUNS) break;
      current[key] = val;
      backtrack(idx + 1);
    }
  };

  backtrack(0);
  return rows;
}

// ============================================================================
// 2. Box-Hunter Minimum-Aberration 2^(k-p) Fractional Factorial Generator
// ============================================================================

/**
 * Standard Box, Hunter & Hunter minimum-aberration generator masks over base columns A, B, C...
 * Bit i in mask indicates base column i participates in the product for generated column.
 */
const BOX_HUNTER_GENERATORS: Readonly<Record<string, readonly number[]>> = {
  // k = 3, p = 1 (base m = 2: A=1, B=2): C = AB (Res III)
  "3-1": [0b011],
  // k = 4, p = 1 (m = 3): D = ABC (Res IV)
  "4-1": [0b111],
  // k = 5, p = 1 (m = 4): E = ABCD (Res V)
  "5-1": [0b1111],
  // k = 5, p = 2 (m = 3): D = AB, E = AC (Res III)
  "5-2": [0b011, 0b101],
  // k = 6, p = 1 (m = 5): F = ABCDE (Res VI)
  "6-1": [0b11111],
  // k = 6, p = 2 (m = 4): E = ABC, F = BCD (Res IV)
  "6-2": [0b0111, 0b1110],
  // k = 6, p = 3 (m = 3): D = AB, E = AC, F = BC (Res III)
  "6-3": [0b011, 0b101, 0b110],
  // k = 7, p = 1 (m = 6): G = ABCDEF (Res VII)
  "7-1": [0b111111],
  // k = 7, p = 2 (m = 5): F = ABCD, G = ABDE (Res IV)
  "7-2": [0b01111, 0b11011],
  // k = 7, p = 3 (m = 4): E = ABC, F = BCD, G = ACD (Res IV)
  "7-3": [0b0111, 0b1110, 0b1101],
  // k = 7, p = 4 (m = 3): D = AB, E = AC, F = BC, G = ABC (Res III)
  "7-4": [0b011, 0b101, 0b110, 0b111],
  // k = 8, p = 2 (m = 6): G = ABCD, H = ABEF (Res V)
  "8-2": [0b001111, 0b110011],
  // k = 8, p = 3 (m = 5): F = ABC, G = ABD, H = BCDE (Res IV)
  "8-3": [0b00111, 0b01011, 0b11110],
  // k = 8, p = 4 (m = 4): E = BCD, F = ACD, G = ABD, H = ABC (Res IV!)
  "8-4": [0b1110, 0b1101, 0b1011, 0b0111],
};

function popcount(x: number): number {
  let n = x >>> 0;
  let c = 0;
  while (n !== 0) {
    n &= n - 1;
    c += 1;
  }
  return c;
}

function factorLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

function maskToLetters(mask: number, totalCols: number): string {
  let out = "";
  for (let i = 0; i < totalCols; i += 1) {
    if ((mask & (1 << i)) !== 0) {
      out += factorLetter(i);
    }
  }
  return out || "I";
}

function toRomanResolution(res: number): string {
  const map: Record<number, string> = {
    3: "III",
    4: "IV",
    5: "V",
    6: "VI",
    7: "VII",
    8: "VIII",
  };
  return map[res] ?? String(res);
}

function buildFallbackGeneratorMasks(baseCols: number, p: number): number[] {
  // Enumerate all interaction masks of weight >= 2 over baseCols, preferring higher weight first for maximum resolution
  const candidates: number[] = [];
  const limit = 1 << baseCols;
  for (let mask = 3; mask < limit; mask += 1) {
    if (popcount(mask) >= 2) {
      candidates.push(mask);
    }
  }
  candidates.sort((a, b) => popcount(b) - popcount(a) || a - b);
  return candidates.slice(0, p);
}

export function generateFractionalFactorialCodedMatrix(
  k: number,
  requestedFractionPower?: number,
): { codedMatrix: number[][]; resolutionNote: string; resolution: number } {
  if (k <= 2) {
    // Degenerates to full 2^k factorial
    const nRuns = 1 << Math.max(1, k);
    const coded: number[][] = [];
    for (let r = 0; r < nRuns; r += 1) {
      const row: number[] = [];
      for (let j = 0; j < k; j += 1) {
        row.push(((r >> j) & 1) === 0 ? -1 : 1);
      }
      coded.push(row);
    }
    return {
      codedMatrix: coded,
      resolution: 99,
      resolutionNote: `2^${k} Full Two-Level Factorial (${nRuns} runs, full resolution - no main/interaction aliasing)`,
    };
  }

  // Choose valid p so baseCols m = k - p >= 2 and 2^m - 1 >= k
  let p = requestedFractionPower ?? (k >= 5 ? 2 : 1);
  p = Math.max(1, Math.min(k - 2, Math.trunc(p)));
  while (k - p < 2 || (1 << (k - p)) - 1 < k) {
    p -= 1;
    if (p <= 0) break;
  }
  if (p <= 0) {
    return generateFractionalFactorialCodedMatrix(2);
  }

  const m = k - p;
  const key = `${k}-${p}`;
  const baseGenerators = BOX_HUNTER_GENERATORS[key]
    ? [...BOX_HUNTER_GENERATORS[key]]
    : buildFallbackGeneratorMasks(m, p);

  // Full word masks in 0..k-1 space: generator g (0..p-1) defines column (m + g) = product(baseGenerators[g])
  // So defining word W_g = baseGenerators[g] | (1 << (m + g))
  const definingWords = baseGenerators.map((baseMask, g) => baseMask | (1 << (m + g)));

  // Compute complete defining contrast subgroup (2^p - 1 words) to determine exact Resolution
  let minWordLen = k + 1;
  const allWords: string[] = [];
  const subgroupSize = 1 << p;
  for (let subset = 1; subset < subgroupSize; subset += 1) {
    let combinedMask = 0;
    for (let g = 0; g < p; g += 1) {
      if ((subset & (1 << g)) !== 0) {
        combinedMask ^= definingWords[g];
      }
    }
    const weight = popcount(combinedMask);
    if (weight > 0 && weight < minWordLen) {
      minWordLen = weight;
    }
    allWords.push(maskToLetters(combinedMask, k));
  }

  const generatorEqs = baseGenerators.map(
    (baseMask, g) => `${factorLetter(m + g)} = ${maskToLetters(baseMask, m)}`,
  );

  const nRuns = 1 << m;
  const codedMatrix: number[][] = [];
  for (let r = 0; r < nRuns; r += 1) {
    const row: number[] = new Array(k);
    for (let j = 0; j < m; j += 1) {
      row[j] = ((r >> j) & 1) === 0 ? -1 : 1;
    }
    for (let g = 0; g < p; g += 1) {
      let prod = 1;
      const mask = baseGenerators[g];
      for (let j = 0; j < m; j += 1) {
        if ((mask & (1 << j)) !== 0) {
          prod *= row[j];
        }
      }
      row[m + g] = prod;
    }
    codedMatrix.push(row);
  }

  const roman = toRomanResolution(minWordLen);
  const aliasExplain =
    minWordLen <= 3
      ? "主效应与二阶交互作用存在混杂 (Main effects aliased with 2FI)，适合首轮快速因子筛选"
      : minWordLen === 4
        ? "全部主效应与二阶交互作用正交无混杂，二阶交互作用之间相互混杂 (Main effects clear of 2FI; 2FIs aliased with 2FIs)"
        : "全部主效应与二阶交互作用均可独立无混杂估计 (All main effects and 2FIs clear)";

  const definingPreview = allWords.slice(0, 7).join(" = ");
  const resolutionNote = `2^(${k}-${p}) Fractional Factorial (${nRuns} base runs, Resolution ${roman}; Generators: ${generatorEqs.join(", ")}; Defining relation: I = ${definingPreview}${allWords.length > 7 ? " = ..." : ""}; ${aliasExplain})`;

  return {
    codedMatrix,
    resolution: minWordLen,
    resolutionNote,
  };
}

// ============================================================================
// 3. Plackett-Burman Hadamard / Paley Cyclic Screening Generator (N=4..24)
// ============================================================================

/**
 * Generates authentic Plackett & Burman (1946) cyclic first rows of length N - 1:
 * - For N in {4, 8, 12, 20, 24}: Paley (1933) quadratic-residue construction over GF(q), q = N - 1 prime, q === 3 (mod 4).
 * - For N = 16: Plackett-Burman maximal-length LFSR sequence over GF(2^4) (x^4 + x^3 + 1).
 * Every generated N x (N - 1) coded matrix H satisfies exact Hadamard orthogonality:
 *   sum_i H_{i,a} = 0  and  sum_i H_{i,a} H_{i,b} = 0  for all a != b!
 */
function buildPlackettBurmanFirstRow(runCountN: 4 | 8 | 12 | 16 | 20 | 24): number[] {
  if (runCountN === 16) {
    return [1, 1, 1, 1, -1, 1, -1, 1, 1, -1, -1, 1, -1, -1, -1];
  }
  const q = runCountN - 1;
  const residues = new Set<number>();
  for (let x = 1; x < q; x += 1) {
    residues.add((x * x) % q);
  }
  const row: number[] = new Array(q);
  row[0] = 1;
  for (let i = 1; i < q; i += 1) {
    row[i] = residues.has(i) ? 1 : -1;
  }
  return row;
}

export function generatePlackettBurmanCodedMatrix(
  k: number,
  requestedRuns?: number,
): { codedMatrix: number[][]; runCountN: number; resolutionNote: string } {
  const supportedSizes: Array<4 | 8 | 12 | 16 | 20 | 24> = [4, 8, 12, 16, 20, 24];
  const minNeeded = Math.max(4, k + 1);
  const target = requestedRuns && requestedRuns >= minNeeded ? requestedRuns : minNeeded;
  const chosenN = supportedSizes.find((n) => n >= target) ?? 24;
  const colsAvailable = chosenN - 1;
  const effectiveCols = Math.min(k, colsAvailable);

  const firstRow = buildPlackettBurmanFirstRow(chosenN);
  const q = chosenN - 1;
  const codedMatrix: number[][] = [];

  // q cyclic right-shifts of firstRow
  for (let r = 0; r < q; r += 1) {
    const row: number[] = new Array(effectiveCols);
    for (let c = 0; c < effectiveCols; c += 1) {
      const idx = (c - r + q) % q;
      row[c] = firstRow[idx];
    }
    codedMatrix.push(row);
  }
  // N-th all-minus-one row completing the Hadamard core
  codedMatrix.push(new Array(effectiveCols).fill(-1));

  return {
    codedMatrix,
    runCountN: chosenN,
    resolutionNote: `Plackett-Burman Hadamard Screening (N = ${chosenN} runs for ${effectiveCols} factors, Resolution III orthogonal main-effect design; H^T H = ${chosenN} I)`,
  };
}

// ============================================================================
// 4. Maximin Space-Filling Latin Hypercube Sampling (LHS)
// ============================================================================

export function generateLatinHypercubeUnitMatrix(
  sampleCount: number,
  dimensions: number,
  seed = 42,
): number[][] {
  const n = Math.max(2, Math.trunc(sampleCount));
  const d = Math.max(1, Math.trunc(dimensions));
  const rng = createSeededRng(seed);
  const candidateTrials = 24;

  let bestMatrix: number[][] = [];
  let bestMinDistSq = -1;

  for (let trial = 0; trial < candidateTrials; trial += 1) {
    const candidate: number[][] = Array.from({ length: n }, () => new Array<number>(d));

    for (let col = 0; col < d; col += 1) {
      // Fisher-Yates permutation of strata 0..n-1
      const perm = Array.from({ length: n }, (_, idx) => idx);
      for (let i = n - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = perm[i];
        perm[i] = perm[j];
        perm[j] = tmp;
      }
      for (let row = 0; row < n; row += 1) {
        // Interior jitter in [0.15, 0.85] within each stratum [perm[row]/n, (perm[row]+1)/n)
        const jitter = 0.15 + 0.7 * rng();
        candidate[row][col] = (perm[row] + jitter) / n;
      }
    }

    // Evaluate minimum pairwise Euclidean distance squared
    let minDistSq = Number.POSITIVE_INFINITY;
    for (let a = 0; a < n; a += 1) {
      for (let b = a + 1; b < n; b += 1) {
        let distSq = 0;
        for (let col = 0; col < d; col += 1) {
          const diff = candidate[a][col] - candidate[b][col];
          distSq += diff * diff;
        }
        if (distSq < minDistSq) {
          minDistSq = distSq;
        }
      }
    }

    if (minDistSq > bestMinDistSq) {
      bestMinDistSq = minDistSq;
      bestMatrix = candidate;
    }
  }

  return bestMatrix;
}

// ============================================================================
// 5. Authentic Joe-Kuo Base-2 Sobol Quasi-Monte Carlo Sequence (Up to 16D)
// ============================================================================

interface JoeKuoPolynomialSpec {
  /** Degree s of primitive polynomial over GF(2). */
  readonly s: number;
  /** Encoded interior coefficients a = sum_{j=1}^{s-1} a_j * 2^{s-1-j}. */
  readonly a: number;
  /** Initial odd direction numerators m_1 .. m_s (m_k < 2^k). */
  readonly m: readonly number[];
}

/**
 * Exact Joe & Kuo (`new-joe-kuo-6.21201`) primitive polynomials & direction numbers
 * for dimensions 2..16 (dimension 1 is the canonical base-2 van der Corput radical inverse).
 */
const JOE_KUO_SOBOL_TABLE_D2_TO_D16: readonly JoeKuoPolynomialSpec[] = [
  { s: 1, a: 0, m: [1] }, // Dim 2: x + 1
  { s: 2, a: 1, m: [1, 3] }, // Dim 3: x^2 + x + 1
  { s: 3, a: 1, m: [1, 3, 1] }, // Dim 4: x^3 + x + 1
  { s: 3, a: 2, m: [1, 1, 1] }, // Dim 5: x^3 + x^2 + 1
  { s: 4, a: 1, m: [1, 1, 3, 3] }, // Dim 6: x^4 + x + 1
  { s: 4, a: 4, m: [1, 3, 5, 13] }, // Dim 7: x^4 + x^3 + 1
  { s: 5, a: 2, m: [1, 1, 5, 5, 17] }, // Dim 8: x^5 + x^2 + 1
  { s: 5, a: 4, m: [1, 1, 5, 5, 5] }, // Dim 9: x^5 + x^3 + 1
  { s: 5, a: 7, m: [1, 1, 7, 11, 19] }, // Dim 10: x^5 + x^3 + x^2 + x + 1
  { s: 5, a: 11, m: [1, 1, 5, 1, 1] }, // Dim 11: x^5 + x^4 + x^2 + x + 1
  { s: 5, a: 13, m: [1, 1, 1, 3, 11] }, // Dim 12: x^5 + x^4 + x^3 + x + 1
  { s: 5, a: 14, m: [1, 3, 5, 5, 31] }, // Dim 13: x^5 + x^4 + x^3 + x^2 + 1
  { s: 6, a: 1, m: [1, 3, 3, 9, 7, 49] }, // Dim 14: x^6 + x + 1
  { s: 6, a: 13, m: [1, 1, 1, 15, 21, 21] }, // Dim 15: x^6 + x^4 + x^3 + x + 1
  { s: 6, a: 16, m: [1, 3, 1, 13, 27, 49] }, // Dim 16: x^6 + x^5 + 1
];

function buildSobolDirectionNumbers(dimIndex: number): Uint32Array {
  const V = new Uint32Array(33); // 1-indexed 1..32
  if (dimIndex === 0) {
    for (let k = 1; k <= 32; k += 1) {
      V[k] = (1 << (32 - k)) >>> 0;
    }
    return V;
  }

  const spec =
    JOE_KUO_SOBOL_TABLE_D2_TO_D16[(dimIndex - 1) % JOE_KUO_SOBOL_TABLE_D2_TO_D16.length];
  const { s, a, m } = spec;

  for (let k = 1; k <= s; k += 1) {
    V[k] = (m[k - 1] << (32 - k)) >>> 0;
  }
  for (let k = s + 1; k <= 32; k += 1) {
    let val = (V[k - s] ^ (V[k - s] >>> s)) >>> 0;
    for (let j = 1; j <= s - 1; j += 1) {
      if (((a >>> (s - 1 - j)) & 1) !== 0) {
        val = (val ^ V[k - j]) >>> 0;
      }
    }
    V[k] = val >>> 0;
  }
  return V;
}

/**
 * Generates an authentic N x D base-2 Joe-Kuo Sobol low-discrepancy unit matrix in [0, 1)^D.
 * When `seed !== 0`, applies a deterministic Matousek/Owen base-2 digital XOR shift, which
 * strictly preserves all dyadic (t, m, s)-net balance properties while avoiding the raw (0,...,0) corner.
 */
export function generateSobolUnitMatrix(
  sampleCount: number,
  dimensions: number,
  seed = 42,
): number[][] {
  const n = Math.max(1, Math.trunc(sampleCount));
  const d = Math.max(1, Math.min(16, Math.trunc(dimensions)));
  const directionTables = Array.from({ length: d }, (_, dim) => buildSobolDirectionNumbers(dim));

  const digitalShifts = new Uint32Array(d);
  if (seed !== 0) {
    const rng = createSeededRng(seed);
    for (let dim = 0; dim < d; dim += 1) {
      digitalShifts[dim] = Math.floor(rng() * 4294967296) >>> 0;
    }
  }

  const out: number[][] = [];
  for (let idx = 0; idx < n; idx += 1) {
    const point: number[] = new Array(d);
    for (let dim = 0; dim < d; dim += 1) {
      const V = directionTables[dim];
      let x = 0;
      let m = idx >>> 0;
      let bitPos = 1;
      while (m !== 0 && bitPos <= 32) {
        if ((m & 1) !== 0) {
          x = (x ^ V[bitPos]) >>> 0;
        }
        m >>>= 1;
        bitPos += 1;
      }
      const shifted = (x ^ digitalShifts[dim]) >>> 0;
      point[dim] = shifted / 4294967296;
    }
    out.push(point);
  }
  return out;
}

function mapUnitVectorToFactorValues(
  unitRow: readonly number[],
  factors: readonly DesignFactor[],
): Record<string, number | string> {
  const values: Record<string, number | string> = {};
  for (let j = 0; j < factors.length; j += 1) {
    const factor = factors[j];
    const u = Math.max(0, Math.min(0.999999999, unitRow[j] ?? 0.5));
    if (
      (factor.kind === "categorical" || factor.kind === "discrete") &&
      factor.levels &&
      factor.levels.length > 0
    ) {
      const levelIdx = Math.min(factor.levels.length - 1, Math.floor(u * factor.levels.length));
      values[factor.key] = factor.levels[levelIdx];
    } else {
      const min = factor.min ?? 0;
      const max = factor.max ?? (min + 1);
      values[factor.key] = roundSmart(min + u * (max - min), max - min);
    }
  }
  return values;
}

// ============================================================================
// Reagent Stoichiometry & Dispensing Calculator
// ============================================================================

export function calculateRowDispensing(
  factorValues: Record<string, number | string>,
  factors: readonly DesignFactor[],
  reagents: readonly ReagentSpec[],
  referenceScaleMmol: number,
  totalVolumeUl?: number,
): DispensingCalculation[] {
  if (reagents.length === 0) return [];
  const scaleMmol = referenceScaleMmol > 0 ? referenceScaleMmol : 0.2;
  const limitingReagent = reagents.find((r) => r.isLimiting) ?? reagents[0];
  const limitingEq = limitingReagent && limitingReagent.equivalents > 0 ? limitingReagent.equivalents : 1.0;

  const factorByKey = new Map(factors.map((f) => [f.key, f]));
  const nonSolventCalcs: Array<{ index: number; calc: DispensingCalculation }> = [];
  const solventIndices: number[] = [];

  reagents.forEach((reagent, index) => {
    if (reagent.role === "solvent") {
      solventIndices.push(index);
      return;
    }

    let effectiveEq = reagent.equivalents;
    let resolvedName = reagent.name;

    if (reagent.factorKey && factorValues[reagent.factorKey] !== undefined) {
      const factorVal = factorValues[reagent.factorKey];
      const linkedFactor = factorByKey.get(reagent.factorKey);
      if (typeof factorVal === "number") {
        const unit = (linkedFactor?.unit ?? "").toLowerCase();
        if (unit.includes("mol%")) {
          effectiveEq = factorVal / 100;
        } else if (unit === "eq" || unit === "equiv" || linkedFactor?.role === "equivalent") {
          effectiveEq = factorVal;
        }
      } else if (typeof factorVal === "string" && factorVal.trim()) {
        resolvedName = `${reagent.name} (${factorVal})`;
      }
    }

    // Also annotate categorical catalyst/base/ligand if matching role without explicit numerical factorKey
    if (!reagent.factorKey && reagent.role === "catalyst" && typeof factorValues.catalyst === "string") {
      resolvedName = `${reagent.name} (${factorValues.catalyst})`;
    } else if (!reagent.factorKey && reagent.role === "base" && typeof factorValues.base === "string") {
      resolvedName = `${reagent.name} (${factorValues.base})`;
    }

    const amountMmol = roundFixed(scaleMmol * (effectiveEq / limitingEq), 4);
    const massMg =
      reagent.molecularWeight && reagent.molecularWeight > 0
        ? roundFixed(amountMmol * reagent.molecularWeight, 2)
        : undefined;
    const pureVolumeUl =
      massMg !== undefined && reagent.densityGPerMl && reagent.densityGPerMl > 0
        ? roundFixed(massMg / reagent.densityGPerMl, 2)
        : undefined;
    const stockVolumeUl =
      reagent.stockConcentrationM && reagent.stockConcentrationM > 0
        ? roundFixed((amountMmol / reagent.stockConcentrationM) * 1000, 1)
        : undefined;

    nonSolventCalcs.push({
      index,
      calc: {
        reagentCode: reagent.code,
        reagentName: resolvedName,
        amountMmol,
        massMg,
        pureVolumeUl,
        stockVolumeUl,
      },
    });
  });

  const results: DispensingCalculation[] = new Array(reagents.length);
  let consumedVolumeUl = 0;
  for (const item of nonSolventCalcs) {
    results[item.index] = item.calc;
    consumedVolumeUl += item.calc.stockVolumeUl ?? item.calc.pureVolumeUl ?? 0;
  }

  // Solvent automatic balance to totalVolumeUl when configured
  const solventCount = solventIndices.length;
  for (const sIdx of solventIndices) {
    const reagent = reagents[sIdx];
    const solventChoice =
      (reagent.factorKey && typeof factorValues[reagent.factorKey] === "string"
        ? String(factorValues[reagent.factorKey])
        : typeof factorValues.solvent === "string"
          ? factorValues.solvent
          : undefined);
    const resolvedName = solventChoice ? `${reagent.name} (${solventChoice})` : reagent.name;

    if (totalVolumeUl && totalVolumeUl > 0) {
      const remainingUl = Math.max(0, (totalVolumeUl - consumedVolumeUl) / Math.max(1, solventCount));
      const pureVolumeUl = roundFixed(remainingUl, 1);
      const massMg =
        reagent.densityGPerMl && reagent.densityGPerMl > 0
          ? roundFixed(pureVolumeUl * reagent.densityGPerMl, 2)
          : undefined;
      const amountMmol =
        massMg !== undefined && reagent.molecularWeight && reagent.molecularWeight > 0
          ? roundFixed(massMg / reagent.molecularWeight, 3)
          : 0;
      results[sIdx] = {
        reagentCode: reagent.code,
        reagentName: resolvedName,
        amountMmol,
        massMg,
        pureVolumeUl,
      };
    } else {
      const amountMmol = roundFixed(scaleMmol * reagent.equivalents, 3);
      const massMg =
        reagent.molecularWeight && reagent.molecularWeight > 0
          ? roundFixed(amountMmol * reagent.molecularWeight, 2)
          : undefined;
      const pureVolumeUl =
        massMg !== undefined && reagent.densityGPerMl && reagent.densityGPerMl > 0
          ? roundFixed(massMg / reagent.densityGPerMl, 1)
          : undefined;
      results[sIdx] = {
        reagentCode: reagent.code,
        reagentName: resolvedName,
        amountMmol,
        massMg,
        pureVolumeUl,
      };
    }
  }

  return results.filter(Boolean);
}

// ============================================================================
// SOP Markdown Generator & Batch Exporters (CSV / TSV / JSON)
// ============================================================================

const METHOD_DISPLAY_NAMES: Readonly<Record<DoEMethod, string>> = {
  full_factorial: "全因子设计 (Full Factorial)",
  fractional_factorial: "最小低阶混杂部分因子设计 (Fractional Factorial 2^(k-p))",
  plackett_burman: "Plackett-Burman 正交主效应筛选 (Hadamard Screening)",
  latin_hypercube: "Maximin 拉丁超立方空间填充采样 (Latin Hypercube)",
  sobol: "Joe-Kuo Sobol 准蒙特卡洛低差异序列 (Sobol QMC)",
};

export function generateDesignSopMarkdown(
  plan: Omit<DesignPlanPayload, "sopMarkdown">,
): string {
  const lines: string[] = [];
  lines.push(`# ${plan.title} — 标准实验操作规程 (SOP)`);
  lines.push("");
  lines.push(`- **设计编号**: \`${plan.designId}\` | **关联实验**: \`${plan.experimentId}\``);
  lines.push(`- **首轮 DoE 方法**: ${METHOD_DISPLAY_NAMES[plan.method]}`);
  if (plan.resolutionNote) {
    lines.push(`- **统计性质与分辨度说明**: ${plan.resolutionNote}`);
  }
  lines.push(
    `- **反应基准规模**: ${plan.referenceScaleMmol} mmol${plan.totalVolumeUl ? ` | **单管总体积**: ${plan.totalVolumeUl} μL (${(plan.totalVolumeUl / 1000).toFixed(2)} mL)` : ""}`,
  );
  lines.push(`- **总运行次数**: ${plan.rows.length} 组（严格首轮空间探索，可直接对接 \`/spectrum\` HPLC 定量与 \`/optimization\` 贝叶斯优化）`);
  lines.push("");

  lines.push("## 1. 实验目标与考察空间");
  lines.push("");
  lines.push(`> ${plan.objectiveSummary}`);
  lines.push("");
  lines.push("| 因子标识 | 因子名称 | 类型 | 考察范围 / 水平 | 单位 |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const f of plan.factors) {
    const rangeLabel =
      f.kind === "continuous"
        ? `${f.min ?? 0} – ${f.max ?? 1}${f.numLevels ? ` (${f.numLevels} 水平)` : ""}`
        : (f.levels ?? []).map(String).join(" / ");
    lines.push(`| \`${f.key}\` | ${f.label} | ${f.kind} | ${rangeLabel} | ${f.unit ?? "-"} |`);
  }
  lines.push("");

  if (plan.fixedConditions.length > 0) {
    lines.push("### 固定反应条件");
    for (const fc of plan.fixedConditions) {
      lines.push(`- **${fc.label}**: ${fc.value}${fc.unit ? ` ${fc.unit}` : ""}`);
    }
    lines.push("");
  }

  if (plan.reagents.length > 0) {
    lines.push("## 2. 试剂准备与母液需求汇总 (含 15% 余量)");
    lines.push("");
    lines.push("| 代码 | 试剂名称 | 角色 | MW (g/mol) | 母液浓度 (M) | 总消耗量 (+15% 余量) |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const r of plan.reagents) {
      let sumStockUl = 0;
      let sumPureUl = 0;
      let sumMassMg = 0;
      for (const row of plan.rows) {
        const item = row.dispensing.find((d) => d.reagentCode === r.code);
        if (!item) continue;
        sumStockUl += item.stockVolumeUl ?? 0;
        sumPureUl += item.pureVolumeUl ?? 0;
        sumMassMg += item.massMg ?? 0;
      }
      const demandText =
        sumStockUl > 0
          ? `${roundFixed(sumStockUl * 1.15, 1)} μL 母液`
          : sumPureUl > 0
            ? `${roundFixed(sumPureUl * 1.15, 1)} μL 纯液体`
            : sumMassMg > 0
              ? `${roundFixed(sumMassMg * 1.15, 1)} mg 固体`
              : "-";
      lines.push(
        `| \`${r.code}\` | ${r.name} | ${r.role} | ${r.molecularWeight ?? "-"} | ${r.stockConcentrationM ?? "-"} | ${demandText} |`,
      );
    }
    lines.push("");
  }

  lines.push("## 3. 随机化实验运行矩阵与精密移液表");
  lines.push("");
  const factorHeaders = plan.factors.map((f) => `${f.label}${f.unit ? ` (${f.unit})` : ""}`);
  const reagentHeaders = plan.reagents.map((r) => `${r.code} 加样量`);
  lines.push(
    `| 执行顺序 | 样品编号 (Sample ID) | 标准序 | 类型 | ${[...factorHeaders, ...reagentHeaders].join(" | ")} |`,
  );
  lines.push(
    `| --- | --- | --- | --- | ${[...factorHeaders, ...reagentHeaders].map(() => "---").join(" | ")} |`,
  );

  const orderedRows = [...plan.rows].sort((a, b) => a.runOrder - b.runOrder);
  for (const row of orderedRows) {
    const fCols = plan.factors.map((f) => String(row.factorValues[f.key] ?? "-"));
    const dCols = plan.reagents.map((r) => {
      const d = row.dispensing.find((item) => item.reagentCode === r.code);
      if (!d) return "-";
      if (d.stockVolumeUl !== undefined) return `${d.stockVolumeUl} μL (母液)`;
      if (d.pureVolumeUl !== undefined) return `${d.pureVolumeUl} μL`;
      if (d.massMg !== undefined) return `${d.massMg} mg`;
      return `${d.amountMmol} mmol`;
    });
    const tag = row.isCenterPoint
      ? `中心点 (R${row.replicateIndex})`
      : `实验点 (R${row.replicateIndex})`;
    lines.push(
      `| #${row.runOrder} | \`${row.sampleId}\` | ${row.standardOrder} | ${tag} | ${[...fCols, ...dCols].join(" | ")} |`,
    );
  }
  lines.push("");

  lines.push("## 4. 反应执行、淬灭与 HPLC / Spectrum 取样规程");
  lines.push("");
  lines.push(
    "1. **平行加样**: 严格按照上表 `执行顺序 (Run Order)` 对平底反应管进行编号（标签必须使用统一 `Sample ID`，如 `EXP-R1-001`），先加入固体试剂与内标母液，最后按表补足对应反应溶剂。",
  );
  lines.push(
    "2. **气氛与控温**: 完成气体置换/加压检查后，置于校准后的平行反应模块中按设定温度与转速启动计时。",
  );
  lines.push(
    "3. **反应淬灭与标准化取样**: 到达各管设定反应时间后立即冰水浴冷却淬灭；混匀后准确移取 `50 μL` 反应液至装有 `950 μL` 色谱级乙腈/甲醇稀释液的进样小瓶中，经 `0.22 μm` 有机系滤膜过滤。",
  );
  lines.push(
    "4. **下游自动化衔接**: 在 `/spectrum` (HPLC Analysis / Batch Analysis) 导入图谱时保持样品名为 `EXP-R1-001`…，系统将按 `sampleId` 自动对齐反应条件并一键推送至 `/optimization` 开展第二轮贝叶斯优化。",
  );
  lines.push("");

  lines.push("## 5. 安全与质量控制注意事项");
  lines.push("");
  lines.push("- 高于溶剂常压沸点的运行点（如 MeCN > 82 °C）必须使用耐压密封平行反应管并加装防爆护罩。");
  lines.push("- 含氧气氛氧化实验严禁超出溶剂闪点安全浓度边界；光化学实验操作时需佩戴防紫外护目镜。");
  lines.push("- 中心点 (`Center Point`) 用于检验响应面弯曲度与系统漂移，请勿省略或合并执行。");

  return lines.join("\n");
}

function escapeDelimitedCell(value: unknown, delimiter: string): string {
  const str = value === undefined || value === null ? "" : String(value);
  if (str.includes(delimiter) || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportDesignToDelimited(
  plan: DesignPlanPayload,
  delimiter: "," | "\t" = ",",
): string {
  const headers = [
    "runOrder",
    "sampleId",
    "runId",
    "standardOrder",
    "isCenterPoint",
    "replicateIndex",
    ...plan.factors.map((f) => `${f.key}${f.unit ? ` [${f.unit}]` : ""}`),
    ...plan.reagents.map((r) => `${r.code}_dispense`),
    "notes",
  ];

  const sortedRows = [...plan.rows].sort((a, b) => a.runOrder - b.runOrder);
  const lines = [headers.map((h) => escapeDelimitedCell(h, delimiter)).join(delimiter)];

  for (const row of sortedRows) {
    const cells: unknown[] = [
      row.runOrder,
      row.sampleId,
      row.runId,
      row.standardOrder,
      row.isCenterPoint,
      row.replicateIndex,
      ...plan.factors.map((f) => row.factorValues[f.key] ?? ""),
      ...plan.reagents.map((r) => {
        const d = row.dispensing.find((item) => item.reagentCode === r.code);
        if (!d) return "";
        if (d.stockVolumeUl !== undefined) return `${d.stockVolumeUl} uL stock`;
        if (d.pureVolumeUl !== undefined) return `${d.pureVolumeUl} uL`;
        if (d.massMg !== undefined) return `${d.massMg} mg`;
        return `${d.amountMmol} mmol`;
      }),
      row.notes ?? "",
    ];
    lines.push(cells.map((c) => escapeDelimitedCell(c, delimiter)).join(delimiter));
  }

  return lines.join("\n");
}

export function exportDesignToCsv(plan: DesignPlanPayload): string {
  return exportDesignToDelimited(plan, ",");
}

export function exportDesignToTsv(plan: DesignPlanPayload): string {
  return exportDesignToDelimited(plan, "\t");
}

export function exportDesignToJson(plan: DesignPlanPayload): string {
  return JSON.stringify(plan, null, 2);
}

// ============================================================================
// Master DoE Plan Generator & Live Matrix Recalculation
// ============================================================================

export function generateDesignPlan(request: DesignPlanRequest): DesignPlanPayload {
  const warnings: string[] = [];
  const factors = request.factors.length > 0
    ? request.factors
    : parseNaturalLanguageDesignGoal(request.objectiveText ?? request.title, request.projectId).factors;

  const seed = request.seed ?? 42;
  const replicates = Math.max(1, Math.min(10, Math.trunc(request.replicates ?? 1)));
  const centerPoints = Math.max(0, Math.min(10, Math.trunc(request.centerPoints ?? 0)));
  const randomize = request.randomize ?? true;
  const referenceScaleMmol =
    request.referenceScaleMmol && request.referenceScaleMmol > 0 ? request.referenceScaleMmol : 0.2;
  const reagents = request.reagents ?? [];

  let baseFactorRows: Array<Record<string, number | string>> = [];
  let resolutionNote: string | undefined;

  switch (request.method) {
    case "full_factorial": {
      baseFactorRows = generateFullFactorialRows(factors, warnings);
      const levelCounts = factors.map((f) => getFactorGridLevels(f).length).join(" × ");
      resolutionNote = `Full Mixed-Level Factorial (${levelCounts} = ${baseFactorRows.length} base runs; complete main & multi-factor interaction orthogonality)`;
      break;
    }

    case "fractional_factorial": {
      const corners = factors.map((f) => getFactorTwoCornerLevels(f, warnings));
      const { codedMatrix, resolutionNote: note } = generateFractionalFactorialCodedMatrix(
        factors.length,
        request.fractionPower,
      );
      resolutionNote = note;
      baseFactorRows = codedMatrix.map((codedRow) => {
        const record: Record<string, number | string> = {};
        factors.forEach((f, idx) => {
          record[f.key] = codedRow[idx] < 0 ? corners[idx][0] : corners[idx][1];
        });
        return record;
      });
      break;
    }

    case "plackett_burman": {
      if (factors.length > 23) {
        warnings.push("Plackett-Burman 筛选矩阵最多支持 23 个独立考察因子（N = 24），超出部分已固定在首水平。");
      }
      const corners = factors.map((f) => getFactorTwoCornerLevels(f, warnings));
      const { codedMatrix, resolutionNote: note } = generatePlackettBurmanCodedMatrix(
        factors.length,
        request.sampleCount,
      );
      resolutionNote = note;
      baseFactorRows = codedMatrix.map((codedRow) => {
        const record: Record<string, number | string> = {};
        factors.forEach((f, idx) => {
          const sign = codedRow[idx] ?? -1;
          record[f.key] = sign < 0 ? corners[idx][0] : corners[idx][1];
        });
        return record;
      });
      break;
    }

    case "latin_hypercube": {
      const count = Math.max(2, Math.min(256, Math.trunc(request.sampleCount ?? Math.max(8, factors.length * 2))));
      const unitMatrix = generateLatinHypercubeUnitMatrix(count, factors.length, seed);
      baseFactorRows = unitMatrix.map((uRow) => mapUnitVectorToFactorValues(uRow, factors));
      resolutionNote = `Maximin Space-Filling Latin Hypercube (${count} base runs across ${factors.length} dimensions, 1D exact N-stratification, seed = ${seed})`;
      break;
    }

    case "sobol": {
      if (factors.length > 16) {
        warnings.push("Sobol 低差异序列当前内置 Joe-Kuo 前 16 维本原多项式方向数，超过 16 维的因子循环复用高维方向数。");
      }
      const count = Math.max(2, Math.min(256, Math.trunc(request.sampleCount ?? 8)));
      if ((count & (count - 1)) !== 0) {
        warnings.push(
          `Sobol 准蒙特卡洛序列在样本数为 2 的幂（如 8、16、32；当前为 ${count}）时达到严格的二进网格平衡性质 (Dyadic Net Balance)。`,
        );
      }
      const unitMatrix = generateSobolUnitMatrix(count, factors.length, seed);
      baseFactorRows = unitMatrix.map((uRow) => mapUnitVectorToFactorValues(uRow, factors));
      resolutionNote = `Joe-Kuo Base-2 Sobol Quasi-Monte Carlo Sequence (${count} base runs across ${factors.length} dimensions, digital shift seed = ${seed})`;
      break;
    }
  }

  // Construct center point template if requested
  const centerTemplate: Record<string, number | string> = {};
  if (centerPoints > 0) {
    for (const f of factors) {
      centerTemplate[f.key] = getFactorCenterValue(f);
    }
  }

  // Assemble standard-order rows across replicate blocks (base runs + center points per block)
  interface RawStagedRow {
    standardOrder: number;
    isCenterPoint: boolean;
    replicateIndex: number;
    factorValues: Record<string, number | string>;
  }

  const stagedRows: RawStagedRow[] = [];
  for (let rep = 1; rep <= replicates; rep += 1) {
    for (const fVals of baseFactorRows) {
      stagedRows.push({
        standardOrder: stagedRows.length + 1,
        isCenterPoint: false,
        replicateIndex: rep,
        factorValues: { ...fVals },
      });
    }
    for (let cp = 0; cp < centerPoints; cp += 1) {
      stagedRows.push({
        standardOrder: stagedRows.length + 1,
        isCenterPoint: true,
        replicateIndex: rep,
        factorValues: { ...centerTemplate },
      });
    }
  }

  // Seeded randomization of execution order (`runOrder`)
  const executionIndices = stagedRows.map((_, idx) => idx);
  if (randomize && executionIndices.length > 1) {
    const rng = createSeededRng(seed ^ 0x517cc1b7);
    for (let i = executionIndices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = executionIndices[i];
      executionIndices[i] = executionIndices[j];
      executionIndices[j] = tmp;
    }
  }

  const runOrderByStandardIdx = new Array<number>(stagedRows.length);
  executionIndices.forEach((stdIdx, execPos) => {
    runOrderByStandardIdx[stdIdx] = execPos + 1;
  });

  const rows: DesignMatrixRow[] = stagedRows.map((staged, idx) => {
    const runOrder = runOrderByStandardIdx[idx];
    const sampleId = `EXP-R1-${String(runOrder).padStart(3, "0")}`;
    const runId = `RUN-${String(staged.standardOrder).padStart(3, "0")}`;
    return {
      runId,
      sampleId,
      runOrder,
      standardOrder: staged.standardOrder,
      isCenterPoint: staged.isCenterPoint,
      replicateIndex: staged.replicateIndex,
      factorValues: staged.factorValues,
      dispensing: calculateRowDispensing(
        staged.factorValues,
        factors,
        reagents,
        referenceScaleMmol,
        request.totalVolumeUl,
      ),
      notes: staged.isCenterPoint ? "中心点质控运行" : undefined,
    };
  });

  rows.sort((a, b) => a.runOrder - b.runOrder);

  const now = new Date().toISOString();
  const experimentId = request.experimentId?.trim() || `exp-${request.projectId}-r1`;
  const designId = `doe-${Date.now().toString(36)}-${Math.abs(seed).toString(36)}`;

  const draftWithoutSop: Omit<DesignPlanPayload, "sopMarkdown"> = {
    designId,
    projectId: request.projectId,
    experimentId,
    title: request.title.trim() || "首轮实验设计 (Initial DoE)",
    objectiveSummary:
      request.objectiveText?.trim() ||
      request.reactionSmilesOrSummary?.trim() ||
      request.title.trim(),
    method: request.method,
    resolutionNote,
    factors,
    fixedConditions: request.fixedConditions,
    reagents,
    referenceScaleMmol,
    totalVolumeUl: request.totalVolumeUl,
    rows,
    createdAt: now,
    updatedAt: now,
    warnings,
  };

  return {
    ...draftWithoutSop,
    sopMarkdown: generateDesignSopMarkdown(draftWithoutSop),
  };
}

/**
 * Recalculates dispensing stoichiometry, canonical IDs, and SOP Markdown after
 * human inline editing, adding a custom row, or deleting a row in DesignWorkspace.
 */
export function recalculateDesignPlan(plan: DesignPlanPayload): DesignPlanPayload {
  const normalizedRows: DesignMatrixRow[] = plan.rows.map((row, index) => {
    const runOrder = row.runOrder > 0 ? row.runOrder : index + 1;
    const standardOrder = row.standardOrder > 0 ? row.standardOrder : index + 1;
    const sampleId = row.sampleId?.trim() || `EXP-R1-${String(runOrder).padStart(3, "0")}`;
    const runId = row.runId?.trim() || `RUN-${String(standardOrder).padStart(3, "0")}`;
    return {
      ...row,
      runId,
      sampleId,
      runOrder,
      standardOrder,
      dispensing: calculateRowDispensing(
        row.factorValues,
        plan.factors,
        plan.reagents,
        plan.referenceScaleMmol,
        plan.totalVolumeUl,
      ),
    };
  });

  const updatedWithoutSop: Omit<DesignPlanPayload, "sopMarkdown"> = {
    ...plan,
    rows: normalizedRows,
    updatedAt: new Date().toISOString(),
  };

  return {
    ...updatedWithoutSop,
    sopMarkdown: generateDesignSopMarkdown(updatedWithoutSop),
  };
}
