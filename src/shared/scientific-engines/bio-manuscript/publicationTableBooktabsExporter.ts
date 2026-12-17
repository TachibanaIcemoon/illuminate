/**
 * Multi-Target Academic Publication Table Exporter
 * (`LaTeX booktabs`, `Word HTML`, `GFM Markdown`)
 *
 * Deterministically converts catalysis/bioassay screening and metric tables containing:
 * - `value ± uncertainty` measurements (with fixed-decimal or IUPAC sig-fig rounding)
 * - Bold best-in-column (and optional underlined second-best) metric highlighting
 * - Superscript footnote markers (`a, b, c, ...`) across captions, headers, and cells
 * - Stoichiometric, coordination, isotopic, and ionic chemical formulas (`CH2Cl2`,
 *   `Pd(PPh3)4`, `[Ir(dtbbpy)(ppy)2]PF6`, `CuSO4·5H2O`, `SO4^2-`, `Cu2+`, `[M+2H]2+`)
 * - Optional grouped column spanners (`\cmidrule(lr){...}` / `<th colspan="...">`)
 *
 * into camera-ready LaTeX `booktabs`, Microsoft Word-pasteable three-line HTML `<table>`,
 * and GitHub Flavored Markdown (GFM).
 */

export type ColumnAlignment = "left" | "center" | "right";
export type BestHighlightDirection = "max" | "min" | "none";
export type ExportTarget = "latex" | "html" | "markdown";
export type LatexFormulaStyle = "textsubscript" | "math" | "mhchem";
export type LatexFootnoteLayout = "lines" | "inline" | "threeparttable";
export type MarkdownScriptStyle = "html" | "unicode";

export interface PublicationColumnSpec {
  key: string;
  header: string;
  unit?: string;
  align?: ColumnAlignment;
  decimals?: number;
  uncertaintySigFigs?: 1 | 2;
  highlightBest?: BestHighlightDirection;
  highlightSecondBest?: boolean;
  includeCensoredInBest?: boolean;
  isFormula?: boolean;
  footnotes?: string[];
  naText?: string;
}

export interface PublicationColumnGroup {
  header: string;
  startIndex: number;
  span: number;
  footnotes?: string[];
}

export interface PublicationCellSpec {
  value?: number | string | null;
  uncertainty?: number | null;
  prefix?: string;
  suffix?: string;
  footnotes?: string[];
  isFormula?: boolean;
  bold?: boolean;
  underline?: boolean;
  italic?: boolean;
  excludeFromBest?: boolean;
  naText?: string;
}

export type PublicationCellInput =
  | PublicationCellSpec
  | number
  | string
  | null
  | undefined;

export interface PublicationRowObject {
  cells: Record<string, PublicationCellInput>;
  excludeFromBest?: boolean;
  dividerAfter?: boolean;
  footnotes?: string[];
}

export type PublicationRowInput =
  | PublicationRowObject
  | Record<string, PublicationCellInput>;

export interface PublicationFootnoteItem {
  marker?: string;
  text: string;
}

export type PublicationFootnoteInput =
  | Record<string, string>
  | Array<PublicationFootnoteItem | string>;

export interface PublicationTableOptions {
  parseStringMetrics?: boolean;
  autoDetectFormulas?: boolean;
  naText?: string;
  tieTolerance?: number;
  highlightSecondBest?: boolean;
  italicFootnoteMarkers?: boolean;
  latexPlacement?: string;
  latexTwoColumn?: boolean;
  latexFormulaStyle?: LatexFormulaStyle;
  latexFootnoteLayout?: LatexFootnoteLayout;
  markdownScriptStyle?: MarkdownScriptStyle;
  wordFontFamily?: string;
  wordFontSizePt?: number;
}

export interface PublicationTableSpec {
  caption?: string;
  tableNumber?: string | number;
  label?: string;
  columns: PublicationColumnSpec[];
  columnGroups?: PublicationColumnGroup[];
  rows: PublicationRowInput[];
  footnotes?: PublicationFootnoteInput;
  options?: PublicationTableOptions;
}

export interface PublicationColumnStats {
  columnKey: string;
  numericCount: number;
  min: number | null;
  max: number | null;
  bestValue: number | null;
  bestRowIndices: number[];
  secondBestValue: number | null;
  secondBestRowIndices: number[];
}

export interface ResolvedFootnote {
  marker: string;
  text: string;
  referencedCount: number;
}

export interface PublicationTableExportResult {
  latex: string;
  wordHtml: string;
  markdown: string;
  columnStats: Record<string, PublicationColumnStats>;
  footnotes: ResolvedFootnote[];
  warnings: string[];
}

export interface ParsedMetricString {
  isNumeric: boolean;
  numericValue: number | null;
  uncertainty: number | null;
  rawValueDigits: string | null;
  rawUncertaintyDigits: string | null;
  prefix: string;
  suffix: string;
  footnotes: string[];
  cleanText: string;
  isCensored: boolean;
}

type RichSegment =
  | { kind: "text"; text: string }
  | { kind: "sub"; text: string }
  | { kind: "sup"; text: string }
  | { kind: "dot" };

const IUPAC_ELEMENTS = new Set<string>([
  "H", "D", "T", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne",
  "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca", "Sc", "Ti",
  "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn", "Ga", "Ge", "As", "Se",
  "Br", "Kr", "Rb", "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd",
  "Ag", "Cd", "In", "Sn", "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce",
  "Pr", "Nd", "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb",
  "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg", "Tl", "Pb",
  "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th", "Pa", "U", "Np", "Pu",
  "Am", "Cm", "Bk", "Cf", "Es", "Fm", "Md", "No", "Lr", "Rf", "Db", "Sg",
  "Bh", "Hs", "Mt", "Ds", "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
]);

const CHEMICAL_GROUP_TOKENS = [
  "dtbbpy", "Fmoc", "TBDPS", "TIPS", "binap", "dppf", "acac", "phen",
  "Boc", "Cbz", "Piv", "TMS", "TBS", "Mes", "dba", "bpy", "ppy", "cod", "nbd",
  "iPr", "nPr", "nBu", "iBu", "sBu", "tBu",
  "Me", "Et", "Pr", "Bu", "Ph", "Ar", "Ac", "Bn", "Bz", "Ts", "Ms", "Tf", "Cp", "Cy", "Ad",
];

const HOMONUCLEAR_MOLECULES = new Set<string>([
  "H2", "D2", "T2", "N2", "O2", "O3", "F2", "Cl2", "Br2", "I2", "P4", "S8", "C60", "C70",
]);

const DIATOMIC_NONMETAL_ATOMS = new Set<string>(["H", "D", "T", "C", "N"]);

const BIOASSAY_ACRONYM_EXCLUSIONS = new Set<string>([
  "IC50", "IC90", "ID50", "IN50", "CC50", "GI50", "LC50", "LD50", "ED50", "TD50",
]);

const UNICODE_SUB_MAP: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
  "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
};

const UNICODE_SUP_MAP: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  "a": "ᵃ", "b": "ᵇ", "c": "ᶜ", "d": "ᵈ", "e": "ᵉ", "f": "ᶠ",
  "g": "ᵍ", "h": "ʰ", "i": "ⁱ", "j": "ʲ", "k": "ᵏ", "l": "ˡ",
  "m": "ᵐ", "n": "ⁿ", "o": "ᵒ", "p": "ᵖ", "r": "ʳ", "s": "ˢ",
  "t": "ᵗ", "u": "ᵘ", "v": "ᵛ", "w": "ʷ", "x": "ˣ", "y": "ʸ", "z": "ᶻ",
};

/**
 * Converts a 0-based footnote index to an academic alphabetic marker:
 * `0 -> "a"`, `1 -> "b"`, ..., `25 -> "z"`, `26 -> "aa"`.
 */
export function indexToFootnoteMarker(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError(`Footnote index must be a non-negative integer, got ${index}.`);
  }
  let n = index;
  let marker = "";
  while (n >= 0) {
    marker = String.fromCharCode(97 + (n % 26)) + marker;
    n = Math.floor(n / 26) - 1;
  }
  return marker;
}

const LATEX_CHAR_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  "&": "\\&",
  "%": "\\%",
  "$": "\\$",
  "#": "\\#",
  "_": "\\_",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
  "<": "$<$",
  ">": "$>$",
  "≤": "$\\leq$",
  "≥": "$\\geq$",
  "±": "$\\pm$",
  "×": "$\\times$",
  "°": "$^\\circ$",
  "μ": "$\\mu$",
  "µ": "$\\mu$",
  "α": "$\\alpha$",
  "β": "$\\beta$",
  "γ": "$\\gamma$",
  "δ": "$\\delta$",
  "Δ": "$\\Delta$",
  "ε": "$\\varepsilon$",
  "η": "$\\eta$",
  "κ": "$\\kappa$",
  "λ": "$\\lambda$",
  "π": "$\\pi$",
  "σ": "$\\sigma$",
  "τ": "$\\tau$",
  "ω": "$\\omega$",
  "Ω": "$\\Omega$",
  "Å": "\\AA{}",
  "Å": "\\AA{}",
  "—": "---",
  "–": "--",
  "−": "$-$",
  "•": "$\\bullet$",
  "·": "$\\cdot$",
};

function escapeLatexText(raw: string): string {
  let out = "";
  for (const ch of raw) {
    out += LATEX_CHAR_ESCAPES[ch] ?? ch;
  }
  return out;
}

function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeMarkdownText(raw: string): string {
  return raw
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

/**
 * Checks whether a purely alphabetical string decomposes 100% into valid
 * IUPAC element symbols (`H`, `Pd`, `Cl`, ...) and standard organic/ligand groups (`Ph`, `Et`, `dppf`, ...).
 */
function canDecomposeIntoChemicalAtoms(alpha: string): { valid: boolean; atomCount: number } {
  const memo = new Map<number, number | null>();

  function dfs(pos: number): number | null {
    if (pos === alpha.length) return 0;
    if (memo.has(pos)) return memo.get(pos)!;

    for (const grp of CHEMICAL_GROUP_TOKENS) {
      if (alpha.startsWith(grp, pos)) {
        const sub = dfs(pos + grp.length);
        if (sub !== null) {
          const total = sub + 2;
          memo.set(pos, total);
          return total;
        }
      }
    }

    if (pos + 2 <= alpha.length) {
      const two = alpha.slice(pos, pos + 2);
      if (IUPAC_ELEMENTS.has(two)) {
        const sub = dfs(pos + 2);
        if (sub !== null) {
          const total = sub + 1;
          memo.set(pos, total);
          return total;
        }
      }
    }

    const one = alpha.slice(pos, pos + 1);
    if (IUPAC_ELEMENTS.has(one)) {
      const sub = dfs(pos + 1);
      if (sub !== null) {
        const total = sub + 1;
        memo.set(pos, total);
        return total;
      }
    }

    memo.set(pos, null);
    return null;
  }

  const count = dfs(0);
  return { valid: count !== null && count > 0, atomCount: count ?? 0 };
}

/**
 * Conservatively identifies unambiguous chemical formula tokens in free text
 * while rejecting gene/protein names (`Cas9`, `CYP3A4`, `p53`), compound IDs (`1a`, `2b`),
 * well/table labels (`S1`, `B2`, `H12`, `C18`), and bioassay acronyms (`IC50`).
 */
function isUnambiguousChemicalToken(token: string): boolean {
  if (!token || BIOASSAY_ACRONYM_EXCLUSIONS.has(token)) return false;

  // Mass-spectrometry bracketed adduct ions: [M+H]+, [M+Na]+, [M+2H]2+, [2M+Na]+, [M-H]-
  if (/^\[\d*M[+-][A-Za-z0-9+]+\]\d*[+-]$/.test(token)) {
    return true;
  }

  // Must contain a digit, caret, or ionic trailing charge to benefit from formula formatting
  if (!/[\d^]|[A-Za-z)\]][+-]$/.test(token)) {
    return false;
  }

  // Reject bare compound labels like 1a, 2b, 12c
  if (/^\d+[a-z]$/.test(token)) {
    return false;
  }

  // Strip optional leading organic locant prefix such as 1,2- or 2-
  const locantMatch = /^(?:\d+(?:,\d+)*-|tert-|sec-|iso-)+/.exec(token);
  const body = locantMatch ? token.slice(locantMatch[0].length) : token;
  if (!body || !/[\d^+-]/.test(body)) return false;

  // Single element + digits only (e.g. S1, B2, H12, C18 vs O2, N2, H2, S8)
  if (/^[A-Z][a-z]?\d+$/.test(body)) {
    return HOMONUCLEAR_MOLECULES.has(body);
  }

  // Check balanced parentheses/brackets
  let parenDepth = 0;
  let bracketDepth = 0;
  for (const ch of body) {
    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth--;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth--;
    if (parenDepth < 0 || bracketDepth < 0) return false;
  }
  if (parenDepth !== 0 || bracketDepth !== 0) return false;

  // Remove explicit charge/isotope carets for atom validation
  const withoutCarets = body
    .replace(/\^\{[0-9+-•]+\}/g, "")
    .replace(/\^[0-9]+[+-]?/g, "")
    .replace(/\^[•]?[+-]\d*/g, "");

  // Reject characters never present in chemical formulas
  if (!/^[A-Za-z0-9()[\]·•.+\-]+$/.test(withoutCarets)) {
    return false;
  }

  // Extract every alphabetical cluster and verify all of them decompose into real elements/ligands
  const alphaClusters = withoutCarets.match(/[A-Za-z]+/g);
  if (!alphaClusters || alphaClusters.length === 0) return false;

  let totalAtoms = 0;
  for (const cluster of alphaClusters) {
    const res = canDecomposeIntoChemicalAtoms(cluster);
    if (!res.valid) return false;
    totalAtoms += res.atomCount;
  }

  // Monatomic ions like Cu2+, Fe3+, Na+, Cl- have totalAtoms === 1 and end in [+-]
  if (totalAtoms === 1) {
    return /[+-]$/.test(body);
  }

  return totalAtoms >= 2;
}

function appendTextSegment(segments: RichSegment[], text: string): void {
  if (!text) return;
  const prev = segments[segments.length - 1];
  if (prev && prev.kind === "text") {
    prev.text += text;
  } else {
    segments.push({ kind: "text", text });
  }
}

/**
 * Parses a single chemical formula adduct part (without hydrate dots) into RichSegments.
 */
function parseChemicalPartSegments(part: string): RichSegment[] {
  const segments: RichSegment[] = [];
  if (!part) return segments;

  let i = 0;

  // 1. Optional leading organic locant prefix (e.g., "1,2-", "1,4-", "2-")
  const locantMatch = /^(?:\d+(?:,\d+)*-|N,N-|o-|m-|p-|tert-|sec-|iso-)+/.exec(part);
  if (locantMatch && locantMatch[0].length < part.length) {
    appendTextSegment(segments, locantMatch[0]);
    i += locantMatch[0].length;
  }

  // 2. Leading stoichiometric coefficient (e.g. "5" in "5H2O" or "2" in "2NaCl")
  const coeffMatch = /^\d+/.exec(part.slice(i));
  if (coeffMatch && i + coeffMatch[0].length < part.length) {
    const nextChar = part[i + coeffMatch[0].length];
    if (/[A-Z[(^]/.test(nextChar)) {
      appendTextSegment(segments, coeffMatch[0]);
      i += coeffMatch[0].length;
    }
  }

  // Check if entire remaining part is a monatomic multivalent ion like Cu2+, Fe3+, Mg2+, Ca2+
  const rem = part.slice(i);
  const monatomicMatch = /^([A-Z][a-z]?)([2-9][+-]|[+-])$/.exec(rem);
  if (
    monatomicMatch &&
    IUPAC_ELEMENTS.has(monatomicMatch[1]) &&
    !(monatomicMatch[2].length === 2 && DIATOMIC_NONMETAL_ATOMS.has(monatomicMatch[1]))
  ) {
    appendTextSegment(segments, monatomicMatch[1]);
    segments.push({ kind: "sup", text: monatomicMatch[2] });
    return segments;
  }

  let bracketDepth = 0;

  while (i < part.length) {
    const ch = part[i];

    // Explicit superscript caret: ^13C, ^{13}C, SO4^2-, SO4^{2-}, O2^•-
    if (ch === "^") {
      if (part[i + 1] === "{") {
        const closeIdx = part.indexOf("}", i + 2);
        if (closeIdx !== -1) {
          const supContent = part.slice(i + 2, closeIdx);
          if (supContent) segments.push({ kind: "sup", text: supContent });
          i = closeIdx + 1;
          continue;
        }
      }
      const rest = part.slice(i + 1);
      // Isotope prefix before an element letter, e.g. ^13C, ^2H, ^18O
      const isoMatch = /^(\d+)([A-Z])/.exec(rest);
      if (isoMatch) {
        segments.push({ kind: "sup", text: isoMatch[1] });
        i += 1 + isoMatch[1].length;
        continue;
      }
      // Charge superscript, e.g. ^2-, ^3+, ^+, ^-, ^•-
      const chargeMatch = /^(\d*[•]?[+-]|[+-]\d*|\d+)/.exec(rest);
      if (chargeMatch) {
        segments.push({ kind: "sup", text: chargeMatch[1] });
        i += 1 + chargeMatch[1].length;
        continue;
      }
    }

    if (ch === "[") {
      bracketDepth++;
      appendTextSegment(segments, ch);
      i++;
      // Leading multiplier inside bracketed MS ion, e.g., [2M+Na]+
      const innerCoeff = /^\d+(?=[A-Z])/.exec(part.slice(i));
      if (innerCoeff) {
        appendTextSegment(segments, innerCoeff[0]);
        i += innerCoeff[0].length;
      }
      continue;
    }

    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      appendTextSegment(segments, ch);
      i++;
      if (bracketDepth === 0) {
        // Check for trailing bracket ion charge: ]+, ]-, ]2+, ]3-
        const afterBracket = part.slice(i);
        const bracketCharge = /^(\d*[+-])$/.exec(afterBracket);
        if (bracketCharge) {
          segments.push({ kind: "sup", text: bracketCharge[1] });
          i += bracketCharge[1].length;
          continue;
        }
      }
      continue;
    }

    // Inside MS adduct brackets like [M+2H], '+' or '-' followed by stoichiometric digits
    if (bracketDepth > 0 && (ch === "+" || ch === "-")) {
      appendTextSegment(segments, ch);
      i++;
      const adductCoeff = /^\d+(?=[A-Z(])/.exec(part.slice(i));
      if (adductCoeff) {
        appendTextSegment(segments, adductCoeff[0]);
        i += adductCoeff[0].length;
      }
      continue;
    }

    // Trailing single +/- charge at end of polyatomic ion: NH4+, NO3-, OH-, PF6-
    if ((ch === "+" || ch === "-" || ch === "•") && i >= part.length - 2) {
      const tail = part.slice(i);
      if (/^[•]?[+-]$/.test(tail) && i > 0 && /[A-Za-z0-9)\]]/.test(part[i - 1])) {
        segments.push({ kind: "sup", text: tail });
        i = part.length;
        continue;
      }
    }

    // Stoichiometric subscript digits (including fractional stoichiometry like Fe0.5Co0.5O2)
    if (/\d/.test(ch) && i > 0 && /[A-Za-z)\]]/.test(part[i - 1])) {
      const numMatch = /^\d+(?:\.\d+)?/.exec(part.slice(i));
      if (numMatch) {
        segments.push({ kind: "sub", text: numMatch[0] });
        i += numMatch[0].length;
        continue;
      }
    }

    appendTextSegment(segments, ch);
    i++;
  }

  return segments;
}

/**
 * Parses a chemical formula string (potentially containing hydrate dots `·`, slashes `/`,
 * or trailing parenthetical conditions like `Pd(PPh3)4 (5 mol%)`) into RichSegments.
 */
function parseChemicalFormulaToSegments(formula: string): RichSegment[] {
  const segments: RichSegment[] = [];
  if (!formula) return segments;

  // Preserve whitespace runs and parenthesized condition annotations like "(5 mol%)" or "(9:1)"
  const tokenRegex = /(\([^()]*\s[^()]*\)|\([0-9.:%]+\)|\s+|[^\s]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(formula)) !== null) {
    const tok = match[0];
    if (/^\s+$/.test(tok)) {
      appendTextSegment(segments, tok);
      continue;
    }
    if (
      (tok.startsWith("(") && tok.endsWith(")") && (/[\s:%]/.test(tok) || /^\([0-9.,]+\)$/.test(tok))) ||
      /^[0-9.]+%$/.test(tok)
    ) {
      appendTextSegment(segments, tok);
      continue;
    }

    // Split solvent mixtures on '/' (e.g. "CH2Cl2/MeOH")
    const slashParts = tok.split("/");
    for (let sIdx = 0; sIdx < slashParts.length; sIdx++) {
      if (sIdx > 0) appendTextSegment(segments, "/");
      const slashPart = slashParts[sIdx];

      // Split hydrate/adduct dots: '·', '•', or '.' immediately before an element/group (preserving decimal stoichiometries like La0.8Sr0.2MnO3)
      const hydrateParts = slashPart.split(/[·•]|(?<=[A-Za-z0-9)\]])\.(?=[A-Z[(])/);
      for (let hIdx = 0; hIdx < hydrateParts.length; hIdx++) {
        if (hIdx > 0) segments.push({ kind: "dot" });
        const subSegs = parseChemicalPartSegments(hydrateParts[hIdx]);
        for (const seg of subSegs) {
          if (seg.kind === "text") appendTextSegment(segments, seg.text);
          else segments.push(seg);
        }
      }
    }
  }

  return segments;
}

/**
 * Parses arbitrary rich prose/header/cell text, supporting explicit `\ce{...}` blocks
 * and optional conservative chemical formula auto-detection.
 */
function parseRichTextToSegments(
  input: string,
  options: { isFormula: boolean; autoDetectFormulas: boolean },
): RichSegment[] {
  if (!input) return [];

  // Extract explicit \ce{...} blocks first (supports nested braces like \ce{SO4^{2-}})
  const blocks: Array<{ kind: "ce" | "plain"; content: string }> = [];
  let cursor = 0;

  while (cursor < input.length) {
    const ceIdx = input.indexOf("\\ce{", cursor);
    if (ceIdx === -1) {
      blocks.push({ kind: "plain", content: input.slice(cursor) });
      break;
    }
    if (ceIdx > cursor) {
      blocks.push({ kind: "plain", content: input.slice(cursor, ceIdx) });
    }
    let depth = 1;
    let scan = ceIdx + 4;
    while (scan < input.length && depth > 0) {
      if (input[scan] === "{") depth++;
      else if (input[scan] === "}") depth--;
      scan++;
    }
    if (depth === 0) {
      blocks.push({ kind: "ce", content: input.slice(ceIdx + 4, scan - 1) });
      cursor = scan;
    } else {
      blocks.push({ kind: "plain", content: input.slice(ceIdx) });
      break;
    }
  }

  const result: RichSegment[] = [];

  for (const block of blocks) {
    if (block.kind === "ce" || options.isFormula) {
      for (const seg of parseChemicalFormulaToSegments(block.content)) {
        if (seg.kind === "text") appendTextSegment(result, seg.text);
        else result.push(seg);
      }
      continue;
    }

    if (!options.autoDetectFormulas) {
      appendTextSegment(result, block.content);
      continue;
    }

    // Tokenize preserving whitespace and surrounding punctuation
    const parts = block.content.split(/(\s+)/);
    for (const part of parts) {
      if (!part || /^\s+$/.test(part)) {
        appendTextSegment(result, part);
        continue;
      }

      // Strip leading/trailing sentence punctuation like ',', ';', ':', '(', ')' (only when unmatched)
      let lead = "";
      let core = part;
      let trail = "";

      while (core.length > 0 && /^[,;:"']/.test(core)) {
        lead += core[0];
        core = core.slice(1);
      }
      while (core.length > 0 && /[,;:.!?"']$/.test(core)) {
        trail = core[core.length - 1] + trail;
        core = core.slice(0, -1);
      }
      if (core.startsWith("(") && core.endsWith(")") && !core.slice(1, -1).includes("(")) {
        lead += "(";
        trail = ")" + trail;
        core = core.slice(1, -1);
      }

      appendTextSegment(result, lead);

      const slashTokens = core.split("/");
      for (let sIdx = 0; sIdx < slashTokens.length; sIdx++) {
        if (sIdx > 0) appendTextSegment(result, "/");
        const candidate = slashTokens[sIdx];
        const hydrateSubParts = candidate.split("·");
        const allValid =
          candidate.length > 0 &&
          hydrateSubParts.every((hp) => {
            const strippedCoeff = hp.replace(/^\d+(?=[A-Z[(])/, "");
            return isUnambiguousChemicalToken(strippedCoeff);
          });

        if (allValid) {
          for (const seg of parseChemicalFormulaToSegments(candidate)) {
            if (seg.kind === "text") appendTextSegment(result, seg.text);
            else result.push(seg);
          }
        } else {
          appendTextSegment(result, candidate);
        }
      }

      appendTextSegment(result, trail);
    }
  }

  return result;
}

function toUnicodeScript(text: string, map: Record<string, string>): string | null {
  let out = "";
  for (const ch of text) {
    const mapped = map[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

function renderSegments(
  segments: RichSegment[],
  target: ExportTarget,
  options?: {
    latexFormulaStyle?: LatexFormulaStyle;
    markdownScriptStyle?: MarkdownScriptStyle;
  },
): string {
  if (segments.length === 0) return "";

  if (target === "latex") {
    const style = options?.latexFormulaStyle ?? "textsubscript";
    if (style === "mhchem") {
      // Reconstruct clean mhchem or standard escaped segments
      return segments
        .map((seg) => {
          if (seg.kind === "text") return escapeLatexText(seg.text);
          if (seg.kind === "sub") return `\\textsubscript{${escapeLatexText(seg.text)}}`;
          if (seg.kind === "sup") return `\\textsuperscript{${escapeLatexText(seg.text)}}`;
          return "$\\cdot$";
        })
        .join("");
    }
    if (style === "math") {
      return segments
        .map((seg) => {
          if (seg.kind === "text") return escapeLatexText(seg.text);
          if (seg.kind === "sub") return `$_{\\mathrm{${escapeLatexText(seg.text)}}}$`;
          if (seg.kind === "sup") return `$^{\\mathrm{${escapeLatexText(seg.text)}}}$`;
          return "$\\cdot$";
        })
        .join("");
    }
    return segments
      .map((seg) => {
        if (seg.kind === "text") return escapeLatexText(seg.text);
        if (seg.kind === "sub") return `\\textsubscript{${escapeLatexText(seg.text)}}`;
        if (seg.kind === "sup") return `\\textsuperscript{${escapeLatexText(seg.text)}}`;
        return "$\\cdot$";
      })
      .join("");
  }

  if (target === "html") {
    return segments
      .map((seg) => {
        if (seg.kind === "text") return escapeHtmlText(seg.text);
        if (seg.kind === "sub") return `<sub>${escapeHtmlText(seg.text)}</sub>`;
        if (seg.kind === "sup") return `<sup>${escapeHtmlText(seg.text)}</sup>`;
        return "&middot;";
      })
      .join("");
  }

  // GFM Markdown
  const mdStyle = options?.markdownScriptStyle ?? "html";
  return segments
    .map((seg) => {
      if (seg.kind === "text") return escapeMarkdownText(seg.text);
      if (seg.kind === "sub") {
        if (mdStyle === "unicode") {
          const uni = toUnicodeScript(seg.text, UNICODE_SUB_MAP);
          if (uni !== null) return uni;
        }
        return `<sub>${escapeMarkdownText(seg.text)}</sub>`;
      }
      if (seg.kind === "sup") {
        if (mdStyle === "unicode") {
          const uni = toUnicodeScript(seg.text, UNICODE_SUP_MAP);
          if (uni !== null) return uni;
        }
        return `<sup>${escapeMarkdownText(seg.text)}</sup>`;
      }
      return "·";
    })
    .join("");
}

/**
 * Formats a chemical formula (`CH2Cl2`, `Pd(PPh3)4`, `CuSO4·5H2O`, `SO4^2-`, `Cu2+`, `[M+2H]2+`)
 * directly for `latex`, `html`, or `markdown`.
 */
export function formatChemicalFormula(
  formula: string,
  target: ExportTarget,
  options?: {
    latexStyle?: LatexFormulaStyle;
    markdownStyle?: MarkdownScriptStyle;
  },
): string {
  const segments = parseChemicalFormulaToSegments(formula);
  return renderSegments(segments, target, {
    latexFormulaStyle: options?.latexStyle,
    markdownScriptStyle: options?.markdownStyle,
  });
}

/**
 * Parses a screening/metric cell string such as `"92.4 ± 1.3"`, `"88.5 +/- 0.8^a"`,
 * `"< 0.5^{a,b}"`, `"> 99%"`, or `"n.d."` into structured numeric + uncertainty + footnote components.
 */
export function parseMetricCellString(raw: string): ParsedMetricString {
  let working = raw.trim();
  const footnotes: string[] = [];

  // Extract trailing alphabetic footnote superscripts: ^a, ^{a,b}, ^a,c
  const fnBraceMatch = /\^\{\s*([a-z]+(?:\s*,\s*[a-z]+)*)\s*\}$/.exec(working);
  if (fnBraceMatch) {
    for (const m of fnBraceMatch[1].split(",")) {
      const clean = m.trim();
      if (clean) footnotes.push(clean);
    }
    working = working.slice(0, fnBraceMatch.index).trim();
  } else {
    const fnPlainMatch = /\^([a-z](?:,[a-z])*)$/.exec(working);
    if (fnPlainMatch) {
      for (const m of fnPlainMatch[1].split(",")) {
        const clean = m.trim();
        if (clean) footnotes.push(clean);
      }
      working = working.slice(0, fnPlainMatch.index).trim();
    }
  }

  // Match: [optional inequality prefix] [signed number] [optional ± uncertainty] [optional %]
  const metricRegex =
    /^(?:(<=|>=|<|>|≤|≥|~)\s*)?([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?:\s*(?:±|\+\/-|\\pm)\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?))?\s*(%)?$/;
  const match = metricRegex.exec(working);

  if (!match) {
    return {
      isNumeric: false,
      numericValue: null,
      uncertainty: null,
      rawValueDigits: null,
      rawUncertaintyDigits: null,
      prefix: "",
      suffix: "",
      footnotes,
      cleanText: working,
      isCensored: false,
    };
  }

  const rawPrefix = match[1] ?? "";
  const normalizedPrefix =
    rawPrefix === "<=" ? "≤" : rawPrefix === ">=" ? "≥" : rawPrefix;
  const valStr = match[2];
  const uncStr = match[3] ?? null;
  const suffix = match[4] ?? "";

  // Preserve full scientific notation if present in uncStr
  const uncFullMatch =
    uncStr !== null
      ? /(?:±|\+\/-|\\pm)\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(working)
      : null;
  const finalUncStr = uncFullMatch ? uncFullMatch[1] : uncStr;

  const numVal = Number(valStr);
  const uncVal = finalUncStr !== null ? Number(finalUncStr) : null;

  if (!Number.isFinite(numVal) || (uncVal !== null && !Number.isFinite(uncVal))) {
    return {
      isNumeric: false,
      numericValue: null,
      uncertainty: null,
      rawValueDigits: null,
      rawUncertaintyDigits: null,
      prefix: "",
      suffix: "",
      footnotes,
      cleanText: working,
      isCensored: false,
    };
  }

  const isCensored =
    normalizedPrefix === "<" ||
    normalizedPrefix === ">" ||
    normalizedPrefix === "≤" ||
    normalizedPrefix === "≥";

  return {
    isNumeric: true,
    numericValue: numVal,
    uncertainty: uncVal,
    rawValueDigits: valStr,
    rawUncertaintyDigits: finalUncStr,
    prefix: normalizedPrefix,
    suffix,
    footnotes,
    cleanText: working,
    isCensored,
  };
}

function countDecimalPlaces(num: number): number {
  if (!Number.isFinite(num)) return 0;
  const s = String(num);
  if (s.includes("e") || s.includes("E")) return 0;
  const dot = s.indexOf(".");
  return dot === -1 ? 0 : Math.min(6, s.length - dot - 1);
}

function formatFixedClean(num: number, decimals: number): string {
  const factor = Math.pow(10, decimals);
  const rounded = Math.round((num + Number.EPSILON) * factor) / factor;
  const safe = Math.abs(rounded) === 0 ? 0 : rounded;
  return safe.toFixed(decimals);
}

function formatNumberPair(
  value: number,
  uncertainty: number | null,
  rawValueDigits: string | null,
  rawUncertaintyDigits: string | null,
  col: PublicationColumnSpec,
): { formattedValue: string; formattedUncertainty: string | null } {
  if (col.decimals !== undefined) {
    const d = Math.max(0, Math.floor(col.decimals));
    return {
      formattedValue: formatFixedClean(value, d),
      formattedUncertainty:
        uncertainty !== null ? formatFixedClean(Math.abs(uncertainty), d) : null,
    };
  }

  if (col.uncertaintySigFigs !== undefined && uncertainty !== null && uncertainty > 0) {
    const sf = col.uncertaintySigFigs;
    const exp = Math.floor(Math.log10(Math.abs(uncertainty)));
    const decimals = sf - 1 - exp;
    if (decimals >= 0) {
      return {
        formattedValue: formatFixedClean(value, decimals),
        formattedUncertainty: formatFixedClean(Math.abs(uncertainty), decimals),
      };
    }
    const scale = Math.pow(10, -decimals);
    const rVal = Math.round(value / scale) * scale;
    const rUnc = Math.round(Math.abs(uncertainty) / scale) * scale;
    return {
      formattedValue: String(Object.is(rVal, -0) ? 0 : rVal),
      formattedUncertainty: String(rUnc),
    };
  }

  if (rawValueDigits !== null) {
    return {
      formattedValue: rawValueDigits,
      formattedUncertainty:
        rawUncertaintyDigits ?? (uncertainty !== null ? String(Math.abs(uncertainty)) : null),
    };
  }

  if (uncertainty !== null) {
    const sharedDecimals = Math.max(
      countDecimalPlaces(value),
      countDecimalPlaces(Math.abs(uncertainty)),
    );
    return {
      formattedValue: formatFixedClean(value, sharedDecimals),
      formattedUncertainty: formatFixedClean(Math.abs(uncertainty), sharedDecimals),
    };
  }

  const normalized = Object.is(value, -0) ? 0 : value;
  return {
    formattedValue: String(normalized),
    formattedUncertainty: null,
  };
}

interface NormalizedCell {
  isEmpty: boolean;
  isNumeric: boolean;
  numericValue: number | null;
  uncertainty: number | null;
  rawValueDigits: string | null;
  rawUncertaintyDigits: string | null;
  prefix: string;
  suffix: string;
  textValue: string;
  footnotes: string[];
  isFormula: boolean;
  manualBold: boolean;
  manualUnderline: boolean;
  manualItalic: boolean;
  excludeFromBest: boolean;
  isCensored: boolean;
  naText: string;
}

interface NormalizedRow {
  cellsByKey: Record<string, NormalizedCell>;
  excludeFromBest: boolean;
  dividerAfter: boolean;
}

function isRowObjectWrapper(
  row: PublicationRowInput,
  columnKeys: Set<string>,
): row is PublicationRowObject {
  return (
    typeof row === "object" &&
    row !== null &&
    "cells" in row &&
    typeof (row as PublicationRowObject).cells === "object" &&
    (row as PublicationRowObject).cells !== null &&
    !columnKeys.has("cells")
  );
}

function normalizeCell(
  rawCell: PublicationCellInput,
  col: PublicationColumnSpec,
  tableNaText: string,
  parseStringMetrics: boolean,
  extraFootnotes: string[],
): NormalizedCell {
  const defaultNa = col.naText ?? tableNaText;

  if (rawCell === null || rawCell === undefined) {
    return {
      isEmpty: true,
      isNumeric: false,
      numericValue: null,
      uncertainty: null,
      rawValueDigits: null,
      rawUncertaintyDigits: null,
      prefix: "",
      suffix: "",
      textValue: defaultNa,
      footnotes: [...extraFootnotes],
      isFormula: false,
      manualBold: false,
      manualUnderline: false,
      manualItalic: false,
      excludeFromBest: true,
      isCensored: false,
      naText: defaultNa,
    };
  }

  if (typeof rawCell === "number") {
    if (!Number.isFinite(rawCell)) {
      return {
        isEmpty: true,
        isNumeric: false,
        numericValue: null,
        uncertainty: null,
        rawValueDigits: null,
        rawUncertaintyDigits: null,
        prefix: "",
        suffix: "",
        textValue: defaultNa,
        footnotes: [...extraFootnotes],
        isFormula: false,
        manualBold: false,
        manualUnderline: false,
        manualItalic: false,
        excludeFromBest: true,
        isCensored: false,
        naText: defaultNa,
      };
    }
    return {
      isEmpty: false,
      isNumeric: true,
      numericValue: rawCell,
      uncertainty: null,
      rawValueDigits: null,
      rawUncertaintyDigits: null,
      prefix: "",
      suffix: "",
      textValue: "",
      footnotes: [...extraFootnotes],
      isFormula: Boolean(col.isFormula),
      manualBold: false,
      manualUnderline: false,
      manualItalic: false,
      excludeFromBest: false,
      isCensored: false,
      naText: defaultNa,
    };
  }

  if (typeof rawCell === "string") {
    const trimmed = rawCell.trim();
    if (trimmed === "") {
      return {
        isEmpty: true,
        isNumeric: false,
        numericValue: null,
        uncertainty: null,
        rawValueDigits: null,
        rawUncertaintyDigits: null,
        prefix: "",
        suffix: "",
        textValue: defaultNa,
        footnotes: [...extraFootnotes],
        isFormula: false,
        manualBold: false,
        manualUnderline: false,
        manualItalic: false,
        excludeFromBest: true,
        isCensored: false,
        naText: defaultNa,
      };
    }

    if (parseStringMetrics && !col.isFormula) {
      const parsed = parseMetricCellString(trimmed);
      if (parsed.isNumeric && parsed.numericValue !== null) {
        return {
          isEmpty: false,
          isNumeric: true,
          numericValue: parsed.numericValue,
          uncertainty: parsed.uncertainty,
          rawValueDigits: parsed.rawValueDigits,
          rawUncertaintyDigits: parsed.rawUncertaintyDigits,
          prefix: parsed.prefix,
          suffix: parsed.suffix,
          textValue: "",
          footnotes: [...extraFootnotes, ...parsed.footnotes],
          isFormula: false,
          manualBold: false,
          manualUnderline: false,
          manualItalic: false,
          excludeFromBest: false,
          isCensored: parsed.isCensored,
          naText: defaultNa,
        };
      }
      if (parsed.footnotes.length > 0) {
        return {
          isEmpty: false,
          isNumeric: false,
          numericValue: null,
          uncertainty: null,
          rawValueDigits: null,
          rawUncertaintyDigits: null,
          prefix: "",
          suffix: "",
          textValue: parsed.cleanText,
          footnotes: [...extraFootnotes, ...parsed.footnotes],
          isFormula: Boolean(col.isFormula),
          manualBold: false,
          manualUnderline: false,
          manualItalic: false,
          excludeFromBest: true,
          isCensored: false,
          naText: defaultNa,
        };
      }
    }

    return {
      isEmpty: false,
      isNumeric: false,
      numericValue: null,
      uncertainty: null,
      rawValueDigits: null,
      rawUncertaintyDigits: null,
      prefix: "",
      suffix: "",
      textValue: trimmed,
      footnotes: [...extraFootnotes],
      isFormula: Boolean(col.isFormula),
      manualBold: false,
      manualUnderline: false,
      manualItalic: false,
      excludeFromBest: true,
      isCensored: false,
      naText: defaultNa,
    };
  }

  // Structured PublicationCellSpec
  const cellNa = rawCell.naText ?? defaultNa;
  const fns = [...extraFootnotes, ...(rawCell.footnotes ?? [])];
  const rawPrefix = (rawCell.prefix ?? "").trim();
  const normalizedPrefix =
    rawPrefix === "<=" ? "≤" : rawPrefix === ">=" ? "≥" : rawPrefix;
  const isCensored =
    normalizedPrefix === "<" ||
    normalizedPrefix === ">" ||
    normalizedPrefix === "≤" ||
    normalizedPrefix === "≥";
  const isFormula = rawCell.isFormula ?? Boolean(col.isFormula);

  if (rawCell.value === null || rawCell.value === undefined || rawCell.value === "") {
    return {
      isEmpty: true,
      isNumeric: false,
      numericValue: null,
      uncertainty: null,
      rawValueDigits: null,
      rawUncertaintyDigits: null,
      prefix: "",
      suffix: "",
      textValue: cellNa,
      footnotes: fns,
      isFormula: false,
      manualBold: Boolean(rawCell.bold),
      manualUnderline: Boolean(rawCell.underline),
      manualItalic: Boolean(rawCell.italic),
      excludeFromBest: true,
      isCensored: false,
      naText: cellNa,
    };
  }

  if (typeof rawCell.value === "number") {
    if (!Number.isFinite(rawCell.value)) {
      return {
        isEmpty: true,
        isNumeric: false,
        numericValue: null,
        uncertainty: null,
        rawValueDigits: null,
        rawUncertaintyDigits: null,
        prefix: "",
        suffix: "",
        textValue: cellNa,
        footnotes: fns,
        isFormula: false,
        manualBold: Boolean(rawCell.bold),
        manualUnderline: Boolean(rawCell.underline),
        manualItalic: Boolean(rawCell.italic),
        excludeFromBest: true,
        isCensored: false,
        naText: cellNa,
      };
    }
    const unc =
      rawCell.uncertainty !== undefined &&
      rawCell.uncertainty !== null &&
      Number.isFinite(rawCell.uncertainty)
        ? rawCell.uncertainty
        : null;
    return {
      isEmpty: false,
      isNumeric: true,
      numericValue: rawCell.value,
      uncertainty: unc,
      rawValueDigits: null,
      rawUncertaintyDigits: null,
      prefix: normalizedPrefix,
      suffix: rawCell.suffix ?? "",
      textValue: "",
      footnotes: fns,
      isFormula,
      manualBold: Boolean(rawCell.bold),
      manualUnderline: Boolean(rawCell.underline),
      manualItalic: Boolean(rawCell.italic),
      excludeFromBest: Boolean(rawCell.excludeFromBest),
      isCensored,
      naText: cellNa,
    };
  }

  // String value inside PublicationCellSpec
  const strVal = String(rawCell.value).trim();
  if (parseStringMetrics && !isFormula && rawCell.uncertainty === undefined) {
    const parsed = parseMetricCellString(strVal);
    if (parsed.isNumeric && parsed.numericValue !== null) {
      const mergedPrefix = normalizedPrefix || parsed.prefix;
      const mergedCensored =
        mergedPrefix === "<" ||
        mergedPrefix === ">" ||
        mergedPrefix === "≤" ||
        mergedPrefix === "≥";
      return {
        isEmpty: false,
        isNumeric: true,
        numericValue: parsed.numericValue,
        uncertainty: parsed.uncertainty,
        rawValueDigits: parsed.rawValueDigits,
        rawUncertaintyDigits: parsed.rawUncertaintyDigits,
        prefix: mergedPrefix,
        suffix: rawCell.suffix ?? parsed.suffix,
        textValue: "",
        footnotes: [...fns, ...parsed.footnotes],
        isFormula: false,
        manualBold: Boolean(rawCell.bold),
        manualUnderline: Boolean(rawCell.underline),
        manualItalic: Boolean(rawCell.italic),
        excludeFromBest: Boolean(rawCell.excludeFromBest),
        isCensored: mergedCensored,
        naText: cellNa,
      };
    }
  }

  return {
    isEmpty: false,
    isNumeric: false,
    numericValue: null,
    uncertainty: null,
    rawValueDigits: null,
    rawUncertaintyDigits: null,
    prefix: normalizedPrefix,
    suffix: rawCell.suffix ?? "",
    textValue: strVal,
    footnotes: fns,
    isFormula,
    manualBold: Boolean(rawCell.bold),
    manualUnderline: Boolean(rawCell.underline),
    manualItalic: Boolean(rawCell.italic),
    excludeFromBest: true,
    isCensored: false,
    naText: cellNa,
  };
}

function renderFootnoteSuperscript(
  markers: string[],
  target: ExportTarget,
  italicMarkers: boolean,
  markdownScriptStyle: MarkdownScriptStyle,
): string {
  if (markers.length === 0) return "";
  const joined = markers.join(",");

  if (target === "latex") {
    const escaped = escapeLatexText(joined);
    return italicMarkers
      ? `\\textsuperscript{\\textit{${escaped}}}`
      : `\\textsuperscript{${escaped}}`;
  }

  if (target === "html") {
    const escaped = escapeHtmlText(joined);
    return italicMarkers ? `<sup><em>${escaped}</em></sup>` : `<sup>${escaped}</sup>`;
  }

  if (markdownScriptStyle === "unicode" && markers.length === 1) {
    const uni = toUnicodeScript(joined, UNICODE_SUP_MAP);
    if (uni !== null) return uni;
  }
  const escaped = escapeMarkdownText(joined);
  return italicMarkers ? `<sup>*${escaped}*</sup>` : `<sup>${escaped}</sup>`;
}

function applyEmphasis(
  inner: string,
  target: ExportTarget,
  flags: { bold: boolean; underline: boolean; italic: boolean },
): string {
  let out = inner;
  if (!out) return out;

  if (target === "latex") {
    if (flags.italic) out = `\\textit{${out}}`;
    if (flags.underline) out = `\\underline{${out}}`;
    if (flags.bold) out = `\\textbf{${out}}`;
    return out;
  }

  if (target === "html") {
    if (flags.italic) out = `<em>${out}</em>`;
    if (flags.underline) out = `<u>${out}</u>`;
    if (flags.bold) out = `<strong>${out}</strong>`;
    return out;
  }

  // Markdown
  if (flags.italic) out = `*${out}*`;
  if (flags.underline) out = `<u>${out}</u>`;
  if (flags.bold) out = `**${out}**`;
  return out;
}

/**
 * Exports a `PublicationTableSpec` simultaneously to `LaTeX booktabs`,
 * Microsoft Word-pasteable three-line HTML `<table>`, and GFM Markdown,
 * along with column best-value statistics and footnote audit diagnostics.
 */
export function exportPublicationTable(
  spec: PublicationTableSpec,
): PublicationTableExportResult {
  if (!spec.columns || spec.columns.length === 0) {
    throw new Error("PublicationTableSpec must define at least one column.");
  }

  const opts = spec.options ?? {};
  const parseStringMetrics = opts.parseStringMetrics ?? true;
  const autoDetectFormulas = opts.autoDetectFormulas ?? true;
  const tableNaText = opts.naText ?? "—";
  const tieTolerance = opts.tieTolerance ?? 1e-9;
  const tableSecondBest = opts.highlightSecondBest ?? false;
  const italicFootnoteMarkers = opts.italicFootnoteMarkers ?? false;
  const latexPlacement = opts.latexPlacement ?? "htbp";
  const latexTwoColumn = opts.latexTwoColumn ?? false;
  const latexFormulaStyle = opts.latexFormulaStyle ?? "textsubscript";
  const latexFootnoteLayout = opts.latexFootnoteLayout ?? "lines";
  const markdownScriptStyle = opts.markdownScriptStyle ?? "html";
  const wordFontFamily = opts.wordFontFamily ?? "'Times New Roman', Times, serif";
  const wordFontSizePt = opts.wordFontSizePt ?? 10.5;

  const warnings: string[] = [];
  if (spec.rows.length === 0) {
    warnings.push("Table contains zero data rows.");
  }

  // 1. Resolve footnote definitions & marker ordering
  const footnoteMap = new Map<string, { marker: string; text: string; order: number; count: number }>();
  if (spec.footnotes) {
    if (Array.isArray(spec.footnotes)) {
      spec.footnotes.forEach((item, idx) => {
        const marker =
          typeof item === "string"
            ? indexToFootnoteMarker(idx)
            : (item.marker?.trim() || indexToFootnoteMarker(idx));
        const text = typeof item === "string" ? item : item.text;
        footnoteMap.set(marker, { marker, text, order: idx, count: 0 });
      });
    } else {
      Object.entries(spec.footnotes).forEach(([marker, text], idx) => {
        const cleanMarker = marker.trim();
        footnoteMap.set(cleanMarker, { marker: cleanMarker, text, order: idx, count: 0 });
      });
    }
  }

  const undefinedMarkersSeen = new Set<string>();

  function normalizeMarkers(rawMarkers: string[] | undefined): string[] {
    if (!rawMarkers || rawMarkers.length === 0) return [];
    const unique: string[] = [];
    for (const m of rawMarkers) {
      const clean = m.trim();
      if (!clean || unique.includes(clean)) continue;
      unique.push(clean);
      const entry = footnoteMap.get(clean);
      if (entry) {
        entry.count++;
      } else if (!undefinedMarkersSeen.has(clean)) {
        undefinedMarkersSeen.add(clean);
        warnings.push(`Undefined footnote marker "${clean}" referenced in table.`);
      }
    }
    unique.sort((a, b) => {
      const oa = footnoteMap.get(a)?.order;
      const ob = footnoteMap.get(b)?.order;
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      return a.localeCompare(b);
    });
    return unique;
  }

  // 2. Normalize all rows & cells
  const columnKeySet = new Set(spec.columns.map((c) => c.key));
  const firstColKey = spec.columns[0].key;

  const normalizedRows: NormalizedRow[] = spec.rows.map((rowInput) => {
    const wrapped = isRowObjectWrapper(rowInput, columnKeySet);
    const cellMap = wrapped ? rowInput.cells : rowInput;
    const rowExclude = wrapped ? Boolean(rowInput.excludeFromBest) : false;
    const dividerAfter = wrapped ? Boolean(rowInput.dividerAfter) : false;
    const rowFootnotes = wrapped ? (rowInput.footnotes ?? []) : [];

    const cellsByKey: Record<string, NormalizedCell> = {};
    for (const col of spec.columns) {
      const extraFns = col.key === firstColKey ? rowFootnotes : [];
      const norm = normalizeCell(
        cellMap[col.key],
        col,
        tableNaText,
        parseStringMetrics,
        extraFns,
      );
      norm.footnotes = normalizeMarkers(norm.footnotes);
      cellsByKey[col.key] = norm;
    }

    return {
      cellsByKey,
      excludeFromBest: rowExclude,
      dividerAfter,
    };
  });

  // Normalize column & column-group footnotes
  const colFootnotesByKey = new Map<string, string[]>();
  for (const col of spec.columns) {
    colFootnotesByKey.set(col.key, normalizeMarkers(col.footnotes));
  }

  const groupFootnotes: string[][] = (spec.columnGroups ?? []).map((grp) =>
    normalizeMarkers(grp.footnotes),
  );

  // 3. Infer alignments & compute column statistics + best/second-best indices
  const resolvedAlignments: Record<string, ColumnAlignment> = {};
  const columnStats: Record<string, PublicationColumnStats> = {};
  const bestCellSet = new Set<string>();
  const secondBestCellSet = new Set<string>();

  for (const col of spec.columns) {
    let totalNonEmpty = 0;
    let totalNumeric = 0;
    const candidates: Array<{ rowIdx: number; value: number }> = [];
    let minVal: number | null = null;
    let maxVal: number | null = null;

    normalizedRows.forEach((row, rowIdx) => {
      const cell = row.cellsByKey[col.key];
      if (!cell.isEmpty) totalNonEmpty++;
      if (cell.isNumeric && cell.numericValue !== null) {
        totalNumeric++;
        const v = cell.numericValue;
        if (!cell.isCensored || col.includeCensoredInBest) {
          if (minVal === null || v < minVal) minVal = v;
          if (maxVal === null || v > maxVal) maxVal = v;
          if (!row.excludeFromBest && !cell.excludeFromBest) {
            candidates.push({ rowIdx, value: v });
          }
        }
      }
    });

    if (col.align) {
      resolvedAlignments[col.key] = col.align;
    } else if (
      (col.highlightBest && col.highlightBest !== "none") ||
      col.decimals !== undefined ||
      (totalNonEmpty > 0 && totalNumeric / totalNonEmpty > 0.5)
    ) {
      resolvedAlignments[col.key] = "center";
    } else {
      resolvedAlignments[col.key] = "left";
    }

    const direction = col.highlightBest ?? "none";
    const wantSecond = col.highlightSecondBest ?? tableSecondBest;

    let bestValue: number | null = null;
    const bestRowIndices: number[] = [];
    let secondBestValue: number | null = null;
    const secondBestRowIndices: number[] = [];

    if (direction !== "none" && candidates.length > 0) {
      for (const cand of candidates) {
        if (bestValue === null) {
          bestValue = cand.value;
        } else if (direction === "max" && cand.value > bestValue) {
          bestValue = cand.value;
        } else if (direction === "min" && cand.value < bestValue) {
          bestValue = cand.value;
        }
      }

      if (bestValue !== null) {
        for (const cand of candidates) {
          if (Math.abs(cand.value - bestValue) <= tieTolerance) {
            bestRowIndices.push(cand.rowIdx);
            bestCellSet.add(`${cand.rowIdx}:${col.key}`);
          }
        }

        if (wantSecond) {
          for (const cand of candidates) {
            if (Math.abs(cand.value - bestValue) <= tieTolerance) continue;
            if (secondBestValue === null) {
              secondBestValue = cand.value;
            } else if (direction === "max" && cand.value > secondBestValue) {
              secondBestValue = cand.value;
            } else if (direction === "min" && cand.value < secondBestValue) {
              secondBestValue = cand.value;
            }
          }

          if (secondBestValue !== null) {
            for (const cand of candidates) {
              if (Math.abs(cand.value - secondBestValue) <= tieTolerance) {
                secondBestRowIndices.push(cand.rowIdx);
                secondBestCellSet.add(`${cand.rowIdx}:${col.key}`);
              }
            }
          }
        }
      }
    }

    columnStats[col.key] = {
      columnKey: col.key,
      numericCount: totalNumeric,
      min: minVal,
      max: maxVal,
      bestValue,
      bestRowIndices,
      secondBestValue,
      secondBestRowIndices,
    };
  }

  // Audit unreferenced defined footnotes
  const resolvedFootnotes: ResolvedFootnote[] = [];
  for (const entry of footnoteMap.values()) {
    if (entry.count === 0) {
      warnings.push(`Footnote marker "${entry.marker}" is defined but never referenced.`);
    }
    resolvedFootnotes.push({
      marker: entry.marker,
      text: entry.text,
      referencedCount: entry.count,
    });
  }

  // Helper to render rich text across targets
  const renderProse = (text: string, target: ExportTarget, isFormula = false): string => {
    const segs = parseRichTextToSegments(text, {
      isFormula,
      autoDetectFormulas,
    });
    return renderSegments(segs, target, {
      latexFormulaStyle,
      markdownScriptStyle,
    });
  };

  // Helper to render a single cell in a target format
  const renderCell = (rowIdx: number, col: PublicationColumnSpec, target: ExportTarget): string => {
    const cell = normalizedRows[rowIdx].cellsByKey[col.key];
    const cellId = `${rowIdx}:${col.key}`;
    const isBest = bestCellSet.has(cellId);
    const isSecond = secondBestCellSet.has(cellId);

    const bold = cell.manualBold || isBest;
    const underline = cell.manualUnderline || isSecond;
    const italic = cell.manualItalic;

    let coreStr = "";

    if (cell.isNumeric && cell.numericValue !== null) {
      const { formattedValue, formattedUncertainty } = formatNumberPair(
        cell.numericValue,
        cell.uncertainty,
        cell.rawValueDigits,
        cell.rawUncertaintyDigits,
        col,
      );

      let prefixRendered = "";
      if (cell.prefix) {
        const spacer = /^[<>≤≥]$/.test(cell.prefix) ? " " : "";
        if (target === "latex") {
          prefixRendered = `${escapeLatexText(cell.prefix)}${spacer}`;
        } else if (target === "html") {
          prefixRendered = `${escapeHtmlText(cell.prefix)}${spacer}`;
        } else {
          prefixRendered = `${escapeMarkdownText(cell.prefix)}${spacer}`;
        }
      }

      const suffixRendered = cell.suffix
        ? target === "latex"
          ? escapeLatexText(cell.suffix)
          : target === "html"
            ? escapeHtmlText(cell.suffix)
            : escapeMarkdownText(cell.suffix)
        : "";

      if (formattedUncertainty !== null) {
        const pmSymbol = target === "latex" ? " $\\pm$ " : " ± ";
        coreStr = `${prefixRendered}${formattedValue}${pmSymbol}${formattedUncertainty}${suffixRendered}`;
      } else {
        coreStr = `${prefixRendered}${formattedValue}${suffixRendered}`;
      }
    } else {
      coreStr = renderProse(cell.textValue, target, cell.isFormula);
      if (cell.prefix) {
        const pfx =
          target === "latex"
            ? escapeLatexText(cell.prefix)
            : target === "html"
              ? escapeHtmlText(cell.prefix)
              : escapeMarkdownText(cell.prefix);
        coreStr = `${pfx} ${coreStr}`;
      }
      if (cell.suffix) {
        const sfx =
          target === "latex"
            ? escapeLatexText(cell.suffix)
            : target === "html"
              ? escapeHtmlText(cell.suffix)
              : escapeMarkdownText(cell.suffix);
        coreStr = `${coreStr}${sfx}`;
      }
    }

    const emphasized = applyEmphasis(coreStr, target, { bold, underline, italic });
    const fnSup = renderFootnoteSuperscript(
      cell.footnotes,
      target,
      italicFootnoteMarkers,
      markdownScriptStyle,
    );
    return `${emphasized}${fnSup}`;
  };

  const renderHeader = (col: PublicationColumnSpec, target: ExportTarget): string => {
    const rawHeader = col.unit ? `${col.header} (${col.unit})` : col.header;
    const base = renderProse(rawHeader, target, false);
    const fnSup = renderFootnoteSuperscript(
      colFootnotesByKey.get(col.key) ?? [],
      target,
      italicFootnoteMarkers,
      markdownScriptStyle,
    );
    return `${base}${fnSup}`;
  };

  // Validate and sort columnGroups if present
  const validGroups = [...(spec.columnGroups ?? [])]
    .filter((g) => g.span >= 1 && g.startIndex >= 0 && g.startIndex + g.span <= spec.columns.length)
    .sort((a, b) => a.startIndex - b.startIndex);

  // =========================================================================
  // Target 1: LaTeX booktabs
  // =========================================================================
  const latexEnv = latexTwoColumn ? "table*" : "table";
  const latexColSpec = spec.columns
    .map((c) => {
      const al = resolvedAlignments[c.key];
      return al === "left" ? "l" : al === "right" ? "r" : "c";
    })
    .join("");

  const latexLines: string[] = [];
  latexLines.push(`\\begin{${latexEnv}}[${latexPlacement}]`);
  latexLines.push("\\centering");
  if (latexFootnoteLayout === "threeparttable") {
    latexLines.push("\\begin{threeparttable}");
  }
  if (spec.caption) {
    latexLines.push(`\\caption{${renderProse(spec.caption, "latex", false)}}`);
  }
  if (spec.label) {
    latexLines.push(`\\label{${spec.label}}`);
  }
  latexLines.push(`\\begin{tabular}{${latexColSpec}}`);
  latexLines.push("\\toprule");

  if (validGroups.length > 0) {
    const groupCells: string[] = [];
    const cmidrules: string[] = [];
    let colCursor = 0;
    validGroups.forEach((grp, gIdx) => {
      while (colCursor < grp.startIndex) {
        groupCells.push("");
        colCursor++;
      }
      const origIdx = (spec.columnGroups ?? []).indexOf(grp);
      const gFn = renderFootnoteSuperscript(
        origIdx >= 0 ? groupFootnotes[origIdx] : [],
        "latex",
        italicFootnoteMarkers,
        markdownScriptStyle,
      );
      const gTitle = `${renderProse(grp.header, "latex", false)}${gFn}`;
      groupCells.push(`\\multicolumn{${grp.span}}{c}{${gTitle}}`);
      const start1 = grp.startIndex + 1;
      const end1 = grp.startIndex + grp.span;
      cmidrules.push(`\\cmidrule(lr){${start1}-${end1}}`);
      colCursor += grp.span;
      void gIdx;
    });
    while (colCursor < spec.columns.length) {
      groupCells.push("");
      colCursor++;
    }
    latexLines.push(`${groupCells.join(" & ")} \\\\`);
    latexLines.push(cmidrules.join(" "));
  }

  const latexHeaders = spec.columns.map((col) => renderHeader(col, "latex"));
  latexLines.push(`${latexHeaders.join(" & ")} \\\\`);
  latexLines.push("\\midrule");

  normalizedRows.forEach((row, rIdx) => {
    const rowCells = spec.columns.map((col) => renderCell(rIdx, col, "latex"));
    latexLines.push(`${rowCells.join(" & ")} \\\\`);
    if (row.dividerAfter && rIdx < normalizedRows.length - 1) {
      latexLines.push("\\midrule");
    }
  });

  latexLines.push("\\bottomrule");
  latexLines.push("\\end{tabular}");

  if (resolvedFootnotes.length > 0) {
    if (latexFootnoteLayout === "threeparttable") {
      latexLines.push("\\begin{tablenotes}[flushleft]");
      latexLines.push("\\footnotesize");
      for (const fn of resolvedFootnotes) {
        const markerEsc = escapeLatexText(fn.marker);
        const body = renderProse(fn.text, "latex", false);
        latexLines.push(`\\item[${italicFootnoteMarkers ? `\\textit{${markerEsc}}` : markerEsc}] ${body}`);
      }
      latexLines.push("\\end{tablenotes}");
    } else if (latexFootnoteLayout === "inline") {
      const items = resolvedFootnotes.map((fn) => {
        const sup = renderFootnoteSuperscript(
          [fn.marker],
          "latex",
          italicFootnoteMarkers,
          markdownScriptStyle,
        );
        return `${sup}${renderProse(fn.text, "latex", false)}`;
      });
      latexLines.push("\\par\\smallskip");
      latexLines.push(`{\\footnotesize ${items.join(" ")}}`);
    } else {
      const items = resolvedFootnotes.map((fn) => {
        const sup = renderFootnoteSuperscript(
          [fn.marker],
          "latex",
          italicFootnoteMarkers,
          markdownScriptStyle,
        );
        return `${sup}${renderProse(fn.text, "latex", false)}`;
      });
      latexLines.push("\\par\\smallskip");
      latexLines.push(`{\\footnotesize ${items.join("\\\\\n")}}`);
    }
  }

  if (latexFootnoteLayout === "threeparttable") {
    latexLines.push("\\end{threeparttable}");
  }
  latexLines.push(`\\end{${latexEnv}}`);
  const latex = latexLines.join("\n");

  // =========================================================================
  // Target 2: Clean Word-Pasteable Three-Line HTML <table>
  // =========================================================================
  const htmlLines: string[] = [];
  htmlLines.push(
    `<table style="border-collapse: collapse; border-spacing: 0; font-family: ${wordFontFamily}; font-size: ${wordFontSizePt}pt; color: #000000;">`,
  );

  if (spec.caption) {
    const hasTablePrefix = /^Table\s+/i.test(spec.caption.trim());
    const captionHtml = renderProse(spec.caption, "html", false);
    const numberedPrefix =
      spec.tableNumber !== undefined && !hasTablePrefix
        ? `<strong>Table ${escapeHtmlText(String(spec.tableNumber))}.</strong> `
        : "";
    htmlLines.push(
      `  <caption style="caption-side: top; text-align: left; font-weight: ${numberedPrefix ? "normal" : "bold"}; padding: 0 0 6pt 0; color: #000000;">${numberedPrefix}${captionHtml}</caption>`,
    );
  }

  htmlLines.push("  <thead>");
  if (validGroups.length > 0) {
    htmlLines.push("    <tr>");
    let colCursor = 0;
    for (const grp of validGroups) {
      while (colCursor < grp.startIndex) {
        htmlLines.push(
          `      <th style="border-top: 1.5pt solid #000000; border-bottom: none; border-left: none; border-right: none; padding: 4pt 8pt;"></th>`,
        );
        colCursor++;
      }
      const origIdx = (spec.columnGroups ?? []).indexOf(grp);
      const gFn = renderFootnoteSuperscript(
        origIdx >= 0 ? groupFootnotes[origIdx] : [],
        "html",
        italicFootnoteMarkers,
        markdownScriptStyle,
      );
      const gTitle = `${renderProse(grp.header, "html", false)}${gFn}`;
      htmlLines.push(
        `      <th colspan="${grp.span}" style="border-top: 1.5pt solid #000000; border-bottom: 0.75pt solid #000000; border-left: none; border-right: none; padding: 4pt 8pt; text-align: center; font-weight: bold;">${gTitle}</th>`,
      );
      colCursor += grp.span;
    }
    while (colCursor < spec.columns.length) {
      htmlLines.push(
        `      <th style="border-top: 1.5pt solid #000000; border-bottom: none; border-left: none; border-right: none; padding: 4pt 8pt;"></th>`,
      );
      colCursor++;
    }
    htmlLines.push("    </tr>");
  }

  htmlLines.push("    <tr>");
  const hasGroupRow = validGroups.length > 0;
  for (const col of spec.columns) {
    const al = resolvedAlignments[col.key];
    const topRule = hasGroupRow ? "none" : "1.5pt solid #000000";
    const bottomRule =
      normalizedRows.length === 0 ? "1.5pt solid #000000" : "0.75pt solid #000000";
    htmlLines.push(
      `      <th style="border-top: ${topRule}; border-bottom: ${bottomRule}; border-left: none; border-right: none; padding: 4pt 8pt; text-align: ${al}; font-weight: bold; vertical-align: middle;">${renderHeader(col, "html")}</th>`,
    );
  }
  htmlLines.push("    </tr>");
  htmlLines.push("  </thead>");

  if (normalizedRows.length > 0) {
    htmlLines.push("  <tbody>");
    normalizedRows.forEach((row, rIdx) => {
      const isLastRow = rIdx === normalizedRows.length - 1;
      const bottomBorder = isLastRow
        ? "1.5pt solid #000000"
        : row.dividerAfter
          ? "0.5pt solid #000000"
          : "none";
      htmlLines.push("    <tr>");
      for (const col of spec.columns) {
        const al = resolvedAlignments[col.key];
        htmlLines.push(
          `      <td style="border-top: none; border-bottom: ${bottomBorder}; border-left: none; border-right: none; padding: 4pt 8pt; text-align: ${al}; vertical-align: middle;">${renderCell(rIdx, col, "html")}</td>`,
        );
      }
      htmlLines.push("    </tr>");
    });
    htmlLines.push("  </tbody>");
  }

  if (resolvedFootnotes.length > 0) {
    htmlLines.push("  <tfoot>");
    const fnHtmlParts = resolvedFootnotes.map((fn) => {
      const sup = renderFootnoteSuperscript(
        [fn.marker],
        "html",
        italicFootnoteMarkers,
        markdownScriptStyle,
      );
      return `${sup} ${renderProse(fn.text, "html", false)}`;
    });
    htmlLines.push(
      `    <tr><td colspan="${spec.columns.length}" style="border: none; padding: 5pt 4pt 0 4pt; text-align: left; font-size: ${Math.max(8, wordFontSizePt - 1.5)}pt; line-height: 1.35;">${fnHtmlParts.join("<br />")}</td></tr>`,
    );
    htmlLines.push("  </tfoot>");
  }

  htmlLines.push("</table>");
  const wordHtml = htmlLines.join("\n");

  // =========================================================================
  // Target 3: GitHub Flavored Markdown (GFM)
  // =========================================================================
  const mdLines: string[] = [];

  if (spec.caption) {
    const hasTablePrefix = /^Table\s+/i.test(spec.caption.trim());
    const captionMd = renderProse(spec.caption, "markdown", false);
    if (spec.tableNumber !== undefined && !hasTablePrefix) {
      mdLines.push(`**Table ${escapeMarkdownText(String(spec.tableNumber))}.** ${captionMd}`);
    } else {
      mdLines.push(`**${captionMd}**`);
    }
    mdLines.push("");
  }

  const mdHeaders = spec.columns.map((col) => renderHeader(col, "markdown"));
  const mdAlignRow = spec.columns.map((col) => {
    const al = resolvedAlignments[col.key];
    if (al === "left") return ":---";
    if (al === "right") return "---:";
    return ":---:";
  });

  mdLines.push(`| ${mdHeaders.join(" | ")} |`);
  mdLines.push(`| ${mdAlignRow.join(" | ")} |`);

  normalizedRows.forEach((_row, rIdx) => {
    const mdCells = spec.columns.map((col) => renderCell(rIdx, col, "markdown"));
    mdLines.push(`| ${mdCells.join(" | ")} |`);
  });

  if (resolvedFootnotes.length > 0) {
    mdLines.push("");
    resolvedFootnotes.forEach((fn, idx) => {
      const sup = renderFootnoteSuperscript(
        [fn.marker],
        "markdown",
        italicFootnoteMarkers,
        markdownScriptStyle,
      );
      const trailingBreak = idx < resolvedFootnotes.length - 1 ? "  " : "";
      mdLines.push(`${sup} ${renderProse(fn.text, "markdown", false)}${trailingBreak}`);
    });
  }

  const markdown = mdLines.join("\n");

  return {
    latex,
    wordHtml,
    markdown,
    columnStats,
    footnotes: resolvedFootnotes,
    warnings,
  };
}

/**
 * Convenience single-target exporter returning only the LaTeX `booktabs` table string.
 */
export function exportLatexBooktabs(spec: PublicationTableSpec): string {
  return exportPublicationTable(spec).latex;
}

/**
 * Convenience single-target exporter returning only the Word-pasteable HTML `<table>` string.
 */
export function exportWordHtmlTable(spec: PublicationTableSpec): string {
  return exportPublicationTable(spec).wordHtml;
}

/**
 * Convenience single-target exporter returning only the GFM Markdown table string.
 */
export function exportGfmMarkdownTable(spec: PublicationTableSpec): string {
  return exportPublicationTable(spec).markdown;
}
