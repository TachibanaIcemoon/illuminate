import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import {
  scoreExperimentalCorpusReproducibility,
  scoreExperimentalReproducibility,
  type CorpusReproducibilitySummary,
  type ExperimentalReproducibilityReport,
  type ReproRubricItemAudit,
  type ReproRubricItemId,
  type ReproducibilityGrade,
  type YieldBasisKind,
} from "../../shared/literature/intel/experimentalReproScorer";
import {
  classifyIpcCode,
  parsePatentClaimsAndIpc,
  type ClaimCategory,
  type ClaimTreeNode,
  type ClassifiedIpcCode,
  type IpcDomainCategory,
  type MarkushGroupDefinition,
  type MarkushSelectionType,
  type ParsedPatentClaim,
  type PatentClaimIpcParseResult,
  type PrimaryFocusFamily,
  type TransitionalPhrase,
} from "../../shared/literature/intel/patentClaimIpcParser";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";

export type PatentAndReproSubTab = "repro" | "patent";

export interface ReproPresetSample {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly text: string;
}

export interface PatentPresetSample {
  readonly id: string;
  readonly label: string;
  readonly patentTitle: string;
  readonly text: string;
}

export const REPRO_PRESET_SAMPLES: readonly ReproPresetSample[] = [
  {
    id: "needs-detail-hmf",
    label: "初稿缺失诊断示例 (7/12)",
    description: "含模糊时长 overnight 与未指明产率基准，演示靶向补全提示",
    text: "To an oven-dried 10 mL Schlenk tube under an Ar atmosphere were added 5-hydroxymethylfurfural (63.1 mg, 0.50 mmol), 5 wt% Pt/C (19.5 mg), and NaHCO3 (42.0 mg, 1.0 equiv) in deionized H2O (5.0 mL). The mixture was stirred at 80 °C overnight, then filtered through a short pad of Celite and washed with water (2 × 5 mL). The crude filtrate was analyzed to give 2,5-furandicarboxylic acid in 88% yield.",
  },
  {
    id: "gold-standard-suzuki",
    label: "金标完整催化合成 (12/12)",
    description: "满足 ACS/Nature 全部 12 项实验可重复性指标的偶联操作标准范本",
    text: "To an oven-dried 15 mL Schlenk tube under an N2 atmosphere were charged 4-bromoanisole (93.5 mg, 0.50 mmol, ≥99%, purchased from Sigma-Aldrich), phenylboronic acid (73.2 mg, 0.60 mmol, 98%), Pd(OAc)2 (2.2 mg, 2.0 mol%), SPhos (8.2 mg, 4.0 mol%), and K3PO4 (212.3 mg, 1.00 mmol) in anhydrous 1,4-dioxane (2.5 mL, 0.20 M). The sealed reaction mixture was stirred at 85 °C for 12 h, cooled to room temperature, quenched with water (5 mL), extracted with EtOAc (3 × 10 mL), dried over anhydrous Na2SO4, and concentrated under reduced pressure. The crude residue was purified by flash column chromatography on silica gel (hexanes/EtOAc = 10:1) to afford 4-methoxybiphenyl 3a (86.6 mg, 94 ± 2% isolated yield, mean ± SD of n = 3 independent runs).",
  },
  {
    id: "gc-analytical-flow",
    label: "多相催化 GC 定量示例 (11/12)",
    description: "气相内标分析产率 (GC-FID) + 商业载体催化剂流程",
    text: "In an Ar-filled glovebox, benzyl alcohol (54.1 mg, 0.50 mmol, 99%, Aladdin), 10 wt% Pd/C (10.6 mg, 2.0 mol% Pd), and n-dodecane internal standard (25.0 μL) were combined in anhydrous toluene (2.0 mL). The reactor was pressurized with 1.0 atm O2 and heated at 90 °C for 4 h. After cooling, the suspension was diluted with EtOAc, filtered through a PTFE syringe filter, and analyzed directly without further purification to give benzaldehyde in 96 ± 1.2% GC-FID yield.",
  },
] as const;

export const PATENT_PRESET_SAMPLES: readonly PatentPresetSample[] = [
  {
    id: "c07-b01j-markush",
    label: "杂环配体催化与马库什专利 (C07D / B01J / H01M)",
    patentTitle: "Heterocyclic Ligand-Metal Complexes and Catalytic Coupling Processes",
    text: [
      "Int. Cl.: C07D 401/12; B01J 31/24; C07F 15/00",
      "CPC: B01J 23/44; H01M 4/92; Y02P 20/582",
      "",
      "What is claimed is:",
      "1. A heterocyclic ligand-metal catalyst complex of Formula (I), wherein R1 is selected from the group consisting of hydrogen, halogen, C1-C6 alkyl, 2,4-difluorophenyl, and CF3; R2 and R3 are each independently selected from methyl, ethyl, isopropyl, and tert-butyl; X is O, S, or NR4; and n is an integer from 1 to 3.",
      "2. The catalyst complex of claim 1, wherein R1 is selected from the group consisting of 2,4-difluorophenyl and CF3.",
      "3. The catalyst complex of claim 1 or 2, wherein X is O and n = 1.",
      "4. A catalytic composition comprising the catalyst complex of claims 1 to 3 and an alumina or silica support.",
      "5. A process for preparing a biaryl heterocycle comprising contacting an aryl chloride with an arylboronic acid in the presence of the catalytic composition of claim 4 at 60 °C to 100 °C.",
      "6. An electrochemical membrane electrode assembly comprising a platinum-group cathode electrocatalyst layer.",
    ].join("\n"),
  },
  {
    id: "h01m-pemfc-electrocatalyst",
    label: "PEMFC 燃料电池电催化剂专利 (H01M / B01J / Y02E)",
    patentTitle: "Core-Shell Pt-Alloy Fuel Cell Electrocatalyst and Membrane Electrode Assembly",
    text: [
      "IPC: H01M 4/92; H01M 4/90; B01J 37/02",
      "CPC: H01M 8/10; B01J 23/42; C25B 11/091; Y02E 60/50",
      "",
      "We claim:",
      "1. A core-shell electrocatalyst comprising an alloy core M1-M2 and a platinum shell, wherein M1 is selected from the group consisting of Co, Ni, Fe, and Cu; and M2 is selected from Ti, Zr, and Mo.",
      "2. The core-shell electrocatalyst of claim 1, wherein M1 is Co or Ni.",
      "3. A catalyst ink formulation consisting essentially of the core-shell electrocatalyst of claim 1 or 2, a perfluorosulfonic acid ionomer, and an aqueous alcohol dispersion medium.",
      "4. A polymer electrolyte membrane fuel cell comprising a cathode coated with the catalyst ink formulation of claim 3.",
    ].join("\n"),
  },
  {
    id: "b01j-zeolite-hydrotreating",
    label: "沸石分子筛多相催化工艺专利 (B01J 29 / C07C / C10G)",
    patentTitle: "Hierarchical Zeolite Catalyst for Selective Hydrodeoxygenation",
    text: [
      "Int. Cl.: B01J 29/40; B01J 21/04; C07C 29/149; C10G 45/64",
      "",
      "Claims:",
      "1. A hierarchical ZSM-5 zeolite catalyst framework, wherein M is selected from the group consisting of Ga, Zn, Ni, and Mo; and R1 is hydrogen or C1-C4 alkyl.",
      "2. A method for preparing the hierarchical ZSM-5 zeolite catalyst framework of claim 1 comprising hydrothermal crystallization followed by calcination at 500 °C to 600 °C.",
      "3. A catalytic hydrotreating process comprising contacting a biomass-derived oxygenate feed with hydrogen over the catalyst of claim 1.",
    ].join("\n"),
  },
] as const;

const LIQUID_GLASS_PANEL_STYLE: CSSProperties = {
  borderRadius: 14,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background:
    "linear-gradient(180deg, color-mix(in srgb, rgba(255, 255, 255, 0.88) 80%, var(--surface)) 0%, color-mix(in srgb, var(--surface) 92%, var(--system-blue-soft)) 100%)",
  backdropFilter: "blur(18px) saturate(148%)",
  WebkitBackdropFilter: "blur(18px) saturate(148%)",
  boxShadow:
    "0 10px 26px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.65)",
};

const SUB_CARD_STYLE: CSSProperties = {
  borderRadius: 11,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "color-mix(in srgb, var(--surface) 92%, rgba(255, 255, 255, 0.8))",
  padding: "11px 13px",
};

const GRADE_META: Readonly<
  Record<
    ReproducibilityGrade,
    {
      readonly label: string;
      readonly badgeClass: string;
      readonly strokeHex: string;
    }
  >
> = {
  gold_standard: {
    label: "🏆 金标可复现 (Gold Standard)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
    strokeHex: "#15803d",
  },
  reproducible: {
    label: "✅ 具备可复现性 (Reproducible)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--venue",
    strokeHex: "#2563eb",
  },
  needs_detail: {
    label: "⚠️ 关键细节待补全 (Needs Detail)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--erratum",
    strokeHex: "#d97706",
  },
  insufficient: {
    label: "🚫 信息严重不足 (Insufficient)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--retracted",
    strokeHex: "#dc2626",
  },
};

const YIELD_BASIS_META: Readonly<
  Record<YieldBasisKind, { readonly label: string; readonly badgeClass: string }>
> = {
  isolated: {
    label: "分离产率 (Isolated)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
  },
  nmr: {
    label: "核磁内标产率 (qNMR)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--venue",
  },
  gc: {
    label: "气相内标产率 (GC)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--venue",
  },
  hplc: {
    label: "液相定量产率 (HPLC/UPLC)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--venue",
  },
  unspecified: {
    label: "⚠️ 产率基准未指明 (Unspecified)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--erratum",
  },
  none: {
    label: "未检出产率 (None)",
    badgeClass: "paper-lookup-badge",
  },
};

export interface RubricCriterionMeta {
  readonly zhTitle: string;
  readonly remediationPrompt: string;
  readonly quickAppendTemplate: string;
}

export const RUBRIC_CRITERION_META: Readonly<
  Record<ReproRubricItemId, RubricCriterionMeta>
> = {
  molar_scale: {
    zhTitle: "反应摩尔规模",
    remediationPrompt:
      "请补充限制性底物的明确摩尔投料规模（如 0.50 mmol、100 μmol 或 0.10 mol），避免仅写当量比 (equiv)。",
    quickAppendTemplate: "The reaction was conducted on a 0.50 mmol scale.",
  },
  mass_or_volume: {
    zhTitle: "底物/试剂实称质量或移取体积",
    remediationPrompt:
      "请写出底物和关键试剂的实际称量质量或移取液体体积（如 85.5 mg、1.20 g 或 55 μL），不可仅给摩尔数。",
    quickAppendTemplate: "Substrate 1a (85.5 mg, 0.50 mmol) was weighed into the vessel.",
  },
  reagent_purity_or_source: {
    zhTitle: "试剂商业来源、纯度或预处理",
    remediationPrompt:
      "请注明关键试剂/催化剂的供应商（如 Sigma-Aldrich、TCI、Aladdin、毕得医药）、纯度百分比（如 ≥99%）或重蒸/重结晶预处理方法。",
    quickAppendTemplate: "Reagents (≥99% purity) were purchased from Sigma-Aldrich.",
  },
  catalyst_loading: {
    zhTitle: "催化剂负载量或无催化剂声明",
    remediationPrompt:
      "请明确催化剂投料比例（如 5.0 mol%、10 wt% Pd/C、500 ppm、S/C = 1000），无催化剂反应请写明 catalyst-free。",
    quickAppendTemplate: "Catalyst loading was maintained at 2.0 mol%.",
  },
  solvent_grade_and_volume: {
    zhTitle: "溶剂规格等级与体积/浓度",
    remediationPrompt:
      "请同时给出溶剂品质（如 anhydrous、degassed、HPLC-grade、deionized）与体积或摩尔浓度（如 anhydrous THF (5.0 mL, 0.10 M)），无溶剂反应请注明 neat / solvent-free。",
    quickAppendTemplate: "Anhydrous THF (5.0 mL, 0.10 M) was added via syringe.",
  },
  temperature: {
    zhTitle: "反应温度控制条件",
    remediationPrompt:
      "请注明反应体系温度（如 85 °C、-78 °C、298 K、room temperature (25 °C) 或 reflux），油浴/金属模块加热建议一并标注。",
    quickAppendTemplate: "The reaction mixture was heated at 85 °C.",
  },
  time: {
    zhTitle: "定量反应时长",
    remediationPrompt:
      "请将模糊时长（如 overnight）替换为精确定量时间（如 stirred for 14 h、30 min 或 2 days）。",
    quickAppendTemplate: "Stirring was continued for 14 h.",
  },
  atmosphere: {
    zhTitle: "反应气氛与压力环境",
    remediationPrompt:
      "请指明惰性保护气、反应气或敞口条件（如 under an N2 atmosphere、Ar-filled glovebox、1.0 atm H2 或 open to air）。",
    quickAppendTemplate: "The vessel was sealed under an N2 atmosphere.",
  },
  workup: {
    zhTitle: "反应后处理流程 (Workup)",
    remediationPrompt:
      "请补全淬灭、萃取、洗涤、无水盐干燥或减压旋蒸步骤（如 quenched with sat. NH4Cl, extracted with EtOAc (3 × 10 mL), dried over anhydrous Na2SO4, and concentrated in vacuo）。",
    quickAppendTemplate:
      "The mixture was quenched with water (5 mL), extracted with EtOAc (3 × 10 mL), dried over anhydrous Na2SO4, and concentrated in vacuo.",
  },
  purification: {
    zhTitle: "产物分离纯化方法",
    remediationPrompt:
      "请说明柱层析洗脱体系、重结晶溶剂或蒸馏条件（如 flash column chromatography on silica gel (hexanes/EtOAc = 10:1)），粗品直接定量请写明 analyzed directly without purification。",
    quickAppendTemplate:
      "The residue was purified by flash column chromatography on silica gel (hexanes/EtOAc = 10:1).",
  },
  yield_basis: {
    zhTitle: "产率测定基准 (分离 vs 谱学内标)",
    remediationPrompt:
      "请消除含糊的“XX% yield”表述，明确区分分离产率（附产物称重 mg + isolated yield）或分析产率（1H/19F NMR yield、GC-FID yield 或 HPLC yield 并注明内标）。",
    quickAppendTemplate: "Product 3a was obtained (88.2 mg, 92% isolated yield).",
  },
  replicate_error_bars: {
    zhTitle: "平行重复实验误差棒",
    remediationPrompt:
      "请补充独立平行实验的不确定度统计（如 92 ± 2% isolated yield, mean ± SD of n = 3 independent runs 或 RSD = 1.6%）。",
    quickAppendTemplate: "Yields are reported as 92 ± 2% (mean ± SD, n = 3).",
  },
};

const CLAIM_CATEGORY_LABELS: Readonly<Record<ClaimCategory, string>> = {
  compound: "化合物/催化剂 (Compound)",
  composition: "组合物/配方 (Composition)",
  process: "合成/催化工艺 (Process)",
  apparatus: "电化学/反应器器件 (Apparatus)",
  other: "其他主题 (Other)",
};

const TRANSITIONAL_PHRASE_LABELS: Readonly<Record<TransitionalPhrase, string>> = {
  comprising: "开放式 (comprising)",
  "consisting essentially of": "半开放式 (consisting essentially of)",
  "consisting of": "封闭式 (consisting of)",
  none: "未显式限定过渡词",
};

const MARKUSH_SELECTION_LABELS: Readonly<Record<MarkushSelectionType, string>> = {
  closed_group: "封闭式马库什组 (group consisting of)",
  open_selection: "开放式选取 (selected from)",
  direct_assignment: "直接赋值定义 (is / =)",
};

const IPC_DOMAIN_LABELS: Readonly<Record<IpcDomainCategory, string>> = {
  organic_chemistry: "有机合成化学 (C07)",
  catalysis_and_sorbents: "催化与载体工程 (B01J)",
  electrochemistry_energy: "电化学与清洁能源 (H01M/C25B)",
  inorganic_materials: "无机与固态材料 (C01/C04)",
  polymer_chemistry: "高分子与聚合催化 (C08)",
  medicinal_pharma: "药物化学与制剂 (A61)",
  petrochemical_refining: "石化加氢与精炼 (C10)",
  other: "其他技术领域",
};

const FOCUS_FAMILY_META: Readonly<
  Record<
    PrimaryFocusFamily,
    { readonly title: string; readonly badgeClass: string }
  >
> = {
  C07: {
    title: "C07 有机化合物与配体",
    badgeClass: "paper-lookup-badge paper-lookup-badge--venue",
  },
  B01J: {
    title: "B01J 催化剂与载体工艺",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
  },
  H01M: {
    title: "H01M 燃料电池与电极电催化",
    badgeClass: "paper-lookup-badge paper-lookup-badge--page",
  },
  OTHER: {
    title: "协同化学/清洁能源分类",
    badgeClass: "paper-lookup-badge paper-lookup-badge--source",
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

/**
 * Builds a deterministic SVG radial gauge + 12-segment rubric ring string
 * suitable for safe rendering via `<img src="data:image/svg+xml;charset=utf-8,..." />`.
 */
export function buildReproRadialGaugeSvg(
  report: ExperimentalReproducibilityReport,
): string {
  const width = 200;
  const height = 176;
  const cx = 100;
  const cy = 84;
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const clampedScore = Math.max(0, Math.min(100, report.score));
  const dashOffset = Number(
    (circumference * (1 - clampedScore / 100)).toFixed(2),
  );
  const strokeColor = GRADE_META[report.grade].strokeHex;

  const segmentDots = report.rubric
    .map((item, idx) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * idx) / 12;
      const dotR = 71;
      const x = (cx + dotR * Math.cos(angle)).toFixed(2);
      const y = (cy + dotR * Math.sin(angle)).toFixed(2);
      const fill = item.present ? "#16a34a" : "#cbd5e1";
      const stroke = item.present ? "#15803d" : "#94a3b8";
      return `<circle cx="${x}" cy="${y}" r="4.2" fill="${fill}" stroke="${stroke}" stroke-width="1" />`;
    })
    .join("");

  const gradeShort =
    report.grade === "gold_standard"
      ? "GOLD 12/12"
      : report.grade === "reproducible"
        ? "REPRODUCIBLE"
        : report.grade === "needs_detail"
          ? "NEEDS DETAIL"
          : "INSUFFICIENT";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="12" fill="#f8fafc" stroke="rgba(37,99,235,0.18)" />`,
    `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#e2e8f0" stroke-width="9" />`,
    `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${strokeColor}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 ${cx} ${cy})" />`,
    segmentDots,
    `<text x="${cx}" y="${cy - 4}" text-anchor="middle" font-family="-apple-system,Segoe UI,sans-serif" font-size="24" font-weight="700" fill="#0f172a">${clampedScore}</text>`,
    `<text x="${cx}" y="${cy + 15}" text-anchor="middle" font-family="-apple-system,Segoe UI,sans-serif" font-size="11" font-weight="600" fill="#475569">${report.earnedPoints} / ${report.maxPoints} 项达标</text>`,
    `<text x="${cx}" y="${height - 10}" text-anchor="middle" font-family="-apple-system,Segoe UI,sans-serif" font-size="10.5" font-weight="700" fill="${strokeColor}">${escapeXml(gradeShort)}</text>`,
    `</svg>`,
  ].join("");
}

/**
 * Estimates the combinatorial chemical space covered by unique Markush variables
 * using the broadest definition for each variable symbol.
 */
export function estimateMarkushCombinatorialSize(
  definitions: readonly MarkushGroupDefinition[],
): number {
  if (definitions.length === 0) return 0;
  const maxMembersByVar = new Map<string, number>();
  for (const def of definitions) {
    const count = Math.max(1, def.members.length);
    const prev = maxMembersByVar.get(def.variable) ?? 0;
    if (count > prev) {
      maxMembersByVar.set(def.variable, count);
    }
  }
  let product = 1;
  for (const count of maxMembersByVar.values()) {
    product *= count;
    if (product > 1_000_000_000) {
      return 1_000_000_000;
    }
  }
  return product;
}

/**
 * Builds a deterministic SVG diagram of the patent independent/dependent claim tree
 * for safe rendering via `<img src="data:image/svg+xml;charset=utf-8,..." />`.
 */
export function buildPatentClaimTreeSvg(
  claimTrees: readonly ClaimTreeNode[],
): string {
  interface FlatRow {
    readonly claimNumber: number;
    readonly depth: number;
    readonly type: "independent" | "dependent";
    readonly isMultipleDependent: boolean;
    readonly category: ClaimCategory;
    readonly parentNumber: number | null;
    readonly markushCount: number;
  }

  const rows: FlatRow[] = [];
  const walk = (nodes: readonly ClaimTreeNode[], parentNum: number | null) => {
    for (const node of nodes) {
      rows.push({
        claimNumber: node.claimNumber,
        depth: Math.min(node.depth, 5),
        type: node.type,
        isMultipleDependent: node.isMultipleDependent,
        category: node.category,
        parentNumber: parentNum,
        markushCount: node.markushDefinitions.length,
      });
      if (node.children.length > 0) {
        walk(node.children, node.claimNumber);
      }
    }
  };
  walk(claimTrees, null);

  const visibleRows = rows.slice(0, 14);
  const width = 540;
  const rowHeight = 30;
  const topPad = 18;
  const height = Math.max(84, topPad * 2 + visibleRows.length * rowHeight);

  if (visibleRows.length === 0) {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="72" viewBox="0 0 ${width} 72">`,
      `<rect x="1" y="1" width="${width - 2}" height="70" rx="10" fill="#f8fafc" stroke="rgba(37,99,235,0.18)" />`,
      `<text x="${width / 2}" y="40" text-anchor="middle" font-family="-apple-system,Segoe UI,sans-serif" font-size="12" fill="#64748b">未检出编号权利要求 (No numbered claims detected)</text>`,
      `</svg>`,
    ].join("");
  }

  const rowIndexByClaim = new Map<number, number>();
  visibleRows.forEach((r, idx) => rowIndexByClaim.set(r.claimNumber, idx));

  const connectors: string[] = [];
  const nodesSvg: string[] = [];

  visibleRows.forEach((row, idx) => {
    const x = 22 + row.depth * 42;
    const cy = topPad + idx * rowHeight + 13;

    if (row.parentNumber !== null && rowIndexByClaim.has(row.parentNumber)) {
      const pIdx = rowIndexByClaim.get(row.parentNumber)!;
      const pRow = visibleRows[pIdx]!;
      const px = 22 + pRow.depth * 42 + 12;
      const py = topPad + pIdx * rowHeight + 23;
      connectors.push(
        `<path d="M ${px} ${py} L ${px} ${cy} L ${x} ${cy}" fill="none" stroke="#93c5fd" stroke-width="1.6" />`,
      );
    }

    const isIndep = row.type === "independent";
    const fill = isIndep ? "#dbeafe" : "#f1f5f9";
    const stroke = isIndep ? "#2563eb" : "#94a3b8";
    const textColor = isIndep ? "#1e40af" : "#334155";
    const badgeLabel = `Claim #${row.claimNumber} · ${isIndep ? "独立" : row.isMultipleDependent ? "多项从属" : "从属"} · ${row.category}`;
    const markushTag =
      row.markushCount > 0 ? ` [Markush ×${row.markushCount}]` : "";

    nodesSvg.push(
      `<rect x="${x}" y="${cy - 10}" width="${Math.min(width - x - 16, 330)}" height="21" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.2" />`,
      `<text x="${x + 9}" y="${cy + 4}" font-family="-apple-system,Segoe UI,sans-serif" font-size="11" font-weight="600" fill="${textColor}">${escapeXml(badgeLabel + markushTag)}</text>`,
    );
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="11" fill="#f8fafc" stroke="rgba(37,99,235,0.18)" />`,
    ...connectors,
    ...nodesSvg,
    `</svg>`,
  ].join("");
}

/**
 * Generates a Markdown audit report for the 12-criteria experimental reproducibility check.
 */
export function buildReproAuditMarkdown(
  report: ExperimentalReproducibilityReport,
  procedureText?: string,
): string {
  const lines: string[] = [
    "# 实验步骤可重复性 12 维审计报告 (Experimental Reproducibility Audit)",
    "",
    `- **综合得分**: ${report.score} / 100 (${report.earnedPoints} / ${report.maxPoints} 项达标)`,
    `- **评级结论**: ${GRADE_META[report.grade].label}`,
    `- **产率基准**: ${YIELD_BASIS_META[report.yieldBasis].label}`,
    "",
    "## 十二维核查明细",
    "",
    "| 序号 | 核查维度 | 状态 | 检出证据 / 诊断说明 |",
    "| --- | --- | --- | --- |",
  ];

  report.rubric.forEach((item, idx) => {
    const meta = RUBRIC_CRITERION_META[item.id];
    const statusText = item.present ? "✅ 已满足" : "❌ 缺失";
    const detail = item.evidence
      ? `证据: \`${item.evidence}\` — ${item.diagnostic}`
      : item.diagnostic;
    lines.push(
      `| ${idx + 1} | ${meta.zhTitle} (${item.label}) | ${statusText} | ${detail.replace(/\|/g, "\\|")} |`,
    );
  });

  if (report.missingItems.length > 0) {
    lines.push("", "## 缺失项靶向整改建议 (Remediation Prompts)", "");
    for (const missingId of report.missingItems) {
      const meta = RUBRIC_CRITERION_META[missingId];
      lines.push(
        `- **${meta.zhTitle}**: ${meta.remediationPrompt} *(参考句式: \`${meta.quickAppendTemplate}\`)*`,
      );
    }
  }

  if (procedureText?.trim()) {
    lines.push("", "## 受审实验操作原文", "", "```text", procedureText.trim(), "```");
  }

  return lines.join("\n");
}

/**
 * Generates a Markdown summary report for chemical patent claims, Markush R-groups, and IPC/CPC codes.
 */
export function buildPatentAnalysisMarkdown(
  parsed: PatentClaimIpcParseResult,
): string {
  const combSize = estimateMarkushCombinatorialSize(parsed.markushDefinitions);
  const lines: string[] = [
    "# 化学专利权利要求树、马库什 R 基与 IPC/CPC 催化分类报告",
    "",
    `- **权利要求总数**: ${parsed.summary.totalClaims}（独立 ${parsed.summary.independentClaimCount} / 从属 ${parsed.summary.dependentClaimCount} / 多项从属 ${parsed.summary.multipleDependentClaimCount} / 最大深度 ${parsed.summary.maxDependencyDepth}）`,
    `- **马库什通式变量**: ${parsed.summary.uniqueMarkushVariables.join(", ") || "无"}（共 ${parsed.summary.markushVariableCount} 条定义，覆盖约 ${combSize.toLocaleString()} 种母核取代组合）`,
    `- **IPC/CPC 分类号**: 共 ${parsed.summary.ipcCodeCount} 项（催化核心分类 ${parsed.summary.catalysisRelatedIpcCount} 项）`,
    "",
    "## 1. IPC / CPC 技术分类明细",
    "",
  ];

  if (parsed.ipcClassifications.length === 0) {
    lines.push("- 未检出 IPC / CPC 分类号。");
  } else {
    for (const ipc of parsed.ipcClassifications) {
      lines.push(
        `- **${ipc.code}** [${ipc.scheme} · ${ipc.focusFamily}${ipc.isCatalysisRelated ? " · ⚡催化相关" : ""}]: ${ipc.technicalFocus} *(${ipc.subclassTitle})*`,
      );
    }
  }

  lines.push("", "## 2. 马库什 R 基取代基成员表", "");
  if (parsed.markushDefinitions.length === 0) {
    lines.push("- 未检出马库什变量定义。");
  } else {
    lines.push("| 变量 | 权利要求 | 限定类型 | 各自独立 | 取代基备选成员 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const def of parsed.markushDefinitions) {
      lines.push(
        `| \`${def.variable}\` | ${def.claimNumber !== null ? `#${def.claimNumber}` : "-"} | ${def.selectionType} | ${def.independently ? "是" : "否"} | ${def.members.join("; ").replace(/\|/g, "\\|")} |`,
      );
    }
  }

  lines.push("", "## 3. 独立与从属权利要求清单", "");
  for (const claim of parsed.claims) {
    const depNote =
      claim.type === "independent"
        ? "独立权利要求"
        : `从属 → #${claim.parentClaimNumbers.join(", #")}`;
    lines.push(
      `- **Claim #${claim.claimNumber}** [${depNote} · ${claim.category} · 过渡词: ${claim.transitionalPhrase}]: ${claim.text}`,
    );
  }

  return lines.join("\n");
}

export interface LookupPatentAndReproPanelProps {
  /** Optional initial experimental procedure text passed from `/lookup` snippets or SI text. */
  readonly initialText?: string;
  /** Optional initial chemical patent text (claims + IPC/CPC header). */
  readonly initialPatentText?: string;
  /** Optional multi-paragraph experimental corpus for batch SI reproducibility stats. */
  readonly corpusParagraphs?: readonly string[];
  /** Optional paper or patent title for contextual header display (scrubbed in blind-review mode). */
  readonly paperTitle?: string;
  /** Which sub-tab opens initially ("repro" by default). */
  readonly initialTab?: PatentAndReproSubTab;
  /** Whether the collapsible Liquid Glass card starts collapsed (`false` by default). */
  readonly defaultCollapsed?: boolean;
  /** Optional feedback toast callback shared with `PaperLookupWorkspace`. */
  readonly onFeedback?: (message: string) => void;
}

export function LookupPatentAndReproPanel({
  initialText,
  initialPatentText,
  corpusParagraphs,
  paperTitle,
  initialTab = "repro",
  defaultCollapsed = false,
  onFeedback,
}: LookupPatentAndReproPanelProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );

  const scrub = useCallback(
    (value: string): string =>
      blindReview.enabled ? anonymizeText(value) : value,
    [blindReview.enabled],
  );

  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<PatentAndReproSubTab>(initialTab);
  const [statusNotice, setStatusNotice] = useState<string>("");

  // --- Sub-Tab 1 State: 12-Criteria Experimental Reproducibility Scorer ---
  const [reproText, setReproText] = useState<string>(() =>
    initialText !== undefined ? initialText : REPRO_PRESET_SAMPLES[0]!.text,
  );
  const [reproFilter, setReproFilter] = useState<"all" | "missing" | "present">(
    "all",
  );
  const [enableCorpusSplit, setEnableCorpusSplit] = useState<boolean>(false);

  useEffect(() => {
    if (initialText !== undefined) {
      setReproText(initialText);
    }
  }, [initialText]);

  // --- Sub-Tab 2 State: Patent Claim Tree, Markush R-Group & IPC/CPC Classifier ---
  const [patentText, setPatentText] = useState<string>(() =>
    initialPatentText !== undefined
      ? initialPatentText
      : PATENT_PRESET_SAMPLES[0]!.text,
  );
  const [claimCategoryFilter, setClaimCategoryFilter] = useState<
    ClaimCategory | "all"
  >("all");
  const [ipcFamilyFilter, setIpcFamilyFilter] = useState<
    PrimaryFocusFamily | "ALL" | "CATALYSIS_ONLY"
  >("ALL");
  const [quickIpcQuery, setQuickIpcQuery] = useState<string>("");

  useEffect(() => {
    if (initialPatentText !== undefined) {
      setPatentText(initialPatentText);
    }
  }, [initialPatentText]);

  const notify = useCallback(
    (msg: string) => {
      setStatusNotice(msg);
      onFeedback?.(msg);
    },
    [onFeedback],
  );

  // --- Sub-Tab 1 Deterministic Computations ---
  const reproReport = useMemo<ExperimentalReproducibilityReport>(
    () => scoreExperimentalReproducibility(reproText),
    [reproText],
  );

  const effectiveCorpusParagraphs = useMemo<string[]>(() => {
    if (corpusParagraphs && corpusParagraphs.length > 0) {
      return corpusParagraphs.map((p) => p.trim()).filter(Boolean);
    }
    if (!enableCorpusSplit) return [];
    return reproText
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [corpusParagraphs, enableCorpusSplit, reproText]);

  const corpusSummary = useMemo<CorpusReproducibilitySummary | null>(() => {
    if (effectiveCorpusParagraphs.length < 2) return null;
    return scoreExperimentalCorpusReproducibility(effectiveCorpusParagraphs);
  }, [effectiveCorpusParagraphs]);

  const reproGaugeSvg = useMemo<string>(
    () => buildReproRadialGaugeSvg(reproReport),
    [reproReport],
  );

  const filteredRubricItems = useMemo<readonly ReproRubricItemAudit[]>(() => {
    if (reproFilter === "missing") {
      return reproReport.rubric.filter((item) => !item.present);
    }
    if (reproFilter === "present") {
      return reproReport.rubric.filter((item) => item.present);
    }
    return reproReport.rubric;
  }, [reproFilter, reproReport.rubric]);

  const handleAppendRemediationSnippet = useCallback(
    (itemId: ReproRubricItemId) => {
      const meta = RUBRIC_CRITERION_META[itemId];
      setReproText((prev) => {
        const trimmed = prev.trim();
        return trimmed
          ? `${trimmed} ${meta.quickAppendTemplate}`
          : meta.quickAppendTemplate;
      });
      notify(`已插入「${meta.zhTitle}」规范补全模板句式，评分已实时重算。`);
    },
    [notify],
  );

  const handleExportReproMarkdown = useCallback(() => {
    const md = scrub(buildReproAuditMarkdown(reproReport, reproText));
    downloadText(
      "实验步骤可重复性12维审计报告.md",
      md,
      "text/markdown;charset=utf-8",
    );
    notify("已导出《实验步骤可重复性12维审计报告.md》。");
  }, [notify, reproReport, reproText, scrub]);

  // --- Sub-Tab 2 Deterministic Computations ---
  const patentParsed = useMemo<PatentClaimIpcParseResult>(
    () => parsePatentClaimsAndIpc(patentText),
    [patentText],
  );

  const claimByNumber = useMemo<ReadonlyMap<number, ParsedPatentClaim>>(() => {
    const map = new Map<number, ParsedPatentClaim>();
    for (const c of patentParsed.claims) {
      map.set(c.claimNumber, c);
    }
    return map;
  }, [patentParsed.claims]);

  const markushCombinatorialCount = useMemo<number>(
    () => estimateMarkushCombinatorialSize(patentParsed.markushDefinitions),
    [patentParsed.markushDefinitions],
  );

  const claimTreeSvg = useMemo<string>(
    () => buildPatentClaimTreeSvg(patentParsed.claimTrees),
    [patentParsed.claimTrees],
  );

  const quickClassifiedIpc = useMemo<ClassifiedIpcCode | null>(() => {
    if (!quickIpcQuery.trim()) return null;
    return classifyIpcCode(quickIpcQuery.trim());
  }, [quickIpcQuery]);

  const filteredIpcList = useMemo<readonly ClassifiedIpcCode[]>(() => {
    if (ipcFamilyFilter === "ALL") {
      return patentParsed.ipcClassifications;
    }
    if (ipcFamilyFilter === "CATALYSIS_ONLY") {
      return patentParsed.ipcClassifications.filter(
        (c) => c.isCatalysisRelated,
      );
    }
    return patentParsed.subclassBreakdown[ipcFamilyFilter];
  }, [
    ipcFamilyFilter,
    patentParsed.ipcClassifications,
    patentParsed.subclassBreakdown,
  ]);

  const handleExportPatentMarkdown = useCallback(() => {
    const md = scrub(buildPatentAnalysisMarkdown(patentParsed));
    downloadText(
      "化学专利权利要求树与马库什IPC解析报告.md",
      md,
      "text/markdown;charset=utf-8",
    );
    notify("已导出《化学专利权利要求树与马库什IPC解析报告.md》。");
  }, [notify, patentParsed, scrub]);

  const renderClaimTreeNode = (node: ClaimTreeNode): ReactNode => {
    const fullClaim = claimByNumber.get(node.claimNumber);
    const matchesFilter =
      claimCategoryFilter === "all" || node.category === claimCategoryFilter;

    return (
      <div
        key={node.claimNumber}
        data-testid={`patent-claim-tree-node-${node.claimNumber}`}
        data-claim-type={node.type}
        data-claim-depth={node.depth}
        style={{
          marginInlineStart: node.depth > 0 ? Math.min(node.depth, 5) * 20 : 0,
          borderInlineStart:
            node.depth > 0
              ? "2px solid rgba(37, 99, 235, 0.28)"
              : undefined,
          paddingInlineStart: node.depth > 0 ? 10 : 0,
          display: "flex",
          flexDirection: "column",
          gap: 7,
        }}
      >
        {matchesFilter && (
          <div className="paper-lookup-snowball-item">
            <div className="paper-lookup-hit-top">
              <div className="paper-lookup-hit-title-group">
                <span
                  className={
                    node.type === "independent"
                      ? "paper-lookup-badge paper-lookup-badge--new"
                      : "paper-lookup-badge paper-lookup-badge--source"
                  }
                >
                  Claim #{node.claimNumber} ·{" "}
                  {node.type === "independent"
                    ? "独立权利要求"
                    : `从属 → #${node.parentClaimNumbers.join(", #")}`}
                </span>

                {node.isMultipleDependent && (
                  <span className="paper-lookup-badge paper-lookup-badge--erratum">
                    多项从属 (Multi-Dep)
                  </span>
                )}

                <span className="paper-lookup-badge paper-lookup-badge--venue">
                  {CLAIM_CATEGORY_LABELS[node.category]}
                </span>

                {fullClaim && fullClaim.transitionalPhrase !== "none" && (
                  <span className="paper-lookup-badge paper-lookup-badge--page">
                    {TRANSITIONAL_PHRASE_LABELS[fullClaim.transitionalPhrase]}
                  </span>
                )}

                {node.markushDefinitions.length > 0 && (
                  <span className="paper-lookup-badge paper-lookup-badge--oa">
                    马库什变量:{" "}
                    {node.markushDefinitions.map((m) => m.variable).join(", ")}
                  </span>
                )}
              </div>

              {fullClaim && fullClaim.childClaimNumbers.length > 0 && (
                <span className="paper-lookup-badge">
                  下级从属 #{fullClaim.childClaimNumbers.join(", #")}
                </span>
              )}
            </div>

            <div
              style={{
                fontSize: 12.5,
                lineHeight: 1.56,
                color: "var(--ink)",
              }}
            >
              {scrub(node.text)}
            </div>
          </div>
        )}

        {node.children.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {node.children.map((child) => renderClaimTreeNode(child))}
          </div>
        )}
      </div>
    );
  };

  const gradeInfo = GRADE_META[reproReport.grade];
  const yieldBasisInfo = YIELD_BASIS_META[reproReport.yieldBasis];

  return (
    <section
      className="paper-lookup-glass-panel"
      style={LIQUID_GLASS_PANEL_STYLE}
      data-testid="lookup-patent-and-repro-panel"
      aria-label="实验可重复性 12 维评分与化学专利马库什/IPC 催化解析工作台"
    >
      {/* Collapsible Header Bar */}
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon name="flask" size={16} />
          <strong>
            实验可重复性 12 维评分 &amp; 化学专利权利要求树 / 马库什 / IPC 催化解析
          </strong>
          {paperTitle?.trim() && (
            <span
              className="paper-lookup-badge paper-lookup-badge--source"
              data-testid="lookup-patent-repro-paper-title"
            >
              文献：{scrub(paperTitle.trim())}
            </span>
          )}
          <span
            className={gradeInfo.badgeClass}
            data-testid="repro-header-score-badge"
            data-grade={reproReport.grade}
          >
            可重复性 {reproReport.score} / 100 ({reproReport.earnedPoints}/12)
          </span>
          <span
            className="paper-lookup-badge paper-lookup-badge--venue"
            data-testid="patent-header-summary-badge"
          >
            专利权利要求 {patentParsed.summary.totalClaims} 项 · 马库什{" "}
            {patentParsed.summary.uniqueMarkushVariables.length} 变量 · IPC/CPC{" "}
            {patentParsed.summary.ipcCodeCount} 项
          </span>
        </div>

        <div className="paper-lookup-matrix-actions">
          <div
            className="paper-lookup-tabs"
            role="tablist"
            aria-label="实验可重复性与化学专利解析子面板切换"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "repro"}
              data-testid="tab-btn-repro-scorer"
              className="paper-lookup-tab"
              onClick={() => {
                setActiveTab("repro");
                if (collapsed) setCollapsed(false);
              }}
            >
              <Icon name="shield" size={13} />
              <span>12 维实验可重复性评分器</span>
              <span className="paper-lookup-tab-count">
                {reproReport.score}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "patent"}
              data-testid="tab-btn-patent-parser"
              className="paper-lookup-tab"
              onClick={() => {
                setActiveTab("patent");
                if (collapsed) setCollapsed(false);
              }}
            >
              <Icon name="network" size={13} />
              <span>化学专利权利要求树 · 马库什 &amp; IPC/CPC</span>
              <span className="paper-lookup-tab-count">
                {patentParsed.summary.totalClaims}
              </span>
            </button>
          </div>

          <button
            type="button"
            className="paper-lookup-action-btn"
            data-testid="toggle-patent-repro-collapse-btn"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            <Icon name="chevron" size={12} />
            <span>{collapsed ? "展开工作台" : "收起面板"}</span>
          </button>
        </div>
      </div>

      {statusNotice && !collapsed && (
        <div
          role="status"
          style={{
            fontSize: 12,
            color: "var(--system-blue-strong)",
            fontWeight: 560,
          }}
        >
          {scrub(statusNotice)}
        </div>
      )}

      {/* ====================================================================
          SUB-TAB 1: 12-CRITERIA EXPERIMENTAL REPRODUCIBILITY SCORER
          ==================================================================== */}
      {!collapsed && activeTab === "repro" && (
        <div
          data-testid="subtab-experimental-repro-scorer"
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          {/* Preset Sample Buttons & Mode Controls */}
          <div className="paper-lookup-matrix-toolbar">
            <div className="paper-lookup-chips-row">
              <span className="paper-lookup-chip-label">实验步骤预设范本：</span>
              {REPRO_PRESET_SAMPLES.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="paper-lookup-query-chip"
                  data-testid={`repro-preset-${preset.id}`}
                  title={preset.description}
                  onClick={() => {
                    setReproText(preset.text);
                    notify(`已加载实验范本：${preset.label}`);
                  }}
                >
                  <Icon name="flask" size={11} />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            <div className="paper-lookup-matrix-actions">
              <label className="paper-lookup-checkbox">
                <input
                  type="checkbox"
                  checked={enableCorpusSplit}
                  onChange={(e) => setEnableCorpusSplit(e.target.checked)}
                />
                <span>按空行拆分多段 SI 语料统计</span>
              </label>

              <button
                type="button"
                className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                data-testid="export-repro-markdown-btn"
                onClick={handleExportReproMarkdown}
              >
                <Icon name="document" size={13} />
                <span>导出 12 维审计报告 (.md)</span>
              </button>
            </div>
          </div>

          {/* Procedure Textarea */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label
              htmlFor="lookup-repro-procedure-input"
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: "var(--graphite)",
              }}
            >
              实验合成/催化操作段落输入 (Experimental Procedure / General Procedure Text)
            </label>
            <textarea
              id="lookup-repro-procedure-input"
              data-testid="repro-procedure-textarea"
              className="paper-lookup-verifier-textarea"
              style={{ minHeight: 88 }}
              placeholder="粘贴英文或中文实验操作段落（自动核查：摩尔规模、称重体积、试剂纯度/供应商、催化剂 mol%/wt%、溶剂等级与体积、温度、定量时间、保护气氛、后处理、纯化方法、分离/内标产率基准、平行误差棒）…"
              value={scrub(reproText)}
              onChange={(e) => setReproText(e.target.value)}
            />
          </div>

          {/* Radial Score Gauge + Summary KPI Strip */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(196px, 214px) minmax(0, 1fr)",
              gap: 12,
              alignItems: "stretch",
            }}
          >
            <div
              style={{
                ...SUB_CARD_STYLE,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <img
                alt={`实验可重复性 12 维评分环形仪表盘：${reproReport.score} / 100 分`}
                data-testid="repro-radial-gauge-img"
                width={200}
                height={176}
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(reproGaugeSvg)}`}
              />
            </div>

            <div
              style={{
                ...SUB_CARD_STYLE,
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="paper-lookup-hit-title-group">
                  <span
                    className={gradeInfo.badgeClass}
                    data-testid="repro-score-badge"
                  >
                    得分 {reproReport.score} / 100
                  </span>
                  <span
                    className={gradeInfo.badgeClass}
                    data-testid="repro-grade-badge"
                    data-grade={reproReport.grade}
                  >
                    {gradeInfo.label}
                  </span>
                  <span
                    className={yieldBasisInfo.badgeClass}
                    data-testid="repro-yield-basis-badge"
                    data-yield-basis={reproReport.yieldBasis}
                  >
                    产率基准：{yieldBasisInfo.label}
                  </span>
                  <span className="paper-lookup-badge paper-lookup-badge--oa">
                    已满足 {reproReport.presentItems.length} 项
                  </span>
                  <span
                    className={
                      reproReport.missingItems.length === 0
                        ? "paper-lookup-badge paper-lookup-badge--oa"
                        : "paper-lookup-badge paper-lookup-badge--erratum"
                    }
                  >
                    待补全 {reproReport.missingItems.length} 项
                  </span>
                </div>

                {corpusSummary && (
                  <div
                    className="paper-lookup-passage"
                    data-testid="repro-corpus-summary-banner"
                    style={{ fontSize: 12 }}
                  >
                    <strong>
                      多段落 SI 语料汇总 ({corpusSummary.paragraphCount} 段)：
                    </strong>{" "}
                    平均得分 <strong>{corpusSummary.meanScore}</strong> / 100（最低{" "}
                    {corpusSummary.minScore} · 最高 {corpusSummary.maxScore}）。
                  </div>
                )}

                {reproReport.missingItems.length > 0 ? (
                  <div
                    data-testid="repro-remediation-summary"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                      padding: "8px 10px",
                      borderRadius: 9,
                      border: "1px solid rgba(217, 119, 6, 0.35)",
                      background: "rgba(254, 243, 199, 0.38)",
                      fontSize: 12,
                    }}
                  >
                    <strong style={{ color: "#b45309" }}>
                      ⚠️ 缺失维度靶向补全提示 ({reproReport.missingItems.length}{" "}
                      项待完善)：
                    </strong>
                    <ul className="paper-lookup-verifier-issues">
                      {reproReport.missingItems.map((missingId) => {
                        const meta = RUBRIC_CRITERION_META[missingId];
                        return (
                          <li
                            key={missingId}
                            data-testid={`repro-remediation-prompt-${missingId}`}
                          >
                            <strong>{meta.zhTitle}：</strong>
                            {meta.remediationPrompt}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : (
                  <div
                    className="paper-lookup-passage paper-lookup-passage--oa"
                    data-testid="repro-all-passed-banner"
                    style={{ fontSize: 12 }}
                  >
                    ✅ 当前实验操作段落已完整覆盖全部 12 项可重复性核查指标，可直接满足顶刊 Supporting Information 审核要求。
                  </div>
                )}
              </div>

              {/* Filter Bar for 12-Item Rubric Checklist */}
              <div className="paper-lookup-matrix-toolbar">
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 620,
                    color: "var(--system-blue-strong)",
                  }}
                >
                  十二项实验可重复性逐条核查清单 (12-Point Reproducibility Checklist)
                </span>
                <div className="paper-lookup-sort-group">
                  <button
                    type="button"
                    className="paper-lookup-query-chip"
                    data-active={reproFilter === "all" ? "true" : undefined}
                    onClick={() => setReproFilter("all")}
                  >
                    全部 (12)
                  </button>
                  <button
                    type="button"
                    className="paper-lookup-query-chip"
                    data-active={reproFilter === "missing" ? "true" : undefined}
                    onClick={() => setReproFilter("missing")}
                  >
                    仅看缺失 ({reproReport.missingItems.length})
                  </button>
                  <button
                    type="button"
                    className="paper-lookup-query-chip"
                    data-active={reproFilter === "present" ? "true" : undefined}
                    onClick={() => setReproFilter("present")}
                  >
                    已达标 ({reproReport.presentItems.length})
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 12-Item Checklist Grid */}
          <div
            data-testid="repro-12-criteria-checklist"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
              gap: 9,
            }}
          >
            {filteredRubricItems.map((item) => {
              const meta = RUBRIC_CRITERION_META[item.id];
              const orderIndex =
                reproReport.rubric.findIndex((r) => r.id === item.id) + 1;
              return (
                <div
                  key={item.id}
                  className="paper-lookup-snowball-item"
                  data-testid={`repro-criterion-${item.id}`}
                  data-present={item.present ? "true" : "false"}
                  style={{
                    borderColor: item.present
                      ? "rgba(22, 163, 74, 0.32)"
                      : "rgba(217, 119, 6, 0.38)",
                  }}
                >
                  <div className="paper-lookup-hit-top">
                    <div className="paper-lookup-hit-title-group">
                      <span
                        className={
                          item.present
                            ? "paper-lookup-badge paper-lookup-badge--oa"
                            : "paper-lookup-badge paper-lookup-badge--erratum"
                        }
                      >
                        #{String(orderIndex).padStart(2, "0")}{" "}
                        {item.present ? "✓ 已满足" : "✗ 缺失"}
                      </span>
                      <strong>{meta.zhTitle}</strong>
                    </div>

                    {!item.present && (
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        style={{ height: 24, fontSize: 11, padding: "0 8px" }}
                        data-testid={`repro-insert-template-${item.id}`}
                        onClick={() => handleAppendRemediationSnippet(item.id)}
                      >
                        <Icon name="compose" size={11} />
                        <span>插入补全句式</span>
                      </button>
                    )}
                  </div>

                  <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                    {item.label}
                  </div>

                  {item.present && item.evidence && (
                    <div>
                      <span className="paper-lookup-badge paper-lookup-badge--page">
                        检出证据：{scrub(item.evidence)}
                      </span>
                    </div>
                  )}

                  <div style={{ fontSize: 12, color: "var(--ink)" }}>
                    {scrub(item.diagnostic)}
                  </div>

                  {!item.present && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: "#b45309",
                        lineHeight: 1.45,
                      }}
                    >
                      整改建议：{meta.remediationPrompt}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ====================================================================
          SUB-TAB 2: PATENT CLAIM TREE, MARKUSH R-GROUP & IPC/CPC CLASSIFIER
          ==================================================================== */}
      {!collapsed && activeTab === "patent" && (
        <div
          data-testid="subtab-patent-claim-ipc-classifier"
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          {/* Patent Preset Samples + Export Button */}
          <div className="paper-lookup-matrix-toolbar">
            <div className="paper-lookup-chips-row">
              <span className="paper-lookup-chip-label">化学专利预设样本：</span>
              {PATENT_PRESET_SAMPLES.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  className="paper-lookup-query-chip"
                  data-testid={`patent-preset-${sample.id}`}
                  title={scrub(sample.patentTitle)}
                  onClick={() => {
                    setPatentText(sample.text);
                    notify(`已加载专利解析样本：${sample.label}`);
                  }}
                >
                  <Icon name="molecule" size={11} />
                  <span>{sample.label}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              className="paper-lookup-action-btn paper-lookup-action-btn--primary"
              data-testid="export-patent-markdown-btn"
              onClick={handleExportPatentMarkdown}
            >
              <Icon name="document" size={13} />
              <span>导出专利马库什与 IPC 报告 (.md)</span>
            </button>
          </div>

          {/* Patent Textarea */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label
              htmlFor="lookup-patent-claims-input"
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: "var(--graphite)",
              }}
            >
              专利权利要求书与著录项分类号输入 (Patent Claims, Markush Clauses &amp; Int. Cl. / CPC)
            </label>
            <textarea
              id="lookup-patent-claims-input"
              data-testid="patent-claims-textarea"
              className="paper-lookup-verifier-textarea"
              style={{ minHeight: 112 }}
              placeholder="粘贴化学/催化/电化学专利文本（支持 Int. Cl. / CPC 著录头、1. / Claim 1: 独立与多项从属权利要求、wherein R1 is selected from the group consisting of... 马库什基团条款）…"
              value={scrub(patentText)}
              onChange={(e) => setPatentText(e.target.value)}
            />
          </div>

          {/* Patent KPI Summary Strip */}
          <div
            className="paper-lookup-trace-grid"
            data-testid="patent-kpi-summary-grid"
          >
            <div className="paper-lookup-trace-step">
              <span className="paper-lookup-trace-step-num">
                权利要求依赖结构 (Claim Tree)
              </span>
              <div className="paper-lookup-hit-title-group">
                <span className="paper-lookup-badge paper-lookup-badge--new">
                  共 {patentParsed.summary.totalClaims} 项
                </span>
                <span className="paper-lookup-badge paper-lookup-badge--venue">
                  独立 {patentParsed.summary.independentClaimCount}
                </span>
                <span className="paper-lookup-badge paper-lookup-badge--source">
                  从属 {patentParsed.summary.dependentClaimCount}
                </span>
                {patentParsed.summary.multipleDependentClaimCount > 0 && (
                  <span className="paper-lookup-badge paper-lookup-badge--erratum">
                    多项从属 {patentParsed.summary.multipleDependentClaimCount}
                  </span>
                )}
              </div>
              <div className="paper-lookup-trace-note">
                最大从属树深度：{patentParsed.summary.maxDependencyDepth} 层 · 依赖边{" "}
                {patentParsed.dependencyEdges.length} 条
              </div>
            </div>

            <div className="paper-lookup-trace-step">
              <span className="paper-lookup-trace-step-num">
                马库什通式化学空间 (Markush R-Groups)
              </span>
              <div className="paper-lookup-hit-title-group">
                <span className="paper-lookup-badge paper-lookup-badge--oa">
                  唯一变量 {patentParsed.summary.uniqueMarkushVariables.length} 个
                </span>
                <span className="paper-lookup-badge paper-lookup-badge--page">
                  组合上限 ≈ {markushCombinatorialCount.toLocaleString()} 种
                </span>
              </div>
              <div className="paper-lookup-trace-note">
                变量集合：
                {patentParsed.summary.uniqueMarkushVariables.length > 0
                  ? patentParsed.summary.uniqueMarkushVariables.join(", ")
                  : "未检出马库什变量"}
              </div>
            </div>

            <div className="paper-lookup-trace-step">
              <span className="paper-lookup-trace-step-num">
                WIPO IPC / CPC 催化与化学分类
              </span>
              <div className="paper-lookup-hit-title-group">
                <span className="paper-lookup-badge paper-lookup-badge--venue">
                  分类号 {patentParsed.summary.ipcCodeCount} 项
                </span>
                <span className="paper-lookup-badge paper-lookup-badge--oa">
                  ⚡ 催化相关 {patentParsed.summary.catalysisRelatedIpcCount} 项
                </span>
              </div>
              <div className="paper-lookup-trace-note">
                主导领域：
                {patentParsed.summary.dominantDomains.length > 0
                  ? patentParsed.summary.dominantDomains
                      .map((d) => IPC_DOMAIN_LABELS[d])
                      .join(" · ")
                  : "待输入 IPC/CPC 代码"}
              </div>
            </div>
          </div>

          {patentParsed.unresolvedParentClaims.length > 0 && (
            <div
              className="paper-lookup-inline-error"
              data-testid="patent-unresolved-claims-alert"
              role="alert"
            >
              ⚠️ 检出悬空或前向非法引用的母权利要求编号：#
              {patentParsed.unresolvedParentClaims.join(", #")}
              （请核对权利要求书编号连续性）。
            </div>
          )}

          {/* Section 1: IPC / CPC Classification Badges & Single-Code Live Inspector */}
          <div
            style={{
              ...SUB_CARD_STYLE,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
            data-testid="patent-ipc-classifications-section"
          >
            <div className="paper-lookup-matrix-toolbar">
              <div className="paper-lookup-hit-title-group">
                <Icon name="spark" size={15} />
                <strong>IPC / CPC 催化与化学专利分类号徽章 (C07 / B01J / H01M)</strong>
              </div>

              <div className="paper-lookup-sort-group">
                {(
                  [
                    ["ALL", `全部 (${patentParsed.ipcClassifications.length})`],
                    [
                      "CATALYSIS_ONLY",
                      `⚡ 催化核心 (${patentParsed.summary.catalysisRelatedIpcCount})`,
                    ],
                    ["C07", `C07 (${patentParsed.subclassBreakdown.C07.length})`],
                    [
                      "B01J",
                      `B01J (${patentParsed.subclassBreakdown.B01J.length})`,
                    ],
                    [
                      "H01M",
                      `H01M (${patentParsed.subclassBreakdown.H01M.length})`,
                    ],
                    [
                      "OTHER",
                      `其他 (${patentParsed.subclassBreakdown.OTHER.length})`,
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="paper-lookup-query-chip"
                    data-active={ipcFamilyFilter === key ? "true" : undefined}
                    onClick={() => setIpcFamilyFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredIpcList.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--graphite)" }}>
                当前筛选条件下暂无 IPC / CPC 分类号。
              </div>
            ) : (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))",
                  gap: 8,
                }}
                data-testid="patent-ipc-badge-list"
              >
                {filteredIpcList.map((ipc) => {
                  const familyMeta = FOCUS_FAMILY_META[ipc.focusFamily];
                  return (
                    <div
                      key={ipc.code}
                      className="paper-lookup-snowball-item"
                      data-testid={`patent-ipc-card-${ipc.code.replace(/[\s/]+/g, "-")}`}
                      data-catalysis={ipc.isCatalysisRelated ? "true" : "false"}
                    >
                      <div className="paper-lookup-hit-title-group">
                        <span className="paper-lookup-badge paper-lookup-badge--page">
                          {ipc.code}
                        </span>
                        <span className="paper-lookup-badge">{ipc.scheme}</span>
                        <span className={familyMeta.badgeClass}>
                          {ipc.focusFamily}
                        </span>
                        {ipc.isCatalysisRelated && (
                          <span className="paper-lookup-badge paper-lookup-badge--oa">
                            ⚡ 催化核心
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: "var(--ink)",
                        }}
                      >
                        {ipc.technicalFocus}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                        {IPC_DOMAIN_LABELS[ipc.domain]} · {ipc.subclassTitle}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Single IPC/CPC Quick Classifier */}
            <div className="paper-lookup-scope-row">
              <label
                htmlFor="quick-ipc-code-inspector"
                className="paper-lookup-field"
              >
                <span>单码速查 (IPC/CPC)：</span>
              </label>
              <input
                id="quick-ipc-code-inspector"
                type="text"
                className="paper-lookup-inline-filter"
                style={{ maxWidth: 220, height: 29 }}
                placeholder="输入如 B01J 23/44 或 H01M 4/92…"
                value={quickIpcQuery}
                onChange={(e) => setQuickIpcQuery(e.target.value)}
              />
              {quickIpcQuery.trim() && (
                <span style={{ fontSize: 12, color: "var(--ink)" }}>
                  {quickClassifiedIpc ? (
                    <>
                      <strong>{quickClassifiedIpc.code}</strong> [
                      {quickClassifiedIpc.focusFamily}
                      {quickClassifiedIpc.isCatalysisRelated ? " · ⚡催化" : ""}
                      ] — {quickClassifiedIpc.technicalFocus}
                    </>
                  ) : (
                    "格式未匹配有效 WIPO IPC/CPC 分类号"
                  )}
                </span>
              )}
            </div>
          </div>

          {/* Section 2: Markush R-Group Substituent Table */}
          <div
            style={{
              ...SUB_CARD_STYLE,
              display: "flex",
              flexDirection: "column",
              gap: 9,
            }}
            data-testid="patent-markush-table-section"
          >
            <div className="paper-lookup-hit-title-group">
              <Icon name="molecule" size={15} />
              <strong>马库什 R 基通式取代基成员表 (Markush Substituent Table)</strong>
              <span className="paper-lookup-badge paper-lookup-badge--source">
                共 {patentParsed.markushDefinitions.length} 条变量条款
              </span>
            </div>

            {patentParsed.markushDefinitions.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--graphite)" }}>
                当前专利文本中未检出马库什通式变量定义（如 &ldquo;wherein R1 is selected from the group consisting of...&rdquo;）。
              </div>
            ) : (
              <div className="paper-lookup-table-wrap">
                <table
                  className="paper-lookup-table"
                  data-testid="patent-markush-substituent-table"
                  style={{ minWidth: 680 }}
                >
                  <thead>
                    <tr>
                      <th>变量符号</th>
                      <th>权利要求</th>
                      <th>马库什限定类型</th>
                      <th>取代基 / 基团备选成员 (Members)</th>
                      <th>原文条款摘录</th>
                    </tr>
                  </thead>
                  <tbody>
                    {patentParsed.markushDefinitions.map((def, idx) => (
                      <tr
                        key={`${def.variable}-${def.claimNumber ?? "raw"}-${idx}`}
                        data-testid={`markush-row-${def.variable}-${def.claimNumber ?? "0"}`}
                      >
                        <td>
                          <span className="paper-lookup-badge paper-lookup-badge--page">
                            {def.variable}
                          </span>
                        </td>
                        <td>
                          {def.claimNumber !== null ? (
                            <span className="paper-lookup-badge paper-lookup-badge--source">
                              Claim #{def.claimNumber}
                            </span>
                          ) : (
                            <span className="paper-lookup-badge">说明书</span>
                          )}
                        </td>
                        <td>
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                              alignItems: "flex-start",
                            }}
                          >
                            <span className="paper-lookup-badge paper-lookup-badge--venue">
                              {MARKUSH_SELECTION_LABELS[def.selectionType]}
                            </span>
                            {def.independently && (
                              <span className="paper-lookup-badge paper-lookup-badge--oa">
                                各自独立 (independently)
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="paper-lookup-concept-pills">
                            {def.members.map((member, mIdx) => (
                              <span
                                key={mIdx}
                                className="paper-lookup-metric-pill"
                              >
                                {scrub(member)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td
                          style={{
                            maxWidth: 260,
                            fontSize: 11.5,
                            color: "var(--graphite)",
                          }}
                        >
                          {scrub(def.rawClause)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Section 3: Parent-Child Independent/Dependent Claim Tree */}
          <div
            style={{
              ...SUB_CARD_STYLE,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
            data-testid="patent-claim-tree-section"
          >
            <div className="paper-lookup-matrix-toolbar">
              <div className="paper-lookup-hit-title-group">
                <Icon name="network" size={15} />
                <strong>独立/从属权利要求父子依赖树 (Parent-Child Claim Tree)</strong>
              </div>

              <label className="paper-lookup-field">
                <span>权利要求主题筛选：</span>
                <select
                  className="paper-lookup-select"
                  aria-label="专利权利要求法定主题类别筛选"
                  value={claimCategoryFilter}
                  onChange={(e) =>
                    setClaimCategoryFilter(
                      e.target.value as ClaimCategory | "all",
                    )
                  }
                >
                  <option value="all">
                    全部主题 ({patentParsed.claims.length})
                  </option>
                  <option value="compound">化合物/催化剂 (Compound)</option>
                  <option value="composition">组合物/配方 (Composition)</option>
                  <option value="process">合成/催化工艺 (Process)</option>
                  <option value="apparatus">反应器/电化学器件 (Apparatus)</option>
                  <option value="other">其他主题 (Other)</option>
                </select>
              </label>
            </div>

            {/* Safe SVG Claim Tree Overview */}
            <div style={{ overflowX: "auto" }}>
              <img
                alt={`专利权利要求父子依赖拓扑图，共 ${patentParsed.summary.totalClaims} 项权利要求`}
                data-testid="patent-claim-tree-svg-img"
                width={540}
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(claimTreeSvg)}`}
                style={{ maxWidth: "100%", height: "auto", display: "block" }}
              />
            </div>

            {patentParsed.claimTrees.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--graphite)" }}>
                未解析出编号权利要求，请确保每条权利要求以 &ldquo;1. &rdquo; 或 &ldquo;Claim 1: &rdquo; 开头。
              </div>
            ) : (
              <div
                data-testid="patent-claim-tree-hierarchy"
                style={{ display: "flex", flexDirection: "column", gap: 8 }}
              >
                {patentParsed.claimTrees.map((rootNode) =>
                  renderClaimTreeNode(rootNode),
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
