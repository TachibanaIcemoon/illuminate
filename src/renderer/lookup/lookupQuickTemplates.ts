import type { LiteratureWatchKind } from "../../shared/literature/advancedLookupContracts";
import type { PublicAcademicSourceID } from "../../shared/literature/publicLookupTypes";
import { DEFAULT_PROJECT_ID } from "../projects/types";
import {
  DEFAULT_WATCH_INTERVAL_HOURS,
  buildWatchLookupQuery,
} from "./topicWatchStore";

export type LookupDisciplineTemplateID =
  | "heterogeneous-biomass-catalysis"
  | "photo-electrocatalytic-synthesis"
  | "battery-energy-storage"
  | "organic-asymmetric-catalysis"
  | "computational-chemistry-ai4s"
  | "biomedicine-chemical-biology";

export interface LookupDisciplineTemplate {
  readonly id: LookupDisciplineTemplateID;
  readonly disciplineLabel: string;
  readonly title: string;
  readonly sampleQuery: string;
  readonly expandedQueries: [string, string, string];
  readonly recommendedSources: PublicAcademicSourceID[];
  readonly sampleJournalTitle: string;
  readonly sampleJournalIssn: string;
  readonly comparisonFocusMetrics: string[];
}

export type TemplateWatchPresetKind = Extract<
  LiteratureWatchKind,
  "topic" | "journal"
>;

export interface BuildWatchPresetOptions {
  readonly projectId?: string;
  readonly kind?: TemplateWatchPresetKind;
  readonly label?: string;
  readonly intervalHours?: number;
  readonly enabled?: boolean;
}

export interface LookupWatchPreset {
  readonly templateId: LookupDisciplineTemplateID;
  readonly projectId: string;
  readonly kind: TemplateWatchPresetKind;
  readonly label: string;
  readonly queryOrIdentifier: string;
  readonly enabled: boolean;
  readonly intervalHours: number;
  readonly expandedQueries: string[];
  readonly recommendedSources: PublicAcademicSourceID[];
  readonly sampleJournalIssn: string;
  readonly sampleJournalTitle: string;
}

/**
 * Curated zero-key public academic lookup templates across 6 major experimental
 * and computational scientific domains. Every `sampleJournalIssn` is a verified
 * ISO 3297 ISSN with valid mod-11 check digit.
 */
export const PAPER_LOOKUP_DISCIPLINE_TEMPLATES: readonly LookupDisciplineTemplate[] =
  [
    {
      id: "heterogeneous-biomass-catalysis",
      disciplineLabel: "多相与生物质催化",
      title: "HMF -> DFF / FDCA 选择性氧化",
      sampleQuery:
        "5-hydroxymethylfurfural HMF selective aerobic oxidation to 2,5-diformylfuran DFF and FDCA over heterogeneous catalysts",
      expandedQueries: [
        "5-hydroxymethylfurfural HMF selective oxidation 2,5-diformylfuran DFF heterogeneous catalyst",
        "HMF aerobic oxidation FDCA 2,5-furandicarboxylic acid supported metal oxide turnover frequency",
        "biomass furanics HMF to DFF FDCA catalytic mechanism selectivity review 多相催化选择性氧化",
      ],
      recommendedSources: [
        "openalex",
        "crossref",
        "europepmc",
        "semanticscholar",
      ],
      sampleJournalTitle: "ACS Catalysis",
      sampleJournalIssn: "2155-5435",
      comparisonFocusMetrics: [
        "HMF 转化率 (Conversion %)",
        "DFF / FDCA 选择性 (Selectivity %)",
        "目标产物收率 (Yield %)",
        "反应温度与时间 (°C / h)",
        "催化剂负载量与 TOF (h⁻¹)",
      ],
    },
    {
      id: "photo-electrocatalytic-synthesis",
      disciplineLabel: "光催化与电催化合成",
      title: "可见光自由基偶联 / CO₂ 电还原",
      sampleQuery:
        "visible-light photoredox radical cross-coupling and electrocatalytic CO2 reduction Faradaic efficiency",
      expandedQueries: [
        "visible-light photoredox catalysis radical cross-coupling quantum yield mechanism",
        "electrocatalytic CO2 reduction C2+ products Faradaic efficiency current density Cu catalyst",
        "photoelectrochemical synthesis metallaphotoredox CO2RR overpotential stability review 光催化电催化还原",
      ],
      recommendedSources: [
        "openalex",
        "crossref",
        "semanticscholar",
        "europepmc",
      ],
      sampleJournalTitle: "Nature Catalysis",
      sampleJournalIssn: "2520-1158",
      comparisonFocusMetrics: [
        "法拉第效率 (Faradaic Efficiency %)",
        "电流密度与过电位 (mA cm⁻² / mV)",
        "表观量子产率 (AQY / Φ %)",
        "照射波长与光源功率 (nm / W)",
        "催化稳定性时长 (Stability h)",
      ],
    },
    {
      id: "battery-energy-storage",
      disciplineLabel: "电池与储能材料",
      title: "固态电解质界面 SEI / 高镍正极",
      sampleQuery:
        "solid electrolyte interphase SEI formation on Ni-rich NCM cathode and lithium metal battery cycling stability",
      expandedQueries: [
        "solid electrolyte interphase SEI Ni-rich layered cathode NCM811 cycling stability",
        "solid-state electrolyte lithium metal anode interfacial resistance Coulombic efficiency",
        "high-nickel cathode electrolyte additive LiF-rich SEI capacity retention review 固态电解质界面高镍正极",
      ],
      recommendedSources: ["openalex", "crossref", "arxiv", "semanticscholar"],
      sampleJournalTitle: "Nature Energy",
      sampleJournalIssn: "2058-7546",
      comparisonFocusMetrics: [
        "库仑效率 (Coulombic Efficiency %)",
        "循环容量保持率 (Capacity Retention %)",
        "首圈比容量与倍率 (mAh g⁻¹ / C-rate)",
        "界面阻抗与离子电导率 (Ω cm² / mS cm⁻¹)",
        "工作电压窗口 (Voltage Window V)",
      ],
    },
    {
      id: "organic-asymmetric-catalysis",
      disciplineLabel: "有机方法学与不对称催化",
      title: "手性配体交叉偶联 / % ee 对映选择性",
      sampleQuery:
        "asymmetric transition-metal chiral ligand cross-coupling high enantiomeric excess ee substrate scope",
      expandedQueries: [
        "enantioselective transition-metal cross-coupling chiral ligand enantiomeric excess",
        "asymmetric catalysis C-C C-N bond formation diastereoselectivity substrate scope",
        "chiral phosphine box ligand asymmetric cross-coupling mechanism review 手性配体不对称偶联对映选择性",
      ],
      recommendedSources: ["openalex", "crossref", "europepmc", "pubmed"],
      sampleJournalTitle: "Angewandte Chemie International Edition",
      sampleJournalIssn: "1433-7851",
      comparisonFocusMetrics: [
        "分离收率 (Isolated Yield %)",
        "对映体过量值 (% ee)",
        "非对映选择性 (dr)",
        "金属与手性配体负载量 (mol %)",
        "溶剂体系与反应温度 (°C)",
      ],
    },
    {
      id: "computational-chemistry-ai4s",
      disciplineLabel: "计算化学与 AI4Science",
      title: "DFT 决速步能垒 / 贝叶斯反应优化",
      sampleQuery:
        "density functional theory DFT rate-determining step activation barrier and Bayesian reaction condition optimization",
      expandedQueries: [
        "density functional theory DFT transition state activation free energy barrier catalysis",
        "multi-objective Bayesian optimization reaction condition screening self-driving lab",
        "machine learning interatomic potential reaction yield prediction benchmark review 计算化学决速步能垒贝叶斯优化",
      ],
      recommendedSources: [
        "openalex",
        "arxiv",
        "semanticscholar",
        "dblp",
        "crossref",
      ],
      sampleJournalTitle: "Journal of Chemical Theory and Computation",
      sampleJournalIssn: "1549-9618",
      comparisonFocusMetrics: [
        "决速步活化自由能垒 (ΔG‡ kcal mol⁻¹)",
        "泛函与基组级别 (Functional / Basis Set)",
        "预测误差 (MAE / RMSE)",
        "收敛所需实验轮次 (Optimization Iterations)",
        "决定系数与不确定度校准 (R²)",
      ],
    },
    {
      id: "biomedicine-chemical-biology",
      disciplineLabel: "生物医药与化学生物学",
      title: "PROTAC 靶向蛋白降解 / 构效关系",
      sampleQuery:
        "PROTAC targeted protein degradation E3 ubiquitin ligase linker structure-activity relationship DC50 Dmax",
      expandedQueries: [
        "PROTAC targeted protein degradation CRBN VHL E3 ligase DC50 Dmax",
        "proteolysis targeting chimera linker optimization ternary complex cooperativity SAR",
        "targeted protein degrader oral bioavailability pharmacokinetics clinical review 靶向蛋白降解构效关系",
      ],
      recommendedSources: [
        "pubmed",
        "europepmc",
        "openalex",
        "crossref",
        "semanticscholar",
      ],
      sampleJournalTitle: "Journal of Medicinal Chemistry",
      sampleJournalIssn: "0022-2623",
      comparisonFocusMetrics: [
        "半数降解浓度 (DC₅₀ nM)",
        "最大降解率 (Dmax %)",
        "靶标结合亲和力与协同因子 (Kd / α)",
        "细胞增殖抑制活性 (IC₅₀ nM)",
        "口服生物利用度与半衰期 (F % / t₁/₂)",
      ],
    },
  ];

const ISSN_FORMAT_REGEX = /^(\d{4})-(\d{3})([\dXx])$/;

/**
 * Validates an ISSN string (`DDDD-DDDC`) against ISO 3297 format and mod-11 check digit.
 */
export function isValidIssnChecksum(issn: string): boolean {
  const match = ISSN_FORMAT_REGEX.exec((issn ?? "").trim());
  if (!match) return false;
  const digits = `${match[1]}${match[2]}`;
  const checkChar = match[3]!.toUpperCase();
  let weightedSum = 0;
  for (let i = 0; i < 7; i += 1) {
    weightedSum += Number(digits[i]) * (8 - i);
  }
  const checkValue = checkChar === "X" ? 10 : Number(checkChar);
  return (weightedSum + checkValue) % 11 === 0;
}

function cloneDisciplineTemplate(
  template: LookupDisciplineTemplate,
): LookupDisciplineTemplate {
  return {
    ...template,
    expandedQueries: [
      template.expandedQueries[0],
      template.expandedQueries[1],
      template.expandedQueries[2],
    ],
    recommendedSources: [...template.recommendedSources],
    comparisonFocusMetrics: [...template.comparisonFocusMetrics],
  };
}

function isLookupDisciplineTemplateObject(
  value: unknown,
): value is LookupDisciplineTemplate {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as LookupDisciplineTemplate).id === "string" &&
      typeof (value as LookupDisciplineTemplate).sampleQuery === "string" &&
      typeof (value as LookupDisciplineTemplate).sampleJournalIssn ===
        "string" &&
      Array.isArray((value as LookupDisciplineTemplate).expandedQueries),
  );
}

/**
 * Returns a defensive copy of all 6 disciplinary Paper Lookup quick templates.
 */
export function listLookupDisciplineTemplates(): LookupDisciplineTemplate[] {
  return PAPER_LOOKUP_DISCIPLINE_TEMPLATES.map(cloneDisciplineTemplate);
}

/**
 * Resolves a disciplinary template by `id` (case-insensitive, trimmed),
 * falling back to exact `disciplineLabel` or `title` match.
 */
export function findLookupDisciplineTemplate(
  templateIdOrLabel: string,
): LookupDisciplineTemplate | undefined {
  const normalized = (templateIdOrLabel ?? "").trim().toLowerCase();
  if (!normalized) return undefined;

  const byId = PAPER_LOOKUP_DISCIPLINE_TEMPLATES.find(
    (tpl) => tpl.id.toLowerCase() === normalized,
  );
  if (byId) return cloneDisciplineTemplate(byId);

  const byExactLabelOrTitle = PAPER_LOOKUP_DISCIPLINE_TEMPLATES.find(
    (tpl) =>
      tpl.disciplineLabel.toLowerCase() === normalized ||
      tpl.title.toLowerCase() === normalized,
  );
  return byExactLabelOrTitle
    ? cloneDisciplineTemplate(byExactLabelOrTitle)
    : undefined;
}

/**
 * Builds a ready-to-subscribe Topic or Journal ISSN watch preset from a
 * disciplinary template (or template ID), compatible with `upsertWatchSubscription`
 * and `buildWatchLookupQuery` in `topicWatchStore`.
 */
export function buildWatchPresetFromTemplate(
  template: LookupDisciplineTemplate,
  options?: BuildWatchPresetOptions | TemplateWatchPresetKind,
): LookupWatchPreset;
export function buildWatchPresetFromTemplate(
  templateId: LookupDisciplineTemplateID,
  options?: BuildWatchPresetOptions | TemplateWatchPresetKind,
): LookupWatchPreset;
export function buildWatchPresetFromTemplate(
  templateOrId: LookupDisciplineTemplate | string,
  options?: BuildWatchPresetOptions | TemplateWatchPresetKind,
): LookupWatchPreset | undefined;
export function buildWatchPresetFromTemplate(
  templateOrId: LookupDisciplineTemplate | string,
  options?: BuildWatchPresetOptions | TemplateWatchPresetKind,
): LookupWatchPreset | undefined {
  const resolvedTemplate = isLookupDisciplineTemplateObject(templateOrId)
    ? templateOrId
    : findLookupDisciplineTemplate(templateOrId);
  if (!resolvedTemplate) {
    return undefined;
  }

  const parsedOptions: BuildWatchPresetOptions =
    typeof options === "string" ? { kind: options } : (options ?? {});

  const kind: TemplateWatchPresetKind =
    parsedOptions.kind === "journal" ? "journal" : "topic";
  const projectId =
    (parsedOptions.projectId ?? "").trim() || DEFAULT_PROJECT_ID;
  const enabled =
    typeof parsedOptions.enabled === "boolean" ? parsedOptions.enabled : true;
  const intervalHours =
    typeof parsedOptions.intervalHours === "number" &&
    Number.isFinite(parsedOptions.intervalHours) &&
    parsedOptions.intervalHours > 0
      ? parsedOptions.intervalHours
      : DEFAULT_WATCH_INTERVAL_HOURS;

  const customLabel = (parsedOptions.label ?? "").trim();

  if (kind === "journal") {
    const queryOrIdentifier = resolvedTemplate.sampleJournalIssn.trim();
    const label =
      customLabel ||
      `${resolvedTemplate.sampleJournalTitle} (${queryOrIdentifier})`;
    const { expandedQueries } = buildWatchLookupQuery({
      kind: "journal",
      queryOrIdentifier,
    });

    return {
      templateId: resolvedTemplate.id,
      projectId,
      kind: "journal",
      label,
      queryOrIdentifier,
      enabled,
      intervalHours,
      expandedQueries,
      recommendedSources: [...resolvedTemplate.recommendedSources],
      sampleJournalIssn: queryOrIdentifier,
      sampleJournalTitle: resolvedTemplate.sampleJournalTitle,
    };
  }

  const queryOrIdentifier = resolvedTemplate.sampleQuery.trim();
  const label =
    customLabel ||
    `${resolvedTemplate.disciplineLabel} · ${resolvedTemplate.title}`;

  return {
    templateId: resolvedTemplate.id,
    projectId,
    kind: "topic",
    label,
    queryOrIdentifier,
    enabled,
    intervalHours,
    expandedQueries: [...resolvedTemplate.expandedQueries],
    recommendedSources: [...resolvedTemplate.recommendedSources],
    sampleJournalIssn: resolvedTemplate.sampleJournalIssn,
    sampleJournalTitle: resolvedTemplate.sampleJournalTitle,
  };
}
