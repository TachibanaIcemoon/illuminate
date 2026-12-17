/**
 * Deterministic 12-Point Experimental Reproducibility Rubric Scorer.
 *
 * Audits synthetic chemistry, catalysis, and materials experimental procedure
 * paragraphs against twelve reproducible-reporting dimensions:
 *   1. molar_scale              — reaction molar scale (mmol, mol, μmol, nmol)
 *   2. mass_or_volume           — dispensed substrate/reagent mass or volume
 *   3. reagent_purity_or_source — commercial supplier, purity %, or pre-purification
 *   4. catalyst_loading         — mol%, supported wt%, ppm, S/C, or explicit catalyst-free
 *   5. solvent_grade_and_volume — solvent quality/grade + volume/molarity (or neat)
 *   6. temperature              — quantitative °C / K or rt / reflux thermal state
 *   7. time                     — quantitative reaction duration (h, min, s, days)
 *   8. atmosphere               — inert (N2/Ar/glovebox), reactive gas, vacuum, or air
 *   9. workup                   — quench, extraction, washing, drying, or concentration
 *  10. purification             — chromatography, recrystallization, distillation, or explicit direct crude assay
 *  11. yield_basis              — unambiguous isolated yield vs NMR / GC / HPLC analytical yield
 *  12. replicate_error_bars     — replicate uncertainty (± SD/SEM, RSD, CI) excluding racemic (±)- prefixes
 */

export type ReproRubricItemId =
  | "molar_scale"
  | "mass_or_volume"
  | "reagent_purity_or_source"
  | "catalyst_loading"
  | "solvent_grade_and_volume"
  | "temperature"
  | "time"
  | "atmosphere"
  | "workup"
  | "purification"
  | "yield_basis"
  | "replicate_error_bars";

export type YieldBasisKind =
  | "isolated"
  | "nmr"
  | "gc"
  | "hplc"
  | "unspecified"
  | "none";

export type ReproducibilityGrade =
  | "gold_standard"
  | "reproducible"
  | "needs_detail"
  | "insufficient";

export interface ReproRubricItemAudit {
  readonly id: ReproRubricItemId;
  readonly label: string;
  readonly present: boolean;
  readonly evidence?: string;
  readonly diagnostic: string;
}

export interface ExperimentalReproducibilityReport {
  /** Normalized 0..100 integer score (`Math.round((earnedPoints / 12) * 100)`). */
  readonly score: number;
  /** Number of satisfied rubric criteria (`0..12`). */
  readonly earnedPoints: number;
  /** Fixed 12-point rubric denominator. */
  readonly maxPoints: 12;
  /** Qualitative reproducibility tier derived deterministically from `score`. */
  readonly grade: ReproducibilityGrade;
  /** Detected yield basis ("isolated" | "nmr" | "gc" | "hplc" | "unspecified" | "none"). */
  readonly yieldBasis: YieldBasisKind;
  /** Rubric IDs missing from the paragraph (empty when `score === 100`). */
  readonly missingItems: readonly ReproRubricItemId[];
  /** Human-readable labels corresponding to `missingItems`. */
  readonly missingItemLabels: readonly string[];
  /** Rubric IDs satisfied by the paragraph. */
  readonly presentItems: readonly ReproRubricItemId[];
  /** Complete 12-item ordered rubric audit breakdown. */
  readonly rubric: readonly ReproRubricItemAudit[];
}

export interface CorpusReproducibilitySummary {
  readonly paragraphCount: number;
  readonly meanScore: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly missingFrequency: Readonly<Record<ReproRubricItemId, number>>;
  readonly reports: readonly ExperimentalReproducibilityReport[];
}

export const EXPERIMENTAL_REPRO_RUBRIC_IDS: readonly ReproRubricItemId[] = [
  "molar_scale",
  "mass_or_volume",
  "reagent_purity_or_source",
  "catalyst_loading",
  "solvent_grade_and_volume",
  "temperature",
  "time",
  "atmosphere",
  "workup",
  "purification",
  "yield_basis",
  "replicate_error_bars",
] as const;

const RUBRIC_LABELS: Readonly<Record<ReproRubricItemId, string>> = {
  molar_scale: "Molar scale (mmol / mol / μmol)",
  mass_or_volume: "Reagent mass or volume (mg / g / mL / μL)",
  reagent_purity_or_source: "Reagent purity or commercial source",
  catalyst_loading: "Catalyst loading (mol% / wt% / ppm / catalyst-free)",
  solvent_grade_and_volume: "Solvent grade and volume/concentration",
  temperature: "Reaction temperature (°C / K / rt / reflux)",
  time: "Quantitative reaction time (h / min / s / days)",
  atmosphere: "Reaction atmosphere (N2 / Ar / air / gas / vacuum)",
  workup: "Reaction workup (quench / extraction / drying / concentration)",
  purification: "Product purification (chromatography / recrystallization / distillation)",
  yield_basis: "Yield basis (isolated vs NMR / GC / HPLC)",
  replicate_error_bars: "Replicate error bars (± SD / SEM / RSD)",
};

const NUM_TOKEN = String.raw`\d+(?:\.\d+)?(?:\s*[–-]\s*\d+(?:\.\d+)?)?`;

const VESSEL_CAPACITY_RE = new RegExp(
  String.raw`\b${NUM_TOKEN}\s*[-\s]?(?:mL|ml|L|μL|µL|uL)\s+(?:(?:oven|flame)[-\s]?dried\s+|dry\s+|clean\s+|sealed\s+|glass\s+|teflon[-\s]?lined\s+|stainless[-\s]?steel\s+)*(?:Schlenk|round[-\s]?bottom(?:ed)?|erlenmeyer|conical|volumetric|pear[-\s]?shaped|two[-\s]?neck(?:ed)?|three[-\s]?neck(?:ed)?|pressure|microwave|reaction|crimp[-\s]?cap|screw[-\s]?cap|scintillation|Parr)?\s*(?:tube|flask|vial|autoclave|reactor|beaker|jar|vessel|ampoule|bomb|cylinder|funnel)\b`,
  "gi",
);

const WORKUP_WASH_VOLUME_RE = new RegExp(
  String.raw`(?:\b(?:quenched|extracted|washed|diluted|rinsed)\s+(?:with|by)\s+[^.;,()]{0,45}?\(?\s*(?:\d+\s*[×x]\s*)?${NUM_TOKEN}\s*(?:mL|ml|L)\s*\)?|\b\d+\s*[×x]\s*${NUM_TOKEN}\s*(?:mL|ml|L)\b)`,
  "gi",
);

const COMMON_SOLVENTS_PATTERN =
  String.raw`(?:\b(?:THF|tetrahydrofuran|DMF|N,N-dimethylformamide|DMA|DMAc|DMSO|dimethyl\s+sulfoxide|MeCN|CH3CN|acetonitrile|DCM|CH2Cl2|dichloromethane|CHCl3|chloroform|DCE|1,2-dichloroethane|toluene|benzene|xylenes?|1,4-dioxane|dioxane|DME|1,2-dimethoxyethane|diglyme|Et2O|diethyl\s+ether|MTBE|CPME|EtOAc|ethyl\s+acetate|MeOH|methanol|EtOH|ethanol|i-?PrOH|isopropanol|2-propanol|n-BuOH|t-BuOH|tert-butanol|acetone|2-butanone|MEK|hexanes?|n-hexane|cyclohexane|pentane|heptane|petroleum\s+ether|NMP|PhCF3|trifluorotoluene|PhCl|chlorobenzene|DCB|1,2-dichlorobenzene|HFIP|TFE|AcOH|acetic\s+acid|water|H2O|D2O|CDCl3|CD3CN|CD2Cl2|DMSO-d6|C6D6)\b|(?:四氢呋喃|二氯甲烷|乙腈|甲苯|二氧六环|二甲基甲酰胺|二甲基亚砜|甲醇|乙醇|水))`;

function cleanWhitespace(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function firstMatch(text: string, patterns: readonly RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const flags = pattern.flags.replace(/g/g, "");
    const single = new RegExp(pattern.source, flags);
    const match = single.exec(text);
    if (match?.[0]) {
      return match[0].trim();
    }
  }
  return undefined;
}

function detectMolarScale(text: string): ReproRubricItemAudit {
  // Mask denominator molar units (g/mol, kJ/mol, kcal/mol, per mmol) before scanning for reaction molar scale.
  const scannable = text.replace(
    /\b(?:g|kg|mg|J|kJ|cal|kcal)\s*\/\s*(?:m?mol)\b|\bper\s+\d*(?:\.\d+)?\s*(?:m?mol)\b/gi,
    " [PER_MOL] ",
  );

  const patterns: readonly RegExp[] = [
    new RegExp(
      String.raw`\b${NUM_TOKEN}\s*(?:mmol|μmol|µmol|umol|nmol|kmol)\b(?!\s*(?:\/|·)\s*(?:L|mL|g|kg|dm3|m3)\b)(?!\s*L\s*[-⁻]\s*1)`,
      "i",
    ),
    new RegExp(
      String.raw`\b${NUM_TOKEN}\s*mol\b(?!\s*%)(?!\s*(?:\/|·)\s*(?:L|mL|g|kg|dm3|m3)\b)(?!\s*L\s*[-⁻]\s*1)`,
      "i",
    ),
  ];

  const evidence = firstMatch(scannable, patterns);
  return evidence
    ? {
        id: "molar_scale",
        label: RUBRIC_LABELS.molar_scale,
        present: true,
        evidence,
        diagnostic: `Reaction molar scale reported (${evidence}).`,
      }
    : {
        id: "molar_scale",
        label: RUBRIC_LABELS.molar_scale,
        present: false,
        diagnostic:
          "Missing explicit reaction molar scale (e.g., 0.50 mmol, 100 μmol, or 0.10 mol).",
      };
}

function detectMassOrVolume(text: string): ReproRubricItemAudit {
  // Strip glassware capacities and aqueous workup wash volumes before looking for substrate/reagent quantities.
  const stripped = text
    .replace(VESSEL_CAPACITY_RE, " [VESSEL] ")
    .replace(WORKUP_WASH_VOLUME_RE, " [WORKUP_VOL] ");

  // 1. Mass of reagents/substrates (excluding g/mol, g/mL, centrifugation x g).
  const massScannable = stripped.replace(/\b\d+\s*[×x]\s*g\b/gi, " [RCF] ");
  const massPatterns: readonly RegExp[] = [
    new RegExp(
      String.raw`\b${NUM_TOKEN}\s*(?:mg|kg|μg|µg|ug)\b(?!\s*\/\s*(?:mL|ml|L|mol|g)\b)`,
      "i",
    ),
    new RegExp(
      String.raw`\b${NUM_TOKEN}\s*g\b(?!\s*\/\s*(?:mol|mL|ml|L|cm3)\b)(?!\s*·\s*mol)`,
    ),
  ];
  const massEvidence = firstMatch(massScannable, massPatterns);
  if (massEvidence) {
    return {
      id: "mass_or_volume",
      label: RUBRIC_LABELS.mass_or_volume,
      present: true,
      evidence: massEvidence,
      diagnostic: `Dispensed reagent mass reported (${massEvidence}).`,
    };
  }

  // 2. Micro-volumes (μL) or stock-solution / substrate liquid volumes distinct from pure reaction solvent phrases.
  const microVolEvidence = firstMatch(stripped, [
    new RegExp(String.raw`\b${NUM_TOKEN}\s*(?:μL|µL|uL|ul)\b`),
    new RegExp(
      String.raw`\b${NUM_TOKEN}\s*(?:mL|ml)\s+of\s+(?:a\s+)?${NUM_TOKEN}\s*(?:M|mM|mol\s*\/\s*L)\b`,
      "i",
    ),
    new RegExp(
      String.raw`\(\s*${NUM_TOKEN}\s*(?:mL|ml)\s*,\s*${NUM_TOKEN}\s*(?:mmol|mol|μmol|µmol|umol|equiv)\b(?!\s*(?:\/|·)\s*(?:L|mL|dm3)\b)(?!\s*L\s*[-⁻]\s*1)(?!\s*%)`,
      "i",
    ),
  ]);
  if (microVolEvidence) {
    return {
      id: "mass_or_volume",
      label: RUBRIC_LABELS.mass_or_volume,
      present: true,
      evidence: microVolEvidence,
      diagnostic: `Dispensed liquid reagent volume reported (${microVolEvidence}).`,
    };
  }

  // 3. Remove pure solvent-only volume phrases (e.g., "anhydrous THF (5.0 mL)" or "5.0 mL of dry THF")
  // so pure solvent volume does not mask missing substrate mass/volume.
  const withoutPureSolventVolumes = stripped
    .replace(
      new RegExp(
        String.raw`(?:(?:\b(?:anhydrous|dry|degassed|distilled|deionized|HPLC[-\s]?grade|extra[-\s]?dry)\b|(?:无水|干燥|除氧|脱气|重蒸|色谱纯))(?:,\s*|\s+))*${COMMON_SOLVENTS_PATTERN}\s*[（(]\s*${NUM_TOKEN}\s*(?:mL|ml|L)(?:\s*,\s*${NUM_TOKEN}\s*(?:M|mM|mol\s*\/\s*L|mol\s*·\s*L\s*[-⁻]\s*1))?\s*[）)]`,
        "gi",
      ),
      " [SOLVENT_VOL] ",
    )
    .replace(
      new RegExp(
        String.raw`\b${NUM_TOKEN}\s*(?:mL|ml|L)\s+of\s+(?:\b(?:anhydrous|dry|degassed|distilled|deionized|HPLC[-\s]?grade|extra[-\s]?dry)\b(?:,\s*|\s+))*${COMMON_SOLVENTS_PATTERN}`,
        "gi",
      ),
      " [SOLVENT_VOL] ",
    );

  const remainingLiquidEvidence = firstMatch(withoutPureSolventVolumes, [
    new RegExp(String.raw`\b${NUM_TOKEN}\s*(?:mL|ml|L)\b(?!\s*[-⁻]\s*1)`),
  ]);

  if (remainingLiquidEvidence) {
    return {
      id: "mass_or_volume",
      label: RUBRIC_LABELS.mass_or_volume,
      present: true,
      evidence: remainingLiquidEvidence,
      diagnostic: `Dispensed reagent volume reported (${remainingLiquidEvidence}).`,
    };
  }

  return {
    id: "mass_or_volume",
    label: RUBRIC_LABELS.mass_or_volume,
    present: false,
    diagnostic:
      "Missing physical reagent mass or liquid reagent volume (e.g., 85.5 mg, 1.20 g, or 55 μL).",
  };
}

function detectReagentPurityOrSource(text: string): ReproRubricItemAudit {
  const supplierPatterns: readonly RegExp[] = [
    /\b(?:Sigma[-\s]?Aldrich|MilliporeSigma|Aldrich|Merck|Alfa\s+Aesar|Thermo\s+Fisher|Fisher\s+Scientific|Acros(?:\s+Organics)?|TCI|Tokyo\s+Chemical\s+Industry|Strem|Oakwood|Combi[-\s]?Blocks|Matrix\s+Scientific|Fluorochem|Enamine|Apollo\s+Scientific|abcr|BLD\s*Pharm|Bidepharm|Macklin|Aladdin|Energy\s+Chemical|Adamas(?:[-\s]?beta)?|Sinopharm|J&K(?:\s+Scientific)?|InnoChem|Leyan)\b/i,
    /(?:毕得医药|麦克林|阿拉丁|安耐吉|阿达玛斯|国药集团|国药试剂|百灵威|乐研|伊诺凯)/,
    /\b(?:purchased|obtained|supplied|sourced|procured)\s+(?:commercially\s+)?from\s+[A-Z][A-Za-z0-9&.\-\s]{1,35}/,
  ];

  const supplierEvidence = firstMatch(text, supplierPatterns);
  if (supplierEvidence) {
    return {
      id: "reagent_purity_or_source",
      label: RUBRIC_LABELS.reagent_purity_or_source,
      present: true,
      evidence: supplierEvidence,
      diagnostic: `Commercial reagent supplier/source specified (${supplierEvidence}).`,
    };
  }

  const purityOrGradePatterns: readonly RegExp[] = [
    new RegExp(
      String.raw`(?:[≥>≧]\s*\d{2}(?:\.\d+)?\s*%(?!\s*(?:yield|ee|de|conversion|conv\b|isolated))|\b\d{2}(?:\.\d+)?\s*%\s*(?:purity|pure|trace\s+metals\s+basis)\b|\bpurity\s*(?:of\s*|[≥>:=\s])\s*\d{2}(?:\.\d+)?\s*%)`,
      "i",
    ),
    // Parenthetical reagent purity e.g. "(85.5 mg, 0.50 mmol, 99%)" or "(98%, freshly distilled)"
    /\((?:[^()]{0,45}?,\s*)?[≥>≧]?\s*9\d(?:\.\d+)?\s*%(?!\s*(?:yield|isolated|NMR|GC|HPLC|ee|de|conversion))(?:\s*,\s*[^()]{1,35})?\)/i,
    /\b(?:reagent[-\s]?grade|analytical[-\s]?grade|ACS[-\s]?grade|USP[-\s]?grade|technical[-\s]?grade|trace[-\s]?metal[-\s]?grade|freshly\s+distilled|recrystallized\s+(?:prior\s+to|before)\s+use|sublimed\s+(?:prior\s+to|before)\s+use|purified\s+by\s+distillation\s+(?:prior\s+to|before)\s+use)\b/i,
    /(?:分析纯|优级纯|化学纯|重蒸后使用)/,
  ];

  const purityEvidence = firstMatch(text, purityOrGradePatterns);
  if (purityEvidence) {
    return {
      id: "reagent_purity_or_source",
      label: RUBRIC_LABELS.reagent_purity_or_source,
      present: true,
      evidence: purityEvidence,
      diagnostic: `Reagent purity or pre-treatment specified (${purityEvidence}).`,
    };
  }

  return {
    id: "reagent_purity_or_source",
    label: RUBRIC_LABELS.reagent_purity_or_source,
    present: false,
    diagnostic:
      "Missing reagent purity or commercial source (e.g., Sigma-Aldrich, 99% purity, or freshly distilled).",
  };
}

function detectCatalystLoading(text: string): ReproRubricItemAudit {
  const patterns: readonly RegExp[] = [
    new RegExp(String.raw`\b${NUM_TOKEN}\s*mol\s*%`, "i"),
    // Supported heterogeneous catalyst wt% or explicit catalyst wt% loading
    new RegExp(
      String.raw`(?:\b${NUM_TOKEN}\s*wt\s*%\s*(?:Pd|Pt|Ru|Rh|Ir|Ni|Cu|Au|Ag|Fe|Co)(?:\s*\/\s*[A-Za-z0-9]+|\b)|\bcatalyst\s+loading\s+of\s+${NUM_TOKEN}\s*(?:wt\s*%|ppm)\b|\b${NUM_TOKEN}\s*wt\s*%\s*(?:catalyst|cat\.|loading)\b)`,
      "i",
    ),
    // ppm/ppb catalyst loading
    new RegExp(
      String.raw`\b${NUM_TOKEN}\s*(?:ppm|ppb)\s+(?:of\s+)?(?:Pd|Pt|Ru|Rh|Ir|Cu|Fe|Ni|Au|catalyst|cat\.)\b`,
      "i",
    ),
    new RegExp(String.raw`\bS\s*\/\s*C\s*(?:=|of|:)\s*\d+(?:,\d{3})*(?:\.\d+)?\b`, "i"),
    new RegExp(
      String.raw`\b(?:catalyst|photocatalyst|initiator|cat\.|Pd\([A-Za-z0-9]+\)\d*|CuI|CuBr|NiCl2|FeCl3|Ru\([A-Za-z0-9]+\)\d*)\s*\([^()]{0,30}?\b0\.\d+\s*equiv\.?\b[^()]{0,20}?\)`,
      "i",
    ),
    /\b(?:catalyst[-\s]?free|without\s+(?:any\s+)?catalyst|in\s+the\s+absence\s+of\s+(?:any\s+)?catalyst|no\s+catalyst\s+was\s+(?:added|used)|uncatalyzed|self[-\s]?catalyzed)\b/i,
    /(?:无催化剂|无需催化剂|自催化)/,
  ];

  const evidence = firstMatch(text, patterns);
  return evidence
    ? {
        id: "catalyst_loading",
        label: RUBRIC_LABELS.catalyst_loading,
        present: true,
        evidence,
        diagnostic: `Catalyst loading or catalyst-free condition specified (${evidence}).`,
      }
    : {
        id: "catalyst_loading",
        label: RUBRIC_LABELS.catalyst_loading,
        present: false,
        diagnostic:
          "Missing catalyst loading (e.g., 5.0 mol%, 10 wt% Pd/C, S/C = 1000, or explicit catalyst-free declaration).",
      };
}

function detectSolventGradeAndVolume(text: string): ReproRubricItemAudit {
  // Check explicit neat / solvent-free protocol first.
  const neatEvidence = firstMatch(text, [
    /\b(?:solvent[-\s]?free|under\s+neat\s+conditions|neat\s+reaction|reacted\s+neat|without\s+(?:any\s+)?solvent|in\s+the\s+absence\s+of\s+solvent)\b/i,
    /(?:无溶剂)/,
  ]);
  if (neatEvidence) {
    return {
      id: "solvent_grade_and_volume",
      label: RUBRIC_LABELS.solvent_grade_and_volume,
      present: true,
      evidence: neatEvidence,
      diagnostic: `Explicit solvent-free / neat protocol reported (${neatEvidence}).`,
    };
  }

  // Mask non-solvent occurrences of "anhydrous" / "dried" (workup drying salts, oven-dried glassware, product drying in vacuo).
  const solventScannable = text
    .replace(VESSEL_CAPACITY_RE, " [VESSEL] ")
    .replace(WORKUP_WASH_VOLUME_RE, " [WORKUP_VOL] ")
    .replace(
      /\banhydrous\s+(?:Na2SO4|MgSO4|K2CO3|Cs2CO3|Na2CO3|CaCl2|NaOAc|KOAc|FeCl3|AlCl3|ZnCl2|sodium\s+sulfate|magnesium\s+sulfate|potassium\s+carbonate|cesium\s+carbonate|calcium\s+chloride)\b/gi,
      " [INORGANIC_SALT] ",
    )
    .replace(/\b(?:oven|flame|vacuum|air)[-\s]?dried\b/gi, " [EQUIP_DRIED] ")
    .replace(
      /\bdried\s+(?:over\s+(?:anhydrous\s+)?(?:Na2SO4|MgSO4|K2CO3|sodium\s+sulfate|magnesium\s+sulfate)|in\s+vacuo|under\s+(?:high\s+)?vacuum|under\s+reduced\s+pressure)\b/gi,
      " [WORKUP_DRIED] ",
    );

  const gradePatterns: readonly RegExp[] = [
    new RegExp(
      String.raw`\b(?:anhydrous|extra[-\s]?dry|super[-\s]?dry|dry|degassed|deoxygenated|freeze[-\s]?pump[-\s]?thaw(?:ed)?|sparged|HPLC[-\s]?grade|LC[-\s]?MS[-\s]?grade|spectroscopic[-\s]?grade|optima[-\s]?grade|stabilizer[-\s]?free|uninhibited|deionized|ultrapure|Milli[-\s]?Q|freshly\s+distilled|distilled|ACS[-\s]?grade|reagent[-\s]?grade|analytical[-\s]?grade|commercial[-\s]?grade|wet|undried)(?:,\s*(?:anhydrous|dry|degassed|deoxygenated|distilled))*\s+${COMMON_SOLVENTS_PATTERN}`,
      "i",
    ),
    new RegExp(
      String.raw`${COMMON_SOLVENTS_PATTERN}\s*[（(][^()（）]{0,40}?\b(?:anhydrous|extra[-\s]?dry|dry|degassed|deoxygenated|HPLC[-\s]?grade|spectroscopic[-\s]?grade|distilled\s+(?:over|from)|dried\s+over\s+(?:[345]\s*[ÅA]\s*)?molecular\s+sieves|dried\s+over\s+(?:Na|sodium|CaH2))\b[^()（）]{0,30}?[）)]`,
      "i",
    ),
    /\bDI\s+(?:water|H2O)\b/,
    /(?:(?:无水|干燥|除氧|脱气|重蒸|色谱纯)\s*(?:四氢呋喃|二氯甲烷|乙腈|甲苯|二氧六环|二甲基甲酰胺|二甲基亚砜|甲醇|乙醇|THF|DMF|DCM|DMSO|MeCN)|去离子水|超纯水)/,
  ];

  const volumeOrConcPatterns: readonly RegExp[] = [
    new RegExp(
      String.raw`${COMMON_SOLVENTS_PATTERN}\s*[（(]\s*${NUM_TOKEN}\s*(?:mL|ml|L|μL|µL|uL|M|mol\s*\/\s*L)[^()（）]{0,25}?[）)]`,
      "i",
    ),
    new RegExp(
      String.raw`\b${NUM_TOKEN}\s*(?:mL|ml|L|μL|µL|uL)\s+(?:of\s+)?(?:\b(?:anhydrous|extra[-\s]?dry|dry|degassed|deoxygenated|HPLC[-\s]?grade|deionized|distilled)\b(?:,\s*(?:degassed|anhydrous|dry))*\s+)*${COMMON_SOLVENTS_PATTERN}`,
      "i",
    ),
    new RegExp(
      String.raw`\b(?:in|with|using)\s+[^.;]{0,45}?${COMMON_SOLVENTS_PATTERN}[^.;]{0,25}?\(\s*[^()]*?\b${NUM_TOKEN}\s*(?:mL|ml|L|M|mol\s*\/\s*L)[^()]*?\)`,
      "i",
    ),
    new RegExp(String.raw`\b0\.\d+\s*(?:M|mol\s*\/\s*L)\s+in\s+[^.;]{1,35}`, "i"),
  ];

  const gradeEvidence = firstMatch(solventScannable, gradePatterns);
  const volumeEvidence = firstMatch(solventScannable, volumeOrConcPatterns);

  if (gradeEvidence && volumeEvidence) {
    const combinedEvidence =
      gradeEvidence.includes(volumeEvidence) || volumeEvidence.includes(gradeEvidence)
        ? gradeEvidence.length >= volumeEvidence.length
          ? gradeEvidence
          : volumeEvidence
        : `${gradeEvidence}; ${volumeEvidence}`;
    return {
      id: "solvent_grade_and_volume",
      label: RUBRIC_LABELS.solvent_grade_and_volume,
      present: true,
      evidence: combinedEvidence,
      diagnostic: `Both solvent grade and volume/concentration specified (${combinedEvidence}).`,
    };
  }

  if (gradeEvidence && !volumeEvidence) {
    return {
      id: "solvent_grade_and_volume",
      label: RUBRIC_LABELS.solvent_grade_and_volume,
      present: false,
      diagnostic: `Solvent grade detected (${gradeEvidence}), but reaction solvent volume (mL) or molarity (M) is missing.`,
    };
  }

  if (!gradeEvidence && volumeEvidence) {
    return {
      id: "solvent_grade_and_volume",
      label: RUBRIC_LABELS.solvent_grade_and_volume,
      present: false,
      diagnostic: `Solvent volume/concentration detected (${volumeEvidence}), but solvent grade/quality (e.g., anhydrous, degassed, HPLC-grade, deionized) is missing.`,
    };
  }

  return {
    id: "solvent_grade_and_volume",
    label: RUBRIC_LABELS.solvent_grade_and_volume,
    present: false,
    diagnostic:
      "Missing solvent grade and volume/concentration (e.g., anhydrous THF (5.0 mL), HPLC-grade MeCN (0.1 M), or explicit solvent-free).",
  };
}

function detectTemperature(text: string): ReproRubricItemAudit {
  // Mask melting-point characterization strings such as "mp 142-144 °C" so they don't mask missing reaction temperature.
  const scannable = text.replace(
    /\bm\.?p\.?\s*[:=]?\s*-?\d+(?:\.\d+)?(?:\s*[–-]\s*\d+(?:\.\d+)?)?\s*(?:°C|℃)\b/gi,
    " [MP] ",
  );

  const patterns: readonly RegExp[] = [
    /-?\d+(?:\.\d+)?(?:\s*[–-]\s*-?\d+(?:\.\d+)?)?\s*(?:°\s*C|℃|deg(?:rees?)?\s*C\b)/i,
    /\b\d{2,4}(?:\.\d+)?\s*K\b/,
    /\b(?:room\s+temperature|ambient\s+temperature|r\.t\.|(?:at|to|from|around|near)\s+rt\b|reflux(?:ing|ed)?|ice[-\s]?water\s+bath|ice\s+bath)\b/i,
    /(?:@\s*rt\b)/i,
    /(?:室温|回流)/,
  ];

  const evidence = firstMatch(scannable, patterns);
  return evidence
    ? {
        id: "temperature",
        label: RUBRIC_LABELS.temperature,
        present: true,
        evidence,
        diagnostic: `Reaction temperature reported (${evidence}).`,
      }
    : {
        id: "temperature",
        label: RUBRIC_LABELS.temperature,
        present: false,
        diagnostic:
          "Missing reaction temperature (e.g., 85 °C, -78 °C, 298 K, room temperature, or reflux).",
      };
}

function detectTime(text: string): ReproRubricItemAudit {
  // Mask HPLC/GC retention times (e.g., "tR = 12.4 min") so analytical retention times never satisfy reaction duration.
  const scannable = text.replace(
    /\b(?:tR|t_R|retention\s+time)\s*[:=]?\s*\d+(?:\.\d+)?\s*(?:min|mins|minutes?)\b/gi,
    " [RETENTION_TIME] ",
  );

  const patterns: readonly RegExp[] = [
    // Case-sensitive lowercase 'h' prevents matching "1H NMR" or "(s, 3H)" proton integrations.
    new RegExp(String.raw`\b${NUM_TOKEN}\s+h\b(?!\s*NMR)`),
    new RegExp(String.raw`\b${NUM_TOKEN}\s*(?:hrs?|hours?)\b`, "i"),
    new RegExp(String.raw`\b${NUM_TOKEN}\s*(?:mins?|minutes?)\b`, "i"),
    new RegExp(String.raw`\b${NUM_TOKEN}\s*(?:secs?|seconds?)\b`, "i"),
    new RegExp(String.raw`\b(?:for|after|over|within)\s+${NUM_TOKEN}\s+s\b`),
    new RegExp(String.raw`\b${NUM_TOKEN}\s*days?\b`, "i"),
    new RegExp(String.raw`\b(?:for|after|over)\s+${NUM_TOKEN}\s*d\b`, "i"),
    new RegExp(String.raw`${NUM_TOKEN}\s*(?:小时|分钟|秒|天)`),
  ];

  const evidence = firstMatch(scannable, patterns);
  if (evidence) {
    return {
      id: "time",
      label: RUBRIC_LABELS.time,
      present: true,
      evidence,
      diagnostic: `Quantitative reaction duration reported (${evidence}).`,
    };
  }

  const hasBareOvernight = /\bovernight\b|过夜/i.test(scannable);
  return {
    id: "time",
    label: RUBRIC_LABELS.time,
    present: false,
    diagnostic: hasBareOvernight
      ? 'Vague duration ("overnight") found without explicit quantitative hours (specify e.g. "overnight (14 h)").'
      : "Missing quantitative reaction duration (e.g., 12 h, 30 min, or 2 days).",
  };
}

function detectAtmosphere(text: string): ReproRubricItemAudit {
  // Exclude "air-dried" filtration drying from triggering reaction atmosphere.
  const scannable = text.replace(/\bair[-\s]?dried\b/gi, " [AIR_DRIED] ");

  const patterns: readonly RegExp[] = [
    /\b(?:under\s+(?:an?\s+)?(?:N2|Ar|nitrogen|argon|O2|oxygen|H2|hydrogen|CO2?|air|ambient\s+air)(?:\s+(?:atmosphere|balloon|protection|stream|blanket))?|(?:N2|Ar|nitrogen|argon|O2|oxygen|H2|hydrogen|CO)[-\s]+(?:atmosphere|balloon|filled\s+glove\s*box|protection))\b/i,
    /\b(?:glove\s*box|Schlenk\s+(?:line|technique|tube\s+under)|evacuated\s+and\s+backfilled\s+with\s+(?:N2|Ar|nitrogen|argon)|open\s+to\s+(?:the\s+)?air|in\s+ambient\s+air|aerobic\s+conditions|sealed\s+under\s+vacuum|pressurized\s+with\s+(?:H2|O2|CO|CO2|N2))\b/i,
    /\b\d+(?:\.\d+)?\s*(?:atm|bar|MPa|psi)\s+(?:of\s+)?(?:H2|O2|CO|CO2|N2|Ar)\b/i,
    /(?:氮气保护|氩气保护|氮气氛围|氩气氛围|氧气氛围|氢气球|手套箱|空气氛围|敞口反应)/,
  ];

  const evidence = firstMatch(scannable, patterns);
  return evidence
    ? {
        id: "atmosphere",
        label: RUBRIC_LABELS.atmosphere,
        present: true,
        evidence,
        diagnostic: `Reaction atmosphere specified (${evidence}).`,
      }
    : {
        id: "atmosphere",
        label: RUBRIC_LABELS.atmosphere,
        present: false,
        diagnostic:
          "Missing reaction atmosphere (e.g., under N2/Ar, Ar-filled glovebox, 1 atm H2, or open to air).",
      };
}

function detectWorkup(text: string): ReproRubricItemAudit {
  const patterns: readonly RegExp[] = [
    /\b(?:quenched\s+(?:with|by)|extracted\s+with|partitioned\s+between|washed\s+with\s+(?:brine|water|saturated|sat\.|aqueous|aq\.|HCl|NaHCO3|NaOH|Na2S2O3)|dried\s+over\s+(?:anhydrous\s+)?(?:Na2SO4|MgSO4|K2CO3|sodium\s+sulfate|magnesium\s+sulfate)|filtered\s+through\s+(?:a\s+(?:short\s+)?(?:pad|plug)\s+of\s+)?(?:Celite|silica|cotton|syringe\s+filter|PTFE)|concentrated\s+(?:in\s+vacuo|under\s+reduced\s+pressure)|rotary\s+evaporat(?:or|ion)|solvent\s+was\s+removed\s+(?:in\s+vacuo|under\s+reduced\s+pressure)|diluted\s+with\s+[A-Za-z0-9-]+(?:\s+and\s+(?:filtered|extracted|washed))?)\b/i,
    /(?:淬灭|萃取|饱和食盐水洗涤|无水硫酸钠干燥|无水硫酸镁干燥|硅藻土过滤|减压浓缩|旋蒸除去溶剂)/,
  ];

  const evidence = firstMatch(text, patterns);
  return evidence
    ? {
        id: "workup",
        label: RUBRIC_LABELS.workup,
        present: true,
        evidence,
        diagnostic: `Post-reaction workup step documented (${evidence}).`,
      }
    : {
        id: "workup",
        label: RUBRIC_LABELS.workup,
        present: false,
        diagnostic:
          "Missing post-reaction workup procedure (e.g., quench, extraction, drying over Na2SO4, filtration, or concentration in vacuo).",
      };
}

function detectPurification(text: string): ReproRubricItemAudit {
  // Exclude reagent pre-treatment ("freshly distilled", "recrystallized before use") from product purification.
  const scannable = text
    .replace(/\bfreshly\s+distilled\b/gi, " [REAGENT_PRETREAT] ")
    .replace(
      /\b(?:recrystallized|sublimed|distilled)\s+(?:prior\s+to|before)\s+use\b/gi,
      " [REAGENT_PRETREAT] ",
    )
    .replace(
      /\bpurified\s+by\s+distillation\s+(?:prior\s+to|before)\s+use\b/gi,
      " [REAGENT_PRETREAT] ",
    );

  const patterns: readonly RegExp[] = [
    /\b(?:(?:flash\s+)?(?:column\s+)?chromatography(?:\s+on\s+silica\s+gel)?|purified\s+(?:by|on|via)\s+(?:flash\s+)?(?:silica\s+gel|alumina|column|Biotage|CombiFlash|prep(?:arative)?[-\s]?(?:TLC|HPLC)|recrystallization|distillation|trituration|sublimation)|preparative\s+(?:TLC|HPLC)|semi[-\s]?preparative\s+HPLC|recrystallized\s+from|triturated\s+with|Kugelrohr\s+distillation|vacuum\s+distillation)\b/i,
    /\b(?:without\s+(?:further\s+)?purification|analyzed\s+directly\s+without\s+(?:isolation|purification))\b/i,
    /(?:柱层析|硅胶柱色谱|重结晶|制备薄层|制备液相|减压蒸馏纯化|打浆纯化|无需进一步纯化|不经纯化直接)/,
  ];

  const evidence = firstMatch(scannable, patterns);
  return evidence
    ? {
        id: "purification",
        label: RUBRIC_LABELS.purification,
        present: true,
        evidence,
        diagnostic: `Product purification or explicit direct crude assay documented (${evidence}).`,
      }
    : {
        id: "purification",
        label: RUBRIC_LABELS.purification,
        present: false,
        diagnostic:
          "Missing product purification method (e.g., flash silica gel chromatography with eluent ratio, recrystallization, or explicit crude assay without purification).",
      };
}

function detectYieldBasis(text: string): {
  readonly audit: ReproRubricItemAudit;
  readonly yieldBasis: YieldBasisKind;
} {
  // Strip negated isolation statements ("not isolated", "no isolated yield", "could not be isolated").
  const nonNegated = text.replace(
    /\b(?:not|no|never|without|could\s+not\s+be|cannot\s+be|unable\s+to\s+be)\s+isolated(?:\s+yield)?\b/gi,
    " [NOT_ISOLATED] ",
  );

  // 1. Explicit isolated yield OR gravimetric isolated mass paired with % yield after isolation verbs.
  const isolatedPatterns: readonly RegExp[] = [
    /\b\d+(?:\.\d+)?\s*(?:(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*)?%\s*isolated\s+yield\b/i,
    /\bisolated\s+yield\s*(?:of|:|=)?\s*\d+(?:\.\d+)?\s*(?:(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*)?%/i,
    /\bisolated\s+in\s+\d+(?:\.\d+)?\s*(?:(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*)?%\s*yield\b/i,
    new RegExp(
      String.raw`\b(?:afford(?:ed|ing)?|gave|yielded|obtained|furnished)\b[^.;]{0,110}?\(\s*${NUM_TOKEN}\s*(?:mg|g|kg)\s*,\s*(?:${NUM_TOKEN}\s*(?:mmol|mol)\s*,\s*)?\d+(?:\.\d+)?\s*(?:(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*)?%(?:\s*(?:isolated\s+)?yield)?`,
      "i",
    ),
    /(?:分离产率|分离收率)\s*[:：为]?\s*\d+(?:\.\d+)?/,
  ];

  const isolatedEvidence = firstMatch(nonNegated, isolatedPatterns);
  if (isolatedEvidence) {
    return {
      yieldBasis: "isolated",
      audit: {
        id: "yield_basis",
        label: RUBRIC_LABELS.yield_basis,
        present: true,
        evidence: isolatedEvidence,
        diagnostic: `Explicit isolated yield basis reported (${isolatedEvidence}).`,
      },
    };
  }

  // 2. Quantitative NMR yield (1H / 19F / 31P / qNMR).
  const nmrYieldPatterns: readonly RegExp[] = [
    /\b(?:\d+(?:\.\d+)?\s*(?:(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*)?%\s*)?(?:1H|19F|31P|13C|¹H|¹⁹F|³¹P|q)?[-\s]*NMR\s+yield\b/i,
    /\byield(?:s)?\s+(?:was|were|of\s+\d+(?:\.\d+)?%\s+)?determined\s+by\s+(?:1H|19F|31P|¹H|¹⁹F|q)?[-\s]*NMR\b/i,
    /(?:核磁产率|核磁收率)/,
  ];
  const nmrEvidence = firstMatch(nonNegated, nmrYieldPatterns);
  if (nmrEvidence) {
    return {
      yieldBasis: "nmr",
      audit: {
        id: "yield_basis",
        label: RUBRIC_LABELS.yield_basis,
        present: true,
        evidence: nmrEvidence,
        diagnostic: `Analytical NMR yield basis reported (${nmrEvidence}).`,
      },
    };
  }

  // 3. GC / GC-FID / GC-MS yield.
  const gcYieldPatterns: readonly RegExp[] = [
    /\b(?:\d+(?:\.\d+)?\s*(?:(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*)?%\s*)?GC(?:[-\s]?(?:FID|MS|TCD))?\s+yield\b/i,
    /\byield(?:s)?\s+(?:was|were|of\s+\d+(?:\.\d+)?%\s+)?determined\s+by\s+GC(?:[-\s]?(?:FID|MS|TCD))?\b/i,
    /(?:气相产率|GC\s*产率|GC\s*收率)/i,
  ];
  const gcEvidence = firstMatch(nonNegated, gcYieldPatterns);
  if (gcEvidence) {
    return {
      yieldBasis: "gc",
      audit: {
        id: "yield_basis",
        label: RUBRIC_LABELS.yield_basis,
        present: true,
        evidence: gcEvidence,
        diagnostic: `Analytical GC yield basis reported (${gcEvidence}).`,
      },
    };
  }

  // 4. HPLC / LC-MS / UPLC yield.
  const hplcYieldPatterns: readonly RegExp[] = [
    /\b(?:\d+(?:\.\d+)?\s*(?:(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*)?%\s*)?(?:U?HPLC|UPLC|LC[-\s]?MS)\s+yield\b/i,
    /\byield(?:s)?\s+(?:was|were|of\s+\d+(?:\.\d+)?%\s+)?determined\s+by\s+(?:U?HPLC|UPLC|LC[-\s]?MS)\b/i,
    /(?:液相产率|HPLC\s*产率|HPLC\s*收率)/i,
  ];
  const hplcEvidence = firstMatch(nonNegated, hplcYieldPatterns);
  if (hplcEvidence) {
    return {
      yieldBasis: "hplc",
      audit: {
        id: "yield_basis",
        label: RUBRIC_LABELS.yield_basis,
        present: true,
        evidence: hplcEvidence,
        diagnostic: `Analytical HPLC/LC yield basis reported (${hplcEvidence}).`,
      },
    };
  }

  // Check if an unqualified "% yield" was written without specifying isolated vs NMR/GC/HPLC.
  const hasBareYield =
    /\b\d+(?:\.\d+)?\s*%\s*yield\b|\byield\s*(?:of|:|=)\s*\d+(?:\.\d+)?\s*%|(?:产率|收率)\s*[:：为]?\s*\d+/i.test(
      text,
    );

  return {
    yieldBasis: hasBareYield ? "unspecified" : "none",
    audit: {
      id: "yield_basis",
      label: RUBRIC_LABELS.yield_basis,
      present: false,
      diagnostic: hasBareYield
        ? "Ambiguous yield reported without basis: explicitly state whether yield is isolated (with product mass) or analytical (NMR / GC / HPLC with internal standard)."
        : "Missing product yield and basis (isolated vs NMR / GC / HPLC).",
    },
  };
}

function detectReplicateErrorBars(text: string): ReproRubricItemAudit {
  // Mask racemic descriptors "(±)-" and ambient temperature / pH tolerances ("23 ± 2 °C", "pH 7.4 ± 0.1")
  // so they never masquerade as replicate yield/measurement error bars.
  const scannable = text
    .replace(/\(\s*(?:±|\+\/-|\\pm)\s*\)\s*-/g, " [RACEMIC] ")
    .replace(
      /-?\d+(?:\.\d+)?\s*(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*(?:°\s*C|℃|K\b|°F)/gi,
      " [TEMP_TOL] ",
    )
    .replace(
      /\bpH\s*\d+(?:\.\d+)?\s*(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?/gi,
      " [PH_TOL] ",
    );

  const patterns: readonly RegExp[] = [
    // Numeric outcome ± uncertainty (e.g., "94 ± 2%", "88.4 ± 1.5 %", "79.1 ± 1.8 mg", "92% (± 2%)")
    /\b\d+(?:\.\d+)?\s*%?\s*(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*(?:%|\b(?:mg|g|mmol)\b)/i,
    /\b\d+(?:\.\d+)?\s*%\s*\(\s*(?:±|\+\/-|\\pm)\s*\d+(?:\.\d+)?\s*%?\s*\)/i,
    // Explicit SD / SEM / RSD / 95% CI statistics
    /\b(?:SD|s\.d\.|SEM|s\.e\.m\.|RSD|std\.?\s*dev\.?)\s*(?:=|:|of)\s*\d+(?:\.\d+)?\s*%?/i,
    /\b(?:mean|average)\s*(?:±|\+\/-|\\pm)\s*(?:SD|s\.d\.|SEM|s\.e\.m\.)\b/i,
    /\b95%\s*(?:CI|confidence\s+interval)\s*[:=[\(]?\s*\d+(?:\.\d+)?/i,
    /(?:标准差|相对标准偏差)\s*[:：=为]?\s*\d+(?:\.\d+)?/,
  ];

  const evidence = firstMatch(scannable, patterns);
  return evidence
    ? {
        id: "replicate_error_bars",
        label: RUBRIC_LABELS.replicate_error_bars,
        present: true,
        evidence,
        diagnostic: `Replicate dispersion / error bar reported (${evidence}).`,
      }
    : {
        id: "replicate_error_bars",
        label: RUBRIC_LABELS.replicate_error_bars,
        present: false,
        diagnostic:
          "Missing replicate error bars (e.g., 91 ± 2%, n = 3 independent runs, or RSD = 1.8%).",
      };
}

function classifyGrade(score: number): ReproducibilityGrade {
  if (score >= 90) return "gold_standard";
  if (score >= 75) return "reproducible";
  if (score >= 50) return "needs_detail";
  return "insufficient";
}

/**
 * Deterministically audits an experimental procedure paragraph against the
 * 12-point experimental reproducibility rubric, returning a normalized `0..100`
 * score, missing item IDs/labels, detected yield basis, and per-criterion evidence.
 */
export function scoreExperimentalReproducibility(
  paragraph: string,
): ExperimentalReproducibilityReport {
  const normalized = typeof paragraph === "string" ? cleanWhitespace(paragraph) : "";

  if (normalized.length === 0) {
    const emptyRubric: ReproRubricItemAudit[] = EXPERIMENTAL_REPRO_RUBRIC_IDS.map((id) => ({
      id,
      label: RUBRIC_LABELS[id],
      present: false,
      diagnostic: `Empty procedure paragraph: missing ${RUBRIC_LABELS[id].toLowerCase()}.`,
    }));

    return {
      score: 0,
      earnedPoints: 0,
      maxPoints: 12,
      grade: "insufficient",
      yieldBasis: "none",
      missingItems: [...EXPERIMENTAL_REPRO_RUBRIC_IDS],
      missingItemLabels: EXPERIMENTAL_REPRO_RUBRIC_IDS.map((id) => RUBRIC_LABELS[id]),
      presentItems: [],
      rubric: emptyRubric,
    };
  }

  const yieldEvaluation = detectYieldBasis(normalized);

  const rubric: readonly ReproRubricItemAudit[] = [
    detectMolarScale(normalized),
    detectMassOrVolume(normalized),
    detectReagentPurityOrSource(normalized),
    detectCatalystLoading(normalized),
    detectSolventGradeAndVolume(normalized),
    detectTemperature(normalized),
    detectTime(normalized),
    detectAtmosphere(normalized),
    detectWorkup(normalized),
    detectPurification(normalized),
    yieldEvaluation.audit,
    detectReplicateErrorBars(normalized),
  ];

  const presentItems: ReproRubricItemId[] = [];
  const missingItems: ReproRubricItemId[] = [];
  const missingItemLabels: string[] = [];

  for (const item of rubric) {
    if (item.present) {
      presentItems.push(item.id);
    } else {
      missingItems.push(item.id);
      missingItemLabels.push(item.label);
    }
  }

  const earnedPoints = presentItems.length;
  const score = Math.round((earnedPoints / 12) * 100);

  return {
    score,
    earnedPoints,
    maxPoints: 12,
    grade: classifyGrade(score),
    yieldBasis: yieldEvaluation.yieldBasis,
    missingItems,
    missingItemLabels,
    presentItems,
    rubric,
  };
}

/**
 * Aggregates 12-point experimental reproducibility reports across multiple
 * experimental paragraphs (e.g., an SI General Procedure + substrate entries).
 */
export function scoreExperimentalCorpusReproducibility(
  paragraphs: readonly string[],
): CorpusReproducibilitySummary {
  const missingFrequency: Record<ReproRubricItemId, number> = {
    molar_scale: 0,
    mass_or_volume: 0,
    reagent_purity_or_source: 0,
    catalyst_loading: 0,
    solvent_grade_and_volume: 0,
    temperature: 0,
    time: 0,
    atmosphere: 0,
    workup: 0,
    purification: 0,
    yield_basis: 0,
    replicate_error_bars: 0,
  };

  if (!Array.isArray(paragraphs) || paragraphs.length === 0) {
    return {
      paragraphCount: 0,
      meanScore: 0,
      minScore: 0,
      maxScore: 0,
      missingFrequency,
      reports: [],
    };
  }

  const reports = paragraphs.map((p) => scoreExperimentalReproducibility(p));
  let sum = 0;
  let minScore = 100;
  let maxScore = 0;

  for (const report of reports) {
    sum += report.score;
    if (report.score < minScore) minScore = report.score;
    if (report.score > maxScore) maxScore = report.score;
    for (const missingId of report.missingItems) {
      missingFrequency[missingId] += 1;
    }
  }

  return {
    paragraphCount: reports.length,
    meanScore: Math.round((sum / reports.length) * 100) / 100,
    minScore,
    maxScore,
    missingFrequency,
    reports,
  };
}
