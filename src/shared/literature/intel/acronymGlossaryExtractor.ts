/**
 * Academic Paper Acronym-Definition Aligner (Schwartz-Hearst Backward Character-Alignment).
 *
 * Implements the Schwartz & Hearst (2003) backward character-alignment algorithm enhanced
 * with word/subword boundary scoring, multi-page `[p.X]` first-definition provenance tracking,
 * and cross-page definition conflict detection for both `Long Form (LF)` and `LF (Long Form)`
 * parenthetical patterns.
 */

export interface PaperPageInput {
  pageNumber: number;
  text: string;
}

export type AlignmentPattern = "long_first" | "short_first";

export interface AcronymExtractorOptions {
  /** Normalize plural acronym/definition variants (`MOFs` <-> `MOF`) when grouping and detecting conflicts (default: true). */
  normalizePlurals?: boolean;
  /** Minimum character length of an acronym candidate (default: 2). */
  minAcronymLength?: number;
  /** Maximum character length of an acronym candidate (default: 12). */
  maxAcronymLength?: number;
}

export interface SchwartzHearstAlignment {
  shortForm: string;
  longForm: string;
  pattern: AlignmentPattern;
  score: number;
  /** Character offsets within `longForm` matched by each aligned alphanumeric character of `shortForm`. */
  characterIndices: number[];
  /** True when a trailing lowercase plural `s` on `shortForm` was omitted to align a singular `longForm`. */
  usedPluralFallback?: boolean;
}

export interface AcronymDefinitionOccurrence {
  acronym: string;
  canonicalAcronym: string;
  longForm: string;
  normalizedLongForm: string;
  pageNumber: number;
  /** Formatted provenance marker `[p.X]`. */
  provenanceTag: string;
  pattern: AlignmentPattern;
  matchedText: string;
  alignmentScore: number;
  characterIndices: number[];
}

export interface AcronymConflictingDefinition {
  longForm: string;
  normalizedLongForm: string;
  pageNumber: number;
  provenanceTag: string;
  pattern: AlignmentPattern;
  matchedText: string;
}

export interface AcronymConflict {
  acronym: string;
  primaryLongForm: string;
  primaryPageNumber: number;
  primaryProvenanceTag: string;
  conflictingDefinitions: AcronymConflictingDefinition[];
}

export interface AcronymGlossaryEntry {
  acronym: string;
  longForm: string;
  firstDefinedPage: number;
  /** First-definition page provenance formatted as `[p.X]`. */
  provenance: string;
  /** Human-readable glossary item with `[p.X]` provenance, e.g. `"LF: Long Form [p.1]"`. */
  formattedEntry: string;
  firstPattern: AlignmentPattern;
  hasConflict: boolean;
  conflictingLongForms: string[];
  occurrences: AcronymDefinitionOccurrence[];
}

export interface AcronymGlossaryResult {
  entries: AcronymGlossaryEntry[];
  conflicts: AcronymConflict[];
  occurrences: AcronymDefinitionOccurrence[];
  formattedGlossary: string[];
}

interface WordSpan {
  raw: string;
  cleanLower: string;
  start: number;
  end: number;
}

type BoundaryClass = "word_start" | "subword_start" | "camel_upper" | "internal";

const CONNECTOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "or",
  "per",
  "the",
  "to",
  "via",
  "with",
  "&",
]);

const FORBIDDEN_LEADING_WORDS = new Set([
  "a",
  "also",
  "although",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "between",
  "both",
  "but",
  "by",
  "can",
  "could",
  "during",
  "each",
  "either",
  "for",
  "from",
  "had",
  "has",
  "have",
  "here",
  "however",
  "if",
  "into",
  "is",
  "it",
  "its",
  "may",
  "might",
  "more",
  "most",
  "neither",
  "nor",
  "not",
  "of",
  "on",
  "only",
  "or",
  "other",
  "our",
  "over",
  "see",
  "several",
  "should",
  "since",
  "so",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "thus",
  "to",
  "under",
  "using",
  "via",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "whereas",
  "which",
  "while",
  "who",
  "whose",
  "with",
  "within",
  "without",
  "would",
]);

const TRAILING_DOMAIN_HEAD_NOUNS = new Set([
  "spectroscopy",
  "spectrometry",
  "microscopy",
  "chromatography",
  "diffraction",
  "calorimetry",
  "voltammetry",
  "thermometry",
]);

const BANNED_REFERENCE_PREFIX_RE =
  /^(?:fig|figs|figure|figures|tab|table|tables|eq|eqn|eqs|equation|equations|scheme|schemes|sec|section|sections|ch|chap|chapter|ref|refs|appendix|p|pp)\b/i;

const PURE_ROMAN_NUMERAL_RE = /^(?:II|III|IV|VI|VII|VIII|IX|XI|XII)$/;

const CHEMICAL_LOCANT_PREFIX_RE =
  /^(?:[0-9NOPSα-ωΑ-ΩdDlLpmors]|cis|trans|tert|sec|iso|neo|ortho|meta|para)(?:,[0-9NOPSα-ωΑ-ΩdDlLpmors])*$/i;

const INVARIANT_SINGULAR_WORDS = new Set([
  "analysis",
  "apparatus",
  "aqueous",
  "basis",
  "bias",
  "biomass",
  "catalysis",
  "chaos",
  "class",
  "compass",
  "continuous",
  "corpus",
  "crisis",
  "cross",
  "diagnosis",
  "electrolysis",
  "emphasis",
  "excess",
  "focus",
  "gas",
  "glass",
  "glycolysis",
  "heterogeneous",
  "homogeneous",
  "hydrolysis",
  "hypothesis",
  "kinetics",
  "lens",
  "locus",
  "loss",
  "mass",
  "mathematics",
  "mechanics",
  "metathesis",
  "modulus",
  "nucleus",
  "optics",
  "osmosis",
  "pass",
  "phase",
  "phosphorus",
  "photolysis",
  "physics",
  "porous",
  "process",
  "progress",
  "prognosis",
  "pyrolysis",
  "radius",
  "series",
  "species",
  "statistics",
  "status",
  "stimulus",
  "stress",
  "synthesis",
  "thermodynamics",
  "thesis",
  "virus",
]);

const IRREGULAR_PLURALS: Readonly<Record<string, string>> = {
  analyses: "analysis",
  axes: "axis",
  bases: "basis",
  criteria: "criterion",
  diagnoses: "diagnosis",
  foci: "focus",
  formulae: "formula",
  hypotheses: "hypothesis",
  indices: "index",
  matrices: "matrix",
  media: "medium",
  nuclei: "nucleus",
  phenomena: "phenomenon",
  radii: "radius",
  spectra: "spectrum",
  stimuli: "stimulus",
  syntheses: "synthesis",
  theses: "thesis",
  vertices: "vertex",
};

function isAsciiAlnum(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

function formatProvenanceTag(pageNumber: number): string {
  return `[p.${pageNumber}]`;
}

/**
 * Validates whether a candidate token or two-token phrase satisfies Schwartz-Hearst
 * and academic acronym structural constraints.
 */
export function isValidShortForm(
  candidate: string,
  options?: AcronymExtractorOptions,
): boolean {
  const minLen = options?.minAcronymLength ?? 2;
  const maxLen = options?.maxAcronymLength ?? 12;
  const trimmed = candidate.trim();

  if (trimmed.length < minLen || trimmed.length > maxLen) {
    return false;
  }

  if (!/^[A-Za-z0-9][A-Za-z0-9\-/+' ]*[A-Za-z0-9]$/.test(trimmed)) {
    return false;
  }

  if (!/[A-Z]/.test(trimmed)) {
    return false;
  }

  if (BANNED_REFERENCE_PREFIX_RE.test(trimmed)) {
    return false;
  }

  if (/^(?:19|20)\d{2}[a-z]?$/i.test(trimmed)) {
    return false;
  }

  const tokens = trimmed.split(/\s+/);
  if (tokens.length > 2) {
    return false;
  }

  if (tokens.length === 1) {
    // Reject ordinary capitalized English words >= 5 chars (e.g. "Method", "Theory", "Figure")
    if (/^[A-Z][a-z]{4,}$/.test(trimmed)) {
      return false;
    }
    return true;
  }

  // Two-token short forms (e.g. "1H NMR", "UV Vis", "FT IR"):
  // each token must be concise and at least one token must carry >=2 uppercase/digit characters.
  const [first, second] = tokens;
  if (first.length > 5 || second.length > 5) {
    return false;
  }
  if (!/[A-Z0-9]/.test(first) || !/[A-Z0-9]/.test(second)) {
    return false;
  }
  const countUpperOrDigit = (s: string): number =>
    (s.match(/[A-Z0-9]/g) ?? []).length;
  return countUpperOrDigit(first) >= 2 || countUpperOrDigit(second) >= 2;
}

function tokenizeWords(text: string): WordSpan[] {
  const words: WordSpan[] = [];
  const re = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const raw = match[0];
    const cleanLower = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "").toLowerCase();
    words.push({
      raw,
      cleanLower,
      start: match.index,
      end: match.index + raw.length,
    });
  }
  return words;
}

function boundaryScore(cls: BoundaryClass): number {
  switch (cls) {
    case "word_start":
      return 10;
    case "subword_start":
      return 9;
    case "camel_upper":
      return 7;
    case "internal":
      return 2;
  }
}

function hasBalancedDelimiters(s: string): boolean {
  let parens = 0;
  let brackets = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") parens++;
    else if (ch === ")") {
      parens--;
      if (parens < 0) return false;
    } else if (ch === "[") brackets++;
    else if (ch === "]") {
      brackets--;
      if (brackets < 0) return false;
    }
  }
  return parens === 0 && brackets === 0;
}

function trimLongFormSurface(raw: string): { text: string; leadingTrimmed: number } {
  let start = 0;
  let end = raw.length;

  while (start < end && /^[\s"'“‘`[,;:]/.test(raw[start])) {
    start++;
  }
  while (end > start && /[\s"'”’`,;:]$/.test(raw[end - 1])) {
    end--;
  }

  // Strip an outer unmatched '(' at the very start if not closed within the slice
  if (start < end && raw[start] === "(" && !hasBalancedDelimiters(raw.slice(start, end))) {
    start++;
  }
  // Strip an outer unmatched ')' at the very end if not opened within the slice
  if (end > start && raw[end - 1] === ")" && !hasBalancedDelimiters(raw.slice(start, end))) {
    end--;
  }

  return { text: raw.slice(start, end), leadingTrimmed: start };
}

function containsShortFormAsStandaloneToken(longForm: string, shortForm: string): boolean {
  const sfNorm = shortForm.trim().toLowerCase();
  const sfBase = sfNorm.replace(/s$/, "");
  const tokens = longForm.split(/[\s]+/);
  for (const tok of tokens) {
    const cleaned = tok.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
    const lower = cleaned.toLowerCase();
    if (lower === sfNorm) {
      return true;
    }
    if (sfNorm.length >= 3 && /^[A-Z0-9-]+s$/.test(shortForm) && lower === sfBase && /^[A-Z]/.test(cleaned)) {
      return true;
    }
  }
  return false;
}

function runAlignmentDp(
  shortForm: string,
  sfChars: readonly string[],
  windowText: string,
  mode: AlignmentPattern,
): SchwartzHearstAlignment | null {
  const words = tokenizeWords(windowText);
  if (words.length === 0) {
    return null;
  }

  const k = sfChars.length;
  const maxWords = Math.min(k + 5, k * 2);

  if (mode === "short_first" && words.length > maxWords) {
    return null;
  }

  const startWordIdx = mode === "long_first" ? Math.max(0, words.length - maxWords) : 0;
  const sliceOffset = words[startWordIdx].start;
  const text = windowText.slice(sliceOffset, words[words.length - 1].end);
  const localWords = tokenizeWords(text);
  const W = localWords.length;
  if (W === 0) {
    return null;
  }

  const L = text.length;
  const wordOf = new Int32Array(L).fill(-1);
  const boundaryOf: BoundaryClass[] = new Array<BoundaryClass>(L).fill("internal");
  const validFirstStart = new Uint8Array(L);

  for (let w = 0; w < W; w++) {
    const span = localWords[w];
    let seenAlnumInWord = false;
    for (let i = span.start; i < span.end; i++) {
      wordOf[i] = w;
      const ch = text[i];
      if (!isAsciiAlnum(ch)) {
        continue;
      }
      if (!seenAlnumInWord) {
        boundaryOf[i] = "word_start";
        validFirstStart[i] = 1;
        seenAlnumInWord = true;
      } else {
        const prev = text[i - 1];
        if (prev === "-" || prev === "/" || prev === "–" || prev === "—" || prev === "(" || prev === ",") {
          boundaryOf[i] = "subword_start";
          // Allow chemical locants (e.g. N,N-dimethylformamide, tert-butyloxycarbonyl, β-nicotinamide)
          if (prev === "-" || prev === "–") {
            const prefix = text.slice(span.start, i - 1).replace(/^[^A-Za-z0-9α-ωΑ-Ω]+/, "");
            if (CHEMICAL_LOCANT_PREFIX_RE.test(prefix)) {
              validFirstStart[i] = 1;
            }
          }
        } else if (/[A-Z]/.test(ch) && /[a-z]/.test(prev)) {
          boundaryOf[i] = "camel_upper";
        } else {
          boundaryOf[i] = "internal";
        }
      }
    }
  }

  // Precompute cumulative connector/content word counts to evaluate skipped words in O(1)
  const isConnector = localWords.map((w) => CONNECTOR_WORDS.has(w.cleanLower));

  interface DpCell {
    score: number;
    prevIdx: number;
    firstIdx: number;
    boundaryHits: number;
    skippedContent: number;
  }

  let prevLayer: (DpCell | null)[] = new Array<DpCell | null>(L).fill(null);

  // Base layer m = 0 (first alphanumeric character of shortForm)
  const firstTarget = sfChars[0];
  for (let i = 0; i < L; i++) {
    const w = wordOf[i];
    if (w < 0 || validFirstStart[i] !== 1) {
      continue;
    }
    if (mode === "short_first" && w !== 0) {
      continue;
    }
    if (text[i].toLowerCase() !== firstTarget) {
      continue;
    }
    const firstWordLower = localWords[w].cleanLower;
    if (FORBIDDEN_LEADING_WORDS.has(firstWordLower)) {
      continue;
    }
    const cls = boundaryOf[i];
    const isBoundary = cls !== "internal" ? 1 : 0;
    // Slight rightmost tie-breaker (`i * 1e-5`) reflects Schwartz-Hearst backward scan preference
    prevLayer[i] = {
      score: boundaryScore(cls) - 1 + i * 1e-5,
      prevIdx: -1,
      firstIdx: i,
      boundaryHits: isBoundary,
      skippedContent: 0,
    };
  }

  const backPointers: Int32Array[] = [];

  for (let m = 1; m < k; m++) {
    const target = sfChars[m];
    const nextLayer: (DpCell | null)[] = new Array<DpCell | null>(L).fill(null);
    const ptrs = new Int32Array(L).fill(-1);

    for (let q = m; q < L; q++) {
      const wq = wordOf[q];
      if (wq < 0 || text[q].toLowerCase() !== target) {
        continue;
      }
      const cls = boundaryOf[q];
      const qScore = boundaryScore(cls) + q * 1e-6;
      const qBoundary = cls !== "internal" ? 1 : 0;

      let best: DpCell | null = null;
      let bestP = -1;

      for (let p = m - 1; p < q; p++) {
        const cand = prevLayer[p];
        if (cand === null) {
          continue;
        }
        const wp = wordOf[p];
        let transitionPenalty = 0;
        let newlySkippedContent = 0;

        if (wq > wp) {
          // Entering word wq (-1) plus any words strictly between wp and wq
          transitionPenalty -= 1;
          for (let skippedW = wp + 1; skippedW < wq; skippedW++) {
            transitionPenalty -= 1;
            if (!isConnector[skippedW]) {
              transitionPenalty -= 6;
              newlySkippedContent++;
            }
          }
        }

        const totalSkippedContent = cand.skippedContent + newlySkippedContent;
        if (totalSkippedContent > 1) {
          continue;
        }

        const totalScore = cand.score + qScore + transitionPenalty;
        if (
          best === null ||
          totalScore > best.score + 1e-9 ||
          (Math.abs(totalScore - best.score) <= 1e-9 && cand.firstIdx > best.firstIdx)
        ) {
          best = {
            score: totalScore,
            prevIdx: p,
            firstIdx: cand.firstIdx,
            boundaryHits: cand.boundaryHits + qBoundary,
            skippedContent: totalSkippedContent,
          };
          bestP = p;
        }
      }

      if (best !== null) {
        nextLayer[q] = best;
        ptrs[q] = bestP;
      }
    }

    backPointers.push(ptrs);
    prevLayer = nextLayer;
  }

  // Select optimal end position q for character k - 1
  const isPureRoman = PURE_ROMAN_NUMERAL_RE.test(shortForm.trim());
  let winnerEnd = -1;
  let winnerCell: DpCell | null = null;
  let winnerFinalScore = -Infinity;

  for (let q = k - 1; q < L; q++) {
    const cell = prevLayer[q];
    if (cell === null) {
      continue;
    }
    const wq = wordOf[q];
    let trailingPenalty = 0;
    let totalSkipped = cell.skippedContent;

    if (wq === W - 1) {
      // Exact terminal word match
    } else if (
      mode === "long_first" &&
      wq === W - 2 &&
      TRAILING_DOMAIN_HEAD_NOUNS.has(localWords[W - 1].cleanLower)
    ) {
      // Allow at most 1 trailing domain head noun (e.g. "energy-dispersive X-ray spectroscopy (EDX)")
      totalSkipped += 1;
      trailingPenalty -= 7;
    } else {
      continue;
    }

    if (totalSkipped > 1) {
      continue;
    }

    const startW = wordOf[cell.firstIdx];
    const spanWordCount = W - startW;

    // Precision filters:
    // 1. Multi-word long forms require at least 2 boundary matches (word/subword/camelCase starts).
    if (spanWordCount >= 2 && cell.boundaryHits < 2) {
      continue;
    }
    // 2. Roman numerals (e.g. II, III, IV) require every character to hit a boundary to avoid false positives.
    if (isPureRoman && cell.boundaryHits < k) {
      continue;
    }

    const finalScore = cell.score + trailingPenalty;
    if (
      winnerCell === null ||
      finalScore > winnerFinalScore + 1e-9 ||
      (Math.abs(finalScore - winnerFinalScore) <= 1e-9 && cell.firstIdx > winnerCell.firstIdx)
    ) {
      winnerEnd = q;
      winnerCell = cell;
      winnerFinalScore = finalScore;
    }
  }

  if (winnerCell === null || winnerEnd < 0) {
    return null;
  }

  // Reconstruct character indices in `text`
  const rawIndices = new Array<number>(k);
  let curr = winnerEnd;
  for (let m = k - 1; m >= 1; m--) {
    rawIndices[m] = curr;
    curr = backPointers[m - 1][curr];
  }
  rawIndices[0] = curr;

  const startWord = localWords[wordOf[rawIndices[0]]];
  const endWord = localWords[W - 1];
  const rawSlice = text.slice(startWord.start, endWord.end);
  const { text: cleanLongForm, leadingTrimmed } = trimLongFormSurface(rawSlice);

  if (
    cleanLongForm.length <= shortForm.trim().length ||
    cleanLongForm.toLowerCase() === shortForm.trim().toLowerCase() ||
    !hasBalancedDelimiters(cleanLongForm) ||
    containsShortFormAsStandaloneToken(cleanLongForm, shortForm)
  ) {
    return null;
  }

  const baseShift = startWord.start + leadingTrimmed;
  const shiftedIndices = rawIndices.map((idx) => idx - baseShift);
  if (shiftedIndices.some((idx) => idx < 0 || idx >= cleanLongForm.length)) {
    return null;
  }

  return {
    shortForm: shortForm.trim(),
    longForm: cleanLongForm,
    pattern: mode,
    score: Math.round(winnerFinalScore * 1000) / 1000,
    characterIndices: shiftedIndices,
  };
}

/**
 * Aligns a candidate `shortForm` against `candidateText` using the Schwartz-Hearst
 * backward character-alignment algorithm with word/subword boundary DP disambiguation.
 */
export function alignSchwartzHearstLongForm(
  shortForm: string,
  candidateText: string,
  mode: AlignmentPattern = "long_first",
): SchwartzHearstAlignment | null {
  const sfTrimmed = shortForm.trim();
  const normalizedCandidate = candidateText.replace(/\s+/g, " ").trim();
  if (!sfTrimmed || !normalizedCandidate) {
    return null;
  }

  const sfChars: string[] = [];
  for (let i = 0; i < sfTrimmed.length; i++) {
    if (isAsciiAlnum(sfTrimmed[i])) {
      sfChars.push(sfTrimmed[i].toLowerCase());
    }
  }

  if (sfChars.length < 2) {
    return null;
  }

  const direct = runAlignmentDp(sfTrimmed, sfChars, normalizedCandidate, mode);
  if (direct !== null) {
    return direct;
  }

  // Fallback for plural acronym paired with singular long form (e.g. "metal-organic framework (MOFs)")
  if (sfChars.length >= 3 && /[A-Z]s$/.test(sfTrimmed)) {
    const fallback = runAlignmentDp(sfTrimmed, sfChars.slice(0, -1), normalizedCandidate, mode);
    if (fallback !== null) {
      return { ...fallback, usedPluralFallback: true };
    }
  }

  return null;
}

function singularizeWord(word: string): string {
  if (word.length <= 3 || INVARIANT_SINGULAR_WORDS.has(word)) {
    return word;
  }
  const irregular = IRREGULAR_PLURALS[word];
  if (irregular !== undefined) {
    return irregular;
  }
  if (word.endsWith("ies") && word.length > 4) {
    return `${word.slice(0, -3)}y`;
  }
  if (/(?:xes|ches|shes|sses)$/.test(word)) {
    return word.slice(0, -2);
  }
  if (word.endsWith("s") && !/(?:ss|us|is|as|os)$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
}

function isPluralWord(wordLower: string): boolean {
  const cleaned = wordLower.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  return singularizeWord(cleaned) !== cleaned;
}

/**
 * Normalizes a Long Form for equivalence & conflict comparison (case-folding,
 * hyphen/dash normalization, whitespace collapsing, and optional plural normalization).
 */
export function normalizeLongFormForComparison(
  longForm: string,
  normalizePlurals = true,
): string {
  const collapsed = longForm
    .toLowerCase()
    .replace(/[‐‑‒–—−-]/g, " ")
    .replace(/['’"`]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalizePlurals || !collapsed) {
    return collapsed;
  }

  return collapsed
    .split(" ")
    .map((tok) => singularizeWord(tok))
    .join(" ");
}

function deriveCanonicalAcronym(
  shortForm: string,
  longForm: string,
  normalizePlurals: boolean,
  usedPluralFallback = false,
): string {
  const trimmed = shortForm.trim().replace(/\s+/g, " ");
  if (!normalizePlurals) {
    return trimmed;
  }
  // Normalize trailing lowercase plural 's' on uppercase-ending acronyms (e.g. "MOFs" -> "MOF", "CNNs" -> "CNN")
  // only when the aligned long form is plural or the trailing 's' required plural fallback alignment.
  if (trimmed.length >= 3 && /[A-Z]s$/.test(trimmed)) {
    const words = longForm.trim().split(/\s+/);
    const lastWord = words[words.length - 1]?.toLowerCase() ?? "";
    if (usedPluralFallback || isPluralWord(lastWord)) {
      return trimmed.slice(0, -1);
    }
  }
  return trimmed;
}

function cleanShortFirstInner(rawInner: string): string {
  let s = rawInner.replace(/\s+/g, " ").trim();
  s = s.replace(/^(?:i\.e\.?,?\s+|stands\s+for\s+|short\s+for\s+|abbreviating\s+|denoting\s+|meaning\s+)/i, "");
  s = s.replace(/\s*;\s*.*$/, "");
  s = s.replace(/,\s*(?:see|cf\.?|section|sec\.?|fig\.?|figure|table|eq\.?)\b.*$/i, "");
  return s.trim();
}

function cleanLongFirstInner(rawInner: string): string {
  let s = rawInner.replace(/\s+/g, " ").trim();
  s = s.replace(
    /^(?:hereafter|hereinafter|abbreviated\s+as|abbreviated|denoted\s+as|denoted|shortened\s+to|referred\s+to\s+as)\s+/i,
    "",
  );
  s = s.replace(/\s*;\s*.*$/, "");
  s = s.replace(/,\s*(?:hereafter|hereinafter|see|cf\.?|section|sec\.?|fig\.?|figure|table|eq\.?)\b.*$/i, "");
  return s.trim();
}

function extractPreClauseWindow(text: string, openParenIdx: number): string {
  let preEnd = openParenIdx;
  while (preEnd > 0 && /\s/.test(text[preEnd - 1])) {
    preEnd--;
  }
  const scanStart = Math.max(0, preEnd - 260);
  const sub = text.slice(scanStart, preEnd);

  let clauseStart = 0;

  for (let i = 0; i < sub.length; i++) {
    const ch = sub[i];

    // Paragraph break
    if (ch === "\n" && i + 1 < sub.length && sub[i + 1] === "\n") {
      clauseStart = i + 2;
      i++;
      continue;
    }

    // Hard clause delimiters
    if (ch === ";" || ch === ":" || ch === "?" || ch === "!") {
      clauseStart = i + 1;
      continue;
    }

    // Sentence-ending period followed by whitespace
    if (ch === "." && i + 1 < sub.length && /\s/.test(sub[i + 1])) {
      clauseStart = i + 2;
      continue;
    }

    // Standalone prior parenthetical ` (...)` (whitespace-preceded '('; preserves `poly(...)` inside words)
    if (ch === "(" && (i === 0 || /\s/.test(sub[i - 1]))) {
      let depth = 1;
      let j = i + 1;
      while (j < sub.length && depth > 0) {
        if (sub[j] === "(") depth++;
        else if (sub[j] === ")") depth--;
        j++;
      }
      if (depth === 0) {
        clauseStart = j;
        i = j - 1;
        continue;
      }
    }

    // Standalone bracketed citation ` [12]` (whitespace-preceded '[' and not hyphen-attached like `[FeFe]-`)
    if (ch === "[" && (i === 0 || /\s/.test(sub[i - 1]))) {
      const closeBracket = sub.indexOf("]", i + 1);
      if (closeBracket !== -1 && (closeBracket + 1 >= sub.length || /[\s,;.]/.test(sub[closeBracket + 1]))) {
        clauseStart = closeBracket + 1;
        i = closeBracket;
      }
    }
  }

  return sub.slice(clauseStart).replace(/\s+/g, " ").trim();
}

function findMatchingCloseParen(text: string, openIdx: number, maxSpan = 260): number {
  let depth = 1;
  const limit = Math.min(text.length, openIdx + maxSpan);
  for (let i = openIdx + 1; i < limit; i++) {
    if (text[i] === "\n" && i + 1 < limit && text[i + 1] === "\n") {
      return -1;
    }
    if (text[i] === "(") {
      depth++;
    } else if (text[i] === ")") {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Extracts academic acronym-definition alignments across multi-page paper text,
 * tracking `[p.X]` first-definition provenance and detecting cross-page definition conflicts.
 */
export function extractAcronymDefinitions(
  pages: readonly PaperPageInput[],
  options?: AcronymExtractorOptions,
): AcronymGlossaryResult {
  const normalizePlurals = options?.normalizePlurals ?? true;

  // Sort pages by pageNumber ascending with stable tie-breaking for deterministic `[p.X]` first-definition provenance
  const orderedPages = pages
    .map((page, index) => ({ page, index }))
    .sort((a, b) => a.page.pageNumber - b.page.pageNumber || a.index - b.index);

  const allOccurrences: AcronymDefinitionOccurrence[] = [];

  for (const { page } of orderedPages) {
    const text = page.text.replace(/\r\n/g, "\n");
    const provenanceTag = formatProvenanceTag(page.pageNumber);

    for (let i = 0; i < text.length; i++) {
      if (text[i] !== "(") {
        continue;
      }
      // Require '(' to be at start or preceded by whitespace/opening punctuation (skips `copper(II)`, `poly(...)`)
      if (i > 0 && !/[\s"'“‘[\]]/.test(text[i - 1])) {
        continue;
      }

      const closeIdx = findMatchingCloseParen(text, i);
      if (closeIdx === -1) {
        continue;
      }

      const rawInner = text.slice(i + 1, closeIdx);
      const preClause = extractPreClauseWindow(text, i);
      if (!preClause || !rawInner.trim()) {
        continue;
      }

      let matchedOccurrence: AcronymDefinitionOccurrence | null = null;

      // Pattern 1 (`long_first`): `Long Form (LF)`
      const cleanedLongFirstSf = cleanLongFirstInner(rawInner);
      if (isValidShortForm(cleanedLongFirstSf, options)) {
        const alignment = alignSchwartzHearstLongForm(cleanedLongFirstSf, preClause, "long_first");
        if (alignment !== null) {
          const canonicalAcronym = deriveCanonicalAcronym(
            alignment.shortForm,
            alignment.longForm,
            normalizePlurals,
            alignment.usedPluralFallback ?? false,
          );
          matchedOccurrence = {
            acronym: alignment.shortForm,
            canonicalAcronym,
            longForm: alignment.longForm,
            normalizedLongForm: normalizeLongFormForComparison(alignment.longForm, normalizePlurals),
            pageNumber: page.pageNumber,
            provenanceTag,
            pattern: "long_first",
            matchedText: `${alignment.longForm} (${rawInner.replace(/\s+/g, " ").trim()})`,
            alignmentScore: alignment.score,
            characterIndices: alignment.characterIndices,
          };
        }
      }

      // Pattern 2 (`short_first`): `LF (Long Form)`
      if (matchedOccurrence === null) {
        const cleanedShortFirstLf = cleanShortFirstInner(rawInner);
        const preTokens = preClause.split(/\s+/);
        const lastPreToken = (preTokens[preTokens.length - 1] ?? "").replace(/^["'“‘[,]+/, "");

        if (
          isValidShortForm(lastPreToken, options) &&
          cleanedShortFirstLf.length > lastPreToken.length &&
          !isValidShortForm(cleanedShortFirstLf, options)
        ) {
          const alignment = alignSchwartzHearstLongForm(
            lastPreToken,
            cleanedShortFirstLf,
            "short_first",
          );
          if (alignment !== null) {
            const canonicalAcronym = deriveCanonicalAcronym(
              alignment.shortForm,
              alignment.longForm,
              normalizePlurals,
              alignment.usedPluralFallback ?? false,
            );
            matchedOccurrence = {
              acronym: alignment.shortForm,
              canonicalAcronym,
              longForm: alignment.longForm,
              normalizedLongForm: normalizeLongFormForComparison(
                alignment.longForm,
                normalizePlurals,
              ),
              pageNumber: page.pageNumber,
              provenanceTag,
              pattern: "short_first",
              matchedText: `${alignment.shortForm} (${rawInner.replace(/\s+/g, " ").trim()})`,
              alignmentScore: alignment.score,
              characterIndices: alignment.characterIndices,
            };
          }
        }
      }

      if (matchedOccurrence !== null) {
        allOccurrences.push(matchedOccurrence);
        // Advance past the matched parenthetical so inner nested parens (e.g. `PLGA (poly(...))`) are not re-scanned
        i = closeIdx;
      }
    }
  }

  // Group occurrences by canonicalAcronym preserving reading-order provenance
  const grouped = new Map<string, AcronymDefinitionOccurrence[]>();
  for (const occ of allOccurrences) {
    const existing = grouped.get(occ.canonicalAcronym);
    if (existing !== undefined) {
      existing.push(occ);
    } else {
      grouped.set(occ.canonicalAcronym, [occ]);
    }
  }

  const entries: AcronymGlossaryEntry[] = [];
  const conflicts: AcronymConflict[] = [];

  const sortedKeys = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));

  for (const key of sortedKeys) {
    const occs = grouped.get(key)!;
    const primary = occs[0];

    const seenConflictNormalized = new Set<string>([primary.normalizedLongForm]);
    const conflictingLongForms: string[] = [];
    const conflictingDefinitions: AcronymConflictingDefinition[] = [];

    for (let idx = 1; idx < occs.length; idx++) {
      const candidate = occs[idx];
      if (!seenConflictNormalized.has(candidate.normalizedLongForm)) {
        seenConflictNormalized.add(candidate.normalizedLongForm);
        conflictingLongForms.push(candidate.longForm);
        conflictingDefinitions.push({
          longForm: candidate.longForm,
          normalizedLongForm: candidate.normalizedLongForm,
          pageNumber: candidate.pageNumber,
          provenanceTag: candidate.provenanceTag,
          pattern: candidate.pattern,
          matchedText: candidate.matchedText,
        });
      }
    }

    const hasConflict = conflictingDefinitions.length > 0;
    const formattedEntry = `${key}: ${primary.longForm} ${primary.provenanceTag}`;

    entries.push({
      acronym: key,
      longForm: primary.longForm,
      firstDefinedPage: primary.pageNumber,
      provenance: primary.provenanceTag,
      formattedEntry,
      firstPattern: primary.pattern,
      hasConflict,
      conflictingLongForms,
      occurrences: occs,
    });

    if (hasConflict) {
      conflicts.push({
        acronym: key,
        primaryLongForm: primary.longForm,
        primaryPageNumber: primary.pageNumber,
        primaryProvenanceTag: primary.provenanceTag,
        conflictingDefinitions,
      });
    }
  }

  return {
    entries,
    conflicts,
    occurrences: allOccurrences,
    formattedGlossary: entries.map((entry) => entry.formattedEntry),
  };
}
