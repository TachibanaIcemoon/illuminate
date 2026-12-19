import {
  ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
  type CompoundSpectralFingerprint,
  type LiteratureSpectrumHandoffPayload,
  type MeasuredPeakComparisonInput,
  type NmrPeakShift,
  type PeakMatchEntry,
  type SpectrumFingerprintMatchReport,
} from "./advancedLookupContracts.js";

export {
  ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
  type CompoundSpectralFingerprint,
  type LiteratureSpectrumHandoffPayload,
  type MeasuredPeakComparisonInput,
  type NmrPeakShift,
  type PeakMatchEntry,
  type SpectrumFingerprintMatchReport,
};

export interface SpectralFingerprintSourceInput {
  readonly sourceRef: string;
  readonly paperId?: string;
  readonly paperTitle: string;
  readonly pageNumber?: number;
  readonly text: string;
}

export interface PeakMatchToleranceOptions {
  readonly tolerancePpm?: number;
  readonly toleranceMin?: number;
  readonly toleranceMzPpm?: number;
  readonly toleranceCm1?: number;
}

const SESSION_STORAGE_KEY = "illuminate:pending-literature-spectrum-handoff";
const HANDOFF_TTL_MS = 120_000;

/**
 * Curated deterministic SMILES lookup for common reference compounds encountered
 * in catalysis, biomass conversion, and organic characterization SI sections.
 * Never guesses or fabricates SMILES for unknown compound labels.
 */
const KNOWN_COMPOUND_SMILES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly smiles: string;
}> = [
  { pattern: /\b(?:2,5-diformylfuran|DFF)\b/i, smiles: "O=CC1=CC=C(C=O)O1" },
  {
    pattern: /\b(?:5-hydroxymethylfurfural|5-hydroxymethyl-2-furaldehyde|HMF)\b/i,
    smiles: "OCC1=CC=C(C=O)O1",
  },
  {
    pattern: /\b(?:2,5-furandicarboxylic\s+acid|FDCA)\b/i,
    smiles: "OC(=O)C1=CC=C(C(=O)O)O1",
  },
  {
    pattern: /\b(?:5-hydroxymethyl-2-furancarboxylic\s+acid|HMFCA)\b/i,
    smiles: "OCC1=CC=C(C(=O)O)O1",
  },
  {
    pattern: /\b(?:5-formyl-2-furancarboxylic\s+acid|FFCA)\b/i,
    smiles: "O=CC1=CC=C(C(=O)O)O1",
  },
  { pattern: /\bfurfuryl\s+alcohol\b/i, smiles: "OCC1=CC=CO1" },
  { pattern: /\bfurfural\b/i, smiles: "O=CC1=CC=CO1" },
  {
    pattern: /\b2,5-bis\(hydroxymethyl\)furan\b|\bBHMF\b/i,
    smiles: "OCC1=CC=C(CO)O1",
  },
  { pattern: /\bbenzophenone\b/i, smiles: "O=C(c1ccccc1)c2ccccc2" },
  { pattern: /\bbenzhydrol\b/i, smiles: "OC(c1ccccc1)c2ccccc2" },
  { pattern: /\bacetophenone\b/i, smiles: "CC(=O)c1ccccc1" },
  { pattern: /\bbenzaldehyde\b/i, smiles: "O=Cc1ccccc1" },
  { pattern: /\bbenzyl\s+alcohol\b/i, smiles: "OCc1ccccc1" },
  { pattern: /\bbenzoic\s+acid\b/i, smiles: "OC(=O)c1ccccc1" },
  { pattern: /\b4-methoxybiphenyl\b/i, smiles: "COc1ccc(-c2ccccc2)cc1" },
  { pattern: /\bbiphenyl\b/i, smiles: "c1ccc(-c2ccccc2)cc1" },
  { pattern: /\baniline\b/i, smiles: "Nc1ccccc1" },
];

const GENERIC_SECTION_HEADER_RE =
  /^(?:supporting\s+information|supplementary\s+(?:information|material|data)|experimental(?:\s+section|\s+procedures?)?|general\s+(?:information|procedure|methods|remarks)|materials?\s+and\s+methods?|characterization(?:\s+data|\s+of\s+products?)?|spectral\s+data|analytical\s+data|nmr\s+spectra|hplc\s+(?:traces|data|analysis)|product\s+characterization|references|table\s+s?\d+|figure\s+s?\d+|scheme\s+s?\d+|表征数据|实验部分|补充材料)$/i;

const PHYSICAL_OR_WORKUP_LINE_RE =
  /^(?:(?:white|off-white|yellow|pale\s+yellow|light\s+yellow|dark\s+yellow|brown|orange|red|green|blue|colorless|colourless|clear|crystalline|amorphous)\s+(?:solid|powder|crystals?|oil|liquid|gum|foam|syrup)|yield\b|isolated\s+yield\b|purified\s+by\b|flash\s+(?:column\s+)?chromatography\b|silica\s+gel\b|eluent\b|m\.?p\.?\b|mp\b|r_?f\b|tlc\b|\[α\]|anal\.\s*calcd|elem\.\s*anal)/i;

const PROSE_SENTENCE_VERB_RE =
  /\b(?:was\s+(?:stirred|added|heated|cooled|extracted|washed|dried|filtered|concentrated|purified|dissolved|charged)|were\s+(?:stirred|added|heated|combined|dissolved|charged)|reaction\s+mixture|round-bottom(?:ed)?\s+flask|schlenk\s+tube|under\s+(?:nitrogen|argon|oxygen))\b/i;

const MODALITY_LINE_START_RE =
  /^(?:(?:1|¹)\s*H\s*(?:[-\s]?NMR)\b|(?:13|¹³)\s*C(?:\s*\{\s*(?:1|¹)\s*H\s*\})?\s*(?:[-\s]?NMR)\b|(?:19|¹⁹)\s*F(?:\s*\{\s*(?:1|¹)\s*H\s*\})?\s*[-\s]?NMR\b|(?:31|³¹)\s*P(?:\s*\{\s*(?:1|¹)\s*H\s*\})?\s*[-\s]?NMR\b|HRMS\b|LRMS\b|ESI-?TOF\b|ESI-?MS\b|EI-?MS\b|MALDI-?TOF\b|MS\s*\(|FT-?IR\b|ATR-?IR\b|IR\s*[:(]|(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\b|(?:(?:major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s+)?(?:retention\s+times?\b|t_?R\d*\s*(?:[,_-]\s*(?:major|minor)\b|\([^()]{1,25}\))?\s*[:=]|RT\d*\s*(?:\([^()]{1,25}\)\s*)?[:=]))/i;

const ANY_MODALITY_TEST_RE =
  /(?:^|(?<![A-Za-z0-9]))(?:(?:1|¹)\s*H\s*[-\s]?NMR|(?:13|¹³)\s*C(?:\s*\{\s*(?:1|¹)\s*H\s*\})?\s*[-\s]?NMR|(?:19|¹⁹)\s*F(?:\s*\{\s*(?:1|¹)\s*H\s*\})?\s*[-\s]?NMR|(?:31|³¹)\s*P(?:\s*\{\s*(?:1|¹)\s*H\s*\})?\s*[-\s]?NMR|HRMS|LRMS|ESI-?TOF|ESI-?MS|EI-?MS|MALDI-?TOF|FT-?IR|ATR-?IR|IR\s*\([^)]*\)|IR\s*:\s*[νv]|(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC)|(?:Chiral\s+)?GC(?:-?(?:MS|FID|TCD))?\s*[:(]|retention\s+times?(?:\s+(?:t_?R|RT))?\s*(?:[:=]|is\b)|(?:t_?R\d*|RT\d*)\s*(?:[,_-]\s*(?:major|minor)\b|\([^()]{1,25}\))?\s*[:=]\s*\d+(?:\.\d+)?\s*min)\b/i;

const MULTIPLICITY_TOKEN_RE =
  /^(?:(?:(?:br\.?|broad|app\.?|appt\.?|apparent|ovlp\.?|overlapping)\s+)+)?(?:s|d|t|q|p|m|br|pent|quint|quintet|sext|sextet|sept|septet|hept|heptet|oct|octet|non|nonet|singlet|doublet|triplet|quartet|multiplet|dd|dt|td|tt|dq|qd|dp|pd|tq|qt|qq|dm|md|tm|qm|ddd|ddt|dtd|tdd|ddq|dqd|qdd|dtq|qtd|qdt|tdq|tdt|dtt|ttd|dquint|dsept|dhept|tquint|dddd|dddt|dtdt|tddd|dddq|ddqd|dqdd|qddd|ABq|AB\s+q|AB\s+quartet|AB|AX|ABX|AA'BB'|AA'XX'|brs|bs|brd|bd|brt|bt|brq|bq|brm|bm|brdd)$/i;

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
};

const SUBSCRIPT_CHAR_MAP: Readonly<Record<string, string>> = {
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
  "₊": "+",
  "₋": "-",
};

function mapSuperscriptDigits(value: string): string {
  return value.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (ch) => SUPERSCRIPT_DIGIT_MAP[ch] ?? ch);
}

function roundTo(num: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Normalizes PDF copy/paste artifacts, JATS/HTML markup (`<sup>1</sup>H NMR`,
 * `<sup>13</sup>C NMR`, `CDCl<sub>3</sub>`, `DMSO-<i>d</i><sub>6</sub>`),
 * Unicode superscripts/subscripts (`¹H`, `¹³C{¹H}`, `CDCl₃`, `DMSO-d₆`, `CD₃OD`, `D₂O`, `cm⁻¹`),
 * unicode minus, symbol-font delta, and non-breaking spaces while preserving line breaks.
 */
function normalizeSpectralText(raw: string): string {
  return (
    raw
      .replace(/\r\n?/g, "\n")
      // Preserve paragraph/line breaks for block-level JATS/HTML elements
      .replace(/<\/?(?:jats:)?(?:p|sec|title|div|tr|li|br)\b[^<>]*>/gi, "\n")
      // Strip bibliographic/footnote xrefs like <xref ref-type="bibr">12</xref>
      .replace(
        /<(?:jats:)?xref\b[^<>]*ref-type=["'](?:bibr|fn)["'][^<>]*>[\s\S]*?<\/(?:jats:)?xref>/gi,
        "",
      )
      // Unwrap nested inline formatting tags before handling <sup> / <sub>
      .replace(
        /<\/?(?:jats:)?(?:i|italic|b|bold|em|strong|u|underline|sc|small|span|font|chem-struct|inline-formula|mml:[a-z]+)\b[^<>]*>/gi,
        "",
      )
      // Convert JATS/HTML <sup>...</sup> for isotopes, unit exponents, and ion charges
      .replace(
        /<(?:jats:)?sup\b[^<>]*>([\s\S]*?)<\/(?:jats:)?sup>/gi,
        (_full, innerRaw: string, offset: number, str: string) => {
          const inner = innerRaw.replace(/<\/?[A-Za-z][^<>]*>/g, "").trim();
          if (!inner) return "";
          if (/^[−-]\s*\d+$/.test(inner)) {
            return `-${inner.replace(/^[−-]\s*/, "")}`;
          }
          if (/^\d*[+−-]+$/.test(inner)) {
            return inner.replace(/−/g, "-");
          }
          if (/^\d+$/.test(inner)) {
            const after = str.slice(offset + _full.length);
            if (/^[A-Za-z]/.test(after)) {
              return inner;
            }
            return " ";
          }
          return inner;
        },
      )
      // Convert JATS/HTML <sub>...</sub> (e.g. CDCl<sub>3</sub> -> CDCl3, t<sub>R</sub> -> tR)
      .replace(/<(?:jats:)?sub\b[^<>]*>([\s\S]*?)<\/(?:jats:)?sub>/gi, (_full, innerRaw: string) =>
        innerRaw.replace(/<\/?[A-Za-z][^<>]*>/g, "").trim(),
      )
      // Strip any remaining XML/JATS/HTML tags (requiring tag name starting with letter so `< 2%` is untouched)
      .replace(/<\/?[A-Za-z][A-Za-z0-9:-]*(?:\s+[^<>]*?)?>/g, "")
      // Decode common XML/HTML entities
      .replace(/&(?:delta|#948|#x0*3b4);/gi, "δ")
      .replace(/&(?:Delta|#916|#x0*394);/g, "Δ")
      .replace(/&(?:nu|#957|#x0*3bd);/gi, "ν")
      .replace(/&(?:lambda|#955|#x0*3bb);/gi, "λ")
      .replace(/&(?:alpha|#945|#x0*3b1);/gi, "α")
      .replace(/&(?:beta|#946|#x0*3b2);/gi, "β")
      .replace(/&(?:gamma|#947|#x0*3b3);/gi, "γ")
      .replace(/&(?:mu|#956|#x0*3bc);/gi, "μ")
      .replace(/&(?:deg|#176|#x0*b0);/gi, "°")
      .replace(/&(?:plusmn|#177|#x0*b1);/gi, "±")
      .replace(/&(?:minus|#8722|#x2212);/gi, "-")
      .replace(/&(?:ndash|#8211|#x2013);/gi, "–")
      .replace(/&(?:mdash|#8212|#x2014);/gi, "—")
      .replace(/&(?:nbsp|#160|#x0*a0);/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&amp;/gi, "&")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ")
      .replace(/\ufb01/g, "fi")
      .replace(/\ufb02/g, "fl")
      .replace(/\ufb00/g, "ff")
      .replace(/\ufb03/g, "ffi")
      .replace(/\ufb04/g, "ffl")
      .replace(/[\ufb05\ufb06]/g, "st")
      // Mathematical alphanumeric italic/bold symbols from TeX/PDF fonts (e.g. 𝐽, 𝑑, 𝛿, 𝜈)
      .replace(/[\u{1D400}-\u{1D7FF}]/gu, (ch) => ch.normalize("NFKC"))
      // Normalize Unicode minus, hyphen, non-breaking hyphen, and figure dash
      .replace(/[\u2010\u2011\u2012\u2212−]/g, "-")
      // Unit exponents (cm⁻¹, 1682cm⁻¹, min⁻¹, s⁻¹, h⁻¹)
      .replace(
        /(\d)(cm|min|s|h)\s*[⁻-]\s*([⁰¹²³⁴⁵⁶⁷⁸⁹]+|\d+\b)/gi,
        (_m, digit: string, unit: string, exp: string) =>
          `${digit} ${unit}-${mapSuperscriptDigits(exp)}`,
      )
      .replace(
        /\b(cm|min|s|h)\s*[⁻-]\s*([⁰¹²³⁴⁵⁶⁷⁸⁹]+|\d+\b)/gi,
        (_m, unit: string, exp: string) =>
          `${unit}-${mapSuperscriptDigits(exp)}`,
      )
      .replace(/cm\s*[-–]\s*1\b/gi, "cm-1")
      // Isotope & coupling superscripts preceding letters (¹H, ¹ H NMR, ¹³C, ¹³ C, {¹H}, {¹ H}, ¹⁹F, ³¹P, ³J)
      .replace(
        /([⁰¹²³⁴⁵⁶⁷⁸⁹]+)\s+(?=(?:H|C|F|P|N|B|Si|Li)\b(?:\s*\{|\s*[-\s]?NMR\b|\s*\}))/gi,
        (_m, digits: string) => mapSuperscriptDigits(digits),
      )
      .replace(
        /(\{\s*)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)\s+(?=[A-Za-z]\s*\})/g,
        (_m, brace: string, digits: string) =>
          `${brace}${mapSuperscriptDigits(digits)}`,
      )
      .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+)\s+(?=J\b)/g, (_m, digits: string) =>
        mapSuperscriptDigits(digits),
      )
      .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+)(?=[A-Za-z])/g, (_m, digits: string) =>
        mapSuperscriptDigits(digits),
      )
      // Ion charge superscripts ([M + H]⁺, [M + Na]⁺, [M − H]⁻, [M + 2H]²⁺, C₆H₆O₃Na⁺, ESI⁺)
      .replace(
        /([⁰¹²³⁴⁵⁶⁷⁸⁹]+)([⁺⁻])/g,
        (_m, digits: string, sign: string) =>
          `${mapSuperscriptDigits(digits)}${sign === "⁺" ? "+" : "-"}`,
      )
      .replace(/⁺/g, "+")
      .replace(/⁻/g, "-")
      // Subscript digits & signs (CDCl₃ -> CDCl3, DMSO-d₆ -> DMSO-d6, CD₂Cl₂ -> CD2Cl2, CD₃OD -> CD3OD, CD₃CN -> CD3CN, D₂O -> D2O, C₆D₆ -> C6D6, THF-d₈ -> THF-d8)
      .replace(/([A-Za-z)])\s+([₀₁₂₃₄₅₆₇₈₉]+)/g, "$1$2")
      .replace(/([₀₁₂₃₄₅₆₇₈₉]+)\s+(?=[A-Z][a-z]?\s*[₀₁₂₃₄₅₆₇₈₉])/g, "$1")
      .replace(/[₀₁₂₃₄₅₆₇₈₉₊₋]/g, (ch) => SUBSCRIPT_CHAR_MAP[ch] ?? ch)
      .replace(/ν\u2098\u2090\u2093/gi, "νmax")
      .replace(/t\u1d63\b/gi, "tR")
      .replace(/δ\u2095\b/g, "δH")
      .replace(/[\uF064\u1E9F]/g, "δ")
      .replace(/\uF06E/g, "ν")
      .replace(/\u00B5/g, "μ")
  );
}

function slugifyIdPart(value: string): string {
  const ascii = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii) return ascii.slice(0, 32);
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return `h${Math.abs(hash).toString(36)}`;
}

function resolveKnownSmiles(
  compoundName: string,
  blockText: string,
): string | undefined {
  const explicitMatch = /\bSMILES\s*[:=]\s*([^\s,;；。]+)/i.exec(blockText);
  if (explicitMatch?.[1] && explicitMatch[1].length >= 2) {
    return explicitMatch[1].trim();
  }
  for (const entry of KNOWN_COMPOUND_SMILES) {
    if (entry.pattern.test(compoundName)) {
      return entry.smiles;
    }
  }
  return undefined;
}

function sanitizeCandidateHeading(raw: string): string | undefined {
  let candidate = cleanWhitespace(raw)
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*{1,2}(.+?)\*{1,2}$/, "$1")
    .replace(/^(?:[-•*]\s+)/, "")
    .replace(/^(?:section\s+)?s?\d+(?:\.\d+)*[.)]\s+/i, "")
    .replace(
      /^(?:synthesis\s+of|preparation\s+of|characterization\s+(?:data\s+)?(?:of|for)|data\s+for)\s+/i,
      "",
    )
    .replace(/[\s.:;—–-]+$/, "")
    .trim();

  // Strip trailing physical appearance / yield descriptor after colon or period, e.g.
  // "5-Hydroxymethylfurfural (HMF): Pale yellow oil (92% yield)" -> "5-Hydroxymethylfurfural (HMF)"
  const colonIdx = candidate.search(/[:：]/);
  if (colonIdx > 1) {
    const beforeColon = candidate.slice(0, colonIdx).trim();
    const afterColon = candidate.slice(colonIdx + 1).trim();
    if (
      !afterColon ||
      PHYSICAL_OR_WORKUP_LINE_RE.test(afterColon) ||
      /\b(?:\d+(?:\.\d+)?\s*(?:mg|g|mmol|%)|yield|solid|oil|liquid|powder|crystals?|foam|syrup|gum)\b/i.test(
        afterColon,
      )
    ) {
      // Preserve numbering prefixes like "3a: 2,5-Diformylfuran" when beforeColon is just "3a"
      if (!/^[A-Za-z]?\d+[a-z]?$/i.test(beforeColon)) {
        candidate = beforeColon;
      }
    }
  }

  // Unwrap residual bold markers
  candidate = candidate.replace(/\*\*/g, "").trim();

  if (!candidate || candidate.length < 2 || candidate.length > 95) {
    return undefined;
  }
  if (GENERIC_SECTION_HEADER_RE.test(candidate)) {
    return undefined;
  }
  if (PHYSICAL_OR_WORKUP_LINE_RE.test(candidate)) {
    return undefined;
  }
  if (MODALITY_LINE_START_RE.test(candidate)) {
    return undefined;
  }
  if (ANY_MODALITY_TEST_RE.test(candidate)) {
    return undefined;
  }
  if (PROSE_SENTENCE_VERB_RE.test(candidate)) {
    return undefined;
  }
  if (/\b(?:\d{2,4}\s*MHz|calcd\.?\s+for|cm-1|ν_?max)\b/i.test(candidate)) {
    return undefined;
  }
  if (
    /\b(?:NMR|HRMS|LRMS|HPLC|UPLC|UHPLC|GC-FID|GC-TCD|LC-MS|GC-MS|Chiral\s+GC|FT-?IR|ATR-?IR|UV-Vis|spectroscop(?:ic|y)|spectral\s+characterization)\b/i.test(
      candidate,
    )
  ) {
    return undefined;
  }
  // Reject numbered section titles (e.g. "3.2 Product Spectral Characterization", "2.1 Experimental Section")
  // and multi-column reaction screening table rows / headers (e.g. "3 HMF DFF Au-Pd/TiO2 1,4-Dioxane 90 5 89.5%")
  if (
    /^\d+\.\d+\b\s+[A-Za-z\u4e00-\u9fff]/.test(candidate) ||
    /\bEntry\s+(?:Substrate|Reactant|Catalyst|Solvent|Temp|Time|Yield)\b/i.test(candidate) ||
    (/^\d{1,2}\s+\S+\s+\S+\s+\S+/.test(candidate) && /\b\d+(?:\.\d+)?\s*%\s*$/.test(candidate))
  ) {
    return undefined;
  }
  // Reject wrapped NMR/HRMS/stoichiometry continuation fragments (e.g. "4.36 (d, J = 5.7 Hz, 4H)", "(2C), 119.3", "Hz, 2H), 6.50")
  if (
    /^-?\d+\.\d+\s*(?:[,;(]|[-–~])/.test(candidate) ||
    /\bJ\s*=\s*\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?)*\s*Hz\b/i.test(candidate) ||
    /\b\d+(?:\.\d+)?\s*Hz\b|^Hz\s*[,)]/i.test(candidate) ||
    /(?:^|[(,\s])\d+(?:\.\d+)?\s*H\s*[),]/i.test(candidate) ||
    /^\(\s*\d+\s*C\s*\)/i.test(candidate) ||
    /\bm\/z\b|\[M[^\]]*\][+-]?/i.test(candidate) ||
    /\(\s*(?:\d+\s*H\b|(?:(?:br\.?|app\.?|appt\.?)\s+)?(?:s|d|t|q|m|dd|dt|td|tt|dq|qd|ddd|ABq|hept|sept|pent|quint|sext|brs|brd|brt|brm)\s*[,)])/i.test(
      candidate,
    ) ||
    /\b(?:calcd|calculated|found|obsd|observed)\b[\s.:,=]*\d{2,5}\.\d+/i.test(
      candidate,
    )
  ) {
    return undefined;
  }
  // Must contain at least one letter or CJK character
  if (!/[A-Za-z\u4e00-\u9fff]/.test(candidate)) {
    return undefined;
  }
  return candidate;
}

/**
 * Attempts to detect an inline compound heading at the start of a line that also
 * contains physical/spectral characterization, e.g.:
 *   `2,5-Diformylfuran (DFF): White solid (93%). 1H NMR (400 MHz, CDCl3) ...`
 *   `Product 3a. 1H NMR (500 MHz, DMSO-d6) ...`
 */
function extractInlineHeadingFromLine(line: string): string | undefined {
  const trimmed = line.trim();
  if (!trimmed || MODALITY_LINE_START_RE.test(trimmed)) {
    return undefined;
  }

  // Also support "... to afford 2,5-Diformylfuran (DFF) as a white solid"
  const affordMatch =
    /\bafford(?:ed|ing|s)?\s+([A-Za-z0-9,\s()'-]{3,65}?)(?:\s+as\s+a\b|\s+in\s+\d|\s*\(\d|[.;:])/i.exec(
      trimmed,
    );
  if (affordMatch?.[1]) {
    const cleaned = sanitizeCandidateHeading(affordMatch[1]);
    if (cleaned) return cleaned;
  }

  // Split at first `:` or `. ` or ` — ` outside parentheses
  let depth = 0;
  for (let i = 0; i < Math.min(trimmed.length, 110); i += 1) {
    const ch = trimmed[i];
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const isColon = ch === ":" || ch === "：";
      const isDotSpace =
        ch === "." &&
        i + 1 < trimmed.length &&
        /\s/.test(trimmed[i + 1] ?? "") &&
        // Do not split at numbering prefix like `3a.` if followed by compound name before `:`
        i >= 2;
      const isDashSpace =
        (ch === "—" || ch === "–" || ch === "-") &&
        i > 2 &&
        /\s/.test(trimmed[i - 1] ?? "") &&
        /\s/.test(trimmed[i + 1] ?? "");

      if (isColon || isDotSpace || isDashSpace) {
        const prefix = trimmed.slice(0, i);
        const rest = trimmed.slice(i + 1).trim();
        // If `3a. 2,5-Diformylfuran (DFF): 1H NMR...`, skip the `3a.` dot and split at `:`
        if (isDotSpace && /^[A-Za-z]?\d+[a-z]?$/i.test(prefix.trim())) {
          continue;
        }
        if (!rest) return undefined;
        const candidate = sanitizeCandidateHeading(prefix);
        if (candidate) return candidate;
        break;
      }
    }
  }
  return undefined;
}

type ModalityKey = "h1" | "c13" | "hrms" | "ir" | "hplc";

function detectModalitiesInLine(line: string): Set<ModalityKey> {
  const found = new Set<ModalityKey>();
  if (/\b1H\s*[-\s]?NMR\b/i.test(line)) found.add("h1");
  if (/\b13C(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR\b/i.test(line)) found.add("c13");
  if (/\b(?:HRMS|LRMS|ESI-?TOF|ESI-?MS|EI-?MS|MALDI-?TOF)\b|\bMS\s*\(/i.test(line)) {
    found.add("hrms");
  }
  if (/\b(?:FT-?IR|ATR-?IR|IR)\b[^.\n]{0,80}?(?:cm-1|ν_?max|vmax)/i.test(line)) {
    found.add("ir");
  }
  if (
    /\b(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC)\b/i.test(line) ||
    (/\b(?:Chiral\s+)?GC(?:-?(?:MS|FID|TCD))?\b/i.test(line) &&
      !/\bGC\s+yield\b/i.test(line) &&
      (/(?:[:(]|\b(?:t_?R|RT|retention\s+times?)\b|\b\d+(?:\.\d+)?\s*min\b)/i.test(
        line,
      ))) ||
    /\b(?:retention\s+times?(?:\s+(?:t_?R|RT))?|t_?R\d*)\s*(?:[,_-]\s*(?:major|minor)\b|\([^()]{1,25}\))?\s*(?:=|:|\bis\b)\s*\d+(?:\.\d+)?\s*(?:min\b|\()/i.test(
      line,
    ) ||
    /\bRT\d*\s*(?:[,_-]\s*(?:major|minor)\b|\([^()]{1,25}\))?\s*(?:=|:)\s*\d+(?:\.\d+)?\s*(?:min\b|\()/i.test(
      line,
    ) ||
    /\b(?:major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s*(?:[,:]?\s*(?:retention\s+times?|t_?R\d*|RT\d*)\s*(?:=|:|\bis\b)?|[:=])\s*\d+(?:\.\d+)?\s*min\b/i.test(
      line,
    )
  ) {
    found.add("hplc");
  }
  return found;
}

interface CandidateCompoundBlock {
  heading?: string;
  lines: string[];
  modalities: Set<ModalityKey>;
}

const ACTIVE_SPECTRAL_LINE_RE =
  /\b(?:1H\s*[-\s]?NMR|13C(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|19F(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|31P(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|HRMS|LRMS|ESI-?TOF|ESI-?MS|EI-?MS|MALDI-?TOF|MS\s*\(|FT-?IR|ATR-?IR|IR\s*[:(]|(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\b|retention\s+times?\b|t_?R\d*\s*(?:[,_-]\s*(?:major|minor)\b|\([^()]{1,25}\))?\s*[:=])/i;

function countNetOpenBrackets(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
  }
  return depth;
}

/**
 * Coalesces hard PDF column line-wraps inside a spectral characterization clause
 * (e.g. `δ 9.84 (s, 2H), 7.42\n(d, J = 3.6 Hz, 2H)`, multi-line 13C peak lists,
 * wrapped HRMS `calcd for ...\nfound ...`, wrapped FT-IR `...\n1260 cm-1`, or
 * split `1H\nNMR`) while strictly preserving blank-line paragraph breaks,
 * standalone compound headings, and new modality lines.
 */
function coalesceWrappedSpectralLines(normalizedText: string): string[] {
  const rawLines = normalizedText.split("\n");
  const out: string[] = [];
  let prevWasBlank = false;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push("");
      prevWasBlank = true;
      continue;
    }

    if (prevWasBlank || out.length === 0) {
      out.push(trimmed);
      prevWasBlank = false;
      continue;
    }

    const prev = out[out.length - 1] ?? "";
    if (!prev) {
      out.push(trimmed);
      prevWasBlank = false;
      continue;
    }

    // 1. Modality header token split right across a PDF line wrap (e.g. "¹H\nNMR", "FT-\nIR", "Chiral\nHPLC")
    const isSplitModalityToken =
      (/(?:^|[\s.;:(])(?:1H|2H|13C(?:\s*\{\s*1H\s*\})?|19F(?:\s*\{\s*1H\s*\})?|31P(?:\s*\{\s*1H\s*\})?)-?$/i.test(
        prev,
      ) &&
        /^NMR\b/i.test(trimmed)) ||
      (/\bChiral$/i.test(prev) && /^(?:HPLC|UPLC|UHPLC|GC)\b/i.test(trimmed)) ||
      (/\b(?:FT|ATR)-?$/i.test(prev) && /^IR\b/i.test(trimmed));

    if (isSplitModalityToken) {
      const glueNoSpace = /-$/.test(prev);
      out[out.length - 1] = glueNoSpace ? `${prev}${trimmed}` : `${prev} ${trimmed}`;
      continue;
    }

    // 2. Continuation of an active spectral clause across 2-5+ PDF wrapped lines
    if (ACTIVE_SPECTRAL_LINE_RE.test(prev)) {
      const prevIsChromatography =
        /\b(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\b/i.test(prev) &&
        !/[。]$|\.\s*$/.test(prev);
      const currIsRetentionBody =
        /^(?:(?:major|minor)\b|retention\s+times?\b|t_?R\d*\b|RT\d*\b)/i.test(
          trimmed,
        );
      const currHasInlineCompoundAndModality =
        detectModalitiesInLine(trimmed).size > 0 &&
        Boolean(extractInlineHeadingFromLine(trimmed));

      const startsDistinctNewModality =
        currHasInlineCompoundAndModality ||
        (MODALITY_LINE_START_RE.test(trimmed) &&
          !(prevIsChromatography && currIsRetentionBody));

      if (!startsDistinctNewModality) {
        const bracketDepth = countNetOpenBrackets(prev);
        const prevEndsWithTerminalDot =
          /[。]$|\.\s*$/.test(prev) &&
          !/\b(?:calcd|obsd|br|app|appt|ca|approx|equiv|lit|m\.p|e\.e|t\.l\.c)\.\s*$/i.test(
            prev,
          );
        const isStereochemHeadingStart =
          /^\(\s*(?:[+\-±]|rac|rel|cis|trans|meso|[RSEZ]|\d+[RSEZ](?:,\s*\d+[RSEZ])*)\s*\)\s*[-–]\s*[A-Za-z0-9]/i.test(
            trimmed,
          );

        const shouldCoalesce =
          bracketDepth > 0 ||
          /[,;:=+\-–—/~δ]$/.test(prev) ||
          /\b(?:for|calcd\.?|calculated|found|obsd\.?|observed|measured|and|to|m\/z|ν_?max|vmax|δ|delta|in|at|[1-4]?J)\s*$/i.test(
            prev,
          ) ||
          (!prevEndsWithTerminalDot &&
            !isStereochemHeadingStart &&
            (/^[,;)\]]/.test(trimmed) ||
              /^\(/.test(trimmed) ||
              /^(?:[-–—~]\s*)?-?\d+(?:\.\d+)?(?:\s*(?:[-–—~]|to)\s*-?\d+(?:\.\d+)?)?(?:\s*(?:[,;()]|\b(?:cm-1|MHz|Hz|ppm|min|nm|H)\b)|\.\s*$|$)/i.test(
                trimmed,
              ) ||
              /^(?:m\/z\b|\[M\b|calcd\.?\b|calculated\b|found\b|obsd\.?\b|observed\b|measured\b|ν_?max\b|vmax\b|cm-1\b|Hz\b|MHz\b|ppm\b|δ\b|delta\b|[1-4]?J\s*=|(?:major|minor)\b|retention\s+times?\b|t_?R\d*\s*[:=(])/i.test(
                trimmed,
              )));

        if (shouldCoalesce) {
          const glueSolventDeuterium =
            /(?:DMSO|THF|acetone|methanol|MeOD|toluene|DMF|pyridine)-$/i.test(
              prev,
            ) && /^d\d+\b/i.test(trimmed);
          const glueNumericRange =
            /\d[-–—]$/.test(prev) && /^\d/.test(trimmed);
          out[out.length - 1] =
            glueSolventDeuterium || glueNumericRange
              ? `${prev}${trimmed}`
              : `${prev} ${trimmed}`;
          continue;
        }
      }
    }

    out.push(trimmed);
    prevWasBlank = false;
  }

  return out;
}

function segmentSourceIntoCompoundBlocks(normalizedText: string): CandidateCompoundBlock[] {
  const rawLines = coalesceWrappedSpectralLines(normalizedText);
  const blocks: CandidateCompoundBlock[] = [];
  let current: CandidateCompoundBlock = {
    heading: undefined,
    lines: [],
    modalities: new Set<ModalityKey>(),
  };

  const flushCurrent = (): void => {
    if (current.modalities.size > 0 && current.lines.length > 0) {
      blocks.push(current);
    }
    current = {
      heading: undefined,
      lines: [],
      modalities: new Set<ModalityKey>(),
    };
  };

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;

    const lineModalities = detectModalitiesInLine(line);
    if (lineModalities.size === 0) {
      const prevLine =
        current.lines.length > 0
          ? current.lines[current.lines.length - 1] ?? ""
          : "";
      const prevContinuesClause = /[,;:=δ]$|\b(?:for|calcd\.?|found)\s*$/i.test(
        prevLine.trim(),
      );
      const looksLikeSpectralContinuation =
        prevContinuesClause ||
        /^-?\d+(?:\.\d+)?\s*(?:[,;(]|[-–~]\s*-?\d)/.test(line) ||
        /\b(?:found|obsd|observed|calcd)\b[\s.:,=]*\d{2,5}\.\d+/i.test(line) ||
        /\b\d{3,4}(?:\s*,\s*\d{3,4})*\s*cm-1\b/i.test(line);

      if (current.lines.length > 0 && looksLikeSpectralContinuation) {
        current.lines.push(line);
        continue;
      }

      const standaloneHeading = sanitizeCandidateHeading(line);
      if (standaloneHeading) {
        if (current.modalities.size > 0) {
          flushCurrent();
        }
        current.heading = standaloneHeading;
        continue;
      }

      // Clear any stale pre-block candidate heading when crossing a generic section/table header
      if (
        current.modalities.size === 0 &&
        (GENERIC_SECTION_HEADER_RE.test(line) ||
          /^(?:s?\d+(?:\.\d+)+\b|table\s+s?\d+\b|figure\s+s?\d+\b|scheme\s+s?\d+\b)/i.test(line) ||
          /\b(?:spectral\s+characterization|product\s+characterization|experimental\s+section|catalyst\s+screening)\b/i.test(line))
      ) {
        current.heading = undefined;
      }

      // Check if prose line mentions "... to afford <Compound> ..."
      const inlineFromProse = extractInlineHeadingFromLine(line);
      if (inlineFromProse && current.modalities.size === 0 && !current.heading) {
        current.heading = inlineFromProse;
      }
      if (current.lines.length > 0) {
        current.lines.push(line);
      }
      continue;
    }

    // Line contains one or more spectral modalities
    const inlineHeading = extractInlineHeadingFromLine(line);
    const repeatsExistingModality = [...lineModalities].some((m) =>
      current.modalities.has(m),
    );

    if (current.modalities.size > 0 && (inlineHeading || repeatsExistingModality)) {
      flushCurrent();
    }

    if (inlineHeading && !current.heading) {
      current.heading = inlineHeading;
    }
    current.lines.push(line);
    for (const m of lineModalities) {
      current.modalities.add(m);
    }
  }

  flushCurrent();
  return blocks;
}

/**
 * Extracts a bounded clause starting at `startIndex` up to the next spectral
 * modality header or sentence terminator at parenthesis depth 0.
 */
function extractModalityClause(
  text: string,
  startIndex: number,
  currentModality?: ModalityKey,
): string {
  const slice = text.slice(startIndex);
  const nextModalityRe =
    currentModality === "hplc"
      ? /\b(?:1H\s*[-\s]?NMR|13C(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|19F(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|31P(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|HRMS|LRMS|ESI-?TOF|ESI-?MS|EI-?MS|MALDI-?TOF|FT-?IR|ATR-?IR|IR\s*[:(]|(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\b|Anal\.\s*Calcd|Elem\.\s*Anal|m\.p\.|Mp\s*[:=])/gi
      : /\b(?:1H\s*[-\s]?NMR|13C(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|19F(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|31P(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR|HRMS|LRMS|ESI-?TOF|ESI-?MS|EI-?MS|MALDI-?TOF|FT-?IR|ATR-?IR|IR\s*[:(]|(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\b|retention\s+times?(?:\s+(?:t_?R|RT))?\s*[:=]|t_?R\s*[:=]|RT\s*[:=]|Anal\.\s*Calcd|Elem\.\s*Anal|m\.p\.|Mp\s*[:=])/gi;

  let depth = 0;
  for (let i = 0; i < slice.length; i += 1) {
    const ch = slice[i];
    if (ch === "(" || ch === "[") {
      depth += 1;
      continue;
    }
    if (ch === ")" || ch === "]") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth > 0) continue;

    if (ch === "\n") {
      const restAfterNewline = slice.slice(i + 1).trimStart();
      if (!restAfterNewline || MODALITY_LINE_START_RE.test(restAfterNewline)) {
        return cleanWhitespace(slice.slice(0, i));
      }
    }

    if (i > 6 && (ch === "." || ch === "。")) {
      const prevChar = slice[i - 1] ?? "";
      const nextChar = slice[i + 1] ?? "";
      // Do not split decimal numbers like 9.84 or abbreviations like calcd. / obsd. / e.e. / m.p.
      if (/\d/.test(prevChar) && /\d/.test(nextChar)) {
        continue;
      }
      if (
        prevChar.toLowerCase() === "e" &&
        /^e\.?/i.test(slice.slice(i + 1))
      ) {
        continue;
      }
      const prevWord =
        /([A-Za-z]+)$/.exec(slice.slice(Math.max(0, i - 10), i))?.[1]?.toLowerCase() ??
        "";
      if (
        prevWord === "calcd" ||
        prevWord === "obsd" ||
        prevWord === "br" ||
        prevWord === "app" ||
        prevWord === "appt" ||
        prevWord === "ca" ||
        prevWord === "approx" ||
        prevWord === "equiv" ||
        prevWord === "lit"
      ) {
        continue;
      }
      if (!nextChar || /\s/.test(nextChar)) {
        return cleanWhitespace(slice.slice(0, i));
      }
    }

    // Check if another modality header starts right at `i` (after initial header)
    if (i > 8 && /[13A-Za-z]/.test(ch ?? "")) {
      const prev = slice[i - 1] ?? " ";
      if (/[\s;,.]/.test(prev)) {
        nextModalityRe.lastIndex = i;
        const m = nextModalityRe.exec(slice);
        if (m && m.index === i) {
          return cleanWhitespace(slice.slice(0, i).replace(/[;,.]+$/, ""));
        }
      }
    }
  }

  return cleanWhitespace(slice.replace(/[;.]+$/, ""));
}

function parseNmrHeaderMeta(parenContent: string | undefined): {
  frequencyMhz?: number;
  solvent?: string;
} {
  if (!parenContent) return {};
  let frequencyMhz: number | undefined;
  const freqMatch = /\b(\d{2,4}(?:\.\d+)?)\s*MHz\b/i.exec(parenContent);
  if (freqMatch?.[1]) {
    const val = Number(freqMatch[1]);
    if (Number.isFinite(val) && val >= 40 && val <= 1500) {
      frequencyMhz = val;
    }
  }

  const parts = parenContent
    .split(/[,;]/)
    .map((p) => cleanWhitespace(p))
    .filter(Boolean);
  let solvent: string | undefined;
  for (const part of parts) {
    if (/\bMHz\b/i.test(part)) continue;
    if (/^(?:\d+(?:\.\d+)?\s*(?:K|°C|℃)|ppm|δ|TMS)$/i.test(part)) continue;
    if (/[A-Za-z]/.test(part)) {
      solvent = part;
      break;
    }
  }

  if (!solvent) {
    for (const part of parts) {
      if (!/\bMHz\b/i.test(part)) continue;
      const remainder = cleanWhitespace(
        part
          .replace(/\b\d{2,4}(?:\.\d+)?\s*MHz\b/gi, " ")
          .replace(/^\bin\b\s+/i, ""),
      );
      if (
        remainder &&
        !/^(?:\d+(?:\.\d+)?\s*(?:K|°C|℃)|ppm|δ|TMS)$/i.test(remainder) &&
        /[A-Za-z]/.test(remainder)
      ) {
        solvent = remainder;
        break;
      }
    }
  }

  return {
    ...(frequencyMhz !== undefined ? { frequencyMhz } : {}),
    ...(solvent ? { solvent } : {}),
  };
}

function normalizeMultiplicityToken(rawToken: string): string {
  return rawToken.replace(/\.\s*/g, " ").replace(/\s+/g, " ").trim();
}

function parseH1ShiftParenthetical(details: string): {
  multiplicity?: string;
  couplingHz?: readonly number[];
  integrationH?: number;
  assignment?: string;
} {
  const couplings: number[] = [];
  const jRegex =
    /(?:\b|\d)J(?:_[A-Za-z0-9,]+|[A-Za-z0-9'_,-]{0,8}|\([A-Za-z0-9,\s'-]{1,10}\))?\s*=\s*(\d+(?:\.\d+)?(?![\d.]|\s*H\b)(?:\s*(?:Hz)?\s*(?:,|;|\band\b)\s*\d+(?:\.\d+)?(?![\d.]|\s*H\b))*)\s*(?:Hz\b)?/gi;

  const stripped = details.replace(jRegex, (_full, numGroup: string) => {
    const nums = numGroup.match(/\d+(?:\.\d+)?/g) ?? [];
    for (const n of nums) {
      const val = Number(n);
      if (Number.isFinite(val) && val > 0 && val <= 120) {
        couplings.push(roundTo(val, 2));
      }
    }
    return ",";
  });

  let multiplicity: string | undefined;
  let integrationH: number | undefined;
  const assignments: string[] = [];

  const tokens = stripped
    .split(/[,;]/)
    .map((t) => cleanWhitespace(t.replace(/\bHz\b/gi, "")))
    .filter(Boolean);

  for (const token of tokens) {
    const intMatch = /^(\d+(?:\.\d+)?)\s*H$/i.exec(token);
    if (intMatch?.[1] && integrationH === undefined) {
      const hVal = Number(intMatch[1]);
      if (Number.isFinite(hVal) && hVal > 0 && hVal <= 200) {
        integrationH = hVal;
        continue;
      }
    }

    if (!multiplicity && MULTIPLICITY_TOKEN_RE.test(token)) {
      multiplicity = normalizeMultiplicityToken(token);
      continue;
    }

    // Handle fused integration + multiplicity without comma (e.g. "2H d" or "ddd 1H")
    const leadingIntMult = /^(\d+(?:\.\d+)?)\s*H\s+(.+)$/i.exec(token);
    if (
      leadingIntMult?.[1] &&
      leadingIntMult[2] &&
      integrationH === undefined &&
      !multiplicity &&
      MULTIPLICITY_TOKEN_RE.test(leadingIntMult[2])
    ) {
      const hVal = Number(leadingIntMult[1]);
      if (Number.isFinite(hVal) && hVal > 0 && hVal <= 200) {
        integrationH = hVal;
        multiplicity = normalizeMultiplicityToken(leadingIntMult[2]);
        continue;
      }
    }

    const trailingIntMult = /^(.+?)\s+(\d+(?:\.\d+)?)\s*H$/i.exec(token);
    if (
      trailingIntMult?.[1] &&
      trailingIntMult[2] &&
      integrationH === undefined &&
      !multiplicity &&
      MULTIPLICITY_TOKEN_RE.test(trailingIntMult[1])
    ) {
      const hVal = Number(trailingIntMult[2]);
      if (Number.isFinite(hVal) && hVal > 0 && hVal <= 200) {
        multiplicity = normalizeMultiplicityToken(trailingIntMult[1]);
        integrationH = hVal;
        continue;
      }
    }

    if (!/^(?:ppm|δ)$/i.test(token)) {
      assignments.push(token);
    }
  }

  const assignment = assignments.length > 0 ? assignments.join(", ") : undefined;
  return {
    ...(multiplicity ? { multiplicity } : {}),
    ...(couplings.length > 0 ? { couplingHz: couplings } : {}),
    ...(integrationH !== undefined ? { integrationH } : {}),
    ...(assignment ? { assignment } : {}),
  };
}

function parseH1Nmr(blockText: string): CompoundSpectralFingerprint["h1Nmr"] {
  const headerRe =
    /\b1H\s*[-\s]?NMR\b(?:\s*\(((?:[^()]|\([^()]{1,25}\)){1,90})\))?/i;
  const match = headerRe.exec(blockText);
  if (!match) return undefined;

  const rawText = extractModalityClause(blockText, match.index, "h1");
  const localHeader = headerRe.exec(rawText);
  if (!localHeader) return undefined;

  const meta = parseNmrHeaderMeta(localHeader[1]);
  let body = rawText.slice(localHeader.index + localHeader[0].length).trim();
  body = body
    .replace(/^[:,\s]+/, "")
    .replace(/^\(ppm\)\s*[:=]?\s*/i, "")
    .replace(
      /^(?:δ(?:_?H)?|delta)\s*(?:\(\s*ppm[^()]*\)|\/\s*ppm|\s+in\s+ppm)?\s*[:=]?\s*/i,
      "",
    )
    .trim();

  const shifts: NmrPeakShift[] = [];
  const peakWithParensRe =
    /(-?\d{1,2}(?:\.\d{1,4})?)(?:\s*(?:[-–—~]|to)\s*(-?\d{1,2}(?:\.\d{1,4})?))?\s*\(((?:[^()]|\([^()]*\))+)\)/g;

  for (const pm of body.matchAll(peakWithParensRe)) {
    const v1 = Number(pm[1]);
    const v2 = pm[2] !== undefined ? Number(pm[2]) : undefined;
    if (!Number.isFinite(v1) || v1 < -30 || v1 > 25) continue;
    const deltaPpm =
      v2 !== undefined && Number.isFinite(v2) && v2 >= -30 && v2 <= 25
        ? roundTo((v1 + v2) / 2, 2)
        : roundTo(v1, 3);
    const parsedDetails = parseH1ShiftParenthetical(pm[3] ?? "");
    shifts.push({
      deltaPpm,
      ...parsedDetails,
    });
  }

  // Fallback if 1H NMR shifts were reported as bare delta values without parentheticals
  if (shifts.length === 0 && /(?:δ|delta)/i.test(rawText)) {
    const bareNums = body.match(/-?\d{1,2}\.\d{1,3}/g) ?? [];
    for (const rawNum of bareNums) {
      const val = Number(rawNum);
      if (Number.isFinite(val) && val >= -30 && val <= 25) {
        shifts.push({ deltaPpm: roundTo(val, 3) });
      }
    }
  }

  if (shifts.length === 0) return undefined;

  return {
    ...meta,
    shifts,
    rawText,
  };
}

function parseC13Nmr(blockText: string): CompoundSpectralFingerprint["c13Nmr"] {
  const headerRe =
    /\b13C(?:\s*\{\s*1H\s*\})?\s*[-\s]?NMR\b(?:\s*\(((?:[^()]|\([^()]{1,25}\)){1,90})\))?/i;
  const match = headerRe.exec(blockText);
  if (!match) return undefined;

  const rawText = extractModalityClause(blockText, match.index, "c13");
  const localHeader = headerRe.exec(rawText);
  if (!localHeader) return undefined;

  const meta = parseNmrHeaderMeta(localHeader[1]);
  let body = rawText.slice(localHeader.index + localHeader[0].length).trim();
  body = body
    .replace(/^[:,\s]+/, "")
    .replace(/^\(ppm\)\s*[:=]?\s*/i, "")
    .replace(
      /^(?:δ(?:_?C)?|delta)\s*(?:\(\s*ppm[^()]*\)|\/\s*ppm|\s+in\s+ppm)?\s*[:=]?\s*/i,
      "",
    )
    // Strip peak annotations like (2C), (C=O), or (q, J = 32.1 Hz) so J/count digits never pollute shiftsPpm
    .replace(/\([^()]*\)/g, " ")
    .trim();

  const shiftsPpm: number[] = [];
  const numMatches = body.match(/-?\d{1,3}(?:\.\d{1,3})?/g) ?? [];
  for (const token of numMatches) {
    const val = Number(token);
    if (Number.isFinite(val) && val >= -20 && val <= 300) {
      shiftsPpm.push(roundTo(val, 2));
    }
  }

  if (shiftsPpm.length === 0) return undefined;

  return {
    ...meta,
    shiftsPpm,
    rawText,
  };
}

function parseHrms(blockText: string): CompoundSpectralFingerprint["hrms"] {
  const startRe =
    /\b(?:HRMS|LRMS|ESI-?TOF|ESI-?MS|EI-?MS|MALDI-?TOF)\b|\bMS\s*\((?:ESI|EI|APCI|MALDI|FAB|CI)[^()]*\)/i;
  const match = startRe.exec(blockText);
  if (!match) return undefined;

  const rawText = extractModalityClause(blockText, match.index);

  // Extract ionization mode & adduct ion
  const methodParen =
    /\b(?:HRMS|LRMS|MS)\s*(?:-\s*([A-Za-z0-9+-]+)|\(([^()]{1,35})\))/i.exec(rawText);
  const methodLabel = cleanWhitespace(methodParen?.[1] ?? methodParen?.[2] ?? "");
  const adductMatch = /(\[M[^\]]{0,18}\][+-]?\d*[+-]?)/.exec(rawText);
  const adductLabel = adductMatch?.[1] ? cleanWhitespace(adductMatch[1]) : "";

  const ionModeParts = [
    methodLabel && !/^m\/z$/i.test(methodLabel) ? methodLabel : "",
    adductLabel,
  ].filter(Boolean);
  const ionMode = ionModeParts.length > 0 ? ionModeParts.join(" ") : undefined;

  // Extract molecular formula after "calcd for ..." (including ionic formulas like C6H6O3Na+ or [C6H6O3Na]+)
  const formulaMatch =
    /\b(?:calcd\.?|calculated)\s+for\s+\[?(C\d*[A-Za-z0-9]{1,30}?)\]?(?:\d*[+-])?(?=[\s,:;(\[]|$)/i.exec(
      rawText,
    ) ?? /\bfor\s+\[?(C\d+H\d+[A-Za-z0-9]*)\]?(?:\d*[+-])?(?=[\s,:;(\[]|\b|$)/i.exec(rawText);
  const formula = formulaMatch?.[1]?.replace(/[+-]+$/, "");

  // Extract calcd m/z (skipping formula digits like C6H5O3!)
  const calcMatch =
    /\b(?:calcd|calculated)\.?(?=\s|[:=,])(?:(?!\b(?:found|obsd|observed|measured)\b)[^\n]){0,110}?(\d{2,5}\.\d{1,6})\b/i.exec(
      rawText,
    );
  const calcMz =
    calcMatch?.[1] && Number.isFinite(Number(calcMatch[1]))
      ? Number(calcMatch[1])
      : undefined;

  const foundMatch =
    /\b(?:found|obsd|observed|measured)\.?(?=\s|[:=,])[\s.:,=]*(\d{2,5}\.\d{1,6})\b/i.exec(
      rawText,
    );
  let foundMz =
    foundMatch?.[1] && Number.isFinite(Number(foundMatch[1]))
      ? Number(foundMatch[1])
      : undefined;

  // Fallback for simple LRMS e.g. `MS (ESI) m/z: 125.0 [M + H]+` when neither calcd nor found keyword appears
  if (calcMz === undefined && foundMz === undefined) {
    const simpleMz = /\bm\/z\b[\s:=]*(?:\[M[^\]]*\][+-]?\s*[:=]?\s*)?(\d{2,5}\.\d{1,6})\b/i.exec(
      rawText,
    );
    if (simpleMz?.[1] && Number.isFinite(Number(simpleMz[1]))) {
      foundMz = Number(simpleMz[1]);
    }
  }

  if (calcMz === undefined && foundMz === undefined) {
    return undefined;
  }

  const ppmError =
    calcMz !== undefined && foundMz !== undefined && calcMz > 0
      ? roundTo(Math.abs(((foundMz - calcMz) / calcMz) * 1e6), 2)
      : undefined;

  return {
    ...(ionMode ? { ionMode } : {}),
    ...(formula ? { formula } : {}),
    ...(calcMz !== undefined ? { calcMz } : {}),
    ...(foundMz !== undefined ? { foundMz } : {}),
    ...(ppmError !== undefined ? { ppmError } : {}),
    rawText,
  };
}

function parseIrCm1(blockText: string): readonly number[] | undefined {
  const irHeaderRe = /\b(?:FT-?IR|ATR-?IR|IR)\b(?:\s*\([^()]{0,60}\))?[\s:]*/i;
  const match = irHeaderRe.exec(blockText);
  if (!match) return undefined;

  const rawText = extractModalityClause(blockText, match.index);
  if (!/(?:cm-1|ν_?max|vmax|ν̃)/i.test(rawText)) {
    return undefined;
  }

  let body = rawText
    .slice(irHeaderRe.exec(rawText)?.[0].length ?? 0)
    .replace(/cm\s*\^?\s*[-−]?\s*1\b/gi, " ")
    .replace(/\([^()]*\)/g, " ")
    .replace(/\b(?:ν_?max|vmax|ν̃)\b[\s/=:~]*/gi, " ");

  body = cleanWhitespace(body);
  const peaks: number[] = [];
  const matches = body.match(/\d{3,4}(?:\.\d+)?/g) ?? [];
  for (const token of matches) {
    const val = Number(token);
    if (Number.isFinite(val) && val >= 400 && val <= 4500) {
      peaks.push(roundTo(val, 1));
    }
  }

  return peaks.length > 0 ? peaks : undefined;
}

export interface ChromatographyRetentionPeakEntry {
  readonly retentionTimeMin: number;
  readonly role?: "major" | "minor";
}

/**
 * Deterministically extracts all retention-time peaks (`t_R`, `tR`, `RT`,
 * `retention time`, plus chiral `major` / `minor` enantiomer pairs) from an
 * HPLC / UPLC / UHPLC / GC clause while ignoring flow-rate figures (`mL/min`).
 */
export function extractChromatographyRetentionPeaks(
  rawClause: string,
): ChromatographyRetentionPeakEntry[] {
  if (!rawClause || !rawClause.trim()) return [];
  const cleaned = normalizeSpectralText(rawClause).replace(
    /\b\d+(?:\.\d+)?\s*(?:mL|μL|uL|L)\s*(?:\/\s*min\b|·?\s*min\s*\^?\s*-1\b)/gi,
    " ",
  );

  const entries: ChromatographyRetentionPeakEntry[] = [];
  const pushPeak = (rawNum: string | undefined, rawRole?: string): void => {
    if (!rawNum) return;
    const val = Number(rawNum);
    if (!Number.isFinite(val) || val <= 0 || val > 600) return;
    const rounded = roundTo(val, 3);
    const normalizedRole =
      rawRole?.toLowerCase() === "major"
        ? "major"
        : rawRole?.toLowerCase() === "minor"
          ? "minor"
          : undefined;
    const existingIdx = entries.findIndex(
      (e) => Math.abs(e.retentionTimeMin - rounded) < 1e-6,
    );
    if (existingIdx >= 0) {
      if (normalizedRole && !entries[existingIdx]!.role) {
        entries[existingIdx] = {
          retentionTimeMin: rounded,
          role: normalizedRole,
        };
      }
      return;
    }
    entries.push({
      retentionTimeMin: rounded,
      ...(normalizedRole ? { role: normalizedRole } : {}),
    });
  };

  const explicitRe =
    /\b(major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?(?:\s*[,:]?\s*(?:retention\s+times?(?:\s+(?:t_?R|RT))?|t_?R\d*|RT\d*)\s*(?:=|:|\bis\b)?\s*(\d{1,3}(?:\.\d+)?)(?:\s*min\b)?|\s*(?:[:=]\s*|\s+)(\d{1,3}(?:\.\d+)?)\s*min\b)|\b(retention\s+times?(?:\s+(?:t_?R|RT))?|t_?R\d*|RT\d*)\s*(?:[,_-]\s*(major|minor)\b|\(\s*(major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s*\))?\s*(=|:|\bis\b)?\s*(\d{1,3}(?:\.\d+)?)(\s*min\b)?(?:\s*\(\s*(major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s*\))?/gi;

  const continuationRe =
    /^\s*(?:,|;|\band\b)\s*(?!(?:major|minor)\b|\b(?:retention\s+times?|t_?R\d*|RT\d*)\b)(?:\(\s*(major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s*\)\s*)?(\d{1,3}(?:\.\d+)?)(?:(\s*min\b)(?:\s*\(\s*(major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s*\))?|\s*\(\s*(major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s*\)(?:\s*min\b)?)/i;

  let m: RegExpExecArray | null;
  while ((m = explicitRe.exec(cleaned)) !== null) {
    if (m[1]) {
      pushPeak(m[2] ?? m[3], m[1]);
      continue;
    }

    const kw = (m[4] ?? "").toLowerCase();
    const rolePre = m[5] ?? m[6];
    const sep = m[7];
    const valStr = m[8];
    const hasMin = Boolean(m[9]);
    const rolePost = m[10];

    // Guard against room-temperature prose such as "stirred at rt for 30 min"
    if (kw.startsWith("rt") && !rolePre && sep !== "=" && sep !== ":") {
      continue;
    }
    if (!sep && !hasMin && !rolePre && !rolePost) {
      continue;
    }

    pushPeak(valStr, rolePre ?? rolePost);

    // Consume comma/semicolon/"and" list continuations sharing the same tR / RT / retention times header
    let cursor = explicitRe.lastIndex;
    while (cursor < cleaned.length) {
      const cont = continuationRe.exec(cleaned.slice(cursor));
      if (!cont) break;
      const contRole = cont[1] ?? cont[4] ?? cont[5];
      pushPeak(cont[2], contRole);
      cursor += cont[0].length;
      explicitRe.lastIndex = cursor;
    }
  }

  if (
    entries.length === 0 &&
    /\b(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\b/i.test(cleaned)
  ) {
    const withoutHeaderParens = cleaned.replace(
      /\b(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\s*(?:analysis\s*)?\([^()]*\)/gi,
      " ",
    );
    const bareMinRe =
      /\b(\d{1,3}(?:\.\d+)?)\s*min\b(?:\s*\(\s*(major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s*\))?/gi;
    for (const bm of withoutHeaderParens.matchAll(bareMinRe)) {
      pushPeak(bm[1], bm[2]);
    }
  }

  return entries;
}

function parseHplcRetention(
  blockText: string,
): CompoundSpectralFingerprint["hplcRetention"] {
  const hplcStartRe =
    /\b(?:Chiral\s+)?(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\b|(?:\b(?:major|minor)(?:\s+(?:enantiomer|isomer|diastereomer|peak))?\s+[,:]?\s*)?\b(?:retention\s+times?(?:\s+(?:t_?R|RT))?|t_?R\d*|RT\d*(?=\s*(?:[,_-]\s*(?:major|minor)\b|\([^()]{1,25}\))?\s*[:=]))\s*(?:[,_-]\s*(?:major|minor)\b|\([^()]{1,25}\))?\s*(?:=|:|\bis\b)\s*\d+(?:\.\d+)?\s*(?:min\b|\()/gi;

  let rawText: string | undefined;
  let peaks: ChromatographyRetentionPeakEntry[] = [];
  let startMatch: RegExpExecArray | null;
  while ((startMatch = hplcStartRe.exec(blockText)) !== null) {
    const candidateClause = extractModalityClause(
      blockText,
      startMatch.index,
      "hplc",
    );
    const candidatePeaks = extractChromatographyRetentionPeaks(candidateClause);
    if (candidatePeaks.length > 0) {
      rawText = candidateClause;
      peaks = candidatePeaks;
      break;
    }
    hplcStartRe.lastIndex = Math.max(
      hplcStartRe.lastIndex,
      startMatch.index + Math.max(1, candidateClause.length),
    );
  }

  if (!rawText || peaks.length === 0) return undefined;
  const primaryPeak = peaks.find((p) => p.role === "major") ?? peaks[0]!;
  const retentionTimeMin = primaryPeak.retentionTimeMin;

  // Wavelength (e.g. "UV 284 nm", "λ = 254 nm", "254 nm")
  const wlMatch =
    /\b(?:UV(?:-Vis)?|λ|wavelength|detected\s+at|monitored\s+at)?\s*[:=]?\s*([1-8]\d{2})\s*nm\b/i.exec(
      rawText,
    );
  const wavelengthNm =
    wlMatch?.[1] && Number.isFinite(Number(wlMatch[1]))
      ? Number(wlMatch[1])
      : undefined;

  // Enantiomeric excess (e.g. "99.2% ee", "96% e.e.", or "ee = 99.2%")
  const eeMatch =
    /\b(\d{1,3}(?:\.\d+)?)\s*%\s*e\.?e\.?(?=\b|\s|[).,;]|$)/i.exec(rawText) ??
    /\be\.?e\.?\s*[:=]\s*(\d{1,3}(?:\.\d+)?)\s*%/i.exec(rawText);
  const eeVal = eeMatch?.[1] !== undefined ? Number(eeMatch[1]) : undefined;
  const eePercent =
    eeVal !== undefined && Number.isFinite(eeVal) && eeVal >= 0 && eeVal <= 100
      ? roundTo(eeVal, 2)
      : undefined;

  // Column & mobile phase from parenthetical metadata if present
  let column: string | undefined;
  let mobilePhase: string | undefined;
  const metaParen =
    /\b(?:HPLC|UPLC|UHPLC|GC(?:-?(?:MS|FID|TCD))?)\s*(?:analysis\s*)?\(([^()]{2,160})\)/i.exec(
      rawText,
    );
  if (metaParen?.[1]) {
    const segments = metaParen[1]
      .split(/[,;]/)
      .map((s) => cleanWhitespace(s))
      .filter(Boolean);
    for (const seg of segments) {
      if (
        !column &&
        /\b(?:column|C18|C8|Chiralpak|Chiralcel|Lux|Daicel|Kromasil|Inertsil|YMC|Cosmosil|Acquity|BEH|Eclipse|Zorbax|Phenomenex|Hypersil|Symmetry|SunFire|XBridge|Atlantis|HP-5(?:MS)?|DB-5(?:MS)?|DB-WAX|CP-Chirasil(?:-Dex)?|Cyclodex|Cyclosil|Rt-bDEX|Supelco|capillary)\b/i.test(
          seg,
        )
      ) {
        column = seg;
        continue;
      }
      if (
        !mobilePhase &&
        /\b(?:MeCN|ACN|CH3CN|MeOH|EtOH|i-?PrOH|2-propanol|n-PrOH|IPA|isopropanol|H2O|water|hexane|n-hexane|heptane|n-heptane|THF|dioxane|EtOAc|CH2Cl2|DCM|TFA|HCOOH|NH4OAc|buffer|CO2)\b/i.test(
          seg,
        ) &&
        !/\bcolumn\b/i.test(seg)
      ) {
        mobilePhase = seg;
      }
    }
  }

  return {
    retentionTimeMin: roundTo(retentionTimeMin, 3),
    ...(wavelengthNm !== undefined ? { wavelengthNm } : {}),
    ...(column ? { column } : {}),
    ...(mobilePhase ? { mobilePhase } : {}),
    ...(eePercent !== undefined ? { eePercent } : {}),
    rawText,
  };
}

/**
 * Deterministically extracts grounded SI & experimental characterization
 * fingerprints (`1H NMR`, `13C NMR`, `HRMS / MS`, `IR`, `HPLC / UPLC tR`)
 * from literature text blocks without fabricating missing numbers.
 */
export function extractSpectralFingerprintsFromTexts(
  sources: ReadonlyArray<SpectralFingerprintSourceInput>,
): CompoundSpectralFingerprint[] {
  const results: CompoundSpectralFingerprint[] = [];

  for (const src of sources) {
    if (!src.text || !src.text.trim()) continue;
    const normalized = normalizeSpectralText(src.text);
    const blocks = segmentSourceIntoCompoundBlocks(normalized);

    blocks.forEach((block, idx) => {
      const joined = block.lines.join("\n");
      const h1Nmr = parseH1Nmr(joined);
      const c13Nmr = parseC13Nmr(joined);
      const hrms = parseHrms(joined);
      const irCm1 = parseIrCm1(joined);
      const hplcRetention = parseHplcRetention(joined);

      if (!h1Nmr && !c13Nmr && !hrms && !irCm1 && !hplcRetention) {
        return;
      }

      const fallbackTitle = cleanWhitespace(src.paperTitle) || "未知文献";
      const compoundName =
        block.heading ??
        (blocks.length > 1
          ? `${fallbackTitle} · 表征指纹 #${idx + 1}`
          : `${fallbackTitle} · 表征指纹`);

      const smiles = resolveKnownSmiles(compoundName, joined);
      const id = `fp-${slugifyIdPart(src.paperId || src.sourceRef || "src")}-p${
        src.pageNumber ?? 0
      }-${idx + 1}-${slugifyIdPart(compoundName)}`;

      results.push({
        id,
        compoundName,
        ...(smiles ? { smiles } : {}),
        sourceRef: src.sourceRef,
        ...(src.paperId !== undefined ? { paperId: src.paperId } : {}),
        paperTitle: src.paperTitle,
        ...(src.pageNumber !== undefined ? { pageNumber: src.pageNumber } : {}),
        ...(h1Nmr ? { h1Nmr } : {}),
        ...(c13Nmr ? { c13Nmr } : {}),
        ...(hrms ? { hrms } : {}),
        ...(irCm1 ? { irCm1 } : {}),
        ...(hplcRetention ? { hplcRetention } : {}),
      });
    });
  }

  return results;
}

interface SelectedModalityTargets {
  readonly unit: "ppm" | "min" | "cm-1" | "m/z";
  readonly kind: "hplc" | "h1" | "c13" | "hrms" | "ir";
  readonly peaks: ReadonlyArray<{
    readonly value: number;
    readonly note?: string;
  }>;
}

function buildModalityPeaks(
  fingerprint: CompoundSpectralFingerprint,
  kind: SelectedModalityTargets["kind"],
): SelectedModalityTargets | undefined {
  if (kind === "hplc" && fingerprint.hplcRetention) {
    const h = fingerprint.hplcRetention;
    const meta = [
      h.column,
      h.mobilePhase,
      h.wavelengthNm !== undefined ? `UV ${h.wavelengthNm} nm` : undefined,
    ]
      .filter(Boolean)
      .join(", ");
    const methodLabel =
      /\bGC(?:-?(?:MS|FID|TCD))?\b/i.test(h.rawText) &&
      !/\b(?:HPLC|UPLC|UHPLC)\b/i.test(h.rawText)
        ? "GC tR"
        : "HPLC tR";
    const parsedPeaks = extractChromatographyRetentionPeaks(h.rawText);
    const hasPrimary = parsedPeaks.some(
      (pk) => Math.abs(pk.retentionTimeMin - h.retentionTimeMin) < 1e-6,
    );
    const orderedPeaks: ChromatographyRetentionPeakEntry[] =
      parsedPeaks.length > 0 && hasPrimary
        ? [...parsedPeaks].sort((a, b) => {
            const aIsPrimary =
              Math.abs(a.retentionTimeMin - h.retentionTimeMin) < 1e-6;
            const bIsPrimary =
              Math.abs(b.retentionTimeMin - h.retentionTimeMin) < 1e-6;
            if (aIsPrimary !== bIsPrimary) return aIsPrimary ? -1 : 1;
            return 0;
          })
        : [{ retentionTimeMin: h.retentionTimeMin }, ...parsedPeaks];

    return {
      unit: "min",
      kind: "hplc",
      peaks: orderedPeaks.map((pk) => {
        const roleLabel =
          pk.role === "major"
            ? "major enantiomer"
            : pk.role === "minor"
              ? "minor enantiomer"
              : undefined;
        const detail = [roleLabel, meta].filter(Boolean).join(", ");
        return {
          value: pk.retentionTimeMin,
          note: detail ? `${methodLabel} (${detail})` : methodLabel,
        };
      }),
    };
  }

  if (kind === "h1" && fingerprint.h1Nmr && fingerprint.h1Nmr.shifts.length > 0) {
    return {
      unit: "ppm",
      kind: "h1",
      peaks: fingerprint.h1Nmr.shifts.map((s) => {
        const parts = [
          s.multiplicity,
          s.couplingHz?.length ? `J = ${s.couplingHz.join(", ")} Hz` : undefined,
          s.integrationH !== undefined ? `${s.integrationH}H` : undefined,
          s.assignment,
        ].filter(Boolean);
        return {
          value: s.deltaPpm,
          ...(parts.length > 0 ? { note: parts.join(", ") } : {}),
        };
      }),
    };
  }

  if (
    kind === "c13" &&
    fingerprint.c13Nmr &&
    fingerprint.c13Nmr.shiftsPpm.length > 0
  ) {
    return {
      unit: "ppm",
      kind: "c13",
      peaks: fingerprint.c13Nmr.shiftsPpm.map((v) => ({
        value: v,
        note: "13C NMR",
      })),
    };
  }

  if (
    kind === "hrms" &&
    fingerprint.hrms &&
    (fingerprint.hrms.calcMz !== undefined ||
      fingerprint.hrms.foundMz !== undefined)
  ) {
    const targetMz = fingerprint.hrms.calcMz ?? fingerprint.hrms.foundMz!;
    const meta = [fingerprint.hrms.ionMode, fingerprint.hrms.formula]
      .filter(Boolean)
      .join(" · ");
    return {
      unit: "m/z",
      kind: "hrms",
      peaks: [
        {
          value: targetMz,
          note: meta || "HRMS m/z",
        },
      ],
    };
  }

  if (kind === "ir" && fingerprint.irCm1 && fingerprint.irCm1.length > 0) {
    return {
      unit: "cm-1",
      kind: "ir",
      peaks: fingerprint.irCm1.map((v) => ({
        value: v,
        note: "IR νmax",
      })),
    };
  }

  return undefined;
}

function selectTargetModality(
  fingerprint: CompoundSpectralFingerprint,
  measuredPeaks: readonly MeasuredPeakComparisonInput[],
): SelectedModalityTargets {
  const measuredUnits = new Set(measuredPeaks.map((p) => p.unit));
  const ppmMeasured = measuredPeaks.filter(
    (p) => p.unit === "ppm" && Number.isFinite(p.position),
  );
  const looksLikeC13 = ppmMeasured.some((p) => p.position > 20);

  // 1. Prefer a modality whose unit matches `measuredPeaks`
  if (measuredUnits.has("min")) {
    const hplc = buildModalityPeaks(fingerprint, "hplc");
    if (hplc) return hplc;
  }
  if (measuredUnits.has("ppm")) {
    if (looksLikeC13) {
      const c13 = buildModalityPeaks(fingerprint, "c13");
      if (c13) return c13;
    }
    const h1 = buildModalityPeaks(fingerprint, "h1");
    if (h1) return h1;
    const c13 = buildModalityPeaks(fingerprint, "c13");
    if (c13) return c13;
  }
  if (measuredUnits.has("m/z")) {
    const hrms = buildModalityPeaks(fingerprint, "hrms");
    if (hrms) return hrms;
  }
  if (measuredUnits.has("cm-1")) {
    const ir = buildModalityPeaks(fingerprint, "ir");
    if (ir) return ir;
  }

  // 2. Fallback to fingerprint's primary available characterization modality
  return (
    buildModalityPeaks(fingerprint, "h1") ??
    buildModalityPeaks(fingerprint, "c13") ??
    buildModalityPeaks(fingerprint, "hplc") ??
    buildModalityPeaks(fingerprint, "hrms") ??
    buildModalityPeaks(fingerprint, "ir") ?? {
      unit: measuredPeaks[0]?.unit ?? "ppm",
      kind: "h1",
      peaks: [],
    }
  );
}

/**
 * Matches a literature `CompoundSpectralFingerprint` against measured peaks
 * from `/spectrum` (HPLC chromatogram retention times, 1H/13C NMR chemical
 * shifts, HRMS m/z ions, or FT-IR wavenumbers).
 */
export function matchFingerprintAgainstMeasuredPeaks(
  fingerprint: CompoundSpectralFingerprint,
  measuredPeaks: readonly MeasuredPeakComparisonInput[],
  options?: PeakMatchToleranceOptions,
): SpectrumFingerprintMatchReport {
  const target = selectTargetModality(fingerprint, measuredPeaks);
  const { unit, kind, peaks: litPeaks } = target;

  const candidates = measuredPeaks.filter(
    (p) => p.unit === unit && Number.isFinite(p.position),
  );

  const defaultPpmTolerance = kind === "c13" ? 0.6 : 0.08;
  const tolerancePpm = options?.tolerancePpm ?? defaultPpmTolerance;
  const toleranceMin = options?.toleranceMin ?? 0.25;
  const toleranceMzPpm = options?.toleranceMzPpm ?? 10;
  const toleranceCm1 = options?.toleranceCm1 ?? 12;

  const entries: PeakMatchEntry[] = litPeaks.map((lit) => {
    if (candidates.length === 0) {
      return {
        literatureValue: lit.value,
        unit,
        matched: false,
        ...(lit.note ? { note: lit.note } : {}),
      };
    }

    let nearest = candidates[0]!;
    let minAbsDiff = Math.abs(nearest.position - lit.value);
    for (let i = 1; i < candidates.length; i += 1) {
      const candidate = candidates[i]!;
      const diff = Math.abs(candidate.position - lit.value);
      if (diff < minAbsDiff) {
        minAbsDiff = diff;
        nearest = candidate;
      }
    }

    const delta = roundTo(nearest.position - lit.value, 4);
    let matched = false;
    let noteParts: string[] = lit.note ? [lit.note] : [];
    if (nearest.label) {
      noteParts.push(`实测: ${nearest.label}`);
    }

    if (unit === "ppm") {
      matched = minAbsDiff <= tolerancePpm;
    } else if (unit === "min") {
      matched = minAbsDiff <= toleranceMin;
    } else if (unit === "cm-1") {
      matched = minAbsDiff <= toleranceCm1;
    } else {
      const mzPpmError =
        lit.value > 0 ? (minAbsDiff / Math.abs(lit.value)) * 1e6 : Infinity;
      matched = mzPpmError <= toleranceMzPpm;
      if (Number.isFinite(mzPpmError)) {
        noteParts.push(`质量误差 ${roundTo(mzPpmError, 2)} ppm`);
      }
    }

    return {
      literatureValue: lit.value,
      measuredValue: nearest.position,
      delta,
      unit,
      matched,
      ...(noteParts.length > 0 ? { note: noteParts.join(" · ") } : {}),
    };
  });

  const totalLiteraturePeaks = entries.length;
  const matchedCount = entries.filter((e) => e.matched).length;
  const matchRate =
    totalLiteraturePeaks > 0
      ? roundTo(matchedCount / totalLiteraturePeaks, 4)
      : 0;

  const deltas = entries
    .map((e) => e.delta)
    .filter((d): d is number => typeof d === "number" && Number.isFinite(d));
  const meanAbsDelta =
    deltas.length > 0
      ? roundTo(
          deltas.reduce((acc, d) => acc + Math.abs(d), 0) / deltas.length,
          4,
        )
      : undefined;

  let verdict: SpectrumFingerprintMatchReport["verdict"] = "no_match";
  if (totalLiteraturePeaks > 0 && candidates.length > 0) {
    if (matchRate >= 0.75) {
      verdict = "high_match";
    } else if (matchRate >= 0.35) {
      verdict = "partial_match";
    }
  }

  let summaryText: string;
  if (totalLiteraturePeaks === 0) {
    summaryText = `${fingerprint.compoundName} (${fingerprint.sourceRef})：未检出可比对的文献谱峰。`;
  } else if (candidates.length === 0) {
    summaryText = `${fingerprint.compoundName} (${fingerprint.sourceRef})：文献包含 ${totalLiteraturePeaks} 个 ${unit} 特征峰，待导入 ${unit} 实测峰进行比对。`;
  } else if (verdict === "high_match") {
    summaryText = `${fingerprint.compoundName} (${fingerprint.sourceRef})：高置信匹配（${matchedCount}/${totalLiteraturePeaks} 峰命中，匹配率 ${roundTo(
      matchRate * 100,
      1,
    )}%，平均偏差 ${meanAbsDelta ?? 0} ${unit}）。`;
  } else if (verdict === "partial_match") {
    summaryText = `${fingerprint.compoundName} (${fingerprint.sourceRef})：部分特征峰匹配（${matchedCount}/${totalLiteraturePeaks} 峰命中，匹配率 ${roundTo(
      matchRate * 100,
      1,
    )}%，平均偏差 ${meanAbsDelta ?? 0} ${unit}）。`;
  } else {
    summaryText = `${fingerprint.compoundName} (${fingerprint.sourceRef})：未检出显著匹配（${matchedCount}/${totalLiteraturePeaks} 峰命中，平均偏差 ${meanAbsDelta ?? 0} ${unit}）。`;
  }

  return {
    fingerprintId: fingerprint.id,
    compoundName: fingerprint.compoundName,
    sourceRef: fingerprint.sourceRef,
    unit,
    totalLiteraturePeaks,
    matchedCount,
    matchRate,
    ...(meanAbsDelta !== undefined ? { meanAbsDelta } : {}),
    verdict,
    entries,
    summaryText,
  };
}

let pendingSpectrumHandoff: LiteratureSpectrumHandoffPayload | undefined;

function getSessionStorageSafe(): Storage | undefined {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof sessionStorage !== "undefined") {
      return sessionStorage;
    }
  } catch {
    /* sessionStorage blocked or unavailable */
  }
  return undefined;
}

export function requestLiteratureSpectrumHandoff(
  payload: LiteratureSpectrumHandoffPayload,
): void {
  pendingSpectrumHandoff = payload;
  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* sessionStorage quota or security error */
    }
  }
  if (
    typeof window !== "undefined" &&
    typeof window.dispatchEvent === "function" &&
    typeof CustomEvent === "function"
  ) {
    window.dispatchEvent(
      new CustomEvent<LiteratureSpectrumHandoffPayload>(
        ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
        { detail: payload },
      ),
    );
  }
}

export function consumeLiteratureSpectrumHandoff():
  | LiteratureSpectrumHandoffPayload
  | undefined {
  const now = Date.now();
  let result = pendingSpectrumHandoff;
  pendingSpectrumHandoff = undefined;

  if (
    result &&
    (typeof result.createdAt !== "number" ||
      now - result.createdAt >= HANDOFF_TTL_MS)
  ) {
    result = undefined;
  }

  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      const raw = storage.getItem(SESSION_STORAGE_KEY);
      storage.removeItem(SESSION_STORAGE_KEY);
      if (!result && raw) {
        const parsed = JSON.parse(raw) as LiteratureSpectrumHandoffPayload;
        if (
          parsed &&
          typeof parsed.createdAt === "number" &&
          now - parsed.createdAt < HANDOFF_TTL_MS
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
