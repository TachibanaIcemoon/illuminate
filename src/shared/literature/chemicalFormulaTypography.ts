/**
 * Deterministic scientific rich-text tokenizer for chemistry / materials /
 * catalysis prose. Splits text into plain / subscript / superscript tokens
 * (chemical formulas, ionic charges, NMR isotopes, hybridization, inverse
 * units, explicit `^`/`_`/LaTeX/HTML markup and existing Unicode glyphs) while
 * leaving identifiers (URLs, DOIs, arXiv, CAS, figure/table labels, years,
 * method codes such as B3LYP / MP2 / C18 / 3D) completely untouched.
 */
export interface ScientificTextToken {
  readonly kind: "text" | "sub" | "sup";
  readonly value: string;
}

const SUB_TO_ASCII: Readonly<Record<string, string>> = {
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

const SUP_TO_ASCII: Readonly<Record<string, string>> = {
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

export function foldChemicalSubSupToAscii(text: string): string {
  if (!text) return "";
  return text.replace(
    /[₀₁₂₃₄₅₆₇₈₉₊₋⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/gu,
    (ch) => SUB_TO_ASCII[ch] ?? SUP_TO_ASCII[ch] ?? ch,
  );
}

type TokenKind = ScientificTextToken["kind"];
interface Piece {
  readonly kind: TokenKind;
  readonly value: string;
}
interface MatchResult {
  readonly end: number;
  readonly pieces: readonly Piece[];
}

const words = (s: string): string[] => s.trim().split(/\s+/);

const ELEMENT_SYMBOLS = new Set(
  words(`H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co
  Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe
  Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl
  Pb Bi Th U D`),
);
/** Capitalized two-letter organic ligand abbreviations (Pr / Ac also elements). */
const CAPITAL_LIGANDS = new Set(words("Me Et Pr Bu Ph Ac Cp Bn Bz Tf Ts Ms Cy"));
/** Multi-character ligand / perovskite cation tokens checked before elements. */
const MULTI_CHAR_LIGANDS = ["Dipp", "Mes", "MA", "FA"] as const;
/** Lowercase ligands, only accepted inside parentheses / brackets. */
const PAREN_LIGANDS = words(
  "dtbbpy tmeda salen dppf dppe dppp phen acac bpy ppy tpy cod dba tBu iPr nBu py en",
);
const METALS = new Set(
  words(`Li Be Na Mg Al K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge Rb Sr Y Zr Nb Mo
  Tc Ru Rh Pd Ag Cd In Sn Sb Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf
  Ta W Re Os Ir Pt Au Hg Tl Pb Bi Th U`),
);
const SIGN_ONLY_CATIONS = new Set(words("H Li Na K Rb Cs Ag Cu Tl Au"));
const SIGN_ONLY_ANIONS = new Set(words("Cl Br"));
const HOMONUCLEAR = new Set(words("H2 D2 N2 O2 O3 F2 Cl2 Br2 I2 P4 S8 C60 C70"));
const MONO_CHARGED_IONS = new Set(
  words(`NH4 H3O OH NO3 NO2 ClO4 BF4 PF6 SbF6 MnO4 HCO3 HSO4 H2PO4 CN SCN N3 OAc
  AcO HCOO CH3COO OTf NTf2 IO4 ClO3 BrO3 ReO4 AuCl4 BH4 AlH4`),
);
/** Polyatomic anions whose charge digit is glued to the last count (SO42-). */
const MULTI_CHARGED_IONS: Readonly<Record<string, string>> = {
  SO4: "2", SO3: "2", CO3: "2", C2O4: "2", CrO4: "2", Cr2O7: "2", MoO4: "2",
  WO4: "2", SiO3: "2", S2O3: "2", S2O8: "2", HPO4: "2", PtCl6: "2",
  PtCl4: "2", PdCl4: "2", PO4: "3", AsO4: "3", VO4: "3", BO3: "3",
  "Fe(CN)6": "34",
};
/** Deuterium-containing formulas are only accepted when well-known (CD4 = immunology marker). */
const DEUTERATED_FORMULAS = new Set(
  words(`D2 D2O D2O2 CDCl3 CD2Cl2 CD3OD CD3CN C6D6 C7D8 C6D12 CD3COCD3 (CD3)2SO
  (CD3)2CO CD3SOCD3 D2SO4 NaOD DCl CD3CO2D CD3COOD CD3I ND3 C6D5CD3 CD3NO2`),
);
/** Biology / technology codes that happen to parse as element sequences. */
const FORMULA_DENYLIST =
  /^(?:HSP\d+|NOS\d|CHK\d|BNIP\d|HCN\d|SOD\d|P2[XY]\d+|CB\d|BV2|HK\d|SHP\d|NS\d+|PI3K|SN\d|C2C12|PS\d|PC\d+|U2OS|H\dN\d|NB\d)$/;

const ISOTOPE_MASSES: Readonly<Record<string, readonly number[]>> = {
  H: [1, 2, 3], C: [12, 13, 14], N: [14, 15], O: [16, 17, 18], F: [19],
  P: [31], B: [10, 11], Si: [29], Li: [6, 7], Na: [23], Mg: [25], Al: [27],
  Se: [77], Sn: [117, 119], Pt: [195], Cd: [111, 113], Xe: [129], Y: [89],
  Rh: [103], Hg: [199], Pb: [207], Cs: [133], Ag: [107, 109], V: [51],
  Cu: [63, 65], Zn: [67], Ti: [47, 49], K: [39], Ca: [43], S: [33], Cl: [35, 37],
};

const PROTECTED_PATTERNS: readonly RegExp[] = [
  /\bhttps?:\/\/[^\s<>"]+/gi,
  /\bwww\.[^\s<>"]+/gi,
  /\b(?:doi:\s*)?10\.\d{4,9}\/[^\s<>"]+/gi,
  /\barXiv:\s*[^\s<>"]+/gi,
  /\bPMC\d+/g,
  /\bPMID:?\s*\d+/gi,
  /\bISSN:?\s*\d{4}-\d{3}[\dX]/gi,
  /\b\d{2,7}-\d{2}-\d\b/g,
  /\bpp?\.\s*\d+(?:\s*[-–]\s*\d+)?/g,
  /\b(?:Fig(?:ure)?s?|Tables?|Schemes?|Eqn?s?|Equations?|Refs?|Sections?|Charts?|Movies?|Notes?)\.?\s*S?\d+[a-z]?/gi,
  /\b(?:Entry|Entries|Step|Run|Compound|Sample)\s*\d+[a-z]?/gi,
  /\b[1-9][a-z]\b/g,
  /\b(?:19|20)\d{2}\b/g,
  /\b(?:C18|C8|C4|[0-4]D|MP[234]|B3LYP|GGA|DFT|PBE0?|R\d|GPT-?\d[\w.-]*|Llama-?\d[\w.-]*|v\d+(?:\.\d+)*|S[1-79]|S\d{2,})\b/g,
];

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const isWordChar = (ch: string | undefined): boolean =>
  ch !== undefined && WORD_CHAR_RE.test(ch);
const text = (value: string): Piece => ({ kind: "text", value });
const sub = (value: string): Piece => ({ kind: "sub", value });
const sup = (value: string): Piece => ({ kind: "sup", value });

function stickyMatch(re: RegExp, source: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(source);
}

function buildProtectedMask(source: string): Uint8Array {
  const mask = new Uint8Array(source.length);
  for (const pattern of PROTECTED_PATTERNS) {
    pattern.lastIndex = 0;
    for (const m of source.matchAll(pattern)) {
      const start = m.index ?? 0;
      const raw = m[0].replace(/[.,;:)\]]+$/, "");
      mask.fill(1, start, start + Math.max(raw.length, 1));
    }
  }
  return mask;
}

// ---------------------------------------------------------------------------
// Markup and Unicode rules (no word-boundary requirement)
// ---------------------------------------------------------------------------
const UNICODE_SUB_RE = /[₀₁₂₃₄₅₆₇₈₉₊₋]+/uy;
const UNICODE_SUP_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/uy;
const HTML_TAG_RE = /<(sub|sup|inf)>([^<>]{1,24})<\/\1>/iy;
const LATEX_DOLLAR_RE = /\$([_^])\{?([^{}$]{1,16}?)\}?\$/y;
const LATEX_TEXTSCRIPT_RE = /\\text(sub|super)script\{([^{}]{1,16})\}/y;
const CARET_BRACE_RE = /\^\{([^{}]{1,16})\}/y;
const CARET_BARE_RE =
  /\^([+\-−]?\d{1,3}(?:[+\-−](?![\p{L}\p{N}]))?|[+\-−](?![\p{L}\p{N}])|[•·][+\-−]?)/uy;
const UNDERSCORE_BRACE_RE = /_\{([^{}]{1,16})\}/y;
const UNDERSCORE_BARE_RE = /_(\d{1,2})(?![a-z\d_])/y;

function matchMarkup(source: string, i: number): MatchResult | null {
  const ch = source[i];
  let m: RegExpExecArray | null;
  if ((m = stickyMatch(UNICODE_SUB_RE, source, i))) {
    return { end: i + m[0].length, pieces: [sub(foldChemicalSubSupToAscii(m[0]))] };
  }
  if ((m = stickyMatch(UNICODE_SUP_RE, source, i))) {
    return { end: i + m[0].length, pieces: [sup(foldChemicalSubSupToAscii(m[0]))] };
  }
  if (ch === "<" && (m = stickyMatch(HTML_TAG_RE, source, i))) {
    const inner = (m[2] ?? "").trim();
    if (!inner) return null;
    const kind = (m[1] ?? "").toLowerCase() === "sup" ? sup : sub;
    return { end: i + m[0].length, pieces: [kind(inner)] };
  }
  if (ch === "$" && (m = stickyMatch(LATEX_DOLLAR_RE, source, i))) {
    const inner = (m[2] ?? "").trim();
    if (!inner) return null;
    return { end: i + m[0].length, pieces: [m[1] === "^" ? sup(inner) : sub(inner)] };
  }
  if (ch === "\\" && (m = stickyMatch(LATEX_TEXTSCRIPT_RE, source, i))) {
    const inner = (m[2] ?? "").trim();
    return { end: i + m[0].length, pieces: [m[1] === "super" ? sup(inner) : sub(inner)] };
  }
  const prev = source[i - 1];
  if (ch === "^" && prev !== undefined && /[\p{L}\p{N})\]}]/u.test(prev)) {
    m = stickyMatch(CARET_BRACE_RE, source, i) ?? stickyMatch(CARET_BARE_RE, source, i);
    if (m?.[1]) return { end: i + m[0].length, pieces: [sup(m[1])] };
  }
  if (ch === "_" && prev !== undefined && /[\p{L}\p{N})\]]/u.test(prev)) {
    if ((m = stickyMatch(UNDERSCORE_BRACE_RE, source, i)) && m[1]) {
      return { end: i + m[0].length, pieces: [sub(m[1])] };
    }
    const elementLike = /[A-Z)\]]/.test(prev) || (/[a-z]/.test(prev) && /[A-Z]/.test(source[i - 2] ?? ""));
    if (elementLike && (m = stickyMatch(UNDERSCORE_BARE_RE, source, i)) && m[1]) {
      return { end: i + m[0].length, pieces: [sub(m[1])] };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Context rules: isotopes, units, hybridization, adducts, deuterated solvents
// ---------------------------------------------------------------------------
const NMR_KEYWORDS =
  "NMR|COSY|HSQC|HMBC|HMQC|NOESY|ROESY|TOCSY|DOSY|EXSY|DEPT|INEPT|MAS|CP\\/?MAS";
const ISOTOPE_RE = /(\d{1,3})([A-Z][a-z]?)(?![a-z\d])/y;
const ISOTOPE_DIRECT_CTX_RE = new RegExp(
  `^(?:\\{[^{}]{1,16}\\})?\\s*(?:[-‐–]\\s*)?(?:(?:${NMR_KEYWORDS})\\b|(?:label|enrich|isotop|tracer))`,
  "i",
);
const ISOTOPE_LIST_CTX_RE = new RegExp(
  `^(?:\\{[^{}]{1,16}\\})?(?:\\s*(?:,|and|\\/|&|[-‐–—])\\s*\\d{1,3}[A-Z][a-z]?(?:\\{[^{}]{1,16}\\})?)+\\s*(?:[-‐–]\\s*)?(?:${NMR_KEYWORDS}|correlation|coupling)\\b`,
  "i",
);

function matchIsotope(source: string, i: number): MatchResult | null {
  const m = stickyMatch(ISOTOPE_RE, source, i);
  if (!m?.[1] || !m[2]) return null;
  const mass = Number(m[1]);
  if (!ISOTOPE_MASSES[m[2]]?.includes(mass)) return null;
  const end = i + m[0].length;
  const after = source.slice(end, end + 96);
  const inBraces = source[i - 1] === "{" && source[end] === "}";
  if (!inBraces && !ISOTOPE_DIRECT_CTX_RE.test(after) && !ISOTOPE_LIST_CTX_RE.test(after)) {
    return null;
  }
  return { end, pieces: [sup(m[1]), text(m[2])] };
}

const UNIT_NEG_RE =
  /(mmol|μmol|µmol|nmol|mol|gcat|kg|mg|μg|µg|mL|μL|µL|min|cm|mm|nm|μm|µm|kPa|MPa|Pa|bar|Hz|eV|kJ|g|L|h|s|m|K|M|V|W|J)([-−][1-3])(?![\p{L}\p{N}])/uy;
const UNIT_POS_RE = /(cm|mm|nm|μm|µm|km|dm|m)([23])(?![\p{L}\p{N}])/uy;
const UNIT_PREV_WORD_RE =
  /^(?:[kmμµn]?g|gcat|[mμµn]?mol|[mμµ]?L|m?A|k?W|k?J|C|F|S|V|Pa|kPa|MPa|bar|ppm|cm|mm|nm|m|h|s|min|K|M)$/;

function unitContextAllows(source: string, i: number, unit: string): boolean {
  const prev = source[i - 1];
  if (prev !== undefined && !/[\s\d/·⋅(\[×*\u00a0]/.test(prev)) return false;
  if (unit.length > 1) return true;
  // Single-letter units (h, s, g, L, m, K, M, V, W, J) need a numeric / unit neighbour.
  if (prev === undefined) return false;
  if (/[\d(\[/·⋅]/.test(prev)) return true;
  const before = /(\S+)\s+$/.exec(source.slice(Math.max(0, i - 24), i))?.[1] ?? "";
  return /[\d/]$/.test(before) || /[(\[]$/.test(before) || UNIT_PREV_WORD_RE.test(before);
}

function matchUnit(source: string, i: number): MatchResult | null {
  const m = stickyMatch(UNIT_NEG_RE, source, i) ?? stickyMatch(UNIT_POS_RE, source, i);
  if (!m?.[1] || !m[2] || !unitContextAllows(source, i, m[1])) return null;
  return { end: i + m[0].length, pieces: [text(m[1]), sup(m[2])] };
}

const SP_RE = /sp([23])(?![\p{L}\p{N}])/uy;
const ADDUCT_RE =
  /\[\s*\d*M\s*(?:[+\-−]\s*\d*[A-Za-z0-9()]{1,12}\s*)*\](\d?[+\-−][•·]?|[•·][+\-−])(?![\p{L}\p{N}])/uy;
const DEUTERATED_SOLVENT_RE =
  /(DMSO|THF|DMF|acetone|methanol|ethanol|MeOH|EtOH|toluene|benzene|pyridine|acetonitrile|MeCN|chloroform|dioxane|AcOH|TFA|DCM|cyclohexane|nitromethane|HFIP|TFE|DMA|NMP|water|acetic acid)-d(\d{1,2})(?![\p{L}\p{N}])/uy;
const TIMES_TEN_RE = /×\s*10([-−]\d{1,2})(?![\d.])/uy;

function matchContextRules(source: string, i: number): MatchResult | null {
  const ch = source[i] ?? "";
  let m: RegExpExecArray | null;
  if (ch === "×" && (m = stickyMatch(TIMES_TEN_RE, source, i)) && m[1]) {
    const end = i + m[0].length;
    return { end, pieces: [text(m[0].slice(0, m[0].length - m[1].length)), sup(m[1])] };
  }
  if (/[a-zA-Zμµ]/.test(ch)) {
    const unit = matchUnit(source, i);
    if (unit) return unit;
  }
  if (isWordChar(source[i - 1])) return null;
  if (/\d/.test(ch) && source[i - 1] !== ".") return matchIsotope(source, i);
  if (ch === "s" && (m = stickyMatch(SP_RE, source, i)) && m[1]) {
    return { end: i + m[0].length, pieces: [text("sp"), sup(m[1])] };
  }
  if (ch === "[" && (m = stickyMatch(ADDUCT_RE, source, i)) && m[1]) {
    const charge = m[1];
    return { end: i + m[0].length, pieces: [text(m[0].slice(0, -charge.length)), sup(charge)] };
  }
  if ((m = stickyMatch(DEUTERATED_SOLVENT_RE, source, i)) && m[1] && m[2]) {
    return { end: i + m[0].length, pieces: [text(`${m[1]}-d`), sub(m[2])] };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Chemical formula parser
// ---------------------------------------------------------------------------
interface FormulaCtx {
  readonly src: string;
  readonly pieces: Piece[];
  readonly symbols: string[];
  readonly intCounts: string[];
  hasFractional: boolean;
  lastCountEnd: number;
  lastCountPiece: number;
  chargeAccepted: boolean;
}
type Snapshot = readonly [number, number, number, boolean, number, number];

const snapshot = (c: FormulaCtx): Snapshot => [
  c.pieces.length, c.symbols.length, c.intCounts.length, c.hasFractional, c.lastCountEnd, c.lastCountPiece,
];
function restore(c: FormulaCtx, s: Snapshot): void {
  c.pieces.length = s[0];
  c.symbols.length = s[1];
  c.intCounts.length = s[2];
  c.hasFractional = s[3];
  c.lastCountEnd = s[4];
  c.lastCountPiece = s[5];
}

function readSymbol(src: string, i: number, depth: number): string | null {
  for (const lig of MULTI_CHAR_LIGANDS) {
    if (src.startsWith(lig, i) && !/[a-z]/.test(src[i + lig.length] ?? "")) return lig;
  }
  const c0 = src[i] ?? "";
  if (/[A-Z]/.test(c0)) {
    const two = src.slice(i, i + 2);
    if (/^[A-Z][a-z]$/.test(two) && (ELEMENT_SYMBOLS.has(two) || CAPITAL_LIGANDS.has(two))) return two;
    if (ELEMENT_SYMBOLS.has(c0)) return c0;
    if (c0 === "T" && src[i + 1] === "x" && !/[a-z]/.test(src[i + 2] ?? "")) return "T";
    return null;
  }
  if (depth > 0) {
    for (const lig of PAREN_LIGANDS) {
      if (src.startsWith(lig, i) && !/[a-z]/.test(src[i + lig.length] ?? "")) return lig;
    }
  }
  return null;
}

const COUNT_RE = /(\d{1,3}(?:\.\d{1,3})?)([-−][xyzδ](?![a-zα-ω\d]))?|([xyzδn])(?![a-zα-ω\d])/uy;

function readCountInto(c: FormulaCtx, i: number): number {
  const m = stickyMatch(COUNT_RE, c.src, i);
  if (!m) return i;
  const num = m[1];
  if (num !== undefined) {
    const isDecimal = num.includes(".");
    if (!isDecimal && (num.startsWith("0") || num.length > 2)) return i;
    if (isDecimal || m[2]) c.hasFractional = true;
    else c.intCounts.push(num);
  } else {
    c.hasFractional = true;
  }
  c.pieces.push(sub(m[0]));
  c.lastCountPiece = c.pieces.length - 1;
  c.lastCountEnd = i + m[0].length;
  return c.lastCountEnd;
}

const BRACKET_CHARGE_RE = /(\d?[+\-−])(?![\p{L}\p{N}+\-−])/uy;
const CHARGE_RE = /([•·])?([+\-−])(?![\p{L}\p{N}+\-−])/uy;
const SUSPENDED_HYPHEN_RE = /^\s*(?:,|and\b|or\b|nor\b|to\b)/;

function parseUnits(c: FormulaCtx, start: number, depth: number): number {
  const src = c.src;
  let i = start;
  while (i < src.length && !c.chargeAccepted) {
    const ch = src[i];
    if ((ch === "(" || ch === "[") && depth < 3) {
      const close = ch === "(" ? ")" : "]";
      const saved = snapshot(c);
      c.pieces.push(text(ch));
      const j = parseUnits(c, i + 1, depth + 1);
      if (j === i + 1 || src[j] !== close) {
        restore(c, saved);
        break;
      }
      c.pieces.push(text(close));
      i = j + 1;
      const bracketCharge = ch === "[" && depth === 0 ? stickyMatch(BRACKET_CHARGE_RE, src, i) : null;
      if (bracketCharge?.[1]) {
        c.pieces.push(sup(bracketCharge[1]));
        c.chargeAccepted = true;
        return i + bracketCharge[0].length;
      }
      i = readCountInto(c, i);
      continue;
    }
    const sym = readSymbol(src, i, depth);
    if (!sym) break;
    c.pieces.push(text(sym));
    c.symbols.push(sym);
    i += sym.length;
    if (sym === "Cp" && src[i] === "*") {
      c.pieces.push(text("*"));
      i += 1;
    }
    i = readCountInto(c, i);
  }
  return i;
}

function applyCharge(c: FormulaCtx, start: number, i: number): number {
  const m = stickyMatch(CHARGE_RE, c.src, i);
  if (!m?.[2]) return i;
  const marker = m[1] ?? "";
  const sign = m[2];
  const end = i + m[0].length;
  const base = c.src.slice(start, i);
  const isMinus = sign !== "+";
  const suspended = isMinus && SUSPENDED_HYPHEN_RE.test(c.src.slice(end, end + 6));
  const countAtEnd = c.lastCountEnd === i && c.lastCountPiece === c.pieces.length - 1;
  const lastCount = countAtEnd ? (c.pieces[c.lastCountPiece]?.value ?? "") : "";
  const single = c.symbols.length === 1 && !base.includes("(") && !base.includes("[");
  const accept = (pieces: Piece[], dropLast: boolean): number => {
    if (dropLast) {
      c.pieces.length -= 1;
      const idx = c.intCounts.lastIndexOf(lastCount);
      if (idx >= 0) c.intCounts.splice(idx, 1);
    }
    c.pieces.push(...pieces);
    c.chargeAccepted = true;
    return end;
  };
  if (marker) {
    if (!/[•·]/.test(marker) || c.symbols.length === 0) return i;
    return accept([sup(`${marker}${sign}`)], false);
  }
  const sym = c.symbols[0] ?? "";
  if (single && countAtEnd && /^[1-8]$/.test(lastCount) && !isMinus && METALS.has(sym)) {
    return accept([sup(`${lastCount}${sign}`)], true);
  }
  if (single && c.lastCountPiece < 0) {
    if ((!isMinus && SIGN_ONLY_CATIONS.has(sym)) || (isMinus && !suspended && SIGN_ONLY_ANIONS.has(sym))) {
      return accept([sup(sign)], false);
    }
    return i;
  }
  if (MONO_CHARGED_IONS.has(base) && !suspended) return accept([sup(sign)], false);
  if (isMinus && countAtEnd && /^\d{2,3}$/.test(lastCount)) {
    const allowed = MULTI_CHARGED_IONS[base.slice(0, -1)];
    const digit = lastCount.slice(-1);
    if (allowed?.includes(digit)) {
      return accept([sub(lastCount.slice(0, -1)), sup(`${digit}${sign}`)], true);
    }
  }
  return i;
}

function matchFormula(source: string, start: number, mask: Uint8Array): MatchResult | null {
  const c: FormulaCtx = {
    src: source, pieces: [], symbols: [], intCounts: [], hasFractional: false,
    lastCountEnd: -1, lastCountPiece: -1, chargeAccepted: false,
  };
  let i = parseUnits(c, start, 0);
  if (i === start || c.symbols.length === 0) return null;
  if (!c.chargeAccepted && /[·⋅]/.test(source[i] ?? "")) {
    const hydrate = stickyMatch(/[·⋅](?:\d{1,2}(?:\.\d)?|[xn])?/y, source, i);
    if (hydrate) {
      const saved = snapshot(c);
      c.pieces.push(text(hydrate[0]));
      const j = parseUnits(c, i + hydrate[0].length, 0);
      if (j === i + hydrate[0].length) restore(c, saved);
      else i = j;
    }
  }
  const base = source.slice(start, i);
  if (!c.chargeAccepted) i = applyCharge(c, start, i);
  if (isWordChar(source[i])) return null;
  for (let k = start; k < i; k++) if (mask[k]) return null;
  if (!c.pieces.some((p) => p.kind !== "text")) return null;
  if (c.symbols.length === 1 && !HOMONUCLEAR.has(base) && !c.chargeAccepted) return null;
  if (c.symbols.includes("D") && !DEUTERATED_FORMULAS.has(base)) return null;
  if (FORMULA_DENYLIST.test(base)) return null;
  if (c.intCounts.includes("1") && !c.hasFractional) return null;
  return { end: i, pieces: c.pieces };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
function pushPiece(out: ScientificTextToken[], piece: Piece): void {
  if (!piece.value) return;
  const last = out[out.length - 1];
  if (piece.kind === "text" && last?.kind === "text") {
    out[out.length - 1] = { kind: "text", value: last.value + piece.value };
    return;
  }
  out.push({ kind: piece.kind, value: piece.value });
}

export function tokenizeScientificRichText(text: string): ScientificTextToken[] {
  if (!text) return [];
  const mask = buildProtectedMask(text);
  const out: ScientificTextToken[] = [];
  let i = 0;
  while (i < text.length) {
    if (mask[i]) {
      let j = i;
      while (j < text.length && mask[j]) j++;
      pushPiece(out, { kind: "text", value: text.slice(i, j) });
      i = j;
      continue;
    }
    const ch = text[i] ?? "";
    const result =
      matchMarkup(text, i) ??
      matchContextRules(text, i) ??
      (/[A-Z([]/.test(ch) && !isWordChar(text[i - 1]) ? matchFormula(text, i, mask) : null);
    if (result && result.end > i) {
      for (const piece of result.pieces) pushPiece(out, piece);
      i = result.end;
      continue;
    }
    pushPiece(out, { kind: "text", value: ch });
    i += 1;
  }
  return out;
}

const ASCII_TO_SUB: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(SUB_TO_ASCII).map(([u, a]) => [a, u])),
  "−": "₋", "=": "₌", "(": "₍", ")": "₎", x: "ₓ",
};
const ASCII_TO_SUP: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(SUP_TO_ASCII).map(([u, a]) => [a, u])),
  "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ",
};

export function formatChemicalSubSupUnicode(text: string): string {
  if (!text) return "";
  return tokenizeScientificRichText(text)
    .map((tok) => {
      if (tok.kind === "text") return tok.value;
      const map = tok.kind === "sub" ? ASCII_TO_SUB : ASCII_TO_SUP;
      return Array.from(tok.value, (ch) => map[ch] ?? ch).join("");
    })
    .join("");
}
