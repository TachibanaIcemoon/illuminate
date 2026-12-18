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
  extractAcronymDefinitions,
  type AcronymGlossaryEntry,
  type AcronymGlossaryResult,
} from "../../shared/literature/intel/acronymGlossaryExtractor";
import {
  extractVerifiedCasNumbers,
  validateCasNumber,
  type CasExtractionReport,
  type CasRejectionReason,
  type CasValidationResult,
} from "../../shared/literature/intel/casRegistryValidator";
import {
  classifyCitationContexts,
  type CitationContextEntry,
  type CitationContextReport,
  type CitationIntent,
  type CitationPolarity,
} from "../../shared/literature/intel/citationContextIntent";
import {
  scoreExperimentalCorpusReproducibility,
  scoreExperimentalReproducibility,
  type CorpusReproducibilitySummary,
  type ExperimentalReproducibilityReport,
  type ReproducibilityGrade,
} from "../../shared/literature/intel/experimentalReproScorer";
import {
  areDimensionVectorsEqual,
  formatDimensionVector,
  normalizeToCoherentSi,
  resolveUnitDefinition,
  type DimensionVector,
  type ScientificUnitDomain,
} from "../../shared/literature/intel/unitDimensionalNormalizer";

export const SCIENTIFIC_INSPECTOR_SPLIT_ID = "__scientific_inspector__" as const;
export const SCIENTIFIC_INSPECTOR_SPLIT_LABEL =
  "科学情报检视：本页 CAS / 缩略语 / SI 量纲 / 引文意图 / 复现评分" as const;

export type InspectorRhetoricalIntent =
  | "background"
  | "methodology"
  | "support"
  | "contrast"
  | "extension";

export interface PdfPageScientificInspectorProps {
  readonly pageNumber: number;
  readonly plainPageText: string;
  readonly onHighlightSnippet?: (snippet: string) => void;
  readonly paperTitle?: string;
  readonly defaultCollapsed?: boolean;
  readonly className?: string;
}

export interface VerifiedPageCasItem {
  readonly cas: string;
  readonly rawSnippet: string;
  readonly occurrences: number;
  readonly checkDigit: number;
  readonly weightedSum: number;
  readonly hasCasContext: boolean;
  readonly contextPreview: string;
}

export interface RejectedPageCasItem {
  readonly normalized: string;
  readonly rawSnippet: string;
  readonly reason: CasRejectionReason;
  readonly expectedCheckDigit: number | null;
  readonly actualCheckDigit: number | null;
  readonly hasCasContext: boolean;
}

export interface PageAcronymItem {
  readonly acronym: string;
  readonly longForm: string;
  readonly provenance: string;
  readonly formattedEntry: string;
  readonly pattern: "long_first" | "short_first";
  readonly hasConflict: boolean;
  readonly conflictingLongForms: readonly string[];
  readonly highlightSnippet: string;
}

export interface DetectedNonSiQuantity {
  readonly rawSnippet: string;
  readonly inputValue: number;
  readonly rawUnit: string;
  readonly canonicalUnit: string;
  readonly domain: ScientificUnitDomain;
  readonly siValue: number;
  readonly formattedSiValue: string;
  readonly coherentSiUnit: string;
  readonly siBaseExpression: string;
  readonly dimension: DimensionVector;
  readonly dimensionAlgebraic: string;
}

export interface InspectorCitationItem {
  readonly sentenceIndex: number;
  readonly sentence: string;
  readonly rhetoricalIntent: InspectorRhetoricalIntent;
  readonly engineIntent: CitationIntent;
  readonly polarity: CitationPolarity;
  readonly confidence: number;
  readonly citationKeys: readonly string[];
  readonly markerLabels: readonly string[];
  readonly matchedCues: readonly string[];
}

export interface PageExperimentalReproInspection {
  readonly detected: boolean;
  readonly experimentalParagraphCount: number;
  readonly report: ExperimentalReproducibilityReport | null;
  readonly corpusSummary: CorpusReproducibilitySummary | null;
  readonly triggerSnippet: string;
}

export interface PageScientificIntelligenceResult {
  readonly pageNumber: number;
  readonly verifiedCasItems: readonly VerifiedPageCasItem[];
  readonly rejectedCasItems: readonly RejectedPageCasItem[];
  readonly casReport: CasExtractionReport;
  readonly acronymItems: readonly PageAcronymItem[];
  readonly acronymResult: AcronymGlossaryResult;
  readonly nonSiQuantities: readonly DetectedNonSiQuantity[];
  readonly citationItems: readonly InspectorCitationItem[];
  readonly citationIntentCounts: Readonly<Record<InspectorRhetoricalIntent, number>>;
  readonly citationReport: CitationContextReport;
  readonly experimentalRepro: PageExperimentalReproInspection;
}

type SamplePresetId = "live" | "catalysis-exp" | "electro-dft";

const SAMPLE_PRESETS: Readonly<
  Record<Exclude<SamplePresetId, "live">, { readonly label: string; readonly text: string }>
> = {
  "catalysis-exp": {
    label: "催化合成实验页示例",
    text: [
      "2. Experimental Section",
      "",
      "General Procedure for Selective Aerobic Oxidation: 5-Hydroxymethylfurfural (HMF) and 2,5-diformylfuran (DFF) reference standards were purchased from Sigma-Aldrich (≥99% purity).",
      "The bimetallic Au-Pd/TiO2 catalyst was synthesized according to the literature procedure [12] with minor modifications.",
      "In a 25 mL Schlenk tube under an O2 atmosphere (1.0 atm), HMF (63.1 mg, 0.50 mmol), Au-Pd/TiO2 (2.0 mol%), and anhydrous N,N-dimethylformamide (DMF) (CAS 68-12-2, 5.0 mL, 0.10 M) with deionized water (CAS 7732-18-5, 50 μL) were stirred at 80 °C for 12 h.",
      "Upon completion, the reaction mixture was quenched with water, extracted with ethyl acetate (CAS 141-78-6), dried over anhydrous Na2SO4, concentrated in vacuo, and purified by flash column chromatography on silica gel to afford DFF in 94.2 ± 1.6% isolated yield.",
      "The measured apparent activation barrier of 18.4 kcal/mol is in excellent agreement with kinetic values reported by Chen et al. (2024).",
    ].join("\n\n"),
  },
  "electro-dft": {
    label: "电化学与光谱讨论页示例",
    text: [
      "3. Results and Discussion",
      "",
      "Electrochemical carbon dioxide reduction reaction (CO2RR) has attracted considerable attention in recent years [1-3].",
      "In stark contrast to polycrystalline Cu foils [8] that suffer from rapid deactivation above 250 mV overpotential, our single-atom site maintains stable selectivity in 50 mM KHCO3 (acetone wash CAS 67-64-1).",
      "Building upon the pioneering work of Wang et al. (2023), we extend density functional theory (DFT) microkinetic modeling to solvated interfaces with a C=O stretching band at 1720 cm⁻¹ and an adsorption free energy of -0.68 eV at 1.54 Å bond distance.",
    ].join("\n\n"),
  },
};

const QUICK_UNIT_OPTIONS: readonly string[] = [
  "kcal/mol",
  "kJ/mol",
  "eV",
  "cm-1",
  "Ha",
  "atm",
  "bar",
  "Torr",
  "psi",
  "°C",
  "M",
  "mM",
  "uM",
  "Å",
  "nm",
  "mL",
  "mmol",
  "mg",
  "h",
  "min",
];

const RHETORICAL_INTENT_META: Readonly<
  Record<
    InspectorRhetoricalIntent,
    {
      readonly zh: string;
      readonly en: string;
      readonly bg: string;
      readonly border: string;
      readonly ink: string;
    }
  >
> = {
  background: {
    zh: "背景综述",
    en: "background",
    bg: "rgba(239, 246, 255, 0.92)",
    border: "rgba(37, 99, 235, 0.28)",
    ink: "#1d4ed8",
  },
  methodology: {
    zh: "方法沿用",
    en: "methodology",
    bg: "rgba(240, 249, 255, 0.92)",
    border: "rgba(2, 132, 199, 0.30)",
    ink: "#0369a1",
  },
  support: {
    zh: "支持佐证",
    en: "support",
    bg: "rgba(236, 253, 245, 0.92)",
    border: "rgba(5, 150, 105, 0.32)",
    ink: "#047857",
  },
  contrast: {
    zh: "对比局限",
    en: "contrast",
    bg: "rgba(254, 242, 242, 0.92)",
    border: "rgba(220, 38, 38, 0.28)",
    ink: "#b91c1c",
  },
  extension: {
    zh: "拓展延伸",
    en: "extension",
    bg: "rgba(245, 243, 255, 0.92)",
    border: "rgba(124, 58, 237, 0.28)",
    ink: "#6d28d9",
  },
};

const REPRO_GRADE_META: Readonly<
  Record<
    ReproducibilityGrade,
    {
      readonly zh: string;
      readonly bg: string;
      readonly border: string;
      readonly ink: string;
      readonly barFill: string;
    }
  >
> = {
  gold_standard: {
    zh: "金标可复现 (Gold Standard)",
    bg: "rgba(236, 253, 245, 0.95)",
    border: "rgba(5, 150, 105, 0.36)",
    ink: "#065f46",
    barFill: "#059669",
  },
  reproducible: {
    zh: "良好可复现 (Reproducible)",
    bg: "rgba(239, 246, 255, 0.95)",
    border: "rgba(37, 99, 235, 0.34)",
    ink: "#1e40af",
    barFill: "#2563eb",
  },
  needs_detail: {
    zh: "需补充细节 (Needs Detail)",
    bg: "rgba(255, 251, 235, 0.95)",
    border: "rgba(217, 119, 6, 0.36)",
    ink: "#92400e",
    barFill: "#d97706",
  },
  insufficient: {
    zh: "关键参数缺失 (Insufficient)",
    bg: "rgba(254, 242, 242, 0.95)",
    border: "rgba(220, 38, 38, 0.34)",
    ink: "#991b1b",
    barFill: "#dc2626",
  },
};

const CAS_REJECTION_LABELS: Readonly<Record<CasRejectionReason, string>> = {
  checksum_mismatch: "Mod-10 校验位不匹配",
  leading_zero_prefix: "首段含非法前导零",
  invalid_prefix_length: "首段位数越界 (需 2-7 位)",
  invalid_middle_length: "中段位数异常 (需 2 位)",
  invalid_check_digit_length: "末段校验位长度异常",
  malformed_format: "CAS 格式结构异常",
};

const COHERENT_SI_CANONICAL_SYMBOLS = new Set<string>([
  "kg",
  "m",
  "s",
  "K",
  "mol",
  "A",
  "J",
  "J/mol",
  "m-1",
  "Pa",
  "mol/m3",
  "m3",
  "Hz",
  "C",
  "V",
  "Ohm",
  "N",
  "W",
]);

const COHERENT_DERIVED_DISPLAY: ReadonlyArray<{
  readonly dim: DimensionVector;
  readonly unit: string;
}> = [
  { dim: [1, 2, -2, 0, 0, 0], unit: "J" },
  { dim: [1, 2, -2, 0, -1, 0], unit: "J/mol" },
  { dim: [0, -1, 0, 0, 0, 0], unit: "m^-1" },
  { dim: [1, -1, -2, 0, 0, 0], unit: "Pa" },
  { dim: [0, -3, 0, 0, 1, 0], unit: "mol/m3" },
  { dim: [0, 0, 0, 1, 0, 0], unit: "K" },
  { dim: [0, 1, 0, 0, 0, 0], unit: "m" },
  { dim: [0, 3, 0, 0, 0, 0], unit: "m3" },
  { dim: [1, 0, 0, 0, 0, 0], unit: "kg" },
  { dim: [0, 0, 1, 0, 0, 0], unit: "s" },
  { dim: [0, 0, 0, 0, 1, 0], unit: "mol" },
  { dim: [1, 0, 0, 0, -1, 0], unit: "kg/mol" },
  { dim: [-1, 3, 0, 0, 0, 0], unit: "m3/kg" },
  { dim: [1, -3, 0, 0, 0, 0], unit: "kg/m3" },
  { dim: [0, 0, -1, 0, 0, 0], unit: "Hz" },
  { dim: [1, 2, -3, 0, 0, -1], unit: "V" },
  { dim: [0, 0, 0, 0, 0, 1], unit: "A" },
  { dim: [1, 2, -3, 0, 0, 0], unit: "W" },
  { dim: [1, 1, -2, 0, 0, 0], unit: "N" },
];

const SUPERSCRIPT_DIGIT_MAP: Readonly<Record<string, string>> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁺": "+",
  "⁻": "-",
};

const EXTENSION_DISCOURSE_CUE_RE =
  /\b(?:building\s+upon|builds?\s+upon|built\s+upon|extending(?:\s+the)?|extends?(?:\s+the)?|extended\s+(?:from|to|the)|expanding\s+(?:upon|on)|expands?\s+(?:upon|on)|inspired\s+by|motivat(?:ed|ing)\s+by|improving\s+(?:upon|on)|improves?\s+(?:upon|on)|generaliz(?:ing|es|ed)\s+the|further\s+develop(?:ing|ed|s)|advancing\s+the)\b/i;

const EXPERIMENTAL_HEADING_RE =
  /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\d+(?:\.\d+)*\.?\s+|S\d+\.?\s+)?(?:experimental(?:\s+section|\s+procedures?|\s+details?)?|materials?\s+and\s+methods?|general\s+procedure|typical\s+procedure|synthetic\s+procedures?|catalyst\s+preparation|synthesis\s+of\s+\S+|实验部分|实验方法|通用合成步骤|制备步骤)\b/i;

const EXPERIMENTAL_PROSE_CUE_RE =
  /\b(?:was\s+added|were\s+added|charged\s+with|was\s+stirred|were\s+stirred|stirred\s+(?:at|for|in|under)|heated\s+(?:at|to|in)|refluxed\s+for|quenched\s+(?:with|by)|extracted\s+with|washed\s+with\s+(?:brine|water|sat\.|saturated|aqueous)|dried\s+over\s+(?:anhydrous\s+)?(?:Na2SO4|MgSO4)|concentrated\s+(?:in\s+vacuo|under\s+reduced\s+pressure)|purified\s+by\s+(?:flash|column|silica|recrystallization|prep)|flash\s+(?:column\s+)?chromatography|Schlenk\s+(?:tube|flask|line)|glove\s*box|autoclave|afforded|furnished|isolated\s+yield|NMR\s+yield|GC\s+yield|HPLC\s+yield)\b|(?:加入|置于|搅拌反应|加热至|回流反应|淬灭|萃取|无水硫酸钠干燥|减压浓缩|硅胶柱层析|柱色谱纯化|分离产率|分离收率)/i;

/**
 * Longest-first physical unit grammar covering non-SI and prefixed laboratory quantities.
 */
const QUANTITY_SCAN_RE = new RegExp(
  [
    String.raw`(?<num>(?:(?<=^|[\s([=:~≈<>])[-−]\d+(?:\.\d+)?|(?<![\dA-Za-z_.\-−])\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?(?:\s*[×x*]\s*10(?:\^[-−+]?\d+|[⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))?)`,
    String.raw`(?:\s*(?:±|\+\/-)\s*\d+(?:\.\d+)?)?`,
    String.raw`(?:`,
    // Compact or spaced units (temperature symbols, angstrom, common prefixed lab units, compound expressions)
    String.raw`\s*(?<uCompact>` +
      [
        String.raw`kcal(?:\s*\/\s*mol|[\s·⋅*]+mol(?:\^?-1|⁻¹|−1))`,
        String.raw`kJ(?:\s*\/\s*mol|[\s·⋅*]+mol(?:\^?-1|⁻¹|−1))`,
        String.raw`cal(?:\s*\/\s*mol|[\s·⋅*]+mol(?:\^?-1|⁻¹|−1))`,
        String.raw`g(?:\s*\/\s*mol|[\s·⋅*]+mol(?:\^?-1|⁻¹|−1))`,
        String.raw`g\s*\/\s*(?:cm(?:\^?3|³)|mL)`,
        String.raw`mg\s*\/\s*(?:mL|L)`,
        String.raw`mmol(?:\s*\/\s*L|[\s·⋅*]+L(?:\^?-1|⁻¹|−1))`,
        String.raw`[μµu]mol(?:\s*\/\s*L|[\s·⋅*]+L(?:\^?-1|⁻¹|−1))`,
        String.raw`nmol\s*\/\s*L`,
        String.raw`pmol\s*\/\s*L`,
        String.raw`mol(?:\s*\/\s*(?:L|dm(?:\^?3|³)|cm(?:\^?3|³)|mL)|[\s·⋅*]+L(?:\^?-1|⁻¹|−1))`,
        String.raw`cm(?:\^?-1|⁻¹|−1)`,
        String.raw`1\/cm`,
        String.raw`Hartree`,
        String.raw`hartree`,
        String.raw`Angstrom`,
        String.raw`angstrom`,
        String.raw`mmHg`,
        String.raw`Torr`,
        String.raw`torr`,
        String.raw`mbar`,
        String.raw`kcal`,
        String.raw`degC`,
        String.raw`degF`,
        String.raw`mmol`,
        String.raw`[μµu]mol`,
        String.raw`nmol`,
        String.raw`keV`,
        String.raw`meV`,
        String.raw`eV`,
        String.raw`mHa`,
        String.raw`GPa`,
        String.raw`MPa`,
        String.raw`kPa`,
        String.raw`hPa`,
        String.raw`mPa`,
        String.raw`THz`,
        String.raw`GHz`,
        String.raw`MHz`,
        String.raw`kHz`,
        String.raw`bar`,
        String.raw`atm`,
        String.raw`psi`,
        String.raw`PSI`,
        String.raw`cal`,
        String.raw`erg`,
        String.raw`MJ`,
        String.raw`kJ`,
        String.raw`mJ`,
        String.raw`mM`,
        String.raw`[μµu]M`,
        String.raw`nM`,
        String.raw`pM`,
        String.raw`mL`,
        String.raw`ml`,
        String.raw`[μµu]L`,
        String.raw`mg`,
        String.raw`[μµu]g`,
        String.raw`nm`,
        String.raw`pm`,
        String.raw`[μµu]m`,
        String.raw`mm`,
        String.raw`cm`,
        String.raw`dm`,
        String.raw`mins?`,
        String.raw`hrs?`,
        String.raw`ms`,
        String.raw`[μµu]s`,
        String.raw`ns`,
        String.raw`mV`,
        String.raw`mA`,
        String.raw`[μµu]A`,
        String.raw`kW`,
        String.raw`mW`,
        String.raw`kN`,
        String.raw`°\s*C`,
        String.raw`℃`,
        String.raw`°\s*F`,
        String.raw`℉`,
        String.raw`Å`,
      ].join("|") +
      String.raw`)`,
    String.raw`|`,
    // Single/short ambiguous alphabetic symbols requiring explicit whitespace separation
    String.raw`\s+(?<uSpaced>Ha|Eh|Ry|M|L|g|h)`,
    String.raw`)`,
    String.raw`(?![A-Za-z0-9_⁰¹²³⁴⁵⁶⁷⁸⁹])`,
  ].join(""),
  "g",
);

export function formatScientificValue(value: number): string {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  if (value === 0) {
    return "0";
  }
  const abs = Math.abs(value);
  if (abs >= 1e-2 && abs < 1e6) {
    return Number(value.toPrecision(6)).toString();
  }
  const [mantissaRaw, expRaw] = value.toExponential(4).split("e");
  const mantissa = Number(mantissaRaw).toString();
  const exp = Number(expRaw);
  return `${mantissa} × 10^${exp}`;
}

function parseMatchedNumber(rawNum: string): number {
  const asciiMinus = rawNum.replace(/−/g, "-").trim();
  const sciTenMatch = /^([+-]?\d+(?:\.\d+)?)\s*[×x*]\s*10(?:\^([-+]?\d+)|([⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))$/.exec(
    asciiMinus,
  );
  if (sciTenMatch) {
    const base = Number(sciTenMatch[1]);
    const expStr = sciTenMatch[2]
      ? sciTenMatch[2]
      : Array.from(sciTenMatch[3] ?? "")
          .map((ch) => SUPERSCRIPT_DIGIT_MAP[ch] ?? ch)
          .join("");
    return base * Math.pow(10, Number(expStr));
  }
  return Number(asciiMinus);
}

function mapRawUnitForNormalizer(rawUnit: string): string {
  const collapsed = rawUnit.replace(/\s+/g, " ").trim();
  if (collapsed === "℃" || /^°\s*C$/i.test(collapsed)) {
    return "°C";
  }
  if (collapsed === "℉" || /^°\s*F$/i.test(collapsed)) {
    return "°F";
  }
  if (/^mins?$/i.test(collapsed)) {
    return "min";
  }
  if (/^hrs?$/i.test(collapsed)) {
    return "h";
  }
  return collapsed.replace(/⋅/g, "·");
}

function resolveCoherentSiDisplayUnit(
  dim: DimensionVector,
  siBaseExpression: string,
): string {
  for (const item of COHERENT_DERIVED_DISPLAY) {
    if (areDimensionVectorsEqual(dim, item.dim)) {
      return item.unit;
    }
  }
  return siBaseExpression;
}

/**
 * Deterministically scans free academic page prose for non-SI and non-coherent laboratory
 * physical quantities and normalizes each to coherent SI units with 6D dimension vectors.
 */
export function extractNonSiQuantitiesFromText(
  plainPageText: string,
): DetectedNonSiQuantity[] {
  if (!plainPageText || !plainPageText.trim()) {
    return [];
  }

  const detected: DetectedNonSiQuantity[] = [];
  const seenKey = new Set<string>();
  QUANTITY_SCAN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = QUANTITY_SCAN_RE.exec(plainPageText)) !== null) {
    const rawSnippet = match[0].trim();
    const rawNum = match.groups?.num ?? "";
    const rawUnit = (match.groups?.uCompact ?? match.groups?.uSpaced ?? "").trim();
    if (!rawNum || !rawUnit) {
      continue;
    }

    const startIdx = match.index;
    const endIdx = startIdx + match[0].length;
    const beforeSlice = plainPageText.slice(Math.max(0, startIdx - 18), startIdx);
    const afterSlice = plainPageText.slice(endIdx, Math.min(plainPageText.length, endIdx + 12));

    // Skip partial compound denominators such as "5 mg/kg" when "/kg" wasn't part of the matched unit
    if (/^\s*\/\s*[A-Za-zμµÅ°]/.test(afterSlice)) {
      continue;
    }

    // Skip centrifugation RCF ("3000 × g" / "12000 x g")
    if (rawUnit === "g" && /[×x]\s*$/i.test(beforeSlice)) {
      continue;
    }

    // Skip proton NMR labels if spaced ("1 h NMR")
    if (rawUnit === "h" && /^\s*NMR\b/i.test(afterSlice)) {
      continue;
    }

    // Skip manuscript structural references like "Table 1 M" or "Compound 2 L"
    if (
      (rawUnit === "L" || rawUnit === "M") &&
      /\b(?:Fig\.?|Figure|Table|Scheme|Entry|Compound|Eq\.?|Section)\s*$/i.test(beforeSlice)
    ) {
      continue;
    }

    const numericValue = parseMatchedNumber(rawNum);
    if (!Number.isFinite(numericValue)) {
      continue;
    }

    const engineUnit = mapRawUnitForNormalizer(rawUnit);
    try {
      const unitDef = resolveUnitDefinition(engineUnit);
      if (COHERENT_SI_CANONICAL_SYMBOLS.has(unitDef.canonicalSymbol)) {
        continue;
      }

      const normalized = normalizeToCoherentSi(numericValue, engineUnit);
      const dedupKey = `${normalized.inputValue}::${normalized.canonicalUnit}`;
      if (seenKey.has(dedupKey)) {
        continue;
      }
      seenKey.add(dedupKey);

      const coherentSiUnit = resolveCoherentSiDisplayUnit(
        normalized.dimension,
        normalized.siUnitExpression,
      );

      detected.push({
        rawSnippet,
        inputValue: normalized.inputValue,
        rawUnit,
        canonicalUnit: normalized.canonicalUnit,
        domain: unitDef.domain,
        siValue: normalized.siValue,
        formattedSiValue: formatScientificValue(normalized.siValue),
        coherentSiUnit,
        siBaseExpression: normalized.siUnitExpression,
        dimension: normalized.dimension,
        dimensionAlgebraic: formatDimensionVector(normalized.dimension, false),
      });
    } catch {
      // Unrecognized or malformed unit expression is safely ignored
    }
  }

  return detected;
}

/**
 * Maps `CitationContextEntry` into the 5 inspector rhetorical intents:
 * `background`, `methodology`, `support`, `contrast`, and `extension`.
 */
export function mapCitationToRhetoricalIntent(
  entry: Pick<CitationContextEntry, "sentence" | "intent" | "polarity">,
): InspectorRhetoricalIntent {
  if (
    EXTENSION_DISCOURSE_CUE_RE.test(entry.sentence) &&
    entry.intent !== "contrast_limitation" &&
    entry.polarity !== "negative"
  ) {
    return "extension";
  }

  switch (entry.intent) {
    case "corroboration":
      return "support";
    case "contrast_limitation":
      return "contrast";
    case "methodology":
      return "methodology";
    case "background":
    default:
      return "background";
  }
}

/**
 * Detects whether a PDF page contains genuine experimental procedure prose and
 * evaluates its 12-point experimental reproducibility rubric score.
 */
export function inspectPageExperimentalReproducibility(
  plainPageText: string,
): PageExperimentalReproInspection {
  const trimmed = plainPageText?.trim() ?? "";
  if (!trimmed) {
    return {
      detected: false,
      experimentalParagraphCount: 0,
      report: null,
      corpusSummary: null,
      triggerSnippet: "",
    };
  }

  const rawParagraphs = trimmed
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const pageHasExpHeading = EXPERIMENTAL_HEADING_RE.test(trimmed);
  const expParagraphs: string[] = [];

  for (const para of rawParagraphs) {
    const rep = scoreExperimentalReproducibility(para);
    const hasProcCue = EXPERIMENTAL_PROSE_CUE_RE.test(para);
    const hasLocalHeading = EXPERIMENTAL_HEADING_RE.test(para);
    if (
      (hasProcCue && rep.earnedPoints >= 2) ||
      ((hasLocalHeading || pageHasExpHeading) && hasProcCue && rep.earnedPoints >= 1) ||
      rep.earnedPoints >= 4
    ) {
      expParagraphs.push(para);
    }
  }

  if (expParagraphs.length === 0) {
    const fullPageRep = scoreExperimentalReproducibility(trimmed);
    const fullHasProcCue = EXPERIMENTAL_PROSE_CUE_RE.test(trimmed);
    if (
      (fullHasProcCue && fullPageRep.earnedPoints >= 3) ||
      (pageHasExpHeading && fullHasProcCue && fullPageRep.earnedPoints >= 2) ||
      fullPageRep.earnedPoints >= 5
    ) {
      expParagraphs.push(trimmed);
    }
  }

  if (expParagraphs.length === 0) {
    return {
      detected: false,
      experimentalParagraphCount: 0,
      report: null,
      corpusSummary: null,
      triggerSnippet: "",
    };
  }

  if (expParagraphs.length === 1) {
    const single = expParagraphs[0]!;
    const report = scoreExperimentalReproducibility(single);
    const corpusSummary = scoreExperimentalCorpusReproducibility([single]);
    return {
      detected: true,
      experimentalParagraphCount: 1,
      report,
      corpusSummary,
      triggerSnippet: single.slice(0, 72).trim(),
    };
  }

  // If multiple blocks on the same page contain at most one molar_scale mention,
  // merge them as a single procedure split across PDF layout paragraphs.
  const blocksWithMolarScale = expParagraphs.filter((p) =>
    scoreExperimentalReproducibility(p).presentItems.includes("molar_scale"),
  ).length;

  if (blocksWithMolarScale <= 1) {
    const merged = expParagraphs.join(" ");
    const report = scoreExperimentalReproducibility(merged);
    const corpusSummary = scoreExperimentalCorpusReproducibility([merged]);
    return {
      detected: true,
      experimentalParagraphCount: 1,
      report,
      corpusSummary,
      triggerSnippet: expParagraphs[0]!.slice(0, 72).trim(),
    };
  }

  const corpusSummary = scoreExperimentalCorpusReproducibility(expParagraphs);
  let bestIdx = 0;
  for (let i = 1; i < corpusSummary.reports.length; i += 1) {
    if (corpusSummary.reports[i]!.score > corpusSummary.reports[bestIdx]!.score) {
      bestIdx = i;
    }
  }

  return {
    detected: true,
    experimentalParagraphCount: expParagraphs.length,
    report: corpusSummary.reports[bestIdx] ?? null,
    corpusSummary,
    triggerSnippet: expParagraphs[bestIdx]!.slice(0, 72).trim(),
  };
}

/**
 * Deterministically runs all 5 scientific intelligence extractors on a single PDF page's text.
 */
export function inspectPageScientificIntelligence(
  plainPageText: string,
  pageNumber: number,
): PageScientificIntelligenceResult {
  const safeText = typeof plainPageText === "string" ? plainPageText : "";

  // 1. Mod-10 Verified CAS Registry Numbers
  const casReport = extractVerifiedCasNumbers(safeText);
  const casGroupMap = new Map<
    string,
    {
      rawSnippet: string;
      occurrences: number;
      checkDigit: number;
      weightedSum: number;
      hasCasContext: boolean;
      contextPreview: string;
    }
  >();

  for (const m of casReport.verifiedMatches) {
    const existing = casGroupMap.get(m.cas);
    if (existing) {
      existing.occurrences += 1;
      existing.hasCasContext = existing.hasCasContext || m.hasCasContext;
    } else {
      const ctxStart = Math.max(0, m.startIndex - 24);
      const ctxEnd = Math.min(safeText.length, m.endIndex + 24);
      const preview = safeText.slice(ctxStart, ctxEnd).replace(/\s+/g, " ").trim();
      casGroupMap.set(m.cas, {
        rawSnippet: m.raw,
        occurrences: 1,
        checkDigit: m.checkDigit,
        weightedSum: m.weightedSum,
        hasCasContext: m.hasCasContext,
        contextPreview: preview,
      });
    }
  }

  const verifiedCasItems: VerifiedPageCasItem[] = Array.from(casGroupMap.entries()).map(
    ([cas, info]) => ({
      cas,
      ...info,
    }),
  );

  const rejectedCasItems: RejectedPageCasItem[] = [];
  const seenRejected = new Set<string>();
  for (const cand of casReport.rejectedCandidates) {
    if (!cand.hasCasContext && cand.reason !== "checksum_mismatch") {
      continue;
    }
    if (seenRejected.has(cand.normalized)) {
      continue;
    }
    seenRejected.add(cand.normalized);
    rejectedCasItems.push({
      normalized: cand.normalized,
      rawSnippet: cand.raw,
      reason: cand.reason,
      expectedCheckDigit: cand.expectedCheckDigit,
      actualCheckDigit: cand.actualCheckDigit,
      hasCasContext: cand.hasCasContext,
    });
  }

  // 2. Schwartz-Hearst Acronym Definitions
  const acronymResult = extractAcronymDefinitions([{ pageNumber, text: safeText }]);
  const acronymItems: PageAcronymItem[] = acronymResult.entries.map(
    (entry: AcronymGlossaryEntry) => ({
      acronym: entry.acronym,
      longForm: entry.longForm,
      provenance: entry.provenance,
      formattedEntry: entry.formattedEntry,
      pattern: entry.firstPattern,
      hasConflict: entry.hasConflict,
      conflictingLongForms: entry.conflictingLongForms,
      highlightSnippet: entry.occurrences[0]?.matchedText ?? entry.longForm,
    }),
  );

  // 3. Non-SI Physical Quantities Normalized to Coherent SI Units
  const nonSiQuantities = extractNonSiQuantitiesFromText(safeText);

  // 4. In-Text Citation Sentences Classified by Rhetorical Intent
  const citationReport = classifyCitationContexts(safeText);
  const citationIntentCounts: Record<InspectorRhetoricalIntent, number> = {
    background: 0,
    methodology: 0,
    support: 0,
    contrast: 0,
    extension: 0,
  };

  const citationItems: InspectorCitationItem[] = citationReport.contexts.map((ctx) => {
    const rhetoricalIntent = mapCitationToRhetoricalIntent(ctx);
    citationIntentCounts[rhetoricalIntent] += 1;
    return {
      sentenceIndex: ctx.sentenceIndex,
      sentence: ctx.sentence,
      rhetoricalIntent,
      engineIntent: ctx.intent,
      polarity: ctx.polarity,
      confidence: ctx.confidence,
      citationKeys: ctx.citationKeys,
      markerLabels: ctx.markers.map((m) => m.raw),
      matchedCues: ctx.matchedCues,
    };
  });

  // 5. Page Experimental Reproducibility Quick Badge (when experimental prose is detected)
  const experimentalRepro = inspectPageExperimentalReproducibility(safeText);

  return {
    pageNumber,
    verifiedCasItems,
    rejectedCasItems,
    casReport,
    acronymItems,
    acronymResult,
    nonSiQuantities,
    citationItems,
    citationIntentCounts,
    citationReport,
    experimentalRepro,
  };
}

function buildReproducibilitySegmentsSvg(
  report: ExperimentalReproducibilityReport,
  barFill: string,
): string {
  const segments = report.rubric
    .map((item, index) => {
      const x = 4 + index * 19.5;
      const fill = item.present ? barFill : "#e2e8f0";
      return `<rect x="${x.toFixed(1)}" y="4" width="16.5" height="10" rx="3" fill="${fill}" />`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="18" viewBox="0 0 240 18">${segments}</svg>`;
}

const CARD_SECTION_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "10px",
  padding: "12px",
  borderRadius: "14px",
  border: "1px solid rgba(37,99,235,0.16)",
  background:
    "linear-gradient(180deg, rgba(240,247,255,0.92) 0%, rgba(255,255,255,0.97) 100%)",
  boxShadow:
    "0 6px 20px rgba(15, 32, 64, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
  color: "#16202c",
  fontFamily: '"Segoe UI Variable", "Microsoft YaHei UI", "Segoe UI", sans-serif',
  fontSize: "12.5px",
  lineHeight: 1.5,
};

const SUB_CARD_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  padding: "10px 12px",
  borderRadius: "10px",
  border: "1px solid rgba(37,99,235,0.16)",
  background: "rgba(255, 255, 255, 0.92)",
};

const PILL_BTN_BASE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  minHeight: "25px",
  padding: "2px 9px",
  borderRadius: "999px",
  border: "1px solid rgba(37,99,235,0.22)",
  background: "rgba(255, 255, 255, 0.92)",
  color: "#1e3a8a",
  fontSize: "11.5px",
  fontWeight: 600,
  cursor: "pointer",
};

const INPUT_STYLE: CSSProperties = {
  height: "28px",
  padding: "2px 9px",
  borderRadius: "7px",
  border: "1px solid rgba(37,99,235,0.24)",
  background: "#ffffff",
  color: "#16202c",
  fontSize: "12px",
};

export function PdfPageScientificInspector({
  pageNumber,
  plainPageText,
  onHighlightSnippet,
  paperTitle,
  defaultCollapsed = false,
  className,
}: PdfPageScientificInspectorProps) {
  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [activePreset, setActivePreset] = useState<SamplePresetId>("live");
  const [searchFilter, setSearchFilter] = useState<string>("");
  const [intentFilter, setIntentFilter] = useState<InspectorRhetoricalIntent | "all">("all");
  const [showReproDetails, setShowReproDetails] = useState<boolean>(false);
  const [showQuickLabTools, setShowQuickLabTools] = useState<boolean>(false);
  const [quickCasInput, setQuickCasInput] = useState<string>("68-12-2");
  const [quickValueInput, setQuickValueInput] = useState<string>("18.5");
  const [quickUnitInput, setQuickUnitInput] = useState<string>("kcal/mol");
  const [lastHighlightedSnippet, setLastHighlightedSnippet] = useState<string>("");

  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );

  const scrubText = useCallback(
    (raw: string): string => (blindReview.enabled ? anonymizeText(raw) : raw),
    [blindReview],
  );

  // Automatically return to live PDF page text whenever pageNumber or plainPageText changes
  useEffect(() => {
    setActivePreset("live");
    setLastHighlightedSnippet("");
  }, [pageNumber, plainPageText]);

  const effectiveText =
    activePreset === "live" ? plainPageText : SAMPLE_PRESETS[activePreset].text;

  const intel = useMemo(
    () => inspectPageScientificIntelligence(effectiveText, pageNumber),
    [effectiveText, pageNumber],
  );

  const normalizedFilter = searchFilter.trim().toLowerCase();

  const filteredCasItems = useMemo(() => {
    if (!normalizedFilter) return intel.verifiedCasItems;
    return intel.verifiedCasItems.filter(
      (item) =>
        item.cas.toLowerCase().includes(normalizedFilter) ||
        item.contextPreview.toLowerCase().includes(normalizedFilter),
    );
  }, [intel.verifiedCasItems, normalizedFilter]);

  const filteredAcronyms = useMemo(() => {
    if (!normalizedFilter) return intel.acronymItems;
    return intel.acronymItems.filter(
      (item) =>
        item.acronym.toLowerCase().includes(normalizedFilter) ||
        item.longForm.toLowerCase().includes(normalizedFilter),
    );
  }, [intel.acronymItems, normalizedFilter]);

  const filteredQuantities = useMemo(() => {
    if (!normalizedFilter) return intel.nonSiQuantities;
    return intel.nonSiQuantities.filter(
      (q) =>
        q.rawSnippet.toLowerCase().includes(normalizedFilter) ||
        q.coherentSiUnit.toLowerCase().includes(normalizedFilter) ||
        q.siBaseExpression.toLowerCase().includes(normalizedFilter),
    );
  }, [intel.nonSiQuantities, normalizedFilter]);

  const filteredCitations = useMemo(() => {
    return intel.citationItems.filter((item) => {
      if (intentFilter !== "all" && item.rhetoricalIntent !== intentFilter) {
        return false;
      }
      if (!normalizedFilter) {
        return true;
      }
      return (
        item.sentence.toLowerCase().includes(normalizedFilter) ||
        item.rhetoricalIntent.toLowerCase().includes(normalizedFilter) ||
        item.citationKeys.some((k) => k.toLowerCase().includes(normalizedFilter))
      );
    });
  }, [intel.citationItems, intentFilter, normalizedFilter]);

  const quickCasValidation = useMemo<CasValidationResult>(
    () => validateCasNumber(quickCasInput.trim()),
    [quickCasInput],
  );

  const quickSiPreview = useMemo(() => {
    const val = Number(quickValueInput);
    if (!Number.isFinite(val) || !quickUnitInput.trim()) {
      return null;
    }
    try {
      const res = normalizeToCoherentSi(val, mapRawUnitForNormalizer(quickUnitInput));
      const derived = resolveCoherentSiDisplayUnit(res.dimension, res.siUnitExpression);
      return {
        ...res,
        coherentSiUnit: derived,
        formattedSi: formatScientificValue(res.siValue),
        algebraic: formatDimensionVector(res.dimension, false),
      };
    } catch {
      return null;
    }
  }, [quickUnitInput, quickValueInput]);

  const handleHighlight = useCallback(
    (snippet: string) => {
      const cleaned = snippet.trim();
      if (!cleaned) {
        return;
      }
      setLastHighlightedSnippet(cleaned);
      onHighlightSnippet?.(cleaned);
    },
    [onHighlightSnippet],
  );

  const totalFindings =
    intel.verifiedCasItems.length +
    intel.acronymItems.length +
    intel.nonSiQuantities.length +
    intel.citationItems.length +
    (intel.experimentalRepro.detected ? 1 : 0);

  const reproReport = intel.experimentalRepro.report;
  const reproMeta = reproReport ? REPRO_GRADE_META[reproReport.grade] : null;
  const reproSvgDataUri = useMemo(() => {
    if (!reproReport || !reproMeta) {
      return null;
    }
    const svg = buildReproducibilitySegmentsSvg(reproReport, reproMeta.barFill);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }, [reproMeta, reproReport]);

  return (
    <section
      className={
        className
          ? `pdf-scientific-inspector ${className}`
          : "pdf-scientific-inspector"
      }
      data-testid="pdf-page-scientific-inspector"
      aria-label={`第 ${pageNumber} 页科学情报检视器`}
      style={CARD_SECTION_STYLE}
    >
      {/* Collapsible Liquid Glass Header */}
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "7px" }}>
          <strong style={{ fontSize: "13.5px", color: "#0f2942" }}>
            本页科学情报检视器
          </strong>
          <span
            data-testid="inspector-page-badge"
            style={{
              display: "inline-flex",
              alignItems: "center",
              height: "22px",
              padding: "0 8px",
              borderRadius: "999px",
              border: "1px solid rgba(37,99,235,0.28)",
              background: "#e6f0ff",
              color: "#0b4daa",
              fontSize: "11px",
              fontWeight: 700,
            }}
          >
            第 {pageNumber} 页
          </span>
          {paperTitle && (
            <span
              data-testid="inspector-paper-title"
              style={{
                maxWidth: "220px",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                color: "#475569",
                fontSize: "11.5px",
              }}
              title={scrubText(paperTitle)}
            >
              {scrubText(paperTitle)}
            </span>
          )}
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              height: "22px",
              padding: "0 8px",
              borderRadius: "999px",
              background: "rgba(241, 245, 249, 0.92)",
              border: "1px solid rgba(148, 163, 184, 0.35)",
              color: "#334155",
              fontSize: "11px",
              fontWeight: 600,
            }}
          >
            CAS {intel.verifiedCasItems.length} · 缩略语 {intel.acronymItems.length} · SI 量纲{" "}
            {intel.nonSiQuantities.length} · 引文 {intel.citationItems.length}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <button
            type="button"
            data-testid="inspector-toggle-lab-tools-btn"
            style={{
              ...PILL_BTN_BASE,
              background: showQuickLabTools ? "#1769e0" : "rgba(255,255,255,0.92)",
              color: showQuickLabTools ? "#ffffff" : "#1e3a8a",
            }}
            onClick={() => setShowQuickLabTools((prev) => !prev)}
          >
            {showQuickLabTools ? "收起校验工具" : "CAS/SI 速算器"}
          </button>
          <button
            type="button"
            data-testid="inspector-collapse-btn"
            aria-expanded={!collapsed}
            style={PILL_BTN_BASE}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            {collapsed ? "展开检视面板" : "收起检视面板"}
          </button>
        </div>
      </header>

      {!collapsed && (
        <>
          {/* Sample Presets & Human-Friendly Filter Controls */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              padding: "8px 10px",
              borderRadius: "10px",
              border: "1px solid rgba(37,99,235,0.14)",
              background: "rgba(248, 251, 255, 0.9)",
            }}
          >
            <div
              role="group"
              aria-label="科学文本示例预设"
              style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }}
            >
              <span style={{ fontSize: "11px", color: "#475569", fontWeight: 600 }}>
                数据源：
              </span>
              <button
                type="button"
                data-testid="inspector-preset-live"
                style={{
                  ...PILL_BTN_BASE,
                  background: activePreset === "live" ? "#1769e0" : "#ffffff",
                  color: activePreset === "live" ? "#ffffff" : "#1e3a8a",
                }}
                onClick={() => setActivePreset("live")}
              >
                当前 PDF 页
              </button>
              <button
                type="button"
                data-testid="inspector-preset-catalysis"
                style={{
                  ...PILL_BTN_BASE,
                  background: activePreset === "catalysis-exp" ? "#1769e0" : "#ffffff",
                  color: activePreset === "catalysis-exp" ? "#ffffff" : "#1e3a8a",
                }}
                onClick={() => setActivePreset("catalysis-exp")}
              >
                {SAMPLE_PRESETS["catalysis-exp"].label}
              </button>
              <button
                type="button"
                data-testid="inspector-preset-electro"
                style={{
                  ...PILL_BTN_BASE,
                  background: activePreset === "electro-dft" ? "#1769e0" : "#ffffff",
                  color: activePreset === "electro-dft" ? "#ffffff" : "#1e3a8a",
                }}
                onClick={() => setActivePreset("electro-dft")}
              >
                {SAMPLE_PRESETS["electro-dft"].label}
              </button>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }}>
              <label
                htmlFor={`pdf-sci-filter-${pageNumber}`}
                style={{ fontSize: "11px", color: "#475569", fontWeight: 600 }}
              >
                检索过滤
              </label>
              <input
                id={`pdf-sci-filter-${pageNumber}`}
                type="search"
                data-testid="inspector-search-input"
                placeholder="筛选 CAS / 缩略语 / 单位 / 引文…"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                style={{ ...INPUT_STYLE, minWidth: "185px" }}
              />
            </div>
          </div>

          {/* Optional Interactive Quick CAS Mod-10 & Coherent SI Normalizer */}
          {showQuickLabTools && (
            <div
              data-testid="inspector-quick-lab-tools"
              style={{
                ...SUB_CARD_STYLE,
                background: "rgba(239, 246, 255, 0.65)",
              }}
            >
              <div style={{ fontWeight: 700, fontSize: "12px", color: "#0b4daa" }}>
                交互式 CAS Mod-10 校验与 SI 量纲即时换算
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <label
                    htmlFor={`quick-cas-${pageNumber}`}
                    style={{ fontSize: "11.5px", color: "#334155" }}
                  >
                    CAS 号
                  </label>
                  <input
                    id={`quick-cas-${pageNumber}`}
                    type="text"
                    data-testid="inspector-quick-cas-input"
                    value={quickCasInput}
                    onChange={(e) => setQuickCasInput(e.target.value)}
                    style={{ ...INPUT_STYLE, width: "116px" }}
                  />
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 600,
                      color: quickCasValidation.valid ? "#047857" : "#b91c1c",
                    }}
                  >
                    {quickCasValidation.valid
                      ? `✓ Mod-10 通过 (Σ=${quickCasValidation.weightedSum})`
                      : `✕ ${
                          quickCasValidation.reason
                            ? CAS_REJECTION_LABELS[quickCasValidation.reason]
                            : "无效"
                        }`}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <label
                    htmlFor={`quick-val-${pageNumber}`}
                    style={{ fontSize: "11.5px", color: "#334155" }}
                  >
                    物理量
                  </label>
                  <input
                    id={`quick-val-${pageNumber}`}
                    type="number"
                    step="any"
                    data-testid="inspector-quick-unit-value"
                    value={quickValueInput}
                    onChange={(e) => setQuickValueInput(e.target.value)}
                    style={{ ...INPUT_STYLE, width: "82px" }}
                  />
                  <select
                    aria-label="选择待归一化物理单位"
                    data-testid="inspector-quick-unit-select"
                    value={quickUnitInput}
                    onChange={(e) => setQuickUnitInput(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    {QUICK_UNIT_OPTIONS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                  {quickSiPreview && (
                    <span style={{ fontSize: "11.5px", fontWeight: 600, color: "#0b4daa" }}>
                      = {quickSiPreview.formattedSi} {quickSiPreview.coherentSiUnit} [
                      {quickSiPreview.algebraic}]
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {lastHighlightedSnippet && (
            <div
              role="status"
              aria-live="polite"
              data-testid="inspector-highlight-status"
              style={{
                padding: "5px 10px",
                borderRadius: "8px",
                background: "#e6f0ff",
                border: "1px solid rgba(37,99,235,0.25)",
                color: "#0b4daa",
                fontSize: "11.5px",
                fontWeight: 600,
              }}
            >
              已在 PDF 正文定位高亮：{scrubText(lastHighlightedSnippet)}
            </div>
          )}

          {/* (5) Page Experimental Reproducibility Quick Badge (ONLY when experimental prose is detected) */}
          {intel.experimentalRepro.detected && reproReport && reproMeta && (
            <div
              data-testid="inspector-repro-badge-card"
              style={{
                ...SUB_CARD_STYLE,
                background: reproMeta.bg,
                border: `1px solid ${reproMeta.border}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <span
                    data-testid="inspector-repro-quick-badge"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "3px 10px",
                      borderRadius: "999px",
                      background: "#ffffff",
                      border: `1px solid ${reproMeta.border}`,
                      color: reproMeta.ink,
                      fontSize: "12px",
                      fontWeight: 700,
                    }}
                  >
                    实验可重复性 {reproReport.score}/100 ({reproReport.earnedPoints}/
                    {reproReport.maxPoints}) · {reproMeta.zh}
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 600,
                      color: reproMeta.ink,
                    }}
                  >
                    产率基准: {reproReport.yieldBasis}
                  </span>
                  {reproSvgDataUri && (
                    <img
                      alt={`实验可重复性 12 项核查进度 ${reproReport.earnedPoints}/${reproReport.maxPoints}`}
                      src={reproSvgDataUri}
                      style={{ height: "16px", width: "180px", display: "inline-block" }}
                    />
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  {intel.experimentalRepro.triggerSnippet && (
                    <button
                      type="button"
                      data-testid="inspector-repro-highlight-btn"
                      style={PILL_BTN_BASE}
                      onClick={() =>
                        handleHighlight(intel.experimentalRepro.triggerSnippet)
                      }
                    >
                      定位实验段落
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="inspector-repro-toggle-rubric-btn"
                    style={PILL_BTN_BASE}
                    onClick={() => setShowReproDetails((prev) => !prev)}
                  >
                    {showReproDetails ? "收起 12 项细则" : "查看 12 项细则"}
                  </button>
                </div>
              </div>

              {reproReport.missingItemLabels.length > 0 && (
                <div
                  data-testid="inspector-repro-missing-summary"
                  style={{ fontSize: "11.5px", color: reproMeta.ink }}
                >
                  待补充要素（{reproReport.missingItems.length} 项）：
                  {reproReport.missingItemLabels.slice(0, 4).join(" · ")}
                  {reproReport.missingItemLabels.length > 4
                    ? ` 等 ${reproReport.missingItemLabels.length} 项`
                    : ""}
                </div>
              )}

              {showReproDetails && (
                <div
                  data-testid="inspector-repro-rubric-grid"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: "6px",
                    paddingTop: "4px",
                  }}
                >
                  {reproReport.rubric.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        padding: "5px 8px",
                        borderRadius: "7px",
                        background: "rgba(255,255,255,0.88)",
                        border: "1px solid rgba(148,163,184,0.28)",
                        fontSize: "11px",
                        color: item.present ? "#065f46" : "#7f1d1d",
                      }}
                    >
                      <strong>{item.present ? "✓ " : "✕ "}</strong>
                      <span>{item.label}</span>
                      {item.evidence && (
                        <span style={{ color: "#475569" }}>
                          {" "}
                          ({scrubText(item.evidence)})
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!effectiveText.trim() ? (
            <div
              data-testid="inspector-empty-page"
              style={{
                padding: "18px 14px",
                borderRadius: "10px",
                border: "1px dashed rgba(37,99,235,0.24)",
                background: "rgba(255,255,255,0.75)",
                textAlign: "center",
                color: "#475569",
              }}
            >
              <strong style={{ display: "block", color: "#0f2942", marginBottom: "4px" }}>
                第 {pageNumber} 页暂无可检视的纯文本内容
              </strong>
              <span style={{ fontSize: "11.5px" }}>
                翻至包含实验步骤、化学物质、物理单位或参考文献引用的 PDF 页面，或点击上方示例预设即可自动提取科学情报（共检出{" "}
                {totalFindings} 项）。
              </span>
            </div>
          ) : (
            <>
              {/* (1) Mod-10 Verified CAS Registry Numbers */}
              <div style={SUB_CARD_STYLE} data-testid="inspector-cas-section">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "6px",
                  }}
                >
                  <strong style={{ fontSize: "12.5px", color: "#0f2942" }}>
                    1. Mod-10 校验 CAS 登记号（点击在 PDF 中高亮）
                  </strong>
                  <span style={{ fontSize: "11px", color: "#5b6778" }}>
                    通过校验 {filteredCasItems.length} 项
                    {intel.rejectedCasItems.length > 0
                      ? ` · 疑似校验异常 ${intel.rejectedCasItems.length} 项`
                      : ""}
                  </span>
                </div>

                {filteredCasItems.length === 0 ? (
                  <div style={{ fontSize: "11.5px", color: "#64748b" }}>
                    本页未检出通过 Mod-10 校验的 CAS 登记号。
                  </div>
                ) : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "7px" }}>
                    {filteredCasItems.map((item) => (
                      <button
                        key={item.cas}
                        type="button"
                        data-testid={`inspector-cas-chip-${item.cas}`}
                        title={`点击在 PDF 高亮 ${item.cas} · 上下文: ${scrubText(item.contextPreview)}`}
                        onClick={() => handleHighlight(item.rawSnippet)}
                        style={{
                          ...PILL_BTN_BASE,
                          background: "rgba(239, 246, 255, 0.95)",
                          border: "1px solid rgba(37, 99, 235, 0.34)",
                          color: "#0b4daa",
                        }}
                      >
                        <span style={{ fontWeight: 700 }}>{item.cas}</span>
                        <span style={{ fontSize: "10.5px", color: "#047857" }}>
                          ✓ Mod-10 (Σ={item.weightedSum})
                        </span>
                        {item.occurrences > 1 && (
                          <span style={{ fontSize: "10.5px", color: "#475569" }}>
                            ×{item.occurrences}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {intel.rejectedCasItems.length > 0 && (
                  <div
                    data-testid="inspector-cas-rejected-list"
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "6px",
                      paddingTop: "2px",
                    }}
                  >
                    {intel.rejectedCasItems.map((rej) => (
                      <button
                        key={rej.normalized}
                        type="button"
                        data-testid={`inspector-cas-rejected-${rej.normalized}`}
                        onClick={() => handleHighlight(rej.rawSnippet)}
                        style={{
                          ...PILL_BTN_BASE,
                          background: "rgba(254, 242, 242, 0.95)",
                          border: "1px solid rgba(220, 38, 38, 0.32)",
                          color: "#b91c1c",
                        }}
                      >
                        <span>⚠ {rej.normalized}</span>
                        <span style={{ fontSize: "10.5px" }}>
                          {CAS_REJECTION_LABELS[rej.reason]}
                          {rej.expectedCheckDigit !== null
                            ? ` (期望末位 ${rej.expectedCheckDigit})`
                            : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* (2) Schwartz-Hearst Acronym Definitions */}
              <div style={SUB_CARD_STYLE} data-testid="inspector-acronyms-section">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "6px",
                  }}
                >
                  <strong style={{ fontSize: "12.5px", color: "#0f2942" }}>
                    2. Schwartz-Hearst 学术缩略语对齐释义
                  </strong>
                  <span style={{ fontSize: "11px", color: "#5b6778" }}>
                    本页定义 {filteredAcronyms.length} 项
                  </span>
                </div>

                {filteredAcronyms.length === 0 ? (
                  <div style={{ fontSize: "11.5px", color: "#64748b" }}>
                    本页未检出括号对齐的首次缩略语全称定义。
                  </div>
                ) : (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      gap: "7px",
                    }}
                  >
                    {filteredAcronyms.map((item) => (
                      <button
                        key={item.acronym}
                        type="button"
                        data-testid={`inspector-acronym-item-${item.acronym}`}
                        onClick={() => handleHighlight(item.highlightSnippet)}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "flex-start",
                          gap: "2px",
                          padding: "7px 10px",
                          borderRadius: "8px",
                          border: item.hasConflict
                            ? "1px solid rgba(217, 119, 6, 0.42)"
                            : "1px solid rgba(37, 99, 235, 0.20)",
                          background: item.hasConflict
                            ? "rgba(255, 251, 235, 0.9)"
                            : "rgba(248, 251, 255, 0.95)",
                          textAlign: "left",
                          cursor: "pointer",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                            width: "100%",
                          }}
                        >
                          <strong style={{ color: "#0b4daa", fontSize: "12px" }}>
                            {scrubText(item.acronym)}
                          </strong>
                          <span style={{ fontSize: "10.5px", color: "#64748b" }}>
                            {item.provenance}
                          </span>
                          {item.hasConflict && (
                            <span
                              style={{
                                fontSize: "10.5px",
                                color: "#b45309",
                                fontWeight: 700,
                              }}
                            >
                              定义冲突
                            </span>
                          )}
                        </div>
                        <span style={{ fontSize: "11.5px", color: "#1e293b" }}>
                          {scrubText(item.longForm)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* (3) Non-SI Physical Quantities Normalized to Coherent SI Units */}
              <div style={SUB_CARD_STYLE} data-testid="inspector-quantities-section">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "6px",
                  }}
                >
                  <strong style={{ fontSize: "12.5px", color: "#0f2942" }}>
                    3. 非 SI 物理量检测与相干 SI 量纲归一化
                  </strong>
                  <span style={{ fontSize: "11px", color: "#5b6778" }}>
                    归一化物理量 {filteredQuantities.length} 项
                  </span>
                </div>

                {filteredQuantities.length === 0 ? (
                  <div style={{ fontSize: "11.5px", color: "#64748b" }}>
                    本页未检出需转换的非相干 SI 物理量。
                  </div>
                ) : (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
                      gap: "7px",
                    }}
                  >
                    {filteredQuantities.map((q, idx) => (
                      <button
                        key={`${q.rawSnippet}-${idx}`}
                        type="button"
                        data-testid={`inspector-quantity-item-${idx}`}
                        onClick={() => handleHighlight(q.rawSnippet)}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "flex-start",
                          gap: "3px",
                          padding: "7px 10px",
                          borderRadius: "8px",
                          border: "1px solid rgba(37, 99, 235, 0.18)",
                          background: "rgba(248, 251, 255, 0.94)",
                          textAlign: "left",
                          cursor: "pointer",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            gap: "5px",
                            fontSize: "12px",
                          }}
                        >
                          <span style={{ color: "#334155", fontWeight: 600 }}>
                            {q.rawSnippet}
                          </span>
                          <span style={{ color: "#64748b" }}>→</span>
                          <strong style={{ color: "#0b4daa" }}>
                            {q.formattedSiValue} {q.coherentSiUnit}
                          </strong>
                        </div>
                        <span style={{ fontSize: "10.5px", color: "#64748b" }}>
                          SI 基向量: {q.siBaseExpression} · [{q.dimensionAlgebraic}]
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* (4) In-Text Citation Sentences Classified by Rhetorical Intent */}
              <div style={SUB_CARD_STYLE} data-testid="inspector-citations-section">
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "6px",
                  }}
                >
                  <strong style={{ fontSize: "12.5px", color: "#0f2942" }}>
                    4. 正文引文修辞意图分类
                  </strong>
                  <div
                    role="group"
                    aria-label="按引文修辞意图筛选"
                    style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}
                  >
                    <button
                      type="button"
                      data-testid="inspector-intent-filter-all"
                      onClick={() => setIntentFilter("all")}
                      style={{
                        ...PILL_BTN_BASE,
                        minHeight: "22px",
                        padding: "1px 8px",
                        fontSize: "11px",
                        background: intentFilter === "all" ? "#1769e0" : "#ffffff",
                        color: intentFilter === "all" ? "#ffffff" : "#334155",
                      }}
                    >
                      全部 ({intel.citationItems.length})
                    </button>
                    {(
                      [
                        "background",
                        "methodology",
                        "support",
                        "contrast",
                        "extension",
                      ] as const
                    ).map((intentKey) => {
                      const meta = RHETORICAL_INTENT_META[intentKey];
                      const count = intel.citationIntentCounts[intentKey];
                      const active = intentFilter === intentKey;
                      return (
                        <button
                          key={intentKey}
                          type="button"
                          data-testid={`inspector-intent-filter-${intentKey}`}
                          onClick={() => setIntentFilter(intentKey)}
                          style={{
                            ...PILL_BTN_BASE,
                            minHeight: "22px",
                            padding: "1px 8px",
                            fontSize: "11px",
                            background: active ? meta.ink : meta.bg,
                            border: `1px solid ${meta.border}`,
                            color: active ? "#ffffff" : meta.ink,
                          }}
                        >
                          {meta.zh} {meta.en} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>

                {filteredCitations.length === 0 ? (
                  <div style={{ fontSize: "11.5px", color: "#64748b" }}>
                    本页当前筛选条件下未检出带文献标号的引用句。
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
                    {filteredCitations.map((cit) => {
                      const meta = RHETORICAL_INTENT_META[cit.rhetoricalIntent];
                      return (
                        <button
                          key={`${cit.sentenceIndex}-${cit.markerLabels.join(",")}`}
                          type="button"
                          data-testid={`inspector-citation-item-${cit.sentenceIndex}`}
                          data-intent={cit.rhetoricalIntent}
                          onClick={() => handleHighlight(cit.sentence)}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-start",
                            gap: "4px",
                            padding: "8px 10px",
                            borderRadius: "8px",
                            border: `1px solid ${meta.border}`,
                            background: "rgba(255, 255, 255, 0.96)",
                            textAlign: "left",
                            cursor: "pointer",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              alignItems: "center",
                              gap: "6px",
                            }}
                          >
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                padding: "1px 8px",
                                borderRadius: "999px",
                                background: meta.bg,
                                border: `1px solid ${meta.border}`,
                                color: meta.ink,
                                fontSize: "11px",
                                fontWeight: 700,
                              }}
                            >
                              {meta.zh} · {cit.rhetoricalIntent}
                            </span>
                            {cit.markerLabels.map((marker, mIdx) => (
                              <span
                                key={`${marker}-${mIdx}`}
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 600,
                                  color: "#0b4daa",
                                }}
                              >
                                {scrubText(marker)}
                              </span>
                            ))}
                            <span style={{ fontSize: "10.5px", color: "#64748b" }}>
                              置信度 {Math.round(cit.confidence * 100)}%
                            </span>
                          </div>
                          <span style={{ fontSize: "12px", color: "#1e293b" }}>
                            {scrubText(cit.sentence)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

export default PdfPageScientificInspector;
