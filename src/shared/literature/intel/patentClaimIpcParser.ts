/**
 * Chemical Patent Claim & IPC/CPC Classification Parser.
 *
 * Pure, deterministic parser for chemical, catalytic, and electrochemical patent texts:
 * 1. Parses numbered claims and builds independent vs. dependent parent-child trees
 *    (handling single, range, list, and "any preceding claim" dependencies).
 * 2. Extracts Markush R-group / formula variable definitions ("wherein R1 is selected from..."),
 *    handling closed/open Markush phrasing, multi-variable declarations, and locant-bearing IUPAC names.
 * 3. Extracts and classifies IPC/CPC codes with specialized WIPO/CPC hierarchy rules
 *    for C07 (Organic Chemistry), B01J (Catalysis & Sorbents), and H01M (Electrochemistry, Fuel Cells & Batteries).
 */

export type ClaimType = "independent" | "dependent";

export type ClaimCategory =
  | "compound"
  | "composition"
  | "process"
  | "apparatus"
  | "other";

export type TransitionalPhrase =
  | "comprising"
  | "consisting essentially of"
  | "consisting of"
  | "none";

export type MarkushSelectionType =
  | "closed_group"
  | "open_selection"
  | "direct_assignment";

export interface MarkushGroupDefinition {
  /** Canonicalized Markush variable symbol (e.g. "R1", "R2", "Ar1", "X", "M", "n"). */
  variable: string;
  /** Claim number containing this definition, or null if parsed outside numbered claims. */
  claimNumber: number | null;
  /** Extracted chemical substituent, element, moiety, or index alternatives. */
  members: string[];
  /** True when "independently" / "each independently" qualifies the variable selection. */
  independently: boolean;
  /** Markush phrasing style ("selected from the group consisting of" vs "selected from" vs direct). */
  selectionType: MarkushSelectionType;
  /** Original matched Markush clause text. */
  rawClause: string;
}

export interface ParsedPatentClaim {
  /** Positive integer claim number (e.g. 1, 2, 3). */
  claimNumber: number;
  /** Normalized body text of the claim (without leading "1." / "Claim 1:" prefix). */
  text: string;
  /** Raw matched claim segment including number prefix. */
  rawText: string;
  /** "independent" if no valid prior claim is referenced, otherwise "dependent". */
  type: ClaimType;
  /** True if the claim depends on 2 or more prior claims. */
  isMultipleDependent: boolean;
  /** Sorted unique valid preceding claim numbers referenced by this claim. */
  parentClaimNumbers: number[];
  /** Primary parent claim number (first/lowest parent) for tree attachment, or null if independent. */
  primaryParentClaimNumber: number | null;
  /** Sorted claim numbers that directly depend on this claim. */
  childClaimNumbers: number[];
  /** Tree depth (0 for independent root claims, 1 + primary parent depth for dependent claims). */
  depth: number;
  /** Inferred statutory / chemical claim category. */
  category: ClaimCategory;
  /** Patent transitional phrase governing open vs. closed claim scope. */
  transitionalPhrase: TransitionalPhrase;
  /** Markush R-group definitions appearing within this claim. */
  markushDefinitions: MarkushGroupDefinition[];
}

export interface ClaimTreeNode {
  claimNumber: number;
  type: ClaimType;
  isMultipleDependent: boolean;
  parentClaimNumbers: number[];
  depth: number;
  category: ClaimCategory;
  text: string;
  markushDefinitions: MarkushGroupDefinition[];
  children: ClaimTreeNode[];
}

export interface ClaimDependencyEdge {
  parent: number;
  child: number;
}

export type PrimaryFocusFamily = "C07" | "B01J" | "H01M" | "OTHER";

export type IpcDomainCategory =
  | "organic_chemistry"
  | "catalysis_and_sorbents"
  | "electrochemistry_energy"
  | "inorganic_materials"
  | "polymer_chemistry"
  | "medicinal_pharma"
  | "petrochemical_refining"
  | "other";

export interface ClassifiedIpcCode {
  /** Canonical formatted IPC/CPC code (e.g. "C07D 401/12", "B01J 23/44", "H01M 4/92", or "B01J"). */
  code: string;
  /** Raw code token matched in text. */
  raw: string;
  /** Inferred classification scheme. */
  scheme: "IPC" | "CPC" | "IPC_OR_CPC";
  /** Section letter ("A".."H" or "Y"). */
  section: string;
  /** 3-character class code (e.g. "C07", "B01", "H01"). */
  classCode: string;
  /** 4-character subclass code (e.g. "C07D", "B01J", "H01M"). */
  subclass: string;
  /** Main group digits before '/', or null if subclass-only. */
  mainGroup: string | null;
  /** Subgroup digits after '/', or null if subclass-only. */
  subgroup: string | null;
  /** Core catalysis/chemistry family bucket ("C07" | "B01J" | "H01M" | "OTHER"). */
  focusFamily: PrimaryFocusFamily;
  /** High-level scientific domain classification. */
  domain: IpcDomainCategory;
  /** Official WIPO IPC / CPC subclass title. */
  subclassTitle: string;
  /** Specific main-group / subgroup technical subject matter. */
  technicalFocus: string;
  /** True when the IPC/CPC group specifically covers catalysts, catalyst preparation, or electrocatalysis. */
  isCatalysisRelated: boolean;
}

export interface PatentClaimIpcParseResult {
  claims: ParsedPatentClaim[];
  claimTrees: ClaimTreeNode[];
  dependencyEdges: ClaimDependencyEdge[];
  independentClaimNumbers: number[];
  dependentClaimNumbers: number[];
  unresolvedParentClaims: number[];
  markushDefinitions: MarkushGroupDefinition[];
  ipcClassifications: ClassifiedIpcCode[];
  subclassBreakdown: {
    C07: ClassifiedIpcCode[];
    B01J: ClassifiedIpcCode[];
    H01M: ClassifiedIpcCode[];
    OTHER: ClassifiedIpcCode[];
  };
  summary: {
    totalClaims: number;
    independentClaimCount: number;
    dependentClaimCount: number;
    multipleDependentClaimCount: number;
    maxDependencyDepth: number;
    markushVariableCount: number;
    uniqueMarkushVariables: string[];
    ipcCodeCount: number;
    catalysisRelatedIpcCount: number;
    dominantDomains: IpcDomainCategory[];
  };
}

// ---------------------------------------------------------------------------
// Unicode & Token Normalization Helpers
// ---------------------------------------------------------------------------

const SUBSCRIPT_SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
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
  "ₐ": "a",
  "ₑ": "e",
  "ₒ": "o",
  "ₓ": "x",
  "’": "'",
  "′": "'",
  "″": "''",
};

/**
 * Normalizes a Markush variable identifier such as "R₁", "R_1", "R^{2a}", "Ar₁" -> "R1", "R2a", "Ar1".
 */
export function normalizeMarkushVariableSymbol(raw: string): string {
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/[₀-₉⁰-⁹ₐₑₒₓ’′″]/g, (ch) => SUBSCRIPT_SUPERSCRIPT_MAP[ch] ?? ch);
  cleaned = cleaned.replace(/[_^]\{([A-Za-z0-9']+)\}/g, "$1");
  cleaned = cleaned.replace(/[_^]([A-Za-z0-9']+)/g, "$1");
  return cleaned;
}

const STOICHIOMETRIC_VARS = new Set(["m", "n", "p", "q", "k"]);

function isValidMarkushVariable(normalizedSymbol: string): boolean {
  if (!normalizedSymbol) return false;
  // R, R', R1, R2a, Ra, Rx, R10'
  if (/^R(?:\d+[a-z]?|[a-z])?'*$/.test(normalizedSymbol)) {
    return true;
  }
  // Indexed Markush symbols: Ar1, Het1, Cy1, L1, M1, X1, Y1, Z1, Q1, W1, A1, B1, D1, E1, G1, J1
  if (/^(?:Ar|Het|Cy|Hal|Alk|Ac|L|M|Q|W|X|Y|Z|A|B|D|E|G|J)\d+[a-z]?'*$/.test(normalizedSymbol)) {
    return true;
  }
  // Unindexed standard chemical Markush variables (uppercase sensitive!)
  if (/^(?:Ar|Het|Cy|Hal|L|M|Q|W|X|Y|Z|A|B|D|E|G|J)'*$/.test(normalizedSymbol)) {
    return true;
  }
  // Stoichiometric repeat indices (validated further against integer RHS)
  if (STOICHIOMETRIC_VARS.has(normalizedSymbol)) {
    return true;
  }
  return false;
}

function expandVariableRangeOrList(rawVarExpr: string): string[] {
  const cleaned = rawVarExpr
    .replace(/^\s*each\s+(?:of\s+)?/i, "")
    .replace(/\s+/g, " ")
    .trim();

  // Check for range like "R1 to R4" or "R1-R4" or "R1–R3"
  const rangeMatch = cleaned.match(
    /^([A-Za-z]+[₀-₉⁰-⁹0-9_^']*)\s*(?:to|through|[-–—])\s*([A-Za-z]+[₀-₉⁰-⁹0-9_^']*)$/i
  );
  if (rangeMatch) {
    const startNorm = normalizeMarkushVariableSymbol(rangeMatch[1]);
    const endNorm = normalizeMarkushVariableSymbol(rangeMatch[2]);
    const startParts = startNorm.match(/^([A-Za-z]+)(\d+)$/);
    const endParts = endNorm.match(/^([A-Za-z]+)(\d+)$/);
    if (
      startParts &&
      endParts &&
      startParts[1] === endParts[1] &&
      isValidMarkushVariable(startNorm) &&
      isValidMarkushVariable(endNorm)
    ) {
      const s = Number.parseInt(startParts[2], 10);
      const e = Number.parseInt(endParts[2], 10);
      if (e >= s && e - s <= 16) {
        const expanded: string[] = [];
        for (let i = s; i <= e; i++) {
          expanded.push(`${startParts[1]}${i}`);
        }
        return expanded;
      }
    }
  }

  // Split comma / "and" / "or" variable list: "R1, R2, and R3" or "R1 and R2"
  const parts = cleaned
    .split(/\s*(?:,\s*(?:and|or)\s+|,\s*|\s+(?:and|or)\s+)\s*/i)
    .map((p) => p.replace(/^\s*each\s+(?:of\s+)?/i, "").trim())
    .filter((p) => p.length > 0);

  if (parts.length === 0) return [];

  const normalizedVars: string[] = [];
  for (const part of parts) {
    // Handle "Ring A" -> "A"
    const ringMatch = part.match(/^ring\s+([A-Z]\d*)$/i);
    const candidate = ringMatch ? ringMatch[1].toUpperCase() : normalizeMarkushVariableSymbol(part);
    if (!isValidMarkushVariable(candidate)) {
      return [];
    }
    if (!normalizedVars.includes(candidate)) {
      normalizedVars.push(candidate);
    }
  }
  return normalizedVars;
}

// ---------------------------------------------------------------------------
// Markush R-Group Extraction
// ---------------------------------------------------------------------------

interface RawMarkushHeadMatch {
  headStart: number;
  rhsStart: number;
  variables: string[];
  independently: boolean;
  selectionType: MarkushSelectionType;
}

const NON_MARKUSH_PROSE_PREDICATE_RE =
  /^(?:disclosed|described|prepared|obtained|synthesized|measured|determined|calculated|shown|illustrated|provided|used|defined\s+above|defined\s+herein)\b/i;

/**
 * Splits a Markush substituent list into individual chemical group alternatives
 * without breaking IUPAC locant commas (e.g. "2,4-difluorophenyl", "N,N-dimethylamino",
 * "(1S,2R)-2-aminocyclohexyl") or hyphenated ring-size ranges ("5- or 6-membered heteroaryl").
 */
function splitMarkushMembers(rawRhs: string): string[] {
  let rhs = rawRhs.trim();
  // Strip trailing sentence punctuation
  rhs = rhs.replace(/[.;:]+\s*$/, "").trim();
  // Strip trailing patent provisos / salt boilerplate / transition clauses
  rhs = rhs
    .replace(
      /\s*,?\s*(?:provided\s+that|with\s+the\s+proviso\s+that|or\s+a\s+pharmaceutically\s+acceptable\s+salt|or\s+a\s+stereoisomer|or\s+a\s+tautomer|and\s+further\s+comprising|further\s+comprising)\b[\s\S]*$/i,
      ""
    )
    .trim();
  // Strip trailing "; and" or ", and" if left dangling at a clause split
  rhs = rhs.replace(/\s*[,;]?\s*\band\s*$/i, "").trim();

  if (!rhs || /^not\b/i.test(rhs)) {
    return [];
  }

  // Integer range special case: "an integer from 0 to 4" / "an integer of 1 to 3" / "an integer from 0-4"
  const intRangeMatch = rhs.match(
    /^(?:an\s+)?integer\s+(?:selected\s+)?(?:from|of|between)\s+(\d+)\s*(?:to|and|through|[-–—])\s*(\d+)$/i
  );
  if (intRangeMatch) {
    const lo = Number.parseInt(intRangeMatch[1], 10);
    const hi = Number.parseInt(intRangeMatch[2], 10);
    if (hi >= lo && hi - lo <= 12) {
      const nums: string[] = [];
      for (let k = lo; k <= hi; k++) {
        nums.push(String(k));
      }
      return nums;
    }
    return [rhs];
  }

  // Step 1: Split on top-level commas that are NOT IUPAC locant commas (e.g. "2,4-", "1,2,3-", "N,N-")
  const commaSegments: string[] = [];
  let depth = 0;
  let segStart = 0;

  for (let i = 0; i < rhs.length; i++) {
    const ch = rhs[i];
    if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      // Check if this comma is part of a chemical locant sequence like "1,2-", "2,4,6-", "N,N'-"
      const afterComma = rhs.slice(i + 1);
      const beforeComma = rhs.slice(segStart, i);
      const isLocantBefore = /(?:^|[\s(\[-])(?:(?:[0-9]+|[NOPS]'?),)*(?:[0-9]+|[NOPS]'?)$/.test(
        beforeComma
      );
      const isLocantAfter = /^(?:[0-9]+|[NOPS]'?)(?:,(?:[0-9]+|[NOPS]'?))*-[A-Za-z]/.test(
        afterComma
      );
      if (isLocantBefore && isLocantAfter) {
        continue;
      }
      commaSegments.push(rhs.slice(segStart, i).trim());
      segStart = i + 1;
    }
  }
  commaSegments.push(rhs.slice(segStart).trim());

  const finalMembers: string[] = [];

  for (let idx = 0; idx < commaSegments.length; idx++) {
    let seg = commaSegments[idx].trim();
    if (!seg) continue;

    // Strip leading conjunction on comma-delimited final item: ", and halogen" / ", or phenyl"
    if (commaSegments.length > 1 && idx > 0) {
      seg = seg.replace(/^(?:and\/or|and|or)\s+/i, "").trim();
    }

    // Determine whether this segment still contains top-level " or " / " and " alternatives
    // Protect modifiers like "optionally substituted with F or Cl" and hyphenated prefixes like "5- or 6-membered"
    const subItems = splitTopLevelConjunctions(seg, commaSegments.length > 1);
    for (const item of subItems) {
      const cleanedItem = item
        .replace(/^(?:and\/or|and|or)\s+/i, "")
        .replace(/[.,;:]$/, "")
        .trim();
      if (cleanedItem.length > 0) {
        finalMembers.push(cleanedItem);
      }
    }
  }

  return finalMembers;
}

function splitTopLevelConjunctions(segment: string, hadOuterCommas: boolean): string[] {
  // If outer commas already separated items, only split a segment if it has no "optionally substituted"
  // and contains clear binary conjunction outside parentheses (e.g. last segment "aryl or heteroaryl").
  const optSubIdx = segment.search(/\b(?:optionally\s+substituted|substituted\s+(?:with|by))\b/i);
  if (hadOuterCommas && optSubIdx !== -1) {
    return [segment];
  }

  const results: string[] = [];
  let depth = 0;
  let lastSplit = 0;
  const activeLimit = optSubIdx === -1 ? segment.length : optSubIdx;

  const conjRegex = /\s+(and\/or|or|and)\s+/gi;
  let match: RegExpExecArray | null;
  while ((match = conjRegex.exec(segment)) !== null) {
    const matchPos = match.index;
    if (matchPos >= activeLimit) {
      break;
    }

    // Recompute bracket depth at matchPos
    depth = 0;
    for (let k = 0; k < matchPos; k++) {
      const c = segment[k];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    }
    if (depth !== 0) continue;

    const leftPart = segment.slice(lastSplit, matchPos).trim();
    // Do NOT split hyphenated prefixes like "5- or 6-membered", "mono- or di-substituted", "C1- or C2-alkyl"
    if (/-$/.test(leftPart)) {
      continue;
    }
    // Do NOT split "between X and Y" or "from X to Y"
    if (/\b(?:between|both)\s+\S+$/i.test(leftPart)) {
      continue;
    }

    results.push(leftPart);
    lastSplit = matchPos + match[0].length;
  }

  results.push(segment.slice(lastSplit).trim());
  return results;
}

/**
 * Extracts Markush R-group and chemical formula variable definitions from patent text.
 */
export function extractMarkushDefinitions(
  text: string,
  claimNumber: number | null = null
): MarkushGroupDefinition[] {
  if (!text || !text.trim()) return [];

  // Tight Markush variable token (case-sensitive on chemical variable prefixes via inner pattern checks)
  const varToken =
    "(?:[Rr]ing\\s+[A-Za-z]\\d*|(?:Ar|Het|Cy|Hal|Alk|Ac|[RLMQWXYZABDEGJmnpqk])[₀-₉⁰-⁹0-9_^'′″a-z]{0,4})";
  // Allow: single var | var1 and/or/to var2 (no comma) | var1, var2[, var3...][, and/or varN] (3+ vars or comma list without ", and" on 2 vars)
  const varListPattern =
    `(?:each\\s+(?:of\\s+)?)?${varToken}` +
    `(? placeholder )`
      .replace(
        "(? placeholder )",
        `(?:` +
          `(?:\\s*,\\s*(?!and\\b|or\\b)(?:each\\s+(?:of\\s+)?)?${varToken})+(?:\\s*(?:,\\s*(?:and|or)\\s+|\\s+(?:and|or)\\s+)(?:each\\s+(?:of\\s+)?)?${varToken})?` +
          `|` +
          `\\s*(?:\\s+(?:and|or|to|through)\\s+|[-–—])\\s*(?:each\\s+(?:of\\s+)?)?${varToken}` +
          `)?`
      );

  const predicatePattern =
    "(?:" +
    "(?:,\\s*)?(?:each\\s+)?(?:independently\\s+)?(?:is|are|represents?|denotes?)\\s+" +
    "(?:each\\s+)?(?:independently\\s+)?" +
    "(?:(?:a|an)\\s+(?:[\\w-]+\\s+){0,4}?)?" +
    "(?:(?:selected|chosen)\\s+from\\s+the\\s+group\\s+consisting\\s+of|(?:selected|chosen)\\s+from|consisting\\s+of)" +
    "|" +
    "(?:,\\s*)?(?:each\\s+)?(?:independently\\s+)?(?:is|are|represents?|denotes?)\\s+(?:each\\s+)?(?:independently\\s+)?" +
    "|" +
    "\\s*=\\s*" +
    ")";

  const headRegex = new RegExp(
    `(^\\s*|[\\n;:(\\[]\\s*|\\b(?:wherein|in\\s+which|where)\\s*:?\\s+|,\\s*(?:and\\s+)?|\\band\\s+)(${varListPattern})\\s*(${predicatePattern})`,
    "gi"
  );

  const heads: RawMarkushHeadMatch[] = [];
  let inWhereinScope = false;
  let m: RegExpExecArray | null;

  while ((m = headRegex.exec(text)) !== null) {
    const boundary = m[1];
    const rawVars = m[2];
    const rawPred = m[3];

    if (/\b(?:wherein|in\s+which|where)\b/i.test(boundary)) {
      inWhereinScope = true;
    }

    const variables = expandVariableRangeOrList(rawVars);
    if (variables.length === 0) {
      // Advance by 1 char from match start so an invalid span never swallows a subsequent valid head
      headRegex.lastIndex = m.index + 1;
      continue;
    }

    // Non-R single-letter variables (e.g. A, B, X, M, n) require wherein-scope or clause delimiter (; : \n =)
    const allStartWithR = variables.every((v) => v.startsWith("R") || /^(?:Ar|Het)\d*$/.test(v));
    const hasExplicitDelimiter =
      /\b(?:wherein|in\s+which|where)\b/i.test(boundary) ||
      /[\n;:]/.test(boundary) ||
      rawPred.includes("=") ||
      /selected|chosen|consisting/i.test(rawPred);

    if (!allStartWithR && !inWhereinScope && !hasExplicitDelimiter) {
      continue;
    }

    const independently =
      /\bindependently\b/i.test(rawVars) || /\bindependently\b/i.test(rawPred);

    let selectionType: MarkushSelectionType = "direct_assignment";
    if (/group\s+consisting\s+of|\bconsisting\s+of/i.test(rawPred)) {
      selectionType = "closed_group";
    } else if (/(?:selected|chosen)\s+from/i.test(rawPred)) {
      selectionType = "open_selection";
    }

    const headStart = m.index + boundary.length;
    const rhsStart = m.index + m[0].length;

    heads.push({
      headStart,
      rhsStart,
      variables,
      independently,
      selectionType,
    });
  }

  const definitions: MarkushGroupDefinition[] = [];

  for (let i = 0; i < heads.length; i++) {
    const head = heads[i];
    const maxEnd = i + 1 < heads.length ? heads[i + 1].headStart : text.length;
    const slice = text.slice(head.rhsStart, maxEnd);

    // Truncate at first top-level semicolon, newline, or sentence-ending period
    let depth = 0;
    let endOffset = slice.length;
    for (let k = 0; k < slice.length; k++) {
      const ch = slice[k];
      if (ch === "(" || ch === "[" || ch === "{") {
        depth++;
      } else if (ch === ")" || ch === "]" || ch === "}") {
        if (depth === 0) {
          endOffset = k;
          break;
        }
        depth--;
      } else if (depth === 0) {
        if (ch === ";" || ch === "\n") {
          endOffset = k;
          break;
        }
        if (ch === "." && (k + 1 === slice.length || /\s/.test(slice[k + 1]))) {
          endOffset = k;
          break;
        }
      }
    }

    let rawRhs = slice.slice(0, endOffset).trim();
    // Trim trailing clause connectors leading into the next Markush head (e.g. ", wherein", ", and", ",")
    rawRhs = rawRhs
      .replace(/\s*,?\s*\b(?:wherein|in\s+which|where)\s*:?\s*$/i, "")
      .replace(/\s*,\s*(?:and\s*)?$/i, "")
      .trim();

    if (!rawRhs || NON_MARKUSH_PROSE_PREDICATE_RE.test(rawRhs)) {
      continue;
    }

    const members = splitMarkushMembers(rawRhs);
    if (members.length === 0) {
      continue;
    }

    // Stoichiometric lowercase variables (m, n, p, q, k) must resolve to numeric/integer values
    const isStoichOnly = head.variables.every((v) => STOICHIOMETRIC_VARS.has(v));
    if (isStoichOnly && !members.some((mem) => /\d|integer/i.test(mem))) {
      continue;
    }

    const rawClause = text
      .slice(head.headStart, head.rhsStart + endOffset)
      .replace(/\s*,?\s*\b(?:wherein|in\s+which|where)\s*:?\s*$/i, "")
      .replace(/[\s,;]+$/, "")
      .replace(/\s+/g, " ")
      .trim();

    for (const variable of head.variables) {
      definitions.push({
        variable,
        claimNumber,
        members: [...members],
        independently: head.independently,
        selectionType: head.selectionType,
        rawClause,
      });
    }
  }

  return definitions;
}

// ---------------------------------------------------------------------------
// Patent Claim Splitting, Categorization & Parent-Child Tree Construction
// ---------------------------------------------------------------------------

function inferClaimCategory(claimBody: string): ClaimCategory {
  const preamble = claimBody.slice(0, 180).toLowerCase();
  if (
    /^(?:a\s+|an\s+|the\s+|said\s+)?(?:[\w-]+\s+){0,3}?(?:method|process|use\s+of|procedure|synthetic\s+route)\b/.test(
      preamble
    ) ||
    /^use\s+of\b/.test(preamble)
  ) {
    return "process";
  }
  if (
    /^(?:a\s+|an\s+|the\s+|said\s+)?(?:[\w-]+\s+){0,3}?(?:composition|formulation|mixture|slurry|electrolyte\s+solution|ink)\b/.test(
      preamble
    )
  ) {
    return "composition";
  }
  if (
    /^(?:a\s+|an\s+|the\s+|said\s+)?(?:[\w-]+\s+){0,3}?(?:cell|battery|electrode|assembly|reactor|apparatus|device|system|stack|membrane\s+electrode)\b/.test(
      preamble
    )
  ) {
    return "apparatus";
  }
  if (
    /^(?:a\s+|an\s+|the\s+|said\s+)?(?:[\w-]+\s+){0,3}?(?:compound|complex|ligand|salt|catalyst|electrocatalyst|photocatalyst|zeolite|framework|mof|polymer|oligomer|derivative|crystal|polymorph)\b/.test(
      preamble
    )
  ) {
    return "compound";
  }
  return "other";
}

function detectTransitionalPhrase(claimBody: string): TransitionalPhrase {
  if (/\bconsisting\s+essentially\s+of\b/i.test(claimBody)) {
    return "consisting essentially of";
  }
  // Check "consisting of" NOT preceded by "group " (since "selected from the group consisting of" is Markush, not preamble transition!)
  const withoutMarkushGroup = claimBody.replace(/\bgroup\s+consisting\s+of\b/gi, "");
  if (/\bcomprising\b/i.test(claimBody)) {
    return "comprising";
  }
  if (/\bconsisting\s+of\b/i.test(withoutMarkushGroup)) {
    return "consisting of";
  }
  return "none";
}

function locateClaimsRegion(fullText: string): string {
  const normalized = fullText.replace(/\r\n/g, "\n");
  const standaloneHeaderRe =
    /^\s*(?:the\s+claims\s+are\s+as\s+follows|what\s+is\s+claimed(?:\s+is)?|we\s+claim|i\s+claim|claims)\s*:?\s*$/im;
  const standaloneMatch = standaloneHeaderRe.exec(normalized);
  if (standaloneMatch) {
    const after = normalized.slice(standaloneMatch.index + standaloneMatch[0].length);
    if (/(?:^|\n)\s*(?:claim\s+)?\d{1,3}\s*[.):\-–—]/i.test(after)) {
      return after;
    }
  }

  const inlineHeaderRe =
    /^\s*(?:what\s+is\s+claimed(?:\s+is)?|we\s+claim|i\s+claim|claims)\s*:\s*(?=(?:claim\s+)?\d{1,3}\b)/im;
  const inlineMatch = inlineHeaderRe.exec(normalized);
  if (inlineMatch) {
    return normalized.slice(inlineMatch.index + inlineMatch[0].length);
  }

  return normalized;
}

interface RawClaimSegment {
  claimNumber: number;
  text: string;
  rawText: string;
}

function splitRawClaims(claimsRegion: string): RawClaimSegment[] {
  const startRegex =
    /(?:^|\n)\s*(?:claim\s+(\d{1,3})\s*(?:[.):\-–—]\s*|\s+)|(\d{1,3})\s*[.)]\s+)(?=[A-Za-z("'])|(?<=\.)\s+(?:claim\s+(\d{1,3})\s*[.):\-–—]\s*|(\d{1,3})\.\s+(?=(?:The|A|An|Said|Use|Method|Process)\b))/gi;

  const matches: { claimNumber: number; matchStart: number; bodyStart: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = startRegex.exec(claimsRegion)) !== null) {
    const numStr = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (!numStr) continue;
    const claimNumber = Number.parseInt(numStr, 10);
    if (claimNumber < 1 || claimNumber > 500) continue;

    const leadingNewlineOffset = m[0].startsWith("\n") ? 1 : 0;
    matches.push({
      claimNumber,
      matchStart: m.index + leadingNewlineOffset,
      bodyStart: m.index + m[0].length,
    });
  }

  const segments: RawClaimSegment[] = [];
  for (let i = 0; i < matches.length; i++) {
    const curr = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].matchStart : claimsRegion.length;
    const rawText = claimsRegion.slice(curr.matchStart, nextStart).trim();
    const text = claimsRegion
      .slice(curr.bodyStart, nextStart)
      .replace(/\s+/g, " ")
      .trim();
    if (text.length > 0) {
      segments.push({
        claimNumber: curr.claimNumber,
        text,
        rawText,
      });
    }
  }

  return segments;
}

function extractClaimReferences(
  claimBody: string,
  currentClaimNumber: number,
  knownClaimNumbers: readonly number[]
): { validParents: number[]; invalidOrMissing: number[] } {
  const referenced = new Set<number>();

  // Handle "any preceding claim" / "any one of the preceding claims"
  if (/\bany\s+(?:one\s+)?(?:of\s+(?:the\s+)?)?preceding\s+claims?\b/i.test(claimBody)) {
    for (const num of knownClaimNumbers) {
      if (num < currentClaimNumber) {
        referenced.add(num);
      }
    }
  }

  // Handle explicit claim references: "claim 1", "claims 1 or 2", "claims 1 to 3", "claim 1, 2, or 4"
  const claimRefRe =
    /\bclaims?\s+(\d{1,3}(?!\s*-[A-Za-z])(?:\s*(?:,\s*(?:or|and)\s+|\bto\b|\bthrough\b|[-–—]|,|\bor\b|\band\b)\s*(?:claims?\s+)?\d{1,3}(?!\s*-[A-Za-z]))*)/gi;

  let m: RegExpExecArray | null;
  while ((m = claimRefRe.exec(claimBody)) !== null) {
    const expr = m[1];
    // Expand ranges first ("1 to 3", "1-4", "2 through 5")
    const rangeRe = /(\d{1,3})\s*(?:\bto\b|\bthrough\b|[-–—])\s*(?:claims?\s+)?(\d{1,3})/gi;
    let rm: RegExpExecArray | null;
    const consumedRanges: [number, number][] = [];

    while ((rm = rangeRe.exec(expr)) !== null) {
      const start = Number.parseInt(rm[1], 10);
      const end = Number.parseInt(rm[2], 10);
      consumedRanges.push([rm.index, rm.index + rm[0].length]);
      if (end >= start && end - start <= 200) {
        for (let c = start; c <= end; c++) {
          referenced.add(c);
        }
      } else {
        referenced.add(start);
        referenced.add(end);
      }
    }

    // Collect standalone numbers outside already-expanded range spans
    const numRe = /\d{1,3}/g;
    let nm: RegExpExecArray | null;
    while ((nm = numRe.exec(expr)) !== null) {
      const pos = nm.index;
      const insideRange = consumedRanges.some(([s, e]) => pos >= s && pos < e);
      if (!insideRange) {
        referenced.add(Number.parseInt(nm[0], 10));
      }
    }
  }

  const knownSet = new Set(knownClaimNumbers);
  const validParents: number[] = [];
  const invalidOrMissing: number[] = [];

  for (const num of [...referenced].sort((a, b) => a - b)) {
    if (num >= 1 && num < currentClaimNumber) {
      validParents.push(num);
      if (!knownSet.has(num)) {
        invalidOrMissing.push(num);
      }
    } else {
      invalidOrMissing.push(num);
    }
  }

  return { validParents, invalidOrMissing };
}

/**
 * Parses numbered patent claims and builds parent-child claim dependency trees.
 */
export function parsePatentClaims(text: string): {
  claims: ParsedPatentClaim[];
  claimTrees: ClaimTreeNode[];
  dependencyEdges: ClaimDependencyEdge[];
  unresolvedParentClaims: number[];
} {
  const claimsRegion = locateClaimsRegion(text);
  const rawSegments = splitRawClaims(claimsRegion);

  // Deduplicate if multiple blocks had identical claim numbers (keep first occurrence)
  const seenNumbers = new Set<number>();
  const uniqueSegments: RawClaimSegment[] = [];
  for (const seg of rawSegments) {
    if (!seenNumbers.has(seg.claimNumber)) {
      seenNumbers.add(seg.claimNumber);
      uniqueSegments.push(seg);
    }
  }
  uniqueSegments.sort((a, b) => a.claimNumber - b.claimNumber);

  const knownNumbers = uniqueSegments.map((s) => s.claimNumber);
  const unresolvedSet = new Set<number>();
  const claimMap = new Map<number, ParsedPatentClaim>();

  for (const seg of uniqueSegments) {
    const { validParents, invalidOrMissing } = extractClaimReferences(
      seg.text,
      seg.claimNumber,
      knownNumbers
    );
    for (const bad of invalidOrMissing) {
      unresolvedSet.add(bad);
    }

    const isDependent = validParents.length > 0;
    const primaryParent = isDependent ? validParents[0] : null;
    const markushDefinitions = extractMarkushDefinitions(seg.text, seg.claimNumber);

    claimMap.set(seg.claimNumber, {
      claimNumber: seg.claimNumber,
      text: seg.text,
      rawText: seg.rawText,
      type: isDependent ? "dependent" : "independent",
      isMultipleDependent: validParents.length > 1,
      parentClaimNumbers: validParents,
      primaryParentClaimNumber: primaryParent,
      childClaimNumbers: [],
      depth: 0,
      category: inferClaimCategory(seg.text),
      transitionalPhrase: detectTransitionalPhrase(seg.text),
      markushDefinitions,
    });
  }

  const dependencyEdges: ClaimDependencyEdge[] = [];

  // Populate childClaimNumbers and compute tree depths deterministically (ascending order guarantees parents first)
  for (const claim of claimMap.values()) {
    for (const parentNum of claim.parentClaimNumbers) {
      dependencyEdges.push({ parent: parentNum, child: claim.claimNumber });
      const parentClaim = claimMap.get(parentNum);
      if (parentClaim && !parentClaim.childClaimNumbers.includes(claim.claimNumber)) {
        parentClaim.childClaimNumbers.push(claim.claimNumber);
      }
    }
    if (claim.primaryParentClaimNumber !== null) {
      const primaryParent = claimMap.get(claim.primaryParentClaimNumber);
      claim.depth = primaryParent ? primaryParent.depth + 1 : 1;
    }
  }

  // Build hierarchical forest attached via primaryParentClaimNumber
  const nodeMap = new Map<number, ClaimTreeNode>();
  for (const claim of claimMap.values()) {
    nodeMap.set(claim.claimNumber, {
      claimNumber: claim.claimNumber,
      type: claim.type,
      isMultipleDependent: claim.isMultipleDependent,
      parentClaimNumbers: [...claim.parentClaimNumbers],
      depth: claim.depth,
      category: claim.category,
      text: claim.text,
      markushDefinitions: [...claim.markushDefinitions],
      children: [],
    });
  }

  const claimTrees: ClaimTreeNode[] = [];
  for (const claim of claimMap.values()) {
    const node = nodeMap.get(claim.claimNumber)!;
    if (
      claim.primaryParentClaimNumber !== null &&
      nodeMap.has(claim.primaryParentClaimNumber)
    ) {
      nodeMap.get(claim.primaryParentClaimNumber)!.children.push(node);
    } else {
      claimTrees.push(node);
    }
  }

  return {
    claims: [...claimMap.values()],
    claimTrees,
    dependencyEdges,
    unresolvedParentClaims: [...unresolvedSet].sort((a, b) => a - b),
  };
}

// ---------------------------------------------------------------------------
// IPC / CPC Catalysis & Chemistry Subclass Classifier (C07 / B01J / H01M)
// ---------------------------------------------------------------------------

interface SubclassMetadata {
  domain: IpcDomainCategory;
  subclassTitle: string;
  defaultFocus: string;
  defaultCatalysis: boolean;
}

const SUBCLASS_CATALOG: Readonly<Record<string, SubclassMetadata>> = {
  // C07 — Organic Chemistry
  C07B: {
    domain: "organic_chemistry",
    subclassTitle: "General methods of organic chemistry; apparatus therefor",
    defaultFocus: "General organic synthesis methodology",
    defaultCatalysis: false,
  },
  C07C: {
    domain: "organic_chemistry",
    subclassTitle: "Acyclic or carbocyclic compounds",
    defaultFocus: "Acyclic and carbocyclic organic compounds",
    defaultCatalysis: false,
  },
  C07D: {
    domain: "organic_chemistry",
    subclassTitle: "Heterocyclic compounds",
    defaultFocus: "Heterocyclic organic compounds",
    defaultCatalysis: false,
  },
  C07F: {
    domain: "organic_chemistry",
    subclassTitle:
      "Acyclic, carbocyclic, or heterocyclic compounds containing heteroatoms or metals (organometallic, P, Si, B)",
    defaultFocus: "Organometallic, organophosphorus, organosilicon, and organoboron compounds",
    defaultCatalysis: false,
  },
  C07G: {
    domain: "organic_chemistry",
    subclassTitle: "Compounds of unknown constitution",
    defaultFocus: "Natural organic macromolecular compounds of unknown constitution",
    defaultCatalysis: false,
  },
  C07H: {
    domain: "organic_chemistry",
    subclassTitle: "Sugars; derivatives thereof; nucleosides; nucleotides; nucleic acids",
    defaultFocus: "Carbohydrates, nucleosides, nucleotides, and nucleic acids",
    defaultCatalysis: false,
  },
  C07J: {
    domain: "organic_chemistry",
    subclassTitle: "Steroids",
    defaultFocus: "Steroid compounds and derivatives",
    defaultCatalysis: false,
  },
  C07K: {
    domain: "organic_chemistry",
    subclassTitle: "Peptides",
    defaultFocus: "Peptides and proteins",
    defaultCatalysis: false,
  },

  // B01J — Catalysis, Colloid Chemistry & Chemical/Physical Processes
  B01J: {
    domain: "catalysis_and_sorbents",
    subclassTitle:
      "Chemical or physical processes, e.g. catalysis or colloid chemistry; relevant apparatus",
    defaultFocus: "Catalysts, sorbents, and catalytic preparation/regeneration processes",
    defaultCatalysis: true,
  },

  // H01M — Batteries, Fuel Cells & Electrochemical Energy Conversion
  H01M: {
    domain: "electrochemistry_energy",
    subclassTitle:
      "Processes or means, e.g. batteries or fuel cells, for direct conversion of chemical energy into electrical energy",
    defaultFocus: "Electrochemical energy storage and conversion cells",
    defaultCatalysis: false,
  },

  // Frequently co-classified chemical, electrochemical & medicinal subclasses
  C25B: {
    domain: "electrochemistry_energy",
    subclassTitle:
      "Electrolytic or electrophoretic processes for production of compounds or non-metals",
    defaultFocus: "Electrosynthesis, water electrolysis, and CO2 electroreduction",
    defaultCatalysis: true,
  },
  C01B: {
    domain: "inorganic_materials",
    subclassTitle: "Non-metallic elements; compounds thereof",
    defaultFocus: "Inorganic non-metallic compounds, hydrogen, carbon nanostructures, and zeolites",
    defaultCatalysis: false,
  },
  C01G: {
    domain: "inorganic_materials",
    subclassTitle: "Compounds containing metals not covered by C01D or C01F",
    defaultFocus: "Transition-metal oxides and inorganic metal compounds",
    defaultCatalysis: false,
  },
  C08F: {
    domain: "polymer_chemistry",
    subclassTitle: "Macromolecular compounds obtained by reactions only involving C=C unsaturated bonds",
    defaultFocus: "Chain-growth addition polymers and olefin polymerization",
    defaultCatalysis: false,
  },
  C08G: {
    domain: "polymer_chemistry",
    subclassTitle: "Macromolecular compounds obtained otherwise than by C=C unsaturated-bond reactions",
    defaultFocus: "Step-growth, condensation, and ring-opening polymers",
    defaultCatalysis: false,
  },
  C10G: {
    domain: "petrochemical_refining",
    subclassTitle: "Cracking hydrocarbon oils; production of liquid hydrocarbon mixtures",
    defaultFocus: "Hydrocarbon cracking, hydrotreating, and catalytic refining",
    defaultCatalysis: true,
  },
  A61K: {
    domain: "medicinal_pharma",
    subclassTitle: "Preparations for medical, dental, or toilet purposes",
    defaultFocus: "Pharmaceutical formulations and medicinal preparations",
    defaultCatalysis: false,
  },
  A61P: {
    domain: "medicinal_pharma",
    subclassTitle: "Specific therapeutic activity of chemical compounds or medicinal preparations",
    defaultFocus: "Therapeutic indication and pharmacological activity",
    defaultCatalysis: false,
  },
  Y02E: {
    domain: "electrochemistry_energy",
    subclassTitle: "Reduction of greenhouse gas emissions related to energy generation, transmission, or distribution",
    defaultFocus: "Clean energy storage, hydrogen, fuel cells, and renewable energy technologies",
    defaultCatalysis: false,
  },
  Y02P: {
    domain: "catalysis_and_sorbents",
    subclassTitle: "Climate change mitigation technologies in the production or processing of goods",
    defaultFocus: "Sustainable chemical manufacturing and low-emission catalytic processing",
    defaultCatalysis: false,
  },
};

/**
 * Extracts the 2-digit IPC decimal subgroup prefix (e.g. "44" -> 44, "755" -> 75, "926" -> 92, "8" -> 80).
 * In WIPO IPC/CPC, subgroup digits after '/' are hierarchical decimal fractions, NOT integers.
 */
function subgroupTwoDigitPrefix(subgroup: string | null): number | null {
  if (!subgroup) return null;
  const digits = subgroup.replace(/\D/g, "");
  if (!digits) return null;
  const twoChars = digits.slice(0, 2).padEnd(2, "0");
  return Number.parseInt(twoChars, 10);
}

function normalizeCpcIndexingMainGroup(mainGroupNum: number): number {
  // CPC 2000-series indexing codes mirror base IPC main groups (e.g. H01M 2004/8689 -> main group 4)
  if (mainGroupNum >= 2000 && mainGroupNum < 3000) {
    return mainGroupNum - 2000;
  }
  return mainGroupNum;
}

function refineTechnicalFocusAndCatalysis(
  subclass: string,
  mainGroup: string | null,
  subgroup: string | null,
  baseMeta: SubclassMetadata
): { technicalFocus: string; isCatalysisRelated: boolean } {
  const rawMg = mainGroup ? Number.parseInt(mainGroup, 10) : null;
  const mg = rawMg !== null && !Number.isNaN(rawMg) ? normalizeCpcIndexingMainGroup(rawMg) : null;
  const sgPrefix = subgroupTwoDigitPrefix(subgroup);

  // --- B01J fine-grained WIPO main-group & subgroup classification ---
  if (subclass === "B01J" && mg !== null) {
    if (mg === 20) {
      return {
        technicalFocus: "Solid sorbent compositions, filter aids, and chromatographic sorbents",
        isCatalysisRelated: false,
      };
    }
    if (mg === 21) {
      return {
        technicalFocus:
          "Heterogeneous catalysts or catalyst supports comprising Mg, B, Al, C, Si, Ti, Zr, or Hf oxides",
        isCatalysisRelated: true,
      };
    }
    if (mg === 23) {
      if (sgPrefix !== null && sgPrefix >= 38 && sgPrefix <= 68) {
        return {
          technicalFocus:
            "Noble / platinum-group metal heterogeneous catalysts (Pt, Pd, Rh, Ru, Ir, Ag, Au)",
          isCatalysisRelated: true,
        };
      }
      if (sgPrefix !== null && sgPrefix >= 70 && sgPrefix <= 89) {
        return {
          technicalFocus: "Iron-group or copper transition-metal catalysts (Fe, Co, Ni, Cu)",
          isCatalysisRelated: true,
        };
      }
      if (sgPrefix !== null && sgPrefix >= 90 && sgPrefix <= 96) {
        return {
          technicalFocus: "Regeneration or reactivation of metal and metal-oxide catalysts",
          isCatalysisRelated: true,
        };
      }
      return {
        technicalFocus: "Transition-metal or metal-oxide heterogeneous catalysts",
        isCatalysisRelated: true,
      };
    }
    if (mg === 25) {
      return {
        technicalFocus: "Raney-type skeletal metal catalysts",
        isCatalysisRelated: true,
      };
    }
    if (mg === 27) {
      return {
        technicalFocus:
          "Catalysts comprising halogens, sulfides, nitrides, phosphides, or carbides",
        isCatalysisRelated: true,
      };
    }
    if (mg === 29) {
      return {
        technicalFocus:
          "Molecular-sieve and crystalline zeolite catalysts (e.g. ZSM-5, SAPO, faujasite)",
        isCatalysisRelated: true,
      };
    }
    if (mg === 31) {
      return {
        technicalFocus:
          "Homogeneous catalysts, coordination complexes, organometallic complexes, or organocatalysts",
        isCatalysisRelated: true,
      };
    }
    if (mg === 35) {
      return {
        technicalFocus:
          "Catalysts characterized by physical form, nanostructure, porosity, or photocatalysis",
        isCatalysisRelated: true,
      };
    }
    if (mg === 37) {
      return {
        technicalFocus:
          "Catalyst preparation and activation processes (impregnation, precipitation, calcination)",
        isCatalysisRelated: true,
      };
    }
    if (mg === 38) {
      return {
        technicalFocus: "General catalyst regeneration and reactivation processes",
        isCatalysisRelated: true,
      };
    }
    if (mg >= 39 && mg <= 49) {
      return {
        technicalFocus: "Ion-exchange materials, resins, and regeneration processes",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 2 && mg <= 19) {
      return {
        technicalFocus:
          "Chemical/physical reactor processes, granulation, microencapsulation, or colloids",
        isCatalysisRelated: false,
      };
    }
  }

  // --- H01M fine-grained WIPO main-group & subgroup classification ---
  if (subclass === "H01M" && mg !== null) {
    if (mg === 4) {
      if (sgPrefix !== null && sgPrefix >= 86 && sgPrefix <= 98) {
        if (sgPrefix === 92) {
          return {
            technicalFocus:
              "Platinum-group metal (PGM) fuel-cell electrocatalysts (Pt, Pd, Ru, Ir)",
            isCatalysisRelated: true,
          };
        }
        if (sgPrefix === 90) {
          return {
            technicalFocus:
              "Non-PGM, metal-oxide, or M-N-C catalytic fuel-cell electrodes",
            isCatalysisRelated: true,
          };
        }
        return {
          technicalFocus:
            "Fuel-cell catalytic electrodes and electrocatalyst fabrication processes",
          isCatalysisRelated: true,
        };
      }
      return {
        technicalFocus: "Battery active electrode materials and electrode structures",
        isCatalysisRelated: false,
      };
    }
    if (mg === 6) {
      return {
        technicalFocus: "Primary (non-rechargeable) electrochemical cells",
        isCatalysisRelated: false,
      };
    }
    if (mg === 8) {
      if (sgPrefix === 10) {
        return {
          technicalFocus: "Polymer electrolyte membrane fuel cells (PEMFC)",
          isCatalysisRelated: true,
        };
      }
      if (sgPrefix === 12) {
        return {
          technicalFocus: "Solid oxide fuel cells (SOFC)",
          isCatalysisRelated: true,
        };
      }
      return {
        technicalFocus: "Fuel cells and electrocatalytic membrane-electrode assemblies",
        isCatalysisRelated: true,
      };
    }
    if (mg === 10) {
      if (sgPrefix === 5) {
        // Subgroups 05..059 -> two-digit prefix "05" -> 5
        const fullDigits = (subgroup ?? "").replace(/\D/g, "");
        if (fullDigits.startsWith("052")) {
          return {
            technicalFocus: "Lithium and lithium-ion rechargeable batteries",
            isCatalysisRelated: false,
          };
        }
        if (fullDigits.startsWith("054")) {
          return {
            technicalFocus: "Sodium-ion and multivalent-ion rechargeable batteries",
            isCatalysisRelated: false,
          };
        }
        if (fullDigits.startsWith("056")) {
          return {
            technicalFocus: "Non-aqueous and solid-state secondary battery electrolytes",
            isCatalysisRelated: false,
          };
        }
      }
      return {
        technicalFocus: "Secondary (rechargeable) batteries and battery management",
        isCatalysisRelated: false,
      };
    }
    if (mg === 12) {
      return {
        technicalFocus: "Hybrid electrochemical cells and metal-air electrocatalytic batteries",
        isCatalysisRelated: true,
      };
    }
    if (mg === 50) {
      return {
        technicalFocus: "Battery housings, separators, terminals, and cell packaging",
        isCatalysisRelated: false,
      };
    }
  }

  // --- C07 fine-grained WIPO subclass & main-group classification ---
  if (subclass === "C07B" && mg !== null) {
    if (mg === 53) {
      return {
        technicalFocus: "Asymmetric and enantioselective organic syntheses",
        isCatalysisRelated: false,
      };
    }
    if (mg === 61) {
      return {
        technicalFocus: "General catalytic or combinatorial organic synthesis methods",
        isCatalysisRelated: true,
      };
    }
  }

  if (subclass === "C07C" && mg !== null) {
    if (mg >= 1 && mg <= 15) {
      return { technicalFocus: "Acyclic and aromatic hydrocarbons", isCatalysisRelated: false };
    }
    if (mg >= 29 && mg <= 35) {
      return {
        technicalFocus: "Alcohols and polyhydroxy acyclic/carbocyclic compounds",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 45 && mg <= 49) {
      return {
        technicalFocus: "Aldehydes and ketones (preparation and derivatives)",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 51 && mg <= 65) {
      return {
        technicalFocus: "Carboxylic acids and salts thereof (preparation and purification)",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 67 && mg <= 69) {
      return { technicalFocus: "Carboxylic acid esters", isCatalysisRelated: false };
    }
    if (mg >= 209 && mg <= 219) {
      return {
        technicalFocus: "Amines and quaternary ammonium compounds",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 231 && mg <= 237) {
      return { technicalFocus: "Carboxylic acid amides", isCatalysisRelated: false };
    }
    if (mg >= 253 && mg <= 255) {
      return { technicalFocus: "Nitriles and cyanides", isCatalysisRelated: false };
    }
  }

  if (subclass === "C07D" && mg !== null) {
    if (mg >= 203 && mg <= 227) {
      return {
        technicalFocus: "Heterocycles with one nitrogen ring atom (pyrrole, indole, pyridine, quinoline)",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 231 && mg <= 257) {
      return {
        technicalFocus:
          "Heterocycles with multiple nitrogen ring atoms (pyrazole, imidazole, pyrimidine, triazole)",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 301 && mg <= 327) {
      return {
        technicalFocus: "Oxygen-containing heterocycles (epoxides, furans, pyrans)",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 331 && mg <= 347) {
      return {
        technicalFocus: "Sulfur-containing heterocycles (thiophenes, thiazoles)",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 401 && mg <= 421) {
      return {
        technicalFocus: "Multi-ring uncondensed heterocyclic compounds",
        isCatalysisRelated: false,
      };
    }
    if (mg >= 471 && mg <= 519) {
      return {
        technicalFocus: "Condensed, bridged, or spiro polycyclic hetero-ring systems",
        isCatalysisRelated: false,
      };
    }
  }

  if (subclass === "C07F" && mg !== null) {
    if (mg === 5) {
      return {
        technicalFocus: "Organoboron and organoaluminium compounds",
        isCatalysisRelated: false,
      };
    }
    if (mg === 7) {
      return {
        technicalFocus: "Organosilicon, organotin, and group-4 organometallic compounds",
        isCatalysisRelated: false,
      };
    }
    if (mg === 9) {
      return {
        technicalFocus: "Organophosphorus ligands and compounds (phosphines, phosphites)",
        isCatalysisRelated: false,
      };
    }
    if (mg === 15) {
      return {
        technicalFocus:
          "Fe, Co, Ni, and platinum-group organometallic coordination complexes (Ru, Rh, Pd, Os, Ir, Pt)",
        isCatalysisRelated: true,
      };
    }
    if (mg === 17) {
      return {
        technicalFocus: "Metallocene organometallic complexes",
        isCatalysisRelated: true,
      };
    }
  }

  if (subclass === "C08F" && mg === 4) {
    return {
      technicalFocus: "Olefin polymerization catalysts (Ziegler-Natta, metallocene)",
      isCatalysisRelated: true,
    };
  }

  if (subclass === "Y02E" && mg === 60) {
    if (sgPrefix === 50) {
      return {
        technicalFocus: "Fuel-cell and hydrogen clean-energy technologies",
        isCatalysisRelated: true,
      };
    }
    return {
      technicalFocus: "Energy storage and battery climate-mitigation technologies",
      isCatalysisRelated: false,
    };
  }

  return {
    technicalFocus: baseMeta.defaultFocus,
    isCatalysisRelated: baseMeta.defaultCatalysis,
  };
}

function getFocusFamily(classCode: string, subclass: string): PrimaryFocusFamily {
  if (classCode === "C07") return "C07";
  if (subclass === "B01J") return "B01J";
  if (subclass === "H01M") return "H01M";
  return "OTHER";
}

function fallbackMetadataForSubclass(section: string, classCode: string): SubclassMetadata {
  if (classCode === "C07") {
    return {
      domain: "organic_chemistry",
      subclassTitle: "Organic chemistry",
      defaultFocus: "Organic chemical compounds and processes",
      defaultCatalysis: false,
    };
  }
  if (classCode === "C01" || classCode === "C04") {
    return {
      domain: "inorganic_materials",
      subclassTitle: "Inorganic chemistry and ceramic materials",
      defaultFocus: "Inorganic compounds and solid-state materials",
      defaultCatalysis: false,
    };
  }
  if (classCode === "C08") {
    return {
      domain: "polymer_chemistry",
      subclassTitle: "Organic macromolecular compounds",
      defaultFocus: "Polymers and macromolecular compositions",
      defaultCatalysis: false,
    };
  }
  if (classCode === "A61") {
    return {
      domain: "medicinal_pharma",
      subclassTitle: "Medical or veterinary science; hygiene",
      defaultFocus: "Medicinal and pharmaceutical preparations",
      defaultCatalysis: false,
    };
  }
  if (classCode === "C10") {
    return {
      domain: "petrochemical_refining",
      subclassTitle: "Petroleum, gas, or coke industries",
      defaultFocus: "Fuels, lubricants, and hydrocarbon processing",
      defaultCatalysis: false,
    };
  }
  return {
    domain: "other",
    subclassTitle: `Section ${section} (${classCode}) patent classification`,
    defaultFocus: `General ${classCode} technical subject matter`,
    defaultCatalysis: false,
  };
}

/**
 * Classifies a single IPC or CPC code string (e.g. "C07D 401/12", "B01J23/44", "H01M 4/92", "B01J").
 */
export function classifyIpcCode(
  rawCode: string,
  schemeHint: "IPC" | "CPC" | "IPC_OR_CPC" = "IPC_OR_CPC"
): ClassifiedIpcCode | null {
  const trimmed = rawCode.trim();
  const fullMatch = trimmed.match(/^([A-HYa-hy])(\d{2})([A-Za-z])\s*(\d{1,4})\s*\/\s*(\d{2,6})$/);
  const subclassOnlyMatch = !fullMatch ? trimmed.match(/^([A-HY])(\d{2})([A-Z])$/) : null;

  if (!fullMatch && !subclassOnlyMatch) {
    return null;
  }

  const section = (fullMatch ? fullMatch[1] : subclassOnlyMatch![1]).toUpperCase();
  const digits = fullMatch ? fullMatch[2] : subclassOnlyMatch![2];
  const subLetter = (fullMatch ? fullMatch[3] : subclassOnlyMatch![3]).toUpperCase();
  const mainGroup = fullMatch ? fullMatch[4] : null;
  const subgroup = fullMatch ? fullMatch[5] : null;

  const classCode = `${section}${digits}`;
  const subclass = `${classCode}${subLetter}`;
  const code = mainGroup && subgroup ? `${subclass} ${mainGroup}/${subgroup}` : subclass;

  let scheme = schemeHint;
  if (scheme === "IPC_OR_CPC") {
    const mgNum = mainGroup ? Number.parseInt(mainGroup, 10) : 0;
    if (section === "Y" || mgNum >= 2000 || (subgroup !== null && subgroup.length > 4)) {
      scheme = "CPC";
    }
  }

  const baseMeta = SUBCLASS_CATALOG[subclass] ?? fallbackMetadataForSubclass(section, classCode);
  const { technicalFocus, isCatalysisRelated } = refineTechnicalFocusAndCatalysis(
    subclass,
    mainGroup,
    subgroup,
    baseMeta
  );

  return {
    code,
    raw: trimmed,
    scheme,
    section,
    classCode,
    subclass,
    mainGroup,
    subgroup,
    focusFamily: getFocusFamily(classCode, subclass),
    domain: baseMeta.domain,
    subclassTitle: baseMeta.subclassTitle,
    technicalFocus,
    isCatalysisRelated,
  };
}

function inferLineSchemeHint(linePrefix: string): "IPC" | "CPC" | "IPC_OR_CPC" {
  const lastCpc = linePrefix.search(/\bCPC\b[^;\n]*$/i);
  const lastIpc = linePrefix.search(/\b(?:IPC|Int\.?\s*Cl\.?)\b[^;\n]*$/i);
  if (lastCpc !== -1 && lastCpc > lastIpc) return "CPC";
  if (lastIpc !== -1 && lastIpc > lastCpc) return "IPC";
  if (/\bCPC\b/i.test(linePrefix) && !/\b(?:IPC|Int\.?\s*Cl\.?)\b/i.test(linePrefix)) {
    return "CPC";
  }
  if (/\b(?:IPC|Int\.?\s*Cl\.?)\b/i.test(linePrefix) && !/\bCPC\b/i.test(linePrefix)) {
    return "IPC";
  }
  return "IPC_OR_CPC";
}

/**
 * Extracts and classifies all IPC/CPC codes from patent text while rejecting chemical formulas (e.g. C12H22O11).
 */
export function extractIpcCpcCodes(text: string): ClassifiedIpcCode[] {
  if (!text || !text.trim()) return [];

  const byCode = new Map<string, ClassifiedIpcCode>();
  const lines = text.replace(/\r\n/g, "\n").split("\n");

  const fullCodeRe = /\b([A-HYa-hy]\d{2}[A-Za-z]\s*\d{1,4}\/\d{2,6})\b/g;
  const subclassOnlyRe = /\b([A-HY]\d{2}[A-Z])\b(?![0-9/])/g;

  for (const line of lines) {
    let m: RegExpExecArray | null;
    const matchedSpans: [number, number][] = [];

    fullCodeRe.lastIndex = 0;
    while ((m = fullCodeRe.exec(line)) !== null) {
      const rawToken = m[1];
      const prefix = line.slice(0, m.index);
      const hint = inferLineSchemeHint(prefix);
      const classified = classifyIpcCode(rawToken, hint);
      if (!classified) continue;

      matchedSpans.push([m.index, m.index + m[0].length]);
      const existing = byCode.get(classified.code);
      if (!existing) {
        byCode.set(classified.code, classified);
      } else if (existing.scheme === "IPC_OR_CPC" && classified.scheme !== "IPC_OR_CPC") {
        byCode.set(classified.code, { ...existing, scheme: classified.scheme });
      }
    }

    // Match standalone 4-char subclass codes (e.g. "C07D", "B01J", "H01M") only if known subclass or leading-zero class
    subclassOnlyRe.lastIndex = 0;
    while ((m = subclassOnlyRe.exec(line)) !== null) {
      const pos = m.index;
      const overlapsFull = matchedSpans.some(([s, e]) => pos >= s && pos < e);
      if (overlapsFull) continue;

      const subToken = m[1];
      const afterSlice = line.slice(pos + subToken.length);
      // Skip if followed by whitespace + digits/slash (handled by fullCodeRe)
      if (/^\s+\d{1,4}\/\d{2,6}/.test(afterSlice)) {
        continue;
      }

      const hasLeadingZeroClass = /^[A-HY]0\d[A-Z]$/.test(subToken);
      if (!hasLeadingZeroClass && !(subToken in SUBCLASS_CATALOG)) {
        continue;
      }

      const prefix = line.slice(0, pos);
      const hint = inferLineSchemeHint(prefix);
      const classified = classifyIpcCode(subToken, hint);
      if (!classified) continue;

      // Do not add bare subclass if a more specific full code in the same subclass or exact code exists
      if (!byCode.has(classified.code)) {
        byCode.set(classified.code, classified);
      }
    }
  }

  return [...byCode.values()];
}

// ---------------------------------------------------------------------------
// Main Unified Entry Point
// ---------------------------------------------------------------------------

/**
 * Parses a chemical/catalysis/electrochemistry patent text:
 * - Builds independent vs. dependent claim parent-child trees
 * - Extracts Markush R-group definitions
 * - Extracts and classifies C07 / B01J / H01M (and other) IPC/CPC codes
 */
export function parsePatentClaimsAndIpc(text: string): PatentClaimIpcParseResult {
  const { claims, claimTrees, dependencyEdges, unresolvedParentClaims } = parsePatentClaims(text);

  // Collect Markush definitions from parsed claims; if input had unnumbered Markush text, extract directly
  const markushDefinitions: MarkushGroupDefinition[] =
    claims.length > 0
      ? claims.flatMap((c) => c.markushDefinitions)
      : extractMarkushDefinitions(text, null);

  const ipcClassifications = extractIpcCpcCodes(text);

  const subclassBreakdown: PatentClaimIpcParseResult["subclassBreakdown"] = {
    C07: [],
    B01J: [],
    H01M: [],
    OTHER: [],
  };

  for (const item of ipcClassifications) {
    subclassBreakdown[item.focusFamily].push(item);
  }

  const independentClaimNumbers = claims
    .filter((c) => c.type === "independent")
    .map((c) => c.claimNumber);
  const dependentClaimNumbers = claims
    .filter((c) => c.type === "dependent")
    .map((c) => c.claimNumber);
  const multipleDependentClaimCount = claims.filter((c) => c.isMultipleDependent).length;
  const maxDependencyDepth = claims.reduce((max, c) => Math.max(max, c.depth), 0);

  const uniqueMarkushVariables: string[] = [];
  for (const def of markushDefinitions) {
    if (!uniqueMarkushVariables.includes(def.variable)) {
      uniqueMarkushVariables.push(def.variable);
    }
  }

  const domainCounts = new Map<IpcDomainCategory, number>();
  for (const item of ipcClassifications) {
    domainCounts.set(item.domain, (domainCounts.get(item.domain) ?? 0) + 1);
  }
  const dominantDomains = [...domainCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([domain]) => domain);

  return {
    claims,
    claimTrees,
    dependencyEdges,
    independentClaimNumbers,
    dependentClaimNumbers,
    unresolvedParentClaims,
    markushDefinitions,
    ipcClassifications,
    subclassBreakdown,
    summary: {
      totalClaims: claims.length,
      independentClaimCount: independentClaimNumbers.length,
      dependentClaimCount: dependentClaimNumbers.length,
      multipleDependentClaimCount,
      maxDependencyDepth,
      markushVariableCount: markushDefinitions.length,
      uniqueMarkushVariables,
      ipcCodeCount: ipcClassifications.length,
      catalysisRelatedIpcCount: ipcClassifications.filter((c) => c.isCatalysisRelated).length,
      dominantDomains,
    },
  };
}
