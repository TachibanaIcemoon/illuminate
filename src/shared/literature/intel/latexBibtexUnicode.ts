/**
 * Bidirectional LaTeX / BibTeX / mhchem <-> Unicode Academic Text Converter.
 *
 * Pure, deterministic TypeScript engine converting academic titles, author names,
 * abstracts, chemical formulas (`\ce{...}`), inline mathematics (`$...$`),
 * Greek letters, scientific operators, and BibTeX/LaTeX diacritics cleanly in
 * both directions.
 */

export interface LatexToUnicodeOptions {
  /** Strip BibTeX protective braces such as `{DFT}` -> `DFT`. Default: `true`. */
  stripProtectiveBraces?: boolean;
  /** Unwrap formatting commands such as `\textbf{...}`, `\emph{...}`, `\mathrm{...}`. Default: `true`. */
  stripFormattingCommands?: boolean;
  /** Convert TeX ligatures (`--`, `---`, `` `` ``, `''`) and non-breaking tilde `~`. Default: `true`. */
  convertTypography?: boolean;
  /** How unescaped LaTeX tie `~` is rendered when `convertTypography` is enabled. Default: `"space"`. */
  tildeAs?: "space" | "nbsp" | "preserve";
}

export interface UnicodeToBibtexOptions {
  /**
   * Diacritic output style:
   * - `"bibtex-braced"` (default): `{\"o}`, `{\'e}`, `{\aa}`, `{\c{c}}`
   * - `"latex-macro"`: `\"{o}`, `\'{e}`, `\aa{}`, `\c{c}`
   */
  diacriticStyle?: "bibtex-braced" | "latex-macro";
  /** Detect Unicode chemical formulas and reactions (`Fe₂O₃`, `SO₄²⁻`) and wrap in `\ce{...}`. Default: `true`. */
  convertChemicalFormulas?: boolean;
  /** Escape raw LaTeX special characters (`&`, `%`, `#`, `$`, `_`, `{`, `}`). Default: `true`. */
  escapeSpecialChars?: boolean;
  /** Wrap uppercase/mixed-case acronym tokens (e.g. `DFT`, `NMR`, `pH`) in BibTeX protective braces `{DFT}`. Default: `false`. */
  protectAcronyms?: boolean;
}

// ---------------------------------------------------------------------------
// Lookup Tables: Subscripts, Superscripts, Diacritics, Greek & Math, Elements
// ---------------------------------------------------------------------------

const SUPERSCRIPT_ENCODE: Readonly<Record<string, string>> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  a: "ᵃ",
  b: "ᵇ",
  c: "ᶜ",
  d: "ᵈ",
  e: "ᵉ",
  f: "ᶠ",
  g: "ᵍ",
  h: "ʰ",
  i: "ⁱ",
  j: "ʲ",
  k: "ᵏ",
  l: "ˡ",
  m: "ᵐ",
  n: "ⁿ",
  o: "ᵒ",
  p: "ᵖ",
  r: "ʳ",
  s: "ˢ",
  t: "ᵗ",
  u: "ᵘ",
  v: "ᵛ",
  w: "ʷ",
  x: "ˣ",
  y: "ʸ",
  z: "ᶻ",
};

const SUPERSCRIPT_DECODE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SUPERSCRIPT_ENCODE).map(([ascii, uni]) => [uni, ascii]),
);

const SUBSCRIPT_ENCODE: Readonly<Record<string, string>> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  r: "ᵣ",
  s: "ₛ",
  t: "ₜ",
  u: "ᵤ",
  v: "ᵥ",
  x: "ₓ",
};

const SUBSCRIPT_DECODE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SUBSCRIPT_ENCODE).map(([ascii, uni]) => [uni, ascii]),
);

const SUPERSCRIPT_CHARS_SET = new Set<string>(Object.keys(SUPERSCRIPT_DECODE));
const SUBSCRIPT_CHARS_SET = new Set<string>(Object.keys(SUBSCRIPT_DECODE));
const SUPERSCRIPT_DIGITS_SET = new Set<string>(["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"]);

const COMBINING_ACCENT_BY_CMD: Readonly<Record<string, string>> = {
  '"': "\u0308", // diaeresis / umlaut
  "'": "\u0301", // acute
  "`": "\u0300", // grave
  "^": "\u0302", // circumflex
  "~": "\u0303", // tilde
  "=": "\u0304", // macron
  ".": "\u0307", // dot above
  u: "\u0306", // breve
  r: "\u030A", // ring above
  H: "\u030B", // double acute
  v: "\u030C", // caron / hacek
  d: "\u0323", // dot below
  c: "\u0327", // cedilla
  k: "\u0328", // ogonek
  b: "\u0331", // macron below
};

const TOP_ACCENT_CMDS = new Set<string>(['"', "'", "`", "^", "~", "=", ".", "u", "r", "H", "v"]);

const CMD_BY_COMBINING_MARK: Readonly<Record<string, { cmd: string; isSymbol: boolean }>> = {
  "\u0308": { cmd: '"', isSymbol: true },
  "\u0301": { cmd: "'", isSymbol: true },
  "\u0300": { cmd: "`", isSymbol: true },
  "\u0302": { cmd: "^", isSymbol: true },
  "\u0303": { cmd: "~", isSymbol: true },
  "\u0304": { cmd: "=", isSymbol: true },
  "\u0307": { cmd: ".", isSymbol: true },
  "\u0306": { cmd: "u", isSymbol: false },
  "\u030A": { cmd: "r", isSymbol: false },
  "\u030B": { cmd: "H", isSymbol: false },
  "\u030C": { cmd: "v", isSymbol: false },
  "\u0323": { cmd: "d", isSymbol: false },
  "\u0327": { cmd: "c", isSymbol: false },
  "\u0328": { cmd: "k", isSymbol: false },
  "\u0331": { cmd: "b", isSymbol: false },
};

const SPECIAL_LATIN_MACRO_TO_UNICODE: Readonly<Record<string, string>> = {
  aa: "å",
  AA: "Å",
  ae: "æ",
  AE: "Æ",
  oe: "œ",
  OE: "Œ",
  o: "ø",
  O: "Ø",
  l: "ł",
  L: "Ł",
  ss: "ß",
  SS: "ẞ",
  dh: "ð",
  DH: "Ð",
  th: "þ",
  TH: "Þ",
  dj: "đ",
  DJ: "Đ",
  ng: "ŋ",
  NG: "Ŋ",
  i: "ı",
  j: "ȷ",
  S: "§",
  P: "¶",
  dag: "†",
  ddag: "‡",
  copyright: "©",
  pounds: "£",
};

const SPECIAL_UNICODE_TO_BIBTEX_BRACED: Readonly<Record<string, string>> = {
  å: "{\\aa}",
  Å: "{\\AA}",
  æ: "{\\ae}",
  Æ: "{\\AE}",
  œ: "{\\oe}",
  Œ: "{\\OE}",
  ø: "{\\o}",
  Ø: "{\\O}",
  ł: "{\\l}",
  Ł: "{\\L}",
  ß: "{\\ss}",
  ẞ: "{\\SS}",
  ð: "{\\dh}",
  Ð: "{\\DH}",
  þ: "{\\th}",
  Þ: "{\\TH}",
  đ: "{\\dj}",
  Đ: "{\\DJ}",
  ŋ: "{\\ng}",
  Ŋ: "{\\NG}",
  ı: "{\\i}",
  ȷ: "{\\j}",
  "¡": "\\textexclamdown{}",
  "¿": "\\textquestiondown{}",
  "§": "{\\S}",
  "¶": "{\\P}",
  "©": "\\textcopyright{}",
  "®": "\\textregistered{}",
  "™": "\\texttrademark{}",
  "‰": "\\textperthousand{}",
  "£": "{\\pounds}",
  "†": "{\\dag}",
  "‡": "{\\ddag}",
};

const SPECIAL_UNICODE_TO_LATEX_MACRO: Readonly<Record<string, string>> = {
  å: "\\aa{}",
  Å: "\\AA{}",
  æ: "\\ae{}",
  Æ: "\\AE{}",
  œ: "\\oe{}",
  Œ: "\\OE{}",
  ø: "\\o{}",
  Ø: "\\O{}",
  ł: "\\l{}",
  Ł: "\\L{}",
  ß: "\\ss{}",
  ẞ: "\\SS{}",
  ð: "\\dh{}",
  Ð: "\\DH{}",
  þ: "\\th{}",
  Þ: "\\TH{}",
  đ: "\\dj{}",
  Đ: "\\DJ{}",
  ŋ: "\\ng{}",
  Ŋ: "\\NG{}",
  ı: "\\i{}",
  ȷ: "\\j{}",
  "¡": "\\textexclamdown{}",
  "¿": "\\textquestiondown{}",
  "§": "\\S{}",
  "¶": "\\P{}",
  "©": "\\textcopyright{}",
  "®": "\\textregistered{}",
  "™": "\\texttrademark{}",
  "‰": "\\textperthousand{}",
  "£": "\\pounds{}",
  "†": "\\dag{}",
  "‡": "\\ddag{}",
};

const GREEK_AND_MATH_MACRO_TO_UNICODE: Readonly<Record<string, string>> = {
  // Lowercase Greek
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  textmu: "μ",
  micro: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  varpi: "ϖ",
  rho: "ρ",
  varrho: "ϱ",
  sigma: "σ",
  varsigma: "ς",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  // Uppercase Greek
  Alpha: "Α",
  Beta: "Β",
  Gamma: "Γ",
  Delta: "Δ",
  Epsilon: "Ε",
  Zeta: "Ζ",
  Eta: "Η",
  Theta: "Θ",
  Iota: "Ι",
  Kappa: "Κ",
  Lambda: "Λ",
  Mu: "Μ",
  Nu: "Ν",
  Xi: "Ξ",
  Omicron: "Ο",
  Pi: "Π",
  Rho: "Ρ",
  Sigma: "Σ",
  Tau: "Τ",
  Upsilon: "Υ",
  Phi: "Φ",
  Chi: "Χ",
  Psi: "Ψ",
  Omega: "Ω",
  // Math & scientific operators
  pm: "±",
  mp: "∓",
  times: "×",
  div: "÷",
  cdot: "·",
  textperiodcentered: "·",
  bullet: "•",
  textbullet: "•",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  sim: "∼",
  simeq: "≃",
  cong: "≅",
  equiv: "≡",
  propto: "∝",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  forall: "∀",
  exists: "∃",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  supseteq: "⊇",
  cup: "∪",
  cap: "∩",
  int: "∫",
  sum: "∑",
  prod: "∏",
  surd: "√",
  to: "→",
  rightarrow: "→",
  longrightarrow: "→",
  leftarrow: "←",
  longleftarrow: "←",
  leftrightarrow: "↔",
  longleftrightarrow: "↔",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  rightleftharpoons: "⇌",
  uparrow: "↑",
  downarrow: "↓",
  circ: "∘",
  degree: "°",
  textdegree: "°",
  dagger: "†",
  textdagger: "†",
  ddagger: "‡",
  textdaggerdbl: "‡",
  ell: "ℓ",
  hbar: "ℏ",
  Re: "ℜ",
  Im: "ℑ",
  perp: "⊥",
  parallel: "∥",
  angle: "∠",
  prime: "′",
  ldots: "…",
  dots: "…",
  cdots: "⋯",
  permil: "‰",
  textperthousand: "‰",
  textcopyright: "©",
  textregistered: "®",
  texttrademark: "™",
  textsection: "§",
  textparagraph: "¶",
  textexclamdown: "¡",
  textquestiondown: "¿",
  textquotedblleft: "“",
  textquotedblright: "”",
  textquoteleft: "‘",
  textquoteright: "’",
  textendash: "–",
  textemdash: "—",
};

const UNICODE_GREEK_AND_MATH_TO_LATEX: Readonly<Record<string, string>> = {
  // Lowercase Greek
  α: "$\\alpha$",
  β: "$\\beta$",
  γ: "$\\gamma$",
  δ: "$\\delta$",
  ε: "$\\epsilon$",
  ϵ: "$\\epsilon$",
  ζ: "$\\zeta$",
  η: "$\\eta$",
  θ: "$\\theta$",
  ϑ: "$\\vartheta$",
  ι: "$\\iota$",
  κ: "$\\kappa$",
  λ: "$\\lambda$",
  μ: "$\\mu$",
  "\u00B5": "$\\mu$", // micro sign
  ν: "$\\nu$",
  ξ: "$\\xi$",
  π: "$\\pi$",
  ϖ: "$\\varpi$",
  ρ: "$\\rho$",
  ϱ: "$\\varrho$",
  σ: "$\\sigma$",
  ς: "$\\varsigma$",
  τ: "$\\tau$",
  υ: "$\\upsilon$",
  φ: "$\\phi$",
  ϕ: "$\\phi$",
  χ: "$\\chi$",
  ψ: "$\\psi$",
  ω: "$\\omega$",
  // Uppercase Greek (distinct from Latin glyphs)
  Γ: "$\\Gamma$",
  Δ: "$\\Delta$",
  Θ: "$\\Theta$",
  Λ: "$\\Lambda$",
  Ξ: "$\\Xi$",
  Π: "$\\Pi$",
  Σ: "$\\Sigma$",
  Υ: "$\\Upsilon$",
  Φ: "$\\Phi$",
  Ψ: "$\\Psi$",
  Ω: "$\\Omega$",
  // Math & scientific symbols
  "±": "$\\pm$",
  "∓": "$\\mp$",
  "×": "$\\times$",
  "÷": "$\\div$",
  "·": "$\\cdot$",
  "•": "\\textbullet{}",
  "≤": "$\\le$",
  "≥": "$\\ge$",
  "≠": "$\\ne$",
  "≈": "$\\approx$",
  "∼": "$\\sim$",
  "≃": "$\\simeq$",
  "≅": "$\\cong$",
  "≡": "$\\equiv$",
  "∝": "$\\propto$",
  "∞": "$\\infty$",
  "∂": "$\\partial$",
  "∇": "$\\nabla$",
  "∀": "$\\forall$",
  "∃": "$\\exists$",
  "∈": "$\\in$",
  "∉": "$\\notin$",
  "⊂": "$\\subset$",
  "⊆": "$\\subseteq$",
  "⊃": "$\\supset$",
  "⊇": "$\\supseteq$",
  "∪": "$\\cup$",
  "∩": "$\\cap$",
  "∫": "$\\int$",
  "∑": "$\\sum$",
  "∏": "$\\prod$",
  "√": "$\\surd$",
  "→": "$\\to$",
  "←": "$\\leftarrow$",
  "↔": "$\\leftrightarrow$",
  "⟷": "$\\longleftrightarrow$",
  "⇒": "$\\Rightarrow$",
  "⇐": "$\\Leftarrow$",
  "⇔": "$\\Leftrightarrow$",
  "⇌": "$\\rightleftharpoons$",
  "↑": "$\\uparrow$",
  "↓": "$\\downarrow$",
  "°": "$^\\circ$",
  "∘": "$\\circ$",
  "′": "$^\\prime$",
  "ℓ": "$\\ell$",
  "ℏ": "$\\hbar$",
  "ℜ": "$\\Re$",
  "ℑ": "$\\Im$",
  "⊥": "$\\perp$",
  "∥": "$\\parallel$",
  "∠": "$\\angle$",
};

const IUPAC_ELEMENTS_AND_GROUPS = new Set<string>([
  "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne",
  "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca",
  "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn",
  "Ga", "Ge", "As", "Se", "Br", "Kr", "Rb", "Sr", "Y", "Zr",
  "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn",
  "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd",
  "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb",
  "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg",
  "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th",
  "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm",
  "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds",
  "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
  // Isotopes of hydrogen & standard organic ligand shorthand
  "D", "T", "Me", "Et", "Ph", "Bu", "Cp", "Bn", "Bz",
]);

const SINGLE_LETTER_HOMONUCLEAR_SPECIES = new Set<string>([
  "H2", "H3", "D2", "T2", "O2", "O3", "N2", "N3", "F2",
  "I2", "I3", "P2", "P4", "S2", "S4", "S6", "S8",
  "C2", "C60", "C70", "C84", "B12",
]);

const FORMATTING_COMMANDS = new Set<string>([
  "textbf",
  "textit",
  "emph",
  "textrm",
  "textsc",
  "textsf",
  "texttt",
  "textnormal",
  "textup",
  "textsl",
  "text",
  "mathrm",
  "mathbf",
  "mathit",
  "mathsf",
  "mathtt",
  "mbox",
  "hbox",
  "operatorname",
  "DeclareRobustCommand",
]);

// ---------------------------------------------------------------------------
// Low-level Balanced Brace & Script Conversion Helpers
// ---------------------------------------------------------------------------

interface BalancedGroup {
  content: string;
  endIdx: number;
}

function readBalancedGroup(
  str: string,
  openIdx: number,
  openChar = "{",
  closeChar = "}",
): BalancedGroup | null {
  if (str[openIdx] !== openChar) return null;
  let depth = 1;
  for (let j = openIdx + 1; j < str.length; j++) {
    const ch = str[j];
    if (ch === "\\" && j + 1 < str.length) {
      j++;
      continue;
    }
    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return { content: str.slice(openIdx + 1, j), endIdx: j };
      }
    }
  }
  return null;
}

function toUnicodeSuperscript(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "\\circ" || trimmed === "∘" || trimmed === "°") return "°";
  if (trimmed === "\\ddagger" || trimmed === "\\ddag" || trimmed === "‡") return "‡";
  if (trimmed === "\\dagger" || trimmed === "\\dag" || trimmed === "†") return "†";
  if (trimmed === "\\prime" || trimmed === "'" || trimmed === "′") return "′";
  if (trimmed === "*" || trimmed === "\\ast") return "*";
  if (trimmed === "." || trimmed === "\\bullet" || trimmed === "•") return "•";

  const chars = [...trimmed];
  if (chars.length === 0) return "";
  if (chars.every((c) => c in SUPERSCRIPT_ENCODE)) {
    return chars.map((c) => SUPERSCRIPT_ENCODE[c]!).join("");
  }
  return chars.length === 1 ? `^${trimmed}` : `^(${trimmed})`;
}

function toUnicodeSubscript(text: string): string {
  const trimmed = text.trim();
  const chars = [...trimmed];
  if (chars.length === 0) return "";
  // Allow decimal points inside fractional stoichiometry such as Fe_{0.5} -> Fe₀.₅
  if (chars.every((c) => c in SUBSCRIPT_ENCODE || c === ".")) {
    return chars.map((c) => (c === "." ? "." : SUBSCRIPT_ENCODE[c]!)).join("");
  }
  return `_${trimmed}`;
}

function applyCombiningAccent(cmd: string, rawBase: string): string {
  const mark = COMBINING_ACCENT_BY_CMD[cmd];
  if (!mark) return rawBase;
  let base = rawBase;
  if (TOP_ACCENT_CMDS.has(cmd)) {
    if (base === "ı") base = "i";
    else if (base === "ȷ") base = "j";
  }
  return (base + mark).normalize("NFC");
}

function replaceNamedMacroCalls(
  input: string,
  predicate: (name: string) => boolean,
  transform: (name: string, arg: string) => string,
): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    if (input[i] === "\\") {
      let endCmd = i + 1;
      while (endCmd < input.length && /[A-Za-z]/.test(input[endCmd]!)) {
        endCmd++;
      }
      const cmdName = input.slice(i + 1, endCmd);
      if (cmdName.length > 0 && predicate(cmdName)) {
        let braceIdx = endCmd;
        while (braceIdx < input.length && input[braceIdx] === " ") {
          braceIdx++;
        }
        if (input[braceIdx] === "{") {
          const group = readBalancedGroup(input, braceIdx, "{", "}");
          if (group) {
            out += transform(cmdName, group.content);
            i = group.endIdx + 1;
            continue;
          }
        }
      }
    }
    out += input[i]!;
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// mhchem `\ce{...}` -> Unicode Converter
// ---------------------------------------------------------------------------

/**
 * Converts an `mhchem` `\ce{...}` inner expression (e.g. `"[Cu(NH3)4]^2+"`,
 * `"2 H2 + O2 -> 2 H2O"`, `"^{13}CO2"`, `"CuSO4.5H2O"`) to clean Unicode.
 */
export function mhchemToUnicode(formula: string): string {
  let out = "";
  let i = 0;
  let lastDigitsWereSubscript = false;

  while (i < formula.length) {
    const ch = formula[i]!;

    // 1. Backslash commands inside \ce{...}
    if (ch === "\\") {
      let endCmd = i + 1;
      while (endCmd < formula.length && /[A-Za-z]/.test(formula[endCmd]!)) {
        endCmd++;
      }
      const cmd = formula.slice(i + 1, endCmd);
      if (cmd === "bond" && formula[endCmd] === "{") {
        const grp = readBalancedGroup(formula, endCmd, "{", "}");
        if (grp) {
          const b = grp.content.trim();
          if (b === "-" || b === "1") out += "-";
          else if (b === "=" || b === "2") out += "=";
          else if (b === "#" || b === "3") out += "≡";
          else if (b === "~") out += "∼";
          else if (b === "...") out += "⋯";
          else if (b === "->") out += "→";
          else if (b === "<-") out += "←";
          else out += b;
          i = grp.endIdx + 1;
          lastDigitsWereSubscript = false;
          continue;
        }
      }
      if ((cmd === "text" || cmd === "mathrm" || cmd === "textit") && formula[endCmd] === "{") {
        const grp = readBalancedGroup(formula, endCmd, "{", "}");
        if (grp) {
          out += grp.content;
          i = grp.endIdx + 1;
          lastDigitsWereSubscript = false;
          continue;
        }
      }
      if (cmd in GREEK_AND_MATH_MACRO_TO_UNICODE) {
        out += GREEK_AND_MATH_MACRO_TO_UNICODE[cmd]!;
        i = endCmd;
        if (formula.slice(i, i + 2) === "{}") i += 2;
        lastDigitsWereSubscript = false;
        continue;
      }
      if (cmd in SPECIAL_LATIN_MACRO_TO_UNICODE) {
        out += SPECIAL_LATIN_MACRO_TO_UNICODE[cmd]!;
        i = endCmd;
        if (formula.slice(i, i + 2) === "{}") i += 2;
        lastDigitsWereSubscript = false;
        continue;
      }
      if (cmd.length === 0 && i + 1 < formula.length) {
        // Escaped punctuation such as \, or \;
        const esc = formula[i + 1]!;
        if (esc === "," || esc === ";" || esc === ":" || esc === " ") {
          out += " ";
        } else {
          out += esc;
        }
        i += 2;
        lastDigitsWereSubscript = false;
        continue;
      }
    }

    // 2. Reaction arrows & gas/precipitate markers
    const rem = formula.slice(i);
    const arrowMatch = /^(<==>|<=>>|<<=>|<-->|<=>|<->|->|<-)/.exec(rem);
    if (arrowMatch) {
      const tok = arrowMatch[1]!;
      if (tok === "<=>" || tok === "<==>" || tok === "<=>>" || tok === "<<=>") out += "⇌";
      else if (tok === "<-->") out += "⟷";
      else if (tok === "<->") out += "↔";
      else if (tok === "->") out += "→";
      else if (tok === "<-") out += "←";
      i += tok.length;
      // Optional mhchem arrow annotations ->[above][below]
      while (formula[i] === "[") {
        const ann = readBalancedGroup(formula, i, "[", "]");
        if (!ann) break;
        out += `[${mhchemToUnicode(ann.content)}]`;
        i = ann.endIdx + 1;
      }
      lastDigitsWereSubscript = false;
      continue;
    }

    if (rem.startsWith("(v)")) {
      out += "↓";
      i += 3;
      lastDigitsWereSubscript = false;
      continue;
    }
    if (rem.startsWith("(^)")) {
      out += "↑";
      i += 3;
      lastDigitsWereSubscript = false;
      continue;
    }

    // 3. Explicit superscript `^`
    if (ch === "^") {
      if (formula[i + 1] === "{") {
        const grp = readBalancedGroup(formula, i + 1, "{", "}");
        if (grp) {
          const resolved = resolveInlineSymbols(grp.content);
          out += toUnicodeSuperscript(resolved);
          i = grp.endIdx + 1;
          lastDigitsWereSubscript = false;
          continue;
        }
      }
      if (formula[i + 1] === ".") {
        out += "•";
        i += 2;
        lastDigitsWereSubscript = false;
        continue;
      }
      if (formula.slice(i + 1).startsWith("\\bullet")) {
        out += "•";
        i += 8;
        lastDigitsWereSubscript = false;
        continue;
      }
      const chargeMatch = /^([0-9]*[+-]+|[0-9]+)/.exec(formula.slice(i + 1));
      if (chargeMatch && chargeMatch[1]!.length > 0) {
        out += toUnicodeSuperscript(chargeMatch[1]!);
        i += 1 + chargeMatch[1]!.length;
        lastDigitsWereSubscript = false;
        continue;
      }
      if (i + 1 < formula.length) {
        out += toUnicodeSuperscript(formula[i + 1]!);
        i += 2;
        lastDigitsWereSubscript = false;
        continue;
      }
    }

    // 4. Explicit subscript `_`
    if (ch === "_") {
      if (formula[i + 1] === "{") {
        const grp = readBalancedGroup(formula, i + 1, "{", "}");
        if (grp) {
          const resolved = resolveInlineSymbols(grp.content);
          out += toUnicodeSubscript(resolved);
          i = grp.endIdx + 1;
          lastDigitsWereSubscript = true;
          continue;
        }
      }
      const subMatch = /^([0-9]+|[A-Za-z])/.exec(formula.slice(i + 1));
      if (subMatch && subMatch[1]!) {
        out += toUnicodeSubscript(subMatch[1]!);
        i += 1 + subMatch[1]!.length;
        lastDigitsWereSubscript = true;
        continue;
      }
    }

    // 5. Triple bond `#`
    if (ch === "#") {
      out += "≡";
      i++;
      lastDigitsWereSubscript = false;
      continue;
    }

    // 6. Hydrate/adduct dot vs decimal point `.`
    if (ch === ".") {
      const prevIsDigit = i > 0 && /[0-9]/.test(formula[i - 1]!);
      const nextIsDigit = i + 1 < formula.length && /[0-9]/.test(formula[i + 1]!);
      if (prevIsDigit && nextIsDigit && !lastDigitsWereSubscript) {
        out += ".";
      } else {
        out += "·";
      }
      i++;
      lastDigitsWereSubscript = false;
      continue;
    }

    // 7. Digit run: implicit chemical subscript vs stoichiometric coefficient
    if (/[0-9]/.test(ch)) {
      let endDigits = i + 1;
      while (endDigits < formula.length && /[0-9]/.test(formula[endDigits]!)) {
        endDigits++;
      }
      const digits = formula.slice(i, endDigits);
      const prevChar = i > 0 ? formula[i - 1]! : "";
      if (/[A-Za-z)\]]/.test(prevChar)) {
        out += toUnicodeSubscript(digits);
        lastDigitsWereSubscript = true;
      } else {
        out += digits;
        lastDigitsWereSubscript = false;
      }
      i = endDigits;
      continue;
    }

    // 8. Implicit trailing +1 / -1 ionic charge (`Na+`, `Cl-`, `NH4+`, `OH-`)
    if (ch === "+" || ch === "-") {
      const prevChar = i > 0 ? formula[i - 1]! : "";
      const after = formula.slice(i + 1);
      const isAttachedToSpecies = /[A-Za-z0-9)\]]/.test(prevChar);
      const isEndOfSpecies =
        after.length === 0 ||
        /^(\s|[,;)\]]|\((?:aq|s|l|g)\))/.test(after);
      if (isAttachedToSpecies && isEndOfSpecies) {
        out += toUnicodeSuperscript(ch);
        i++;
        lastDigitsWereSubscript = false;
        continue;
      }
      out += ch;
      i++;
      lastDigitsWereSubscript = false;
      continue;
    }

    // 9. Unwrap stray grouping braces `{...}` inside \ce{...}
    if (ch === "{") {
      const grp = readBalancedGroup(formula, i, "{", "}");
      if (grp) {
        out += mhchemToUnicode(grp.content);
        i = grp.endIdx + 1;
        continue;
      }
    }

    out += ch;
    lastDigitsWereSubscript = false;
    i++;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Inline Math & Diacritics Helpers for `latexToUnicodeAcademic`
// ---------------------------------------------------------------------------

function resolveInlineSymbols(text: string): string {
  return text.replace(/\\([A-Za-z]+)(?:\{\})?(?![A-Za-z])/g, (full, cmd: string) => {
    if (cmd in GREEK_AND_MATH_MACRO_TO_UNICODE) {
      return GREEK_AND_MATH_MACRO_TO_UNICODE[cmd]!;
    }
    if (cmd in SPECIAL_LATIN_MACRO_TO_UNICODE) {
      return SPECIAL_LATIN_MACRO_TO_UNICODE[cmd]!;
    }
    return full;
  });
}

function convertDiacriticsAndSpecialLatin(input: string): string {
  let s = input;

  // Special non-combining Latin commands in `{ \cmd }` and `\cmd{}` / `\cmd` forms
  s = s.replace(
    /\{\\(aa|AA|ae|AE|oe|OE|o|O|l|L|ss|SS|dh|DH|th|TH|dj|DJ|ng|NG|i|j|S|P|dag|ddag|copyright|pounds)(?:\{\})?\}/g,
    (_, cmd: string) => SPECIAL_LATIN_MACRO_TO_UNICODE[cmd] ?? _,
  );
  s = s.replace(
    /\\(aa|AA|ae|AE|oe|OE|o|O|l|L|ss|SS|dh|DH|th|TH|dj|DJ|ng|NG|i|j|S|P|dag|ddag|copyright|pounds)(?:\{\})?(?![A-Za-z])/g,
    (_, cmd: string) => SPECIAL_LATIN_MACRO_TO_UNICODE[cmd] ?? _,
  );

  // Iteratively resolve combining accents from innermost to outermost (up to 4 passes)
  for (let pass = 0; pass < 4; pass++) {
    const prev = s;

    // Tie accent \t{oo}
    s = s.replace(
      /\{\\t\{(\p{L})(\p{L})\}\}|\\t\{(\p{L})(\p{L})\}/gu,
      (_, a1: string | undefined, b1: string | undefined, a2: string | undefined, b2: string | undefined) => {
        const left = a1 ?? a2 ?? "";
        const right = b1 ?? b2 ?? "";
        return `${left}\u0361${right}`;
      },
    );

    // Symbol accents: \" \' \` \^ \~ \= \.
    // 1) {\"{o}}
    s = s.replace(/\{\\(["'`^~=.])\{(\p{L})\}\}/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );
    // 2) {\"o}
    s = s.replace(/\{\\(["'`^~=.])\s*(\p{L})\}/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );
    // 3) \"{o} / \'{e}
    s = s.replace(/\\(["'`^~=.])\{(\p{L})\}/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );
    // 4) \"o / \'e
    s = s.replace(/\\(["'`^~=.])(\p{L})/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );

    // Letter accents: \c \v \u \H \k \r \d \b
    // 1) {\c{c}} / {\H{o}}
    s = s.replace(/\{\\([cvuHkrdb])(?![A-Za-z])\s*\{(\p{L})\}\}/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );
    // 2) {\c c} / {\v s}
    s = s.replace(/\{\\([cvuHkrdb])(?![A-Za-z])\s+(\p{L})\}/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );
    // 3) \c{c} / \H{o} / \r{a}
    s = s.replace(/\\([cvuHkrdb])(?![A-Za-z])\s*\{(\p{L})\}/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );
    // 4) \c c / \v s
    s = s.replace(/\\([cvuHkrdb])(?![A-Za-z])\s+(\p{L})/gu, (_, cmd: string, base: string) =>
      applyCombiningAccent(cmd, base),
    );

    if (s === prev) break;
  }

  return s;
}

const MATH_ACCENT_MACROS: Readonly<Record<string, string>> = {
  hat: "\u0302",
  widehat: "\u0302",
  bar: "\u0304",
  overline: "\u0304",
  tilde: "\u0303",
  widetilde: "\u0303",
  dot: "\u0307",
  ddot: "\u0308",
  vec: "\u20D7",
};

function convertLatexMathSegment(mathInput: string): string {
  let s = mathInput;

  // Bind TeX difference operator `\Delta G`, `\Delta H`, `\Delta S` before single-letter variable
  s = s.replace(/\\Delta\s+(?=[A-Za-z](?:[^A-Za-z]|$))/g, "Δ");

  // Common superscript symbols BEFORE unwrapping `\text{C}` so `^\circ\text{C}` doesn't glue into `^\circC`
  s = s.replace(/\^\{\s*\\circ\s*\}|\^\\circ(?![A-Za-z])/g, "°");
  s = s.replace(/\^\{\s*\\(?:ddagger|ddag)\s*\}|\^\\(?:ddagger|ddag)(?![A-Za-z])/g, "‡");
  s = s.replace(/\^\{\s*\\(?:dagger|dag)\s*\}|\^\\(?:dagger|dag)(?![A-Za-z])/g, "†");
  s = s.replace(/\^\{\s*\\prime\s*\}|\^\\prime(?![A-Za-z])/g, "′");
  s = s.replace(/\^\{\s*(?:\*|\\ast)\s*\}|\^(?:\*|\\ast(?![A-Za-z]))/g, "*");

  // Resolve Greek letters & math operators before unwrapping `\text{...}` so `\alpha\text{-Fe}` stays separated
  s = resolveInlineSymbols(s);

  // Unwrap text/font commands inside math (\text{...}, \mathrm{...}, etc.)
  for (let pass = 0; pass < 4; pass++) {
    const next = replaceNamedMacroCalls(
      s,
      (cmd) => FORMATTING_COMMANDS.has(cmd),
      (_, arg) => arg,
    );
    if (next === s) break;
    s = next;
  }

  // Math accents (\hat{H}, \bar{x}, \tilde{\nu}, \dot{q}, \ddot{x})
  s = replaceNamedMacroCalls(
    s,
    (cmd) => cmd in MATH_ACCENT_MACROS,
    (cmd, arg) => {
      const inner = resolveInlineSymbols(arg.trim());
      const mark = MATH_ACCENT_MACROS[cmd]!;
      return (inner + mark).normalize("NFC");
    },
  );

  // \sqrt{...}
  s = replaceNamedMacroCalls(
    s,
    (cmd) => cmd === "sqrt",
    (_, arg) => {
      const inner = convertLatexMathSegment(arg).trim();
      return [...inner].length <= 1 ? `√${inner}` : `√(${inner})`;
    },
  );

  // \frac{num}{den}
  let fracOut = "";
  let idx = 0;
  while (idx < s.length) {
    if (s.slice(idx).startsWith("\\frac") && !/[A-Za-z]/.test(s[idx + 5] ?? "")) {
      let p = idx + 5;
      while (p < s.length && s[p] === " ") p++;
      const numGrp = s[p] === "{" ? readBalancedGroup(s, p, "{", "}") : null;
      if (numGrp) {
        let q = numGrp.endIdx + 1;
        while (q < s.length && s[q] === " ") q++;
        const denGrp = s[q] === "{" ? readBalancedGroup(s, q, "{", "}") : null;
        if (denGrp) {
          const num = convertLatexMathSegment(numGrp.content).trim();
          const den = convertLatexMathSegment(denGrp.content).trim();
          const fmtNum = [...num].length > 1 && /[+\-\s]/.test(num) ? `(${num})` : num;
          const fmtDen = [...den].length > 1 && /[+\-\s·*/]/.test(den) ? `(${den})` : den;
          fracOut += `${fmtNum}/${fmtDen}`;
          idx = denGrp.endIdx + 1;
          continue;
        }
      }
    }
    fracOut += s[idx]!;
    idx++;
  }
  s = fracOut;

  // Math spacing commands
  s = s.replace(/\\(?:,|;|:|quad|qquad)(?![A-Za-z])|\\ /g, " ");
  s = s.replace(/\\!/g, "");
  s = s.replace(/~/g, " ");

  // Resolve any symbols that were inside unwrapped commands or superscripts (`°` if unwrapped)
  s = s.replace(/\^\{\s*∘\s*\}|\^∘/g, "°");
  s = s.replace(/\^\{\s*‡\s*\}|\^‡/g, "‡");
  s = s.replace(/\^\{\s*†\s*\}|\^†/g, "†");
  s = s.replace(/\^\{\s*′\s*\}|\^′/g, "′");
  s = resolveInlineSymbols(s);

  // Convert remaining superscripts `^{...}` / `^x` and subscripts `_{...}` / `_x`
  let scriptOut = "";
  let k = 0;
  while (k < s.length) {
    const ch = s[k]!;
    if (ch === "^" || ch === "_") {
      const fn = ch === "^" ? toUnicodeSuperscript : toUnicodeSubscript;
      if (s[k + 1] === "{") {
        const grp = readBalancedGroup(s, k + 1, "{", "}");
        if (grp) {
          // Handle nested scripts such as 10^{-3} or e^{-E_a}
          const inner = convertLatexMathSegment(grp.content);
          scriptOut += fn(inner);
          k = grp.endIdx + 1;
          continue;
        }
      } else if (k + 1 < s.length) {
        scriptOut += fn(s[k + 1]!);
        k += 2;
        continue;
      }
    }
    scriptOut += ch;
    k++;
  }
  s = scriptOut;

  // Strip leftover math grouping braces
  s = s.replace(/[{}]/g, "");
  return s;
}

// ---------------------------------------------------------------------------
// Primary Export 1: `latexToUnicodeAcademic`
// ---------------------------------------------------------------------------

const ESCAPE_TOKENS: ReadonlyArray<{ pattern: RegExp; token: string; literal: string }> = [
  { pattern: /\\textbackslash(?:\{\})?(?![A-Za-z])/g, token: "\uE000BS\uE001", literal: "\\" },
  { pattern: /\{\\~\{\}\}|\\~\{\}|\\textasciitilde(?:\{\})?(?![A-Za-z])/g, token: "\uE000TL\uE001", literal: "~" },
  { pattern: /\{\\\^\{\}\}|\\\^\{\}|\\textasciicircum(?:\{\})?(?![A-Za-z])/g, token: "\uE000CR\uE001", literal: "^" },
  { pattern: /\\\{/g, token: "\uE000LB\uE001", literal: "{" },
  { pattern: /\\\}/g, token: "\uE000RB\uE001", literal: "}" },
  { pattern: /\\\$/g, token: "\uE000DL\uE001", literal: "$" },
  { pattern: /\\&/g, token: "\uE000AM\uE001", literal: "&" },
  { pattern: /\\%/g, token: "\uE000PC\uE001", literal: "%" },
  { pattern: /\\#/g, token: "\uE000HS\uE001", literal: "#" },
  { pattern: /\\_/g, token: "\uE000US\uE001", literal: "_" },
];

/**
 * Converts LaTeX / BibTeX / `mhchem` academic text into clean NFC Unicode.
 *
 * Handles:
 * - Diacritics (`{\"o}`, `{\"{o}}`, `\"o`, `\'{e}`, `{\'e}`, `{\aa}`, `\c{c}`, `\H{o}`, `\v{s}`, etc.)
 * - Chemical formulas & reactions (`\ce{Fe2O3}`, `\ce{[Cu(NH3)4]^2+}`, `\ce{^{13}CO2}`, `\ce{A -> B <=> C}`)
 * - Inline math & Greek (`$\alpha$`, `$\Delta G^{\ddagger}$`, `$10^{-3}$`, `\pm`, `\times`, `^\circ`)
 * - TeX typography & BibTeX protective braces (`--` -> `–`, `---` -> `—`, `{DFT}` -> `DFT`)
 */
export function latexToUnicodeAcademic(
  input: string,
  options: LatexToUnicodeOptions = {},
): string {
  if (!input) return "";

  const {
    stripProtectiveBraces = true,
    stripFormattingCommands = true,
    convertTypography = true,
    tildeAs = "space",
  } = options;

  let s = input;

  // 1. Protect escaped literal characters (`\{`, `\}`, `\$`, `\&`, `\%`, `\#`, `\_`, `\~{}`)
  for (const item of ESCAPE_TOKENS) {
    s = s.replace(item.pattern, item.token);
  }

  // 2. Convert `\ce{...}` mhchem expressions using balanced-brace extraction
  s = replaceNamedMacroCalls(
    s,
    (cmd) => cmd === "ce",
    (_, arg) => mhchemToUnicode(arg),
  );

  // 3. Convert BibTeX/LaTeX diacritics and special Latin macros
  s = convertDiacriticsAndSpecialLatin(s);

  // 4. Convert `\textsuperscript{...}` and `\textsubscript{...}`
  s = replaceNamedMacroCalls(
    s,
    (cmd) => cmd === "textsuperscript" || cmd === "textsubscript",
    (cmd, arg) => {
      const resolved = resolveInlineSymbols(convertDiacriticsAndSpecialLatin(arg));
      return cmd === "textsuperscript"
        ? toUnicodeSuperscript(resolved)
        : toUnicodeSubscript(resolved);
    },
  );

  // 5. Convert inline and display math (`$$...$$`, `$...$`, `\(...\)`, `\[...\]`)
  s = s.replace(/\$\$([^$]+)\$\$/g, (_, body: string) => convertLatexMathSegment(body));
  s = s.replace(/\$([^$]+)\$/g, (_, body: string) => convertLatexMathSegment(body));
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_, body: string) => convertLatexMathSegment(body));
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_, body: string) => convertLatexMathSegment(body));

  // 6. Unwrap formatting commands (`\textbf{...}`, `\emph{...}`, `{\em ...}`, `\url{...}`, `\href{...}{...}`)
  s = replaceNamedMacroCalls(
    s,
    (cmd) => cmd === "url",
    (_, arg) => arg.replace(/~/g, "\uE000TL\uE001"),
  );
  if (stripFormattingCommands) {
    for (let pass = 0; pass < 5; pass++) {
      const next = replaceNamedMacroCalls(
        s,
        (cmd) => FORMATTING_COMMANDS.has(cmd),
        (_, arg) => arg,
      );
      if (next === s) break;
      s = next;
    }
    s = s.replace(/\{\\(?:em|it|bf|sc|rm|sf|tt|sl)(?![A-Za-z])\s*/g, "{");
    s = s.replace(/\\(?:em|it|bf|sc|rm|sf|tt|sl)(?![A-Za-z])\s*/g, "");
  }

  // 7. Resolve standalone Greek / math / symbol macros outside `$...$` (e.g. `\pm`, `\alpha`, `^\circ`)
  s = s.replace(/\^\{\s*\\circ\s*\}|\^\\circ(?![A-Za-z])/g, "°");
  s = resolveInlineSymbols(s);
  s = s.replace(/\\(?:,|;|:|quad|qquad)(?![A-Za-z])|\\ /g, " ");

  // 8. Typography: dashes, smart quotes, non-breaking tilde `~`
  if (convertTypography) {
    s = s.replace(/---/g, "—");
    s = s.replace(/--/g, "–");
    s = s.replace(/``/g, "“");
    s = s.replace(/''/g, "”");
    s = s.replace(/\?`/g, "¿");
    s = s.replace(/!`/g, "¡");
    if (tildeAs === "space") {
      s = s.replace(/~/g, " ");
    } else if (tildeAs === "nbsp") {
      s = s.replace(/~/g, "\u00A0");
    }
  }

  // 9. Strip BibTeX protective braces
  if (stripProtectiveBraces) {
    s = s.replace(/[{}]/g, "");
  }

  // 10. Restore escaped literals & normalize to canonical NFC
  for (const item of ESCAPE_TOKENS) {
    s = s.split(item.token).join(item.literal);
  }

  return s.normalize("NFC");
}

// ---------------------------------------------------------------------------
// Unicode Chemical Formula Detection & `unicodeFormulaToMhchem`
// ---------------------------------------------------------------------------

function hasUnicodeChemicalMarker(s: string): boolean {
  for (const ch of s) {
    if (SUBSCRIPT_CHARS_SET.has(ch) || SUPERSCRIPT_CHARS_SET.has(ch)) return true;
    if (ch === "·" || ch === "•" || ch === "≡" || ch === "↓" || ch === "↑") return true;
  }
  return false;
}

function isValidElementSequence(letters: string): boolean {
  let idx = 0;
  let count = 0;
  while (idx < letters.length) {
    const first = letters[idx]!;
    if (!/[A-Z]/.test(first)) return false;
    const two = letters.slice(idx, idx + 2);
    if (two.length === 2 && /[a-z]/.test(two[1]!) && IUPAC_ELEMENTS_AND_GROUPS.has(two)) {
      count++;
      idx += 2;
      continue;
    }
    if (IUPAC_ELEMENTS_AND_GROUPS.has(first)) {
      count++;
      idx += 1;
      continue;
    }
    return false;
  }
  return count > 0;
}

function countElementsInFormula(s: string): { valid: boolean; totalAtoms: number; distinctSymbols: string[] } {
  const symbols: string[] = [];
  let i = 0;
  let bracketDepth = 0;
  let squareDepth = 0;

  while (i < s.length) {
    const ch = s[i]!;
    if (/[A-Z]/.test(ch)) {
      let end = i + 1;
      while (end < s.length && /[A-Za-z]/.test(s[end]!)) end++;
      const run = s.slice(i, end);
      if (!isValidElementSequence(run)) {
        return { valid: false, totalAtoms: 0, distinctSymbols: [] };
      }
      // Collect parsed symbols
      let p = 0;
      while (p < run.length) {
        const two = run.slice(p, p + 2);
        if (two.length === 2 && /[a-z]/.test(two[1]!) && IUPAC_ELEMENTS_AND_GROUPS.has(two)) {
          symbols.push(two);
          p += 2;
        } else {
          symbols.push(run[p]!);
          p += 1;
        }
      }
      i = end;
      continue;
    }
    if (/[a-z]/.test(ch)) {
      // Check for trailing physical state `(aq)`, `(s)`, `(l)`, `(g)`
      const stateMatch = /^\((?:aq|s|l|g)\)$/.exec(s.slice(i - 1, i + 3));
      if (stateMatch) {
        i += 2;
        continue;
      }
      return { valid: false, totalAtoms: 0, distinctSymbols: [] };
    }
    if (ch === "(") bracketDepth++;
    else if (ch === ")") {
      bracketDepth--;
      if (bracketDepth < 0) return { valid: false, totalAtoms: 0, distinctSymbols: [] };
    } else if (ch === "[") squareDepth++;
    else if (ch === "]") {
      squareDepth--;
      if (squareDepth < 0) return { valid: false, totalAtoms: 0, distinctSymbols: [] };
    }
    i++;
  }

  if (bracketDepth !== 0 || squareDepth !== 0 || symbols.length === 0) {
    return { valid: false, totalAtoms: 0, distinctSymbols: [] };
  }
  return { valid: true, totalAtoms: symbols.length, distinctSymbols: symbols };
}

function isStandaloneUnicodeChemicalSpecies(candidate: string): boolean {
  if (!hasUnicodeChemicalMarker(candidate)) return false;

  // Allow physical state suffix
  const strippedState = candidate.replace(/\((?:aq|s|l|g)\)$/, "");

  // Reject algebraic exponents like `S²`, `V²`, `C²` that have trailing superscript digits WITHOUT `+`/`-` charge
  let trailingSup = "";
  for (let i = strippedState.length - 1; i >= 0; i--) {
    const ch = strippedState[i]!;
    if (SUPERSCRIPT_CHARS_SET.has(ch)) {
      trailingSup = ch + trailingSup;
    } else {
      break;
    }
  }
  if (trailingSup.length > 0 && !/[⁺⁻]/.test(trailingSup)) {
    return false;
  }

  // Must not contain invalid superscripts in the middle (only leading isotope digits or trailing ionic charges)
  const coreWithoutTrailingSup = strippedState.slice(0, strippedState.length - trailingSup.length);
  for (let i = 0; i < coreWithoutTrailingSup.length; i++) {
    const ch = coreWithoutTrailingSup[i]!;
    if (SUPERSCRIPT_CHARS_SET.has(ch)) {
      // Must be leading isotope digits (at start or right after `·`, `(`, `[`, `-`) followed eventually by an uppercase element
      if (!SUPERSCRIPT_DIGITS_SET.has(ch)) return false;
      const prev = i > 0 ? coreWithoutTrailingSup[i - 1]! : "";
      if (prev !== "" && !SUPERSCRIPT_DIGITS_SET.has(prev) && !/[·([\-]/.test(prev)) {
        return false;
      }
    }
  }

  const parsed = countElementsInFormula(strippedState);
  if (!parsed.valid) return false;

  // Distinguish single-letter physics/spectroscopy subscripted variables (`S₁`, `T₁`, `T₂`, `V₁`, `K₁`)
  // from true single-element homonuclear molecules (`O₂`, `O₃`, `H₂`, `N₂`, `S₈`, `P₄`, `C₆₀`) and ions (`H⁺`, `O²⁻`) or isotopes (`¹³C`).
  if (
    parsed.totalAtoms === 1 &&
    parsed.distinctSymbols[0]!.length === 1 &&
    trailingSup.length === 0 &&
    !SUPERSCRIPT_DIGITS_SET.has(strippedState[0]!) &&
    !strippedState.includes("·") &&
    !strippedState.includes("•") &&
    !strippedState.includes("≡")
  ) {
    const asciiDecoded = [...strippedState]
      .map((c) => SUBSCRIPT_DECODE[c] ?? c)
      .join("");
    if (!SINGLE_LETTER_HOMONUCLEAR_SPECIES.has(asciiDecoded)) {
      return false;
    }
  }

  return true;
}

function isReactionTermSpecies(term: string): boolean {
  const cleaned = term
    .trim()
    .replace(/^[0-9]+(?:\.[0-9]+)?\s*/, "")
    .replace(/\s*[↓↑]$/, "")
    .replace(/\((?:aq|s|l|g)\)$/, "")
    .trim();
  if (!cleaned) return false;
  if (isStandaloneUnicodeChemicalSpecies(cleaned)) return true;
  // Pure ASCII chemical species inside a reaction chain (e.g. `NaCl` in `Na⁺ + Cl⁻ → NaCl`, or `C` in `C + O₂ → CO₂`)
  if (/^[A-Za-z0-9()[\]·]+$/.test(cleaned)) {
    return countElementsInFormula(cleaned).valid;
  }
  return false;
}

/**
 * Converts a single Unicode chemical formula or reaction equation
 * (e.g. `"[Cu(NH₃)₄]²⁺"`, `"¹³CO₂"`, `"CuSO₄·5H₂O"`, `"2 H₂ + O₂ → 2 H₂O"`)
 * into `mhchem` inner syntax (`"[Cu(NH3)4]^2+"`, `"^{13}CO2"`, `"CuSO4.5H2O"`, `"2 H2 + O2 -> 2 H2O"`).
 */
export function unicodeFormulaToMhchem(formula: string): string {
  let out = "";
  let i = 0;

  while (i < formula.length) {
    const ch = formula[i]!;

    // Reaction arrows
    if (ch === "⇌") {
      out += "<=>";
      i++;
      continue;
    }
    if (ch === "⟷") {
      out += "<-->";
      i++;
      continue;
    }
    if (ch === "↔") {
      out += "<->";
      i++;
      continue;
    }
    if (ch === "→") {
      out += "->";
      i++;
      continue;
    }
    if (ch === "←") {
      out += "<-";
      i++;
      continue;
    }
    if (ch === "↓") {
      out += "(v)";
      i++;
      continue;
    }
    if (ch === "↑") {
      out += "(^)";
      i++;
      continue;
    }
    if (ch === "≡") {
      out += "#";
      i++;
      continue;
    }
    if (ch === "·") {
      out += ".";
      i++;
      continue;
    }
    if (ch === "•") {
      out += "^.";
      i++;
      continue;
    }

    // Greek prefixes inside formula if any
    if (ch in UNICODE_GREEK_AND_MATH_TO_LATEX) {
      const macro = UNICODE_GREEK_AND_MATH_TO_LATEX[ch]!.replace(/^\$|\$$/g, "");
      out += macro;
      i++;
      continue;
    }

    // Unicode superscript run (leading isotope `¹³C` or ionic charge `²⁺`, `³⁻`, `⁺`, `⁻`)
    if (SUPERSCRIPT_CHARS_SET.has(ch)) {
      let end = i + 1;
      while (end < formula.length && SUPERSCRIPT_CHARS_SET.has(formula[end]!)) {
        end++;
      }
      const decoded = [...formula.slice(i, end)]
        .map((c) => SUPERSCRIPT_DECODE[c]!)
        .join("");
      const nextChar = formula[end] ?? "";
      // Leading isotope digits before element letter or atomic-number subscript -> brace `^{13}`
      if (/^[0-9]+$/.test(decoded) && (/[A-Z]/.test(nextChar) || SUBSCRIPT_CHARS_SET.has(nextChar))) {
        out += `^{${decoded}}`;
      } else if (/^[0-9]*[+-]$/.test(decoded)) {
        out += `^${decoded}`;
      } else {
        out += `^{${decoded}}`;
      }
      i = end;
      continue;
    }

    // Unicode subscript run (`₂`, `₁₋ₓ`, `₀.₅`)
    if (SUBSCRIPT_CHARS_SET.has(ch)) {
      let end = i + 1;
      while (
        end < formula.length &&
        (SUBSCRIPT_CHARS_SET.has(formula[end]!) ||
          (formula[end] === "." && end + 1 < formula.length && SUBSCRIPT_CHARS_SET.has(formula[end + 1]!)))
      ) {
        end++;
      }
      const decoded = [...formula.slice(i, end)]
        .map((c) => (c === "." ? "." : SUBSCRIPT_DECODE[c]!))
        .join("");
      const prevChar = i > 0 ? formula[i - 1]! : "";
      // Standard integer subscript right after atom or closing bracket needs no `_` in mhchem (`Fe2O3`, `(OH)2`)
      if (/^[0-9]+$/.test(decoded) && /[A-Za-z)\]]/.test(prevChar)) {
        out += decoded;
      } else {
        out += `_{${decoded}}`;
      }
      i = end;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Segment Pipeline for `unicodeToBibtexLatex`
// ---------------------------------------------------------------------------

interface TextSegment {
  kind: "raw" | "latex";
  text: string;
}

const CHEM_ATOM_CHUNK =
  "[⁰¹²³⁴⁵⁶⁷⁸⁹₀-₉A-Za-z()[\\]₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ⁺⁻⁼⁽⁾•≡]";
const CHEM_CORE_CHARS = `(?:${CHEM_ATOM_CHUNK}|\\.(?=[₀-₉]))+`;

const CHEM_SPECIES_PATTERN =
  `(?:[0-9]+(?:\\.[0-9]+)?(?=[A-Z⁰¹²³⁴⁵⁶⁷⁸⁹([\\]]))?${CHEM_CORE_CHARS}` +
  `(?:·[0-9]*(?:\\.[0-9]+)?${CHEM_CORE_CHARS})*` +
  `(?:-(?=[A-Z⁰¹²³⁴⁵⁶⁷⁸⁹])${CHEM_CORE_CHARS})*` +
  `(?:\\((?:aq|s|l|g)\\))?`;

const REACTION_TERM_PATTERN = `(?:[0-9]+(?:\\.[0-9]+)?\\s+)?${CHEM_SPECIES_PATTERN}(?:\\s*[↓↑])?`;
const REACTION_SIDE_PATTERN = `${REACTION_TERM_PATTERN}(?:\\s+\\+\\s+${REACTION_TERM_PATTERN})*`;
const REACTION_CHAIN_REGEX = new RegExp(
  `(${REACTION_SIDE_PATTERN})(\\s*(?:⇌|⟷|↔|→|←)\\s*${REACTION_SIDE_PATTERN})+`,
  "gu",
);

const STANDALONE_CHEM_REGEX = new RegExp(CHEM_SPECIES_PATTERN, "gu");

function trimOuterProseBrackets(s: string): {
  leadingTrimmed: number;
  core: string;
  trailingTrimmed: number;
} {
  let core = s;
  let leadingTrimmed = 0;
  let trailingTrimmed = 0;
  let changed = true;

  while (changed && core.length > 0) {
    changed = false;

    // Strip outer balanced prose parentheses `(Fe₂O₃)` -> `Fe₂O₃` (keep `[...]` coordination spheres)
    if (core.startsWith("(") && core.endsWith(")")) {
      const grp = readBalancedGroup(core, 0, "(", ")");
      if (grp && grp.endIdx === core.length - 1) {
        core = core.slice(1, -1);
        leadingTrimmed++;
        trailingTrimmed++;
        changed = true;
        continue;
      }
    }

    // Strip unmatched opening `(` or `[` at start (e.g. `(Fe₂O₃` in `(Fe₂O₃, Al₂O₃)`)
    if (core.startsWith("(") && readBalancedGroup(core, 0, "(", ")") === null) {
      core = core.slice(1);
      leadingTrimmed++;
      changed = true;
      continue;
    }
    if (core.startsWith("[") && readBalancedGroup(core, 0, "[", "]") === null) {
      core = core.slice(1);
      leadingTrimmed++;
      changed = true;
      continue;
    }

    // Strip unmatched closing `)` or `]` at end (e.g. `Al₂O₃)` in `(Fe₂O₃, Al₂O₃)`)
    if (core.endsWith(")")) {
      let depth = 0;
      for (const c of core) {
        if (c === "(") depth++;
        else if (c === ")") depth--;
      }
      if (depth < 0) {
        core = core.slice(0, -1);
        trailingTrimmed++;
        changed = true;
        continue;
      }
    }
    if (core.endsWith("]")) {
      let depth = 0;
      for (const c of core) {
        if (c === "[") depth++;
        else if (c === "]") depth--;
      }
      if (depth < 0) {
        core = core.slice(0, -1);
        trailingTrimmed++;
        changed = true;
        continue;
      }
    }
  }

  return { leadingTrimmed, core, trailingTrimmed };
}

function splitReactionChains(raw: string): TextSegment[] {
  const result: TextSegment[] = [];
  let lastIndex = 0;
  REACTION_CHAIN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = REACTION_CHAIN_REGEX.exec(raw)) !== null) {
    const trimmed = trimOuterProseBrackets(match[0]!);
    const full = trimmed.core;
    const start = match.index + trimmed.leadingTrimmed;
    if (!full || !hasUnicodeChemicalMarker(full)) continue;

    // Validate every reaction term on every side of the arrow(s)
    const sides = full.split(/\s*(?:⇌|⟷|↔|→|←)\s*/u);
    const allValid = sides.every((side) =>
      side.split(/\s+\+\s+/).every((term) => isReactionTermSpecies(term)),
    );
    if (!allValid) continue;

    if (start > lastIndex) {
      result.push({ kind: "raw", text: raw.slice(lastIndex, start) });
    }
    result.push({ kind: "latex", text: `\\ce{${unicodeFormulaToMhchem(full)}}` });
    lastIndex = start + full.length;
    if (trimmed.trailingTrimmed > 0) {
      REACTION_CHAIN_REGEX.lastIndex = lastIndex;
    }
  }

  if (lastIndex < raw.length) {
    result.push({ kind: "raw", text: raw.slice(lastIndex) });
  }
  return result.length > 0 ? result : [{ kind: "raw", text: raw }];
}

function splitStandaloneChemFormulas(raw: string): TextSegment[] {
  const result: TextSegment[] = [];
  let lastIndex = 0;
  STANDALONE_CHEM_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = STANDALONE_CHEM_REGEX.exec(raw)) !== null) {
    const rawMatch = match[0]!;
    const rawStart = match.index;

    // Do not split in the middle of an ASCII/Unicode word
    const charBefore = rawStart > 0 ? raw[rawStart - 1]! : "";
    const charAfter = rawStart + rawMatch.length < raw.length ? raw[rawStart + rawMatch.length]! : "";
    if (/\p{L}/u.test(charBefore) && !/[α-ωΑ-Ω]/u.test(charBefore)) continue;
    if (/\p{L}/u.test(charAfter)) continue;

    const trimmed = trimOuterProseBrackets(rawMatch);
    const candidate = trimmed.core;
    const start = rawStart + trimmed.leadingTrimmed;
    if (!candidate) continue;

    // Check bonded chain vs formula-hyphen-Englishword (e.g. `Fe₂O₃-supported`)
    if (candidate.includes("-")) {
      const parts = candidate.split("-");
      if (!parts.every((p) => p.length > 0 && countElementsInFormula(p).valid)) {
        // Keep only the leading valid chemical prefix if valid
        const firstPart = parts[0]!;
        if (isStandaloneUnicodeChemicalSpecies(firstPart)) {
          if (start > lastIndex) {
            result.push({ kind: "raw", text: raw.slice(lastIndex, start) });
          }
          result.push({ kind: "latex", text: `\\ce{${unicodeFormulaToMhchem(firstPart)}}` });
          lastIndex = start + firstPart.length;
          STANDALONE_CHEM_REGEX.lastIndex = lastIndex;
        }
        continue;
      }
    }

    if (!isStandaloneUnicodeChemicalSpecies(candidate)) {
      continue;
    }

    if (start > lastIndex) {
      result.push({ kind: "raw", text: raw.slice(lastIndex, start) });
    }
    result.push({ kind: "latex", text: `\\ce{${unicodeFormulaToMhchem(candidate)}}` });
    lastIndex = start + candidate.length;
    if (trimmed.trailingTrimmed > 0) {
      STANDALONE_CHEM_REGEX.lastIndex = lastIndex;
    }
  }

  if (lastIndex < raw.length) {
    result.push({ kind: "raw", text: raw.slice(lastIndex) });
  }
  return result.length > 0 ? result : [{ kind: "raw", text: raw }];
}

function splitNonChemScripts(raw: string): TextSegment[] {
  const result: TextSegment[] = [];
  let buf = "";
  let i = 0;

  const flushBuf = (): void => {
    if (buf.length > 0) {
      result.push({ kind: "raw", text: buf });
      buf = "";
    }
  };

  while (i < raw.length) {
    const ch = raw[i]!;

    // Transition-state double dagger attached to thermodynamic variable (e.g. `ΔG‡`, `H‡`)
    if (ch === "‡" && i > 0 && /[A-Za-z0-9)]/.test(raw[i - 1]!)) {
      flushBuf();
      result.push({ kind: "latex", text: "$^{\\ddagger}$" });
      i++;
      continue;
    }

    if (SUPERSCRIPT_CHARS_SET.has(ch)) {
      flushBuf();
      let end = i + 1;
      while (end < raw.length && SUPERSCRIPT_CHARS_SET.has(raw[end]!)) end++;
      const decoded = [...raw.slice(i, end)].map((c) => SUPERSCRIPT_DECODE[c]!).join("");
      result.push({
        kind: "latex",
        text: decoded.length === 1 ? `$^${decoded}$` : `$^{${decoded}}$`,
      });
      i = end;
      continue;
    }

    if (SUBSCRIPT_CHARS_SET.has(ch)) {
      flushBuf();
      let end = i + 1;
      while (end < raw.length && SUBSCRIPT_CHARS_SET.has(raw[end]!)) end++;
      const decoded = [...raw.slice(i, end)].map((c) => SUBSCRIPT_DECODE[c]!).join("");
      result.push({
        kind: "latex",
        text: decoded.length === 1 ? `$_${decoded}$` : `$_{${decoded}}$`,
      });
      i = end;
      continue;
    }

    buf += ch;
    i++;
  }

  flushBuf();
  return result;
}

function encodeAccentedChar(
  ch: string,
  diacriticStyle: "bibtex-braced" | "latex-macro",
): string | null {
  const nfd = ch.normalize("NFD");
  if (nfd.length < 2) return null;
  const chars = [...nfd];
  const base = chars[0]!;
  if (!/^[A-Za-z]$/.test(base)) return null;

  const marks = chars.slice(1);
  if (!marks.every((m) => m in CMD_BY_COMBINING_MARK)) return null;

  let expr = base;
  for (let idx = 0; idx < marks.length; idx++) {
    const info = CMD_BY_COMBINING_MARK[marks[idx]!]!;
    const isOuter = idx === marks.length - 1;
    // Use dotless \i or \j when placing a top accent on lowercase i or j
    if (idx === 0 && TOP_ACCENT_CMDS.has(info.cmd) && (expr === "i" || expr === "j")) {
      expr = `\\${expr}`;
    }

    if (diacriticStyle === "bibtex-braced") {
      if (marks.length === 1) {
        if (info.isSymbol) {
          expr = expr.startsWith("\\") ? `{\\${info.cmd}${expr}}` : `{\\${info.cmd}${expr}}`;
        } else {
          expr = `{\\${info.cmd}{${expr}}}`;
        }
      } else {
        const wrapped = info.isSymbol ? `\\${info.cmd}{${expr}}` : `\\${info.cmd}{${expr}}`;
        expr = isOuter ? `{${wrapped}}` : wrapped;
      }
    } else {
      expr = `\\${info.cmd}{${expr}}`;
    }
  }

  return expr;
}

function convertRawTextCharacters(
  raw: string,
  options: Required<Pick<UnicodeToBibtexOptions, "diacriticStyle" | "escapeSpecialChars" | "protectAcronyms">>,
): string {
  const { diacriticStyle, escapeSpecialChars, protectAcronyms } = options;
  const specialTable =
    diacriticStyle === "bibtex-braced"
      ? SPECIAL_UNICODE_TO_BIBTEX_BRACED
      : SPECIAL_UNICODE_TO_LATEX_MACRO;

  let text = raw;
  if (protectAcronyms) {
    // Protect acronyms (`DFT`, `NMR`, `HPLC`, `pH`, `mRNA`) with placeholder tokens before character escaping
    text = text.replace(
      /\b(?:[A-Z]{2,}[A-Za-z0-9]*|[a-z][A-Z][A-Za-z0-9]*)\b/g,
      (word) => `\uE002${word}\uE003`,
    );
  }

  let out = "";
  let inProtect = false;

  for (const ch of text) {
    if (ch === "\uE002") {
      out += "{";
      inProtect = true;
      continue;
    }
    if (ch === "\uE003") {
      out += "}";
      inProtect = false;
      continue;
    }
    if (inProtect) {
      out += ch;
      continue;
    }

    // Typography & punctuation
    if (ch === "—") {
      out += "---";
      continue;
    }
    if (ch === "–") {
      out += "--";
      continue;
    }
    if (ch === "−") {
      out += "$-$";
      continue;
    }
    if (ch === "“") {
      out += "``";
      continue;
    }
    if (ch === "”") {
      out += "''";
      continue;
    }
    if (ch === "‘") {
      out += "`";
      continue;
    }
    if (ch === "’") {
      out += "'";
      continue;
    }
    if (ch === "…") {
      out += "\\ldots{}";
      continue;
    }
    if (ch === "⋯") {
      out += "$\\cdots$";
      continue;
    }
    if (ch === "\u00A0") {
      out += "~";
      continue;
    }

    // Raw LaTeX reserved ASCII characters
    if (escapeSpecialChars) {
      if (ch === "&") {
        out += "\\&";
        continue;
      }
      if (ch === "%") {
        out += "\\%";
        continue;
      }
      if (ch === "#") {
        out += "\\#";
        continue;
      }
      if (ch === "$") {
        out += "\\$";
        continue;
      }
      if (ch === "_") {
        out += "\\_";
        continue;
      }
      if (ch === "{") {
        out += "\\{";
        continue;
      }
      if (ch === "}") {
        out += "\\}";
        continue;
      }
      if (ch === "~") {
        out += "\\textasciitilde{}";
        continue;
      }
      if (ch === "^") {
        out += "\\textasciicircum{}";
        continue;
      }
      if (ch === "\\") {
        out += "\\textbackslash{}";
        continue;
      }
    }

    // Special Latin letters & symbols (`å` -> `{\aa}`, `ø` -> `{\o}`, `ß` -> `{\ss}`, etc.)
    if (ch in specialTable) {
      out += specialTable[ch]!;
      continue;
    }

    // Greek & mathematical symbols (`α` -> `$\alpha$`, `±` -> `$\pm$`, `°` -> `$^\circ$`, etc.)
    if (ch in UNICODE_GREEK_AND_MATH_TO_LATEX) {
      out += UNICODE_GREEK_AND_MATH_TO_LATEX[ch]!;
      continue;
    }

    // Decomposable accented Latin characters (`ö` -> `{\"o}`, `é` -> `{\'e}`, `ç` -> `{\c{c}}`, etc.)
    if (ch.charCodeAt(0) > 127) {
      const accented = encodeAccentedChar(ch, diacriticStyle);
      if (accented !== null) {
        out += accented;
        continue;
      }
    }

    out += ch;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Primary Export 2: `unicodeToBibtexLatex`
// ---------------------------------------------------------------------------

/**
 * Converts Unicode academic text (titles, author lists, abstracts, chemical formulas,
 * Greek/math expressions) into BibTeX-safe LaTeX + `mhchem` syntax.
 *
 * Handles:
 * - Diacritics (`ö` -> `{\"o}`, `å` -> `{\aa}`, `é` -> `{\'e}`, `ç` -> `{\c{c}}`, `ő` -> `{\H{o}}`)
 * - Chemical formulas & reactions (`Fe₂O₃` -> `\ce{Fe2O3}`, `[Cu(NH₃)₄]²⁺` -> `\ce{[Cu(NH3)4]^2+}`)
 * - Greek & math (`α` -> `$\alpha$`, `±` -> `$\pm$`, `×` -> `$\times$`, `10⁻³` -> `10$^{-3}$`, `–` -> `--`)
 */
export function unicodeToBibtexLatex(
  input: string,
  options: UnicodeToBibtexOptions = {},
): string {
  if (!input) return "";

  const {
    diacriticStyle = "bibtex-braced",
    convertChemicalFormulas = true,
    escapeSpecialChars = true,
    protectAcronyms = false,
  } = options;

  // Normalize to NFC first so decomposed NFD inputs (`o\u0308`, `a\u030A`) map deterministically
  // (`a\u030A` -> `å` -> `{\aa}`, `o\u0308` -> `ö` -> `{\"o}`).
  let segments: TextSegment[] = [{ kind: "raw", text: input.normalize("NFC") }];

  // Pass 1: Extract chemical reaction equations & standalone chemical formulas into `\ce{...}`
  if (convertChemicalFormulas) {
    segments = segments.flatMap((seg) =>
      seg.kind === "raw" ? splitReactionChains(seg.text) : [seg],
    );
    segments = segments.flatMap((seg) =>
      seg.kind === "raw" ? splitStandaloneChemFormulas(seg.text) : [seg],
    );
  }

  // Pass 2: Extract non-chemical Unicode superscripts/subscripts (`10⁻³` -> `10$^{-3}$`, `S₁` -> `S$_1$`, `ΔG‡`)
  segments = segments.flatMap((seg) =>
    seg.kind === "raw" ? splitNonChemScripts(seg.text) : [seg],
  );

  // Pass 3: Convert diacritics, Greek/math symbols, dashes/quotes, and escaped ASCII specials
  return segments
    .map((seg) =>
      seg.kind === "latex"
        ? seg.text
        : convertRawTextCharacters(seg.text, {
            diacriticStyle,
            escapeSpecialChars,
            protectAcronyms,
          }),
    )
    .join("");
}
