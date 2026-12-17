/**
 * CAS Registry Number (CAS RN) Modulo-10 Checksum Validator & Scientific Text Extractor.
 *
 * Official CAS RN format: `NNNNNNN-NN-R`
 * - Prefix segment (`NNNNNNN`): 2 to 7 ASCII digits, strictly without a leading zero (`[1-9]\d{1,6}`).
 * - Middle segment (`NN`): exact 2 ASCII digits (`\d{2}`, leading zeros permitted, e.g. `50-00-0`).
 * - Check digit (`R`): exact 1 ASCII digit (`\d`) equal to `(sum_{i=1..k} i * d_i) mod 10`,
 *   where `d_1` is the rightmost digit of the middle segment and `d_k` is the leftmost digit
 *   of the prefix segment (`4 <= k <= 9`).
 */

export type CasRejectionReason =
  | "checksum_mismatch"
  | "leading_zero_prefix"
  | "invalid_prefix_length"
  | "invalid_middle_length"
  | "invalid_check_digit_length"
  | "malformed_format";

export interface CasChecksumComputation {
  /** Weighted right-to-left digit sum prior to modulo 10. */
  weightedSum: number;
  /** Expected CAS check digit (`weightedSum % 10`, integer in `0..9`). */
  checkDigit: number;
}

export interface CasValidationResult {
  /** True iff the input strictly satisfies `NNNNNNN-NN-R` format and modulo-10 checksum. */
  valid: boolean;
  /** Input string normalized with ASCII hyphens when hyphen-like separators are present. */
  normalized: string;
  /** First segment (`2..7` digits) when structurally parseable, otherwise `null`. */
  prefix: string | null;
  /** Middle segment (`2` digits) when structurally parseable, otherwise `null`. */
  middle: string | null;
  /** Parsed single trailing check digit (`0..9`) when present, otherwise `null`. */
  actualCheckDigit: number | null;
  /** Modulo-10 expected check digit (`0..9`) when `prefix` and `middle` are valid, otherwise `null`. */
  expectedCheckDigit: number | null;
  /** Modulo-10 weighted sum when `prefix` and `middle` are valid, otherwise `null`. */
  weightedSum: number | null;
  /** Rejection cause when `valid === false`. */
  reason?: CasRejectionReason;
}

export interface VerifiedCasMatch {
  /** Canonical verified CAS RN in ASCII `NNNNNNN-NN-R` format (e.g. `"7732-18-5"`). */
  cas: string;
  /** Exact substring matched in the source text (preserves original Unicode/ASCII hyphens). */
  raw: string;
  /** Zero-based inclusive start character index in `text`. */
  startIndex: number;
  /** Zero-based exclusive end character index in `text`. */
  endIndex: number;
  /** First segment (`2..7` digits, no leading zero). */
  prefix: string;
  /** Middle segment (`2` digits). */
  middle: string;
  /** Verified check digit (`0..9`). */
  checkDigit: number;
  /** Modulo-10 right-to-left weighted digit sum. */
  weightedSum: number;
  /** True when immediately preceded by an explicit CAS label (e.g. `CAS`, `CAS RN`, `CAS No.`). */
  hasCasContext: boolean;
}

export interface RejectedCasCandidate {
  /** Exact candidate substring matched in the source text. */
  raw: string;
  /** Candidate token with Unicode hyphens normalized to ASCII `-`. */
  normalized: string;
  /** Zero-based inclusive start character index in `text`. */
  startIndex: number;
  /** Zero-based exclusive end character index in `text`. */
  endIndex: number;
  /** Deterministic diagnostic reason explaining why the lookalike failed verification. */
  reason: CasRejectionReason;
  /** Expected modulo-10 check digit when `prefix` (`[1-9]\d{1,6}`) and `middle` (`\d{2}`) are valid. */
  expectedCheckDigit: number | null;
  /** Actual trailing single digit (`0..9`) when present, otherwise `null`. */
  actualCheckDigit: number | null;
  /** True when immediately preceded by an explicit CAS label (e.g. `CAS`, `CAS RN`, `CAS No.`). */
  hasCasContext: boolean;
}

export interface CasExtractionReport {
  /** Deduplicated canonical verified CAS RNs in order of first appearance. */
  valid: string[];
  /** Deduplicated normalized rejected CAS lookalikes (hallucinated or malformed) in order of first appearance. */
  invalid: string[];
  /** All verified CAS RN occurrences in document order. */
  verifiedMatches: VerifiedCasMatch[];
  /** All rejected malformed or checksum-failing CAS lookalike occurrences in document order. */
  rejectedCandidates: RejectedCasCandidate[];
}

const EXACT_CAS_STRUCTURAL_RE = /^(\d+)-(\d+)-(\d+)$/;
const UNICODE_HYPHEN_GLOBAL_RE = /[\u2010\u2011\u2012\u2013\u2212]/g;
const HYPHENATED_DIGIT_CHAIN_RE = /\d+(?:[-\u2010\u2011\u2012\u2013\u2212]\d+)+/g;

const CAS_CONTEXT_SUFFIX_RE =
  /\bCAS(?:\s+(?:Registry\s+(?:Number|No\.?)|Reg\.?\s*No\.?|RN|Number|No\.?))?\s*(?:#|:)*\s*[[(]?$/i;

const EC_CONTEXT_SUFFIX_RE =
  /\b(?:EC|EINECS|ELINCS|NLP)(?:\s+(?:Number|No\.?))?\s*(?:#|:)*\s*[[(]?$/i;

const DOI_PREFIX_SUFFIX_RE = /\b10\.\d{4,9}\/[^\s,;)\]"']*$/i;

const EXPLICIT_CAS_UNHYPHENATED_RE =
  /\bCAS(?:\s+(?:Registry\s+(?:Number|No\.?)|Reg\.?\s*No\.?|RN|Number|No\.?)\s*(?:#|:)*\s*|\s*(?:#|:)\s*)[[(]?(\d{5,10})(?![\dA-Za-z_.\-\u2010-\u2013\u2212])/gi;

const LEFT_WORD_CHAR_RE = /[A-Za-z0-9_]$/;
const LEFT_HYPHEN_ATTACHED_RE = /[A-Za-z0-9_][-\u2010\u2011\u2012\u2013\u2212]$/;
const LEFT_DECIMAL_RE = /\d\.$/;

const RIGHT_WORD_CHAR_RE = /^[A-Za-z0-9_]/;
const RIGHT_HYPHEN_ATTACHED_RE = /^[-\u2010\u2011\u2012\u2013\u2212][A-Za-z0-9_]/;
const RIGHT_DECIMAL_RE = /^\.\d/;

/**
 * Computes the right-to-left modulo-10 weighted sum and check digit for the
 * `4..9` digits preceding the CAS check digit (`prefix + middle`).
 *
 * Returns `null` if `digitsBeforeCheck` is not `4..9` ASCII digits or starts with `'0'`.
 */
export function computeCasChecksum(digitsBeforeCheck: string): CasChecksumComputation | null {
  if (typeof digitsBeforeCheck !== "string") {
    return null;
  }
  if (!/^[1-9]\d{3,8}$/.test(digitsBeforeCheck)) {
    return null;
  }

  let weightedSum = 0;
  const len = digitsBeforeCheck.length;
  for (let i = 0; i < len; i += 1) {
    const digit = digitsBeforeCheck.charCodeAt(len - 1 - i) - 48;
    const weight = i + 1;
    weightedSum += digit * weight;
  }

  return {
    weightedSum,
    checkDigit: weightedSum % 10,
  };
}

/**
 * Validates a single CAS Registry Number candidate string with detailed diagnostics.
 * Requires strict ASCII `NNNNNNN-NN-R` structure (no surrounding whitespace or Unicode dashes).
 */
export function validateCasNumber(cas: string): CasValidationResult {
  if (typeof cas !== "string") {
    return {
      valid: false,
      normalized: "",
      prefix: null,
      middle: null,
      actualCheckDigit: null,
      expectedCheckDigit: null,
      weightedSum: null,
      reason: "malformed_format",
    };
  }

  const normalized = cas.replace(UNICODE_HYPHEN_GLOBAL_RE, "-");
  const structMatch = EXACT_CAS_STRUCTURAL_RE.exec(cas);
  if (!structMatch) {
    return {
      valid: false,
      normalized,
      prefix: null,
      middle: null,
      actualCheckDigit: null,
      expectedCheckDigit: null,
      weightedSum: null,
      reason: "malformed_format",
    };
  }

  const [, prefix, middle, check] = structMatch;
  const actualCheckDigit = check.length === 1 ? Number(check) : null;

  if (prefix.length < 2 || prefix.length > 7) {
    return {
      valid: false,
      normalized,
      prefix,
      middle: middle.length === 2 ? middle : null,
      actualCheckDigit,
      expectedCheckDigit: null,
      weightedSum: null,
      reason: "invalid_prefix_length",
    };
  }

  if (middle.length !== 2) {
    return {
      valid: false,
      normalized,
      prefix,
      middle: null,
      actualCheckDigit,
      expectedCheckDigit: null,
      weightedSum: null,
      reason: "invalid_middle_length",
    };
  }

  if (prefix.startsWith("0")) {
    return {
      valid: false,
      normalized,
      prefix,
      middle,
      actualCheckDigit,
      expectedCheckDigit: null,
      weightedSum: null,
      reason: "leading_zero_prefix",
    };
  }

  const checksum = computeCasChecksum(prefix + middle);
  const expectedCheckDigit = checksum ? checksum.checkDigit : null;
  const weightedSum = checksum ? checksum.weightedSum : null;

  if (check.length !== 1) {
    return {
      valid: false,
      normalized,
      prefix,
      middle,
      actualCheckDigit: null,
      expectedCheckDigit,
      weightedSum,
      reason: "invalid_check_digit_length",
    };
  }

  if (actualCheckDigit !== expectedCheckDigit) {
    return {
      valid: false,
      normalized,
      prefix,
      middle,
      actualCheckDigit,
      expectedCheckDigit,
      weightedSum,
      reason: "checksum_mismatch",
    };
  }

  return {
    valid: true,
    normalized,
    prefix,
    middle,
    actualCheckDigit,
    expectedCheckDigit,
    weightedSum,
  };
}

/**
 * Verifies exact `NNNNNNN-NN-R` CAS Registry Number syntax (`[1-9]\d{1,6}-\d{2}-\d`)
 * and modulo-10 right-to-left weighted check digit.
 */
export function isValidCasNumber(cas: string): boolean {
  return validateCasNumber(cas).valid;
}

function isIsoCalendarDate(yearStr: string, monthStr: string, dayStr: string): boolean {
  if (yearStr.length !== 4 || monthStr.length !== 2 || dayStr.length !== 2) {
    return false;
  }
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (year < 1900 || year > 2099 || month < 1 || month > 12 || day < 1) {
    return false;
  }

  const daysByMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDay = month === 2 && isLeapYear ? 29 : daysByMonth[month - 1];

  return day <= maxDay;
}

function hasCleanTokenBoundaries(text: string, startIndex: number, endIndex: number): boolean {
  const beforeWindow = text.slice(Math.max(0, startIndex - 80), startIndex);
  if (
    LEFT_WORD_CHAR_RE.test(beforeWindow) ||
    LEFT_HYPHEN_ATTACHED_RE.test(beforeWindow) ||
    LEFT_DECIMAL_RE.test(beforeWindow) ||
    DOI_PREFIX_SUFFIX_RE.test(beforeWindow)
  ) {
    return false;
  }

  const afterWindow = text.slice(endIndex, Math.min(text.length, endIndex + 4));
  if (
    RIGHT_WORD_CHAR_RE.test(afterWindow) ||
    RIGHT_HYPHEN_ATTACHED_RE.test(afterWindow) ||
    RIGHT_DECIMAL_RE.test(afterWindow)
  ) {
    return false;
  }

  return true;
}

/**
 * Extracts CAS Registry Numbers from scientific text, separating modulo-10 verified
 * CAS RNs from hallucinated checksum mismatches and structurally malformed lookalikes
 * while filtering out non-CAS constructs (ISO dates, DOIs, ORCIDs, EC/EINECS IDs,
 * IUPAC chemical locants, catalog numbers, and phone numbers).
 */
export function extractVerifiedCasNumbers(text: string): CasExtractionReport {
  if (typeof text !== "string" || text.length === 0) {
    return {
      valid: [],
      invalid: [],
      verifiedMatches: [],
      rejectedCandidates: [],
    };
  }

  const verifiedMatches: VerifiedCasMatch[] = [];
  const rejectedCandidates: RejectedCasCandidate[] = [];
  const occupiedSpans: Array<{ start: number; end: number }> = [];

  HYPHENATED_DIGIT_CHAIN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = HYPHENATED_DIGIT_CHAIN_RE.exec(text)) !== null) {
    const raw = match[0];
    const startIndex = match.index;
    const endIndex = startIndex + raw.length;

    if (!hasCleanTokenBoundaries(text, startIndex, endIndex)) {
      continue;
    }

    occupiedSpans.push({ start: startIndex, end: endIndex });

    const contextBefore = text.slice(Math.max(0, startIndex - 48), startIndex);
    const hasCasContext = CAS_CONTEXT_SUFFIX_RE.test(contextBefore);
    const hasEcContext = !hasCasContext && EC_CONTEXT_SUFFIX_RE.test(contextBefore);

    const normalized = raw.replace(UNICODE_HYPHEN_GLOBAL_RE, "-");
    const segments = normalized.split("-");

    if (segments.length === 3) {
      const [prefix, middle, check] = segments;
      const prefixValidLen = prefix.length >= 2 && prefix.length <= 7;
      const middleValidLen = middle.length === 2;
      const checkValidLen = check.length === 1;

      if (prefixValidLen && middleValidLen && checkValidLen) {
        const actualCheckDigit = Number(check);
        if (prefix.startsWith("0")) {
          rejectedCandidates.push({
            raw,
            normalized,
            startIndex,
            endIndex,
            reason: "leading_zero_prefix",
            expectedCheckDigit: null,
            actualCheckDigit,
            hasCasContext,
          });
          continue;
        }

        const checksum = computeCasChecksum(prefix + middle);
        if (checksum && actualCheckDigit === checksum.checkDigit) {
          verifiedMatches.push({
            cas: normalized,
            raw,
            startIndex,
            endIndex,
            prefix,
            middle,
            checkDigit: actualCheckDigit,
            weightedSum: checksum.weightedSum,
            hasCasContext,
          });
        } else {
          rejectedCandidates.push({
            raw,
            normalized,
            startIndex,
            endIndex,
            reason: "checksum_mismatch",
            expectedCheckDigit: checksum ? checksum.checkDigit : null,
            actualCheckDigit,
            hasCasContext,
          });
        }
        continue;
      }

      if (!prefixValidLen && middleValidLen && checkValidLen) {
        rejectedCandidates.push({
          raw,
          normalized,
          startIndex,
          endIndex,
          reason: "invalid_prefix_length",
          expectedCheckDigit: null,
          actualCheckDigit: Number(check),
          hasCasContext,
        });
        continue;
      }

      if (
        prefixValidLen &&
        !middleValidLen &&
        checkValidLen &&
        (hasCasContext || middle.length === 1 || middle.length === 3)
      ) {
        if (hasEcContext && prefix.length === 3 && middle.length === 3) {
          continue;
        }
        rejectedCandidates.push({
          raw,
          normalized,
          startIndex,
          endIndex,
          reason: "invalid_middle_length",
          expectedCheckDigit: null,
          actualCheckDigit: Number(check),
          hasCasContext,
        });
        continue;
      }

      if (
        prefixValidLen &&
        middleValidLen &&
        !checkValidLen &&
        (hasCasContext || check.length === 2)
      ) {
        if (!hasCasContext && isIsoCalendarDate(prefix, middle, check)) {
          continue;
        }
        const checksum = prefix.startsWith("0") ? null : computeCasChecksum(prefix + middle);
        rejectedCandidates.push({
          raw,
          normalized,
          startIndex,
          endIndex,
          reason: "invalid_check_digit_length",
          expectedCheckDigit: checksum ? checksum.checkDigit : null,
          actualCheckDigit: null,
          hasCasContext,
        });
        continue;
      }

      if (hasCasContext) {
        rejectedCandidates.push({
          raw,
          normalized,
          startIndex,
          endIndex,
          reason: "malformed_format",
          expectedCheckDigit: null,
          actualCheckDigit: checkValidLen ? Number(check) : null,
          hasCasContext: true,
        });
      }
      continue;
    }

    if (hasCasContext) {
      rejectedCandidates.push({
        raw,
        normalized,
        startIndex,
        endIndex,
        reason: "malformed_format",
        expectedCheckDigit: null,
        actualCheckDigit: null,
        hasCasContext: true,
      });
    }
  }

  EXPLICIT_CAS_UNHYPHENATED_RE.lastIndex = 0;
  let unhyphenatedMatch: RegExpExecArray | null;

  while ((unhyphenatedMatch = EXPLICIT_CAS_UNHYPHENATED_RE.exec(text)) !== null) {
    const digits = unhyphenatedMatch[1];
    const fullMatch = unhyphenatedMatch[0];
    const digitOffsetInMatch = fullMatch.lastIndexOf(digits);
    const startIndex = unhyphenatedMatch.index + digitOffsetInMatch;
    const endIndex = startIndex + digits.length;

    const overlapsExisting = occupiedSpans.some(
      (span) => startIndex < span.end && endIndex > span.start,
    );
    if (overlapsExisting) {
      continue;
    }

    rejectedCandidates.push({
      raw: digits,
      normalized: digits,
      startIndex,
      endIndex,
      reason: "malformed_format",
      expectedCheckDigit: null,
      actualCheckDigit: null,
      hasCasContext: true,
    });
  }

  rejectedCandidates.sort((a, b) => a.startIndex - b.startIndex);

  const valid: string[] = [];
  const seenValid = new Set<string>();
  for (const item of verifiedMatches) {
    if (!seenValid.has(item.cas)) {
      seenValid.add(item.cas);
      valid.push(item.cas);
    }
  }

  const invalid: string[] = [];
  const seenInvalid = new Set<string>();
  for (const item of rejectedCandidates) {
    if (!seenInvalid.has(item.normalized)) {
      seenInvalid.add(item.normalized);
      invalid.push(item.normalized);
    }
  }

  return {
    valid,
    invalid,
    verifiedMatches,
    rejectedCandidates,
  };
}
