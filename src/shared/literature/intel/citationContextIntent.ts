/**
 * In-Text Citation Context & Polarity Classifier
 *
 * Deterministically segments academic manuscripts into sentences, extracts
 * numeric-bracket (`[12]`, `[3-5, 8]`), parenthetical author-year
 * (`(Author, 2024)`, `(Smith & Jones, 2023; Wang et al., 2022)`), and narrative
 * author-year (`Author et al. (2024)`) citation markers, and classifies each
 * citation context into one of four discourse intents:
 *   - `"background"`
 *   - `"methodology"`
 *   - `"corroboration"`
 *   - `"contrast_limitation"`
 * alongside evaluative polarity (`"positive" | "neutral" | "negative"`),
 * clause-level per-marker attribution, and per-reference citation profiles.
 */

export type CitationIntent =
  | "background"
  | "methodology"
  | "corroboration"
  | "contrast_limitation";

export type CitationPolarity = "positive" | "neutral" | "negative";

export type CitationMarkerStyle =
  | "numeric_bracket"
  | "author_year_paren"
  | "narrative_author_year";

export type SectionCategory =
  | "introduction"
  | "methods"
  | "results"
  | "discussion"
  | "conclusion"
  | "unknown";

export interface CitationMarker {
  /** Exact substring matched in the sentence, e.g. `"[3-5]"` or `"(Smith et al., 2024)"`. */
  raw: string;
  /** Expanded canonical reference identifiers, e.g. `["3", "4", "5"]` or `["Smith et al., 2024"]`. */
  keys: string[];
  /** Detected citation notation style. */
  style: CitationMarkerStyle;
  /** 0-based inclusive start offset within the sentence. */
  startOffset: number;
  /** 0-based exclusive end offset within the sentence. */
  endOffset: number;
}

export interface CitationIntentScores {
  background: number;
  methodology: number;
  corroboration: number;
  contrast_limitation: number;
}

export interface MarkerAttribution {
  /** Matched marker raw text. */
  raw: string;
  /** Expanded canonical reference keys for this marker. */
  keys: string[];
  /** Clause-localized citation intent (falls back to sentence intent when single-clause). */
  intent: CitationIntent;
  /** Clause-localized evaluative polarity toward the cited work. */
  polarity: CitationPolarity;
  /** Local discourse clause text used to evaluate this marker. */
  clause: string;
}

export interface CitationContextEntry {
  /** 0-based sentence index across all segmented manuscript sentences. */
  sentenceIndex: number;
  /** Extracted academic sentence text. */
  sentence: string;
  /** Inferred manuscript section context if preceded by a recognized heading. */
  sectionHint: SectionCategory;
  /** Ordered citation markers found in this sentence. */
  markers: CitationMarker[];
  /** Deduplicated canonical reference keys cited in this sentence. */
  citationKeys: string[];
  /** Primary deterministic rhetorical intent of the citation context. */
  intent: CitationIntent;
  /** Evaluative polarity toward the cited work (`"positive" | "neutral" | "negative"`). */
  polarity: CitationPolarity;
  /** Signed polarity score in `[-1, 1]`. */
  polarityScore: number;
  /** Calibrated deterministic classification confidence in `(0, 1)`. */
  confidence: number;
  /** Weighted cue scores across all four intent classes. */
  scores: CitationIntentScores;
  /** Exact linguistic cue phrases matched in the sentence. */
  matchedCues: string[];
  /** Per-marker clause-level intent and polarity attributions. */
  markerAttributions: MarkerAttribution[];
}

export interface CitationReferenceProfile {
  /** Canonical reference key (e.g. `"12"` or `"Smith et al., 2024"`). */
  key: string;
  /** Total number of citing sentences mentioning this reference. */
  totalMentions: number;
  /** Most frequent intent attributed to this reference across the text. */
  dominantIntent: CitationIntent;
  /** Most frequent polarity attributed to this reference across the text. */
  dominantPolarity: CitationPolarity;
  /** Mention counts broken down by intent. */
  intentBreakdown: Record<CitationIntent, number>;
  /** Mention counts broken down by polarity. */
  polarityBreakdown: Record<CitationPolarity, number>;
  /** 0-based indices of sentences citing this reference. */
  sentenceIndices: number[];
}

export interface CitationContextReport {
  /** Total segmented sentences in the input document. */
  totalSentences: number;
  /** Number of sentences containing at least one valid citation marker. */
  citingSentenceCount: number;
  /** Total citation markers extracted across all citing sentences. */
  totalMarkerCount: number;
  /** Count of unique normalized reference keys across the document. */
  uniqueReferenceCount: number;
  /** Ordered list of classified citation contexts. */
  contexts: CitationContextEntry[];
  /** Sentence-level count distribution across the four intents. */
  intentDistribution: Record<CitationIntent, number>;
  /** Sentence-level count distribution across the three polarities. */
  polarityDistribution: Record<CitationPolarity, number>;
  /** Aggregated citation intent & polarity profiles per unique reference key. */
  referenceProfiles: CitationReferenceProfile[];
}

export interface SegmentedSentence {
  sentenceIndex: number;
  text: string;
  sectionHint: SectionCategory;
}

export interface ClassifyCitationOptions {
  /** Default section hint when the text has no explicit headings. Defaults to `"unknown"`. */
  defaultSection?: SectionCategory;
}

interface CueRule {
  phrase: string;
  regex: RegExp;
  weight: number;
  intent: CitationIntent;
  polarityDelta?: number;
}

interface PolarityRule {
  phrase: string;
  regex: RegExp;
  delta: number;
}

const INTENT_TIE_ORDER: readonly CitationIntent[] = [
  "contrast_limitation",
  "corroboration",
  "methodology",
  "background",
];

/** Abbreviations that never terminate an academic sentence on their trailing period. */
const NON_TERMINAL_ABBREVIATIONS = new Set<string>([
  "e.g",
  "i.e",
  "vs",
  "cf",
  "viz",
  "ca",
  "approx",
  "fig",
  "figs",
  "eq",
  "eqs",
  "ref",
  "refs",
  "tab",
  "tabs",
  "sec",
  "secs",
  "ch",
  "no",
  "nos",
  "vol",
  "vols",
  "pp",
  "dr",
  "prof",
  "mr",
  "mrs",
  "ms",
  "st",
  "jr",
  "sr",
  "dept",
  "univ",
  "inc",
  "ltd",
  "corp",
  "co",
  "sp",
  "spp",
  "var",
  "subsp",
]);

/** Abbreviations that usually stay mid-sentence unless followed by an unambiguous sentence start. */
const SOFT_ABBREVIATIONS = new Set<string>([
  "al",
  "op",
  "ibid",
  "cit",
  "supp",
  "wt",
  "mol",
  "conc",
  "temp",
  "min",
  "hr",
  "hrs",
  "aq",
  "anhyd",
  "cat",
  "calc",
  "calcd",
  "obsd",
  "chem",
  "soc",
  "am",
  "int",
  "ed",
  "nat",
  "catal",
  "angew",
  "phys",
  "rev",
  "lett",
  "sci",
  "proc",
  "acad",
]);

/** Capitalized tokens that cannot be author surnames in `(Token, 2024)` or `Token (2024)`. */
const NON_AUTHOR_STOPWORDS = new Set<string>([
  "in",
  "on",
  "at",
  "by",
  "to",
  "of",
  "for",
  "from",
  "with",
  "since",
  "until",
  "during",
  "after",
  "before",
  "between",
  "around",
  "circa",
  "early",
  "mid",
  "late",
  "spring",
  "summer",
  "autumn",
  "fall",
  "winter",
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "jan",
  "feb",
  "mar",
  "apr",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
  "fig",
  "figure",
  "figures",
  "table",
  "tables",
  "scheme",
  "schemes",
  "eq",
  "equation",
  "equations",
  "section",
  "chapter",
  "appendix",
  "supplementary",
  "theorem",
  "lemma",
  "corollary",
  "algorithm",
  "model",
  "version",
  "step",
  "phase",
  "run",
  "entry",
  "sample",
  "batch",
  "grant",
  "project",
  "contract",
  "copyright",
  "published",
  "received",
  "revised",
  "accepted",
  "iso",
  "astm",
  "ieee",
  "iupac",
  "nist",
  "cas",
]);

const NEGATION_TOKENS = new Set<string>([
  "not",
  "no",
  "never",
  "neither",
  "nor",
  "hardly",
  "scarcely",
  "barely",
  "cannot",
  "can't",
  "don't",
  "doesn't",
  "didn't",
  "isn't",
  "aren't",
  "wasn't",
  "weren't",
  "hasn't",
  "haven't",
  "hadn't",
  "won't",
  "wouldn't",
  "couldn't",
  "shouldn't",
  "fail",
  "fails",
  "failed",
  "failing",
  "unable",
  "without",
  "lack",
  "lacks",
  "lacked",
  "lacking",
]);

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compilePhraseRegex(phrase: string): RegExp {
  const tokens = phrase.trim().split(/\s+/).map(escapeRegex);
  const pattern = `(?<![\\p{L}\\p{N}_])${tokens.join("\\s+")}(?![\\p{L}\\p{N}_])`;
  return new RegExp(pattern, "giu");
}

function buildCueRules(
  intent: CitationIntent,
  entries: ReadonlyArray<readonly [string, number, number?]>
): CueRule[] {
  return entries.map(([phrase, weight, polarityDelta]) => ({
    phrase,
    regex: compilePhraseRegex(phrase),
    weight,
    intent,
    polarityDelta,
  }));
}

const RAW_CUE_RULES: CueRule[] = [
  ...buildCueRules("background", [
    ["it is well known", 3.2],
    ["well-known", 2.8],
    ["well known", 2.8],
    ["well-established", 2.8],
    ["well established", 2.8],
    ["widely recognized", 2.8],
    ["generally accepted", 2.8],
    ["widely accepted", 2.6],
    ["for a comprehensive review", 3.4],
    ["for a recent review", 3.4],
    ["for a review", 3.2],
    ["for reviews", 3.0],
    ["comprehensive review", 2.8],
    ["reviewed in", 3.0],
    ["reviewed by", 3.0],
    ["as reviewed", 2.8],
    ["seminal work", 3.0, 1.2],
    ["pioneering work", 3.0, 1.2],
    ["pioneered by", 2.8, 1.0],
    ["landmark study", 2.8, 1.2],
    ["originally discovered", 2.6],
    ["first discovered", 2.6],
    ["originally proposed", 2.4],
    ["first reported by", 2.4],
    ["historically", 2.2],
    ["over the past decade", 2.6],
    ["over the last decade", 2.6],
    ["in recent years", 2.5],
    ["in recent decades", 2.5],
    ["attracted considerable attention", 2.8, 0.5],
    ["attracted significant attention", 2.8, 0.5],
    ["garnered significant interest", 2.8, 0.5],
    ["gained widespread attention", 2.6, 0.5],
    ["growing interest", 2.3],
    ["increasing attention", 2.3],
    ["widely used in", 2.2],
    ["widely studied", 2.4],
    ["extensively studied", 2.5],
    ["extensively investigated", 2.5],
    ["broadly applied", 2.2],
    ["plays a crucial role", 2.6],
    ["play a crucial role", 2.6],
    ["plays a key role", 2.5],
    ["play a key role", 2.5],
    ["plays a vital role", 2.5],
    ["play a vital role", 2.5],
    ["plays an important role", 2.4],
    ["play an important role", 2.4],
    ["has emerged as", 2.4],
    ["have emerged as", 2.4],
    ["cornerstone of", 2.4, 0.6],
    ["fundamental to", 2.0],
    ["ubiquitous in", 2.2],
    ["previous studies have shown", 2.0],
    ["numerous studies", 2.0],
    ["several studies", 1.8],
    ["prior literature", 1.8],
    ["for example", 1.1],
    ["for instance", 1.1],
    ["such as", 0.9],
  ]),
  ...buildCueRules("methodology", [
    ["following the synthetic protocol", 3.8],
    ["following the synthetic procedure", 3.8],
    ["following the literature procedure", 3.8],
    ["according to a literature procedure", 3.8],
    ["according to the literature procedure", 3.8],
    ["following the procedure", 3.6],
    ["following the protocol", 3.6],
    ["following the method", 3.6],
    ["according to the procedure", 3.6],
    ["according to the protocol", 3.6],
    ["according to the method", 3.6],
    ["synthesized according to", 3.6],
    ["prepared according to", 3.6],
    ["purified according to", 3.5],
    ["fabricated according to", 3.5],
    ["synthesized following", 3.5],
    ["prepared following", 3.5],
    ["with minor modifications", 3.2],
    ["with slight modifications", 3.2],
    ["adapted from", 3.4],
    ["adopted from", 3.4],
    ["modified from", 3.4],
    ["as described by", 3.2],
    ["as described previously", 3.0],
    ["as described in", 3.1],
    ["as detailed in", 3.1],
    ["as outlined in", 3.0],
    ["using the method of", 3.5],
    ["using the protocol of", 3.5],
    ["using the algorithm of", 3.5],
    ["using the formalism of", 3.4],
    ["using the approach of", 3.4],
    ["via the method of", 3.4],
    ["protocol of", 3.2],
    ["procedure of", 3.2],
    ["method of", 3.0],
    ["recipe of", 3.0],
    ["algorithm of", 3.2],
    ["formalism of", 3.1],
    ["approach of", 2.8],
    ["implemented in", 3.0],
    ["calculated using", 3.1],
    ["computed using", 3.1],
    ["simulated using", 3.1],
    ["optimized using", 3.0],
    ["fitted using", 3.0],
    ["analyzed using", 2.9],
    ["processed using", 2.9],
    ["quantified using", 2.9],
    ["performed using", 2.9],
    ["carried out using", 2.9],
    ["conducted using", 2.9],
    ["measured using", 2.8],
    ["calibrated against", 2.9],
    ["benchmarked against", 2.6],
    ["benchmarked using", 2.9],
    ["we synthesized", 2.8],
    ["we prepared", 2.7],
    ["we fabricated", 2.8],
    ["we calculated", 2.7],
    ["we computed", 2.7],
    ["we simulated", 2.7],
    ["was synthesized", 2.5],
    ["were synthesized", 2.5],
    ["was prepared", 2.4],
    ["were prepared", 2.4],
    ["we used", 2.7],
    ["we employ", 2.7],
    ["we employed", 2.7],
    ["we adopt", 2.8],
    ["we adopted", 2.8],
    ["we adapt", 2.8],
    ["we adapted", 2.8],
    ["we follow", 2.6],
    ["we followed", 2.6],
    ["we utilize", 2.7],
    ["we utilized", 2.7],
    ["was used to", 2.6],
    ["were used to", 2.6],
    ["was employed to", 2.6],
    ["were employed to", 2.6],
    ["was utilized to", 2.6],
    ["were utilized to", 2.6],
    ["building upon", 2.6, 0.5],
    ["builds upon", 2.6, 0.5],
    ["based on the architecture", 2.7],
    ["based on the framework", 2.6],
    ["based on the formulation", 2.6],
    ["basis set", 2.2],
    ["exchange-correlation functional", 2.4],
    ["functional", 1.5],
    ["force field", 2.2],
    ["software package", 2.2],
    ["hyperparameters from", 2.5],
  ]),
  ...buildCueRules("corroboration", [
    ["in excellent agreement with", 4.0, 1.8],
    ["in good agreement with", 3.8, 1.5],
    ["in close agreement with", 3.8, 1.5],
    ["in quantitative agreement with", 3.9, 1.6],
    ["in agreement with", 3.5, 1.2],
    ["in full accordance with", 3.7, 1.4],
    ["in accordance with", 3.4, 1.1],
    ["well in line with", 3.5, 1.3],
    ["in line with", 3.2, 1.0],
    ["consistent with", 3.5, 1.2],
    ["agrees well with", 3.7, 1.5],
    ["agree well with", 3.7, 1.5],
    ["agrees closely with", 3.7, 1.5],
    ["agrees with", 3.3, 1.1],
    ["agree with", 3.3, 1.1],
    ["matches well with", 3.5, 1.3],
    ["closely matches", 3.4, 1.3],
    ["aligns well with", 3.5, 1.3],
    ["aligns with", 3.2, 1.1],
    ["further corroborates", 3.8, 1.5],
    ["strongly corroborates", 3.9, 1.6],
    ["corroborated by", 3.6, 1.3],
    ["corroborates", 3.6, 1.3],
    ["corroborating", 3.5, 1.3],
    ["corroborate", 3.5, 1.3],
    ["strongly supports", 3.7, 1.5],
    ["further supports", 3.5, 1.3],
    ["lends strong support to", 3.7, 1.5],
    ["lends support to", 3.4, 1.2],
    ["supports the mechanism", 3.4, 1.2],
    ["support the mechanism", 3.4, 1.2],
    ["supports the hypothesis", 3.4, 1.2],
    ["support the hypothesis", 3.4, 1.2],
    ["support the findings", 3.4, 1.2],
    ["support the assignment", 3.3, 1.2],
    ["supports the assignment", 3.3, 1.2],
    ["supported by", 2.9, 1.0],
    ["supports", 2.5, 0.9],
    ["confirms the findings", 3.7, 1.4],
    ["confirm the findings", 3.7, 1.4],
    ["confirms the observation", 3.7, 1.4],
    ["confirm the observation", 3.7, 1.4],
    ["confirm the mechanism", 3.5, 1.3],
    ["confirms the mechanism", 3.5, 1.3],
    ["confirming the", 3.3, 1.2],
    ["confirmed by", 3.3, 1.2],
    ["confirms", 3.0, 1.1],
    ["validates the", 3.4, 1.3],
    ["validate the", 3.4, 1.3],
    ["validated by", 3.3, 1.2],
    ["verifies the", 3.2, 1.2],
    ["verify the", 3.2, 1.2],
    ["similar to that reported", 3.1, 0.9],
    ["similar to those reported", 3.1, 0.9],
    ["comparable to values reported", 3.0, 0.9],
    ["comparable to that reported", 3.0, 0.9],
    ["as also observed by", 3.2, 1.0],
    ["as previously observed", 2.9, 0.9],
    ["mirroring the findings", 3.2, 1.1],
    ["reproduces the", 3.1, 1.1],
    ["reproduce the", 3.1, 1.1],
    ["reinforces the", 3.1, 1.1],
    ["reinforce the", 3.1, 1.1],
  ]),
  ...buildCueRules("contrast_limitation", [
    ["in stark contrast to", 4.0, -1.5],
    ["in sharp contrast to", 4.0, -1.5],
    ["in contrast to", 3.7, -1.2],
    ["in contrast", 3.3, -1.0],
    ["by contrast", 3.3, -1.0],
    ["contrary to", 3.8, -1.5],
    ["at odds with", 3.8, -1.6],
    ["inconsistent with", 3.8, -1.6],
    ["disagrees with", 3.7, -1.6],
    ["disagree with", 3.7, -1.6],
    ["contradicts", 3.9, -1.7],
    ["contradicting", 3.8, -1.6],
    ["contradicted by", 3.7, -1.6],
    ["refutes", 3.9, -1.8],
    ["calls into question", 3.6, -1.5],
    ["casts doubt on", 3.6, -1.5],
    ["challenges the", 3.3, -1.3],
    ["discrepancy with", 3.5, -1.4],
    ["deviates significantly from", 3.6, -1.4],
    ["deviates from", 3.3, -1.2],
    ["diverges from", 3.3, -1.2],
    ["differs significantly from", 3.5, -1.2],
    ["differs from", 3.0, -1.0],
    ["opposite trend", 3.4, -1.3],
    ["rule out", 3.3, -1.4],
    ["rules out", 3.3, -1.4],
    ["ruled out", 3.3, -1.4],
    ["unlike", 3.3, -1.0],
    ["as opposed to", 3.3, -1.1],
    ["suffers from", 3.7, -1.7],
    ["suffer from", 3.7, -1.7],
    ["suffered from", 3.7, -1.7],
    ["plagued by", 3.7, -1.8],
    ["hampered by", 3.5, -1.6],
    ["hindered by", 3.5, -1.6],
    ["limited by", 3.3, -1.4],
    ["restricted by", 3.1, -1.3],
    ["constrained by", 3.1, -1.3],
    ["major drawback", 3.7, -1.7],
    ["significant drawback", 3.7, -1.7],
    ["drawbacks", 3.4, -1.5],
    ["drawback", 3.3, -1.5],
    ["key limitation", 3.6, -1.6],
    ["limitations of", 3.4, -1.5],
    ["limitation", 3.0, -1.3],
    ["shortcomings", 3.4, -1.6],
    ["shortcoming", 3.3, -1.5],
    ["bottleneck", 3.1, -1.3],
    ["fails to explain", 3.8, -1.7],
    ["cannot explain", 3.6, -1.6],
    ["unable to account for", 3.6, -1.6],
    ["fails to", 3.5, -1.6],
    ["failed to", 3.5, -1.6],
    ["overestimates", 3.3, -1.4],
    ["underestimates", 3.3, -1.4],
    ["rapid deactivation", 3.2, -1.5],
    ["severe leaching", 3.2, -1.5],
    ["coke deposition", 2.9, -1.4],
    ["poor selectivity", 3.3, -1.6],
    ["poor stability", 3.3, -1.6],
    ["low yield", 3.1, -1.5],
    ["low efficiency", 3.1, -1.5],
    ["harsh conditions", 3.0, -1.4],
    ["toxic reagents", 3.1, -1.5],
    ["prohibitively expensive", 3.2, -1.5],
    ["computationally expensive", 3.0, -1.3],
    ["poorly scalable", 3.1, -1.4],
    ["remains challenging", 2.8, -1.1],
    ["remains elusive", 2.8, -1.1],
    ["remains unclear", 2.8, -1.1],
    ["poorly understood", 2.8, -1.2],
    ["however", 2.0, -0.4],
    ["nevertheless", 2.0, -0.4],
    ["nonetheless", 2.0, -0.4],
    ["whereas", 2.2, -0.5],
    ["although", 1.9, -0.4],
    ["albeit", 1.8, -0.4],
    ["conversely", 2.2, -0.6],
    ["on the other hand", 2.2, -0.5],
  ]),
];

/** Sort descending by phrase length so specific multi-word phrases supersede shorter substrings. */
const CUE_RULES: readonly CueRule[] = [...RAW_CUE_RULES].sort(
  (a, b) => b.phrase.length - a.phrase.length
);

const POLARITY_RULES: readonly PolarityRule[] = [
  ["state-of-the-art", 1.2],
  ["gold-standard", 1.2],
  ["gold standard", 1.2],
  ["highly efficient", 1.2],
  ["high selectivity", 1.1],
  ["high yield", 1.0],
  ["mild conditions", 1.0],
  ["robust", 0.9],
  ["accurate", 0.9],
  ["reliable", 0.9],
  ["breakthrough", 1.3],
  ["elegantly", 1.1],
  ["superior", 1.0],
  ["severe", -1.0],
  ["poor", -1.0],
  ["inferior", -1.2],
  ["inaccurate", -1.3],
  ["erroneous", -1.5],
  ["questionable", -1.3],
  ["unstable", -1.1],
  ["tedious", -1.0],
  ["toxic", -0.9],
  ["deactivation", -1.0],
  ["sintering", -1.0],
  ["aggregation", -0.9],
  ["decomposition", -1.0],
]
  .sort((a, b) => (b[0] as string).length - (a[0] as string).length)
  .map(([phrase, delta]) => ({
    phrase: phrase as string,
    regex: compilePhraseRegex(phrase as string),
    delta: delta as number,
  }));

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Infers an IMRaD section category from a standalone Markdown or numbered heading line.
 * Returns `null` if the line is regular prose rather than a section heading.
 */
function detectHeadingSection(line: string): SectionCategory | null {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 90) {
    return null;
  }
  // Headings rarely end with sentence periods and never contain citation markers.
  if (
    /[.!?]$/.test(trimmed) ||
    /\[\d/.test(trimmed) ||
    /\((?:[^()]*\b(?:1[89]\d{2}|20\d{2})[a-z]?)\)/.test(trimmed)
  ) {
    return null;
  }

  const isMarkdownHeading = /^#{1,6}\s+/.test(trimmed);
  const isNumberedHeading = /^(?:[IVXLCDM]+\.|\d+(?:\.\d+)*\.?)\s+[A-Z]/.test(trimmed);
  const isAllCapsHeading = /^[A-Z][A-Z\s&/-]{3,}$/.test(trimmed);
  const plainCandidate = trimmed
    .replace(/^#{1,6}\s+/, "")
    .replace(/^(?:[IVXLCDM]+\.|\d+(?:\.\d+)*\.?)\s+/i, "")
    .trim()
    .toLowerCase();

  const exactKnownHeading =
    /^(?:introduction|background|related work|literature review|experimental|experimental section|materials and methods|methods|methodology|computational details|computational methods|results|results and discussion|discussion|conclusion|conclusions|summary and outlook)$/.test(
      plainCandidate
    );

  if (!isMarkdownHeading && !isNumberedHeading && !isAllCapsHeading && !exactKnownHeading) {
    return null;
  }

  if (/\b(?:introduction|background|related work|literature review|prior work)\b/.test(plainCandidate)) {
    return "introduction";
  }
  if (
    /\b(?:method|methods|methodology|experimental|materials|synthesis|procedure|computational details|characterization)\b/.test(
      plainCandidate
    )
  ) {
    return "methods";
  }
  if (/\bresults\s+and\s+discussion\b/.test(plainCandidate)) {
    return "discussion";
  }
  if (/\bresults\b/.test(plainCandidate)) {
    return "results";
  }
  if (/\bdiscussion\b/.test(plainCandidate)) {
    return "discussion";
  }
  if (/\b(?:conclusion|conclusions|outlook|summary)\b/.test(plainCandidate)) {
    return "conclusion";
  }
  return null;
}

function getPrecedingWord(text: string, dotIndex: number): string {
  let end = dotIndex;
  let start = end - 1;
  while (start >= 0 && /[\p{L}.]/u.test(text[start]!)) {
    start--;
  }
  return text.slice(start + 1, end).replace(/^\.+/, "").toLowerCase();
}

function splitParagraphIntoSentences(paragraph: string): string[] {
  const normalized = paragraph.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return [];
  }

  const sentences: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === "(") {
      parenDepth++;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (ch === "[") {
      bracketDepth++;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }

    if (parenDepth > 0 || bracketDepth > 0) {
      continue;
    }

    if (ch !== "." && ch !== "!" && ch !== "?") {
      continue;
    }

    // Ellipsis `...`
    if (ch === "." && (normalized[i + 1] === "." || normalized[i - 1] === ".")) {
      continue;
    }

    // Decimal number `3.14`
    if (
      ch === "." &&
      i > 0 &&
      i + 1 < normalized.length &&
      /\d/.test(normalized[i - 1]!) &&
      /\d/.test(normalized[i + 1]!)
    ) {
      continue;
    }

    if (ch === ".") {
      const prevWord = getPrecedingWord(normalized, i);
      if (NON_TERMINAL_ABBREVIATIONS.has(prevWord)) {
        continue;
      }

      // Single uppercase initial like `J. Smith` or `A. B. Corey`
      const rawPrevToken = normalized.slice(Math.max(0, i - 2), i);
      if (/(?:^|\s)[A-Z]$/.test(rawPrevToken)) {
        continue;
      }

      if (SOFT_ABBREVIATIONS.has(prevWord)) {
        // Keep mid-sentence when followed by `(year)`, `[ref]`, punctuation, or lowercase word.
        const restAfterDot = normalized.slice(i + 1).trimStart();
        if (
          restAfterDot.length === 0 ||
          /^[(\[,;:a-z0-9]/.test(restAfterDot)
        ) {
          continue;
        }
      }
    }

    // Consume trailing closing quotes if attached to the sentence terminator.
    let splitEnd = i + 1;
    while (splitEnd < normalized.length && /["'”’]/.test(normalized[splitEnd]!)) {
      splitEnd++;
    }

    if (splitEnd >= normalized.length) {
      const tail = normalized.slice(start).trim();
      if (tail) {
        sentences.push(tail);
      }
      start = normalized.length;
      break;
    }

    // Require whitespace followed by a plausible sentence starter.
    if (!/\s/.test(normalized[splitEnd]!)) {
      continue;
    }
    let nextNonSpace = splitEnd;
    while (nextNonSpace < normalized.length && /\s/.test(normalized[nextNonSpace]!)) {
      nextNonSpace++;
    }
    if (nextNonSpace >= normalized.length) {
      const tail = normalized.slice(start).trim();
      if (tail) {
        sentences.push(tail);
      }
      start = normalized.length;
      break;
    }

    const nextChar = normalized[nextNonSpace]!;
    if (/[\p{Lu}\d"“'(\[]/u.test(nextChar)) {
      const piece = normalized.slice(start, splitEnd).trim();
      if (piece) {
        sentences.push(piece);
      }
      start = nextNonSpace;
      i = nextNonSpace - 1;
    }
  }

  if (start < normalized.length) {
    const remainder = normalized.slice(start).trim();
    if (remainder) {
      sentences.push(remainder);
    }
  }

  return sentences;
}

/**
 * Deterministically segments academic prose into individual sentences while tracking
 * IMRaD section headings and preserving abbreviations (`et al.`, `Fig. 2`, `e.g.`, decimals).
 */
export function segmentAcademicSentences(
  fullText: string,
  defaultSection: SectionCategory = "unknown"
): SegmentedSentence[] {
  if (!fullText || !fullText.trim()) {
    return [];
  }

  const lines = fullText.replace(/\r\n/g, "\n").split("\n");
  const results: SegmentedSentence[] = [];
  let activeSection: SectionCategory = defaultSection;
  let paragraphLines: string[] = [];

  const flushParagraph = (): void => {
    if (paragraphLines.length === 0) {
      return;
    }
    const joined = paragraphLines.join(" ");
    paragraphLines = [];
    const pieces = splitParagraphIntoSentences(joined);
    for (const text of pieces) {
      results.push({
        sentenceIndex: results.length,
        text,
        sectionHint: activeSection,
      });
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      continue;
    }
    const headingSection = detectHeadingSection(trimmed);
    if (headingSection !== null) {
      flushParagraph();
      activeSection = headingSection;
      continue;
    }
    paragraphLines.push(trimmed);
  }
  flushParagraph();

  return results;
}

function expandNumericBracketInner(inner: string): string[] | null {
  const cleaned = inner.replace(/^(?:refs?\.?\s*)/i, "").trim();
  if (!cleaned) {
    return null;
  }

  const parts = cleaned.split(/\s*[,;]\s*/);
  if (parts.length === 0) {
    return null;
  }

  const keys: string[] = [];
  for (const part of parts) {
    const singleMatch = /^([1-9]\d{0,3})$/.exec(part);
    if (singleMatch) {
      const val = Number(singleMatch[1]);
      // Exclude standalone 4-digit publication years [1900..2099] when alone in brackets.
      if (parts.length === 1 && val >= 1900 && val <= 2099) {
        return null;
      }
      if (val < 1 || val > 1899) {
        return null;
      }
      keys.push(String(val));
      continue;
    }

    const rangeMatch = /^([1-9]\d{0,3})\s*[-–−]\s*([1-9]\d{0,3})$/.exec(part);
    if (rangeMatch) {
      const low = Number(rangeMatch[1]);
      const high = Number(rangeMatch[2]);
      if (low >= high || high > 1899 || high - low > 50) {
        return null;
      }
      for (let n = low; n <= high; n++) {
        keys.push(String(n));
      }
      continue;
    }

    return null;
  }

  return keys.length > 0 ? Array.from(new Set(keys)) : null;
}

const SURNAME_PART = "(?:(?:van\\s+der|van\\s+den|van|von|de\\s+la|de|del|di|le|al-)\\s+)?\\p{Lu}[\\p{L}'’\\-]+";

const AUTHOR_GROUP_PATTERN =
  `(${SURNAME_PART}` +
  `(?:` +
  `\\s+et\\s+al\\.?` +
  `|,\\s*${SURNAME_PART},?\\s*(?:&|and)\\s+${SURNAME_PART}` +
  `|,?\\s+(?:&|and)\\s+${SURNAME_PART}` +
  `)?)`;

const YEAR_LIST_PATTERN = `((?:1[89]\\d{2}|20\\d{2})[a-z]?(?:\\s*,\\s*(?:1[89]\\d{2}|20\\d{2})[a-z]?)*)`;

const PAREN_SEGMENT_REGEX = new RegExp(
  `^(?:(?:see\\s+also|see|e\\.g\\.,?|cf\\.?|reviewed\\s+in|adapted\\s+from|following)\\s+)?` +
    `${AUTHOR_GROUP_PATTERN}\\s*,?\\s+${YEAR_LIST_PATTERN}` +
    `(?:\\s*,\\s*(?:pp?\\.|ch\\.|sec\\.|eq\\.)\\s*\\d+(?:[-–]\\d+)?)?$`,
  "u"
);

const NARRATIVE_CITATION_REGEX = new RegExp(
  `(?<![\\p{L}\\p{N}_])${AUTHOR_GROUP_PATTERN}\\s+\\(${YEAR_LIST_PATTERN}(?:\\s*,\\s*pp?\\.\\s*\\d+(?:[-–]\\d+)?)?\\)`,
  "gu"
);

function normalizeAuthorDisplay(rawAuthor: string): string | null {
  const collapsed = rawAuthor.replace(/\s+/g, " ").trim();
  const firstToken = collapsed.split(/[\s,]+/)[0]?.toLowerCase() ?? "";
  if (!firstToken || NON_AUTHOR_STOPWORDS.has(firstToken)) {
    return null;
  }

  return collapsed
    .replace(/\bet\s+al\.?$/i, "et al.")
    .replace(/,\s+and\s+/g, ", & ")
    .replace(/\s+and\s+/g, " & ");
}

function parseParentheticalAuthorYear(inner: string): string[] | null {
  const segments = inner
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (segments.length === 0) {
    return null;
  }

  const keys: string[] = [];
  for (const segment of segments) {
    const match = PAREN_SEGMENT_REGEX.exec(segment);
    if (!match) {
      return null;
    }
    const normalizedAuthor = normalizeAuthorDisplay(match[1]!);
    if (!normalizedAuthor) {
      return null;
    }
    const years = match[2]!.split(/\s*,\s*/).map((y) => y.trim());
    for (const yr of years) {
      keys.push(`${normalizedAuthor}, ${yr}`);
    }
  }

  return keys.length > 0 ? Array.from(new Set(keys)) : null;
}

/**
 * Extracts all valid in-text citation markers (`[12]`, `[3-5, 8]`, `(Author, 2024)`,
 * `Author et al. (2024)`) from an academic sentence in character-offset order.
 */
export function extractCitationMarkers(sentence: string): CitationMarker[] {
  const markers: CitationMarker[] = [];

  // 1. Numeric bracket markers: `[12]`, `[1, 3-5]`
  const bracketRegex = /\[([^\[\]]{1,40})\]/g;
  let match: RegExpExecArray | null;
  while ((match = bracketRegex.exec(sentence)) !== null) {
    const startOffset = match.index;
    const endOffset = startOffset + match[0].length;
    const afterChar = sentence[endOffset] ?? "";
    const afterText = sentence.slice(endOffset);

    // Reject `[12]annulene` chemical ring prefixes and crystallographic `[111] facet/plane/direction`.
    if (/[\p{L}]/u.test(afterChar)) {
      continue;
    }
    if (/^\s*(?:plane|planes|facet|facets|direction|directions|axis|zone|reflection)\b/i.test(afterText)) {
      continue;
    }

    const keys = expandNumericBracketInner(match[1]!);
    if (keys) {
      markers.push({
        raw: match[0],
        keys,
        style: "numeric_bracket",
        startOffset,
        endOffset,
      });
    }
  }

  // 2. Parenthetical author-year markers: `(Author, 2024)` / `(Smith & Lee, 2022; Wang et al., 2024)`
  const parenRegex = /\(([^()]{4,160})\)/g;
  while ((match = parenRegex.exec(sentence)) !== null) {
    const startOffset = match.index;
    const endOffset = startOffset + match[0].length;
    const keys = parseParentheticalAuthorYear(match[1]!);
    if (keys) {
      markers.push({
        raw: match[0],
        keys,
        style: "author_year_paren",
        startOffset,
        endOffset,
      });
    }
  }

  // 3. Narrative author-year markers: `Author (2024)` / `Author et al. (2024)`
  NARRATIVE_CITATION_REGEX.lastIndex = 0;
  while ((match = NARRATIVE_CITATION_REGEX.exec(sentence)) !== null) {
    const startOffset = match.index;
    const endOffset = startOffset + match[0].length;

    // Ensure no overlap with an already-extracted marker.
    const overlaps = markers.some(
      (m) => startOffset < m.endOffset && endOffset > m.startOffset
    );
    if (overlaps) {
      continue;
    }

    const normalizedAuthor = normalizeAuthorDisplay(match[1]!);
    if (!normalizedAuthor) {
      continue;
    }
    const years = match[2]!.split(/\s*,\s*/).map((y) => y.trim());
    const keys = years.map((yr) => `${normalizedAuthor}, ${yr}`);
    markers.push({
      raw: match[0],
      keys,
      style: "narrative_author_year",
      startOffset,
      endOffset,
    });
  }

  markers.sort((a, b) => a.startOffset - b.startOffset);
  return markers;
}

function isNegatedWithinClause(text: string, matchStart: number): boolean {
  const prefix = text.slice(Math.max(0, matchStart - 36), matchStart);
  // Stop at the nearest clause punctuation boundary so earlier clauses don't leak negation.
  const lastClauseBreak = Math.max(
    prefix.lastIndexOf(","),
    prefix.lastIndexOf(";"),
    prefix.lastIndexOf(":"),
    prefix.lastIndexOf("("),
    prefix.lastIndexOf(")")
  );
  const localPrefix = lastClauseBreak >= 0 ? prefix.slice(lastClauseBreak + 1) : prefix;
  const words = localPrefix
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const recentWords = words.slice(-3);
  return recentWords.some((w) => NEGATION_TOKENS.has(w));
}

interface TextCueEvaluation {
  scores: CitationIntentScores;
  intent: CitationIntent;
  polarity: CitationPolarity;
  polarityScore: number;
  confidence: number;
  matchedCues: string[];
}

function evaluateSpanIntentAndPolarity(
  spanText: string,
  sectionHint: SectionCategory
): TextCueEvaluation {
  const scores: CitationIntentScores = {
    background: 0.35,
    methodology: 0,
    corroboration: 0,
    contrast_limitation: 0,
  };

  // Gentle section-aware prior for completely bare cue-free sentences.
  if (sectionHint === "introduction") {
    scores.background += 0.1;
  } else if (sectionHint === "methods") {
    scores.methodology += 0.45;
  }

  const occupiedIntervals: Array<[number, number]> = [];
  const matchedCueRecords: Array<{ offset: number; label: string }> = [];
  let rawPolarity = 0;

  for (const rule of CUE_RULES) {
    rule.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.regex.exec(spanText)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const subsumed = occupiedIntervals.some(([s, e]) => start >= s && end <= e);
      if (subsumed) {
        continue;
      }

      const negated = isNegatedWithinClause(spanText, start);
      occupiedIntervals.push([start, end]);

      if (negated && rule.intent === "corroboration") {
        scores.contrast_limitation += rule.weight;
        rawPolarity -= Math.max(1.4, rule.polarityDelta ?? 1.2);
        matchedCueRecords.push({
          offset: start,
          label: `not ${rule.phrase}`,
        });
      } else if (negated && rule.intent === "methodology") {
        // E.g. "we did not use the protocol of [4]" — do not credit methodology.
        continue;
      } else {
        scores[rule.intent] += rule.weight;
        if (rule.polarityDelta !== undefined) {
          rawPolarity += rule.polarityDelta;
        }
        matchedCueRecords.push({
          offset: start,
          label: rule.phrase,
        });
      }
    }
  }

  for (const pRule of POLARITY_RULES) {
    pRule.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pRule.regex.exec(spanText)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const negated = isNegatedWithinClause(spanText, start);
      // Avoid double-counting polarity if the exact span was already scored by a CueRule with polarityDelta.
      const exactCueMatch = occupiedIntervals.some(([s, e]) => start >= s && end <= e);
      if (exactCueMatch) {
        continue;
      }
      rawPolarity += negated ? -pRule.delta * 0.8 : pRule.delta;
    }
  }

  // Pick winning intent deterministically using explicit tie-breaking order.
  let bestIntent: CitationIntent = "background";
  let bestScore = -1;
  for (const candidate of INTENT_TIE_ORDER) {
    const val = scores[candidate];
    if (val > bestScore + 1e-9) {
      bestScore = val;
      bestIntent = candidate;
    }
  }

  // Compute runner-up score for confidence calibration.
  const sortedScores = Object.values(scores).sort((a, b) => b - a);
  const top1 = sortedScores[0] ?? 0;
  const top2 = sortedScores[1] ?? 0;
  const sumScores = sortedScores.reduce((acc, v) => acc + v, 0);

  const marginShare = sumScores > 0 ? (top1 - top2) / sumScores : 0;
  const evidenceSaturation = 1 - Math.exp(-top1 / 2.2);
  const confidence = round4(
    Math.min(0.99, Math.max(0.25, 0.35 + 0.63 * marginShare * evidenceSaturation))
  );

  // Align baseline polarity nudge with corroboration (+) and contrast_limitation (-).
  if (bestIntent === "corroboration") {
    rawPolarity += 0.6;
  } else if (bestIntent === "contrast_limitation") {
    rawPolarity -= 0.6;
  }

  const polarityScore = round4(Math.tanh(rawPolarity / 2.2));
  const polarity: CitationPolarity =
    polarityScore >= 0.32 ? "positive" : polarityScore <= -0.32 ? "negative" : "neutral";

  matchedCueRecords.sort((a, b) => a.offset - b.offset);
  const matchedCues = Array.from(new Set(matchedCueRecords.map((r) => r.label)));

  return {
    scores: {
      background: round4(scores.background),
      methodology: round4(scores.methodology),
      corroboration: round4(scores.corroboration),
      contrast_limitation: round4(scores.contrast_limitation),
    },
    intent: bestIntent,
    polarity,
    polarityScore,
    confidence,
    matchedCues,
  };
}

interface DiscourseClause {
  text: string;
  startOffset: number;
  endOffset: number;
}

const CLAUSE_SPLIT_REGEX =
  /(?:[,;]\s+(?=(?:whereas|while|however|nevertheless|nonetheless|conversely|although|albeit|but|yet|in\s+contrast|unlike|contrary\s+to)\b)|;\s+)/gi;

function isInsideBracketsOrParens(text: string, index: number): boolean {
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < index; i++) {
    const ch = text[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
  }
  return parenDepth > 0 || bracketDepth > 0;
}

function splitDiscourseClauses(sentence: string): DiscourseClause[] {
  const clauses: DiscourseClause[] = [];
  let lastStart = 0;
  CLAUSE_SPLIT_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CLAUSE_SPLIT_REGEX.exec(sentence)) !== null) {
    if (isInsideBracketsOrParens(sentence, match.index)) {
      continue;
    }
    const end = match.index;
    if (end > lastStart) {
      clauses.push({
        text: sentence.slice(lastStart, end),
        startOffset: lastStart,
        endOffset: end,
      });
    }
    // Keep the contrastive connector at the start of the second clause!
    const connectorOffset =
      match.index + (match[0].startsWith(";") && !/[a-z]/i.test(match[0]) ? match[0].length : 1);
    lastStart = connectorOffset;
  }

  if (lastStart < sentence.length) {
    clauses.push({
      text: sentence.slice(lastStart),
      startOffset: lastStart,
      endOffset: sentence.length,
    });
  }

  return clauses.length > 0
    ? clauses
    : [{ text: sentence, startOffset: 0, endOffset: sentence.length }];
}

/**
 * Classifies a single academic sentence for citation markers, discourse intent,
 * evaluative polarity, confidence, and per-marker clause attributions.
 */
export function classifySingleCitationSentence(
  sentence: string,
  sectionHint: SectionCategory = "unknown"
): Omit<CitationContextEntry, "sentenceIndex"> {
  const markers = extractCitationMarkers(sentence);
  const citationKeys = Array.from(new Set(markers.flatMap((m) => m.keys)));
  const sentenceEval = evaluateSpanIntentAndPolarity(sentence, sectionHint);

  const clauses = splitDiscourseClauses(sentence);
  const markerAttributions: MarkerAttribution[] = markers.map((marker) => {
    if (clauses.length <= 1) {
      return {
        raw: marker.raw,
        keys: marker.keys,
        intent: sentenceEval.intent,
        polarity: sentenceEval.polarity,
        clause: sentence.trim(),
      };
    }

    const mid = (marker.startOffset + marker.endOffset) / 2;
    const owningClause =
      clauses.find((c) => mid >= c.startOffset && mid <= c.endOffset) ?? clauses[0]!;
    const clauseEval = evaluateSpanIntentAndPolarity(owningClause.text, sectionHint);
    const hasLocalCues = clauseEval.matchedCues.length > 0;

    return {
      raw: marker.raw,
      keys: marker.keys,
      intent: hasLocalCues ? clauseEval.intent : sentenceEval.intent,
      polarity: hasLocalCues ? clauseEval.polarity : sentenceEval.polarity,
      clause: owningClause.text.trim(),
    };
  });

  return {
    sentence,
    sectionHint,
    markers,
    citationKeys,
    intent: sentenceEval.intent,
    polarity: sentenceEval.polarity,
    polarityScore: sentenceEval.polarityScore,
    confidence: sentenceEval.confidence,
    scores: sentenceEval.scores,
    matchedCues: sentenceEval.matchedCues,
    markerAttributions,
  };
}

function pickDominantIntent(counts: Record<CitationIntent, number>): CitationIntent {
  let best: CitationIntent = "background";
  let bestCount = -1;
  for (const candidate of INTENT_TIE_ORDER) {
    if (counts[candidate] > bestCount) {
      bestCount = counts[candidate];
      best = candidate;
    }
  }
  return best;
}

function pickDominantPolarity(counts: Record<CitationPolarity, number>): CitationPolarity {
  const order: readonly CitationPolarity[] = ["negative", "positive", "neutral"];
  let best: CitationPolarity = "neutral";
  let bestCount = -1;
  for (const candidate of order) {
    if (counts[candidate] > bestCount) {
      bestCount = counts[candidate];
      best = candidate;
    }
  }
  return best;
}

/**
 * Extracts all citing sentences containing `[12]` / `(Author, 2024)` / `Author (2024)` markers
 * from `fullText`, deterministically classifies each citation context into `"background"`,
 * `"methodology"`, `"corroboration"`, or `"contrast_limitation"`, evaluates polarity, and
 * aggregates document-wide distributions and per-reference profiles.
 */
export function classifyCitationContexts(
  fullText: string,
  options: ClassifyCitationOptions = {}
): CitationContextReport {
  const defaultSection = options.defaultSection ?? "unknown";
  const segmented = segmentAcademicSentences(fullText, defaultSection);

  const contexts: CitationContextEntry[] = [];
  const intentDistribution: Record<CitationIntent, number> = {
    background: 0,
    methodology: 0,
    corroboration: 0,
    contrast_limitation: 0,
  };
  const polarityDistribution: Record<CitationPolarity, number> = {
    positive: 0,
    neutral: 0,
    negative: 0,
  };

  const profileMap = new Map<
    string,
    {
      intentBreakdown: Record<CitationIntent, number>;
      polarityBreakdown: Record<CitationPolarity, number>;
      sentenceIndices: Set<number>;
    }
  >();

  let totalMarkerCount = 0;

  for (const seg of segmented) {
    const markers = extractCitationMarkers(seg.text);
    if (markers.length === 0) {
      continue;
    }

    const classified = classifySingleCitationSentence(seg.text, seg.sectionHint);
    const entry: CitationContextEntry = {
      sentenceIndex: seg.sentenceIndex,
      ...classified,
    };

    contexts.push(entry);
    totalMarkerCount += entry.markers.length;
    intentDistribution[entry.intent]++;
    polarityDistribution[entry.polarity]++;

    for (const attr of entry.markerAttributions) {
      for (const key of attr.keys) {
        let rec = profileMap.get(key);
        if (!rec) {
          rec = {
            intentBreakdown: {
              background: 0,
              methodology: 0,
              corroboration: 0,
              contrast_limitation: 0,
            },
            polarityBreakdown: {
              positive: 0,
              neutral: 0,
              negative: 0,
            },
            sentenceIndices: new Set<number>(),
          };
          profileMap.set(key, rec);
        }
        rec.intentBreakdown[attr.intent]++;
        rec.polarityBreakdown[attr.polarity]++;
        rec.sentenceIndices.add(seg.sentenceIndex);
      }
    }
  }

  const referenceProfiles: CitationReferenceProfile[] = Array.from(profileMap.entries())
    .map(([key, rec]) => {
      const sentenceIndices = Array.from(rec.sentenceIndices).sort((a, b) => a - b);
      const totalMentions = Object.values(rec.intentBreakdown).reduce((s, n) => s + n, 0);
      return {
        key,
        totalMentions,
        dominantIntent: pickDominantIntent(rec.intentBreakdown),
        dominantPolarity: pickDominantPolarity(rec.polarityBreakdown),
        intentBreakdown: rec.intentBreakdown,
        polarityBreakdown: rec.polarityBreakdown,
        sentenceIndices,
      };
    })
    .sort((a, b) => {
      const aNum = /^\d+$/.test(a.key) ? Number(a.key) : Number.NaN;
      const bNum = /^\d+$/.test(b.key) ? Number(b.key) : Number.NaN;
      if (!Number.isNaN(aNum) && !Number.isNaN(bNum)) {
        return aNum - bNum;
      }
      if (!Number.isNaN(aNum)) {
        return -1;
      }
      if (!Number.isNaN(bNum)) {
        return 1;
      }
      return a.key.localeCompare(b.key);
    });

  return {
    totalSentences: segmented.length,
    citingSentenceCount: contexts.length,
    totalMarkerCount,
    uniqueReferenceCount: referenceProfiles.length,
    contexts,
    intentDistribution,
    polarityDistribution,
    referenceProfiles,
  };
}
