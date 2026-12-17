/**
 * Exact Rational Nullspace Chemical & Acidic/Basic Redox Equation Balancer
 *
 * Pure-TypeScript deterministic algebraic stoichiometry and redox analysis engine:
 * 1. Parses arbitrary neutral, ionic, coordination-complex, and hydrated chemical
 *    formulas (`MnO4-`, `Cr2O7^2-`, `[Fe(CN)6]3-`, `CuSO4·5H2O`, `C7H8`, `e-`)
 *    into exact element counts, ionic charges, and rational oxidation states.
 * 2. Builds the exact integer `(elements + charge) x (reactants + products)`
 *    stoichiometry conservation matrix `A`.
 * 3. Computes an exact integer basis for `ker(A)` via GCD-normalized fraction-free
 *    Gauss-Jordan elimination over arbitrary-precision `bigint` (zero floating-point
 *    drift and zero 53-bit integer overflow even on high-coefficient complexes).
 * 4. Supports `as_written` as well as automated `"acidic"` (`H+` / `H2O`) and
 *    `"basic"` (`OH-` / `H2O`) aqueous redox medium completion.
 * 5. Identifies oxidizing agents, reducing agents, disproportionation,
 *    comproportionation, and exact total electrons transferred via 1D monotone
 *    non-crossing rational oxidation-state transport.
 */

export type ReactionMedium = "as_written" | "acidic" | "basic";

export interface ParsedChemicalSpecies {
  readonly raw: string;
  readonly formula: string;
  readonly phase?: string;
  readonly elements: Readonly<Record<string, number>>;
  readonly charge: number;
  readonly isElectron: boolean;
  readonly oxidationStates: Readonly<Record<string, number>>;
  readonly exactOxidationStates: Readonly<Record<string, string>>;
}

export interface StoichiometryMatrix {
  readonly rowLabels: readonly string[];
  readonly columnLabels: readonly string[];
  readonly reactantCount: number;
  readonly productCount: number;
  readonly matrix: readonly (readonly number[])[];
  readonly rank: number;
  readonly nullity: number;
  readonly nullspaceBasis: readonly (readonly number[])[];
}

export interface NullspaceDecomposition {
  readonly rank: number;
  readonly nullity: number;
  readonly pivotColumns: readonly number[];
  readonly freeColumns: readonly number[];
  readonly basis: readonly (readonly number[])[];
}

export interface BalancedSpeciesEntry {
  readonly formula: string;
  readonly coefficient: number;
  readonly side: "reactant" | "product";
  readonly charge: number;
  readonly elements: Readonly<Record<string, number>>;
  readonly oxidationStates: Readonly<Record<string, number>>;
  readonly exactOxidationStates: Readonly<Record<string, string>>;
  readonly autoCompletedByMedium: boolean;
}

export interface ElementBalanceAudit {
  readonly reactantTotal: number;
  readonly productTotal: number;
  readonly balanced: boolean;
}

export interface RedoxElementTransfer {
  readonly element: string;
  readonly fromSpecies: string;
  readonly toSpecies: string;
  readonly fromOxidationState: number;
  readonly toOxidationState: number;
  readonly fromOxidationStateExact: string;
  readonly toOxidationStateExact: string;
  readonly atomsTransferred: number;
  readonly electronsTransferred: number;
  readonly signedElectronChange: number;
  readonly process: "oxidation" | "reduction";
}

export interface RedoxAgentInfo {
  readonly formula: string;
  readonly coefficient: number;
  readonly role: "oxidizing_agent" | "reducing_agent";
  readonly elementsChanged: readonly string[];
  readonly electronsTransferred: number;
}

export interface BalanceEquationInput {
  readonly equation?: string;
  readonly reactants?: readonly string[];
  readonly products?: readonly string[];
  readonly medium?: ReactionMedium;
}

export interface BalanceEquationOptions {
  readonly medium?: ReactionMedium;
}

export interface BalancedRedoxEquationResult {
  readonly balancedEquation: string;
  readonly medium: ReactionMedium;
  readonly reactants: readonly BalancedSpeciesEntry[];
  readonly products: readonly BalancedSpeciesEntry[];
  readonly reactantCoefficients: readonly number[];
  readonly productCoefficients: readonly number[];
  readonly allCoefficients: readonly number[];
  readonly stoichiometryMatrix: StoichiometryMatrix;
  readonly elementBalanceCheck: Readonly<Record<string, ElementBalanceAudit>>;
  readonly netReactantCharge: number;
  readonly netProductCharge: number;
  readonly isChargeBalanced: boolean;
  readonly isRedox: boolean;
  readonly isHalfReaction: boolean;
  readonly isDisproportionation: boolean;
  readonly isComproportionation: boolean;
  readonly electronsTransferred: number;
  readonly oxidizingAgents: readonly string[];
  readonly reducingAgents: readonly string[];
  readonly agentDetails: readonly RedoxAgentInfo[];
  readonly redoxTransfers: readonly RedoxElementTransfer[];
}

// ============================================================================
// Periodic Table Validation & Chemical Constants
// ============================================================================

const IUPAC_ELEMENTS = new Set<string>([
  "H", "D", "T", "He",
  "Li", "Be", "B", "C", "N", "O", "F", "Ne",
  "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar",
  "K", "Ca", "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn",
  "Ga", "Ge", "As", "Se", "Br", "Kr",
  "Rb", "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd",
  "In", "Sn", "Sb", "Te", "I", "Xe",
  "Cs", "Ba", "La", "Ce", "Pr", "Nd", "Pm", "Sm", "Eu", "Gd", "Tb", "Dy",
  "Ho", "Er", "Tm", "Yb", "Lu",
  "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg", "Tl", "Pb", "Bi",
  "Po", "At", "Rn",
  "Fr", "Ra", "Ac", "Th", "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf",
  "Es", "Fm", "Md", "No", "Lr",
  "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds", "Rg", "Cn", "Nh", "Fl", "Mc",
  "Lv", "Ts", "Og",
]);

const GROUP1_ALKALI_METALS = new Set<string>(["Li", "Na", "K", "Rb", "Cs", "Fr"]);
const GROUP2_ALKALINE_EARTH_METALS = new Set<string>(["Be", "Mg", "Ca", "Sr", "Ba", "Ra"]);
const FIXED_PLUS2_METALS = new Set<string>(["Be", "Mg", "Ca", "Sr", "Ba", "Ra", "Zn", "Cd"]);
const FIXED_PLUS3_METALS = new Set<string>(["Al", "Ga", "Sc", "Y", "La"]);
const HALOGENS = new Set<string>(["F", "Cl", "Br", "I", "At"]);
const ELECTROPOSITIVE_HYDRIDE_PARTNERS = new Set<string>([
  "Li", "Na", "K", "Rb", "Cs", "Fr",
  "Be", "Mg", "Ca", "Sr", "Ba", "Ra",
  "Al", "B", "Zn",
]);

const SUBSCRIPT_MAP: Readonly<Record<string, string>> = {
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4",
  "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9",
};

const SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
  "⁺": "+", "⁻": "-",
};

// ============================================================================
// Exact Rational & BigInt GCD / LCM Arithmetic
// ============================================================================

interface Rational {
  readonly num: bigint;
  readonly den: bigint; // strictly > 0n, gcd(|num|, den) === 1n
}

function absBigInt(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = absBigInt(a);
  let y = absBigInt(b);
  while (y !== 0n) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x;
}

function lcmBigInt(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) {
    return 0n;
  }
  return absBigInt((a / gcdBigInt(a, b)) * b);
}

function gcdBigIntArray(values: readonly bigint[]): bigint {
  let g = 0n;
  for (const v of values) {
    g = gcdBigInt(g, v);
    if (g === 1n) {
      return 1n;
    }
  }
  return g;
}

function makeRational(num: bigint, den = 1n): Rational {
  if (den === 0n) {
    throw new RangeError("Rational denominator cannot be zero.");
  }
  if (num === 0n) {
    return { num: 0n, den: 1n };
  }
  const sign = den < 0n ? -1n : 1n;
  const n = num * sign;
  const d = den * sign;
  const g = gcdBigInt(n, d);
  return { num: n / g, den: d / g };
}

function addRational(a: Rational, b: Rational): Rational {
  return makeRational(a.num * b.den + b.num * a.den, a.den * b.den);
}

function subRational(a: Rational, b: Rational): Rational {
  return makeRational(a.num * b.den - b.num * a.den, a.den * b.den);
}

function mulRationalInt(a: Rational, k: bigint): Rational {
  return makeRational(a.num * k, a.den);
}

function compareRational(a: Rational, b: Rational): number {
  const diff = a.num * b.den - b.num * a.den;
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
}

function rationalToNumber(r: Rational): number {
  const val = Number(r.num) / Number(r.den);
  return Object.is(val, -0) ? 0 : val;
}

function formatExactRational(r: Rational): string {
  if (r.num === 0n) {
    return "0";
  }
  const prefix = r.num > 0n ? "+" : "";
  if (r.den === 1n) {
    return `${prefix}${r.num.toString()}`;
  }
  return `${prefix}${r.num.toString()}/${r.den.toString()}`;
}

// ============================================================================
// Formula AST & Ionic Charge Parser
// ============================================================================

interface FormulaAstAtom {
  readonly kind: "atom";
  readonly symbol: string;
  readonly count: number;
}

interface FormulaAstGroup {
  readonly kind: "group";
  readonly bracket: "(" | "[" | "{";
  readonly children: readonly FormulaAstNode[];
  readonly count: number;
}

type FormulaAstNode = FormulaAstAtom | FormulaAstGroup;

function normalizeFormulaCharacters(raw: string): string {
  let out = "";
  for (const ch of raw) {
    if (ch in SUBSCRIPT_MAP) {
      out += SUBSCRIPT_MAP[ch];
    } else if (ch === "\u2212" || ch === "\u2013") {
      out += "-";
    } else {
      out += ch;
    }
  }
  // Convert trailing Unicode superscript sequence (e.g. Cr2O7²⁻ -> Cr2O7^2-)
  const supMatch = /^(.*?)([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)(\s*\((?:aq|s|l|g|cr)\)\s*)?$/i.exec(out);
  if (supMatch) {
    const [, head, supSeq, tailPhase] = supMatch;
    let asciiSup = "";
    for (const ch of supSeq) {
      asciiSup += SUPERSCRIPT_MAP[ch] ?? ch;
    }
    if (/[+-]/.test(asciiSup)) {
      out = `${head}^${asciiSup}${tailPhase ?? ""}`;
    }
  }
  return out.trim();
}

function parseExplicitChargeToken(token: string, rawFormula: string): number {
  if (/^\++$/.test(token)) {
    return token.length;
  }
  if (/^-+$/.test(token)) {
    return -token.length;
  }
  const mTrailing = /^(\d+)([+-])$/.exec(token);
  if (mTrailing) {
    const mag = Number(mTrailing[1]);
    return mTrailing[2] === "+" ? mag : -mag;
  }
  const mLeading = /^([+-])(\d+)$/.exec(token);
  if (mLeading) {
    const mag = Number(mLeading[2]);
    return mLeading[1] === "+" ? mag : -mag;
  }
  if (token === "0") {
    return 0;
  }
  throw new Error(`Invalid ionic charge annotation "${token}" in formula "${rawFormula}".`);
}

function countCarbonsRough(formulaPrefix: string): number {
  let total = 0;
  const re = /C(?![a-z])(\d*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(formulaPrefix)) !== null) {
    total += m[1] ? Number(m[1]) : 1;
  }
  return total;
}

function extractChargeAndBody(
  cleaned: string,
  rawFormula: string,
): { readonly formulaBody: string; readonly charge: number } {
  // 1. Explicit caret charge: Cr2O7^2-, Cr2O7^{2-}, Cr2O7^-2, MnO4^-, Fe^3+
  const caretIdx = cleaned.lastIndexOf("^");
  if (caretIdx > 0) {
    const bodyPart = cleaned.slice(0, caretIdx).trim();
    let chargePart = cleaned.slice(caretIdx + 1).trim();
    if (chargePart.startsWith("{") && chargePart.endsWith("}")) {
      chargePart = chargePart.slice(1, -1).trim();
    }
    if (bodyPart.length === 0 || chargePart.length === 0) {
      throw new Error(`Malformed caret charge in formula "${rawFormula}".`);
    }
    return {
      formulaBody: bodyPart,
      charge: parseExplicitChargeToken(chargePart, rawFormula),
    };
  }

  // 2. Explicit trailing parenthesized charge: SO4(2-), Fe(3+), MnO4(-)
  const parenChargeMatch = /^(.+)\((\d*[+-]|[+-]\d+|[+-]{2,})\)$/.exec(cleaned);
  if (parenChargeMatch) {
    return {
      formulaBody: parenChargeMatch[1].trim(),
      charge: parseExplicitChargeToken(parenChargeMatch[2], rawFormula),
    };
  }

  // 3. Repeated trailing signs: Ca++, Fe+++, SO4--
  const multiSignMatch = /^(.+[A-Za-z0-9)\]}])(\+{2,}|-{2,})$/.exec(cleaned);
  if (multiSignMatch) {
    const signs = multiSignMatch[2];
    const sign = signs[0] === "+" ? 1 : -1;
    return {
      formulaBody: multiSignMatch[1],
      charge: sign * signs.length,
    };
  }

  // 4. Plain trailing [digits][+-]: MnO4-, Fe2+, [Fe(CN)6]3-, Cr2O72-, SO42-, I3-, H+
  if (cleaned.endsWith("+") || cleaned.endsWith("-")) {
    const sign = cleaned.endsWith("+") ? 1 : -1;
    const withoutSign = cleaned.slice(0, -1);
    if (withoutSign.length === 0) {
      throw new Error(`Invalid bare sign formula "${rawFormula}".`);
    }
    const digitSplit = /^(.*?)(\d*)$/.exec(withoutSign);
    const prefix = digitSplit ? digitSplit[1] : withoutSign;
    const digits = digitSplit ? digitSplit[2] : "";

    if (prefix.length === 0) {
      throw new Error(`Invalid formula "${rawFormula}".`);
    }

    if (digits.length === 0) {
      return { formulaBody: prefix, charge: sign };
    }

    // After closing square bracket e.g. [Fe(CN)6]3-, [Cu(NH3)4]2+
    if (prefix.endsWith("]")) {
      const mag = Number(digits);
      if (!Number.isSafeInteger(mag) || mag <= 0) {
        throw new Error(`Invalid complex ion charge in "${rawFormula}".`);
      }
      return { formulaBody: prefix, charge: sign * mag };
    }

    // Single element symbol prefix: Fe2+, Fe3+, Mn2+, S2-, I3-, Hg22+
    if (/^[A-Z][a-z]?$/.test(prefix)) {
      if (digits.length >= 2) {
        const subPart = digits.slice(0, -1);
        const chargeDigit = Number(digits.slice(-1));
        if (chargeDigit >= 1) {
          return { formulaBody: `${prefix}${subPart}`, charge: sign * chargeDigit };
        }
      }
      const d = Number(digits);
      if (sign === -1 && HALOGENS.has(prefix) && d > 1) {
        // Polyhalide anions such as I3-, Br3-, I5- have atom count d and charge -1
        return { formulaBody: `${prefix}${digits}`, charge: -1 };
      }
      return { formulaBody: prefix, charge: sign * d };
    }

    // Polyatomic prefix: MnO4-, NH4+, VO2+, SO42-, Cr2O72-, PO43-, Fe(CN)63-, C12H21O11-
    if (digits.length === 1) {
      return { formulaBody: `${prefix}${digits}`, charge: sign };
    }

    const subDigits = digits.slice(0, -1);
    const lastDigit = Number(digits.slice(-1));
    const trailingElMatch = /([A-Z][a-z]?)$/.exec(prefix);
    const trailingEl = trailingElMatch ? trailingElMatch[1] : "";
    const isMacroOrganicSubscript =
      countCarbonsRough(prefix) >= 8 &&
      (trailingEl === "H" || trailingEl === "C" || trailingEl === "F");

    if (
      lastDigit >= 2 &&
      subDigits !== "1" &&
      (prefix.endsWith(")") || !isMacroOrganicSubscript)
    ) {
      return { formulaBody: `${prefix}${subDigits}`, charge: sign * lastDigit };
    }

    return { formulaBody: `${prefix}${digits}`, charge: sign };
  }

  return { formulaBody: cleaned, charge: 0 };
}

const CLOSING_BRACKET_FOR: Readonly<Record<"(" | "[" | "{", string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
};

function parseFormulaSegmentAst(segment: string, rawFormula: string): readonly FormulaAstNode[] {
  let pos = 0;

  function readPositiveInt(): number {
    const start = pos;
    while (pos < segment.length && segment[pos] >= "0" && segment[pos] <= "9") {
      pos++;
    }
    if (pos === start) {
      return 1;
    }
    const text = segment.slice(start, pos);
    const value = Number(text);
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(
        `Invalid non-positive stoichiometric subscript "${text}" in formula "${rawFormula}".`,
      );
    }
    return value;
  }

  function parseSeq(expectedClosing?: string): FormulaAstNode[] {
    const nodes: FormulaAstNode[] = [];
    while (pos < segment.length) {
      const ch = segment[pos];
      if (ch === ")" || ch === "]" || ch === "}") {
        if (ch === expectedClosing) {
          return nodes;
        }
        throw new Error(`Unmatched closing bracket "${ch}" in formula "${rawFormula}".`);
      }

      if (ch === "(" || ch === "[" || ch === "{") {
        const openBracket = ch;
        const closeBracket = CLOSING_BRACKET_FOR[openBracket];
        pos++;
        const children = parseSeq(closeBracket);
        if (pos >= segment.length || segment[pos] !== closeBracket) {
          throw new Error(
            `Unclosed bracket "${openBracket}" in formula "${rawFormula}".`,
          );
        }
        pos++; // consume closeBracket
        if (children.length === 0) {
          throw new Error(`Empty bracket group "${openBracket}${closeBracket}" in "${rawFormula}".`);
        }
        const count = readPositiveInt();
        nodes.push({
          kind: "group",
          bracket: openBracket,
          children,
          count,
        });
        continue;
      }

      if (ch >= "A" && ch <= "Z") {
        let symbol = ch;
        pos++;
        if (pos < segment.length && segment[pos] >= "a" && segment[pos] <= "z") {
          symbol += segment[pos];
          pos++;
        }
        if (!IUPAC_ELEMENTS.has(symbol)) {
          throw new Error(
            `Unknown chemical element symbol "${symbol}" in formula "${rawFormula}".`,
          );
        }
        const count = readPositiveInt();
        nodes.push({ kind: "atom", symbol, count });
        continue;
      }

      throw new Error(
        `Unexpected character "${ch}" at position ${pos} in formula "${rawFormula}".`,
      );
    }

    if (expectedClosing !== undefined) {
      throw new Error(
        `Missing closing bracket "${expectedClosing}" in formula "${rawFormula}".`,
      );
    }
    return nodes;
  }

  const parsed = parseSeq(undefined);
  if (parsed.length === 0) {
    throw new Error(`Formula segment "${segment}" in "${rawFormula}" contains no elements.`);
  }
  return parsed;
}

function accumulateAstCounts(
  nodes: readonly FormulaAstNode[],
  multiplier: number,
  target: Record<string, number>,
): void {
  for (const node of nodes) {
    if (node.kind === "atom") {
      target[node.symbol] = (target[node.symbol] ?? 0) + node.count * multiplier;
    } else {
      accumulateAstCounts(node.children, multiplier * node.count, target);
    }
  }
}

function splitHydrateSegments(formulaBody: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < formulaBody.length; i++) {
    const ch = formulaBody[i];
    if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && (ch === "\u00B7" || ch === "\u2022" || ch === ".")) {
      segments.push(formulaBody.slice(start, i).trim());
      start = i + 1;
    }
  }
  segments.push(formulaBody.slice(start).trim());
  return segments;
}

// ============================================================================
// Exact Rational Oxidation-State Solver (IUPAC + Polyatomic Ligand AST Rules)
// ============================================================================

interface KnownGroupSignature {
  readonly charge: number;
  readonly elements: Readonly<Record<string, number>>;
  readonly oxidationStates: Readonly<Record<string, Rational>>;
}

function rat(n: number, d = 1): Rational {
  return makeRational(BigInt(n), BigInt(d));
}

const KNOWN_POLYATOMIC_GROUPS: readonly KnownGroupSignature[] = [
  { charge: -1, elements: { O: 1, H: 1 }, oxidationStates: { O: rat(-2), H: rat(1) } }, // OH-
  { charge: -1, elements: { C: 1, N: 1 }, oxidationStates: { C: rat(2), N: rat(-3) } }, // CN-
  { charge: -1, elements: { S: 1, C: 1, N: 1 }, oxidationStates: { S: rat(-2), C: rat(4), N: rat(-3) } }, // SCN-
  { charge: -1, elements: { O: 1, C: 1, N: 1 }, oxidationStates: { O: rat(-2), C: rat(4), N: rat(-3) } }, // OCN-
  { charge: 0, elements: { N: 1, H: 3 }, oxidationStates: { N: rat(-3), H: rat(1) } }, // NH3
  { charge: 1, elements: { N: 1, H: 4 }, oxidationStates: { N: rat(-3), H: rat(1) } }, // NH4+
  { charge: 0, elements: { H: 2, O: 1 }, oxidationStates: { H: rat(1), O: rat(-2) } }, // H2O
  { charge: 0, elements: { C: 1, O: 1 }, oxidationStates: { C: rat(2), O: rat(-2) } }, // CO carbonyl
  { charge: 0, elements: { N: 2, H: 4, C: 1, O: 1 }, oxidationStates: { N: rat(-3), H: rat(1), C: rat(4), O: rat(-2) } }, // urea
  { charge: -2, elements: { S: 1, O: 4 }, oxidationStates: { S: rat(6), O: rat(-2) } }, // SO4^2-
  { charge: -1, elements: { H: 1, S: 1, O: 4 }, oxidationStates: { H: rat(1), S: rat(6), O: rat(-2) } }, // HSO4-
  { charge: -2, elements: { S: 1, O: 3 }, oxidationStates: { S: rat(4), O: rat(-2) } }, // SO3^2-
  { charge: -1, elements: { H: 1, S: 1, O: 3 }, oxidationStates: { H: rat(1), S: rat(4), O: rat(-2) } }, // HSO3-
  { charge: -2, elements: { S: 2, O: 3 }, oxidationStates: { S: rat(2), O: rat(-2) } }, // S2O3^2-
  { charge: -2, elements: { S: 2, O: 8 }, oxidationStates: { S: rat(6), O: rat(-7, 4) } }, // S2O8^2-
  { charge: -1, elements: { N: 1, O: 3 }, oxidationStates: { N: rat(5), O: rat(-2) } }, // NO3-
  { charge: -1, elements: { N: 1, O: 2 }, oxidationStates: { N: rat(3), O: rat(-2) } }, // NO2-
  { charge: -2, elements: { C: 1, O: 3 }, oxidationStates: { C: rat(4), O: rat(-2) } }, // CO3^2-
  { charge: -1, elements: { H: 1, C: 1, O: 3 }, oxidationStates: { H: rat(1), C: rat(4), O: rat(-2) } }, // HCO3-
  { charge: -2, elements: { C: 2, O: 4 }, oxidationStates: { C: rat(3), O: rat(-2) } }, // C2O4^2-
  { charge: -1, elements: { C: 2, H: 3, O: 2 }, oxidationStates: { C: rat(0), H: rat(1), O: rat(-2) } }, // OAc-
  { charge: -3, elements: { P: 1, O: 4 }, oxidationStates: { P: rat(5), O: rat(-2) } }, // PO4^3-
  { charge: -2, elements: { H: 1, P: 1, O: 4 }, oxidationStates: { H: rat(1), P: rat(5), O: rat(-2) } }, // HPO4^2-
  { charge: -1, elements: { H: 2, P: 1, O: 4 }, oxidationStates: { H: rat(1), P: rat(5), O: rat(-2) } }, // H2PO4-
  { charge: -1, elements: { Cl: 1, O: 4 }, oxidationStates: { Cl: rat(7), O: rat(-2) } }, // ClO4-
  { charge: -1, elements: { Cl: 1, O: 3 }, oxidationStates: { Cl: rat(5), O: rat(-2) } }, // ClO3-
  { charge: -1, elements: { Cl: 1, O: 2 }, oxidationStates: { Cl: rat(3), O: rat(-2) } }, // ClO2-
  { charge: -1, elements: { Cl: 1, O: 1 }, oxidationStates: { Cl: rat(1), O: rat(-2) } }, // ClO-
  { charge: -2, elements: { Cr: 1, O: 4 }, oxidationStates: { Cr: rat(6), O: rat(-2) } }, // CrO4^2-
  { charge: -2, elements: { Cr: 2, O: 7 }, oxidationStates: { Cr: rat(6), O: rat(-2) } }, // Cr2O7^2-
  { charge: -1, elements: { Mn: 1, O: 4 }, oxidationStates: { Mn: rat(7), O: rat(-2) } }, // MnO4-
];

function sameElementMap(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const k of keysA) {
    if (a[k] !== b[k]) {
      return false;
    }
  }
  return true;
}

function matchKnownPolyatomicGroup(
  counts: Readonly<Record<string, number>>,
): KnownGroupSignature | undefined {
  for (const sig of KNOWN_POLYATOMIC_GROUPS) {
    if (sameElementMap(counts, sig.elements)) {
      return sig;
    }
  }
  return undefined;
}

function solveCoreOxidationStates(
  elements: Readonly<Record<string, number>>,
  charge: number,
): Record<string, Rational> {
  const symbols = Object.keys(elements);
  const result: Record<string, Rational> = {};

  if (symbols.length === 0) {
    return result;
  }

  // 1. Single-element species (neutral elements, monatomic ions, homonuclear polyatomic ions)
  if (symbols.length === 1) {
    const el = symbols[0];
    result[el] = rat(charge, elements[el]);
    return result;
  }

  // 2. Special binary / ternary peroxides, superoxides, oxygen fluorides,persulfates, pyrite, hydrides
  if (symbols.length === 2) {
    // OF2, O2F2
    if (elements.O !== undefined && elements.F !== undefined && charge === 0) {
      result.F = rat(-1);
      result.O = rat(elements.F, elements.O);
      return result;
    }
    // H2O2, Na2O2, K2O2, Li2O2 (M2O2 neutral peroxides) and HO2-
    if (elements.O === 2) {
      const other = symbols.find((s) => s !== "O")!;
      if (
        charge === 0 &&
        elements[other] === 2 &&
        (other === "H" || GROUP1_ALKALI_METALS.has(other))
      ) {
        result[other] = rat(1);
        result.O = rat(-1);
        return result;
      }
      if (charge === -1 && other === "H" && elements.H === 1) {
        result.H = rat(1);
        result.O = rat(-1);
        return result;
      }
      // Group 2 peroxides: BaO2, CaO2, MgO2, SrO2
      if (
        charge === 0 &&
        elements[other] === 1 &&
        GROUP2_ALKALINE_EARTH_METALS.has(other)
      ) {
        result[other] = rat(2);
        result.O = rat(-1);
        return result;
      }
      // Alkali superoxides: KO2, NaO2, RbO2, CsO2
      if (
        charge === 0 &&
        elements[other] === 1 &&
        GROUP1_ALKALI_METALS.has(other)
      ) {
        result[other] = rat(1);
        result.O = rat(-1, 2);
        return result;
      }
    }
    // Peroxydisulfate ion S2O8^2- (S is at max +6, two peroxide oxygens at -1 & six at -2 -> avg -7/4)
    if (elements.S === 2 && elements.O === 8 && charge === -2) {
      result.S = rat(6);
      result.O = rat(-7, 4);
      return result;
    }
    // Pyrite FeS2
    if (elements.Fe === 1 && elements.S === 2 && charge === 0) {
      result.Fe = rat(2);
      result.S = rat(-1);
      return result;
    }
    // Binary metal hydrides: NaH, LiH, CaH2, AlH3, BH4-
    if (elements.H !== undefined) {
      const other = symbols.find((s) => s !== "H")!;
      if (ELECTROPOSITIVE_HYDRIDE_PARTNERS.has(other)) {
        result.H = rat(-1);
        result[other] = rat(charge + elements.H, elements[other]);
        return result;
      }
    }
  }

  // Complex hydrides & persulfate salts: LiAlH4, NaBH4, K2S2O8, H2S2O8, H2SO5
  if (
    symbols.length === 3 &&
    charge === 0 &&
    elements.H === 4 &&
    (elements.Al === 1 || elements.B === 1)
  ) {
    const alkali = symbols.find((s) => GROUP1_ALKALI_METALS.has(s));
    if (alkali && elements[alkali] === 1) {
      result[alkali] = rat(1);
      result[elements.Al === 1 ? "Al" : "B"] = rat(3);
      result.H = rat(-1);
      return result;
    }
  }
  if (
    symbols.length === 3 &&
    charge === 0 &&
    elements.S === 2 &&
    elements.O === 8
  ) {
    const cation = symbols.find((s) => s !== "S" && s !== "O")!;
    if ((cation === "H" || GROUP1_ALKALI_METALS.has(cation)) && elements[cation] === 2) {
      result[cation] = rat(1);
      result.S = rat(6);
      result.O = rat(-7, 4);
      return result;
    }
  }
  if (
    symbols.length === 3 &&
    charge === 0 &&
    elements.H === 2 &&
    elements.S === 1 &&
    elements.O === 5
  ) {
    result.H = rat(1);
    result.S = rat(6);
    result.O = rat(-8, 5);
    return result;
  }

  // 3. Unparenthesized canonical salts (e.g. MnSO4, CuSO4, AgNO3, NH4NO3, KOCN, KSCN, KCN)
  if (
    symbols.length === 3 &&
    charge === 0 &&
    elements.N === 2 &&
    elements.H === 4 &&
    elements.O === 3
  ) {
    // NH4NO3: N(-3) + N(+5) -> average +1
    result.H = rat(1);
    result.O = rat(-2);
    result.N = rat(1);
    return result;
  }

  // 4. Standard IUPAC hierarchical fixed-oxidation-state assignments
  let remainingCharge = rat(charge);
  const unassigned = new Set<string>(symbols);

  function assignFixed(el: string, osValue: Rational): void {
    if (!unassigned.has(el)) {
      return;
    }
    if (unassigned.size === 1) {
      // Last remaining element must absorb exact charge conservation
      return;
    }
    result[el] = osValue;
    remainingCharge = subRational(
      remainingCharge,
      mulRationalInt(osValue, BigInt(elements[el])),
    );
    unassigned.delete(el);
  }

  // Priority 1: Fluorine = -1
  assignFixed("F", rat(-1));
  // Priority 2: Group 1 Alkali metals = +1
  for (const el of symbols) {
    if (GROUP1_ALKALI_METALS.has(el)) {
      assignFixed(el, rat(1));
    }
  }
  // Priority 3: Group 2 Alkaline earth + Zn, Cd = +2
  for (const el of symbols) {
    if (FIXED_PLUS2_METALS.has(el)) {
      assignFixed(el, rat(2));
    }
  }
  // Priority 4: Al, Ga, Sc, Y, La = +3; Ag = +1
  for (const el of symbols) {
    if (FIXED_PLUS3_METALS.has(el)) {
      assignFixed(el, rat(3));
    } else if (el === "Ag") {
      assignFixed(el, rat(1));
    }
  }
  // Priority 5: Hydrogen = +1
  assignFixed("H", rat(1));
  // Priority 6: Oxygen = -2
  assignFixed("O", rat(-2));

  // If still >= 2 unassigned elements, check unparenthesized oxyanion / cyanide / thiocyanate salts
  if (unassigned.size >= 2) {
    if (elements.O !== undefined) {
      // e.g. MnSO4, FeSO4, CuSO4, PbSO4, FePO4, Cu(NO3), FeCO3, PbCrO4
      if (unassigned.has("S") && elements.O === 4 * elements.S) {
        assignFixed("S", rat(6));
      } else if (unassigned.has("N") && elements.O === 3 * elements.N) {
        assignFixed("N", rat(5));
      } else if (unassigned.has("P") && elements.O === 4 * elements.P) {
        assignFixed("P", rat(5));
      } else if (unassigned.has("Cr") && elements.O === 4 * elements.Cr) {
        assignFixed("Cr", rat(6));
      } else if (
        unassigned.has("C") &&
        !unassigned.has("N") &&
        elements.O === 3 * elements.C &&
        elements.H === undefined
      ) {
        assignFixed("C", rat(4));
      }
    }

    // Halogens (Cl, Br, I) when O is absent (or in organic halo-compounds where O doesn't form oxyhalide)
    const hasOxygen = elements.O !== undefined;
    if (!hasOxygen || unassigned.has("C")) {
      for (const el of ["Cl", "Br", "I"]) {
        if (unassigned.has(el)) {
          assignFixed(el, rat(-1));
        }
      }
    }

    // Non-oxygen sulfides / selenides or organosulfur compounds
    if (!hasOxygen || unassigned.has("C")) {
      for (const el of ["S", "Se", "Te"]) {
        if (unassigned.has(el)) {
          assignFixed(el, rat(-2));
        }
      }
    }

    // Nitrogen in cyanides / organic C-H-N-(O) molecules -> -3
    if (unassigned.has("N") && unassigned.has("C")) {
      assignFixed("N", rat(-3));
    }
    if (unassigned.has("P") && unassigned.has("C")) {
      assignFixed("P", rat(-3));
    }
  }

  // Fallback electronegativity closure if still >= 2 unassigned elements (e.g. intermetallics / oxyhalide salts)
  if (unassigned.size >= 2) {
    for (const el of ["Cl", "Br", "I", "S", "Se", "N", "P", "C"]) {
      if (unassigned.has(el) && unassigned.size > 1) {
        const defaultAnionOs =
          el === "Cl" || el === "Br" || el === "I"
            ? -1
            : el === "S" || el === "Se"
              ? -2
              : el === "N" || el === "P"
                ? -3
                : -4;
        assignFixed(el, rat(defaultAnionOs));
      }
    }
  }

  if (unassigned.size === 1) {
    const lastEl = Array.from(unassigned)[0];
    const count = BigInt(elements[lastEl]);
    result[lastEl] = makeRational(remainingCharge.num, remainingCharge.den * count);
  } else if (unassigned.size > 1) {
    // Distribute remaining charge across remaining elements equally per atom so charge sum is always exact
    const remainingArr = Array.from(unassigned);
    let totalAtoms = 0n;
    for (const el of remainingArr) {
      totalAtoms += BigInt(elements[el]);
    }
    const avgOs = makeRational(remainingCharge.num, remainingCharge.den * totalAtoms);
    for (const el of remainingArr) {
      result[el] = avgOs;
    }
  }

  return result;
}

/**
 * Computes exact rational oxidation states per element by stripping recognized
 * parenthesized polyatomic ligands/oxyanions from the formula AST first
 * (e.g. `(SO4)3` in `Fe2(SO4)3`, `(CN)6` in `[Fe(CN)6]3-`, `(N2H4CO)6` in urea complexes)
 * and solving the residual core, then merging atom-weighted oxidation states.
 */
function computeSpeciesExactOxidationStates(
  astSegments: readonly { readonly multiplier: number; readonly nodes: readonly FormulaAstNode[] }[],
  totalElements: Readonly<Record<string, number>>,
  totalCharge: number,
): Record<string, Rational> {
  // Accumulate weighted sum of oxidation states (n_E * OS_E) from recognized sub-groups
  const weightedOxSum: Record<string, Rational> = {};
  const residualElements: Record<string, number> = { ...totalElements };
  let residualCharge = totalCharge;
  let strippedAnyGroup = false;

  function addWeighted(el: string, atomCount: number, os: Rational): void {
    const term = mulRationalInt(os, BigInt(atomCount));
    weightedOxSum[el] = weightedOxSum[el] ? addRational(weightedOxSum[el], term) : term;
  }

  function inspectNodes(nodes: readonly FormulaAstNode[], mult: number): void {
    for (const node of nodes) {
      if (node.kind === "group") {
        const groupCounts: Record<string, number> = {};
        accumulateAstCounts(node.children, 1, groupCounts);
        const sig = matchKnownPolyatomicGroup(groupCounts);
        if (sig) {
          const instances = mult * node.count;
          let canSubtract = true;
          for (const [el, cnt] of Object.entries(groupCounts)) {
            if ((residualElements[el] ?? 0) < cnt * instances) {
              canSubtract = false;
              break;
            }
          }
          // Only strip if at least one residual atom remains (don't strip the entire ion itself, e.g. [SO4]^2-)
          let remainingTotalAtoms = 0;
          for (const [el, cnt] of Object.entries(residualElements)) {
            remainingTotalAtoms += cnt - (groupCounts[el] ?? 0) * instances;
          }
          if (canSubtract && remainingTotalAtoms > 0) {
            strippedAnyGroup = true;
            residualCharge -= sig.charge * instances;
            for (const [el, cnt] of Object.entries(groupCounts)) {
              const removed = cnt * instances;
              residualElements[el] -= removed;
              if (residualElements[el] === 0) {
                delete residualElements[el];
              }
              addWeighted(el, removed, sig.oxidationStates[el]);
            }
            continue;
          }
        }
        // Recurse into outer brackets such as [Cr(CN)6]3
        inspectNodes(node.children, mult * node.count);
      }
    }
  }

  // Handle hydrate segments > 0 (e.g. ·5H2O) as neutral sub-molecules first
  if (astSegments.length > 1) {
    for (let idx = 1; idx < astSegments.length; idx++) {
      const seg = astSegments[idx];
      const segCounts: Record<string, number> = {};
      accumulateAstCounts(seg.nodes, 1, segCounts);
      const segOs = solveCoreOxidationStates(segCounts, 0);
      strippedAnyGroup = true;
      for (const [el, cnt] of Object.entries(segCounts)) {
        const removed = cnt * seg.multiplier;
        residualElements[el] -= removed;
        if (residualElements[el] === 0) {
          delete residualElements[el];
        }
        addWeighted(el, removed, segOs[el]);
      }
    }
    inspectNodes(astSegments[0].nodes, astSegments[0].multiplier);
  } else if (astSegments.length === 1) {
    inspectNodes(astSegments[0].nodes, astSegments[0].multiplier);
  }

  if (!strippedAnyGroup) {
    return solveCoreOxidationStates(totalElements, totalCharge);
  }

  const coreOs = solveCoreOxidationStates(residualElements, residualCharge);
  for (const [el, cnt] of Object.entries(residualElements)) {
    addWeighted(el, cnt, coreOs[el]);
  }

  const finalOs: Record<string, Rational> = {};
  for (const [el, totalCnt] of Object.entries(totalElements)) {
    const sumForEl = weightedOxSum[el] ?? rat(0);
    finalOs[el] = makeRational(sumForEl.num, sumForEl.den * BigInt(totalCnt));
  }
  return finalOs;
}

/**
 * Parses a neutral or charged chemical species formula (e.g., `"MnO4-"`, `"Fe2+"`,
 * `"Cr2O7^2-"`, `"[Fe(CN)6]3-"`, `"CuSO4·5H2O"`, `"C7H8"`, `"e-"`) into exact
 * element atom counts, net ionic charge, and exact rational oxidation states.
 */
export function parseChemicalSpeciesFormula(rawFormula: string): ParsedChemicalSpecies {
  if (typeof rawFormula !== "string" || rawFormula.trim().length === 0) {
    throw new Error("Chemical species formula must be a non-empty string.");
  }

  let working = normalizeFormulaCharacters(rawFormula);

  // Extract optional phase tag e.g. (aq), (s), (l), (g), (cr)
  let phase: string | undefined;
  const phaseMatch = /^(.*?)\s*\((aq|s|l|g|cr)\)\s*$/i.exec(working);
  if (phaseMatch && phaseMatch[1].trim().length > 0) {
    phase = `(${phaseMatch[2].toLowerCase()})`;
    working = phaseMatch[1].trim();
  }

  // Remove internal whitespace around caret if any
  working = working.replace(/\s+/g, "");

  // Explicit free electron e-, e^-, e^{1-}, e(-)
  if (/^e(?:\^?\{?1?-\}?|\(-\))$/i.test(working) && working[0] === "e") {
    return {
      raw: rawFormula,
      formula: "e-",
      ...(phase ? { phase } : {}),
      elements: {},
      charge: -1,
      isElectron: true,
      oxidationStates: {},
      exactOxidationStates: {},
    };
  }

  const { formulaBody, charge } = extractChargeAndBody(working, rawFormula);
  const rawSegments = splitHydrateSegments(formulaBody);
  if (rawSegments.some((s) => s.length === 0)) {
    throw new Error(`Empty hydrate/adduct segment in formula "${rawFormula}".`);
  }

  const elements: Record<string, number> = {};
  const astSegments: { readonly multiplier: number; readonly nodes: readonly FormulaAstNode[] }[] = [];

  for (let i = 0; i < rawSegments.length; i++) {
    let segText = rawSegments[i];
    let segMult = 1;
    const leadMatch = /^(\d+)(.+)$/.exec(segText);
    if (leadMatch) {
      if (i === 0) {
        throw new Error(
          `Unexpected leading stoichiometric multiplier "${leadMatch[1]}" in species formula "${rawFormula}".`,
        );
      }
      segMult = Number(leadMatch[1]);
      if (!Number.isSafeInteger(segMult) || segMult <= 0) {
        throw new Error(`Invalid hydrate multiplier "${leadMatch[1]}" in "${rawFormula}".`);
      }
      segText = leadMatch[2];
    }
    const nodes = parseFormulaSegmentAst(segText, rawFormula);
    astSegments.push({ multiplier: segMult, nodes });
    accumulateAstCounts(nodes, segMult, elements);
  }

  const exactRationalMap = computeSpeciesExactOxidationStates(astSegments, elements, charge);
  const oxidationStates: Record<string, number> = {};
  const exactOxidationStates: Record<string, string> = {};
  for (const el of Object.keys(elements)) {
    const r = exactRationalMap[el] ?? rat(0);
    oxidationStates[el] = rationalToNumber(r);
    exactOxidationStates[el] = formatExactRational(r);
  }

  return {
    raw: rawFormula,
    formula: working,
    ...(phase ? { phase } : {}),
    elements,
    charge,
    isElectron: false,
    oxidationStates,
    exactOxidationStates,
  };
}

// ============================================================================
// Chemical Equation String Parser (Preserving Ionic `+` and `-` Charges!)
// ============================================================================

function stripLeadingCoefficient(term: string): string {
  const trimmed = term.trim();
  // Match leading integer or fraction coefficient before whitespace or element/bracket/electron
  const spacedCoeff = /^\d+(?:\/\d+)?\s+(.+)$/.exec(trimmed);
  if (spacedCoeff) {
    return spacedCoeff[1].trim();
  }
  const tightElectronCoeff = /^\d+(e(?:\^?\{?1?-\}?|\(-\)))$/.exec(trimmed);
  if (tightElectronCoeff) {
    return tightElectronCoeff[1];
  }
  const tightFormulaCoeff = /^\d+([A-Z(\[{].*)$/.exec(trimmed);
  if (tightFormulaCoeff) {
    return tightFormulaCoeff[1];
  }
  return trimmed;
}

function splitReactionSideTerms(sideText: string, rawEquation: string): string[] {
  const trimmed = sideText.trim();
  if (trimmed.length === 0) {
    throw new Error(`Reaction equation "${rawEquation}" is missing reactants or products.`);
  }

  // First split on explicit whitespace-delimited '+' separators
  const coarseChunks = trimmed.split(/\s+\+\s+/);
  const fineTerms: string[] = [];

  for (const chunk of coarseChunks) {
    const c = chunk.trim();
    if (c.length === 0) {
      throw new Error(`Empty species term around "+" in equation "${rawEquation}".`);
    }

    // Also split any unspaced top-level '+' separators (e.g. "H2+O2", "Fe2++MnO4-", "H++OH-")
    let depth = 0;
    let segStart = 0;
    for (let i = 0; i < c.length; i++) {
      const ch = c[i];
      if (ch === "(" || ch === "[" || ch === "{") {
        depth++;
      } else if (ch === ")" || ch === "]" || ch === "}") {
        depth = Math.max(0, depth - 1);
      } else if (depth === 0 && ch === "+" && i > segStart) {
        // Don't split if preceded by '^' (e.g. Fe^+3)
        if (c[i - 1] === "^") {
          continue;
        }
        const rest = c.slice(i + 1).trimStart();
        // If rest starts a new species (digit+Element, Element, bracket, or electron 'e-')
        // and is NOT a phase tag like (aq), (s), (l), (g), (cr) or charge (2+)
        const isPhaseOrChargeParen = /^\((?:aq|s|l|g|cr|\d*[+-]|[+-]\d+)\)/i.test(rest);
        const startsNewSpecies =
          !isPhaseOrChargeParen &&
          /^(?:\d+\s*)?(?:[A-Z(\[{]|e(?:\^?\{?1?-\}?|\(-\))(?:\s|$|\+))/.test(rest);
        // If there is a '++' before a new species (e.g. Fe2++MnO4-), keep first '+' as charge and split on the last '+'
        if (startsNewSpecies && rest[0] !== "+") {
          const piece = c.slice(segStart, i).trim();
          if (piece.length > 0) {
            fineTerms.push(stripLeadingCoefficient(piece));
            segStart = i + 1;
          }
        }
      }
    }

    const tail = c.slice(segStart).trim();
    if (tail.length === 0) {
      throw new Error(`Malformed "+" separator in equation "${rawEquation}".`);
    }
    fineTerms.push(stripLeadingCoefficient(tail));
  }

  return fineTerms;
}

/**
 * Splits a chemical reaction equation string into clean reactant and product species
 * formulas, supporting `->`, `-->`, `<->`, `<=>`, `=>`, `=`, `⇌`, `⇄`, `→`, `⟶`
 * while preserving ionic `+` and `-` charges on species such as `Fe2+`, `H+`, `MnO4-`.
 */
export function parseReactionEquationString(equation: string): {
  readonly reactants: readonly string[];
  readonly products: readonly string[];
} {
  if (typeof equation !== "string" || equation.trim().length === 0) {
    throw new Error("Reaction equation string must be non-empty.");
  }

  const normalized = equation.replace(/\u2212/g, "-").trim();

  // Match reaction arrow carefully so "MnO4-->Mn2+" preserves "MnO4-" before "->"
  // while "H2 + O2 --> H2O" consumes the full "-->" arrow.
  const arrowRegex =
    /(<--+>|<->|<=>|\s--+>|->|=>|⇌|⇄|→|⟶|(?<![<=-])=(?![>=]))/;
  const match = arrowRegex.exec(normalized);
  if (!match || match.index === undefined) {
    throw new Error(
      `Reaction equation "${equation}" must contain a reaction arrow (e.g. "->", "=>", "=", "⇌").`,
    );
  }

  const lhs = normalized.slice(0, match.index).trim();
  const rhs = normalized.slice(match.index + match[0].length).trim();

  if (arrowRegex.test(rhs)) {
    throw new Error(`Reaction equation "${equation}" contains multiple reaction arrows.`);
  }

  const reactants = splitReactionSideTerms(lhs, equation);
  const products = splitReactionSideTerms(rhs, equation);

  return { reactants, products };
}

// ============================================================================
// Exact GCD-Normalized Fraction-Free Gaussian Elimination Nullspace Solver
// ============================================================================

function normalizeBigIntRowInPlace(row: bigint[]): void {
  const g = gcdBigIntArray(row);
  if (g <= 1n) {
    return;
  }
  for (let c = 0; c < row.length; c++) {
    row[c] /= g;
  }
}

function bigintToSafeNumber(value: bigint, context: string): number {
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > maxSafe || value < -maxSafe) {
    throw new RangeError(`${context} exceeds IEEE-754 safe integer range (${value.toString()}).`);
  }
  const n = Number(value);
  return Object.is(n, -0) ? 0 : n;
}

/**
 * Computes an exact GCD-normalized integer basis for the right nullspace `ker(A)`
 * (`A * v = 0`) of an arbitrary integer matrix `A` using fraction-free Gauss-Jordan
 * elimination over `bigint`.
 */
export function solveIntegerNullspace(
  matrix: readonly (readonly number[])[],
): NullspaceDecomposition {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    throw new Error("Matrix A must be a non-empty 2D integer array.");
  }
  const rowCount = matrix.length;
  const colCount = matrix[0]?.length ?? 0;
  if (colCount === 0) {
    throw new Error("Matrix A must have at least one column.");
  }

  const M: bigint[][] = matrix.map((row, rIdx) => {
    if (!Array.isArray(row) || row.length !== colCount) {
      throw new Error(`Matrix row ${rIdx} has inconsistent length.`);
    }
    const bigRow = row.map((entry, cIdx) => {
      if (typeof entry !== "number" || !Number.isInteger(entry)) {
        throw new TypeError(
          `Matrix entry A[${rIdx}][${cIdx}] must be an integer (received ${String(entry)}).`,
        );
      }
      return BigInt(entry);
    });
    normalizeBigIntRowInPlace(bigRow);
    return bigRow;
  });

  const pivotColumns: number[] = [];
  let pivotRow = 0;

  for (let col = 0; col < colCount && pivotRow < rowCount; col++) {
    // Select non-zero pivot row >= pivotRow with minimal |entry| to bound intermediate growth
    let bestRow = -1;
    let bestAbs = 0n;
    for (let r = pivotRow; r < rowCount; r++) {
      const val = absBigInt(M[r][col]);
      if (val !== 0n && (bestRow === -1 || val < bestAbs)) {
        bestRow = r;
        bestAbs = val;
      }
    }

    if (bestRow === -1) {
      continue;
    }

    if (bestRow !== pivotRow) {
      const tmp = M[pivotRow];
      M[pivotRow] = M[bestRow];
      M[bestRow] = tmp;
    }

    // Force positive pivot entry
    if (M[pivotRow][col] < 0n) {
      for (let c = col; c < colCount; c++) {
        M[pivotRow][c] = -M[pivotRow][c];
      }
    }
    normalizeBigIntRowInPlace(M[pivotRow]);
    const pivotVal = M[pivotRow][col];

    // Eliminate both above and below pivotRow (integer diagonalized RREF)
    for (let r = 0; r < rowCount; r++) {
      if (r === pivotRow || M[r][col] === 0n) {
        continue;
      }
      const targetVal = M[r][col];
      const g = gcdBigInt(pivotVal, targetVal);
      const mulRow = pivotVal / g; // strictly > 0n, preserving signs of earlier pivots!
      const mulPivot = targetVal / g;

      for (let c = 0; c < colCount; c++) {
        M[r][c] = M[r][c] * mulRow - M[pivotRow][c] * mulPivot;
      }
      normalizeBigIntRowInPlace(M[r]);
    }

    pivotColumns.push(col);
    pivotRow++;
  }

  const rank = pivotColumns.length;
  const pivotSet = new Set<number>(pivotColumns);
  const freeColumns: number[] = [];
  for (let c = 0; c < colCount; c++) {
    if (!pivotSet.has(c)) {
      freeColumns.push(c);
    }
  }
  const nullity = freeColumns.length;

  // Common multiple L of all diagonalized pivot entries d_i = M[i][pivotColumns[i]] > 0
  let pivotLcm = 1n;
  for (let i = 0; i < rank; i++) {
    pivotLcm = lcmBigInt(pivotLcm, M[i][pivotColumns[i]]);
  }

  const basis: number[][] = [];
  for (const freeCol of freeColumns) {
    const vec: bigint[] = new Array<bigint>(colCount).fill(0n);
    vec[freeCol] = pivotLcm;

    for (let i = 0; i < rank; i++) {
      const pCol = pivotColumns[i];
      const d = M[i][pCol]; // > 0n
      vec[pCol] = -M[i][freeCol] * (pivotLcm / d);
    }

    const vecGcd = gcdBigIntArray(vec);
    if (vecGcd > 1n) {
      for (let c = 0; c < colCount; c++) {
        vec[c] /= vecGcd;
      }
    }

    // Canonical sign convention: if all non-zero entries are <= 0 (or first non-zero is < 0 when mixed), orient positively
    const hasPositive = vec.some((v) => v > 0n);
    const hasNegative = vec.some((v) => v < 0n);
    if (!hasPositive && hasNegative) {
      for (let c = 0; c < colCount; c++) {
        vec[c] = -vec[c];
      }
    } else if (hasPositive && hasNegative) {
      const firstNonZero = vec.find((v) => v !== 0n) ?? 1n;
      if (firstNonZero < 0n) {
        for (let c = 0; c < colCount; c++) {
          vec[c] = -vec[c];
        }
      }
    }

    basis.push(vec.map((v) => bigintToSafeNumber(v, "Nullspace basis coefficient")));
  }

  return {
    rank,
    nullity,
    pivotColumns,
    freeColumns,
    basis,
  };
}

// ============================================================================
// Stoichiometry Matrix Construction
// ============================================================================

function toParsedSpecies(item: string | ParsedChemicalSpecies): ParsedChemicalSpecies {
  return typeof item === "string" ? parseChemicalSpeciesFormula(item) : item;
}

/**
 * Builds the element + ionic-charge stoichiometry matrix `A` (`+count` for reactants,
 * `-count` for products; final row `"charge"` with `+charge` for reactants, `-charge`
 * for products) and solves its exact integer nullspace basis.
 */
export function buildStoichiometryMatrix(
  reactants: readonly (string | ParsedChemicalSpecies)[],
  products: readonly (string | ParsedChemicalSpecies)[],
): StoichiometryMatrix {
  if (!Array.isArray(reactants) || reactants.length === 0) {
    throw new Error("Reactants list must be non-empty.");
  }
  if (!Array.isArray(products) || products.length === 0) {
    throw new Error("Products list must be non-empty.");
  }

  const parsedReactants = reactants.map(toParsedSpecies);
  const parsedProducts = products.map(toParsedSpecies);
  const allSpecies = [...parsedReactants, ...parsedProducts];

  // Collect distinct element symbols in deterministic first-appearance order
  const elementOrder: string[] = [];
  const seenElements = new Set<string>();
  for (const sp of allSpecies) {
    for (const el of Object.keys(sp.elements)) {
      if (!seenElements.has(el)) {
        seenElements.add(el);
        elementOrder.push(el);
      }
    }
  }

  const rowLabels = [...elementOrder, "charge"];
  const columnLabels = allSpecies.map((sp) => sp.formula);
  const reactantCount = parsedReactants.length;
  const productCount = parsedProducts.length;
  const totalCols = allSpecies.length;

  const matrix: number[][] = [];
  for (const el of elementOrder) {
    const row = new Array<number>(totalCols);
    for (let j = 0; j < totalCols; j++) {
      const sign = j < reactantCount ? 1 : -1;
      row[j] = sign * (allSpecies[j].elements[el] ?? 0);
    }
    matrix.push(row);
  }

  const chargeRow = new Array<number>(totalCols);
  for (let j = 0; j < totalCols; j++) {
    const sign = j < reactantCount ? 1 : -1;
    chargeRow[j] = sign * allSpecies[j].charge;
  }
  matrix.push(chargeRow);

  const decomp = solveIntegerNullspace(matrix);

  return {
    rowLabels,
    columnLabels,
    reactantCount,
    productCount,
    matrix,
    rank: decomp.rank,
    nullity: decomp.nullity,
    nullspaceBasis: decomp.basis,
  };
}

// ============================================================================
// Aqueous Acidic / Basic Medium Completion & Redox Electron-Transfer Analysis
// ============================================================================

function isCanonicalProton(sp: ParsedChemicalSpecies): boolean {
  return (
    !sp.isElectron &&
    sp.charge === 1 &&
    Object.keys(sp.elements).length === 1 &&
    sp.elements.H === 1
  );
}

function isCanonicalHydroxide(sp: ParsedChemicalSpecies): boolean {
  return (
    !sp.isElectron &&
    sp.charge === -1 &&
    Object.keys(sp.elements).length === 2 &&
    sp.elements.O === 1 &&
    sp.elements.H === 1
  );
}

function isCanonicalWater(sp: ParsedChemicalSpecies): boolean {
  return (
    !sp.isElectron &&
    sp.charge === 0 &&
    Object.keys(sp.elements).length === 2 &&
    sp.elements.H === 2 &&
    sp.elements.O === 1
  );
}

function isMediumHelperSpecies(sp: ParsedChemicalSpecies): boolean {
  return isCanonicalProton(sp) || isCanonicalHydroxide(sp) || isCanonicalWater(sp);
}

interface ResolvedReactionSystem {
  readonly reactants: readonly { readonly species: ParsedChemicalSpecies; readonly autoCompleted: boolean }[];
  readonly products: readonly { readonly species: ParsedChemicalSpecies; readonly autoCompleted: boolean }[];
  readonly coefficients: readonly number[];
  readonly matrix: StoichiometryMatrix;
}

function orientStrictlyPositiveVector(vec: readonly number[]): number[] | undefined {
  if (vec.every((v) => v > 0)) {
    return [...vec];
  }
  if (vec.every((v) => v < 0)) {
    return vec.map((v) => -v);
  }
  return undefined;
}

function resolveBalancedSystem(
  parsedReactants: readonly ParsedChemicalSpecies[],
  parsedProducts: readonly ParsedChemicalSpecies[],
  medium: ReactionMedium,
): ResolvedReactionSystem {
  // Check duplicate identical formulas on opposite sides (trivial 1:1 nullspace trap)
  const reactantFormulas = new Set(parsedReactants.map((s) => `${s.formula}|${s.charge}`));
  for (const prod of parsedProducts) {
    if (reactantFormulas.has(`${prod.formula}|${prod.charge}`)) {
      throw new Error(
        `Species "${prod.formula}" appears on both reactant and product sides; remove duplicate spectator species first.`,
      );
    }
  }
  if (reactantFormulas.size !== parsedReactants.length) {
    throw new Error("Duplicate species detected on reactant side; combine identical reactant terms.");
  }
  const productFormulas = new Set(parsedProducts.map((s) => `${s.formula}|${s.charge}`));
  if (productFormulas.size !== parsedProducts.length) {
    throw new Error("Duplicate species detected on product side; combine identical product terms.");
  }

  const initialMatrix = buildStoichiometryMatrix(parsedReactants, parsedProducts);

  const hasForbiddenOppositeIon =
    (medium === "acidic" &&
      (parsedReactants.some(isCanonicalHydroxide) || parsedProducts.some(isCanonicalHydroxide))) ||
    (medium === "basic" &&
      (parsedReactants.some(isCanonicalProton) || parsedProducts.some(isCanonicalProton)));

  if (!hasForbiddenOppositeIon && initialMatrix.nullity === 1) {
    const pos = orientStrictlyPositiveVector(initialMatrix.nullspaceBasis[0]);
    if (pos) {
      return {
        reactants: parsedReactants.map((species) => ({ species, autoCompleted: false })),
        products: parsedProducts.map((species) => ({ species, autoCompleted: false })),
        coefficients: pos,
        matrix: initialMatrix,
      };
    }
  }

  if (medium === "as_written") {
    if (initialMatrix.nullity === 0) {
      // Check missing elements for a clearer diagnostic
      const rEls = new Set(parsedReactants.flatMap((s) => Object.keys(s.elements)));
      const pEls = new Set(parsedProducts.flatMap((s) => Object.keys(s.elements)));
      const missingInProducts = Array.from(rEls).filter((e) => !pEls.has(e));
      const missingInReactants = Array.from(pEls).filter((e) => !rEls.has(e));
      if (missingInProducts.length > 0 || missingInReactants.length > 0) {
        throw new Error(
          `Cannot balance equation as written (element mismatch: missing [${[...missingInProducts, ...missingInReactants].join(", ")}]). For skeletal aqueous redox equations, pass { medium: "acidic" } or { medium: "basic" }.`,
        );
      }
      throw new Error(
        `Cannot balance equation as written (nullity = 0; no non-trivial atom + charge conservation vector exists). Try { medium: "acidic" } or { medium: "basic" } if H+/OH-/H2O were omitted.`,
      );
    }

    if (initialMatrix.nullity > 1) {
      throw new Error(
        `Underdetermined chemical equation (nullity = ${initialMatrix.nullity}): multiple linearly independent reaction pathways exist.`,
      );
    }

    const v = initialMatrix.nullspaceBasis[0];
    const zeroSpecies = initialMatrix.columnLabels.filter((_, idx) => v[idx] === 0);
    if (zeroSpecies.length > 0) {
      throw new Error(
        `Cannot balance equation with strictly positive coefficients: non-participating species [${zeroSpecies.join(", ")}] received coefficient 0.`,
      );
    }
    throw new Error(
      `Cannot balance equation with strictly positive coefficients as written: one or more species are placed on the wrong side of the reaction arrow.`,
    );
  }

  // Acidic ("H+" + "H2O") or Basic ("OH-" + "H2O") aqueous medium completion!
  const originalReactantKeys = new Set(parsedReactants.map((s) => `${s.formula}|${s.charge}`));
  const originalProductKeys = new Set(parsedProducts.map((s) => `${s.formula}|${s.charge}`));

  const coreReactants = parsedReactants.filter((s) => !isMediumHelperSpecies(s));
  const coreProducts = parsedProducts.filter((s) => !isMediumHelperSpecies(s));

  if (coreReactants.length === 0 || coreProducts.length === 0) {
    throw new Error(
      `Cannot auto-complete ${medium} medium when all reactants or all products are H+/OH-/H2O.`,
    );
  }

  const ionFormula = medium === "acidic" ? "H+" : "OH-";
  const mediumIon = parseChemicalSpeciesFormula(ionFormula);
  const mediumWater = parseChemicalSpeciesFormula("H2O");

  // Place mediumIon and mediumWater as candidate reactant columns:
  // v > 0 => stays on reactant side; v < 0 => moves to product side with |v|; v === 0 => omitted!
  const augmentedReactants = [...coreReactants, mediumIon, mediumWater];
  const augMatrix = buildStoichiometryMatrix(augmentedReactants, coreProducts);

  if (augMatrix.nullity === 0) {
    throw new Error(
      `Cannot balance skeletal equation even after ${medium} medium (${ionFormula} / H2O) completion (nullity = 0). Check element formulas and ionic charges.`,
    );
  }
  if (augMatrix.nullity > 1) {
    throw new Error(
      `Underdetermined skeletal equation in ${medium} medium (nullity = ${augMatrix.nullity}): multiple independent reaction pathways exist.`,
    );
  }

  let vec = [...augMatrix.nullspaceBasis[0]];
  // Orient vec so the first core reactant has a positive coefficient
  if (vec[0] < 0) {
    vec = vec.map((x) => -x);
  }

  const coreRCount = coreReactants.length;
  const idxIon = coreRCount;
  const idxWater = coreRCount + 1;
  const corePStart = coreRCount + 2;

  // Verify all core reactants and core products have strictly positive coefficients
  for (let i = 0; i < coreRCount; i++) {
    if (vec[i] <= 0) {
      throw new Error(
        `Cannot balance equation in ${medium} medium: reactant "${coreReactants[i].formula}" received non-positive coefficient ${vec[i]}.`,
      );
    }
  }
  for (let j = 0; j < coreProducts.length; j++) {
    if (vec[corePStart + j] <= 0) {
      throw new Error(
        `Cannot balance equation in ${medium} medium: product "${coreProducts[j].formula}" received non-positive coefficient ${vec[corePStart + j]}.`,
      );
    }
  }

  const finalReactants: { readonly species: ParsedChemicalSpecies; readonly autoCompleted: boolean }[] =
    coreReactants.map((species) => ({ species, autoCompleted: false }));
  const finalProducts: { readonly species: ParsedChemicalSpecies; readonly autoCompleted: boolean }[] =
    coreProducts.map((species) => ({ species, autoCompleted: false }));

  for (const [medSpecies, coeff] of [
    [mediumIon, vec[idxIon]],
    [mediumWater, vec[idxWater]],
  ] as const) {
    const key = `${medSpecies.formula}|${medSpecies.charge}`;
    if (coeff > 0) {
      finalReactants.push({
        species: medSpecies,
        autoCompleted: !originalReactantKeys.has(key),
      });
    } else if (coeff < 0) {
      finalProducts.push({
        species: medSpecies,
        autoCompleted: !originalProductKeys.has(key),
      });
    }
  }

  // Recompute final stoichiometry matrix on the exact resolved species list so A * v === 0 with v > 0
  const finalMatrix = buildStoichiometryMatrix(
    finalReactants.map((r) => r.species),
    finalProducts.map((p) => p.species),
  );
  const finalPos =
    finalMatrix.nullity === 1
      ? orientStrictlyPositiveVector(finalMatrix.nullspaceBasis[0])
      : undefined;

  if (!finalPos) {
    throw new Error(`Internal nullspace verification failed after ${medium} medium completion.`);
  }

  return {
    reactants: finalReactants,
    products: finalProducts,
    coefficients: finalPos,
    matrix: finalMatrix,
  };
}

interface AtomPoolBlock {
  readonly speciesFormula: string;
  readonly os: Rational;
  count: number;
}

interface RedoxAnalysisSummary {
  readonly isRedox: boolean;
  readonly isHalfReaction: boolean;
  readonly isDisproportionation: boolean;
  readonly isComproportionation: boolean;
  readonly electronsTransferred: number;
  readonly oxidizingAgents: readonly string[];
  readonly reducingAgents: readonly string[];
  readonly agentDetails: readonly RedoxAgentInfo[];
  readonly redoxTransfers: readonly RedoxElementTransfer[];
}

function parseExactRationalText(exactStr: string): Rational {
  const cleaned = exactStr.startsWith("+") ? exactStr.slice(1) : exactStr;
  const slashIdx = cleaned.indexOf("/");
  if (slashIdx === -1) {
    return makeRational(BigInt(cleaned), 1n);
  }
  return makeRational(
    BigInt(cleaned.slice(0, slashIdx)),
    BigInt(cleaned.slice(slashIdx + 1)),
  );
}

function analyzeRedoxElectronTransfers(
  reactants: readonly BalancedSpeciesEntry[],
  products: readonly BalancedSpeciesEntry[],
): RedoxAnalysisSummary {
  const isHalfReaction =
    reactants.some((r) => r.formula === "e-") || products.some((p) => p.formula === "e-");

  // Collect distinct elements
  const elements: string[] = [];
  const seen = new Set<string>();
  for (const sp of [...reactants, ...products]) {
    for (const el of Object.keys(sp.elements)) {
      if (!seen.has(el)) {
        seen.add(el);
        elements.push(el);
      }
    }
  }

  // Key transfer aggregation by (element, fromSpecies, toSpecies, fromOS, toOS)
  interface RawTransferAccum {
    readonly element: string;
    readonly fromSpecies: string;
    readonly toSpecies: string;
    readonly fromOs: Rational;
    readonly toOs: Rational;
    atoms: number;
    signedElectrons: Rational; // > 0 for oxidation (e- lost), < 0 for reduction (e- gained)
  }

  const transferMap = new Map<string, RawTransferAccum>();

  function recordTransfer(
    el: string,
    fromSp: string,
    toSp: string,
    fromOs: Rational,
    toOs: Rational,
    atoms: number,
  ): void {
    const cmp = compareRational(toOs, fromOs);
    if (cmp === 0 || atoms <= 0) {
      return;
    }
    const deltaPerAtom = subRational(toOs, fromOs);
    const deltaTotal = mulRationalInt(deltaPerAtom, BigInt(atoms));
    const key = `${el}|${fromSp}|${toSp}|${formatExactRational(fromOs)}|${formatExactRational(toOs)}`;
    const existing = transferMap.get(key);
    if (existing) {
      existing.atoms += atoms;
      existing.signedElectrons = addRational(existing.signedElectrons, deltaTotal);
    } else {
      transferMap.set(key, {
        element: el,
        fromSpecies: fromSp,
        toSpecies: toSp,
        fromOs,
        toOs,
        atoms,
        signedElectrons: deltaTotal,
      });
    }
  }

  for (const el of elements) {
    const rBlocks: AtomPoolBlock[] = [];
    for (const r of reactants) {
      const n = r.elements[el] ?? 0;
      if (n > 0) {
        rBlocks.push({
          speciesFormula: r.formula,
          os: parseExactRationalText(r.exactOxidationStates[el]),
          count: r.coefficient * n,
        });
      }
    }

    const pBlocks: AtomPoolBlock[] = [];
    for (const p of products) {
      const n = p.elements[el] ?? 0;
      if (n > 0) {
        pBlocks.push({
          speciesFormula: p.formula,
          os: parseExactRationalText(p.exactOxidationStates[el]),
          count: p.coefficient * n,
        });
      }
    }

    // Step 1: Pre-cancel identical oxidation states (spectator atoms / buffers)
    for (const rb of rBlocks) {
      if (rb.count === 0) {
        continue;
      }
      for (const pb of pBlocks) {
        if (pb.count === 0) {
          continue;
        }
        if (compareRational(rb.os, pb.os) === 0) {
          const matched = Math.min(rb.count, pb.count);
          rb.count -= matched;
          pb.count -= matched;
          if (rb.count === 0) {
            break;
          }
        }
      }
    }

    // Step 2: 1D monotone non-crossing optimal transport (ascending oxidation state)
    const remR = rBlocks
      .filter((b) => b.count > 0)
      .sort((a, b) => compareRational(a.os, b.os));
    const remP = pBlocks
      .filter((b) => b.count > 0)
      .sort((a, b) => compareRational(a.os, b.os));

    let i = 0;
    let j = 0;
    while (i < remR.length && j < remP.length) {
      const rb = remR[i];
      const pb = remP[j];
      const matched = Math.min(rb.count, pb.count);
      recordTransfer(el, rb.speciesFormula, pb.speciesFormula, rb.os, pb.os, matched);
      rb.count -= matched;
      pb.count -= matched;
      if (rb.count === 0) {
        i++;
      }
      if (pb.count === 0) {
        j++;
      }
    }
  }

  const redoxTransfers: RedoxElementTransfer[] = [];
  let totalElectronsLost = rat(0);
  let totalElectronsGained = rat(0);

  // Per-reactant oxidation / reduction electron totals
  const oxidizingMap = new Map<string, { electrons: Rational; elements: Set<string> }>();
  const reducingMap = new Map<string, { electrons: Rational; elements: Set<string> }>();
  let hasComproportionation = false;

  const productSourcesByElementAndProduct = new Map<string, Set<string>>();

  for (const item of transferMap.values()) {
    const isOxidation = item.signedElectrons.num > 0n;
    const absElectrons = isOxidation
      ? item.signedElectrons
      : makeRational(-item.signedElectrons.num, item.signedElectrons.den);

    if (isOxidation) {
      totalElectronsLost = addRational(totalElectronsLost, absElectrons);
      const entry = reducingMap.get(item.fromSpecies) ?? {
        electrons: rat(0),
        elements: new Set<string>(),
      };
      entry.electrons = addRational(entry.electrons, absElectrons);
      entry.elements.add(item.element);
      reducingMap.set(item.fromSpecies, entry);
    } else {
      totalElectronsGained = addRational(totalElectronsGained, absElectrons);
      const entry = oxidizingMap.get(item.fromSpecies) ?? {
        electrons: rat(0),
        elements: new Set<string>(),
      };
      entry.electrons = addRational(entry.electrons, absElectrons);
      entry.elements.add(item.element);
      oxidizingMap.set(item.fromSpecies, entry);
    }

    const prodKey = `${item.element}|${item.toSpecies}|${formatExactRational(item.toOs)}`;
    const procSet = productSourcesByElementAndProduct.get(prodKey) ?? new Set<string>();
    procSet.add(isOxidation ? "oxidation" : "reduction");
    productSourcesByElementAndProduct.set(prodKey, procSet);
    if (procSet.size === 2) {
      hasComproportionation = true;
    }

    redoxTransfers.push({
      element: item.element,
      fromSpecies: item.fromSpecies,
      toSpecies: item.toSpecies,
      fromOxidationState: rationalToNumber(item.fromOs),
      toOxidationState: rationalToNumber(item.toOs),
      fromOxidationStateExact: formatExactRational(item.fromOs),
      toOxidationStateExact: formatExactRational(item.toOs),
      atomsTransferred: item.atoms,
      electronsTransferred: rationalToNumber(absElectrons),
      signedElectronChange: rationalToNumber(item.signedElectrons),
      process: isOxidation ? "oxidation" : "reduction",
    });
  }

  let explicitElectronCount = 0;
  for (const sp of [...reactants, ...products]) {
    if (sp.formula === "e-") {
      explicitElectronCount += sp.coefficient;
    }
  }

  const maxHalfElectrons =
    compareRational(totalElectronsLost, totalElectronsGained) >= 0
      ? totalElectronsLost
      : totalElectronsGained;

  const electronsTransferred = isHalfReaction
    ? Math.max(explicitElectronCount, rationalToNumber(maxHalfElectrons))
    : rationalToNumber(totalElectronsLost);

  const isRedox = redoxTransfers.length > 0 || explicitElectronCount > 0;

  // Preserve reactant appearance order
  const coeffByReactant = new Map<string, number>();
  for (const r of reactants) {
    coeffByReactant.set(r.formula, r.coefficient);
  }

  const oxidizingAgents: string[] = [];
  const reducingAgents: string[] = [];
  const agentDetails: RedoxAgentInfo[] = [];

  for (const r of reactants) {
    const ox = oxidizingMap.get(r.formula);
    if (ox) {
      oxidizingAgents.push(r.formula);
      agentDetails.push({
        formula: r.formula,
        coefficient: coeffByReactant.get(r.formula) ?? r.coefficient,
        role: "oxidizing_agent",
        elementsChanged: Array.from(ox.elements),
        electronsTransferred: rationalToNumber(ox.electrons),
      });
    }
    const red = reducingMap.get(r.formula);
    if (red) {
      reducingAgents.push(r.formula);
      agentDetails.push({
        formula: r.formula,
        coefficient: coeffByReactant.get(r.formula) ?? r.coefficient,
        role: "reducing_agent",
        elementsChanged: Array.from(red.elements),
        electronsTransferred: rationalToNumber(red.electrons),
      });
    }
  }

  const oxidizingSet = new Set(oxidizingAgents);
  const isDisproportionation = reducingAgents.some((sp) => oxidizingSet.has(sp));

  return {
    isRedox,
    isHalfReaction,
    isDisproportionation,
    isComproportionation: hasComproportionation,
    electronsTransferred,
    oxidizingAgents,
    reducingAgents,
    agentDetails,
    redoxTransfers,
  };
}

function formatBalancedSide(entries: readonly BalancedSpeciesEntry[]): string {
  return entries
    .map((entry) =>
      entry.coefficient === 1 ? entry.formula : `${entry.coefficient} ${entry.formula}`,
    )
    .join(" + ");
}

/**
 * Balances an arbitrary chemical or redox equation via exact integer nullspace
 * Gaussian elimination over the `(elements + charge)` stoichiometry matrix `A`,
 * optionally auto-completing `"acidic"` (`H+` / `H2O`) or `"basic"` (`OH-` / `H2O`)
 * aqueous media, and identifies oxidizing/reducing agents and electrons transferred.
 */
export function balanceChemicalEquation(
  input: string | BalanceEquationInput,
  options?: BalanceEquationOptions,
): BalancedRedoxEquationResult {
  let rawReactants: readonly string[];
  let rawProducts: readonly string[];
  let medium: ReactionMedium = options?.medium ?? "as_written";

  if (typeof input === "string") {
    const parsedEq = parseReactionEquationString(input);
    rawReactants = parsedEq.reactants;
    rawProducts = parsedEq.products;
  } else if (input && typeof input === "object") {
    if (input.medium !== undefined) {
      medium = input.medium;
    }
    if (options?.medium !== undefined) {
      medium = options.medium;
    }
    if (typeof input.equation === "string" && input.equation.trim().length > 0) {
      const parsedEq = parseReactionEquationString(input.equation);
      rawReactants = parsedEq.reactants;
      rawProducts = parsedEq.products;
    } else if (Array.isArray(input.reactants) && Array.isArray(input.products)) {
      rawReactants = input.reactants.map((r) => stripLeadingCoefficient(String(r)));
      rawProducts = input.products.map((p) => stripLeadingCoefficient(String(p)));
    } else {
      throw new Error(
        `BalanceEquationInput requires either a non-empty "equation" string or "reactants" and "products" string arrays.`,
      );
    }
  } else {
    throw new TypeError("balanceChemicalEquation input must be an equation string or object.");
  }

  if (medium !== "as_written" && medium !== "acidic" && medium !== "basic") {
    throw new Error(`Invalid reaction medium "${String(medium)}".`);
  }

  const parsedReactants = rawReactants.map(parseChemicalSpeciesFormula);
  const parsedProducts = rawProducts.map(parseChemicalSpeciesFormula);

  const resolved = resolveBalancedSystem(parsedReactants, parsedProducts, medium);
  const rCount = resolved.reactants.length;
  const reactantCoefficients = resolved.coefficients.slice(0, rCount);
  const productCoefficients = resolved.coefficients.slice(rCount);

  const reactants: BalancedSpeciesEntry[] = resolved.reactants.map((item, idx) => ({
    formula: item.species.formula,
    coefficient: reactantCoefficients[idx],
    side: "reactant",
    charge: item.species.charge,
    elements: item.species.elements,
    oxidationStates: item.species.oxidationStates,
    exactOxidationStates: item.species.exactOxidationStates,
    autoCompletedByMedium: item.autoCompleted,
  }));

  const products: BalancedSpeciesEntry[] = resolved.products.map((item, idx) => ({
    formula: item.species.formula,
    coefficient: productCoefficients[idx],
    side: "product",
    charge: item.species.charge,
    elements: item.species.elements,
    oxidationStates: item.species.oxidationStates,
    exactOxidationStates: item.species.exactOxidationStates,
    autoCompletedByMedium: item.autoCompleted,
  }));

  // Audit exact element conservation & net ionic charge conservation
  const elementBalanceCheck: Record<string, ElementBalanceAudit> = {};
  for (const label of resolved.matrix.rowLabels) {
    if (label === "charge") {
      continue;
    }
    let rSum = 0;
    for (const r of reactants) {
      rSum += r.coefficient * (r.elements[label] ?? 0);
    }
    let pSum = 0;
    for (const p of products) {
      pSum += p.coefficient * (p.elements[label] ?? 0);
    }
    elementBalanceCheck[label] = {
      reactantTotal: rSum,
      productTotal: pSum,
      balanced: rSum === pSum,
    };
  }

  let netReactantCharge = 0;
  for (const r of reactants) {
    netReactantCharge += r.coefficient * r.charge;
  }
  let netProductCharge = 0;
  for (const p of products) {
    netProductCharge += p.coefficient * p.charge;
  }

  const redoxSummary = analyzeRedoxElectronTransfers(reactants, products);
  const balancedEquation = `${formatBalancedSide(reactants)} -> ${formatBalancedSide(products)}`;

  return {
    balancedEquation,
    medium,
    reactants,
    products,
    reactantCoefficients,
    productCoefficients,
    allCoefficients: resolved.coefficients,
    stoichiometryMatrix: resolved.matrix,
    elementBalanceCheck,
    netReactantCharge,
    netProductCharge,
    isChargeBalanced: netReactantCharge === netProductCharge,
    ...redoxSummary,
  };
}
