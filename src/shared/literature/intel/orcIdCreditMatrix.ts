/**
 * ORCID ISO-7064 (MOD 11-2) Checksum Verifier & NISO CRediT (ANSI/NISO Z39.104-2022)
 * 14-Role Author Contribution Matrix Parser and Standalone SVG Renderer.
 */

export const NISO_CREDIT_ROLES = [
  "Conceptualization",
  "Data curation",
  "Formal analysis",
  "Funding acquisition",
  "Investigation",
  "Methodology",
  "Project administration",
  "Resources",
  "Software",
  "Supervision",
  "Validation",
  "Visualization",
  "Writing – original draft",
  "Writing – review & editing",
] as const;

export type CreditRole = (typeof NISO_CREDIT_ROLES)[number];

export type ContributionDegree = "lead" | "equal" | "supporting" | "unspecified";

export interface VerifiedOrcidExtraction {
  /** Distinct normalized canonical ORCIDs (`XXXX-XXXX-XXXX-XXXX`) passing ISO 7064 Mod 11-2. */
  valid: string[];
  /** Distinct ORCID-like tokens that failed syntax or ISO 7064 Mod 11-2 checksum verification. */
  invalid: string[];
}

export interface AuthorCreditEntry {
  /** Cleaned author name or initials in order of first appearance. */
  author: string;
  /** Verified canonical ORCID (`XXXX-XXXX-XXXX-XXXX`) if attached to the author, else `null`. */
  orcid: string | null;
  /** Raw invalid ORCID candidate attached to the author if checksum/syntax failed, else `null`. */
  invalidOrcid: string | null;
  /** Ordered list of distinct canonical NISO CRediT roles (following `NISO_CREDIT_ROLES` order). */
  roles: CreditRole[];
  /** Boolean participation map across all 14 NISO CRediT roles. */
  roleFlags: Record<CreditRole, boolean>;
  /** Degree of contribution (`lead`, `equal`, `supporting`, `unspecified`) for each assigned role. */
  degrees: Partial<Record<CreditRole, ContributionDegree>>;
  /** Total count of distinct CRediT roles assigned to this author (`0..14`). */
  roleCount: number;
}

export interface CreditMatrixResult {
  /** Ordered list of unique authors (matrix rows). */
  authors: string[];
  /** The 14 canonical NISO CRediT roles (matrix columns). */
  roles: readonly CreditRole[];
  /** Per-author detailed contribution records aligned with `authors`. */
  entries: AuthorCreditEntry[];
  /** 2D boolean participation grid `[authorIndex][roleIndex]` (`authors.length` x `14`). */
  matrix: boolean[][];
  /** Map from each of the 14 NISO CRediT roles to the ordered list of assigned authors. */
  byRole: Record<CreditRole, string[]>;
  /** Subset of the 14 NISO CRediT roles assigned to at least one author. */
  activeRoles: CreditRole[];
  /** Non-empty role tokens that did not match any of the 14 NISO CRediT roles. */
  unrecognizedTokens: string[];
}

export interface CreditMatrixSvgOptions {
  /** Title displayed at the top of the SVG matrix. */
  title?: string;
  /** Render only roles with >= 1 assigned author instead of all 14 NISO CRediT roles. Defaults to `false`. */
  onlyActiveRoles?: boolean;
  /** Width and height in pixels of each square matrix cell. Defaults to `30`. */
  cellSize?: number;
}

const ORCID_URI_PREFIX_RE = /^(?:https?:\/\/(?:sandbox\.)?orcid\.org\/|orcid\.org\/|orcid:\s*)/i;
const ORCID_BODY_RE = /^(?:\d{4}-\d{4}-\d{4}-\d{3}[\dX]|\d{15}[\dX])$/;

/**
 * Computes the ISO/IEC 7064 (MOD 11-2) check character (`"0"`–`"9"` or `"X"`)
 * for the first 15 base digits of an ORCID identifier.
 */
export function computeOrcidCheckDigit(baseDigits: string): string {
  const compact = baseDigits.trim().replace(/-/g, "");
  if (!/^\d{15}$/.test(compact)) {
    throw new RangeError(
      `Expected exactly 15 base decimal digits for ORCID ISO 7064 Mod 11-2 checksum, got "${baseDigits}".`,
    );
  }

  let total = 0;
  for (let i = 0; i < 15; i++) {
    const digit = compact.charCodeAt(i) - 48;
    total = (total + digit) * 2;
  }
  const remainder = total % 11;
  const result = (12 - remainder) % 11;
  return result === 10 ? "X" : String(result);
}

/**
 * Validates an ORCID identifier (bare `XXXX-XXXX-XXXX-XXXX`, 16-character compact form,
 * or `https://orcid.org/...` / `orcid:...` URI) against syntax and ISO 7064 Mod 11-2 checksum,
 * returning the canonical `XXXX-XXXX-XXXX-XXXX` string or `null` if invalid.
 */
export function normalizeOrcid(id: string): string | null {
  if (typeof id !== "string") {
    return null;
  }
  const trimmed = id.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const withoutPrefix = trimmed.replace(ORCID_URI_PREFIX_RE, "");
  if (!ORCID_BODY_RE.test(withoutPrefix)) {
    return null;
  }

  const compact = withoutPrefix.replace(/-/g, "");
  const base15 = compact.slice(0, 15);
  const actualCheck = compact.charAt(15);
  const expectedCheck = computeOrcidCheckDigit(base15);
  if (actualCheck !== expectedCheck) {
    return null;
  }

  return `${compact.slice(0, 4)}-${compact.slice(4, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}`;
}

/**
 * Verifies whether `id` is a valid ORCID identifier under ISO 7064 Mod 11-2
 * (including uppercase `X` check digit for remainder value 10).
 */
export function isValidOrcid(id: string): boolean {
  return normalizeOrcid(id) !== null;
}

/**
 * Extracts and classifies ORCID candidates from free academic text into ISO-7064-verified
 * canonical ORCIDs and malformed/invalid lookalikes.
 */
export function extractOrcidsFromText(text: string): VerifiedOrcidExtraction {
  const validSet = new Set<string>();
  const invalidSet = new Set<string>();

  if (typeof text !== "string" || text.length === 0) {
    return { valid: [], invalid: [] };
  }

  const candidateRe =
    /(?:https?:\/\/(?:sandbox\.)?orcid\.org\/|orcid\.org\/|orcid:\s*)?\b\d{4}-\d{4}-\d{4}-\d{3}[\dA-Za-z]\b/g;

  for (const match of text.matchAll(candidateRe)) {
    const raw = match[0];
    const normalized = normalizeOrcid(raw);
    if (normalized !== null) {
      validSet.add(normalized);
    } else {
      invalidSet.add(raw.trim());
    }
  }

  return {
    valid: [...validSet],
    invalid: [...invalidSet],
  };
}

// ---------------------------------------------------------------------------
// NISO CRediT Role Normalization & Statement Parsing
// ---------------------------------------------------------------------------

const DEGREE_Rank: Record<ContributionDegree, number> = {
  lead: 3,
  equal: 2,
  supporting: 1,
  unspecified: 0,
};

function extractDegreeModifier(raw: string): {
  cleaned: string;
  degree: ContributionDegree;
} {
  let working = raw.trim();
  let detected: ContributionDegree = "unspecified";

  const trailingDegreeRe =
    /(?:\s*[\(\[\{]\s*(lead|equal|supporting)\s*[\)\]\}]|\s*[-–—:]\s*(lead|equal|supporting))[.;,\s]*$/i;
  const match = trailingDegreeRe.exec(working);
  if (match) {
    const token = (match[1] ?? match[2] ?? "").toLowerCase();
    if (token === "lead" || token === "equal" || token === "supporting") {
      detected = token;
    }
    working = working.slice(0, match.index).trim();
  }

  return { cleaned: working, degree: detected };
}

function canonicalizeRoleKey(raw: string): CreditRole | null {
  const normalized = raw
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[():/]/g, " ")
    .replace(/\band\b/g, "&")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (normalized.length === 0) {
    return null;
  }

  switch (normalized) {
    case "conceptualization":
    case "conceptualisation":
      return "Conceptualization";

    case "data curation":
      return "Data curation";

    case "formal analysis":
      return "Formal analysis";

    case "funding acquisition":
    case "funding":
      return "Funding acquisition";

    case "investigation":
    case "investigations":
      return "Investigation";

    case "methodology":
    case "methodologies":
      return "Methodology";

    case "project administration":
      return "Project administration";

    case "resources":
    case "resource":
      return "Resources";

    case "software":
      return "Software";

    case "supervision":
      return "Supervision";

    case "validation":
      return "Validation";

    case "visualization":
    case "visualisation":
      return "Visualization";

    case "writing original draft":
    case "writing original draft preparation":
    case "original draft preparation":
    case "original draft":
      return "Writing – original draft";

    case "writing review & editing":
    case "writing review & edit":
    case "review & editing":
      return "Writing – review & editing";

    default:
      return null;
  }
}

/**
 * Matches a single raw CRediT role token (including optional `(lead)` / `(equal)` / `(supporting)`
 * degree modifier and publisher punctuation/spelling variants) to one of the 14 NISO CRediT roles.
 */
export function matchCreditRole(
  rawRole: string,
): { role: CreditRole; degree: ContributionDegree } | null {
  if (typeof rawRole !== "string") {
    return null;
  }
  const stripped = rawRole.trim().replace(/^[•*·\-–—]+\s*/, "").replace(/[.;,]+$/, "").trim();
  if (stripped.length === 0) {
    return null;
  }
  const { cleaned, degree } = extractDegreeModifier(stripped);
  const role = canonicalizeRoleKey(cleaned);
  if (role === null) {
    return null;
  }
  return { role, degree };
}

const REVIEW_EDITING_SENTINEL = "review\u0000&\u0000editing";

function splitTopLevel(text: string, delimiterChar: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === "(" || ch === "[" || ch === "{" || ch === "<") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}" || ch === ">") {
      if (depth > 0) depth--;
    } else if (ch === delimiterChar && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

interface ParsedRoleToken {
  role: CreditRole | null;
  degree: ContributionDegree;
  raw: string;
}

function parseRoleList(rawList: string): ParsedRoleToken[] {
  const trimmed = rawList.trim().replace(/\.+$/, "").trim();
  if (trimmed.length === 0) {
    return [];
  }

  // Protect "review and editing" / "review & editing" from conjunction splitting.
  const protectedText = trimmed.replace(
    /\breview\s+(?:and|&)\s+editing\b/gi,
    REVIEW_EDITING_SENTINEL,
  );

  // Expand compound writing expressions such as "Writing (original draft, review & editing)".
  const expandedChunks: string[] = [];
  for (const commaChunk of splitTopLevel(protectedText, ",")) {
    const cleanChunk = commaChunk.trim().replace(/^(?:and|&)\s+/i, "").trim();
    if (cleanChunk.length === 0) continue;

    const compoundWritingMatch = /^writing\s*\(([^)]+)\)\s*(\([^)]+\)|\[[^\]]+\])?$/i.exec(
      cleanChunk,
    );
    if (compoundWritingMatch) {
      const inner = compoundWritingMatch[1] ?? "";
      const outerDegree = compoundWritingMatch[2] ? ` ${compoundWritingMatch[2]}` : "";
      const subParts = inner
        .split(/\s*,\s*|\s+(?:and|&)\s+/i)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (subParts.length > 1) {
        for (const sub of subParts) {
          expandedChunks.push(`Writing – ${sub}${outerDegree}`);
        }
        continue;
      }
    }

    expandedChunks.push(cleanChunk);
  }

  const results: ParsedRoleToken[] = [];
  for (const chunk of expandedChunks) {
    const restored = chunk.replaceAll(REVIEW_EDITING_SENTINEL, "review & editing");
    const direct = matchCreditRole(restored);
    if (direct !== null) {
      results.push({ role: direct.role, degree: direct.degree, raw: restored });
      continue;
    }

    // Attempt conjunction splitting ("Conceptualization and Methodology" or "Writing - original draft and review & editing")
    const conjParts = chunk
      .split(/\s+(?:and|&)\s+/i)
      .map((p) => p.replaceAll(REVIEW_EDITING_SENTINEL, "review & editing").trim())
      .filter((p) => p.length > 0);

    if (conjParts.length > 1) {
      const subMatches = conjParts.map((p) => ({ parsed: matchCreditRole(p), raw: p }));
      if (subMatches.some((m) => m.parsed !== null)) {
        for (const m of subMatches) {
          if (m.parsed !== null) {
            results.push({ role: m.parsed.role, degree: m.parsed.degree, raw: m.raw });
          } else {
            results.push({ role: null, degree: "unspecified", raw: m.raw });
          }
        }
        continue;
      }
    }

    results.push({ role: null, degree: "unspecified", raw: restored });
  }

  return results;
}

interface ParsedAuthorToken {
  author: string;
  orcid: string | null;
  invalidOrcid: string | null;
  degree: ContributionDegree;
}

function cleanAuthorDisplayName(rawName: string): string {
  let cleaned = rawName
    .replace(/^[\s•*·†‡§]+/, "")
    .replace(/[*†‡§]+$/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/<\s*>/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Keep trailing period ONLY on single-letter initials ("A.Z.", "B. K.") or standard suffixes ("Jr.", "Sr.").
  if (
    cleaned.endsWith(".") &&
    !/(?:^|[^A-Za-z])[A-Z]\.$/.test(cleaned) &&
    !/\b(?:Jr|Sr|Dr|Mr|Ms|St|Prof)\.$/i.test(cleaned)
  ) {
    cleaned = cleaned.replace(/\.+$/, "").trim();
  }

  cleaned = cleaned.replace(/^[,;:\-–—]+|[,;:\-–—]+$/g, "").trim();
  return cleaned;
}

function parseSingleAuthorToken(rawToken: string): ParsedAuthorToken | null {
  let working = rawToken.trim();
  if (working.length === 0) {
    return null;
  }

  let orcid: string | null = null;
  let invalidOrcid: string | null = null;

  const orcidWithWrapperRe =
    /[\(\[\{<]?\s*((?:https?:\/\/(?:sandbox\.)?orcid\.org\/|orcid\.org\/|orcid:\s*)?\b\d{4}-\d{4}-\d{4}-\d{3}[\dA-Za-z]\b)\s*[\)\]\}>]?/;
  const orcidMatch = orcidWithWrapperRe.exec(working);
  if (orcidMatch) {
    const candidate = (orcidMatch[1] ?? "").trim();
    const normalized = normalizeOrcid(candidate);
    if (normalized !== null) {
      orcid = normalized;
    } else {
      invalidOrcid = candidate;
    }
    working = `${working.slice(0, orcidMatch.index)} ${working.slice(orcidMatch.index + orcidMatch[0].length)}`.trim();
  }

  const { cleaned, degree } = extractDegreeModifier(working);
  const author = cleanAuthorDisplayName(cleaned);
  if (author.length === 0) {
    return null;
  }

  return { author, orcid, invalidOrcid, degree };
}

function parseAuthorList(rawAuthors: string, allowCommaSplit: boolean): ParsedAuthorToken[] {
  const trimmed = rawAuthors.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const commaParts = allowCommaSplit ? splitTopLevel(trimmed, ",") : [trimmed];
  const tokens: ParsedAuthorToken[] = [];

  for (const part of commaParts) {
    const withoutLeadingAnd = part.trim().replace(/^(?:and|&)\s+/i, "").trim();
    if (withoutLeadingAnd.length === 0) continue;

    // Split top-level " and " / " & " between authors.
    const subAuthors = splitConjunctionOutsideBrackets(withoutLeadingAnd);
    for (const sub of subAuthors) {
      const parsed = parseSingleAuthorToken(sub);
      if (parsed !== null) {
        tokens.push(parsed);
      }
    }
  }

  return tokens;
}

function splitConjunctionOutsideBrackets(text: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let lastIndex = 0;
  const re = /\s+(?:and|&)\s+/gi;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    // Recompute bracket depth up to match.index
    depth = 0;
    for (let i = 0; i < match.index; i++) {
      const ch = text.charAt(i);
      if (ch === "(" || ch === "[" || ch === "{" || ch === "<") depth++;
      else if ((ch === ")" || ch === "]" || ch === "}" || ch === ">") && depth > 0) depth--;
    }
    if (depth === 0) {
      results.push(text.slice(lastIndex, match.index));
      lastIndex = match.index + match[0].length;
    }
  }
  results.push(text.slice(lastIndex));
  return results;
}

/**
 * Finds indices of top-level separator colons `:` in `segment`, ignoring colons
 * inside parentheses/brackets and URI prefixes (`http:`, `https:`, `orcid:`).
 */
function findSeparatorColons(segment: string): number[] {
  const indices: number[] = [];
  let depth = 0;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment.charAt(i);
    if (ch === "(" || ch === "[" || ch === "{" || ch === "<") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}" || ch === ">") {
      if (depth > 0) depth--;
    } else if (ch === ":" && depth === 0) {
      const before = segment.slice(Math.max(0, i - 6), i).toLowerCase();
      const after = segment.slice(i + 1, i + 3);
      if (after === "//" || before.endsWith("orcid")) {
        continue;
      }
      indices.push(i);
    }
  }
  return indices;
}

/**
 * Splits a multi-colon paragraph segment (e.g. period-separated clauses such as
 * `"A. Zhang: Conceptualization, Methodology. B. K. Smith: Investigation."` or
 * `"Conceptualization: A.Z., B.K.S. Methodology: A.Z."`) into individual `Head: Body` clauses
 * without breaking author initials!
 */
function splitMultiColonSegment(segment: string): string[] {
  const colons = findSeparatorColons(segment);
  if (colons.length <= 1) {
    return [segment];
  }

  const colonParts: string[] = [];
  let start = 0;
  for (const idx of colons) {
    colonParts.push(segment.slice(start, idx));
    start = idx + 1;
  }
  colonParts.push(segment.slice(start));

  // Reconstruct individual `Head_k : Body_k` clauses by finding the boundary inside each middle `colonParts[k]`.
  const heads: string[] = [colonParts[0] ?? ""];
  const bodies: string[] = [];

  for (let k = 1; k < colonParts.length - 1; k++) {
    const middle = colonParts[k] ?? "";
    const splitPos = findClauseBoundaryInMiddle(middle);
    if (splitPos !== null) {
      bodies.push(middle.slice(0, splitPos.bodyEnd));
      heads.push(middle.slice(splitPos.nextHeadStart));
    } else {
      bodies.push(middle);
      heads.push("");
    }
  }
  bodies.push(colonParts[colonParts.length - 1] ?? "");

  const clauses: string[] = [];
  for (let i = 0; i < heads.length; i++) {
    const h = (heads[i] ?? "").trim();
    const b = (bodies[i] ?? "").trim();
    if (h.length > 0 && b.length > 0) {
      clauses.push(`${h}: ${b}`);
    }
  }
  return clauses;
}

function findClauseBoundaryInMiddle(
  middle: string,
): { bodyEnd: number; nextHeadStart: number } | null {
  // Collect all top-level `. ` candidate positions in `middle`.
  const periodCandidates: Array<{ bodyEnd: number; nextHeadStart: number }> = [];
  let depth = 0;
  for (let i = 0; i < middle.length; i++) {
    const ch = middle.charAt(i);
    if (ch === "(" || ch === "[" || ch === "{" || ch === "<") depth++;
    else if ((ch === ")" || ch === "]" || ch === "}" || ch === ">") && depth > 0) depth--;
    else if (ch === "." && depth === 0) {
      let j = i + 1;
      while (j < middle.length && /\s/.test(middle.charAt(j))) {
        j++;
      }
      if (j > i + 1 && j < middle.length) {
        periodCandidates.push({ bodyEnd: i + 1, nextHeadStart: j });
      }
    }
  }

  if (periodCandidates.length === 0) {
    return null;
  }

  // Check if the text after the LAST `. ` is purely recognized CRediT role(s) -> Role-first!
  const lastCandidate = periodCandidates[periodCandidates.length - 1]!;
  const trailingHead = middle.slice(lastCandidate.nextHeadStart).trim();
  const trailingRoles = parseRoleList(trailingHead);
  if (trailingRoles.length > 0 && trailingRoles.every((t) => t.role !== null)) {
    return lastCandidate;
  }

  // Otherwise Author-first: CRediT role names contain zero periods, so the FIRST `. ` ends the role list
  // and preserves initials/titles (e.g. "Dr. B. K. Smith") in the next author's head.
  return periodCandidates[0]!;
}

function stripHeaderAndBoilerplate(statement: string): string {
  let working = statement.trim();
  working = working.replace(
    /^(?:credit\s+authorship\s+contribution\s+statement|credit\s+author(?:ship)?\s+statement|credit\s+contribution\s+statement|author\s+contributions?|contributions?)\s*(?:[:.\-–—]|\r?\n)\s*/i,
    "",
  );
  working = working.replace(
    /(?:^|(?<=[.;])\s+|\r?\n\s*)all\s+authors\s+(?:have\s+)?read\s+and\s+(?:agreed|approved)\b[^]*$/i,
    "",
  );
  working = working.replace(
    /(?:^|(?<=[.;])\s+|\r?\n\s*)all\s+authors\s+approved\s+the\s+final\b[^]*$/i,
    "",
  );
  return working.trim();
}

/**
 * Parses a CRediT author contribution statement across all 14 NISO CRediT roles
 * (supporting Author-first, Role-first, MDPI comma-delimited, inline ORCIDs, and
 * NISO `lead` / `equal` / `supporting` contribution degrees).
 */
export function parseCreditContributions(statement: string): CreditMatrixResult {
  const byRole = Object.fromEntries(
    NISO_CREDIT_ROLES.map((role) => [role, [] as string[]]),
  ) as unknown as Record<CreditRole, string[]>;

  if (typeof statement !== "string" || statement.trim().length === 0) {
    return {
      authors: [],
      roles: NISO_CREDIT_ROLES,
      entries: [],
      matrix: [],
      byRole,
      activeRoles: [],
      unrecognizedTokens: [],
    };
  }

  const cleanedStatement = stripHeaderAndBoilerplate(statement);

  // Step 1: Split on newlines and semicolons (outside brackets), then split multi-colon sentence runs.
  const roughSegments: string[] = [];
  for (const line of cleanedStatement.split(/\r?\n+/)) {
    for (const semi of splitTopLevel(line, ";")) {
      const s = semi.trim();
      if (s.length > 0) {
        roughSegments.push(...splitMultiColonSegment(s));
      }
    }
  }

  // Also split colon-free multi-sentence prose runs if needed.
  const clauses: string[] = [];
  for (const seg of roughSegments) {
    if (findSeparatorColons(seg).length === 0) {
      clauses.push(...splitColonFreeSentences(seg));
    } else {
      clauses.push(seg);
    }
  }

  interface MutableAuthorRecord {
    author: string;
    orcid: string | null;
    invalidOrcid: string | null;
    roleSet: Set<CreditRole>;
    degrees: Partial<Record<CreditRole, ContributionDegree>>;
  }

  const authorMap = new Map<string, MutableAuthorRecord>();
  const unrecognizedSet = new Set<string>();

  const recordAssignment = (
    authorToken: ParsedAuthorToken,
    role: CreditRole,
    roleDegree: ContributionDegree,
  ): void => {
    const key = authorToken.author;
    let rec = authorMap.get(key);
    if (!rec) {
      rec = {
        author: key,
        orcid: authorToken.orcid,
        invalidOrcid: authorToken.invalidOrcid,
        roleSet: new Set<CreditRole>(),
        degrees: {},
      };
      authorMap.set(key, rec);
    } else {
      if (rec.orcid === null && authorToken.orcid !== null) {
        rec.orcid = authorToken.orcid;
      }
      if (rec.invalidOrcid === null && authorToken.invalidOrcid !== null) {
        rec.invalidOrcid = authorToken.invalidOrcid;
      }
    }

    const firstForThisRole = !rec.roleSet.has(role);
    rec.roleSet.add(role);
    if (firstForThisRole) {
      byRole[role].push(key);
    }
    const effectiveDegree: ContributionDegree =
      roleDegree !== "unspecified" ? roleDegree : authorToken.degree;
    const prevDegree = rec.degrees[role];
    if (prevDegree === undefined || DEGREE_Rank[effectiveDegree] > DEGREE_Rank[prevDegree]) {
      rec.degrees[role] = effectiveDegree;
    }
  };

  for (const rawClause of clauses) {
    const clause = rawClause.trim();
    if (clause.length === 0) continue;

    const colons = findSeparatorColons(clause);
    if (colons.length >= 1) {
      const colonIdx = colons[0]!;
      const head = clause.slice(0, colonIdx).trim();
      const body = clause.slice(colonIdx + 1).trim();

      const headRoles = parseRoleList(head);
      const bodyRoles = parseRoleList(body);

      const headAllRoles = headRoles.length > 0 && headRoles.every((r) => r.role !== null);
      const bodyValidRoles = bodyRoles.filter((r) => r.role !== null);

      if (headAllRoles && bodyValidRoles.length === 0) {
        // Role-first: "Conceptualization: Alice Zhang (lead), Bob Smith (supporting)"
        const authors = parseAuthorList(body, true);
        for (const roleItem of headRoles) {
          if (roleItem.role !== null) {
            for (const author of authors) {
              recordAssignment(author, roleItem.role, roleItem.degree);
            }
          }
        }
      } else if (bodyValidRoles.length > 0 || !headAllRoles) {
        // Author-first: "Alice Zhang (0000-0002-1825-0097): Conceptualization (lead), Methodology"
        const authors = parseAuthorList(head, false);
        for (const roleItem of bodyRoles) {
          if (roleItem.role !== null) {
            for (const author of authors) {
              recordAssignment(author, roleItem.role, roleItem.degree);
            }
          } else if (roleItem.raw.length > 0) {
            unrecognizedSet.add(roleItem.raw);
          }
        }
      }
      continue;
    }

    // Colon-free Pattern 1: MDPI Role-first comma format ("Conceptualization, A.Z. and C.W.")
    const commaParts = splitTopLevel(clause, ",");
    if (commaParts.length >= 2) {
      const firstToken = (commaParts[0] ?? "").trim();
      const matchedFirstRole = matchCreditRole(firstToken);
      if (matchedFirstRole !== null) {
        const restAuthorsText = commaParts.slice(1).join(",").trim();
        const authors = parseAuthorList(restAuthorsText, true);
        for (const author of authors) {
          recordAssignment(author, matchedFirstRole.role, matchedFirstRole.degree);
        }
        continue;
      }
    }

    // Colon-free Pattern 2: Spaced dash Author-first ("Alice Zhang — Conceptualization, Methodology")
    const spacedDashMatch = /^(.+?)\s+[-–—]\s+(.+)$/.exec(clause);
    if (spacedDashMatch) {
      const left = (spacedDashMatch[1] ?? "").trim();
      const right = (spacedDashMatch[2] ?? "").trim();
      if (!/^writing$/i.test(left) && matchCreditRole(left) === null) {
        const rightRoles = parseRoleList(right);
        if (rightRoles.some((r) => r.role !== null)) {
          const authors = parseAuthorList(left, false);
          for (const roleItem of rightRoles) {
            if (roleItem.role !== null) {
              for (const author of authors) {
                recordAssignment(author, roleItem.role, roleItem.degree);
              }
            } else if (roleItem.raw.length > 0) {
              unrecognizedSet.add(roleItem.raw);
            }
          }
          continue;
        }
      }
    }

    // Colon-free Pattern 3: Natural-language prose ("Alice Zhang performed Conceptualization and Methodology.")
    const proseMatch =
      /^(.+?)\s+(?:performed|contributed\s+to|was\s+responsible\s+for|were\s+responsible\s+for|led|conducted|carried\s+out|handled)\s+(.+)$/i.exec(
        clause,
      );
    if (proseMatch) {
      const leftAuthors = parseAuthorList(proseMatch[1] ?? "", true);
      const rightRoles = parseRoleList(proseMatch[2] ?? "");
      if (leftAuthors.length > 0 && rightRoles.some((r) => r.role !== null)) {
        for (const roleItem of rightRoles) {
          if (roleItem.role !== null) {
            for (const author of leftAuthors) {
              recordAssignment(author, roleItem.role, roleItem.degree);
            }
          } else if (roleItem.raw.length > 0) {
            unrecognizedSet.add(roleItem.raw);
          }
        }
      }
    }
  }

  const authors: string[] = [];
  const entries: AuthorCreditEntry[] = [];
  const matrix: boolean[][] = [];

  for (const rec of authorMap.values()) {
    authors.push(rec.author);

    const roleFlags = {} as Record<CreditRole, boolean>;
    const orderedRoles: CreditRole[] = [];
    const row: boolean[] = [];

    for (const role of NISO_CREDIT_ROLES) {
      const active = rec.roleSet.has(role);
      roleFlags[role] = active;
      row.push(active);
      if (active) {
        orderedRoles.push(role);
      }
    }

    matrix.push(row);
    entries.push({
      author: rec.author,
      orcid: rec.orcid,
      invalidOrcid: rec.invalidOrcid,
      roles: orderedRoles,
      roleFlags,
      degrees: rec.degrees,
      roleCount: orderedRoles.length,
    });
  }

  const activeRoles = NISO_CREDIT_ROLES.filter((role) => byRole[role].length > 0);

  return {
    authors,
    roles: NISO_CREDIT_ROLES,
    entries,
    matrix,
    byRole,
    activeRoles,
    unrecognizedTokens: [...unrecognizedSet],
  };
}

function splitColonFreeSentences(segment: string): string[] {
  // Split on `. ` only when not preceded by a single uppercase initial or common honorific.
  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < segment.length; i++) {
    if (segment.charAt(i) === ".") {
      let j = i + 1;
      while (j < segment.length && /\s/.test(segment.charAt(j))) j++;
      if (j > i + 1 && j < segment.length) {
        const before = segment.slice(start, i).trim();
        const isInitialOrTitle =
          /(?:^|[^A-Za-z])[A-Z]$/.test(before) ||
          /\b(?:Dr|Prof|Mr|Mrs|Ms|Jr|Sr|St|al)$/i.test(before);
        if (!isInitialOrTitle) {
          sentences.push(segment.slice(start, i + 1).trim());
          start = j;
        }
      }
    }
  }
  const tail = segment.slice(start).trim();
  if (tail.length > 0) {
    sentences.push(tail);
  }
  return sentences;
}

// ---------------------------------------------------------------------------
// Standalone Publication-Ready SVG Matrix Renderer
// ---------------------------------------------------------------------------

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function degreeFillColor(degree: ContributionDegree): string {
  switch (degree) {
    case "lead":
      return "#1e40af";
    case "equal":
      return "#2563eb";
    case "supporting":
      return "#60a5fa";
    case "unspecified":
      return "#1d4ed8";
  }
}

/**
 * Renders a standalone, valid XML `<svg>` heatmap/dot-matrix visualizing author
 * contributions across the 14 NISO CRediT roles.
 */
export function renderCreditMatrixSvg(
  input: CreditMatrixResult | string,
  options: CreditMatrixSvgOptions = {},
): string {
  const parsed = typeof input === "string" ? parseCreditContributions(input) : input;
  const title = options.title ?? "NISO CRediT Author Contribution Matrix";
  const cellSize = Math.max(18, Math.round(options.cellSize ?? 30));
  const displayedRoles: readonly CreditRole[] = options.onlyActiveRoles
    ? parsed.activeRoles
    : NISO_CREDIT_ROLES;

  const maxAuthorChars = parsed.entries.reduce((max, entry) => {
    const labelLen = entry.author.length + (entry.orcid !== null ? 22 : 0);
    return Math.max(max, labelLen);
  }, 14);

  const leftMargin = Math.min(340, Math.max(160, maxAuthorChars * 7 + 28));
  const topMargin = 165;
  const rightSummaryWidth = 76;
  const bottomSummaryHeight = 68;

  const colCount = Math.max(1, displayedRoles.length);
  const rowCount = Math.max(1, parsed.entries.length);

  const gridWidth = colCount * cellSize;
  const gridHeight = rowCount * cellSize;
  const width = leftMargin + gridWidth + rightSummaryWidth;
  const height = topMargin + gridHeight + bottomSummaryHeight;

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
  );
  lines.push(
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="8" ry="8" />`,
  );
  lines.push(
    `  <text x="${leftMargin}" y="28" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="15" font-weight="700" fill="#0f172a">${escapeXml(title)}</text>`,
  );

  // Column headers (rotated -45 degrees)
  if (displayedRoles.length > 0) {
    for (let colIdx = 0; colIdx < displayedRoles.length; colIdx++) {
      const role = displayedRoles[colIdx]!;
      const cx = leftMargin + colIdx * cellSize + cellSize / 2;
      const cy = topMargin - 10;
      lines.push(
        `  <text x="${cx}" y="${cy}" transform="rotate(-45 ${cx} ${cy})" text-anchor="start" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11" font-weight="600" fill="#334155">${escapeXml(role)}</text>`,
      );
    }
  }

  // Right summary column header
  lines.push(
    `  <text x="${leftMargin + gridWidth + 28}" y="${topMargin - 10}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11" font-weight="700" fill="#0f172a">Roles</text>`,
  );

  if (parsed.entries.length === 0) {
    const emptyY = topMargin + cellSize / 2 + 4;
    lines.push(
      `  <rect x="${leftMargin}" y="${topMargin}" width="${gridWidth}" height="${cellSize}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />`,
    );
    lines.push(
      `  <text x="${leftMargin + gridWidth / 2}" y="${emptyY}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11" fill="#64748b">No author contributions parsed</text>`,
    );
  } else {
    for (let rowIdx = 0; rowIdx < parsed.entries.length; rowIdx++) {
      const entry = parsed.entries[rowIdx]!;
      const y = topMargin + rowIdx * cellSize;
      const textY = y + cellSize / 2 + 4;

      const authorLabel =
        entry.orcid !== null ? `${entry.author} [${entry.orcid}]` : entry.author;
      lines.push(
        `  <text x="${leftMargin - 10}" y="${textY}" text-anchor="end" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" font-weight="500" fill="#0f172a">${escapeXml(authorLabel)}</text>`,
      );

      for (let colIdx = 0; colIdx < displayedRoles.length; colIdx++) {
        const role = displayedRoles[colIdx]!;
        const x = leftMargin + colIdx * cellSize;
        const active = entry.roleFlags[role];
        const degree: ContributionDegree = entry.degrees[role] ?? "unspecified";
        const cellBg = active ? "#eff6ff" : "#f8fafc";

        lines.push(
          `  <g class="credit-cell" data-author="${escapeXml(entry.author)}" data-role="${escapeXml(role)}" data-active="${active ? "true" : "false"}" data-degree="${active ? degree : "none"}">`,
        );
        lines.push(
          `    <rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" fill="${cellBg}" stroke="#cbd5e1" stroke-width="1" />`,
        );
        if (active) {
          const cx = x + cellSize / 2;
          const cy = y + cellSize / 2;
          const radius =
            degree === "supporting"
              ? Math.max(4, Math.round(cellSize * 0.2))
              : Math.max(6, Math.round(cellSize * 0.28));
          const fill = degreeFillColor(degree);
          const tooltip =
            degree !== "unspecified"
              ? `${entry.author} — ${role} (${degree})`
              : `${entry.author} — ${role}`;
          lines.push(`    <title>${escapeXml(tooltip)}</title>`);
          lines.push(`    <circle cx="${cx}" cy="${cy}" r="${radius}" fill="${fill}" />`);
        }
        lines.push(`  </g>`);
      }

      // Per-author total role count
      lines.push(
        `  <text x="${leftMargin + gridWidth + 28}" y="${textY}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11" font-weight="600" fill="#1e293b">${entry.roleCount}</text>`,
      );
    }

    // Per-role column totals at bottom
    const totalsY = topMargin + gridHeight + 20;
    lines.push(
      `  <text x="${leftMargin - 10}" y="${totalsY}" text-anchor="end" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11" font-weight="700" fill="#334155">Authors / Role</text>`,
    );
    for (let colIdx = 0; colIdx < displayedRoles.length; colIdx++) {
      const role = displayedRoles[colIdx]!;
      const cx = leftMargin + colIdx * cellSize + cellSize / 2;
      const count = parsed.byRole[role].length;
      lines.push(
        `  <text x="${cx}" y="${totalsY}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11" font-weight="600" fill="#334155">${count}</text>`,
      );
    }
  }

  // Degree legend footer
  const legendY = height - 16;
  lines.push(
    `  <g class="credit-legend" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="10" fill="#475569">`,
  );
  lines.push(`    <circle cx="${leftMargin + 6}" cy="${legendY - 3}" r="5" fill="#1e40af" />`);
  lines.push(`    <text x="${leftMargin + 16}" y="${legendY}">Lead / Contributed</text>`);
  lines.push(`    <circle cx="${leftMargin + 126}" cy="${legendY - 3}" r="5" fill="#2563eb" />`);
  lines.push(`    <text x="${leftMargin + 136}" y="${legendY}">Equal</text>`);
  lines.push(`    <circle cx="${leftMargin + 182}" cy="${legendY - 3}" r="3.5" fill="#60a5fa" />`);
  lines.push(`    <text x="${leftMargin + 191}" y="${legendY}">Supporting</text>`);
  lines.push(`  </g>`);

  lines.push(`</svg>`);
  return lines.join("\n");
}
