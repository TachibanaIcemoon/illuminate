import type {
  DesignFactor,
  DesignPlanRequest,
  DoEMethod,
  FixedConditionItem,
} from "../unified-skills/types.js";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";

export const ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT =
  "illuminate:literature-design-handoff" as const;

const SESSION_STORAGE_KEY = "illuminate:pending-literature-design-handoff";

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

export function consumeLiteratureDesignHandoff():
  | LiteratureDesignHandoffPayload
  | undefined {
  let result = pendingDesignHandoff;
  pendingDesignHandoff = undefined;
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      if (!result && raw) {
        const parsed = JSON.parse(raw) as LiteratureDesignHandoffPayload;
        if (
          parsed &&
          typeof parsed.createdAt === "number" &&
          Date.now() - parsed.createdAt < 120_000
        ) {
          result = parsed;
        }
      }
    } catch {
      /* ignore malformed sessionStorage */
    }
  }
  return result;
}
