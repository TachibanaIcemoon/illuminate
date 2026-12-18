import {
  useCallback,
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
  analyzeBradfordZones,
  analyzeZipfKeywordRanks,
  fitLotkaAuthorProductivity,
  type BradfordAnalysisResult,
  type BradfordZoneId,
  type LotkaFitResult,
  type ZipfAnalysisOptions,
  type ZipfAnalysisResult,
} from "../../shared/literature/intel/bradfordLotkaZipf";
import {
  computeBibliographicCoupling,
  computeCoCitationMatrix,
  type BibliographicCouplingResult,
  type ClusterWeightMetric,
  type CoCitationMatrixResult,
  type PaperWithReferences,
} from "../../shared/literature/intel/coCitationCoupling";
import {
  analyzeTopicBurstTimelines,
  detectTopicCitationBursts,
  type KleinbergBurstOptions,
  type TermBurstTimeline,
  type TopicCitationBurst,
} from "../../shared/literature/intel/kleinbergBurstDetector";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";

// ============================================================================
// Public Types & Interfaces
// ============================================================================

export interface LookupBibliometricPaperInput {
  readonly id?: string;
  readonly title: string;
  readonly authors?: readonly string[];
  readonly journal?: string;
  readonly year?: number;
  readonly keywords?: readonly string[];
  /** Optional fields present when PublicLookupPaperItem[] is passed directly from /lookup. */
  readonly abstract?: string;
  readonly matchedQueries?: readonly string[];
  readonly referencedOpenAlexIds?: readonly string[];
  readonly references?: readonly string[];
  readonly doi?: string;
  readonly citationCount?: number;
}

export type BibliometricsPanelTabId =
  | "all"
  | "bradford"
  | "lotka"
  | "zipf"
  | "burst";

export type CatalyticDemoPresetId =
  | "hmf_sac_catalysis"
  | "co2rr_electrocatalysis";

export interface AuthorProductivitySummary {
  readonly rank: number;
  readonly author: string;
  readonly paperCount: number;
  readonly paperShare: number;
  readonly firstYear: number | null;
  readonly lastYear: number | null;
}

export interface LookupBibliometricsComputeOptions {
  readonly kleinberg?: KleinbergBurstOptions;
  readonly zipf?: ZipfAnalysisOptions;
  readonly clusterWeightMetric?: ClusterWeightMetric;
}

export interface LookupBibliometricsBundle {
  readonly paperCount: number;
  readonly papersWithYearCount: number;
  readonly minYear: number | null;
  readonly maxYear: number | null;
  readonly yearlyPaperCounts: ReadonlyArray<{
    readonly year: number;
    readonly count: number;
  }>;
  readonly bradford: BradfordAnalysisResult;
  readonly lotka: LotkaFitResult;
  readonly topAuthors: readonly AuthorProductivitySummary[];
  readonly zipf: ZipfAnalysisResult;
  readonly bursts: readonly TopicCitationBurst[];
  readonly burstTimelines: readonly TermBurstTimeline[];
  readonly coupling: BibliographicCouplingResult;
  readonly coCitation: CoCitationMatrixResult;
}

export interface LookupBibliometricsBurstPanelProps {
  readonly papers?: ReadonlyArray<LookupBibliometricPaperInput>;
  readonly defaultExpanded?: boolean;
  readonly defaultTab?: BibliometricsPanelTabId;
  readonly defaultPresetId?: CatalyticDemoPresetId;
  readonly initialKleinbergScalingS?: number;
  readonly initialKleinbergGamma?: number;
  readonly initialZipfSalienceZ?: number;
  readonly onExportReport?: (markdown: string) => void;
}

// ============================================================================
// Built-in Catalytic Literature Demo Datasets (Fallback & 1-Click Presets)
// ============================================================================

export const DEMO_HMF_SAC_CATALYSIS_PAPERS: readonly LookupBibliometricPaperInput[] = [
  {
    id: "demo-cat-01",
    title: "Aerobic Selective Oxidation of 5-Hydroxymethylfurfural to DFF over Au-Pd/CeO2",
    authors: ["Avelino Corma", "Sara Iborra"],
    journal: "ACS Catalysis",
    year: 2019,
    keywords: ["hmf oxidation", "heterogeneous catalysis", "dff selectivity", "ceria support", "biomass valorization"],
    references: ["ref:Corma2007-ChemRev", "ref:RomanLeshkov2006-Science", "ref:Davis2014-GreenChem"],
  },
  {
    id: "demo-cat-02",
    title: "Base-Free Oxidation of Biomass Furans on Defective Ceria Nanorods",
    authors: ["Yuriy Román-Leshkov", "Elena Nikolla"],
    journal: "Journal of Catalysis",
    year: 2019,
    keywords: ["hmf oxidation", "heterogeneous catalysis", "oxygen vacancy", "ceria support", "fdca synthesis"],
    references: ["ref:Corma2007-ChemRev", "ref:RomanLeshkov2006-Science"],
  },
  {
    id: "demo-cat-03",
    title: "CuBr2/TEMPO Homogeneous-Heterogeneous Hybrid Aerobic HMF Oxidation",
    authors: ["Shannon S. Stahl", "Janis V. Musso"],
    journal: "Green Chemistry",
    year: 2019,
    keywords: ["hmf oxidation", "dff selectivity", "tempo mediator", "biomass valorization"],
    references: ["ref:Stahl2011-JACS", "ref:Corma2007-ChemRev"],
  },
  {
    id: "demo-cat-04",
    title: "Photocatalytic Selective Conversion of Furfural Derivatives on Mesoporous Carbon Nitride",
    authors: ["Matthias Beller", "Henrik Junge"],
    journal: "ChemSusChem",
    year: 2019,
    keywords: ["hmf oxidation", "photocatalysis", "heterogeneous catalysis"],
    references: ["ref:Corma2007-ChemRev", "ref:Wang2009-NatMater-C3N4"],
  },
  {
    id: "demo-cat-05",
    title: "Supported Ruthenium Clusters for Selective Furan Dialdehyde Synthesis",
    authors: ["Avelino Corma", "Mercedes Boronat"],
    journal: "ACS Catalysis",
    year: 2020,
    keywords: ["hmf oxidation", "heterogeneous catalysis", "dff selectivity", "dft microkinetics"],
    references: ["ref:Corma2007-ChemRev", "ref:Norskov2004-CHE", "ref:Davis2014-GreenChem"],
  },
  {
    id: "demo-cat-06",
    title: "Operando Infrared Tracking of Aldehyde Intermediates in Furan Oxidation",
    authors: ["Bert M. Weckhuysen", "Ina Vollmer"],
    journal: "Journal of Catalysis",
    year: 2020,
    keywords: ["hmf oxidation", "heterogeneous catalysis", "in situ xas", "biomass valorization"],
    references: ["ref:Weckhuysen2010-ChemSocRev", "ref:Corma2007-ChemRev"],
  },
  {
    id: "demo-cat-07",
    title: "Spinel MnCo2O4 Microspheres for Solvent-Minimized Furanyl Alcohol Oxidation",
    authors: ["Claire Sanchez", "David Portehault"],
    journal: "Catalysis Science & Technology",
    year: 2020,
    keywords: ["hmf oxidation", "oxygen vacancy", "spinel oxide"],
    references: ["ref:Davis2014-GreenChem", "ref:RomanLeshkov2006-Science"],
  },
  {
    id: "demo-cat-08",
    title: "Continuous Microflow Aerobic Oxidation of HMF in Green Carbonate Solvents",
    authors: ["Yuriy Román-Leshkov", "Klavs F. Jensen"],
    journal: "Green Chemistry",
    year: 2020,
    keywords: ["hmf oxidation", "dff selectivity", "flow microreactor"],
    references: ["ref:RomanLeshkov2006-Science", "ref:Stahl2011-JACS"],
  },
  {
    id: "demo-cat-09",
    title: "Interfacial Electron Transfer in Pt/CeO2 Biomass Oxidation Catalysts",
    authors: ["Avelino Corma", "Pedro Serna"],
    journal: "Angewandte Chemie International Edition",
    year: 2021,
    keywords: ["hmf oxidation", "heterogeneous catalysis", "ceria support", "dft microkinetics"],
    references: ["ref:Corma2007-ChemRev", "ref:Zhang2011-NatChem-SAC"],
  },
  {
    id: "demo-cat-10",
    title: "Paired Electrocatalytic HMF Oxidation and Hydrogen Evolution in Alkaline Flow Cells",
    authors: ["Shannon S. Stahl", "Kyoung-Shin Choi"],
    journal: "Energy & Environmental Science",
    year: 2021,
    keywords: ["hmf oxidation", "electrocatalysis", "single-atom catalyst"],
    references: ["ref:Stahl2011-JACS", "ref:Norskov2004-CHE"],
  },
  {
    id: "demo-cat-11",
    title: "Photoredox Singlet-Oxygen Pathway for Selective Biomass Aldehyde Production",
    authors: ["Matthias Beller", "Jabor Rabeah"],
    journal: "Industrial & Engineering Chemistry Research",
    year: 2021,
    keywords: ["hmf oxidation", "photocatalysis"],
    references: ["ref:Wang2009-NatMater-C3N4", "ref:Corma2007-ChemRev"],
  },
  {
    id: "demo-cat-12",
    title: "Atomically Dispersed Pt1/FeOx Active Sites for Selective Hydrogenation and Oxidation",
    authors: ["Tao Zhang", "Jun Li", "Botao Qiao"],
    journal: "Nature Catalysis",
    year: 2022,
    keywords: ["single-atom catalyst", "heterogeneous catalysis", "dft microkinetics", "in situ xas"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Norskov2004-CHE", "ref:Li2018-NatCatal"],
  },
  {
    id: "demo-cat-13",
    title: "Asymmetric N,O-Coordinated Co1 Single-Atom Sites for Selective C-O Activation",
    authors: ["Tao Zhang", "Aiqin Wang"],
    journal: "ACS Catalysis",
    year: 2022,
    keywords: ["single-atom catalyst", "heterogeneous catalysis", "electrocatalysis", "bader charge"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Li2018-NatCatal"],
  },
  {
    id: "demo-cat-14",
    title: "Dynamic Coordination Evolution of Cu1-N4 Sites Tracked by Operando XANES",
    authors: ["Beatriz Roldan Cuenya", "Sebastian Kunze"],
    journal: "Journal of the American Chemical Society",
    year: 2022,
    keywords: ["single-atom catalyst", "electrocatalysis", "in situ xas"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Weckhuysen2010-ChemSocRev"],
  },
  {
    id: "demo-cat-15",
    title: "Ceria-Anchored Ru1 Single Atoms Boost Selective Alcohol Dehydrogenation",
    authors: ["Avelino Corma", "Lichen Liu"],
    journal: "Applied Catalysis B: Environment and Energy",
    year: 2022,
    keywords: ["single-atom catalyst", "ceria support", "oxygen vacancy"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Corma2007-ChemRev"],
  },
  {
    id: "demo-cat-16",
    title: "Dual-Atom Fe-Ni Sites Breaking Linear Scaling Relations in Oxygen Electrocatalysis",
    authors: ["Jun Li", "Yadong Li"],
    journal: "Nature Catalysis",
    year: 2023,
    keywords: ["single-atom catalyst", "electrocatalysis", "dft microkinetics", "sabatier volcano"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Norskov2004-CHE", "ref:Li2018-NatCatal"],
  },
  {
    id: "demo-cat-17",
    title: "Gram-Scale Synthesis of Thermally Stable Pd1 Single-Atom Alloy Catalysts",
    authors: ["Tao Zhang", "Xiaodong Wang"],
    journal: "Journal of Catalysis",
    year: 2023,
    keywords: ["single-atom catalyst", "heterogeneous catalysis"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Li2018-NatCatal"],
  },
  {
    id: "demo-cat-18",
    title: "Microenvironment Modulation of Single-Atom Photocatalysts on Defective TiO2",
    authors: ["Lin Ye", "Huaming Li"],
    journal: "Applied Catalysis B: Environment and Energy",
    year: 2023,
    keywords: ["single-atom catalyst", "single-atom catalyst", "photocatalysis"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Wang2009-NatMater-C3N4"],
  },
  {
    id: "demo-cat-19",
    title: "X-Ray Emission Spectroscopy of High-Valence Mn1-N3O1 Single-Atom Centers",
    authors: ["Bert M. Weckhuysen", "Florian Meirer"],
    journal: "Angewandte Chemie International Edition",
    year: 2023,
    keywords: ["single-atom catalyst", "dft microkinetics"],
    references: ["ref:Weckhuysen2010-ChemSocRev", "ref:Zhang2011-NatChem-SAC"],
  },
  {
    id: "demo-cat-20",
    title: "High-Loading Ir1 Single-Atom Arrays on Mesoporous Oxide Supports",
    authors: ["Hongjie Dai", "Yongye Liang"],
    journal: "Chinese Journal of Catalysis",
    year: 2023,
    keywords: ["single-atom catalyst", "electrocatalysis"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Li2018-NatCatal"],
  },
  {
    id: "demo-cat-21",
    title: "Potential-Induced Restructuring of Ni1 Single-Atom Catalysts under High Current Density",
    authors: ["Beatriz Roldan Cuenya", "Arno Bergmann"],
    journal: "ACS Catalysis",
    year: 2024,
    keywords: ["single-atom catalyst", "single-atom catalyst", "electrocatalysis", "dft microkinetics"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Norskov2004-CHE"],
  },
  {
    id: "demo-cat-22",
    title: "Photothermal Synergy on Co1 Single-Atom Porous Nanosheets",
    authors: ["Tiernan O'Connor", "Jiawei Xue"],
    journal: "Chemical Engineering Journal",
    year: 2024,
    keywords: ["single-atom catalyst", "single-atom catalyst", "photocatalysis"],
    references: ["ref:Zhang2011-NatChem-SAC", "ref:Wang2009-NatMater-C3N4"],
  },
  {
    id: "demo-cat-23",
    title: "Equivariant Machine Learning Potential Accelerates Active-Site Sampling Across 10,000 Alloys",
    authors: ["Avelino Corma", "Zachary W. Ulissi"],
    journal: "ACS Catalysis",
    year: 2025,
    keywords: [
      "machine learning potential",
      "machine learning potential",
      "machine learning potential",
      "dft microkinetics",
      "active learning",
    ],
    references: ["ref:Norskov2004-CHE", "ref:Ulissi2017-NatCommun-ML", "ref:Behler2007-PRL-NNP"],
  },
  {
    id: "demo-cat-24",
    title: "Autonomous Operando XAS Loop Guided by Equivariant Machine Learning Potentials",
    authors: ["Bert M. Weckhuysen", "Karsten Reuter"],
    journal: "ChemCatChem",
    year: 2026,
    keywords: [
      "machine learning potential",
      "machine learning potential",
      "machine learning potential",
      "machine learning potential",
      "operando autonomy",
    ],
    references: ["ref:Weckhuysen2010-ChemSocRev", "ref:Ulissi2017-NatCommun-ML", "ref:Behler2007-PRL-NNP"],
  },
];

export const DEMO_CO2RR_ELECTROCATALYSIS_PAPERS: readonly LookupBibliometricPaperInput[] = [
  {
    id: "co2-01",
    title: "Oxide-Derived Copper Nanocrystals for Selective CO2 Electroreduction to Ethylene",
    authors: ["Thomas F. Jaramillo", "Christopher Hahn"],
    journal: "ACS Catalysis",
    year: 2020,
    keywords: ["co2 electroreduction", "copper facet", "c2+ ethylene", "tafel kinetics"],
    references: ["ref:Hori2008-CO2RR", "ref:Norskov2004-CHE"],
  },
  {
    id: "co2-02",
    title: "Grain-Boundary Rich Cu Electrodes Suppress Hydrogen Evolution in Neutral KHCO3",
    authors: ["Matthew W. Kanan", "Christina W. Li"],
    journal: "ACS Catalysis",
    year: 2020,
    keywords: ["co2 electroreduction", "copper facet", "faradaic efficiency"],
    references: ["ref:Hori2008-CO2RR", "ref:Kanan2012-JACS"],
  },
  {
    id: "co2-03",
    title: "Tandem Ag-Cu Electrocatalysts for CO Spillover Enhanced C-C Coupling",
    authors: ["Alexis T. Bell", "Jason K. Cooper"],
    journal: "Energy & Environmental Science",
    year: 2021,
    keywords: ["co2 electroreduction", "c2+ ethylene", "tandem spillover"],
    references: ["ref:Hori2008-CO2RR", "ref:Bell2017-EES"],
  },
  {
    id: "co2-04",
    title: "Gas-Diffusion Electrode Flooding Diagnostics at 500 mA cm-2 CO2 Electrolysis",
    authors: ["Edward H. Sargent", "David Sinton"],
    journal: "Nature Energy",
    year: 2022,
    keywords: ["gas diffusion electrode", "gas diffusion electrode", "gas diffusion electrode", "c2+ ethylene", "co2 electroreduction"],
    references: ["ref:Sargent2018-Science-GDE", "ref:Hori2008-CO2RR"],
  },
  {
    id: "co2-05",
    title: "PTFE Hydrophobic Microchannels Stabilize Gas-Diffusion Electrode Triple-Phase Boundaries",
    authors: ["Edward H. Sargent", "F. Pelayo García de Arquer"],
    journal: "ACS Catalysis",
    year: 2023,
    keywords: ["gas diffusion electrode", "gas diffusion electrode", "gas diffusion electrode", "triple-phase boundary"],
    references: ["ref:Sargent2018-Science-GDE", "ref:Bell2017-EES"],
  },
  {
    id: "co2-06",
    title: "Acidic Cation-Shielded Membrane Electrode Assembly Eliminates Carbonate Crossover",
    authors: ["Edward H. Sargent", "Thomas F. Jaramillo"],
    journal: "Joule",
    year: 2025,
    keywords: ["acidic mea", "acidic mea", "acidic mea", "carbonate crossover", "single-pass conversion"],
    references: ["ref:Sargent2018-Science-GDE", "ref:Norskov2004-CHE"],
  },
  {
    id: "co2-07",
    title: "Zero-Gap Acidic MEA Electrolyzer Achieving 75% Single-Pass CO2-to-Multi-Carbon Conversion",
    authors: ["David Sinton", "Christina W. Li"],
    journal: "Nature Catalysis",
    year: 2026,
    keywords: ["acidic mea", "acidic mea", "acidic mea", "acidic mea", "single-pass conversion"],
    references: ["ref:Sargent2018-Science-GDE", "ref:Kanan2012-JACS"],
  },
  {
    id: "co2-08",
    title: "In Situ Raman Tracking of *OCCO Dimers on Stepped Cu(100) Surfaces",
    authors: ["Alexis T. Bell", "Yanwei Lum"],
    journal: "Journal of the American Chemical Society",
    year: 2021,
    keywords: ["co2 electroreduction", "copper facet", "in situ raman"],
    references: ["ref:Hori2008-CO2RR", "ref:Bell2017-EES"],
  },
  {
    id: "co2-09",
    title: "Bicarbonate Salt Precipitation Mitigation via Pulsed Potential Electrolysis",
    authors: ["Thomas F. Jaramillo", "Laurie A. King"],
    journal: "ChemElectroChem",
    year: 2024,
    keywords: ["pulsed electrolysis", "c2+ ethylene", "faradaic efficiency"],
    references: ["ref:Hori2008-CO2RR", "ref:Sargent2018-Science-GDE"],
  },
];

export const CATALYTIC_DEMO_PRESETS: Readonly<
  Record<
    CatalyticDemoPresetId,
    {
      readonly id: CatalyticDemoPresetId;
      readonly labelZh: string;
      readonly subtitleZh: string;
      readonly papers: readonly LookupBibliometricPaperInput[];
    }
  >
> = {
  hmf_sac_catalysis: {
    id: "hmf_sac_catalysis",
    labelZh: "HMF 生物质氧化 → 单原子 → AI 势函数演进集 (24 篇)",
    subtitleZh:
      "覆盖 2019–2026 三代催化范式突现（2019–2021 HMF 氧化 → 2022–2024 单原子催化 → 2025–2026 机器学习势函数）",
    papers: DEMO_HMF_SAC_CATALYSIS_PAPERS,
  },
  co2rr_electrocatalysis: {
    id: "co2rr_electrocatalysis",
    labelZh: "CO₂ 电催化 C₂+ 偶联与酸性 MEA 前沿集 (9 篇)",
    subtitleZh:
      "覆盖 2020–2026 铜晶面选择性调控 → GDE 气体扩散电极 → 酸性零碳酸盐损耗 MEA 演进",
    papers: DEMO_CO2RR_ELECTROCATALYSIS_PAPERS,
  },
};

// ============================================================================
// Pure Data-Conversion Helpers
// ============================================================================

const EN_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "into",
  "is",
  "it",
  "of",
  "on",
  "or",
  "over",
  "study",
  "the",
  "their",
  "through",
  "to",
  "toward",
  "towards",
  "under",
  "up",
  "using",
  "via",
  "with",
]);

/**
 * Converts a `PublicLookupPaperItem` directly into `LookupBibliometricPaperInput`.
 */
export function publicLookupPaperToBibliometricInput(
  item: PublicLookupPaperItem,
): LookupBibliometricPaperInput {
  return {
    id: item.id,
    title: item.title,
    authors: item.authors,
    journal: item.journal,
    year: item.year,
    abstract: item.abstract,
    matchedQueries: item.matchedQueries,
    referencedOpenAlexIds: item.referencedOpenAlexIds,
    doi: item.doi,
    citationCount: item.citationCount,
  };
}

/**
 * Extracts normalized keyword occurrences from a single paper.
 * Prefers explicit `paper.keywords`; when absent (e.g. raw `PublicLookupPaperItem` hits),
 * deterministically extracts informative scientific tokens from `title` and `matchedQueries`.
 */
export function extractPaperKeywords(
  paper: LookupBibliometricPaperInput,
): string[] {
  if (Array.isArray(paper.keywords) && paper.keywords.length > 0) {
    const explicit: string[] = [];
    for (const raw of paper.keywords) {
      if (typeof raw !== "string") continue;
      const cleaned = raw.trim().replace(/\s+/g, " ");
      if (cleaned.length > 0) {
        explicit.push(cleaned);
      }
    }
    if (explicit.length > 0) {
      return explicit;
    }
  }

  const sources = [paper.title, ...(paper.matchedQueries ?? [])]
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    .join(" ");

  const tokens: string[] = [];
  const seen = new Set<string>();

  // Match English/chemical tokens (including hyphens, slashes, digits like C2+, TiO2, C-H, CO2RR)
  // and contiguous Chinese technical phrases (2..8 chars)
  const matches = sources.match(
    /[A-Za-z0-9][A-Za-z0-9+/.-]{1,24}|[\u4e00-\u9fff]{2,8}/g,
  );

  for (const raw of matches ?? []) {
    const trimmed = raw.replace(/^[./-]+|[./-]+$/g, "").trim();
    if (trimmed.length < 2) continue;
    const lower = trimmed.toLowerCase();
    if (EN_STOPWORDS.has(lower)) continue;
    if (/^\d+$/.test(trimmed)) continue;
    if (!seen.has(lower)) {
      seen.add(lower);
      tokens.push(trimmed);
    }
  }

  return tokens;
}

/**
 * Runs Bradford, Lotka, Zipf, Kleinberg Burst, and Kessler/Small Coupling+Co-Citation
 * deterministically across a corpus of papers.
 */
export function computeLookupBibliometricsBundle(
  papers: ReadonlyArray<LookupBibliometricPaperInput>,
  options: LookupBibliometricsComputeOptions = {},
): LookupBibliometricsBundle {
  const journalCounts = new Map<string, number>();
  const authorMeta = new Map<
    string,
    {
      displayName: string;
      count: number;
      firstYear: number | null;
      lastYear: number | null;
    }
  >();
  const canonicalKeywordByLower = new Map<string, string>();
  const keywordCounts = new Map<string, number>();
  const yearlyPaperMap = new Map<number, number>();
  const termYearCounts: Record<string, Record<number, number>> = {};
  const papersWithRefs: PaperWithReferences[] = [];

  let papersWithYearCount = 0;
  let minYear: number | null = null;
  let maxYear: number | null = null;

  for (let index = 0; index < papers.length; index += 1) {
    const paper = papers[index];
    if (!paper || typeof paper.title !== "string") continue;

    // 1. Journal counts for Bradford's Law
    const journal = paper.journal?.trim();
    if (journal) {
      journalCounts.set(journal, (journalCounts.get(journal) ?? 0) + 1);
    }

    // Valid integer calendar year check
    const rawYear = paper.year;
    const validYear =
      typeof rawYear === "number" &&
      Number.isFinite(rawYear) &&
      Number.isInteger(rawYear) &&
      rawYear >= 1700 &&
      rawYear <= 2200
        ? rawYear
        : null;

    if (validYear !== null) {
      papersWithYearCount += 1;
      yearlyPaperMap.set(validYear, (yearlyPaperMap.get(validYear) ?? 0) + 1);
      if (minYear === null || validYear < minYear) minYear = validYear;
      if (maxYear === null || validYear > maxYear) maxYear = validYear;
    }

    // 2. Author productivity for Lotka's Law (deduplicated per paper)
    const seenAuthorsOnPaper = new Set<string>();
    for (const rawAuthor of paper.authors ?? []) {
      if (typeof rawAuthor !== "string") continue;
      const cleaned = rawAuthor.trim().replace(/\s+/g, " ");
      if (!cleaned) continue;
      const authorKey = cleaned.toLowerCase();
      if (seenAuthorsOnPaper.has(authorKey)) continue;
      seenAuthorsOnPaper.add(authorKey);

      const existing = authorMeta.get(authorKey);
      if (!existing) {
        authorMeta.set(authorKey, {
          displayName: cleaned,
          count: 1,
          firstYear: validYear,
          lastYear: validYear,
        });
      } else {
        existing.count += 1;
        if (validYear !== null) {
          existing.firstYear =
            existing.firstYear === null
              ? validYear
              : Math.min(existing.firstYear, validYear);
          existing.lastYear =
            existing.lastYear === null
              ? validYear
              : Math.max(existing.lastYear, validYear);
        }
      }
    }

    // 3. Keywords for Zipf's Law & Kleinberg Burst Timelines
    const extractedKws = extractPaperKeywords(paper);
    for (const kw of extractedKws) {
      const lower = kw.toLowerCase();
      let canonical = canonicalKeywordByLower.get(lower);
      if (!canonical) {
        canonical = kw;
        canonicalKeywordByLower.set(lower, canonical);
      }
      keywordCounts.set(canonical, (keywordCounts.get(canonical) ?? 0) + 1);

      if (validYear !== null) {
        if (!termYearCounts[canonical]) {
          termYearCounts[canonical] = {};
        }
        termYearCounts[canonical]![validYear] =
          (termYearCounts[canonical]![validYear] ?? 0) + 1;
      }
    }

    // 4. Cited references for Bibliographic Coupling & Co-Citation Modularity
    const explicitRefs = [
      ...(paper.references ?? []),
      ...(paper.referencedOpenAlexIds ?? []),
    ]
      .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
      .map((r) => r.trim());

    papersWithRefs.push({
      id: paper.id?.trim() || paper.doi?.trim() || `paper-${index + 1}`,
      title: paper.title.trim() || `Paper #${index + 1}`,
      ...(validYear !== null ? { year: validYear } : {}),
      references: explicitRefs,
    });
  }

  const bradford = analyzeBradfordZones(journalCounts);

  const lotkaInputArray = Array.from(authorMeta.values()).map((entry) => ({
    author: entry.displayName,
    count: entry.count,
  }));
  const lotka = fitLotkaAuthorProductivity(lotkaInputArray);

  const denomPapers = Math.max(1, papers.length);
  const topAuthors: AuthorProductivitySummary[] = Array.from(
    authorMeta.values(),
  )
    .sort((a, b) =>
      b.count !== a.count
        ? b.count - a.count
        : a.displayName.localeCompare(b.displayName),
    )
    .map((entry, idx) => ({
      rank: idx + 1,
      author: entry.displayName,
      paperCount: entry.count,
      paperShare: entry.count / denomPapers,
      firstYear: entry.firstYear,
      lastYear: entry.lastYear,
    }));

  const zipf = analyzeZipfKeywordRanks(keywordCounts, options.zipf);

  // Sanitize Kleinberg hyperparameters so invalid UI numbers never throw RangeError
  const safeS =
    typeof options.kleinberg?.s === "number" &&
    Number.isFinite(options.kleinberg.s) &&
    options.kleinberg.s > 1.05
      ? options.kleinberg.s
      : 2.0;
  const safeGamma =
    typeof options.kleinberg?.gamma === "number" &&
    Number.isFinite(options.kleinberg.gamma) &&
    options.kleinberg.gamma >= 0
      ? options.kleinberg.gamma
      : 1.0;

  const kleinbergOpts: KleinbergBurstOptions = {
    ...options.kleinberg,
    s: safeS,
    gamma: safeGamma,
  };

  const burstTimelines = analyzeTopicBurstTimelines(
    termYearCounts,
    kleinbergOpts,
  );
  const bursts = detectTopicCitationBursts(termYearCounts, kleinbergOpts);

  const clusterWeightMetric =
    options.clusterWeightMetric ?? "associationStrength";
  const coupling = computeBibliographicCoupling(papersWithRefs, {
    clusterWeightMetric,
    caseInsensitiveRefs: true,
  });
  const coCitation = computeCoCitationMatrix(papersWithRefs, {
    clusterWeightMetric,
    caseInsensitiveRefs: true,
    minCitations: 1,
  });

  const yearlyPaperCounts = Array.from(yearlyPaperMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([year, count]) => ({ year, count }));

  return {
    paperCount: papers.length,
    papersWithYearCount,
    minYear,
    maxYear,
    yearlyPaperCounts,
    bradford,
    lotka,
    topAuthors,
    zipf,
    bursts,
    burstTimelines,
    coupling,
    coCitation,
  };
}

// ============================================================================
// Pure Safe SVG Chart Builders (Rendered exclusively via <img data:image/svg+xml>)
// ============================================================================

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateLabel(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`;
}

export function svgToDataUri(svgString: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
}

const ZONE_COLORS: Readonly<Record<BradfordZoneId, string>> = {
  core: "#2563eb",
  zone2: "#0ea5e9",
  zone3: "#94a3b8",
};

const ZONE_LABELS_ZH: Readonly<Record<BradfordZoneId, string>> = {
  core: "核心区 (Core)",
  zone2: "中间区 (Zone-2)",
  zone3: "边缘区 (Zone-3)",
};

/**
 * Generates a pure SVG chart illustrating Bradford 3-zone journal scattering
 * and Brookes cumulative log-rank yield curve.
 */
export function buildBradfordZonesSvg(
  bradford: BradfordAnalysisResult,
  scrub: (value: string) => string = (v) => v,
): string {
  const width = 520;
  const height = 210;

  if (bradford.totalJournals === 0 || bradford.totalArticles === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" rx="12" fill="#f8fafc" stroke="#cbd5e1" />
      <text x="260" y="108" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#64748b">暂无期刊分布数据</text>
    </svg>`;
  }

  const padL = 46;
  const padR = 24;
  const padT = 30;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxLogR = Math.max(Math.log(bradford.totalJournals), 1);
  const maxCum = Math.max(bradford.totalArticles, 1);

  const xOfRank = (rank: number) =>
    padL + (bradford.totalJournals === 1 ? plotW * 0.5 : (Math.log(rank) / maxLogR) * plotW);
  const yOfCum = (cum: number) => padT + plotH - (cum / maxCum) * plotH;

  // Zone background bands
  const r1 = Math.max(1, bradford.core.journalCount);
  const r2 = Math.max(r1, r1 + bradford.zone2.journalCount);
  const xCoreEnd = xOfRank(r1);
  const xZone2End = xOfRank(r2);

  const polylinePts = bradford.rankedJournals
    .map((j) => `${xOfRank(j.rank).toFixed(1)},${yOfCum(j.cumulativeArticles).toFixed(1)}`)
    .join(" ");

  const circles = bradford.rankedJournals
    .map((j) => {
      const cx = xOfRank(j.rank).toFixed(1);
      const cy = yOfCum(j.cumulativeArticles).toFixed(1);
      const color = ZONE_COLORS[j.zone];
      const safeName = escapeXml(truncateLabel(scrub(j.journal), 22));
      return `<g>
        <circle cx="${cx}" cy="${cy}" r="4.2" fill="${color}" stroke="#ffffff" stroke-width="1.4" />
        ${
          j.rank <= 3
            ? `<text x="${Number(cx) + 6}" y="${Number(cy) + 11}" font-family="system-ui, sans-serif" font-size="9.5" fill="#1e293b">${safeName} (${j.count})</text>`
            : ""
        }
      </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#dbeafe" />
    <text x="${padL}" y="19" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">Bradford 累积载文-对数秩曲线 R(ln r) · 乘数 k = ${bradford.bradfordMultiplier.toFixed(2)} · R² = ${bradford.brookesLogRankR2.toFixed(3)}</text>
    <rect x="${padL}" y="${padT}" width="${Math.max(4, xCoreEnd - padL).toFixed(1)}" height="${plotH}" fill="#eff6ff" />
    <rect x="${xCoreEnd.toFixed(1)}" y="${padT}" width="${Math.max(0, xZone2End - xCoreEnd).toFixed(1)}" height="${plotH}" fill="#f0f9ff" />
    <rect x="${xZone2End.toFixed(1)}" y="${padT}" width="${Math.max(0, padL + plotW - xZone2End).toFixed(1)}" height="${plotH}" fill="#f8fafc" />
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" />
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" />
    <polyline fill="none" stroke="#2563eb" stroke-width="2.2" points="${polylinePts}" />
    ${circles}
    <text x="${padL}" y="${height - 12}" font-family="system-ui, sans-serif" font-size="10" fill="#1d4ed8">■ 核心区 ${bradford.core.journalCount} 刊 (${bradford.core.articleCount} 篇)</text>
    <text x="${padL + 150}" y="${height - 12}" font-family="system-ui, sans-serif" font-size="10" fill="#0284c7">■ 中间区 ${bradford.zone2.journalCount} 刊 (${bradford.zone2.articleCount} 篇)</text>
    <text x="${padL + 305}" y="${height - 12}" font-family="system-ui, sans-serif" font-size="10" fill="#475569">■ 边缘区 ${bradford.zone3.journalCount} 刊 (${bradford.zone3.articleCount} 篇)</text>
  </svg>`;
}

/**
 * Generates a pure SVG chart comparing observed author productivity proportions
 * against Lotka's fitted inverse power-law curve y(x) = C / x^n.
 */
export function buildLotkaProductivitySvg(lotka: LotkaFitResult): string {
  const width = 520;
  const height = 210;

  if (lotka.distribution.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" rx="12" fill="#f8fafc" stroke="#cbd5e1" />
      <text x="260" y="108" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#64748b">暂无作者产出频次数据</text>
    </svg>`;
  }

  const padL = 48;
  const padR = 24;
  const padT = 32;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const pts = lotka.distribution;
  const maxY = Math.max(
    ...pts.map((p) => Math.max(p.observedProportion, p.fittedProportion)),
    0.1,
  );
  const stepX = plotW / Math.max(1, pts.length);

  const bars = pts
    .map((pt, idx) => {
      const cx = padL + stepX * (idx + 0.5);
      const barW = Math.min(36, stepX * 0.48);
      const obsH = (pt.observedProportion / maxY) * plotH;
      const yObs = padT + plotH - obsH;
      return `<g>
        <rect x="${(cx - barW / 2).toFixed(1)}" y="${yObs.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, obsH).toFixed(1)}" rx="4" fill="#3b82f6" fill-opacity="0.82" />
        <text x="${cx.toFixed(1)}" y="${(yObs - 5).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" fill="#1e3a8a">${pt.authors}人</text>
        <text x="${cx.toFixed(1)}" y="${padT + plotH + 15}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#334155">${pt.papers}篇</text>
      </g>`;
    })
    .join("");

  const fittedLine = pts
    .map((pt, idx) => {
      const cx = padL + stepX * (idx + 0.5);
      const cy =
        padT + plotH - (Math.min(maxY, pt.fittedProportion) / maxY) * plotH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(" ");

  const ksPass = lotka.ksMaxDeviation <= lotka.ksCritical05;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#dbeafe" />
    <text x="${padL}" y="19" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">Lotka 作者科学生产率幂律 y(x) = ${lotka.constantC.toFixed(3)} / x^${lotka.exponentN.toFixed(2)} · R² = ${lotka.r2.toFixed(3)} · KS ${ksPass ? "通过" : "偏离"}</text>
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" />
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" />
    ${bars}
    <polyline fill="none" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 2" points="${fittedLine}" />
    <text x="${padL}" y="${height - 7}" font-family="system-ui, sans-serif" font-size="9.5" fill="#475569">蓝色柱：实测作者占比 · 红色虚线：Pao 对数最小二乘幂律拟合 (D_max = ${lotka.ksMaxDeviation.toFixed(3)}, D_0.05 = ${lotka.ksCritical05.toFixed(3)})</text>
  </svg>`;
}

/**
 * Generates a pure SVG chart of top ranked keywords and Zipf power-law baseline,
 * highlighting over-represented high-salience topical residuals.
 */
export function buildZipfRankFrequencySvg(
  zipf: ZipfAnalysisResult,
  scrub: (value: string) => string = (v) => v,
): string {
  const width = 520;
  const height = 215;

  const topTerms = zipf.rankedTerms.slice(0, 10);
  if (topTerms.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" rx="12" fill="#f8fafc" stroke="#cbd5e1" />
      <text x="260" y="108" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#64748b">暂无关键词频次数据</text>
    </svg>`;
  }

  const padL = 44;
  const padR = 20;
  const padT = 32;
  const padB = 48;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxCount = Math.max(
    ...topTerms.map((t) => Math.max(t.count, t.fittedCount)),
    1,
  );
  const stepX = plotW / topTerms.length;

  const bars = topTerms
    .map((pt, idx) => {
      const cx = padL + stepX * (idx + 0.5);
      const barW = Math.min(28, stepX * 0.58);
      const barH = (pt.count / maxCount) * plotH;
      const y = padT + plotH - barH;
      const fill = pt.isHighSalience ? "#0284c7" : "#93c5fd";
      const label = escapeXml(truncateLabel(scrub(pt.term), 11));
      return `<g>
        <rect x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, barH).toFixed(1)}" rx="3.5" fill="${fill}" />
        <text x="${cx.toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9" font-weight="${pt.isHighSalience ? "700" : "500"}" fill="#0f172a">${pt.count}</text>
        <text x="${cx.toFixed(1)}" y="${padT + plotH + 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" fill="#334155">#${pt.rank}</text>
        <text x="${cx.toFixed(1)}" y="${padT + plotH + 26}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.2" fill="#475569">${label}</text>
      </g>`;
    })
    .join("");

  const zipfCurve = topTerms
    .map((pt, idx) => {
      const cx = padL + stepX * (idx + 0.5);
      const cy =
        padT + plotH - (Math.min(maxCount, pt.fittedCount) / maxCount) * plotH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(" ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#dbeafe" />
    <text x="${padL}" y="19" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">Zipf 词频-秩回归 f(r) = ${zipf.scaleConstantA.toFixed(1)} / r^${zipf.exponentAlpha.toFixed(2)} · R² = ${zipf.r2.toFixed(3)} · 高显著词 ${zipf.highSalienceTerms.length} 个</text>
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" />
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" />
    ${bars}
    <polyline fill="none" stroke="#f59e0b" stroke-width="2" points="${zipfCurve}" />
    <text x="${padL}" y="${height - 6}" font-family="system-ui, sans-serif" font-size="9.2" fill="#475569">深蓝柱：正残差高显著热点词 (z ≥ 阈值) · 橙线：Zipf 幂律期望基线 · 单次词比例 ${(zipf.hapaxRatio * 100).toFixed(1)}%</text>
  </svg>`;
}

/**
 * Generates a pure SVG Gantt/intensity timeline of 2-state Kleinberg Viterbi research frontier bursts.
 */
export function buildKleinbergBurstTimelineSvg(
  timelines: readonly TermBurstTimeline[],
  bursts: readonly TopicCitationBurst[],
  scrub: (value: string) => string = (v) => v,
): string {
  const width = 560;
  const timelineByTerm = new Map<string, TermBurstTimeline>();
  for (const tl of timelines) {
    timelineByTerm.set(tl.term, tl);
  }

  // Prioritize terms with detected bursts, then highest total counts
  const orderedTerms: string[] = [];
  const seen = new Set<string>();
  for (const b of bursts) {
    if (!seen.has(b.term)) {
      seen.add(b.term);
      orderedTerms.push(b.term);
    }
  }
  const fallbackByVolume = [...timelines].sort((a, b) => {
    const sumA = a.counts.reduce((acc, v) => acc + v, 0);
    const sumB = b.counts.reduce((acc, v) => acc + v, 0);
    return sumB - sumA;
  });
  for (const tl of fallbackByVolume) {
    if (orderedTerms.length >= 6) break;
    if (!seen.has(tl.term)) {
      seen.add(tl.term);
      orderedTerms.push(tl.term);
    }
  }

  const displayTimelines = orderedTerms
    .slice(0, 6)
    .map((t) => timelineByTerm.get(t))
    .filter((tl): tl is TermBurstTimeline => tl !== undefined && tl.years.length > 0);

  if (displayTimelines.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="180" viewBox="0 0 ${width} 180">
      <rect width="${width}" height="180" rx="12" fill="#f8fafc" stroke="#cbd5e1" />
      <text x="280" y="94" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#64748b">需至少 2 个有效年份以计算 Kleinberg 突现时间轴</text>
    </svg>`;
  }

  const years = displayTimelines[0]!.years;
  const rowH = 26;
  const padT = 34;
  const padB = 34;
  const padL = 152;
  const padR = 22;
  const height = padT + displayTimelines.length * rowH + padB;
  const plotW = width - padL - padR;
  const cellW = plotW / Math.max(1, years.length);

  const yearHeaders = years
    .map((yr, idx) => {
      if (years.length > 12 && idx % 2 !== 0 && idx !== years.length - 1) {
        return "";
      }
      const cx = padL + cellW * (idx + 0.5);
      return `<text x="${cx.toFixed(1)}" y="${height - 12}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" fill="#475569">${yr}</text>`;
    })
    .join("");

  const rows = displayTimelines
    .map((tl, rIdx) => {
      const yTop = padT + rIdx * rowH;
      const safeTerm = escapeXml(truncateLabel(scrub(tl.term), 20));
      const cells = tl.years
        .map((_, cIdx) => {
          const x = padL + cIdx * cellW + 1.5;
          const w = Math.max(4, cellW - 3);
          const isBurst = tl.states[cIdx] === 1;
          const count = tl.counts[cIdx] ?? 0;
          const fill = isBurst
            ? "#dc2626"
            : count > 0
              ? "#bfdbfe"
              : "#f1f5f9";
          const textFill = isBurst ? "#ffffff" : "#1e293b";
          return `<g>
            <rect x="${x.toFixed(1)}" y="${(yTop + 3).toFixed(1)}" width="${w.toFixed(1)}" height="${rowH - 7}" rx="4" fill="${fill}" />
            ${
              count > 0 && cellW >= 22
                ? `<text x="${(x + w / 2).toFixed(1)}" y="${(yTop + 15.5).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9" font-weight="${isBurst ? "700" : "500"}" fill="${textFill}">${count}</text>`
                : ""
            }
          </g>`;
        })
        .join("");

      return `<g>
        <text x="${padL - 8}" y="${yTop + 16}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#0f172a">${safeTerm}</text>
        ${cells}
      </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#dbeafe" />
    <text x="16" y="20" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">Kleinberg 二态泊松 Viterbi 研究前沿突现甘特图（红格 = State 1 突现期 · 浅蓝 = 基线活跃期）</text>
    ${rows}
    ${yearHeaders}
  </svg>`;
}

/**
 * Formats a clean publication-grade Markdown bibliometrics & research frontier report.
 */
export function buildBibliometricsMarkdownReport(
  bundle: LookupBibliometricsBundle,
  datasetLabel: string,
  scrub: (value: string) => string = (v) => v,
): string {
  const lines: string[] = [
    `# 文献计量三大定律与研究前沿突现分析报告`,
    "",
    `- **分析语料库**：${scrub(datasetLabel)}（共 ${bundle.paperCount} 篇文献，含年份 ${bundle.papersWithYearCount} 篇${bundle.minYear !== null && bundle.maxYear !== null ? `，时间跨度 ${bundle.minYear}–${bundle.maxYear}` : ""}）`,
    `- **Bradford 核心期刊区**：核心区 ${bundle.bradford.core.journalCount} 刊 / 中间区 ${bundle.bradford.zone2.journalCount} 刊 / 边缘区 ${bundle.bradford.zone3.journalCount} 刊（乘数 $k = ${bundle.bradford.bradfordMultiplier.toFixed(2)}$，Brookes $R^2 = ${bundle.bradford.brookesLogRankR2.toFixed(3)}$）`,
    `- **Lotka 作者生产率幂律**：指数 $n = ${bundle.lotka.exponentN.toFixed(3)}$，常数 $C = ${bundle.lotka.constantC.toFixed(3)}$（拟合 $R^2 = ${bundle.lotka.r2.toFixed(3)}$，KS $D_{\\max} = ${bundle.lotka.ksMaxDeviation.toFixed(3)}$）`,
    `- **Zipf 词频-秩定律**：幂指数 $\\alpha = ${bundle.zipf.exponentAlpha.toFixed(3)}$，高显著正残差主题词 ${bundle.zipf.highSalienceTerms.length} 个`,
    `- **Kleinberg 前沿突现**：检出 ${bundle.bursts.length} 段高对数似然比突现周期`,
    `- **文献耦合与共引模块化聚类**：耦合网络模块度 $Q = ${bundle.coupling.modularity.toFixed(3)}$（${bundle.coupling.clusters.length} 簇），共引网络模块度 $Q = ${bundle.coCitation.modularity.toFixed(3)}$`,
    "",
    "## 1. Bradford 期刊分区核心表",
    "| 排名 | 期刊名称 | 分区 | 载文量 | 累积占比 |",
    "| --- | --- | --- | --- | --- |",
    ...bundle.bradford.rankedJournals
      .slice(0, 12)
      .map(
        (j) =>
          `| ${j.rank} | ${scrub(j.journal)} | ${ZONE_LABELS_ZH[j.zone]} | ${j.count} | ${(j.cumulativeShare * 100).toFixed(1)}% |`,
      ),
    "",
    "## 2. 高产作者榜 (Lotka 分布)",
    "| 排名 | 作者 | 文献数 | 语料占比 | 活跃年份 |",
    "| --- | --- | --- | --- | --- |",
    ...bundle.topAuthors
      .slice(0, 10)
      .map(
        (a) =>
          `| ${a.rank} | ${scrub(a.author)} | ${a.paperCount} | ${(a.paperShare * 100).toFixed(1)}% | ${a.firstYear ?? "-"}–${a.lastYear ?? "-"} |`,
      ),
    "",
    "## 3. Kleinberg 研究前沿突现时间轴",
    "| 突现主题词 | 起始年 | 结束年 | 突现强度 (LLR) | 峰值速率比 |",
    "| --- | --- | --- | --- | --- |",
    ...(bundle.bursts.length > 0
      ? bundle.bursts.map(
          (b) =>
            `| ${scrub(b.term)} | ${b.startYear} | ${b.endYear} | ${b.burstStrength.toFixed(2)} | ${b.peakRatio.toFixed(2)}x |`,
        )
      : ["| 暂无显著突现词 | - | - | - | - |"]),
  ];
  return lines.join("\n");
}

// ============================================================================
// Styles (macOS Liquid Glass Blue-and-White Card Aesthetic)
// ============================================================================

const PANEL_STYLE: CSSProperties = {
  borderRadius: 16,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background:
    "linear-gradient(180deg, rgba(255, 255, 255, 0.94) 0%, rgba(244, 248, 255, 0.90) 100%)",
  backdropFilter: "blur(18px) saturate(148%)",
  WebkitBackdropFilter: "blur(18px) saturate(148%)",
  boxShadow:
    "0 10px 26px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.72)",
  padding: "14px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 12,
};

const SUBCARD_STYLE: CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "rgba(255, 255, 255, 0.88)",
  padding: "12px 14px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const TABLE_STYLE: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 12,
};

const TH_STYLE: CSSProperties = {
  textAlign: "left",
  padding: "6px 8px",
  borderBottom: "1px solid rgba(37, 99, 235, 0.16)",
  color: "#334155",
  fontWeight: 650,
  fontSize: 11.5,
  background: "rgba(239, 246, 255, 0.65)",
};

const TD_STYLE: CSSProperties = {
  padding: "6px 8px",
  borderBottom: "1px solid rgba(226, 232, 240, 0.75)",
  color: "#0f172a",
  verticalAlign: "middle",
};

// ============================================================================
// Main Interactive React Panel Component
// ============================================================================

export function LookupBibliometricsBurstPanel({
  papers,
  defaultExpanded = true,
  defaultTab = "all",
  defaultPresetId = "hmf_sac_catalysis",
  initialKleinbergScalingS = 2.0,
  initialKleinbergGamma = 1.0,
  initialZipfSalienceZ = 1.0,
  onExportReport,
}: LookupBibliometricsBurstPanelProps) {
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
    [blindReview.customTerms, blindReview.enabled],
  );

  const hasPassedPapers = Array.isArray(papers) && papers.length > 0;

  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] =
    useState<BibliometricsPanelTabId>(defaultTab);
  const [manualPresetOverride, setManualPresetOverride] =
    useState<CatalyticDemoPresetId | null>(null);
  const [customAddedPapers, setCustomAddedPapers] = useState<
    LookupBibliometricPaperInput[]
  >([]);
  const [showAddForm, setShowAddForm] = useState<boolean>(false);

  // Human-friendly form state for adding a paper entry
  const [draftTitle, setDraftTitle] = useState<string>("");
  const [draftAuthors, setDraftAuthors] = useState<string>("");
  const [draftJournal, setDraftJournal] = useState<string>("ACS Catalysis");
  const [draftYear, setDraftYear] = useState<number>(2026);
  const [draftKeywords, setDraftKeywords] = useState<string>("");

  // Scientific engine interactive hyperparameters
  const [kleinbergS, setKleinbergS] = useState<number>(
    initialKleinbergScalingS,
  );
  const [kleinbergGamma, setKleinbergGamma] = useState<number>(
    initialKleinbergGamma,
  );
  const [normalizeByYearSum, setNormalizeByYearSum] = useState<boolean>(false);
  const [zipfSalienceZ, setZipfSalienceZ] =
    useState<number>(initialZipfSalienceZ);
  const [statusNotice, setStatusNotice] = useState<string>("");

  const effectiveSourceMode: "props" | CatalyticDemoPresetId =
    manualPresetOverride !== null
      ? manualPresetOverride
      : hasPassedPapers
        ? "props"
        : defaultPresetId;

  const activePapers = useMemo<readonly LookupBibliometricPaperInput[]>(() => {
    const base =
      effectiveSourceMode === "props" && hasPassedPapers
        ? papers!
        : CATALYTIC_DEMO_PRESETS[
            effectiveSourceMode === "props"
              ? defaultPresetId
              : effectiveSourceMode
          ].papers;
    return customAddedPapers.length > 0 ? [...base, ...customAddedPapers] : base;
  }, [
    customAddedPapers,
    defaultPresetId,
    effectiveSourceMode,
    hasPassedPapers,
    papers,
  ]);

  const datasetLabel = useMemo(() => {
    if (effectiveSourceMode === "props" && hasPassedPapers) {
      return `当前检索文献集 (${activePapers.length} 篇)`;
    }
    const presetKey =
      effectiveSourceMode === "props" ? defaultPresetId : effectiveSourceMode;
    return `内置催化示范集 · ${CATALYTIC_DEMO_PRESETS[presetKey].labelZh}`;
  }, [
    activePapers.length,
    defaultPresetId,
    effectiveSourceMode,
    hasPassedPapers,
  ]);

  const bundle = useMemo(
    () =>
      computeLookupBibliometricsBundle(activePapers, {
        kleinberg: {
          s: kleinbergS,
          gamma: kleinbergGamma,
          normalizeByYearSum,
        },
        zipf: {
          salienceZThreshold: zipfSalienceZ,
        },
      }),
    [activePapers, kleinbergGamma, kleinbergS, normalizeByYearSum, zipfSalienceZ],
  );

  const bradfordSvgUri = useMemo(
    () => svgToDataUri(buildBradfordZonesSvg(bundle.bradford, scrub)),
    [bundle.bradford, scrub],
  );
  const lotkaSvgUri = useMemo(
    () => svgToDataUri(buildLotkaProductivitySvg(bundle.lotka)),
    [bundle.lotka],
  );
  const zipfSvgUri = useMemo(
    () => svgToDataUri(buildZipfRankFrequencySvg(bundle.zipf, scrub)),
    [bundle.zipf, scrub],
  );
  const burstSvgUri = useMemo(
    () =>
      svgToDataUri(
        buildKleinbergBurstTimelineSvg(
          bundle.burstTimelines,
          bundle.bursts,
          scrub,
        ),
      ),
    [bundle.burstTimelines, bundle.bursts, scrub],
  );

  const handleAddCustomPaper = useCallback(() => {
    const cleanTitle = draftTitle.trim();
    if (!cleanTitle) {
      setStatusNotice("请填写文献标题后再加入计量语料库。");
      return;
    }
    const parsedAuthors = draftAuthors
      .split(/[,，;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedKeywords = draftKeywords
      .split(/[,，;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const nextPaper: LookupBibliometricPaperInput = {
      id: `custom-${Date.now()}-${customAddedPapers.length + 1}`,
      title: cleanTitle,
      authors: parsedAuthors.length > 0 ? parsedAuthors : undefined,
      journal: draftJournal.trim() || undefined,
      year: Number.isFinite(draftYear) ? Math.trunc(draftYear) : undefined,
      keywords: parsedKeywords.length > 0 ? parsedKeywords : undefined,
    };

    setCustomAddedPapers((prev) => [...prev, nextPaper]);
    setDraftTitle("");
    setDraftAuthors("");
    setDraftKeywords("");
    setStatusNotice(`已追加《${scrub(cleanTitle)}》并实时重算四大计量指标。`);
  }, [
    customAddedPapers.length,
    draftAuthors,
    draftJournal,
    draftKeywords,
    draftTitle,
    draftYear,
    scrub,
  ]);

  const handleExportMarkdown = useCallback(() => {
    const markdown = buildBibliometricsMarkdownReport(
      bundle,
      datasetLabel,
      scrub,
    );
    downloadText(
      "文献计量三大定律与前沿突现报告.md",
      markdown,
      "text/markdown;charset=utf-8",
    );
    onExportReport?.(markdown);
    setStatusNotice("已导出《文献计量三大定律与前沿突现报告.md》。");
  }, [bundle, datasetLabel, onExportReport, scrub]);

  const showBradford = activeTab === "all" || activeTab === "bradford";
  const showLotka = activeTab === "all" || activeTab === "lotka";
  const showZipf = activeTab === "all" || activeTab === "zipf";
  const showBurst = activeTab === "all" || activeTab === "burst";

  const tabItems: ReadonlyArray<{
    readonly id: BibliometricsPanelTabId;
    readonly label: string;
  }> = [
    { id: "all", label: "全部四维总览" },
    {
      id: "bradford",
      label: `1. Bradford 期刊分区 (${bundle.bradford.totalJournals} 刊)`,
    },
    {
      id: "lotka",
      label: `2. Lotka 作者幂律 (n=${bundle.lotka.exponentN.toFixed(2)})`,
    },
    {
      id: "zipf",
      label: `3. Zipf 词频定律 (${bundle.zipf.totalDistinctTerms} 词)`,
    },
    {
      id: "burst",
      label: `4. Kleinberg 前沿突现 (${bundle.bursts.length} 项)`,
    },
  ];

  return (
    <section
      className="paper-lookup-glass-panel"
      style={PANEL_STYLE}
      data-testid="lookup-bibliometrics-burst-panel"
      aria-label="文献计量三大定律与 Kleinberg 研究前沿突现分析面板"
    >
      {/* Header Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(37, 99, 235, 0.12)",
              color: "#1d4ed8",
            }}
          >
            <Icon name="chart" size={16} />
          </span>
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <strong style={{ fontSize: 14, color: "#0f172a" }}>
                文献计量三大定律与 Kleinberg 研究前沿突现工作台
              </strong>
              <span
                className="paper-lookup-badge paper-lookup-badge--source"
                data-testid="bibliometrics-corpus-badge"
              >
                {scrub(datasetLabel)}
              </span>
              {!hasPassedPapers && (
                <span
                  className="paper-lookup-badge paper-lookup-badge--oa"
                  data-testid="bibliometrics-demo-fallback-badge"
                >
                  催化文献示范集自动回退
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>
              Bradford 期刊核心区散射 (k=
              {bundle.bradford.bradfordMultiplier.toFixed(2)}) · Lotka 作者幂律
              (n={bundle.lotka.exponentN.toFixed(2)}) · Zipf 词频残差 (α=
              {bundle.zipf.exponentAlpha.toFixed(2)}) · Kleinberg 突现 (
              {bundle.bursts.length} 段)
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="paper-lookup-action-btn"
            data-testid="bibliometrics-export-md-btn"
            onClick={handleExportMarkdown}
          >
            <Icon name="download" size={13} />
            <span>导出计量报告 (.md)</span>
          </button>

          <button
            type="button"
            data-testid="bibliometrics-toggle-expand-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            style={{
              padding: "6px 12px",
              borderRadius: 10,
              border: "1px solid rgba(37, 99, 235, 0.25)",
              background: expanded ? "rgba(241, 245, 249, 0.92)" : "#2563eb",
              color: expanded ? "#1e293b" : "#ffffff",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Icon name={expanded ? "chevron" : "chart"} size={13} />
            <span>{expanded ? "收起计量面板" : "展开计量面板"}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Corpus Preset Switcher + Quick Add Paper Toggle */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              padding: "8px 10px",
              borderRadius: 10,
              background: "rgba(239, 246, 255, 0.65)",
              border: "1px solid rgba(37, 99, 235, 0.12)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              <span
                style={{ fontSize: 11.5, fontWeight: 650, color: "#1e3a8a" }}
              >
                语料源与催化算例预设：
              </span>
              {hasPassedPapers && (
                <button
                  type="button"
                  data-testid="bibliometrics-preset-props"
                  onClick={() => setManualPresetOverride(null)}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    border:
                      effectiveSourceMode === "props"
                        ? "1px solid #2563eb"
                        : "1px solid rgba(148, 163, 184, 0.4)",
                    background:
                      effectiveSourceMode === "props" ? "#2563eb" : "#ffffff",
                    color:
                      effectiveSourceMode === "props" ? "#ffffff" : "#334155",
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  当前检索结果 ({papers!.length} 篇)
                </button>
              )}
              {(
                Object.keys(CATALYTIC_DEMO_PRESETS) as CatalyticDemoPresetId[]
              ).map((presetKey) => {
                const preset = CATALYTIC_DEMO_PRESETS[presetKey];
                const active = effectiveSourceMode === presetKey;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`bibliometrics-preset-${preset.id}`}
                    onClick={() => setManualPresetOverride(preset.id)}
                    title={preset.subtitleZh}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border: active
                        ? "1px solid #2563eb"
                        : "1px solid rgba(148, 163, 184, 0.4)",
                      background: active
                        ? "rgba(37, 99, 235, 0.12)"
                        : "#ffffff",
                      color: active ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: active ? 650 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {preset.labelZh}
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {customAddedPapers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomAddedPapers([]);
                    setStatusNotice("已清空手动追加的文献条目。");
                  }}
                  style={{
                    padding: "4px 9px",
                    borderRadius: 8,
                    border: "1px solid rgba(220, 38, 38, 0.25)",
                    background: "#ffffff",
                    color: "#b91c1c",
                    fontSize: 11.5,
                    cursor: "pointer",
                  }}
                >
                  重置追加 ({customAddedPapers.length})
                </button>
              )}
              <button
                type="button"
                data-testid="bibliometrics-toggle-add-paper"
                onClick={() => setShowAddForm((prev) => !prev)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 8,
                  border: "1px solid rgba(37, 99, 235, 0.24)",
                  background: "#ffffff",
                  color: "#1d4ed8",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Icon name="plus" size={12} />
                <span>{showAddForm ? "收起手动录入" : "手动追加文献样本"}</span>
              </button>
            </div>
          </div>

          {/* Human-Friendly Add Paper Form */}
          {showAddForm && (
            <div
              style={{
                ...SUBCARD_STYLE,
                background: "rgba(248, 250, 252, 0.94)",
              }}
              data-testid="bibliometrics-add-paper-form"
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns:
                    "minmax(180px, 2fr) minmax(140px, 1.3fr) minmax(130px, 1.1fr) 92px",
                  gap: 8,
                }}
              >
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600, color: "#334155" }}>文献标题</span>
                  <input
                    type="text"
                    aria-label="新增文献标题"
                    placeholder="例如：Single-Atom Ru1/CeO2 for Selective HMF Oxidation"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    style={{
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12,
                    }}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600, color: "#334155" }}>作者（逗号分隔）</span>
                  <input
                    type="text"
                    aria-label="新增文献作者"
                    placeholder={scrub("Avelino Corma, Matthias Beller")}
                    value={draftAuthors}
                    onChange={(e) => setDraftAuthors(e.target.value)}
                    style={{
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12,
                    }}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600, color: "#334155" }}>来源期刊</span>
                  <input
                    type="text"
                    aria-label="新增文献期刊"
                    placeholder="ACS Catalysis"
                    value={draftJournal}
                    onChange={(e) => setDraftJournal(e.target.value)}
                    style={{
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12,
                    }}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  <span style={{ fontWeight: 600, color: "#334155" }}>发表年份</span>
                  <input
                    type="number"
                    aria-label="新增文献年份"
                    min={1900}
                    max={2100}
                    value={draftYear}
                    onChange={(e) =>
                      setDraftYear(Number(e.target.value) || 2026)
                    }
                    style={{
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12,
                    }}
                  />
                </label>
              </div>

              <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
                <label
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    fontSize: 11.5,
                  }}
                >
                  <span style={{ fontWeight: 600, color: "#334155" }}>
                    主题关键词（逗号分隔；留空将从标题自动提取）
                  </span>
                  <input
                    type="text"
                    aria-label="新增文献关键词"
                    placeholder="single-atom catalyst, hmf oxidation, machine learning potential"
                    value={draftKeywords}
                    onChange={(e) => setDraftKeywords(e.target.value)}
                    style={{
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12,
                    }}
                  />
                </label>

                <button
                  type="button"
                  onClick={handleAddCustomPaper}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 8,
                    border: "none",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  加入计量语料库
                </button>
              </div>
            </div>
          )}

          {statusNotice && (
            <div
              role="status"
              style={{
                fontSize: 12,
                color: "#1d4ed8",
                fontWeight: 560,
                padding: "4px 8px",
                borderRadius: 8,
                background: "rgba(219, 234, 254, 0.55)",
              }}
            >
              {statusNotice}
            </div>
          )}

          {/* Sub-Tab Filter Pills & Hyperparameter Controls */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <div
              role="tablist"
              aria-label="文献计量视图切换"
              style={{ display: "flex", flexWrap: "wrap", gap: 6 }}
            >
              {tabItems.map((tab) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={`bibliometrics-tab-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      padding: "5px 11px",
                      borderRadius: 999,
                      border: isSelected
                        ? "1px solid #2563eb"
                        : "1px solid rgba(148, 163, 184, 0.35)",
                      background: isSelected
                        ? "rgba(37, 99, 235, 0.12)"
                        : "#ffffff",
                      color: isSelected ? "#1d4ed8" : "#334155",
                      fontSize: 12,
                      fontWeight: isSelected ? 650 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Human-Friendly Engine Controls */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
                fontSize: 11.5,
                color: "#334155",
              }}
            >
              <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <span>突现倍率 s</span>
                <select
                  aria-label="Kleinberg 突现速率倍率 s"
                  value={kleinbergS}
                  onChange={(e) => setKleinbergS(Number(e.target.value) || 2.0)}
                  style={{
                    padding: "3px 6px",
                    borderRadius: 6,
                    border: "1px solid rgba(148, 163, 184, 0.45)",
                    fontSize: 11.5,
                    background: "#ffffff",
                  }}
                >
                  <option value={1.5}>1.5x (灵敏)</option>
                  <option value={2}>2.0x (Kleinberg 标准)</option>
                  <option value={2.5}>2.5x (稳健)</option>
                  <option value={3}>3.0x (强突现)</option>
                </select>
              </label>

              <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <span>状态跃迁惩罚 γ</span>
                <select
                  aria-label="Kleinberg 状态跃迁惩罚 gamma"
                  value={kleinbergGamma}
                  onChange={(e) =>
                    setKleinbergGamma(Number(e.target.value) || 1.0)
                  }
                  style={{
                    padding: "3px 6px",
                    borderRadius: 6,
                    border: "1px solid rgba(148, 163, 184, 0.45)",
                    fontSize: 11.5,
                    background: "#ffffff",
                  }}
                >
                  <option value={0.5}>0.5 (宽容短周期)</option>
                  <option value={1}>1.0 (标准 γ·ln T)</option>
                  <option value={1.5}>1.5 (高置信突现)</option>
                </select>
              </label>

              <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <span>Zipf 显著性 z</span>
                <select
                  aria-label="Zipf 高显著残差 z 阈值"
                  value={zipfSalienceZ}
                  onChange={(e) =>
                    setZipfSalienceZ(Number(e.target.value) || 1.0)
                  }
                  style={{
                    padding: "3px 6px",
                    borderRadius: 6,
                    border: "1px solid rgba(148, 163, 184, 0.45)",
                    fontSize: 11.5,
                    background: "#ffffff",
                  }}
                >
                  <option value={0.8}>z ≥ 0.8</option>
                  <option value={1}>z ≥ 1.0 (标准)</option>
                  <option value={1.5}>z ≥ 1.5 (严苛)</option>
                </select>
              </label>

              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={normalizeByYearSum}
                  onChange={(e) => setNormalizeByYearSum(e.target.checked)}
                />
                <span>年度词频归一化</span>
              </label>
            </div>
          </div>

          {/* 4-Panel Responsive Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                activeTab === "all"
                  ? "repeat(auto-fit, minmax(440px, 1fr))"
                  : "minmax(0, 1fr)",
              gap: 12,
            }}
          >
            {/* (1) Bradford Core / Middle / Peripheral Journal Zones */}
            {showBradford && (
              <div
                style={SUBCARD_STYLE}
                data-testid="bibliometrics-bradford-section"
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 6,
                  }}
                >
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    1. Bradford 期刊核心/中间/边缘三区散射定律
                  </strong>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span className="paper-lookup-badge paper-lookup-badge--oa">
                      乘数 k = {bundle.bradford.bradfordMultiplier.toFixed(2)}
                    </span>
                    <span className="paper-lookup-badge paper-lookup-badge--source">
                      Brookes R² = {bundle.bradford.brookesLogRankR2.toFixed(3)}
                    </span>
                  </div>
                </div>

                {/* 3 Zone Summary Cards */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    gap: 8,
                  }}
                >
                  {bundle.bradford.zones.map((z) => (
                    <div
                      key={z.zone}
                      data-testid={`bradford-zone-card-${z.zone}`}
                      style={{
                        padding: "8px 10px",
                        borderRadius: 10,
                        border: `1px solid ${
                          z.zone === "core"
                            ? "rgba(37, 99, 235, 0.35)"
                            : "rgba(148, 163, 184, 0.3)"
                        }`,
                        background:
                          z.zone === "core"
                            ? "rgba(239, 246, 255, 0.85)"
                            : "#f8fafc",
                      }}
                    >
                      <div
                        style={{
                          fontSize: 11.5,
                          fontWeight: 650,
                          color: ZONE_COLORS[z.zone],
                        }}
                      >
                        {ZONE_LABELS_ZH[z.zone]}
                      </div>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          color: "#0f172a",
                          marginTop: 2,
                        }}
                      >
                        {z.journalCount} 刊 · {z.articleCount} 篇
                      </div>
                      <div style={{ fontSize: 11, color: "#475569" }}>
                        载文占比 {(z.articleShare * 100).toFixed(1)}%
                      </div>
                    </div>
                  ))}
                </div>

                <img
                  alt={scrub(
                    `Bradford 期刊三区散射累积曲线，核心区 ${bundle.bradford.core.journalCount} 刊`,
                  )}
                  src={bradfordSvgUri}
                  data-testid="bibliometrics-bradford-svg-img"
                  style={{
                    width: "100%",
                    height: "auto",
                    borderRadius: 10,
                    display: "block",
                  }}
                />

                <div style={{ overflowX: "auto" }}>
                  <table style={TABLE_STYLE}>
                    <thead>
                      <tr>
                        <th style={TH_STYLE}>秩</th>
                        <th style={TH_STYLE}>来源期刊</th>
                        <th style={TH_STYLE}>Bradford 分区</th>
                        <th style={TH_STYLE}>载文量</th>
                        <th style={TH_STYLE}>累积占比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bundle.bradford.rankedJournals
                        .slice(0, activeTab === "bradford" ? 20 : 7)
                        .map((entry) => (
                          <tr key={entry.journal}>
                            <td style={TD_STYLE}>#{entry.rank}</td>
                            <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                              {scrub(entry.journal)}
                            </td>
                            <td style={TD_STYLE}>
                              <span
                                style={{
                                  padding: "2px 7px",
                                  borderRadius: 999,
                                  fontSize: 11,
                                  fontWeight: 600,
                                  background:
                                    entry.zone === "core"
                                      ? "rgba(37, 99, 235, 0.14)"
                                      : entry.zone === "zone2"
                                        ? "rgba(14, 165, 233, 0.14)"
                                        : "rgba(148, 163, 184, 0.18)",
                                  color:
                                    entry.zone === "core"
                                      ? "#1d4ed8"
                                      : entry.zone === "zone2"
                                        ? "#0369a1"
                                        : "#475569",
                                }}
                              >
                                {ZONE_LABELS_ZH[entry.zone]}
                              </span>
                            </td>
                            <td style={TD_STYLE}>{entry.count}</td>
                            <td style={TD_STYLE}>
                              {(entry.cumulativeShare * 100).toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* (2) Lotka Author Productivity Power-Law & Top Authors */}
            {showLotka && (
              <div
                style={SUBCARD_STYLE}
                data-testid="bibliometrics-lotka-section"
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 6,
                  }}
                >
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    2. Lotka 作者科学生产率幂律与核心高产学者榜
                  </strong>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span
                      className="paper-lookup-badge paper-lookup-badge--oa"
                      data-testid="lotka-exponent-badge"
                    >
                      幂指数 n = {bundle.lotka.exponentN.toFixed(2)}
                    </span>
                    <span className="paper-lookup-badge paper-lookup-badge--source">
                      C = {bundle.lotka.constantC.toFixed(3)} · R² ={" "}
                      {bundle.lotka.r2.toFixed(3)}
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    gap: 8,
                    fontSize: 11.5,
                  }}
                >
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 10,
                      background: "#eff6ff",
                    }}
                  >
                    <div style={{ color: "#1d4ed8", fontWeight: 600 }}>
                      独立作者总数
                    </div>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: "#0f172a",
                      }}
                    >
                      {bundle.lotka.totalAuthors} 人
                    </div>
                    <div style={{ color: "#475569", fontSize: 11 }}>
                      署名总计 {bundle.lotka.totalPaperAttributions} 人次
                    </div>
                  </div>
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 10,
                      background: "#f8fafc",
                    }}
                  >
                    <div style={{ color: "#334155", fontWeight: 600 }}>
                      Riemann-Zeta 理论 C
                    </div>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: "#0f172a",
                      }}
                    >
                      {bundle.lotka.theoreticalZetaC !== null
                        ? bundle.lotka.theoreticalZetaC.toFixed(3)
                        : "n ≤ 1"}
                    </div>
                    <div style={{ color: "#475569", fontSize: 11 }}>
                      经典 Lotka 基准 n≈2, C≈0.608
                    </div>
                  </div>
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 10,
                      background: "#f8fafc",
                    }}
                  >
                    <div style={{ color: "#334155", fontWeight: 600 }}>
                      Pao K-S 拟合优度
                    </div>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color:
                          bundle.lotka.ksMaxDeviation <=
                          bundle.lotka.ksCritical05
                            ? "#15803d"
                            : "#b45309",
                      }}
                    >
                      D = {bundle.lotka.ksMaxDeviation.toFixed(3)}
                    </div>
                    <div style={{ color: "#475569", fontSize: 11 }}>
                      α=0.05 临界值 {bundle.lotka.ksCritical05.toFixed(3)}
                    </div>
                  </div>
                </div>

                <img
                  alt={`Lotka 作者生产率幂律拟合曲线，指数 n=${bundle.lotka.exponentN.toFixed(2)}`}
                  src={lotkaSvgUri}
                  data-testid="bibliometrics-lotka-svg-img"
                  style={{
                    width: "100%",
                    height: "auto",
                    borderRadius: 10,
                    display: "block",
                  }}
                />

                <div style={{ overflowX: "auto" }}>
                  <table style={TABLE_STYLE}>
                    <thead>
                      <tr>
                        <th style={TH_STYLE}>排名</th>
                        <th style={TH_STYLE}>学者姓名</th>
                        <th style={TH_STYLE}>发文篇数</th>
                        <th style={TH_STYLE}>语料覆盖率</th>
                        <th style={TH_STYLE}>活跃年份跨度</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bundle.topAuthors
                        .slice(0, activeTab === "lotka" ? 16 : 7)
                        .map((authorItem) => (
                          <tr key={`${authorItem.rank}-${authorItem.author}`}>
                            <td style={TD_STYLE}>#{authorItem.rank}</td>
                            <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                              {scrub(authorItem.author)}
                            </td>
                            <td style={TD_STYLE}>
                              {authorItem.paperCount} 篇
                            </td>
                            <td style={TD_STYLE}>
                              {(authorItem.paperShare * 100).toFixed(1)}%
                            </td>
                            <td style={TD_STYLE}>
                              {authorItem.firstYear !== null &&
                              authorItem.lastYear !== null
                                ? authorItem.firstYear === authorItem.lastYear
                                  ? `${authorItem.firstYear}`
                                  : `${authorItem.firstYear}–${authorItem.lastYear}`
                                : "—"}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* (3) Zipf Keyword Rank-Frequency Table & High-Salience Residuals */}
            {showZipf && (
              <div
                style={SUBCARD_STYLE}
                data-testid="bibliometrics-zipf-section"
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 6,
                  }}
                >
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    3. Zipf 关键词频-秩幂律与超预期高显著主题词表
                  </strong>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span className="paper-lookup-badge paper-lookup-badge--oa">
                      指数 α = {bundle.zipf.exponentAlpha.toFixed(2)}
                    </span>
                    <span className="paper-lookup-badge paper-lookup-badge--source">
                      总词频 {bundle.zipf.totalOccurrences} · R² ={" "}
                      {bundle.zipf.r2.toFixed(3)}
                    </span>
                  </div>
                </div>

                {bundle.zipf.highSalienceTerms.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 6,
                      fontSize: 11.5,
                    }}
                  >
                    <span style={{ fontWeight: 650, color: "#0369a1" }}>
                      正残差超预期核心词：
                    </span>
                    {bundle.zipf.highSalienceTerms.slice(0, 6).map((termPt) => (
                      <span
                        key={termPt.term}
                        data-testid="zipf-high-salience-pill"
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          background: "rgba(2, 132, 199, 0.12)",
                          color: "#0369a1",
                          fontWeight: 600,
                        }}
                      >
                        {scrub(termPt.term)} ({termPt.count}次 ·{" "}
                        {termPt.salienceRatio.toFixed(2)}x)
                      </span>
                    ))}
                  </div>
                )}

                <img
                  alt={scrub(
                    `Zipf 关键词频-秩分布图，共 ${bundle.zipf.totalDistinctTerms} 个独立主题词`,
                  )}
                  src={zipfSvgUri}
                  data-testid="bibliometrics-zipf-svg-img"
                  style={{
                    width: "100%",
                    height: "auto",
                    borderRadius: 10,
                    display: "block",
                  }}
                />

                <div style={{ overflowX: "auto" }}>
                  <table
                    style={TABLE_STYLE}
                    data-testid="bibliometrics-zipf-table"
                  >
                    <thead>
                      <tr>
                        <th style={TH_STYLE}>秩 r</th>
                        <th style={TH_STYLE}>关键词 / 主题短语</th>
                        <th style={TH_STYLE}>实测频次</th>
                        <th style={TH_STYLE}>Zipf 拟合值</th>
                        <th style={TH_STYLE}>显著比 (实测/期望)</th>
                        <th style={TH_STYLE}>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bundle.zipf.rankedTerms
                        .slice(0, activeTab === "zipf" ? 20 : 8)
                        .map((pt) => (
                          <tr key={pt.term}>
                            <td style={TD_STYLE}>#{pt.rank}</td>
                            <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                              {scrub(pt.term)}
                            </td>
                            <td style={TD_STYLE}>
                              {pt.count} (
                              {(pt.relativeFrequency * 100).toFixed(1)}%)
                            </td>
                            <td style={TD_STYLE}>
                              {pt.fittedCount.toFixed(2)}
                            </td>
                            <td style={TD_STYLE}>
                              {pt.salienceRatio.toFixed(2)}x (z=
                              {pt.zResidual.toFixed(2)})
                            </td>
                            <td style={TD_STYLE}>
                              {pt.isHighSalience ? (
                                <span className="paper-lookup-badge paper-lookup-badge--oa">
                                  ★ 超预期核心
                                </span>
                              ) : (
                                <span style={{ color: "#64748b", fontSize: 11 }}>
                                  符合幂律基线
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* (4) Kleinberg Research Frontier Citation/Topic Burst Timelines + Coupling Summary */}
            {showBurst && (
              <div
                style={SUBCARD_STYLE}
                data-testid="bibliometrics-kleinberg-section"
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 6,
                  }}
                >
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    4. Kleinberg 研究前沿突现时间轴与引文模块化聚类
                  </strong>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <span
                      className="paper-lookup-badge paper-lookup-badge--oa"
                      data-testid="kleinberg-burst-count-badge"
                    >
                      检出突现 {bundle.bursts.length} 项
                    </span>
                    <span className="paper-lookup-badge paper-lookup-badge--source">
                      s={kleinbergS.toFixed(1)} · γ={kleinbergGamma.toFixed(1)}
                    </span>
                  </div>
                </div>

                <img
                  alt={scrub(
                    `Kleinberg 研究前沿突现时间轴甘特图，检出 ${bundle.bursts.length} 个突现主题`,
                  )}
                  src={burstSvgUri}
                  data-testid="bibliometrics-kleinberg-svg-img"
                  style={{
                    width: "100%",
                    height: "auto",
                    borderRadius: 10,
                    display: "block",
                  }}
                />

                <div style={{ overflowX: "auto" }}>
                  <table
                    style={TABLE_STYLE}
                    data-testid="bibliometrics-kleinberg-table"
                  >
                    <thead>
                      <tr>
                        <th style={TH_STYLE}>前沿突现主题词</th>
                        <th style={TH_STYLE}>突现区间</th>
                        <th style={TH_STYLE}>持续年数</th>
                        <th style={TH_STYLE}>突现强度 (LLR)</th>
                        <th style={TH_STYLE}>峰值/基线比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bundle.bursts.length > 0 ? (
                        bundle.bursts.slice(0, 12).map((b, idx) => (
                          <tr
                            key={`${b.term}-${b.startYear}-${idx}`}
                            data-testid="kleinberg-burst-row"
                          >
                            <td style={{ ...TD_STYLE, fontWeight: 650 }}>
                              {scrub(b.term)}
                            </td>
                            <td style={TD_STYLE}>
                              <span
                                style={{
                                  padding: "2px 8px",
                                  borderRadius: 999,
                                  background: "rgba(220, 38, 38, 0.11)",
                                  color: "#b91c1c",
                                  fontWeight: 650,
                                  fontSize: 11.5,
                                }}
                              >
                                {b.startYear}–{b.endYear}
                              </span>
                            </td>
                            <td style={TD_STYLE}>
                              {b.endYear - b.startYear + 1} 年
                            </td>
                            <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                              {b.burstStrength.toFixed(2)}
                            </td>
                            <td style={TD_STYLE}>
                              {b.peakRatio.toFixed(2)}x
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={5}
                            style={{
                              ...TD_STYLE,
                              color: "#64748b",
                              textAlign: "center",
                            }}
                          >
                            当前参数 (s={kleinbergS}, γ={kleinbergGamma})
                            下未检出超阈值突现周期，可调低 s 或 γ 查看早期萌芽热点。
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Kessler Bibliographic Coupling & Small Co-Citation Modularity Footer */}
                <div
                  data-testid="bibliometrics-coupling-summary"
                  style={{
                    padding: "8px 10px",
                    borderRadius: 10,
                    background: "rgba(239, 246, 255, 0.72)",
                    border: "1px solid rgba(37, 99, 235, 0.14)",
                    fontSize: 11.5,
                    color: "#1e293b",
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div>
                    <strong>引文耦合与共引模块化聚类：</strong>
                    文献耦合边 {bundle.coupling.edges.length} 条（模块度 Q ={" "}
                    {bundle.coupling.modularity.toFixed(3)}，社区{" "}
                    {bundle.coupling.clusters.length} 簇） · 共引经典节点{" "}
                    {bundle.coCitation.nodes.length} 个（共引边{" "}
                    {bundle.coCitation.edges.length} 条，Q ={" "}
                    {bundle.coCitation.modularity.toFixed(3)}）
                  </div>
                  {bundle.coCitation.nodes.length > 0 && (
                    <span style={{ color: "#1d4ed8", fontWeight: 600 }}>
                      高频共引基石：
                      {bundle.coCitation.nodes
                        .slice()
                        .sort((a, b) => b.citationCount - a.citationCount)
                        .slice(0, 2)
                        .map(
                          (n) => `${scrub(n.id)} (${n.citationCount}引)`,
                        )
                        .join(" · ")}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
