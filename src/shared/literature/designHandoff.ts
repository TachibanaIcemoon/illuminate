import type {
  DesignFactor,
  DesignPlanRequest,
  DoEMethod,
  FixedConditionItem,
} from "../unified-skills/types.js";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";

export const ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT =
  "illuminate:literature-design-handoff" as const;
export const LITERATURE_DESIGN_HANDOFF_EVENT =
  ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT;

const SESSION_STORAGE_KEY = "illuminate:pending-literature-design-handoff";
const HANDOFF_TTL_MS = 120_000;

export interface ConditionExtractionSourceInput {
  readonly sourceRef: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly paperId?: string;
  readonly pageNumber?: number;
  readonly texts: readonly string[];
}

export interface LiteratureDesignHandoffPayload {
  readonly title: string;
  readonly objectiveText: string;
  readonly requestDraft: DesignPlanRequest;
  readonly designRequest?: DesignPlanRequest;
  readonly extractedConditions: readonly ExtractedReactionConditionRow[];
  readonly sourcePaperRefs: readonly string[];
  readonly provenanceNotice: string;
  readonly createdAt: number;
}

const SOLVENT_PATTERNS: ReadonlyArray<{
  readonly canonical: string;
  readonly pattern: RegExp;
}> = [
  { canonical: "MeCN", pattern: /\b(?:MeCN|CH3CN|acetonitrile)\b|乙腈/i },
  { canonical: "H2O", pattern: /\b(?:H2O|deionized water|aqueous|water)\b|水溶液|去离子水|纯水/i },
  { canonical: "Toluene", pattern: /\btoluene\b|甲苯/i },
  { canonical: "DMF", pattern: /\b(?:DMF|N,N-dimethylformamide|dimethylformamide)\b/i },
  { canonical: "DMSO", pattern: /\b(?:DMSO|dimethyl\s+sulfoxide)\b|二甲基亚砜/i },
  { canonical: "THF", pattern: /\b(?:THF|tetrahydrofuran)\b|四氢呋喃/i },
  { canonical: "1,4-Dioxane", pattern: /\b(?:1,4-dioxane|dioxane)\b|二氧六环/i },
  { canonical: "MeOH", pattern: /\b(?:MeOH|CH3OH|methanol)\b|甲醇/i },
  { canonical: "EtOH", pattern: /\b(?:EtOH|ethanol)\b|乙醇/i },
  { canonical: "iPrOH", pattern: /\b(?:iPrOH|i-PrOH|isopropanol|2-propanol)\b|异丙醇/i },
  { canonical: "DCM", pattern: /\b(?:DCM|CH2Cl2|dichloromethane)\b|二氯甲烷/i },
  { canonical: "DCE", pattern: /\b(?:DCE|1,2-dichloroethane)\b|二氯乙烷/i },
  { canonical: "EtOAc", pattern: /\b(?:EtOAc|ethyl\s+acetate)\b|乙酸乙酯/i },
  { canonical: "DMAc", pattern: /\b(?:DMAc|dimethylacetamide)\b/i },
  { canonical: "NMP", pattern: /\bNMP\b/ },
  { canonical: "Acetone", pattern: /\bacetone\b|丙酮/i },
  { canonical: "Solvent-free", pattern: /\b(?:solvent-free|neat)\b|无溶剂/i },
];

const CATALYST_REGEXES: readonly RegExp[] = [
  /\b((?:Au|Pd|Pt|Ru|Rh|Ir|Cu|Ni|Co|Fe|Mn|Ag)(?:[-/](?:Pd|Pt|Au|Cu|Ni|Co|Fe|C|TiO2|CeO2|Al2O3|SiO2|ZrO2|MOF|g-C3N4))+)\b/,
  /\b(Pd\(OAc\)2|Pd\(PPh3\)4|PdCl2(?:\(dppf\))?|Pd2\(dba\)3|CuBr2|CuCl2|CuI|Cu\(OAc\)2|NiCl2|Ni\(cod\)2|FeCl3|RuCl3|TEMPO|TiO2|g-C3N4|CeO2)\b/,
  /\b([A-Z][a-z]?(?:\/|@)[A-Za-z0-9-]{1,12})\s*(?=\(|\bwith\b|\bcatalyst\b)/,
];

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function roundTo(num: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function pickEvidenceSentence(fullText: string, anchorHint?: string): string {
  const cleaned = cleanWhitespace(fullText);
  if (!cleaned) return "";
  const sentences = cleaned
    .split(/(?<=[.。;；])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (anchorHint) {
    const matched = sentences.find((s) =>
      s.toLowerCase().includes(anchorHint.toLowerCase()),
    );
    if (matched) {
      return matched.length > 220 ? `${matched.slice(0, 217)}...` : matched;
    }
  }
  const conditionSentence =
    sentences.find((s) =>
      /(?:°\s*C|\bmmol\b|\bmol\s*%|\byield\b|\bselectivity\b|\bhours?\b|\b\d+\s*h\b|产率|收率|转化率)/i.test(
        s,
      ),
    ) ?? sentences[0] ?? cleaned;
  return conditionSentence.length > 220
    ? `${conditionSentence.slice(0, 217)}...`
    : conditionSentence;
}

/**
 * Deterministically extracts experimental reaction parameters from grounded
 * literature texts (OA full-text XML snippets, abstracts, or local PDF pages).
 * Never fabricates values not explicitly stated in the text.
 */
export function extractReactionConditionsFromSources(
  sources: readonly ConditionExtractionSourceInput[],
): ExtractedReactionConditionRow[] {
  const rows: ExtractedReactionConditionRow[] = [];

  for (const src of sources) {
    const combined = src.texts.map(cleanWhitespace).filter(Boolean).join(" ");
    if (!combined) continue;

    // 1. Temperature
    let temperatureC: number | undefined;
    let temperatureRaw: string | undefined;
    const celsiusMatch =
      /(-?\d{1,3}(?:\.\d+)?)\s*(?:[-–~]|to)\s*(-?\d{1,3}(?:\.\d+)?)\s*(?:°\s*C|℃|deg\s*C)\b/i.exec(
        combined,
      ) ??
      /(-?\d{1,3}(?:\.\d+)?)\s*(?:°\s*C|℃|deg\s*C)\b/i.exec(combined) ??
      /\bat\s+(-?\d{1,3}(?:\.\d+)?)\s*C\b/.exec(combined);
    if (celsiusMatch) {
      const first = Number(celsiusMatch[1]);
      const second = celsiusMatch[2] !== undefined ? Number(celsiusMatch[2]) : undefined;
      if (Number.isFinite(first) && first >= -100 && first <= 1200) {
        temperatureC =
          second !== undefined && Number.isFinite(second)
            ? roundTo((first + second) / 2, 1)
            : first;
        temperatureRaw = cleanWhitespace(celsiusMatch[0]);
      }
    } else {
      const kelvinMatch = /\b(2[5-9]\d|[3-9]\d{2})\s*K\b/.exec(combined);
      if (kelvinMatch) {
        const kVal = Number(kelvinMatch[1]);
        temperatureC = roundTo(kVal - 273.15, 1);
        temperatureRaw = `${kelvinMatch[0]} (${temperatureC} °C)`;
      } else if (/\broom\s+temperature\b|\br\.t\.\b|室温/i.test(combined)) {
        temperatureC = 25;
        temperatureRaw = "r.t. (25 °C)";
      } else if (/\breflux\b|回流/i.test(combined)) {
        temperatureRaw = "reflux";
      }
    }

    // 2. Reaction Time
    let timeHours: number | undefined;
    let timeRaw: string | undefined;
    const timeMatch =
      /\b(\d{1,3}(?:\.\d+)?)\s*(?:[-–~]|to)\s*(\d{1,3}(?:\.\d+)?)\s*(h|hr|hrs|hours?|min|mins|minutes?|小时|分钟)\b/i.exec(
        combined,
      ) ??
      /\b(?:for|within|after|reaction\s+time(?:\s+of)?|反应)\s*(\d{1,3}(?:\.\d+)?)\s*(h|hr|hrs|hours?|min|mins|minutes?|小时|分钟)\b/i.exec(
        combined,
      ) ??
      /\b(\d{1,3}(?:\.\d+)?)\s*(h|hr|hrs|hours?|小时)\b/i.exec(combined);
    if (timeMatch) {
      const hasRange = timeMatch.length >= 4 && timeMatch[3] !== undefined && !/^(?:h|m|小|分)/i.test(timeMatch[2]);
      const v1 = Number(timeMatch[1]);
      const v2 = hasRange ? Number(timeMatch[2]) : undefined;
      const unit = (hasRange ? timeMatch[3] : timeMatch[2]).toLowerCase();
      const mid = v2 !== undefined && Number.isFinite(v2) ? (v1 + v2) / 2 : v1;
      if (Number.isFinite(mid) && mid > 0 && mid <= 720) {
        const isMinutes = unit.startsWith("min") || unit.startsWith("分");
        timeHours = isMinutes ? roundTo(mid / 60, 2) : roundTo(mid, 2);
        timeRaw = cleanWhitespace(timeMatch[0]);
      }
    }

    // 3. Solvent
    const matchedSolvents: string[] = [];
    for (const entry of SOLVENT_PATTERNS) {
      if (entry.pattern.test(combined)) {
        matchedSolvents.push(entry.canonical);
      }
    }
    const solvent =
      matchedSolvents.length > 0 ? matchedSolvents.slice(0, 2).join(" / ") : undefined;

    // 4. Catalyst & Loading
    let catalyst: string | undefined;
    for (const re of CATALYST_REGEXES) {
      const m = re.exec(combined);
      if (m?.[1]) {
        catalyst = cleanWhitespace(m[1]);
        break;
      }
    }
    let catalystLoading: string | undefined;
    let catalystLoadingMolPercent: number | undefined;
    const loadingMatch =
      /\b(\d{1,2}(?:\.\d+)?)\s*(mol\s*%|wt\s*%)/i.exec(combined);
    if (loadingMatch) {
      catalystLoading = cleanWhitespace(loadingMatch[0]);
      if (/mol/i.test(loadingMatch[2])) {
        const val = Number(loadingMatch[1]);
        if (Number.isFinite(val) && val > 0 && val <= 100) {
          catalystLoadingMolPercent = val;
        }
      }
    }

    // 5. Light wavelength or oxidant / atmosphere (exclude HPLC/UV analytical detector wavelengths e.g. "UV 284 nm")
    let lightWavelengthNm: number | undefined;
    const lightParts: string[] = [];
    const nmMatch =
      /(?<!\b(?:UV|detector|absorbance|detection|monitored\s+at)\s*(?:at\s*)?)\b([3-7]\d{2})\s*nm\b/i.exec(
        combined,
      );
    if (nmMatch) {
      lightWavelengthNm = Number(nmMatch[1]);
      lightParts.push(`${lightWavelengthNm} nm`);
    } else if (/\b(?:blue\s+LEDs?|white\s+LEDs?|visible\s+light)\b/i.test(combined)) {
      const led = /\b(blue\s+LEDs?|white\s+LEDs?|visible\s+light)\b/i.exec(combined)?.[1];
      if (led) lightParts.push(led);
    }
    const oxidantMatch =
      /\b(O2\s*\([^)]{1,20}\)|1\s*atm\s*O2|molecular\s+oxygen|air\b|H2O2|TBHP|Oxone|N2\s+atmosphere|Ar\s+atmosphere)/i.exec(
        combined,
      );
    if (oxidantMatch?.[1]) {
      lightParts.push(cleanWhitespace(oxidantMatch[1]));
    }
    const lightOrOxidant = lightParts.length > 0 ? lightParts.join(" · ") : undefined;

    // 6. Analytical method
    const methods: string[] = [];
    for (const [label, re] of [
      ["HPLC", /\bHPLC\b/i],
      ["GC-MS", /\bGC[-/\s]?MS\b/i],
      ["GC", /\bGC(?:-FID)?\b/],
      ["NMR", /\b(?:1H\s*NMR|13C\s*NMR|NMR)\b/i],
      ["LC-MS", /\b(?:UPLC|LC)[-/\s]?MS\b/i],
      ["UV-Vis", /\bUV[-/\s]?Vis\b/i],
      ["XPS", /\bXPS\b/],
      ["XRD", /\bXRD\b/],
    ] as const) {
      if (re.test(combined)) methods.push(label);
    }
    const analyticalMethod = methods.length > 0 ? methods.slice(0, 3).join(" / ") : undefined;

    // 7. Yield / conversion / selectivity
    let yieldOrSelectivity: string | undefined;
    const yieldMatch =
      /\b(\d{1,3}(?:\.\d+)?\s*%\s*(?:isolated\s+)?(?:yield|conversion|selectivity|ee|Faradaic\s+efficiency))\b/i.exec(
        combined,
      ) ??
      /\b((?:yield|conversion|selectivity)\s+of\s+\d{1,3}(?:\.\d+)?\s*%)/i.exec(
        combined,
      ) ??
      /((?:产率|收率|转化率|选择性)\s*(?:达|为|达到)?\s*\d{1,3}(?:\.\d+)?\s*%)/.exec(
        combined,
      );
    if (yieldMatch?.[1]) {
      yieldOrSelectivity = cleanWhitespace(yieldMatch[1]);
    }

    // 8. Substrate -> Product hint
    let substrateToProduct: string | undefined;
    const convMatch =
      /\b(?:oxidation|conversion|hydrogenation|coupling|synthesis)\s+of\s+([A-Za-z0-9,\s()-]{3,45}?)\s+(?:to|into)\s+([A-Za-z0-9,\s()-]{2,40}?)(?=[.,;\s]|$)/i.exec(
        combined,
      );
    if (convMatch) {
      substrateToProduct = `${cleanWhitespace(convMatch[1])} → ${cleanWhitespace(convMatch[2])}`;
    }

    const extractedCount = [
      temperatureRaw,
      timeRaw,
      solvent,
      catalyst,
      catalystLoading,
      lightOrOxidant,
      analyticalMethod,
      yieldOrSelectivity,
    ].filter(Boolean).length;

    if (extractedCount === 0) continue;

    rows.push({
      sourceRef: src.sourceRef,
      paperTitle: src.paperTitle,
      doi: src.doi,
      paperId: src.paperId,
      pageNumber: src.pageNumber,
      substrateToProduct,
      catalyst,
      catalystLoading,
      catalystLoadingMolPercent,
      solvent,
      temperatureC,
      temperatureRaw,
      timeHours,
      timeRaw,
      lightWavelengthNm,
      lightOrOxidant,
      analyticalMethod,
      yieldOrSelectivity,
      evidenceSnippet: pickEvidenceSentence(
        combined,
        temperatureRaw ?? yieldOrSelectivity ?? catalyst ?? solvent,
      ),
    });
  }

  return rows;
}

/**
 * Aggregates extracted literature reaction condition rows into a draft
 * `LiteratureDesignHandoffPayload` ready for human review inside `/design`.
 */
export function buildDesignHandoffFromConditions(options: {
  readonly projectId: string;
  readonly topicQuery: string;
  readonly conditions: readonly ExtractedReactionConditionRow[];
}): LiteratureDesignHandoffPayload {
  const { projectId, topicQuery, conditions } = options;
  const factors: DesignFactor[] = [];
  const fixedConditions: FixedConditionItem[] = [];
  const notes: string[] = [];

  const temps = conditions
    .map((c) => c.temperatureC)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (temps.length > 0) {
    const minObs = Math.min(...temps);
    const maxObs = Math.max(...temps);
    const [min, max] =
      maxObs > minObs
        ? [minObs, maxObs]
        : [Math.max(-20, roundTo(minObs - 15, 0)), roundTo(maxObs + 15, 0)];
    if (maxObs === minObs) {
      notes.push(`温度单点报道 ${minObs} °C，草案自动扩展为 ${min}–${max} °C 待确认`);
    }
    factors.push({
      key: "temperature",
      label: "反应温度",
      kind: "continuous",
      unit: "°C",
      min,
      max,
      numLevels: 3,
      role: "temperature",
    });
  }

  const times = conditions
    .map((c) => c.timeHours)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (times.length > 0) {
    const minObs = Math.min(...times);
    const maxObs = Math.max(...times);
    const [min, max] =
      maxObs > minObs
        ? [minObs, maxObs]
        : [roundTo(Math.max(0.5, minObs * 0.5), 1), roundTo(maxObs * 1.5, 1)];
    if (maxObs === minObs) {
      notes.push(`反应时间单点报道 ${minObs} h，草案自动扩展为 ${min}–${max} h 待确认`);
    }
    factors.push({
      key: "time",
      label: "反应时间",
      kind: "continuous",
      unit: "h",
      min,
      max,
      numLevels: 3,
      role: "time",
    });
  }

  const loadings = conditions
    .map((c) => c.catalystLoadingMolPercent)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (loadings.length > 0) {
    const minObs = Math.min(...loadings);
    const maxObs = Math.max(...loadings);
    const [min, max] =
      maxObs > minObs
        ? [minObs, maxObs]
        : [roundTo(Math.max(0.5, minObs * 0.5), 2), roundTo(maxObs * 2, 2)];
    factors.push({
      key: "catalyst_loading",
      label: "催化剂负载量",
      kind: "continuous",
      unit: "mol%",
      min,
      max,
      numLevels: 2,
      role: "catalyst",
    });
  }

  const uniqueSolvents = [
    ...new Set(
      conditions
        .flatMap((c) => (c.solvent ? c.solvent.split(/\s*\/\s*/) : []))
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  if (uniqueSolvents.length >= 2) {
    factors.push({
      key: "solvent",
      label: "反应溶剂",
      kind: "categorical",
      levels: uniqueSolvents.slice(0, 5),
      role: "solvent",
    });
  } else if (uniqueSolvents.length === 1) {
    fixedConditions.push({
      key: "solvent",
      label: "文献基准溶剂",
      value: uniqueSolvents[0],
    });
  }

  const uniqueCatalysts = [
    ...new Set(
      conditions
        .map((c) => c.catalyst?.trim())
        .filter((c): c is string => Boolean(c)),
    ),
  ];
  if (uniqueCatalysts.length >= 2) {
    factors.push({
      key: "catalyst_type",
      label: "催化剂体系",
      kind: "categorical",
      levels: uniqueCatalysts.slice(0, 5),
      role: "catalyst",
    });
  } else if (uniqueCatalysts.length === 1) {
    fixedConditions.push({
      key: "catalyst_type",
      label: "文献基准催化剂",
      value: uniqueCatalysts[0],
    });
  }

  // Fallback minimal 2-factor scaffold if texts had only qualitative descriptors, clearly marked as review-required
  if (factors.length === 0) {
    factors.push(
      {
        key: "temperature",
        label: "反应温度 (待核定)",
        kind: "continuous",
        unit: "°C",
        min: 40,
        max: 100,
        numLevels: 2,
        role: "temperature",
      },
      {
        key: "time",
        label: "反应时间 (待核定)",
        kind: "continuous",
        unit: "h",
        min: 2,
        max: 12,
        numLevels: 2,
        role: "time",
      },
    );
    notes.push("所选片段未检出明确数值区间，已提供默认双因子骨架请按原文手工核定");
  }

  const hasCategorical = factors.some((f) => f.kind === "categorical");
  const method: DoEMethod =
    factors.length <= 3 && hasCategorical ? "full_factorial" : "latin_hypercube";

  const sourceRefs = [...new Set(conditions.map((c) => c.sourceRef))];
  const cleanTopic = cleanWhitespace(topicQuery) || "文献驱动实验设计";
  const provenanceNotice = `草案提炼自 ${sourceRefs.length || 1} 处文献证据（${
    sourceRefs.join(", ") || "当前查阅集"
  }）${notes.length ? `；${notes.join("；")}` : ""}。请在生成正式 SOP 前人工复核各因子上下限。`;

  const requestDraft: DesignPlanRequest = {
    projectId: projectId || "default",
    title: `${cleanTopic} · 文献驱动首轮实验筛选`,
    objectiveText: `${cleanTopic}（${provenanceNotice}）`,
    method,
    factors,
    fixedConditions,
    referenceScaleMmol: 0.2,
    totalVolumeUl: 2000,
    sampleCount: method === "latin_hypercube" ? 12 : undefined,
    randomize: false,
    seed: 42,
  };

  return {
    title: requestDraft.title,
    objectiveText: requestDraft.objectiveText ?? cleanTopic,
    requestDraft,
    extractedConditions: conditions,
    sourcePaperRefs: sourceRefs,
    provenanceNotice,
    createdAt: Date.now(),
  };
}

export const buildDesignHandoffFromReactionConditions =
  buildDesignHandoffFromConditions;

const NON_CHEMICAL_STOPWORDS = new Set([
  "the",
  "this",
  "that",
  "a",
  "an",
  "various",
  "different",
  "diverse",
  "several",
  "model",
  "substrate",
  "substrates",
  "reactant",
  "reactants",
  "compound",
  "compounds",
  "reaction",
  "reactions",
  "mixture",
  "solution",
  "system",
  "transformation",
  "product",
  "products",
]);

const PLACEHOLDER_TOKEN_RE =
  /^(?:—|-+|无|不需要|未指定|未知|待定|待补充|待确认|不使用|无催化剂|不适用|无需|略|none|n\/a)$/i;

const NON_CHEMICAL_PRODUCT_RE =
  /^(?:\d|high\b|low\b|good\b|excellent\b|moderate\b|poor\b|trace\b)|(?:\byield\b|\bconversion\b|\bselectivity\b|\bee\b|\bproduct\b|\bproducts\b|产率|收率|转化率|选择性)/i;

function normalizeDedupeKey(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function pushUniqueChemical(
  list: string[],
  rawCandidate: string | undefined,
  blockedKeys?: ReadonlySet<string>,
): void {
  if (!rawCandidate) return;
  const cleaned = cleanWhitespace(rawCandidate).replace(/^(?:the|a|an)\s+/i, "");
  if (!cleaned || cleaned.length > 80 || PLACEHOLDER_TOKEN_RE.test(cleaned)) {
    return;
  }
  if (NON_CHEMICAL_STOPWORDS.has(cleaned.toLowerCase())) return;
  const key = normalizeDedupeKey(cleaned);
  if (!key || blockedKeys?.has(key)) return;
  if (!list.some((existing) => normalizeDedupeKey(existing) === key)) {
    list.push(cleaned);
  }
}

/**
 * Checks whether a chemical name can be emitted directly on a `v0.31.1`
 * `formulation.ts` roster line (`角色：名称`) without `fragments(raw, true)`
 * splitting it at top-level `/`, `+`, or `,` delimiters (e.g. `Pd/C`, `Au-Pd/TiO2`).
 */
function canEmitInFormulationRoster(name: string): boolean {
  if (
    !name ||
    name.length > 80 ||
    PLACEHOLDER_TOKEN_RE.test(name) ||
    /[<>\r\n;；:：=]/.test(name)
  ) {
    return false;
  }
  let depth = 0;
  for (let i = 0; i < name.length; i += 1) {
    const c = name[i]!;
    if ("（([{".includes(c)) {
      depth += 1;
      continue;
    }
    if ("）)]}".includes(c)) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth > 0) continue;
    if ("/+＋、，".includes(c)) return false;
    if (c === ",") {
      const left = name.slice(0, i).trimEnd();
      const right = name.slice(i + 1).trimStart();
      const isLocantComma =
        /(?:^|[\s-])(?:N|O|S|\d+)$/.test(left) &&
        /^(?:[NOS]|\d+)['′-]|^\d/.test(right);
      if (!isLocantComma) return false;
    }
  }
  return true;
}

function isSafeAmountComponentName(name: string): boolean {
  return Boolean(
    name &&
      name.length <= 80 &&
      !PLACEHOLDER_TOKEN_RE.test(name) &&
      !/[，。；;\r\n、|<>]/.test(name) &&
      !/^[=+@-]/.test(name),
  );
}

function mapCategoricalChoicePrefix(factor: DesignFactor): string {
  const label = factor.label;
  if (
    factor.key === "solvent" ||
    factor.role === "solvent" ||
    /溶剂|solvent/i.test(label)
  ) {
    return "溶剂选 ";
  }
  if (
    factor.key === "catalyst_type" ||
    factor.role === "catalyst" ||
    /催化|catalyst/i.test(label)
  ) {
    return "催化剂选 ";
  }
  if (/配体|ligand/i.test(label)) return "配体选 ";
  if (/碱|base/i.test(label)) return "碱选 ";
  if (/酸|acid/i.test(label)) return "酸选 ";
  if (/助催化|cocatalyst/i.test(label)) return "助催化剂选 ";
  if (/底物|反应物|substrate|reactant/i.test(label)) return "底物选 ";
  if (/试剂|reagent/i.test(label)) return "试剂选 ";
  if (/金属盐/i.test(label)) return "金属盐选 ";
  if (/气氛/i.test(label)) return "气氛选 ";
  if (factor.role === "additive") return "添加剂选 ";
  return "添加剂选 ";
}

/**
 * Formats a `LiteratureDesignHandoffPayload` into a natural Chinese
 * multi-component experimental brief cleanly parseable by `v0.31.1`'s
 * `src/renderer/research/formulation.ts` (`readComponents`, `amountBindings`,
 * `conditionParts`) and `src/renderer/research/screening.ts` (`extractAxes`,
 * `validateBrief`).
 */
export function buildMultiComponentFormulationBrief(
  payload: LiteratureDesignHandoffPayload,
): string {
  const req = payload.designRequest ?? payload.requestDraft;
  const conditions = payload.extractedConditions ?? [];
  const factors = req?.factors ?? [];
  const fixedConditions = req?.fixedConditions ?? [];
  const reagents = req?.reagents ?? [];

  const hasCategoricalCatalyst = factors.some(
    (f) =>
      f.kind === "categorical" &&
      (f.key === "catalyst_type" ||
        f.role === "catalyst" ||
        /催化|catalyst/i.test(f.label)),
  );
  const hasCategoricalSolvent = factors.some(
    (f) =>
      f.kind === "categorical" &&
      (f.key === "solvent" ||
        f.role === "solvent" ||
        /溶剂|solvent/i.test(f.label)),
  );
  const hasCategoricalLigand = factors.some(
    (f) => f.kind === "categorical" && /配体|ligand/i.test(f.label),
  );
  const hasCategoricalBase = factors.some(
    (f) => f.kind === "categorical" && /碱|base/i.test(f.label),
  );
  const hasCategoricalSubstrate = factors.some(
    (f) =>
      f.kind === "categorical" &&
      /底物|反应物|substrate|reactant/i.test(f.label),
  );

  const hasTemperatureFactor = factors.some(
    (f) =>
      f.key === "temperature" ||
      f.role === "temperature" ||
      /温度|temp/i.test(f.label) ||
      f.unit === "°C" ||
      f.unit === "℃",
  );
  const hasLoadingFactor = factors.some(
    (f) =>
      f.key === "catalyst_loading" || /mol\s*%/i.test(f.unit ?? ""),
  );
  const hasWavelengthFactor = factors.some(
    (f) => f.unit === "nm" || /波长|wavelength/i.test(f.label),
  );

  // 1. Solvents & Catalysts first so substrate heuristics never misclassify them
  const fixedSolventValues: string[] = [];
  for (const fc of fixedConditions) {
    if (fc.key === "solvent" || /溶剂|solvent/i.test(fc.label)) {
      for (const s of String(fc.value).split(/\s*\/\s*/)) {
        pushUniqueChemical(fixedSolventValues, s);
      }
    }
  }
  const solvents: string[] = [...fixedSolventValues];
  if (solvents.length === 0) {
    for (const row of conditions) {
      if (row.solvent) {
        for (const s of row.solvent.split(/\s*\/\s*/)) {
          pushUniqueChemical(solvents, s);
        }
      }
    }
  }
  for (const r of reagents) {
    if (r.role === "solvent") pushUniqueChemical(solvents, r.name);
  }

  const fixedCatalystValues: string[] = [];
  for (const fc of fixedConditions) {
    if (fc.key === "catalyst_type" || /催化|catalyst/i.test(fc.label)) {
      pushUniqueChemical(fixedCatalystValues, String(fc.value));
    }
  }
  const catalysts: string[] = [...fixedCatalystValues];
  if (catalysts.length === 0) {
    for (const row of conditions) {
      pushUniqueChemical(catalysts, row.catalyst);
    }
  }
  for (const r of reagents) {
    if (r.role === "catalyst") pushUniqueChemical(catalysts, r.name);
  }
  if (catalysts.length === 0) {
    for (const row of conditions) {
      const cuComplex = /(\[Cu\(MeCN\)[4₄]\]OTf|Cu\(OTf\)2|CuOTf)\b/.exec(
        row.evidenceSnippet ?? "",
      );
      if (cuComplex?.[1]) pushUniqueChemical(catalysts, cuComplex[1]);
    }
  }

  const allMentionedNonSubstrateKeys = new Set<string>([
    ...solvents.map(normalizeDedupeKey),
    ...catalysts.map(normalizeDedupeKey),
    ...conditions
      .flatMap((c) => [
        ...(c.solvent ? c.solvent.split(/\s*\/\s*/) : []),
        c.catalyst ?? "",
      ])
      .filter(Boolean)
      .map(normalizeDedupeKey),
  ]);

  const knownNonSubstrateKeys = allMentionedNonSubstrateKeys;

  // 2. Substrates, Reaction Reagents & Target Products
  const substrates: string[] = [];
  const reactionReagents: string[] = [];
  const products: string[] = [];

  for (const row of conditions) {
    if (row.substrateToProduct) {
      const parts = row.substrateToProduct.split(/\s*(?:→|->)\s*/);
      if (parts[0]) {
        for (const sub of parts[0].split(/\s+(?:and|with|\+)\s+/i)) {
          pushUniqueChemical(substrates, sub, knownNonSubstrateKeys);
        }
      }
      if (parts[1] && !NON_CHEMICAL_PRODUCT_RE.test(parts[1].trim())) {
        pushUniqueChemical(products, parts[1]);
      }
    }
  }

  for (const r of reagents) {
    if (r.role === "substrate") {
      pushUniqueChemical(substrates, r.name, knownNonSubstrateKeys);
    } else if (r.role === "reagent") {
      pushUniqueChemical(reactionReagents, r.name, knownNonSubstrateKeys);
    }
  }

  for (const row of conditions) {
    const snippet = row.evidenceSnippet ?? "";
    if (!snippet) continue;
    for (const m of snippet.matchAll(
      /\b(?:oxidation|conversion|hydrogenation|coupling|reaction|transformation|esterification|amination|reduction)\s+of\s+([A-Za-z0-9,'()-]{2,45}?)(?=\s+(?:to|into|using|over|with|in|catalyzed|at|under|by)\b)/gi,
    )) {
      for (const sub of m[1]!.split(/\s+(?:and|with)\s+/i)) {
        pushUniqueChemical(substrates, sub, knownNonSubstrateKeys);
      }
    }
    const leadStoich = /^([A-Za-z0-9,'()-]{2,40}?)\s*\(\s*\d+(?:\.\d+)?\s*mmol\b/i.exec(
      snippet,
    );
    if (leadStoich?.[1]) {
      pushUniqueChemical(substrates, leadStoich[1], knownNonSubstrateKeys);
    }
    for (const pm of snippet.matchAll(
      /\b(?:to\s+afford|afforded|affording|to\s+give|to\s+produce|producing)\s+([A-Za-z0-9,'()-]{2,36}?)(?=\s+(?:in|with|at|as|after|under|over)\b|[.,;]|$)/gi,
    )) {
      const cand = cleanWhitespace(pm[1]!).replace(/^(?:the|a|an)\s+/i, "");
      if (cand && !NON_CHEMICAL_PRODUCT_RE.test(cand)) {
        pushUniqueChemical(products, cand);
      }
    }
  }

  if (substrates.length === 0 || products.length === 0) {
    const arrowMatch =
      /([A-Za-z0-9,'()-]{2,32})\s*(?:→|->)\s*([A-Za-z0-9,'()-]{2,32})/.exec(
        `${payload.title} ${payload.objectiveText}`,
      );
    if (arrowMatch) {
      if (substrates.length === 0) {
        pushUniqueChemical(substrates, arrowMatch[1], knownNonSubstrateKeys);
      }
      if (
        products.length === 0 &&
        !NON_CHEMICAL_PRODUCT_RE.test(arrowMatch[2]!.trim())
      ) {
        pushUniqueChemical(products, arrowMatch[2]);
      }
    }
  }

  // 3. Ligands, Co-catalysts, Bases, Additives, Chemical Oxidants, Atmospheres & Light
  const catalystAndSubstrateKeys = new Set<string>([
    ...knownNonSubstrateKeys,
    ...substrates.map(normalizeDedupeKey),
    ...products.map(normalizeDedupeKey),
  ]);

  const ligands: string[] = [];
  for (const r of reagents) {
    if (r.role === "ligand") {
      pushUniqueChemical(ligands, r.name, catalystAndSubstrateKeys);
    }
  }
  for (const row of conditions) {
    const snippet = row.evidenceSnippet ?? "";
    for (const m of snippet.matchAll(
      /(?<![([/-])\b(MeObpy|dtbbpy|2,2'-bipyridine|bpy|1,10-phenanthroline|phen|BINAP|Xantphos|SPhos|RuPhos|BrettPhos|JohnPhos|PPh3|PCy3|dppf|dppe|dppp|L-proline)\b/g,
    )) {
      pushUniqueChemical(ligands, m[1], catalystAndSubstrateKeys);
    }
  }

  const cocatalysts: string[] = [];
  for (const row of conditions) {
    const snippet = row.evidenceSnippet ?? "";
    for (const m of snippet.matchAll(
      /(?<![A-Za-z0-9-])(keto-ABNO|ABNO|TEMPO|AZADO)\b/g,
    )) {
      pushUniqueChemical(cocatalysts, m[1], catalystAndSubstrateKeys);
    }
  }

  const bases: string[] = [];
  for (const r of reagents) {
    if (r.role === "base") {
      pushUniqueChemical(bases, r.name, catalystAndSubstrateKeys);
    }
  }
  for (const row of conditions) {
    const snippet = row.evidenceSnippet ?? "";
    for (const m of snippet.matchAll(
      /\b(K2CO3|Cs2CO3|Na2CO3|NaHCO3|K3PO4|KOtBu|t-BuOK|NaOtBu|Et3N|DIPEA|NaOH|KOH|DBU)\b/g,
    )) {
      pushUniqueChemical(bases, m[1], catalystAndSubstrateKeys);
    }
  }

  const usedRoleKeys = new Set<string>([
    ...catalystAndSubstrateKeys,
    ...ligands.map(normalizeDedupeKey),
    ...cocatalysts.map(normalizeDedupeKey),
    ...bases.map(normalizeDedupeKey),
  ]);

  const additives: string[] = [];
  for (const row of conditions) {
    const snippet = row.evidenceSnippet ?? "";
    for (const m of snippet.matchAll(/\b(DMAP|NMI|TBAB|TBAI|LiCl|NaBF4)\b/g)) {
      pushUniqueChemical(additives, m[1], usedRoleKeys);
    }
  }

  const oxidants: string[] = [];
  const lightSources: string[] = [];
  const atmospheres: string[] = [];
  for (const row of conditions) {
    if (!row.lightOrOxidant) continue;
    for (const rawPart of row.lightOrOxidant.split(/\s*·\s*/)) {
      const part = cleanWhitespace(rawPart);
      if (!part) continue;
      if (/^(?:H2O2|TBHP|Oxone|m-CPBA|K2S2O8|NaClO)$/i.test(part)) {
        pushUniqueChemical(oxidants, part, usedRoleKeys);
      } else if (/\bnm\b|LED|light/i.test(part)) {
        pushUniqueChemical(lightSources, part);
      } else {
        pushUniqueChemical(atmospheres, part);
      }
    }
  }

  // 4. Assemble multi-component roster lines (`v0.31.1` formulation.ts compatible)
  const lines: string[] = [];

  if (!hasCategoricalSubstrate) {
    const rosterSubstrates = substrates.filter(canEmitInFormulationRoster);
    if (rosterSubstrates.length > 0) {
      lines.push(`底物：${rosterSubstrates.join("、")}`);
    }
  }

  const rosterReagents = reactionReagents.filter(canEmitInFormulationRoster);
  if (rosterReagents.length > 0) {
    lines.push(`反应试剂：${rosterReagents.join("、")}`);
  }

  const singleFixedCatalyst =
    !hasCategoricalCatalyst && catalysts.length === 1 ? catalysts[0] : undefined;
  const emittedCatalystOnRoster = Boolean(
    singleFixedCatalyst && canEmitInFormulationRoster(singleFixedCatalyst),
  );
  if (emittedCatalystOnRoster && singleFixedCatalyst) {
    lines.push(`催化剂：${singleFixedCatalyst}`);
  }

  if (!hasCategoricalLigand) {
    const rosterLigands = ligands.filter(canEmitInFormulationRoster);
    if (rosterLigands.length > 0) {
      lines.push(`配体：${rosterLigands.join("、")}`);
    }
  }

  const rosterCocatalysts = cocatalysts.filter(canEmitInFormulationRoster);
  if (rosterCocatalysts.length > 0) {
    lines.push(`助催化剂：${rosterCocatalysts.join("、")}`);
  }

  if (!hasCategoricalBase) {
    const rosterBases = bases.filter(canEmitInFormulationRoster);
    if (rosterBases.length > 0) {
      lines.push(`碱：${rosterBases.join("、")}`);
    }
  }

  const rosterAdditives = additives.filter(canEmitInFormulationRoster);
  if (rosterAdditives.length > 0) {
    lines.push(`添加剂：${rosterAdditives.join("、")}`);
  }

  const rosterOxidants = oxidants.filter(canEmitInFormulationRoster);
  if (rosterOxidants.length > 0) {
    lines.push(`氧化剂：${rosterOxidants.join("、")}`);
  }

  if (products.length > 0) {
    lines.push(`目标产物：${products.join(" / ")}`);
  }

  // 5. Fixed conditions (`固定条件：...`)
  const fixedClauses: string[] = [];
  if (!hasCategoricalSolvent && solvents.length > 0) {
    fixedClauses.push(`溶剂 ${solvents.join("/")}`);
  }
  if (!hasCategoricalCatalyst) {
    if (singleFixedCatalyst && !emittedCatalystOnRoster) {
      fixedClauses.push(`基准催化剂 ${singleFixedCatalyst}`);
    } else if (catalysts.length > 1) {
      fixedClauses.push(`基准催化剂 ${catalysts.join(" / ")}`);
    }
  }
  if (!hasLoadingFactor) {
    const nonMolLoadings = [
      ...new Set(
        conditions
          .map((c) => c.catalystLoading?.trim())
          .filter(
            (v): v is string => Boolean(v && !/mol\s*%/i.test(v)),
          ),
      ),
    ];
    if (nonMolLoadings.length === 1) {
      fixedClauses.push(`催化剂比例 ${nonMolLoadings[0]}`);
    }
  }
  if (!hasWavelengthFactor && lightSources.length > 0) {
    fixedClauses.push(`光源 ${lightSources.join("/")}`);
  }
  if (atmospheres.length > 0) {
    fixedClauses.push(`气氛 ${atmospheres.join("/")}`);
  }
  if (!hasTemperatureFactor) {
    const hasReflux = conditions.some((c) => c.temperatureRaw === "reflux");
    if (hasReflux) {
      fixedClauses.push("温度 回流");
    }
  }
  for (const fc of fixedConditions) {
    if (
      fc.key === "solvent" ||
      fc.key === "catalyst_type" ||
      /溶剂|solvent|催化|catalyst/i.test(fc.label)
    ) {
      continue;
    }
    const cleanLabel = cleanWhitespace(fc.label).replace(/[:：=]/g, " ");
    const cleanVal = cleanWhitespace(String(fc.value)).replace(/[:：]/g, " ");
    if (cleanLabel && cleanVal && !PLACEHOLDER_TOKEN_RE.test(cleanVal)) {
      fixedClauses.push(
        `${cleanLabel} ${cleanVal}${fc.unit ? ` ${cleanWhitespace(fc.unit)}` : ""}`,
      );
    }
  }
  lines.push(
    `固定条件：${fixedClauses.length > 0 ? fixedClauses.join("，") : "待确认"}`,
  );

  // 6. Variable ranges & categorical levels (`考察变量：...`)
  const variableClauses: string[] = [];
  for (const factor of factors) {
    const cleanLabel = cleanWhitespace(
      factor.label.replace(/[（(]\s*待核定\s*[)）]/g, ""),
    );
    if (factor.kind === "categorical") {
      const levels = [
        ...new Set(
          (factor.levels ?? [])
            .map((lv) => cleanWhitespace(String(lv)))
            .filter((lv) => Boolean(lv) && !PLACEHOLDER_TOKEN_RE.test(lv)),
        ),
      ];
      if (levels.length >= 2) {
        variableClauses.push(
          `${mapCategoricalChoicePrefix(factor)}${levels.join("、")}`,
        );
      }
      continue;
    }

    if (factor.kind === "discrete") {
      const levels = [
        ...new Set(
          (factor.levels ?? [])
            .map((lv) => cleanWhitespace(String(lv)))
            .filter(Boolean),
        ),
      ];
      if (levels.length < 2) continue;
      const unit = cleanWhitespace(factor.unit ?? "");
      if (
        factor.key === "temperature" ||
        factor.role === "temperature" ||
        /温度|temp/i.test(cleanLabel) ||
        unit === "°C" ||
        unit === "℃"
      ) {
        variableClauses.push(`温度 ${levels.join("、")} °C`);
      } else if (
        factor.key === "time" ||
        factor.role === "time" ||
        /时间|time/i.test(cleanLabel) ||
        /^(?:h|hr|hrs|min|mins)$/i.test(unit)
      ) {
        variableClauses.push(
          `时间 ${levels.join("、")} ${/min/i.test(unit) ? "min" : "h"}`,
        );
      } else if (unit === "nm" || /波长|wavelength/i.test(cleanLabel)) {
        variableClauses.push(`波长 ${levels.join("、")} nm`);
      } else if (/^pH$/i.test(cleanLabel) || /^pH$/i.test(factor.key)) {
        variableClauses.push(`pH ${levels.join("、")}`);
      } else if (/mol\s*%/i.test(unit)) {
        const target =
          singleFixedCatalyst && isSafeAmountComponentName(singleFixedCatalyst)
            ? `${singleFixedCatalyst} 负载量`
            : "催化剂负载量";
        variableClauses.push(`${target} ${levels.join("、")} mol%`);
      } else if (/^(?:eq|equiv\.?|当量)$/i.test(unit)) {
        const target =
          !hasCategoricalBase &&
          bases.length === 1 &&
          /碱|base/i.test(cleanLabel) &&
          isSafeAmountComponentName(bases[0]!)
            ? `${bases[0]} 当量`
            : "反应试剂当量";
        variableClauses.push(`${target} ${levels.join("、")} eq`);
      } else if (
        /^(?:mM|M|μM|uM|nM|mol\/L|mmol\/L|mg\/mL|g\/L)$/i.test(unit)
      ) {
        const normUnit = unit.replace(/^uM$/, "μM");
        const target =
          !hasCategoricalSubstrate &&
          substrates.length === 1 &&
          isSafeAmountComponentName(substrates[0]!)
            ? `${substrates[0]} 浓度`
            : "底物浓度";
        variableClauses.push(`${target} ${levels.join("、")} ${normUnit}`);
      }
      continue;
    }

    // Continuous factor
    const min = factor.min;
    const max = factor.max;
    if (
      typeof min !== "number" ||
      typeof max !== "number" ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      max <= min
    ) {
      continue;
    }
    const rawUnit = cleanWhitespace(factor.unit ?? "");

    if (
      factor.key === "temperature" ||
      factor.role === "temperature" ||
      /温度|temp/i.test(cleanLabel) ||
      rawUnit === "°C" ||
      rawUnit === "℃"
    ) {
      variableClauses.push(`反应温度 ${min}–${max} °C`);
    } else if (
      factor.key === "time" ||
      factor.role === "time" ||
      /时间|time/i.test(cleanLabel) ||
      /^(?:h|hr|hrs|min|mins|小时|分钟)$/i.test(rawUnit)
    ) {
      const timeUnit = /min|分/i.test(rawUnit) ? "min" : "h";
      variableClauses.push(`反应时间 ${min}–${max} ${timeUnit}`);
    } else if (
      factor.key === "catalyst_loading" ||
      /mol\s*%/i.test(rawUnit)
    ) {
      if (
        singleFixedCatalyst &&
        isSafeAmountComponentName(singleFixedCatalyst)
      ) {
        variableClauses.push(`${singleFixedCatalyst} 负载量 ${min}–${max} mol%`);
      } else {
        variableClauses.push(`催化剂负载量 ${min}–${max} mol%`);
      }
    } else if (rawUnit === "nm" || /波长|wavelength/i.test(cleanLabel)) {
      variableClauses.push(`波长 ${min}–${max} nm`);
    } else if (/^(?:eq|equiv\.?|当量)$/i.test(rawUnit) || factor.role === "equivalent") {
      if (
        !hasCategoricalBase &&
        bases.length === 1 &&
        /碱|base/i.test(cleanLabel) &&
        isSafeAmountComponentName(bases[0]!)
      ) {
        variableClauses.push(`${bases[0]} 当量 ${min}–${max} eq`);
      } else if (
        !hasCategoricalLigand &&
        ligands.length === 1 &&
        /配体|ligand/i.test(cleanLabel) &&
        isSafeAmountComponentName(ligands[0]!)
      ) {
        variableClauses.push(`${ligands[0]} 当量 ${min}–${max} eq`);
      } else if (/碱|base/i.test(cleanLabel)) {
        variableClauses.push(`碱当量 ${min}–${max} eq`);
      } else if (/配体|ligand/i.test(cleanLabel)) {
        variableClauses.push(`配体当量 ${min}–${max} eq`);
      } else {
        variableClauses.push(`反应试剂当量 ${min}–${max} eq`);
      }
    } else if (
      /^(?:mM|M|μM|uM|nM|mol\/L|mmol\/L|μmol\/L|mg\/mL|g\/L)$/i.test(rawUnit) ||
      factor.role === "concentration"
    ) {
      const normUnit = (rawUnit || "M").replace(/^uM$/, "μM");
      if (
        !hasCategoricalSubstrate &&
        substrates.length === 1 &&
        isSafeAmountComponentName(substrates[0]!)
      ) {
        variableClauses.push(`${substrates[0]} 浓度 ${min}–${max} ${normUnit}`);
      } else {
        variableClauses.push(`底物浓度 ${min}–${max} ${normUnit}`);
      }
    } else if (
      /^(?:mmol|μmol|umol|nmol|mol|mg|g|μg|mL|μL|uL|L)$/i.test(rawUnit)
    ) {
      const normUnit = rawUnit.replace(/^u(?=mol|g|L)/, "μ");
      const target =
        !hasCategoricalSubstrate &&
        substrates.length === 1 &&
        isSafeAmountComponentName(substrates[0]!)
          ? `${substrates[0]} 用量`
          : "底物用量";
      variableClauses.push(`${target} ${min}–${max} ${normUnit}`);
    } else if (/^(?:反应)?(pH|压力|转速|功率|体积|光强|电压|电流)$/i.test(cleanLabel)) {
      const envName = cleanLabel.replace(/^反应/, "");
      variableClauses.push(
        `${envName} ${min}–${max}${rawUnit ? ` ${rawUnit}` : ""}`,
      );
    }
  }

  lines.push(
    `考察变量：${variableClauses.length > 0 ? variableClauses.join("，") : "待确认"}`,
  );

  // 7. Analytical readout (`检测：...`) & safe provenance note (`备注：...`)
  const analyticalMethods = [
    ...new Set(
      conditions
        .flatMap((c) =>
          c.analyticalMethod ? c.analyticalMethod.split(/\s*\/\s*/) : [],
        )
        .map((m) => cleanWhitespace(m))
        .filter(Boolean),
    ),
  ];
  lines.push(
    `检测：${analyticalMethods.length > 0 ? analyticalMethods.join(" / ") : "待确认"}`,
  );

  const safeRefs = (payload.sourcePaperRefs ?? [])
    .map((ref) =>
      cleanWhitespace(ref).replace(/[:：=/＋+、，,;；]/g, " "),
    )
    .map(cleanWhitespace)
    .filter(Boolean);
  if (safeRefs.length > 0) {
    lines.push(
      `备注：文献条件参考 ${safeRefs.join(" ")}，请在生成首轮矩阵前结合原文核对各组分范围`,
    );
  }

  return lines.join("\n");
}

/**
 * Formats a selected experimental paragraph in `PdfReader` into a structured
 * Markdown protocol / reagent stoichiometry card for research notes.
 */
export function formatExperimentalProtocolCardMarkdown(options: {
  readonly rawText: string;
  readonly paperTitle: string;
  readonly pageNumber: number;
}): string {
  const cleaned = cleanWhitespace(options.rawText);
  const extracted = extractReactionConditionsFromSources([
    {
      sourceRef: `[p.${options.pageNumber}]`,
      paperTitle: options.paperTitle,
      pageNumber: options.pageNumber,
      texts: [cleaned],
    },
  ])[0];

  const amountMatches = [
    ...cleaned.matchAll(
      /([A-Za-z0-9,()[\]\s-]{2,36}?)\s*\(\s*([^()]*?\b(?:\d+(?:\.\d+)?\s*(?:mmol|mol\s*%|wt\s*%|mg|g|mL|μL|uL|equiv\.?))\b[^()]*)\)/gi,
    ),
  ].slice(0, 8);

  const lines: string[] = [
    `### 实验步骤摘录卡 · ${cleanWhitespace(options.paperTitle)} [p.${options.pageNumber}]`,
  ];

  const summaryTags: string[] = [];
  if (extracted?.catalyst) summaryTags.push(`催化剂: **${extracted.catalyst}**`);
  if (extracted?.catalystLoading) summaryTags.push(`用量: **${extracted.catalystLoading}**`);
  if (extracted?.solvent) summaryTags.push(`溶剂: **${extracted.solvent}**`);
  if (extracted?.temperatureRaw) summaryTags.push(`温度: **${extracted.temperatureRaw}**`);
  if (extracted?.timeRaw) summaryTags.push(`时间: **${extracted.timeRaw}**`);
  if (extracted?.lightOrOxidant) summaryTags.push(`气氛/光源: **${extracted.lightOrOxidant}**`);
  if (extracted?.yieldOrSelectivity) summaryTags.push(`结果: **${extracted.yieldOrSelectivity}**`);

  if (summaryTags.length > 0) {
    lines.push(`- ${summaryTags.join(" ｜ ")}`);
  }
  if (amountMatches.length > 0) {
    lines.push("- **识别投料项**：");
    for (const m of amountMatches) {
      lines.push(`  - ${cleanWhitespace(m[1])}: \`${cleanWhitespace(m[2])}\``);
    }
  }
  lines.push(`> ${cleaned} — *[p.${options.pageNumber}]*`);
  return lines.join("\n");
}

let pendingDesignHandoff: LiteratureDesignHandoffPayload | undefined;

function isFreshDesignHandoff(
  candidate: unknown,
): candidate is LiteratureDesignHandoffPayload {
  if (!candidate || typeof candidate !== "object") return false;
  const createdAt = (candidate as { createdAt?: unknown }).createdAt;
  return (
    typeof createdAt === "number" &&
    Number.isFinite(createdAt) &&
    Date.now() - createdAt < HANDOFF_TTL_MS
  );
}

export function requestLiteratureDesignHandoff(
  payload: LiteratureDesignHandoffPayload,
): void {
  pendingDesignHandoff = payload;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify(payload),
      );
    } catch {
      /* sessionStorage optional */
    }
    window.dispatchEvent(
      new CustomEvent<LiteratureDesignHandoffPayload>(
        ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
        { detail: payload },
      ),
    );
  }
}

export const dispatchLiteratureDesignHandoff = requestLiteratureDesignHandoff;

export function peekLiteratureDesignHandoff():
  | LiteratureDesignHandoffPayload
  | undefined {
  if (isFreshDesignHandoff(pendingDesignHandoff)) {
    return pendingDesignHandoff;
  }
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (isFreshDesignHandoff(parsed)) {
          return parsed;
        }
      }
    } catch {
      /* ignore malformed sessionStorage */
    }
  }
  return undefined;
}

export function consumeLiteratureDesignHandoff():
  | LiteratureDesignHandoffPayload
  | undefined {
  const inMemory = pendingDesignHandoff;
  pendingDesignHandoff = undefined;
  let result = isFreshDesignHandoff(inMemory) ? inMemory : undefined;
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      if (!result && raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (isFreshDesignHandoff(parsed)) {
          result = parsed;
        }
      }
    } catch {
      /* ignore malformed sessionStorage */
    }
  }
  return result;
}
