/**
 * Reference Library Fuzzy Deduplicator & Preprint-to-Journal Upgrade Matcher
 *
 * Pairs arXiv, ChemRxiv, bioRxiv, medRxiv, and SSRN preprints with their
 * subsequently published peer-reviewed journal records using normalized
 * scientific title similarity, author list similarity, explicit preprint IDs,
 * and publication year windows. Merges BibTeX and RIS entries losslessly
 * without losing PDF attachment paths, user tags, notes, or custom fields,
 * and generates a structured + Markdown upgrade diff report.
 */

export type PreprintServer = 'arXiv' | 'ChemRxiv' | 'bioRxiv' | 'medRxiv' | 'SSRN';

export type BibliographySourceFormat = 'bibtex' | 'ris' | 'structured';

export type RecordClassification = 'preprint' | 'journal' | 'other';

export type MatchMethod = 'explicit-preprint-id' | 'fuzzy-title-author-year';

export interface PdfAttachment {
  label?: string;
  path: string;
  mimeType?: string;
}

export interface ExtraRisTag {
  tag: string;
  value: string;
}

export interface BibliographyEntry {
  id: string;
  citeKeyAliases?: string[];
  sourceFormat: BibliographySourceFormat;
  entryType: string;
  title: string;
  authors: string[];
  year?: number;
  month?: string;
  journal?: string;
  booktitle?: string;
  volume?: string;
  number?: string;
  pages?: string;
  doi?: string;
  url?: string;
  secondaryUrls?: string[];
  eprint?: string;
  archivePrefix?: string;
  primaryClass?: string;
  preprintDoi?: string;
  preprintServer?: PreprintServer;
  publisher?: string;
  abstract?: string;
  issn?: string;
  pmid?: string;
  pmcid?: string;
  pdfPaths: string[];
  attachments?: PdfAttachment[];
  tags: string[];
  notes: string[];
  extraFields?: Record<string, string>;
  extraRisTags?: ExtraRisTag[];
}

export interface PreprintDetectionResult {
  classification: RecordClassification;
  server?: PreprintServer;
  canonicalPreprintId?: string;
  rawPreprintId?: string;
  version?: number;
  linkedPreprintId?: string;
}

export interface NormalizedAuthor {
  family: string;
  given: string;
  initials: string;
}

export type FieldDiffAction = 'upgraded' | 'added' | 'preserved' | 'merged';

export interface UpgradeFieldDiff {
  field: string;
  before?: string;
  after?: string;
  action: FieldDiffAction;
}

export interface CiteKeyMapping {
  activeCiteKey: string;
  previousCiteKeys: string[];
}

export interface PreprintUpgradeMatch {
  preprintId: string;
  journalId: string;
  preprintServer: PreprintServer;
  canonicalPreprintId?: string;
  matchMethod: MatchMethod;
  titleSimilarity: number;
  authorSimilarity: number;
  yearDelta?: number;
  confidenceScore: number;
  mergedEntry: BibliographyEntry;
  mergedBibtex: string;
  mergedRis: string;
  fieldDiffs: UpgradeFieldDiff[];
  preservedPdfPaths: string[];
  preservedTags: string[];
  citeKeyMapping: CiteKeyMapping;
}

export interface DuplicateMergeGroup {
  primaryId: string;
  mergedIds: string[];
  classification: RecordClassification;
  reason: 'same-preprint-id' | 'same-doi' | 'fuzzy-duplicate';
  similarityScore: number;
  mergedEntry: BibliographyEntry;
  preservedPdfPaths: string[];
  preservedTags: string[];
}

export interface ServerUpgradeBreakdown {
  total: number;
  upgraded: number;
  unmatched: number;
}

export interface LibraryUpgradeSummary {
  totalInputEntries: number;
  totalOutputEntries: number;
  upgradedPreprintCount: number;
  duplicateCollapsedCount: number;
  unmatchedPreprintCount: number;
  preservedPdfCount: number;
  preservedTagCount: number;
  byServer: Record<PreprintServer, ServerUpgradeBreakdown>;
}

export interface LibraryUpgradeReport {
  upgrades: PreprintUpgradeMatch[];
  duplicateMerges: DuplicateMergeGroup[];
  unmatchedPreprints: BibliographyEntry[];
  standaloneEntries: BibliographyEntry[];
  finalLibrary: {
    entries: BibliographyEntry[];
    bibtex: string;
    ris: string;
  };
  summary: LibraryUpgradeSummary;
  reportMarkdown: string;
}

export interface MergeOptions {
  citeKeyStrategy?: 'prefer-journal' | 'preserve-preprint';
}

export interface UpgraderOptions extends MergeOptions {
  /** Minimum normalized title similarity for fuzzy upgrade matching (default: 0.78). */
  minTitleSimilarity?: number;
  /** Minimum normalized author similarity for fuzzy upgrade matching (default: 0.50). */
  minAuthorSimilarity?: number;
  /** Minimum weighted composite confidence score for upgrade matching (default: 0.76). */
  minCompositeScore?: number;
  /** Minimum allowed (journalYear - preprintYear) offset (default: -1). */
  minYearOffset?: number;
  /** Maximum allowed (journalYear - preprintYear) offset (default: 3). */
  maxYearOffset?: number;
  /** Minimum composite score for collapsing same-tier fuzzy duplicates (default: 0.90). */
  dedupMinCompositeScore?: number;
}

const PREPRINT_SERVERS: readonly PreprintServer[] = [
  'arXiv',
  'ChemRxiv',
  'bioRxiv',
  'medRxiv',
  'SSRN',
];

const TITLE_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'in',
  'into',
  'is',
  'of',
  'on',
  'or',
  'that',
  'the',
  'their',
  'through',
  'to',
  'toward',
  'towards',
  'using',
  'via',
  'with',
]);

const SURNAME_PARTICLES = new Set([
  'al',
  'bin',
  'da',
  'das',
  'de',
  'del',
  'della',
  'den',
  'der',
  'di',
  'dos',
  'du',
  'el',
  'ibn',
  'la',
  'le',
  'st',
  'ter',
  'van',
  'von',
]);

const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);

const UNICODE_GREEK_MAP: Readonly<Record<string, string>> = {
  α: 'alpha',
  Α: 'alpha',
  β: 'beta',
  Β: 'beta',
  γ: 'gamma',
  Γ: 'gamma',
  δ: 'delta',
  Δ: 'delta',
  ε: 'epsilon',
  Ε: 'epsilon',
  ζ: 'zeta',
  Ζ: 'zeta',
  η: 'eta',
  Η: 'eta',
  θ: 'theta',
  Θ: 'theta',
  ι: 'iota',
  Ι: 'iota',
  κ: 'kappa',
  Κ: 'kappa',
  λ: 'lambda',
  Λ: 'lambda',
  μ: 'mu',
  µ: 'mu',
  Μ: 'mu',
  ν: 'nu',
  Ν: 'nu',
  ξ: 'xi',
  Ξ: 'xi',
  π: 'pi',
  Π: 'pi',
  ρ: 'rho',
  Ρ: 'rho',
  σ: 'sigma',
  ς: 'sigma',
  Σ: 'sigma',
  τ: 'tau',
  Τ: 'tau',
  υ: 'upsilon',
  Υ: 'upsilon',
  φ: 'phi',
  ϕ: 'phi',
  Φ: 'phi',
  χ: 'chi',
  Χ: 'chi',
  ψ: 'psi',
  Ψ: 'psi',
  ω: 'omega',
  Ω: 'omega',
};

const SPECIAL_LATIN_MAP: Readonly<Record<string, string>> = {
  ø: 'o',
  Ø: 'o',
  ł: 'l',
  Ł: 'l',
  ß: 'ss',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  đ: 'd',
  Đ: 'd',
  ð: 'd',
  Ð: 'd',
  þ: 'th',
  Þ: 'th',
};

/**
 * Strips LaTeX accents, formatting macros, math delimiters, and Unicode diacritics
 * while expanding Greek letters and preserving chemical/numerical tokens.
 */
function stripLatexAndDiacritics(input: string, expandGreek: boolean): string {
  let text = input;

  // Common LaTeX special letter commands
  text = text
    .replace(/\{\\aa\}|\\aa\b/gi, 'a')
    .replace(/\{\\ae\}|\\ae\b/gi, 'ae')
    .replace(/\{\\oe\}|\\oe\b/gi, 'oe')
    .replace(/\{\\ss\}|\\ss\b/g, 'ss')
    .replace(/\{\\o\}|\\o\b/gi, 'o')
    .replace(/\{\\l\}|\\l\b/gi, 'l');

  // LaTeX accent macros like {\"u}, \"u, \"{u}, {\c{c}}, \v{s}
  text = text
    .replace(/\{\\["'`^~=uvHckbdrt]\{?([A-Za-z])\}?\}/g, '$1')
    .replace(/\\["'`^~=]\{?([A-Za-z])\}?/g, '$1')
    .replace(/\\[uvHckbdrt](?:\{([A-Za-z])\}|\s+([A-Za-z]))/g, (_m, g1?: string, g2?: string) => g1 ?? g2 ?? '');

  if (expandGreek) {
    text = text.replace(
      /\\(alpha|beta|gamma|delta|varepsilon|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|varphi|phi|chi|psi|omega)\b/gi,
      (_m, name: string) => ` ${name.toLowerCase()} `,
    );
    let mapped = '';
    for (const ch of text) {
      const greek = UNICODE_GREEK_MAP[ch];
      if (greek !== undefined) {
        mapped += ` ${greek} `;
      } else {
        mapped += SPECIAL_LATIN_MAP[ch] ?? ch;
      }
    }
    text = mapped;
  } else {
    let mapped = '';
    for (const ch of text) {
      mapped += SPECIAL_LATIN_MAP[ch] ?? ch;
    }
    text = mapped;
  }

  // Strip HTML sub/sup tags and LaTeX formatting commands while keeping inner content
  text = text
    .replace(/<\/?(?:sub|sup|i|b|em|strong|span)>/gi, '')
    .replace(
      /\\(?:textbf|textit|textrm|textsc|textsf|texttt|textsubscript|textsuperscript|emph|mathrm|mathbf|mathit|mathsf|mathcal|ce|mbox|hbox)\b/g,
      '',
    )
    .replace(/\\[A-Za-z]+\b/g, ' ');

  // Remove math/brace/sub/sup syntax characters without introducing spaces inside formulas like CO$_2$
  text = text.replace(/[$_{}^]/g, '');

  // Unicode NFKD normalization strips combining accent marks and converts subscript digits (₂ -> 2)
  text = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

  return text;
}

/**
 * Normalizes a scientific manuscript title for deterministic fuzzy comparison.
 */
export function normalizeScientificTitle(title: string): string {
  const cleaned = stripLatexAndDiacritics(title, true)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return cleaned;
}

function extractSeriesPartMarker(normalizedTitle: string): string | undefined {
  const romanMap: Record<string, string> = {
    i: '1',
    ii: '2',
    iii: '3',
    iv: '4',
    v: '5',
    vi: '6',
    vii: '7',
    viii: '8',
    ix: '9',
    x: '10',
  };
  const match = /\b(?:part|paper)\s+([0-9]+|i|ii|iii|iv|v|vi|vii|viii|ix|x)\b/.exec(normalizedTitle);
  if (!match || !match[1]) {
    return undefined;
  }
  const token = match[1];
  return romanMap[token] ?? token;
}

function buildBigramCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const compact = text.replace(/\s+/g, ' ');
  if (compact.length < 2) {
    if (compact.length === 1) {
      counts.set(compact, 1);
    }
    return counts;
  }
  for (let i = 0; i < compact.length - 1; i += 1) {
    const bg = compact.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  return counts;
}

function computeBigramDice(a: string, b: string): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  if (a === b) return 1;

  const countsA = buildBigramCounts(a);
  const countsB = buildBigramCounts(b);
  let totalA = 0;
  let totalB = 0;
  let intersection = 0;

  for (const [bg, countA] of countsA.entries()) {
    totalA += countA;
    const countB = countsB.get(bg) ?? 0;
    intersection += Math.min(countA, countB);
  }
  for (const countB of countsB.values()) {
    totalB += countB;
  }
  if (totalA + totalB === 0) return 0;
  return (2 * intersection) / (totalA + totalB);
}

/**
 * Computes deterministic scientific title similarity in [0, 1], combining
 * character bigram Sørensen-Dice, content-token Dice, and shorter-title containment,
 * while guarding against conflicting series/part numerals (e.g., Part I vs Part II).
 */
export function computeTitleSimilarity(titleA: string, titleB: string): number {
  const normA = normalizeScientificTitle(titleA);
  const normB = normalizeScientificTitle(titleB);
  if (normA.length === 0 || normB.length === 0) return 0;
  if (normA === normB) return 1;

  const partA = extractSeriesPartMarker(normA);
  const partB = extractSeriesPartMarker(normB);
  const hasConflictingPart = partA !== undefined && partB !== undefined && partA !== partB;

  const bigramSim = computeBigramDice(normA, normB);

  const rawTokensA = normA.split(' ').filter((t) => t.length > 0);
  const rawTokensB = normB.split(' ').filter((t) => t.length > 0);
  const contentA = rawTokensA.filter((t) => !TITLE_STOPWORDS.has(t));
  const contentB = rawTokensB.filter((t) => !TITLE_STOPWORDS.has(t));

  const setA = new Set(contentA.length > 0 ? contentA : rawTokensA);
  const setB = new Set(contentB.length > 0 ? contentB : rawTokensB);

  let overlap = 0;
  for (const tok of setA) {
    if (setB.has(tok)) {
      overlap += 1;
    }
  }

  const tokenDice = setA.size + setB.size > 0 ? (2 * overlap) / (setA.size + setB.size) : 0;
  const minSize = Math.min(setA.size, setB.size);
  const tokenContainment = minSize > 0 ? overlap / minSize : 0;

  let score = 0.45 * bigramSim + 0.38 * tokenDice + 0.17 * tokenContainment;
  if (hasConflictingPart) {
    score *= 0.35;
  }

  return Math.max(0, Math.min(1, Number(score.toFixed(6))));
}

function extractInitialsFromGiven(rawGiven: string): string {
  const cleaned = stripLatexAndDiacritics(rawGiven, false)
    .replace(/[{}]/g, '')
    .trim();
  if (!cleaned) return '';

  const parts = cleaned.split(/[\s.\-']+/).filter((p) => p.length > 0);
  let initials = '';
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (NAME_SUFFIXES.has(lower)) continue;
    // PubMed / RIS compact initials like "JA" or "AK"
    if (/^[A-Z]{2,4}$/.test(part)) {
      initials += part.toLowerCase();
    } else {
      const alpha = lower.replace(/[^a-z0-9]/g, '');
      if (alpha.length > 0) {
        initials += alpha[0];
      }
    }
  }
  return initials;
}

/**
 * Parses an academic author string ("Last, First M.", "Last, Jr., First", or "First M. Last")
 * into normalized family name, given string, and given-name initials.
 */
export function parseAuthorName(rawAuthor: string): NormalizedAuthor {
  const trimmed = rawAuthor.trim().replace(/^\{+|\}+$/g, '').trim();
  if (!trimmed) {
    return { family: '', given: '', initials: '' };
  }

  if (trimmed.includes(',')) {
    const segments = trimmed.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    const rawFamily = segments[0] ?? '';
    let rawGiven = '';
    if (segments.length >= 3) {
      const middleNorm = stripLatexAndDiacritics(segments[1] ?? '', false)
        .toLowerCase()
        .replace(/[^a-z]/g, '');
      if (NAME_SUFFIXES.has(middleNorm)) {
        rawGiven = segments.slice(2).join(' ');
      } else {
        rawGiven = segments.slice(1).join(' ');
      }
    } else if (segments.length === 2) {
      rawGiven = segments[1] ?? '';
    }

    const family = stripLatexAndDiacritics(rawFamily, false)
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const given = stripLatexAndDiacritics(rawGiven, false)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const initials = extractInitialsFromGiven(rawGiven);
    return { family, given, initials };
  }

  const rawWords = trimmed.split(/\s+/).filter((w) => w.length > 0);
  while (rawWords.length > 1) {
    const lastNorm = stripLatexAndDiacritics(rawWords[rawWords.length - 1] ?? '', false)
      .toLowerCase()
      .replace(/[^a-z]/g, '');
    if (NAME_SUFFIXES.has(lastNorm)) {
      rawWords.pop();
    } else {
      break;
    }
  }

  if (rawWords.length === 1) {
    const family = stripLatexAndDiacritics(rawWords[0] ?? '', false)
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    return { family, given: '', initials: '' };
  }

  let familyStartIdx = rawWords.length - 1;
  while (familyStartIdx > 1) {
    const prevNorm = stripLatexAndDiacritics(rawWords[familyStartIdx - 1] ?? '', false)
      .toLowerCase()
      .replace(/[^a-z]/g, '');
    if (SURNAME_PARTICLES.has(prevNorm)) {
      familyStartIdx -= 1;
    } else {
      break;
    }
  }

  const rawGiven = rawWords.slice(0, familyStartIdx).join(' ');
  const rawFamily = rawWords.slice(familyStartIdx).join(' ');
  const family = stripLatexAndDiacritics(rawFamily, false)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const given = stripLatexAndDiacritics(rawGiven, false)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const initials = extractInitialsFromGiven(rawGiven);

  return { family, given, initials };
}

function authorsCompatible(a: NormalizedAuthor, b: NormalizedAuthor): boolean {
  if (!a.family || !b.family) return false;
  if (a.family !== b.family) return false;
  if (a.initials.length > 0 && b.initials.length > 0) {
    return a.initials[0] === b.initials[0];
  }
  return true;
}

/**
 * Computes author list similarity in [0, 1], combining greedy 1-to-1 author
 * Sørensen-Dice overlap with first-author and last/corresponding-author anchors.
 */
export function computeAuthorSimilarity(
  authorsA: readonly string[],
  authorsB: readonly string[],
): number {
  const parsedA = authorsA.map(parseAuthorName).filter((a) => a.family.length > 0);
  const parsedB = authorsB.map(parseAuthorName).filter((b) => b.family.length > 0);

  if (parsedA.length === 0 || parsedB.length === 0) return 0;

  const matchedB = new Set<number>();
  let matchCount = 0;

  for (const authA of parsedA) {
    for (let j = 0; j < parsedB.length; j += 1) {
      if (matchedB.has(j)) continue;
      const authB = parsedB[j];
      if (authB && authorsCompatible(authA, authB)) {
        matchedB.add(j);
        matchCount += 1;
        break;
      }
    }
  }

  if (matchCount === 0) return 0;

  const dice = (2 * matchCount) / (parsedA.length + parsedB.length);
  const firstA = parsedA[0];
  const firstB = parsedB[0];
  const lastA = parsedA[parsedA.length - 1];
  const lastB = parsedB[parsedB.length - 1];

  const firstMatch = firstA && firstB && authorsCompatible(firstA, firstB) ? 1 : 0;
  const lastMatch = lastA && lastB && authorsCompatible(lastA, lastB) ? 1 : 0;

  const score = 0.65 * dice + 0.20 * firstMatch + 0.15 * lastMatch;
  return Math.max(0, Math.min(1, Number(score.toFixed(6))));
}

export function normalizeDoi(rawDoi?: string): string | undefined {
  if (!rawDoi) return undefined;
  let cleaned = rawDoi
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim();
  if (!cleaned) return undefined;
  // Remove trailing punctuation accidentally captured
  cleaned = cleaned.replace(/[.,;]+$/, '');
  return cleaned || undefined;
}

interface ExtractedIdInfo {
  server: PreprintServer;
  canonicalId: string;
  rawId: string;
  version?: number;
}

function extractArxivIdFromText(text?: string): ExtractedIdInfo | undefined {
  if (!text) return undefined;
  const doiMatch = /10\.48550\/arxiv\.([0-9]{4}\.[0-9]{4,5}|[a-z\-]+(?:\.[a-z]{2})?\/[0-9]{7})(?:v([0-9]+))?/i.exec(
    text,
  );
  if (doiMatch && doiMatch[1]) {
    const base = doiMatch[1].toLowerCase();
    const ver = doiMatch[2] ? Number.parseInt(doiMatch[2], 10) : undefined;
    return {
      server: 'arXiv',
      canonicalId: `arxiv:${base}`,
      rawId: ver !== undefined ? `${base}v${ver}` : base,
      version: ver,
    };
  }

  const urlOrPrefixMatch =
    /(?:arxiv(?:\.org\/(?:abs|pdf)\/|\s*:\s*)|\bcorr\s+abs\/)([0-9]{4}\.[0-9]{4,5}|[a-z\-]+(?:\.[a-z]{2})?\/[0-9]{7})(?:v([0-9]+))?/i.exec(
      text,
    );
  if (urlOrPrefixMatch && urlOrPrefixMatch[1]) {
    const base = urlOrPrefixMatch[1].toLowerCase();
    const ver = urlOrPrefixMatch[2] ? Number.parseInt(urlOrPrefixMatch[2], 10) : undefined;
    return {
      server: 'arXiv',
      canonicalId: `arxiv:${base}`,
      rawId: ver !== undefined ? `${base}v${ver}` : base,
      version: ver,
    };
  }

  const bareEprintMatch = /^([0-9]{4}\.[0-9]{4,5}|[a-z\-]+(?:\.[a-z]{2})?\/[0-9]{7})(?:v([0-9]+))?$/i.exec(
    text.trim(),
  );
  if (bareEprintMatch && bareEprintMatch[1]) {
    const base = bareEprintMatch[1].toLowerCase();
    const ver = bareEprintMatch[2] ? Number.parseInt(bareEprintMatch[2], 10) : undefined;
    return {
      server: 'arXiv',
      canonicalId: `arxiv:${base}`,
      rawId: ver !== undefined ? `${base}v${ver}` : base,
      version: ver,
    };
  }

  return undefined;
}

function extractChemrxivIdFromText(text?: string): ExtractedIdInfo | undefined {
  if (!text) return undefined;
  const match = /(10\.26434\/chemrxiv[\-.][a-z0-9\-._]+?)(?:[\-.]v([0-9]+))?(?:$|[\s,;/)])/i.exec(text);
  if (match && match[1]) {
    let base = match[1].toLowerCase();
    let ver = match[2] ? Number.parseInt(match[2], 10) : undefined;
    const trailingVer = /^(.*?)[\-.]v([0-9]+)$/i.exec(base);
    if (trailingVer && trailingVer[1] && trailingVer[2]) {
      base = trailingVer[1];
      ver = Number.parseInt(trailingVer[2], 10);
    }
    return {
      server: 'ChemRxiv',
      canonicalId: `chemrxiv:${base}`,
      rawId: ver !== undefined ? `${base}-v${ver}` : base,
      version: ver,
    };
  }
  return undefined;
}

function extractBiorxivOrMedrxivFromText(
  text: string | undefined,
  preferredServer: 'bioRxiv' | 'medRxiv',
): ExtractedIdInfo | undefined {
  if (!text) return undefined;
  const match = /(10\.1101\/(?:[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]+|[0-9]{5,9}))(?:v([0-9]+))?/i.exec(text);
  if (match && match[1]) {
    const base = match[1].toLowerCase();
    const ver = match[2] ? Number.parseInt(match[2], 10) : undefined;
    const serverPrefix = preferredServer.toLowerCase();
    return {
      server: preferredServer,
      canonicalId: `${serverPrefix}:${base}`,
      rawId: ver !== undefined ? `${base}v${ver}` : base,
      version: ver,
    };
  }
  return undefined;
}

function extractSsrnIdFromText(text?: string): ExtractedIdInfo | undefined {
  if (!text) return undefined;
  const doiMatch = /10\.2139\/ssrn\.([0-9]{5,10})/i.exec(text);
  if (doiMatch && doiMatch[1]) {
    return {
      server: 'SSRN',
      canonicalId: `ssrn:${doiMatch[1]}`,
      rawId: doiMatch[1],
    };
  }
  const urlMatch = /ssrn\.com\/(?:abstract=|sol3\/papers\.cfm\?abstract_id=)([0-9]{5,10})/i.exec(text);
  if (urlMatch && urlMatch[1]) {
    return {
      server: 'SSRN',
      canonicalId: `ssrn:${urlMatch[1]}`,
      rawId: urlMatch[1],
    };
  }
  const journalIdMatch = /\bssrn\b[^0-9]{0,20}([0-9]{6,10})\b/i.exec(text);
  if (journalIdMatch && journalIdMatch[1]) {
    return {
      server: 'SSRN',
      canonicalId: `ssrn:${journalIdMatch[1]}`,
      rawId: journalIdMatch[1],
    };
  }
  return undefined;
}

function isPreprintVenueName(venue?: string): PreprintServer | undefined {
  if (!venue) return undefined;
  const v = venue.trim();
  if (!v) return undefined;
  if (/\barxiv\b/i.test(v) || /^(?:corr|computing\s+research\s+repository)$/i.test(v)) {
    return 'arXiv';
  }
  if (/\bchemrxiv\b/i.test(v)) {
    return 'ChemRxiv';
  }
  if (/\bmedrxiv\b/i.test(v)) {
    return 'medRxiv';
  }
  if (/\bbiorxiv\b/i.test(v)) {
    return 'bioRxiv';
  }
  if (/\bssrn\b/i.test(v)) {
    return 'SSRN';
  }
  return undefined;
}

function isPreprintDoi(doi?: string): boolean {
  const norm = normalizeDoi(doi);
  if (!norm) return false;
  if (/^10\.48550\/arxiv\./i.test(norm)) return true;
  if (/^10\.26434\/chemrxiv/i.test(norm)) return true;
  if (/^10\.1101\/(?:[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]+|[0-9]{5,9})(?:v[0-9]+)?$/i.test(norm)) {
    return true;
  }
  if (/^10\.2139\/ssrn\./i.test(norm)) return true;
  return false;
}

/**
 * Classifies a bibliography entry as a preprint ('arXiv' | 'ChemRxiv' | 'bioRxiv' | 'medRxiv' | 'SSRN'),
 * a peer-reviewed journal/conference publication, or other record, and extracts canonical
 * version-normalized preprint identifiers.
 */
export function detectPreprintInfo(entry: BibliographyEntry): PreprintDetectionResult {
  const doi = normalizeDoi(entry.doi);
  const venue = entry.journal ?? entry.booktitle;
  const venueServer = isPreprintVenueName(venue);

  const combinedContext = [
    entry.preprintServer ?? '',
    venue ?? '',
    entry.publisher ?? '',
    entry.url ?? '',
    ...(entry.secondaryUrls ?? []),
    entry.archivePrefix ?? '',
    entry.preprintDoi ?? '',
    ...entry.notes,
    entry.extraFields?.['howpublished'] ?? '',
    entry.extraFields?.['note'] ?? '',
  ].join(' | ');

  const prefersMedrxiv =
    entry.preprintServer === 'medRxiv' ||
    venueServer === 'medRxiv' ||
    /\bmedrxiv\b/i.test(combinedContext);
  const cshlServer: 'bioRxiv' | 'medRxiv' = prefersMedrxiv ? 'medRxiv' : 'bioRxiv';

  // Extract any preprint ID present across eprint, doi, preprintDoi, url, venue, notes
  const idCandidates: Array<ExtractedIdInfo | undefined> = [
    entry.eprint ? extractArxivIdFromText(entry.eprint) : undefined,
    extractArxivIdFromText(doi),
    extractArxivIdFromText(entry.preprintDoi),
    extractArxivIdFromText(entry.url),
    extractArxivIdFromText(venue),
    extractArxivIdFromText(combinedContext),
    extractChemrxivIdFromText(doi),
    extractChemrxivIdFromText(entry.preprintDoi),
    extractChemrxivIdFromText(entry.url),
    extractChemrxivIdFromText(combinedContext),
    extractBiorxivOrMedrxivFromText(doi, cshlServer),
    extractBiorxivOrMedrxivFromText(entry.preprintDoi, cshlServer),
    extractBiorxivOrMedrxivFromText(entry.url, cshlServer),
    extractBiorxivOrMedrxivFromText(combinedContext, cshlServer),
    extractSsrnIdFromText(doi),
    extractSsrnIdFromText(entry.preprintDoi),
    extractSsrnIdFromText(entry.url),
    extractSsrnIdFromText(combinedContext),
  ];

  const extractedId = idCandidates.find((c): c is ExtractedIdInfo => c !== undefined);

  let mentionedServer: PreprintServer | undefined = entry.preprintServer ?? venueServer ?? extractedId?.server;
  if (!mentionedServer) {
    if (/\bchemrxiv\b/i.test(combinedContext)) mentionedServer = 'ChemRxiv';
    else if (/\bmedrxiv\b/i.test(combinedContext)) mentionedServer = 'medRxiv';
    else if (/\bbiorxiv\b/i.test(combinedContext)) mentionedServer = 'bioRxiv';
    else if (/\bssrn\b/i.test(combinedContext)) mentionedServer = 'SSRN';
    else if (/\barxiv\b/i.test(combinedContext)) mentionedServer = 'arXiv';
  }

  const hasNonPreprintVenue = Boolean(venue && venue.trim().length > 0 && venueServer === undefined);
  const hasNonPreprintDoi = Boolean(doi && !isPreprintDoi(doi));

  // If it has a genuine peer-reviewed venue or non-preprint DOI (and not a preprint venue),
  // it is a published journal/proceedings record (which may still carry a linkedPreprintId!).
  if (hasNonPreprintVenue && (hasNonPreprintDoi || !isPreprintDoi(doi))) {
    return {
      classification: 'journal',
      linkedPreprintId: extractedId?.canonicalId,
    };
  }

  if (hasNonPreprintDoi && venueServer === undefined) {
    return {
      classification: 'journal',
      linkedPreprintId: extractedId?.canonicalId,
    };
  }

  if (mentionedServer !== undefined) {
    return {
      classification: 'preprint',
      server: mentionedServer,
      canonicalPreprintId: extractedId?.canonicalId,
      rawPreprintId: extractedId?.rawId,
      version: extractedId?.version,
      linkedPreprintId: extractedId?.canonicalId,
    };
  }

  const lowerType = entry.entryType.toLowerCase();
  if (hasNonPreprintVenue || lowerType === 'article' || lowerType === 'inproceedings') {
    return {
      classification: 'journal',
    };
  }

  return {
    classification: 'other',
  };
}

function isEscapedAt(str: string, index: number): boolean {
  let backslashes = 0;
  let k = index - 1;
  while (k >= 0 && str[k] === '\\') {
    backslashes += 1;
    k -= 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Parses Zotero / JabRef / Mendeley BibTeX `file` field descriptors as well as plain Windows/POSIX paths.
 */
export function parseFileFieldAttachments(rawFileField: string): PdfAttachment[] {
  const trimmed = rawFileField.trim();
  if (!trimmed) return [];

  // Split top-level ';' (not escaped with '\;')
  const segments: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === ';' && !isEscapedAt(trimmed, i)) {
      if (current.trim().length > 0) {
        segments.push(current.trim());
      }
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    segments.push(current.trim());
  }

  const attachments: PdfAttachment[] = [];
  const unescapePath = (p: string): string => p.replace(/\\([\\:;])/g, '$1').trim();

  for (const seg of segments) {
    // Check bare Windows drive path like "D:/papers/a.pdf" or "C:\papers\a.pdf" with no other colons
    if (/^[A-Za-z]:[\\/][^:]+$/.test(seg)) {
      attachments.push({ path: seg });
      continue;
    }

    // Find unescaped colons that are NOT a Windows drive letter at start of path
    const colonPositions: number[] = [];
    for (let i = 0; i < seg.length; i += 1) {
      if (seg[i] === ':' && !isEscapedAt(seg, i)) {
        const isDriveAfterStart = i === 1 && /[A-Za-z]/.test(seg[0] ?? '') && /[\\/]/.test(seg[2] ?? '');
        const prevColon = colonPositions[colonPositions.length - 1];
        const isDriveAfterFirstColon =
          prevColon !== undefined &&
          i === prevColon + 2 &&
          /[A-Za-z]/.test(seg[i - 1] ?? '') &&
          /[\\/]/.test(seg[i + 1] ?? '');
        if (!isDriveAfterStart && !isDriveAfterFirstColon) {
          colonPositions.push(i);
        }
      }
    }

    if (colonPositions.length >= 2) {
      const c0 = colonPositions[0]!;
      const cLast = colonPositions[colonPositions.length - 1]!;
      const label = unescapePath(seg.slice(0, c0));
      const rawPath = unescapePath(seg.slice(c0 + 1, cLast));
      const mimeType = unescapePath(seg.slice(cLast + 1));
      if (rawPath.length > 0) {
        const item: PdfAttachment = { path: rawPath };
        if (label.length > 0) item.label = label;
        if (mimeType.length > 0) item.mimeType = mimeType;
        attachments.push(item);
      }
    } else {
      const cleanPath = unescapePath(seg);
      if (cleanPath.length > 0) {
        attachments.push({ path: cleanPath });
      }
    }
  }

  return attachments;
}

function normalizePathKey(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^file:\/\/\/?/i, '');
}

function formatBibtexFileField(attachments: readonly PdfAttachment[]): string {
  return attachments
    .map((att) => {
      if (!att.label && !att.mimeType) {
        return att.path;
      }
      const escapedPath = att.path
        .replace(/\\/g, '\\\\')
        .replace(/:/g, '\\:')
        .replace(/;/g, '\\;');
      return `${att.label ?? ''}:${escapedPath}:${att.mimeType ?? 'PDF'}`;
    })
    .join('; ');
}

function splitTopLevelBibtexAuthors(authorField: string): string[] {
  const normalizedWs = authorField.replace(/\s+/g, ' ').trim();
  if (!normalizedWs) return [];

  const result: string[] = [];
  let depth = 0;
  let lastIdx = 0;

  for (let i = 0; i < normalizedWs.length; i += 1) {
    const ch = normalizedWs[i];
    if (ch === '{') depth += 1;
    else if (ch === '}' && depth > 0) depth -= 1;

    if (depth === 0 && normalizedWs.slice(i, i + 5).toLowerCase() === ' and ') {
      const chunk = normalizedWs.slice(lastIdx, i).trim();
      if (chunk.length > 0) result.push(chunk);
      i += 4;
      lastIdx = i + 1;
    }
  }

  const tail = normalizedWs.slice(lastIdx).trim();
  if (tail.length > 0) result.push(tail);
  return result;
}

function parseTagList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function mergeTagsCaseInsensitive(...tagLists: ReadonlyArray<readonly string[]>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of tagLists) {
    for (const rawTag of list) {
      const trimmed = rawTag.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(trimmed);
      }
    }
  }
  return result;
}

function mergeAttachmentsLossless(
  ...groups: ReadonlyArray<{ pdfPaths: readonly string[]; attachments?: readonly PdfAttachment[] }>
): { pdfPaths: string[]; attachments: PdfAttachment[] } {
  const byKey = new Map<string, PdfAttachment>();
  const orderedKeys: string[] = [];

  const upsert = (att: PdfAttachment): void => {
    const cleanPath = att.path.trim();
    if (!cleanPath) return;
    const key = normalizePathKey(cleanPath);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        path: cleanPath,
        ...(att.label ? { label: att.label } : {}),
        ...(att.mimeType ? { mimeType: att.mimeType } : {}),
      });
      orderedKeys.push(key);
    } else {
      if (!existing.label && att.label) existing.label = att.label;
      if (!existing.mimeType && att.mimeType) existing.mimeType = att.mimeType;
    }
  };

  for (const grp of groups) {
    for (const att of grp.attachments ?? []) {
      upsert(att);
    }
    for (const pathStr of grp.pdfPaths) {
      upsert({ path: pathStr });
    }
  }

  const attachments = orderedKeys.map((k) => byKey.get(k)!);
  const pdfPaths = attachments.map((a) => a.path);
  return { pdfPaths, attachments };
}

function mergeUniqueStrings(...lists: ReadonlyArray<readonly string[]>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const item of list) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
  }
  return out;
}

/**
 * Parses a BibTeX library string into structured BibliographyEntry records,
 * supporting nested braces, @string macros, PDF file fields, user tags, and custom fields.
 */
export function parseBibtex(bibtexText: string): BibliographyEntry[] {
  const entries: BibliographyEntry[] = [];
  const stringMacros = new Map<string, string>();
  const len = bibtexText.length;
  let pos = 0;

  const skipWhitespace = (): void => {
    while (pos < len && /\s/.test(bibtexText[pos] ?? '')) {
      pos += 1;
    }
  };

  const readIdentifier = (): string => {
    const start = pos;
    while (pos < len && /[A-Za-z0-9_:\-./+]/.test(bibtexText[pos] ?? '')) {
      pos += 1;
    }
    return bibtexText.slice(start, pos);
  };

  const readBalancedBlock = (openChar: '{' | '('): string => {
    let outerDepth = 0;
    let innerBraceDepth = 0;
    const start = pos;
    while (pos < len) {
      const ch = bibtexText[pos];
      if (ch === '\\') {
        pos += 2;
        continue;
      }
      if (openChar === '{') {
        if (ch === '{') outerDepth += 1;
        else if (ch === '}') {
          outerDepth -= 1;
          if (outerDepth === 0) {
            const inner = bibtexText.slice(start + 1, pos);
            pos += 1;
            return inner;
          }
        }
      } else {
        if (pos === start && ch === '(') {
          outerDepth = 1;
        } else if (ch === '{') {
          innerBraceDepth += 1;
        } else if (ch === '}' && innerBraceDepth > 0) {
          innerBraceDepth -= 1;
        } else if (innerBraceDepth === 0 && ch === '(') {
          outerDepth += 1;
        } else if (innerBraceDepth === 0 && ch === ')') {
          outerDepth -= 1;
          if (outerDepth === 0) {
            const inner = bibtexText.slice(start + 1, pos);
            pos += 1;
            return inner;
          }
        }
      }
      pos += 1;
    }
    return bibtexText.slice(start + 1);
  };

  const parseFieldValueFromBody = (body: string, cursorObj: { idx: number }): string => {
    const bLen = body.length;
    const skipBodyWs = (): void => {
      while (cursorObj.idx < bLen && /\s/.test(body[cursorObj.idx] ?? '')) {
        cursorObj.idx += 1;
      }
    };

    const parts: string[] = [];
    while (cursorObj.idx < bLen) {
      skipBodyWs();
      const ch = body[cursorObj.idx];
      if (ch === '{') {
        let depth = 0;
        const start = cursorObj.idx;
        while (cursorObj.idx < bLen) {
          const c = body[cursorObj.idx];
          if (c === '\\') {
            cursorObj.idx += 2;
            continue;
          }
          if (c === '{') depth += 1;
          else if (c === '}') {
            depth -= 1;
            if (depth === 0) {
              parts.push(body.slice(start + 1, cursorObj.idx));
              cursorObj.idx += 1;
              break;
            }
          }
          cursorObj.idx += 1;
        }
      } else if (ch === '"') {
        cursorObj.idx += 1;
        const start = cursorObj.idx;
        let braceDepth = 0;
        while (cursorObj.idx < bLen) {
          const c = body[cursorObj.idx];
          if (c === '\\') {
            cursorObj.idx += 2;
            continue;
          }
          if (c === '{') braceDepth += 1;
          else if (c === '}' && braceDepth > 0) braceDepth -= 1;
          else if (c === '"' && braceDepth === 0) {
            parts.push(body.slice(start, cursorObj.idx));
            cursorObj.idx += 1;
            break;
          }
          cursorObj.idx += 1;
        }
      } else {
        const start = cursorObj.idx;
        while (cursorObj.idx < bLen && !/[,#\s}]/.test(body[cursorObj.idx] ?? '')) {
          cursorObj.idx += 1;
        }
        const rawToken = body.slice(start, cursorObj.idx).trim();
        if (rawToken.length > 0) {
          parts.push(stringMacros.get(rawToken.toLowerCase()) ?? rawToken);
        }
      }

      skipBodyWs();
      if (body[cursorObj.idx] === '#') {
        cursorObj.idx += 1;
      } else {
        break;
      }
    }

    return parts.join('').replace(/\s+/g, ' ').trim();
  };

  while (pos < len) {
    const atIdx = bibtexText.indexOf('@', pos);
    if (atIdx === -1) break;
    pos = atIdx + 1;
    skipWhitespace();
    const rawEntryType = readIdentifier();
    if (!rawEntryType) continue;
    const entryTypeLower = rawEntryType.toLowerCase();

    skipWhitespace();
    const opener = bibtexText[pos];
    if (opener !== '{' && opener !== '(') continue;
    const blockContent = readBalancedBlock(opener);

    if (entryTypeLower === 'comment' || entryTypeLower === 'preamble') {
      continue;
    }

    if (entryTypeLower === 'string') {
      const eqIdx = blockContent.indexOf('=');
      if (eqIdx !== -1) {
        const macroKey = blockContent.slice(0, eqIdx).trim().toLowerCase();
        const cursor = { idx: eqIdx + 1 };
        const macroVal = parseFieldValueFromBody(blockContent, cursor);
        if (macroKey) {
          stringMacros.set(macroKey, macroVal);
        }
      }
      continue;
    }

    const firstComma = blockContent.indexOf(',');
    if (firstComma === -1) continue;
    const citeKey = blockContent.slice(0, firstComma).trim();
    const fieldsBody = blockContent.slice(firstComma + 1);

    const fields = new Map<string, string>();
    const cursor = { idx: 0 };
    while (cursor.idx < fieldsBody.length) {
      while (cursor.idx < fieldsBody.length && /[\s,]/.test(fieldsBody[cursor.idx] ?? '')) {
        cursor.idx += 1;
      }
      if (cursor.idx >= fieldsBody.length) break;

      const keyStart = cursor.idx;
      while (cursor.idx < fieldsBody.length && /[A-Za-z0-9_:\-./+]/.test(fieldsBody[cursor.idx] ?? '')) {
        cursor.idx += 1;
      }
      const fieldKey = fieldsBody.slice(keyStart, cursor.idx).trim().toLowerCase();
      if (!fieldKey) {
        cursor.idx += 1;
        continue;
      }

      while (cursor.idx < fieldsBody.length && /\s/.test(fieldsBody[cursor.idx] ?? '')) {
        cursor.idx += 1;
      }
      if (fieldsBody[cursor.idx] !== '=') {
        continue;
      }
      cursor.idx += 1;
      const fieldVal = parseFieldValueFromBody(fieldsBody, cursor);
      fields.set(fieldKey, fieldVal);
    }

    const handledKeys = new Set([
      'title',
      'author',
      'year',
      'date',
      'month',
      'journal',
      'journaltitle',
      'booktitle',
      'volume',
      'number',
      'issue',
      'pages',
      'doi',
      'url',
      'eprint',
      'archiveprefix',
      'eprinttype',
      'primaryclass',
      'eprintclass',
      'preprintdoi',
      'publisher',
      'abstract',
      'issn',
      'pmid',
      'pmcid',
      'file',
      'pdf',
      'local-url',
      'keywords',
      'tags',
      'mendeley-tags',
      'groups',
      'annote',
      'annotation',
      'ids',
    ]);

    const yearRaw = fields.get('year') ?? fields.get('date')?.slice(0, 4);
    const parsedYear = yearRaw ? Number.parseInt(yearRaw, 10) : Number.NaN;
    const year = Number.isFinite(parsedYear) ? parsedYear : undefined;

    const rawAttachments: PdfAttachment[] = [
      ...(fields.has('file') ? parseFileFieldAttachments(fields.get('file')!) : []),
      ...(fields.has('pdf') ? parseFileFieldAttachments(fields.get('pdf')!) : []),
      ...(fields.has('local-url') ? parseFileFieldAttachments(fields.get('local-url')!) : []),
    ];
    const mergedAtt = mergeAttachmentsLossless({ pdfPaths: [], attachments: rawAttachments });

    const tags = mergeTagsCaseInsensitive(
      parseTagList(fields.get('keywords')),
      parseTagList(fields.get('tags')),
      parseTagList(fields.get('mendeley-tags')),
      parseTagList(fields.get('groups')),
    );

    const notes = mergeUniqueStrings(
      fields.get('annote') ? [fields.get('annote')!] : [],
      fields.get('annotation') ? [fields.get('annotation')!] : [],
    );

    const aliases = parseTagList(fields.get('ids'));

    const extraFields: Record<string, string> = {};
    for (const [k, v] of fields.entries()) {
      if (!handledKeys.has(k) && v.length > 0) {
        extraFields[k] = v;
      }
    }

    const entry: BibliographyEntry = {
      id: citeKey || `bib_${entries.length + 1}`,
      ...(aliases.length > 0 ? { citeKeyAliases: aliases } : {}),
      sourceFormat: 'bibtex',
      entryType: entryTypeLower,
      title: fields.get('title') ?? '',
      authors: splitTopLevelBibtexAuthors(fields.get('author') ?? ''),
      ...(year !== undefined ? { year } : {}),
      ...(fields.get('month') ? { month: fields.get('month') } : {}),
      ...((fields.get('journal') ?? fields.get('journaltitle'))
        ? { journal: fields.get('journal') ?? fields.get('journaltitle') }
        : {}),
      ...(fields.get('booktitle') ? { booktitle: fields.get('booktitle') } : {}),
      ...(fields.get('volume') ? { volume: fields.get('volume') } : {}),
      ...((fields.get('number') ?? fields.get('issue'))
        ? { number: fields.get('number') ?? fields.get('issue') }
        : {}),
      ...(fields.get('pages') ? { pages: fields.get('pages') } : {}),
      ...(normalizeDoi(fields.get('doi')) ? { doi: normalizeDoi(fields.get('doi')) } : {}),
      ...(fields.get('url') ? { url: fields.get('url') } : {}),
      ...(fields.get('eprint') ? { eprint: fields.get('eprint') } : {}),
      ...((fields.get('archiveprefix') ?? fields.get('eprinttype'))
        ? { archivePrefix: fields.get('archiveprefix') ?? fields.get('eprinttype') }
        : {}),
      ...((fields.get('primaryclass') ?? fields.get('eprintclass'))
        ? { primaryClass: fields.get('primaryclass') ?? fields.get('eprintclass') }
        : {}),
      ...(normalizeDoi(fields.get('preprintdoi'))
        ? { preprintDoi: normalizeDoi(fields.get('preprintdoi')) }
        : {}),
      ...(fields.get('publisher') ? { publisher: fields.get('publisher') } : {}),
      ...(fields.get('abstract') ? { abstract: fields.get('abstract') } : {}),
      ...(fields.get('issn') ? { issn: fields.get('issn') } : {}),
      ...(fields.get('pmid') ? { pmid: fields.get('pmid') } : {}),
      ...(fields.get('pmcid') ? { pmcid: fields.get('pmcid') } : {}),
      pdfPaths: mergedAtt.pdfPaths,
      ...(mergedAtt.attachments.length > 0 ? { attachments: mergedAtt.attachments } : {}),
      tags,
      notes,
      ...(Object.keys(extraFields).length > 0 ? { extraFields } : {}),
    };

    const detection = detectPreprintInfo(entry);
    if (detection.classification === 'preprint' && detection.server) {
      entry.preprintServer = detection.server;
    }

    entries.push(entry);
  }

  return entries;
}

/**
 * Formats one or more BibliographyEntry records into deterministic, lossless BibTeX.
 */
export function formatBibtex(input: BibliographyEntry | readonly BibliographyEntry[]): string {
  const list: readonly BibliographyEntry[] = Array.isArray(input)
    ? input
    : [input as BibliographyEntry];

  return list
    .map((entry) => {
      const entryType = entry.entryType || 'article';
      const lines: string[] = [`@${entryType}{${entry.id},`];
      const emittedKeys = new Set<string>();

      const pushField = (key: string, value?: string | number): void => {
        if (value === undefined) return;
        const str = String(value).trim();
        if (!str) return;
        emittedKeys.add(key.toLowerCase());
        lines.push(`  ${key} = {${str}},`);
      };

      if (entry.citeKeyAliases && entry.citeKeyAliases.length > 0) {
        pushField('ids', entry.citeKeyAliases.join(', '));
      }
      pushField('title', entry.title);
      if (entry.authors.length > 0) {
        pushField('author', entry.authors.join(' and '));
      }
      pushField('journal', entry.journal);
      pushField('booktitle', entry.booktitle);
      pushField('year', entry.year);
      pushField('month', entry.month);
      pushField('volume', entry.volume);
      pushField('number', entry.number);
      pushField('pages', entry.pages);
      pushField('doi', entry.doi);
      pushField('url', entry.url);
      pushField('eprint', entry.eprint);
      pushField('archiveprefix', entry.archivePrefix);
      pushField('primaryclass', entry.primaryClass);
      pushField('preprintdoi', entry.preprintDoi);
      pushField('publisher', entry.publisher);
      pushField('issn', entry.issn);
      pushField('pmid', entry.pmid);
      pushField('pmcid', entry.pmcid);
      pushField('abstract', entry.abstract);

      const mergedAtt = mergeAttachmentsLossless({
        pdfPaths: entry.pdfPaths,
        attachments: entry.attachments,
      });
      if (mergedAtt.attachments.length > 0) {
        pushField('file', formatBibtexFileField(mergedAtt.attachments));
      }

      if (entry.tags.length > 0) {
        pushField('keywords', entry.tags.join(', '));
      }

      if (entry.notes.length > 0) {
        pushField('annote', entry.notes.join(' | '));
      }

      if (entry.extraFields) {
        const sortedExtraKeys = Object.keys(entry.extraFields).sort();
        for (const extraKey of sortedExtraKeys) {
          if (!emittedKeys.has(extraKey.toLowerCase())) {
            pushField(extraKey, entry.extraFields[extraKey]);
          }
        }
      }

      lines.push('}');
      return lines.join('\n');
    })
    .join('\n\n');
}

function mapRisTypeToBibtex(risType: string): string {
  const upper = risType.trim().toUpperCase();
  switch (upper) {
    case 'JOUR':
      return 'article';
    case 'CONF':
    case 'CPAPER':
      return 'inproceedings';
    case 'BOOK':
      return 'book';
    case 'CHAP':
      return 'incollection';
    case 'THES':
      return 'phdthesis';
    case 'UNPB':
      return 'unpublished';
    case 'ELEC':
    case 'GEN':
    default:
      return 'misc';
  }
}

function mapBibtexTypeToRis(entryType: string): string {
  const lower = entryType.trim().toLowerCase();
  switch (lower) {
    case 'article':
      return 'JOUR';
    case 'inproceedings':
    case 'conference':
      return 'CPAPER';
    case 'book':
      return 'BOOK';
    case 'incollection':
      return 'CHAP';
    case 'phdthesis':
    case 'mastersthesis':
      return 'THES';
    case 'unpublished':
      return 'UNPB';
    default:
      return 'GEN';
  }
}

/**
 * Parses an RIS bibliography string into structured BibliographyEntry records,
 * preserving L1/L2 PDF attachment paths, KW user tags, N1 notes, and extra RIS tags.
 */
export function parseRis(risText: string): BibliographyEntry[] {
  const lines = risText.split(/\r?\n/);
  const rawRecords: Array<Array<{ tag: string; value: string }>> = [];
  let currentRecord: Array<{ tag: string; value: string }> | undefined;

  for (const line of lines) {
    const tagMatch = /^([A-Z0-9]{2})\s+-\s?(.*)$/.exec(line);
    if (tagMatch && tagMatch[1]) {
      const tag = tagMatch[1];
      const value = (tagMatch[2] ?? '').trim();

      if (tag === 'TY') {
        if (currentRecord && currentRecord.length > 0) {
          rawRecords.push(currentRecord);
        }
        currentRecord = [{ tag, value }];
      } else if (tag === 'ER') {
        if (currentRecord && currentRecord.length > 0) {
          rawRecords.push(currentRecord);
        }
        currentRecord = undefined;
      } else {
        if (!currentRecord) {
          currentRecord = [];
        }
        currentRecord.push({ tag, value });
      }
    } else if (currentRecord && currentRecord.length > 0 && line.trim().length > 0) {
      const prev = currentRecord[currentRecord.length - 1];
      if (prev) {
        prev.value = `${prev.value} ${line.trim()}`.trim();
      }
    }
  }
  if (currentRecord && currentRecord.length > 0) {
    rawRecords.push(currentRecord);
  }

  return rawRecords.map((rec, idx) => {
    let risType = 'GEN';
    let id = '';
    let title = '';
    const authors: string[] = [];
    let year: number | undefined;
    let journal: string | undefined;
    let booktitle: string | undefined;
    let volume: string | undefined;
    let number: string | undefined;
    let startPage: string | undefined;
    let endPage: string | undefined;
    let doi: string | undefined;
    const urls: string[] = [];
    let publisher: string | undefined;
    let abstract: string | undefined;
    let issn: string | undefined;
    let pmid: string | undefined;
    let eprint: string | undefined;
    let preprintDoi: string | undefined;
    const citeKeyAliases: string[] = [];
    const pdfPaths: string[] = [];
    const tags: string[] = [];
    const notes: string[] = [];
    const extraRisTags: ExtraRisTag[] = [];

    for (const { tag, value } of rec) {
      if (!value && tag !== 'TY') continue;
      switch (tag) {
        case 'TY':
          risType = value || 'GEN';
          break;
        case 'ID':
          id = value;
          break;
        case 'TI':
        case 'T1':
          if (!title) title = value;
          break;
        case 'AU':
        case 'A1':
          authors.push(value);
          break;
        case 'PY':
        case 'Y1':
        case 'DA': {
          if (year === undefined) {
            const ym = /\b(19[0-9]{2}|20[0-9]{2})\b/.exec(value);
            if (ym && ym[1]) {
              year = Number.parseInt(ym[1], 10);
            }
          }
          break;
        }
        case 'JO':
        case 'JF':
        case 'JA':
          if (!journal) journal = value;
          break;
        case 'T2':
          if (risType.toUpperCase() === 'JOUR' && !journal) {
            journal = value;
          } else if (!booktitle) {
            booktitle = value;
          }
          break;
        case 'VL':
          volume = value;
          break;
        case 'IS':
          number = value;
          break;
        case 'SP':
          startPage = value;
          break;
        case 'EP':
          endPage = value;
          break;
        case 'DO':
          doi = normalizeDoi(value);
          break;
        case 'UR':
          urls.push(value);
          break;
        case 'PB':
          publisher = value;
          break;
        case 'AB':
        case 'N2':
          if (!abstract) abstract = value;
          break;
        case 'SN':
          issn = value;
          break;
        case 'AN': {
          const arxiv = extractArxivIdFromText(value);
          if (arxiv) {
            eprint = arxiv.rawId;
          } else if (/^(?:PMID:\s*)?([0-9]{6,10})$/i.test(value)) {
            pmid = value.replace(/^PMID:\s*/i, '');
          } else {
            extraRisTags.push({ tag, value });
          }
          break;
        }
        case 'L1':
        case 'L2':
          pdfPaths.push(value.replace(/^file:\/\/\/?/i, ''));
          break;
        case 'KW':
          tags.push(...parseTagList(value));
          break;
        case 'N1':
        case 'RN':
          notes.push(value);
          break;
        case 'C1': {
          const ppDoiMatch = /^PreprintDOI:\s*(.+)$/i.exec(value);
          const eprintMatch = /^Eprint:\s*(.+)$/i.exec(value);
          if (ppDoiMatch && ppDoiMatch[1]) {
            preprintDoi = normalizeDoi(ppDoiMatch[1]);
          } else if (eprintMatch && eprintMatch[1]) {
            eprint = eprintMatch[1].trim();
          } else {
            extraRisTags.push({ tag, value });
          }
          break;
        }
        case 'C2': {
          const aliasMatch = /^CiteKeyAliases:\s*(.+)$/i.exec(value);
          if (aliasMatch && aliasMatch[1]) {
            citeKeyAliases.push(...parseTagList(aliasMatch[1]));
          } else {
            extraRisTags.push({ tag, value });
          }
          break;
        }
        default:
          extraRisTags.push({ tag, value });
          break;
      }
    }

    const pages =
      startPage && endPage && startPage !== endPage
        ? `${startPage}--${endPage}`
        : startPage ?? endPage;

    const mergedAtt = mergeAttachmentsLossless({ pdfPaths });
    const dedupTags = mergeTagsCaseInsensitive(tags);
    const dedupNotes = mergeUniqueStrings(notes);
    const uniqueUrls = mergeUniqueStrings(urls);

    const firstAuthorFamily = authors[0] ? parseAuthorName(authors[0]).family.replace(/\s+/g, '') : 'record';
    const generatedId = `${firstAuthorFamily || 'record'}${year ?? ''}_${idx + 1}`;

    const entry: BibliographyEntry = {
      id: id || generatedId,
      ...(citeKeyAliases.length > 0 ? { citeKeyAliases } : {}),
      sourceFormat: 'ris',
      entryType: mapRisTypeToBibtex(risType),
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(journal ? { journal } : {}),
      ...(booktitle ? { booktitle } : {}),
      ...(volume ? { volume } : {}),
      ...(number ? { number } : {}),
      ...(pages ? { pages } : {}),
      ...(doi ? { doi } : {}),
      ...(uniqueUrls[0] ? { url: uniqueUrls[0] } : {}),
      ...(uniqueUrls.length > 1 ? { secondaryUrls: uniqueUrls.slice(1) } : {}),
      ...(eprint ? { eprint } : {}),
      ...(preprintDoi ? { preprintDoi } : {}),
      ...(publisher ? { publisher } : {}),
      ...(abstract ? { abstract } : {}),
      ...(issn ? { issn } : {}),
      ...(pmid ? { pmid } : {}),
      pdfPaths: mergedAtt.pdfPaths,
      ...(mergedAtt.attachments.length > 0 ? { attachments: mergedAtt.attachments } : {}),
      tags: dedupTags,
      notes: dedupNotes,
      ...(extraRisTags.length > 0 ? { extraRisTags } : {}),
    };

    const detection = detectPreprintInfo(entry);
    if (detection.classification === 'preprint' && detection.server) {
      entry.preprintServer = detection.server;
    }

    return entry;
  });
}

/**
 * Formats one or more BibliographyEntry records into deterministic, lossless RIS.
 */
export function formatRis(input: BibliographyEntry | readonly BibliographyEntry[]): string {
  const list: readonly BibliographyEntry[] = Array.isArray(input)
    ? input
    : [input as BibliographyEntry];

  return list
    .map((entry) => {
      const lines: string[] = [];
      const pushTag = (tag: string, value?: string | number): void => {
        if (value === undefined) return;
        const str = String(value).trim();
        if (!str) return;
        lines.push(`${tag}  - ${str}`);
      };

      pushTag('TY', mapBibtexTypeToRis(entry.entryType));
      pushTag('ID', entry.id);
      if (entry.citeKeyAliases && entry.citeKeyAliases.length > 0) {
        pushTag('C2', `CiteKeyAliases: ${entry.citeKeyAliases.join(', ')}`);
      }
      pushTag('TI', entry.title);
      for (const author of entry.authors) {
        pushTag('AU', author);
      }
      pushTag('PY', entry.year);
      pushTag('JO', entry.journal);
      if (entry.booktitle) {
        pushTag('T2', entry.booktitle);
      }
      pushTag('VL', entry.volume);
      pushTag('IS', entry.number);

      if (entry.pages) {
        const pageParts = entry.pages.split(/--|–|-/).map((p) => p.trim()).filter((p) => p.length > 0);
        if (pageParts.length >= 2) {
          pushTag('SP', pageParts[0]);
          pushTag('EP', pageParts[pageParts.length - 1]);
        } else {
          pushTag('SP', entry.pages);
        }
      }

      pushTag('DO', entry.doi);
      pushTag('UR', entry.url);
      for (const secUrl of entry.secondaryUrls ?? []) {
        pushTag('UR', secUrl);
      }
      pushTag('PB', entry.publisher);
      pushTag('SN', entry.issn);
      pushTag('AB', entry.abstract);

      if (entry.pmid) {
        pushTag('AN', `PMID:${entry.pmid}`);
      }
      if (entry.eprint) {
        pushTag('C1', `Eprint: ${entry.eprint}`);
      }
      if (entry.preprintDoi) {
        pushTag('C1', `PreprintDOI: ${entry.preprintDoi}`);
      }

      const mergedAtt = mergeAttachmentsLossless({
        pdfPaths: entry.pdfPaths,
        attachments: entry.attachments,
      });
      for (const pdfPath of mergedAtt.pdfPaths) {
        pushTag('L1', pdfPath);
      }

      for (const tag of entry.tags) {
        pushTag('KW', tag);
      }

      for (const note of entry.notes) {
        pushTag('N1', note);
      }

      for (const extra of entry.extraRisTags ?? []) {
        pushTag(extra.tag, extra.value);
      }

      lines.push('ER  - ');
      return lines.join('\n');
    })
    .join('\n\n');
}

/**
 * Auto-detects and parses BibTeX, RIS, or mixed BibTeX + RIS library text.
 */
export function parseBibliography(rawText: string): BibliographyEntry[] {
  const results: BibliographyEntry[] = [];
  if (/@[A-Za-z]+\s*[{(]/.test(rawText)) {
    results.push(...parseBibtex(rawText));
  }
  if (/^TY\s+-\s+/m.test(rawText)) {
    results.push(...parseRis(rawText));
  }
  return results;
}

function scoreEntryCompleteness(entry: BibliographyEntry): number {
  let score = 0;
  if (entry.doi) score += 4;
  if (entry.journal) score += 3;
  if (entry.volume) score += 2;
  if (entry.number) score += 1;
  if (entry.pages) score += 2;
  if (entry.year !== undefined) score += 2;
  if (entry.abstract) score += 2;
  if (entry.pmid) score += 1;
  if (entry.pmcid) score += 1;
  if (entry.eprint) score += 1;
  score += Math.min(3, entry.authors.length * 0.5);
  return score;
}

function mergeExtraRisTags(
  ...lists: ReadonlyArray<readonly ExtraRisTag[] | undefined>
): ExtraRisTag[] {
  const seen = new Set<string>();
  const out: ExtraRisTag[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const item of list) {
      const key = `${item.tag}::${item.value.trim()}`;
      if (!seen.has(key) && item.value.trim().length > 0) {
        seen.add(key);
        out.push({ tag: item.tag, value: item.value.trim() });
      }
    }
  }
  return out;
}

function mergeSameTierDuplicates(primary: BibliographyEntry, secondary: BibliographyEntry): BibliographyEntry {
  const aliases = mergeUniqueStrings(
    primary.citeKeyAliases ?? [],
    secondary.id !== primary.id ? [secondary.id] : [],
    secondary.citeKeyAliases ?? [],
  ).filter((a) => a !== primary.id);

  const mergedAtt = mergeAttachmentsLossless(primary, secondary);
  const mergedTags = mergeTagsCaseInsensitive(primary.tags, secondary.tags);
  const mergedNotes = mergeUniqueStrings(primary.notes, secondary.notes);

  const primaryUrl = primary.url ?? secondary.url;
  const secondaryUrls = mergeUniqueStrings(
    primary.secondaryUrls ?? [],
    secondary.url && secondary.url !== primaryUrl ? [secondary.url] : [],
    secondary.secondaryUrls ?? [],
  ).filter((u) => u !== primaryUrl);

  const extraFields: Record<string, string> = {
    ...(secondary.extraFields ?? {}),
    ...(primary.extraFields ?? {}),
  };
  const extraRisTags = mergeExtraRisTags(primary.extraRisTags, secondary.extraRisTags);

  return {
    id: primary.id,
    ...(aliases.length > 0 ? { citeKeyAliases: aliases } : {}),
    sourceFormat: primary.sourceFormat,
    entryType: primary.entryType || secondary.entryType,
    title: primary.title.length >= secondary.title.length ? primary.title : secondary.title,
    authors: primary.authors.length >= secondary.authors.length ? primary.authors : secondary.authors,
    ...((primary.year ?? secondary.year) !== undefined ? { year: primary.year ?? secondary.year } : {}),
    ...((primary.month ?? secondary.month) ? { month: primary.month ?? secondary.month } : {}),
    ...((primary.journal ?? secondary.journal) ? { journal: primary.journal ?? secondary.journal } : {}),
    ...((primary.booktitle ?? secondary.booktitle)
      ? { booktitle: primary.booktitle ?? secondary.booktitle }
      : {}),
    ...((primary.volume ?? secondary.volume) ? { volume: primary.volume ?? secondary.volume } : {}),
    ...((primary.number ?? secondary.number) ? { number: primary.number ?? secondary.number } : {}),
    ...((primary.pages ?? secondary.pages) ? { pages: primary.pages ?? secondary.pages } : {}),
    ...((normalizeDoi(primary.doi) ?? normalizeDoi(secondary.doi))
      ? { doi: normalizeDoi(primary.doi) ?? normalizeDoi(secondary.doi) }
      : {}),
    ...(primaryUrl ? { url: primaryUrl } : {}),
    ...(secondaryUrls.length > 0 ? { secondaryUrls } : {}),
    ...((primary.eprint ?? secondary.eprint) ? { eprint: primary.eprint ?? secondary.eprint } : {}),
    ...((primary.archivePrefix ?? secondary.archivePrefix)
      ? { archivePrefix: primary.archivePrefix ?? secondary.archivePrefix }
      : {}),
    ...((primary.primaryClass ?? secondary.primaryClass)
      ? { primaryClass: primary.primaryClass ?? secondary.primaryClass }
      : {}),
    ...((primary.preprintDoi ?? secondary.preprintDoi)
      ? { preprintDoi: primary.preprintDoi ?? secondary.preprintDoi }
      : {}),
    ...((primary.preprintServer ?? secondary.preprintServer)
      ? { preprintServer: primary.preprintServer ?? secondary.preprintServer }
      : {}),
    ...((primary.publisher ?? secondary.publisher)
      ? { publisher: primary.publisher ?? secondary.publisher }
      : {}),
    ...((primary.abstract ?? secondary.abstract)
      ? { abstract: primary.abstract ?? secondary.abstract }
      : {}),
    ...((primary.issn ?? secondary.issn) ? { issn: primary.issn ?? secondary.issn } : {}),
    ...((primary.pmid ?? secondary.pmid) ? { pmid: primary.pmid ?? secondary.pmid } : {}),
    ...((primary.pmcid ?? secondary.pmcid) ? { pmcid: primary.pmcid ?? secondary.pmcid } : {}),
    pdfPaths: mergedAtt.pdfPaths,
    ...(mergedAtt.attachments.length > 0 ? { attachments: mergedAtt.attachments } : {}),
    tags: mergedTags,
    notes: mergedNotes,
    ...(Object.keys(extraFields).length > 0 ? { extraFields } : {}),
    ...(extraRisTags.length > 0 ? { extraRisTags } : {}),
  };
}

export interface MergedUpgradeResult {
  mergedEntry: BibliographyEntry;
  mergedBibtex: string;
  mergedRis: string;
  fieldDiffs: UpgradeFieldDiff[];
  preservedPdfPaths: string[];
  preservedTags: string[];
  citeKeyMapping: CiteKeyMapping;
}

/**
 * Losslessly merges a preprint entry into its peer-reviewed journal record,
 * upgrading bibliographic authority while preserving all PDF paths, user tags,
 * notes, citation key aliases, preprint provenance, and custom fields.
 */
export function mergePreprintIntoJournal(
  preprint: BibliographyEntry,
  journal: BibliographyEntry,
  options: MergeOptions = {},
): MergedUpgradeResult {
  const strategy = options.citeKeyStrategy ?? 'prefer-journal';
  const activeCiteKey = strategy === 'preserve-preprint' ? preprint.id : journal.id;
  const retiredKey = strategy === 'preserve-preprint' ? journal.id : preprint.id;

  const previousCiteKeys = mergeUniqueStrings(
    retiredKey !== activeCiteKey ? [retiredKey] : [],
    preprint.citeKeyAliases ?? [],
    journal.citeKeyAliases ?? [],
  ).filter((k) => k !== activeCiteKey);

  const preDet = detectPreprintInfo(preprint);
  const preprintDoi = normalizeDoi(preprint.preprintDoi) ?? normalizeDoi(preprint.doi);
  const journalDoi = normalizeDoi(journal.doi);

  let resolvedEprint = journal.eprint ?? preprint.eprint;
  if (!resolvedEprint && preDet.server === 'arXiv' && preDet.rawPreprintId) {
    resolvedEprint = preDet.rawPreprintId;
  }
  const resolvedArchivePrefix =
    journal.archivePrefix ??
    preprint.archivePrefix ??
    (preDet.server === 'arXiv' && resolvedEprint ? 'arXiv' : undefined);

  // Merge attachments & PDF paths (journal first, then preprint PDFs, 100% preserved)
  const mergedAtt = mergeAttachmentsLossless(journal, preprint);
  // Merge user tags (preprint user tags first so personal workflow tags stay intact, plus journal keywords)
  const mergedTags = mergeTagsCaseInsensitive(preprint.tags, journal.tags);
  const mergedNotes = mergeUniqueStrings(preprint.notes, journal.notes);

  const primaryUrl = journal.url ?? preprint.url;
  const secondaryUrls = mergeUniqueStrings(
    journal.secondaryUrls ?? [],
    preprint.url && preprint.url !== primaryUrl ? [preprint.url] : [],
    preprint.secondaryUrls ?? [],
  ).filter((u) => u !== primaryUrl);

  // Preserve custom BibTeX fields while stripping stale preprint boilerplate like howpublished={arXiv preprint}
  const mergedExtraFields: Record<string, string> = {};
  for (const [k, v] of Object.entries(preprint.extraFields ?? {})) {
    if (k === 'howpublished' && /\b(?:arxiv|chemrxiv|biorxiv|medrxiv|ssrn|preprint)\b/i.test(v)) {
      continue;
    }
    mergedExtraFields[k] = v;
  }
  for (const [k, v] of Object.entries(journal.extraFields ?? {})) {
    mergedExtraFields[k] = v;
  }

  const mergedExtraRisTags = mergeExtraRisTags(preprint.extraRisTags, journal.extraRisTags);

  const upgradedType =
    journal.entryType && !['misc', 'unpublished', 'online'].includes(journal.entryType.toLowerCase())
      ? journal.entryType.toLowerCase()
      : 'article';

  const mergedEntry: BibliographyEntry = {
    id: activeCiteKey,
    ...(previousCiteKeys.length > 0 ? { citeKeyAliases: previousCiteKeys } : {}),
    sourceFormat: journal.sourceFormat === 'structured' ? preprint.sourceFormat : journal.sourceFormat,
    entryType: upgradedType,
    title: journal.title || preprint.title,
    authors: journal.authors.length > 0 ? [...journal.authors] : [...preprint.authors],
    ...((journal.year ?? preprint.year) !== undefined ? { year: journal.year ?? preprint.year } : {}),
    ...((journal.month ?? preprint.month) ? { month: journal.month ?? preprint.month } : {}),
    ...(journal.journal ? { journal: journal.journal } : {}),
    ...(journal.booktitle ? { booktitle: journal.booktitle } : {}),
    ...(journal.volume ? { volume: journal.volume } : {}),
    ...(journal.number ? { number: journal.number } : {}),
    ...(journal.pages ? { pages: journal.pages } : {}),
    ...(journalDoi ? { doi: journalDoi } : {}),
    ...(primaryUrl ? { url: primaryUrl } : {}),
    ...(secondaryUrls.length > 0 ? { secondaryUrls } : {}),
    ...(resolvedEprint ? { eprint: resolvedEprint } : {}),
    ...(resolvedArchivePrefix ? { archivePrefix: resolvedArchivePrefix } : {}),
    ...((journal.primaryClass ?? preprint.primaryClass)
      ? { primaryClass: journal.primaryClass ?? preprint.primaryClass }
      : {}),
    ...(preprintDoi && preprintDoi !== journalDoi ? { preprintDoi } : {}),
    ...((preDet.server ?? preprint.preprintServer)
      ? { preprintServer: preDet.server ?? preprint.preprintServer }
      : {}),
    ...(journal.publisher ? { publisher: journal.publisher } : {}),
    ...((journal.abstract ?? preprint.abstract)
      ? { abstract: journal.abstract ?? preprint.abstract }
      : {}),
    ...((journal.issn ?? preprint.issn) ? { issn: journal.issn ?? preprint.issn } : {}),
    ...((journal.pmid ?? preprint.pmid) ? { pmid: journal.pmid ?? preprint.pmid } : {}),
    ...((journal.pmcid ?? preprint.pmcid) ? { pmcid: journal.pmcid ?? preprint.pmcid } : {}),
    pdfPaths: mergedAtt.pdfPaths,
    ...(mergedAtt.attachments.length > 0 ? { attachments: mergedAtt.attachments } : {}),
    tags: mergedTags,
    notes: mergedNotes,
    ...(Object.keys(mergedExtraFields).length > 0 ? { extraFields: mergedExtraFields } : {}),
    ...(mergedExtraRisTags.length > 0 ? { extraRisTags: mergedExtraRisTags } : {}),
  };

  const fieldDiffs: UpgradeFieldDiff[] = [];

  if (preprint.id !== mergedEntry.id) {
    fieldDiffs.push({
      field: 'citeKey',
      before: preprint.id,
      after: `${mergedEntry.id} (alias: ${preprint.id})`,
      action: 'upgraded',
    });
  } else if (previousCiteKeys.length > 0) {
    fieldDiffs.push({
      field: 'citeKey',
      before: preprint.id,
      after: `${mergedEntry.id} (alias: ${previousCiteKeys.join(', ')})`,
      action: 'preserved',
    });
  }

  if (preprint.entryType.toLowerCase() !== mergedEntry.entryType.toLowerCase()) {
    fieldDiffs.push({
      field: 'entryType',
      before: preprint.entryType,
      after: mergedEntry.entryType,
      action: 'upgraded',
    });
  }

  if (preprint.title !== mergedEntry.title) {
    fieldDiffs.push({
      field: 'title',
      before: preprint.title,
      after: mergedEntry.title,
      action: 'upgraded',
    });
  }

  const preVenue = preprint.journal ?? preprint.preprintServer ?? preDet.server;
  const postVenue = mergedEntry.journal ?? mergedEntry.booktitle;
  if (postVenue && preVenue !== postVenue) {
    fieldDiffs.push({
      field: 'journal',
      before: preVenue,
      after: postVenue,
      action: preVenue ? 'upgraded' : 'added',
    });
  }

  if (preprint.year !== mergedEntry.year && mergedEntry.year !== undefined) {
    fieldDiffs.push({
      field: 'year',
      before: preprint.year !== undefined ? String(preprint.year) : undefined,
      after: String(mergedEntry.year),
      action: preprint.year !== undefined ? 'upgraded' : 'added',
    });
  }

  for (const fieldName of ['volume', 'number', 'pages'] as const) {
    const beforeVal = preprint[fieldName];
    const afterVal = mergedEntry[fieldName];
    if (afterVal && beforeVal !== afterVal) {
      fieldDiffs.push({
        field: fieldName,
        before: beforeVal,
        after: afterVal,
        action: beforeVal ? 'upgraded' : 'added',
      });
    }
  }

  if (mergedEntry.doi && normalizeDoi(preprint.doi) !== mergedEntry.doi) {
    fieldDiffs.push({
      field: 'doi',
      before: normalizeDoi(preprint.doi),
      after: mergedEntry.doi,
      action: preprint.doi ? 'upgraded' : 'added',
    });
  }

  if (mergedEntry.eprint || mergedEntry.preprintDoi) {
    fieldDiffs.push({
      field: 'preprintProvenance',
      before: mergedEntry.eprint ?? mergedEntry.preprintDoi,
      after: mergedEntry.eprint ?? mergedEntry.preprintDoi,
      action: 'preserved',
    });
  }

  if (mergedEntry.pdfPaths.length > 0) {
    const hadBoth = preprint.pdfPaths.length > 0 && journal.pdfPaths.length > 0;
    fieldDiffs.push({
      field: 'pdfPaths',
      before: preprint.pdfPaths.length > 0 ? preprint.pdfPaths.join('; ') : undefined,
      after: mergedEntry.pdfPaths.join('; '),
      action: hadBoth ? 'merged' : 'preserved',
    });
  }

  if (mergedEntry.tags.length > 0) {
    const hadBoth = preprint.tags.length > 0 && journal.tags.length > 0;
    fieldDiffs.push({
      field: 'tags',
      before: preprint.tags.length > 0 ? preprint.tags.join(', ') : undefined,
      after: mergedEntry.tags.join(', '),
      action: hadBoth ? 'merged' : 'preserved',
    });
  }

  if (mergedEntry.notes.length > 0) {
    const hadBoth = preprint.notes.length > 0 && journal.notes.length > 0;
    fieldDiffs.push({
      field: 'notes',
      before: preprint.notes.length > 0 ? preprint.notes.join(' | ') : undefined,
      after: mergedEntry.notes.join(' | '),
      action: hadBoth ? 'merged' : 'preserved',
    });
  }

  const mergedBibtex = formatBibtex(mergedEntry);
  const mergedRis = formatRis(mergedEntry);

  return {
    mergedEntry,
    mergedBibtex,
    mergedRis,
    fieldDiffs,
    preservedPdfPaths: [...mergedEntry.pdfPaths],
    preservedTags: [...mergedEntry.tags],
    citeKeyMapping: {
      activeCiteKey,
      previousCiteKeys,
    },
  };
}

function cloneAndNormalizeEntry(raw: BibliographyEntry): BibliographyEntry {
  const mergedAtt = mergeAttachmentsLossless({
    pdfPaths: raw.pdfPaths ?? [],
    attachments: raw.attachments,
  });
  const doi = normalizeDoi(raw.doi);
  const preprintDoi = normalizeDoi(raw.preprintDoi);

  const cloned: BibliographyEntry = {
    ...raw,
    ...(raw.citeKeyAliases ? { citeKeyAliases: [...raw.citeKeyAliases] } : {}),
    authors: [...raw.authors],
    ...(doi ? { doi } : {}),
    ...(preprintDoi ? { preprintDoi } : {}),
    ...(raw.secondaryUrls ? { secondaryUrls: [...raw.secondaryUrls] } : {}),
    pdfPaths: mergedAtt.pdfPaths,
    ...(mergedAtt.attachments.length > 0 ? { attachments: mergedAtt.attachments } : {}),
    tags: mergeTagsCaseInsensitive(raw.tags ?? []),
    notes: mergeUniqueStrings(raw.notes ?? []),
    ...(raw.extraFields ? { extraFields: { ...raw.extraFields } } : {}),
    ...(raw.extraRisTags ? { extraRisTags: raw.extraRisTags.map((t) => ({ ...t })) } : {}),
  };

  if (!doi) delete cloned.doi;
  if (!preprintDoi) delete cloned.preprintDoi;
  return cloned;
}

interface AnnotatedRecord {
  entry: BibliographyEntry;
  detection: PreprintDetectionResult;
}

function deduplicateTier(
  records: readonly AnnotatedRecord[],
  dedupMinCompositeScore: number,
): { deduplicated: AnnotatedRecord[]; groups: DuplicateMergeGroup[] } {
  const consumed = new Set<number>();
  const deduplicated: AnnotatedRecord[] = [];
  const groups: DuplicateMergeGroup[] = [];

  for (let i = 0; i < records.length; i += 1) {
    if (consumed.has(i)) continue;
    const baseRec = records[i]!;
    const clusterIndices: number[] = [i];
    let primaryReason: 'same-preprint-id' | 'same-doi' | 'fuzzy-duplicate' = 'fuzzy-duplicate';
    let bestSim = 1;

    for (let j = i + 1; j < records.length; j += 1) {
      if (consumed.has(j)) continue;
      const candRec = records[j]!;

      const idA = baseRec.detection.canonicalPreprintId;
      const idB = candRec.detection.canonicalPreprintId;
      if (idA && idB) {
        if (idA === idB) {
          consumed.add(j);
          clusterIndices.push(j);
          primaryReason = 'same-preprint-id';
          continue;
        }
        // Distinct canonical preprint IDs are distinct submissions
        continue;
      }

      const doiA = normalizeDoi(baseRec.entry.doi);
      const doiB = normalizeDoi(candRec.entry.doi);
      if (doiA && doiB) {
        if (doiA.toLowerCase() === doiB.toLowerCase()) {
          consumed.add(j);
          clusterIndices.push(j);
          primaryReason = 'same-doi';
          continue;
        }
        // Distinct peer-reviewed or distinct unversioned DOIs are distinct articles
        continue;
      }

      // Fuzzy same-tier duplicate check
      if (
        baseRec.detection.classification === 'preprint' &&
        candRec.detection.classification === 'preprint' &&
        baseRec.detection.server &&
        candRec.detection.server &&
        baseRec.detection.server !== candRec.detection.server
      ) {
        continue;
      }

      const yearA = baseRec.entry.year;
      const yearB = candRec.entry.year;
      if (yearA !== undefined && yearB !== undefined && Math.abs(yearA - yearB) > 1) {
        continue;
      }

      const titleSim = computeTitleSimilarity(baseRec.entry.title, candRec.entry.title);
      if (titleSim < 0.90) continue;
      const authorSim = computeAuthorSimilarity(baseRec.entry.authors, candRec.entry.authors);
      if (authorSim < 0.72) continue;

      const composite = 0.65 * titleSim + 0.35 * authorSim;
      if (composite >= dedupMinCompositeScore) {
        consumed.add(j);
        clusterIndices.push(j);
        bestSim = Math.min(bestSim, composite);
      }
    }

    if (clusterIndices.length === 1) {
      deduplicated.push(baseRec);
      continue;
    }

    // Order cluster so highest preprint version or highest completeness is primary
    const sortedCluster = clusterIndices
      .map((idx) => records[idx]!)
      .sort((a, b) => {
        const verA = a.detection.version ?? 0;
        const verB = b.detection.version ?? 0;
        if (verB !== verA) return verB - verA;
        return scoreEntryCompleteness(b.entry) - scoreEntryCompleteness(a.entry);
      });

    let mergedEntry = sortedCluster[0]!.entry;
    const mergedIds: string[] = [];
    for (let k = 1; k < sortedCluster.length; k += 1) {
      const next = sortedCluster[k]!;
      mergedIds.push(next.entry.id);
      mergedEntry = mergeSameTierDuplicates(mergedEntry, next.entry);
    }

    const updatedDetection = detectPreprintInfo(mergedEntry);
    deduplicated.push({ entry: mergedEntry, detection: updatedDetection });
    groups.push({
      primaryId: mergedEntry.id,
      mergedIds,
      classification: updatedDetection.classification,
      reason: primaryReason,
      similarityScore: Number(bestSim.toFixed(4)),
      mergedEntry,
      preservedPdfPaths: [...mergedEntry.pdfPaths],
      preservedTags: [...mergedEntry.tags],
    });
  }

  return { deduplicated, groups };
}

function buildMarkdownDiffReport(
  upgrades: readonly PreprintUpgradeMatch[],
  duplicateMerges: readonly DuplicateMergeGroup[],
  unmatchedPreprints: readonly BibliographyEntry[],
  summary: LibraryUpgradeSummary,
): string {
  const lines: string[] = [
    '# Reference Library Deduplication & Preprint Upgrade Report',
    '',
    '## Summary',
    `- **Input Entries**: ${summary.totalInputEntries}`,
    `- **Final Output Entries**: ${summary.totalOutputEntries}`,
    `- **Preprints Upgraded to Peer-Reviewed Journals**: ${summary.upgradedPreprintCount}`,
    `- **Duplicates Collapsed**: ${summary.duplicateCollapsedCount}`,
    `- **Unmatched Preprints Remaining**: ${summary.unmatchedPreprintCount}`,
    `- **Total PDF Paths Preserved**: ${summary.preservedPdfCount}`,
    `- **Total Distinct User Tags Preserved**: ${summary.preservedTagCount}`,
    '',
    '## Preprint Server Breakdown',
    '| Server | Total Preprints | Upgraded | Unmatched |',
    '| --- | ---: | ---: | ---: |',
  ];

  for (const server of PREPRINT_SERVERS) {
    const stats = summary.byServer[server];
    lines.push(`| ${server} | ${stats.total} | ${stats.upgraded} | ${stats.unmatched} |`);
  }

  if (upgrades.length > 0) {
    lines.push('', '## Preprint-to-Journal Upgrades');
    for (const upg of upgrades) {
      lines.push(
        '',
        `### \`${upg.preprintId}\` -> \`${upg.mergedEntry.id}\` (${upg.preprintServer}, confidence ${(upg.confidenceScore * 100).toFixed(1)}%)`,
        `- **Match Method**: \`${upg.matchMethod}\` (titleSim=${upg.titleSimilarity.toFixed(3)}, authorSim=${upg.authorSimilarity.toFixed(3)}${upg.yearDelta !== undefined ? `, yearDelta=${upg.yearDelta >= 0 ? `+${upg.yearDelta}` : upg.yearDelta}` : ''})`,
      );
      for (const diff of upg.fieldDiffs) {
        const beforeStr = diff.before !== undefined ? `\`${diff.before}\`` : '*(none)*';
        const afterStr = diff.after !== undefined ? `\`${diff.after}\`` : '*(none)*';
        lines.push(`- **[${diff.action.toUpperCase()}] ${diff.field}**: ${beforeStr} -> ${afterStr}`);
      }
    }
  }

  if (duplicateMerges.length > 0) {
    lines.push('', '## Collapsed Duplicates');
    for (const dup of duplicateMerges) {
      lines.push(
        `- **\`${dup.primaryId}\`** absorbed ${dup.mergedIds.map((id) => `\`${id}\``).join(', ')} (${dup.reason}, PDFs: ${dup.preservedPdfPaths.length}, Tags: ${dup.preservedTags.length})`,
      );
    }
  }

  if (unmatchedPreprints.length > 0) {
    lines.push('', '## Unmatched Preprints');
    for (const pre of unmatchedPreprints) {
      lines.push(`- **\`${pre.id}\`** (${pre.preprintServer ?? 'Preprint'}, ${pre.year ?? 'n.d.'}): ${pre.title}`);
    }
  }

  return lines.join('\n');
}

/**
 * Runs end-to-end reference library fuzzy deduplication and preprint-to-journal
 * upgrade matching across arXiv, ChemRxiv, bioRxiv, medRxiv, and SSRN records.
 */
export function deduplicateAndUpgradeLibrary(
  entries: readonly BibliographyEntry[],
  options: UpgraderOptions = {},
): LibraryUpgradeReport {
  const minTitleSimilarity = options.minTitleSimilarity ?? 0.78;
  const minAuthorSimilarity = options.minAuthorSimilarity ?? 0.50;
  const minCompositeScore = options.minCompositeScore ?? 0.76;
  const minYearOffset = options.minYearOffset ?? -1;
  const maxYearOffset = options.maxYearOffset ?? 3;
  const dedupMinCompositeScore = options.dedupMinCompositeScore ?? 0.90;
  const citeKeyStrategy = options.citeKeyStrategy ?? 'prefer-journal';

  const annotated: AnnotatedRecord[] = entries.map((raw) => {
    const entry = cloneAndNormalizeEntry(raw);
    const detection = detectPreprintInfo(entry);
    if (detection.classification === 'preprint' && detection.server) {
      entry.preprintServer = detection.server;
    }
    return { entry, detection };
  });

  const rawPreprints = annotated.filter((r) => r.detection.classification === 'preprint');
  const rawJournals = annotated.filter((r) => r.detection.classification === 'journal');
  const rawOthers = annotated.filter((r) => r.detection.classification === 'other');

  // Step 1: Same-tier deduplication
  const preDedup = deduplicateTier(rawPreprints, dedupMinCompositeScore);
  const jourDedup = deduplicateTier(rawJournals, dedupMinCompositeScore);
  const otherDedup = deduplicateTier(rawOthers, dedupMinCompositeScore);

  const preprints = preDedup.deduplicated;
  const journals = jourDedup.deduplicated;
  const others = otherDedup.deduplicated;
  const duplicateMerges: DuplicateMergeGroup[] = [
    ...preDedup.groups,
    ...jourDedup.groups,
    ...otherDedup.groups,
  ];

  // Step 2: Candidate preprint -> journal scoring
  interface CandidatePair {
    preIdx: number;
    jourIdx: number;
    matchMethod: MatchMethod;
    titleSimilarity: number;
    authorSimilarity: number;
    yearDelta?: number;
    confidenceScore: number;
  }

  const candidates: CandidatePair[] = [];

  for (let p = 0; p < preprints.length; p += 1) {
    const pre = preprints[p]!;
    for (let j = 0; j < journals.length; j += 1) {
      const jour = journals[j]!;

      const titleSim = computeTitleSimilarity(pre.entry.title, jour.entry.title);
      const authorSim = computeAuthorSimilarity(pre.entry.authors, jour.entry.authors);
      const yearDelta =
        pre.entry.year !== undefined && jour.entry.year !== undefined
          ? jour.entry.year - pre.entry.year
          : undefined;

      // Explicit canonical preprint ID link check
      const explicitLink =
        Boolean(pre.detection.canonicalPreprintId) &&
        pre.detection.canonicalPreprintId === jour.detection.linkedPreprintId;

      if (explicitLink && (titleSim >= 0.35 || authorSim >= 0.35)) {
        const conf = Math.min(1, Number((0.85 + 0.10 * titleSim + 0.05 * authorSim).toFixed(6)));
        candidates.push({
          preIdx: p,
          jourIdx: j,
          matchMethod: 'explicit-preprint-id',
          titleSimilarity: titleSim,
          authorSimilarity: authorSim,
          yearDelta,
          confidenceScore: conf,
        });
        continue;
      }

      // Year window enforcement
      if (yearDelta !== undefined && (yearDelta < minYearOffset || yearDelta > maxYearOffset)) {
        continue;
      }

      if (titleSim < minTitleSimilarity || authorSim < minAuthorSimilarity) {
        continue;
      }

      let yearScore = 0.90;
      if (yearDelta !== undefined) {
        if (yearDelta === 0 || yearDelta === 1) yearScore = 1.0;
        else if (yearDelta === 2) yearScore = 0.92;
        else if (yearDelta === 3) yearScore = 0.84;
        else if (yearDelta === -1) yearScore = 0.88;
        else yearScore = Math.max(0.60, 1 - 0.06 * Math.abs(yearDelta));
      }

      const requiredMinScore = yearDelta === undefined ? minCompositeScore + 0.05 : minCompositeScore;
      const confidenceScore = Number(
        (0.58 * titleSim + 0.32 * authorSim + 0.10 * yearScore).toFixed(6),
      );

      if (confidenceScore >= requiredMinScore) {
        candidates.push({
          preIdx: p,
          jourIdx: j,
          matchMethod: 'fuzzy-title-author-year',
          titleSimilarity: titleSim,
          authorSimilarity: authorSim,
          yearDelta,
          confidenceScore,
        });
      }
    }
  }

  // Step 3: Greedy optimal 1-to-1 assignment
  candidates.sort((a, b) => {
    const aExp = a.matchMethod === 'explicit-preprint-id' ? 1 : 0;
    const bExp = b.matchMethod === 'explicit-preprint-id' ? 1 : 0;
    if (bExp !== aExp) return bExp - aExp;
    if (b.confidenceScore !== a.confidenceScore) return b.confidenceScore - a.confidenceScore;
    if (b.titleSimilarity !== a.titleSimilarity) return b.titleSimilarity - a.titleSimilarity;
    return Math.abs(a.yearDelta ?? 0) - Math.abs(b.yearDelta ?? 0);
  });

  const matchedPreIndices = new Set<number>();
  const matchedJourIndices = new Set<number>();
  const upgrades: PreprintUpgradeMatch[] = [];

  for (const cand of candidates) {
    if (matchedPreIndices.has(cand.preIdx) || matchedJourIndices.has(cand.jourIdx)) {
      continue;
    }
    matchedPreIndices.add(cand.preIdx);
    matchedJourIndices.add(cand.jourIdx);

    const preRec = preprints[cand.preIdx]!;
    const jourRec = journals[cand.jourIdx]!;
    const server: PreprintServer = preRec.detection.server ?? preRec.entry.preprintServer ?? 'arXiv';

    const merged = mergePreprintIntoJournal(preRec.entry, jourRec.entry, { citeKeyStrategy });

    upgrades.push({
      preprintId: preRec.entry.id,
      journalId: jourRec.entry.id,
      preprintServer: server,
      ...(preRec.detection.canonicalPreprintId
        ? { canonicalPreprintId: preRec.detection.canonicalPreprintId }
        : {}),
      matchMethod: cand.matchMethod,
      titleSimilarity: cand.titleSimilarity,
      authorSimilarity: cand.authorSimilarity,
      ...(cand.yearDelta !== undefined ? { yearDelta: cand.yearDelta } : {}),
      confidenceScore: cand.confidenceScore,
      mergedEntry: merged.mergedEntry,
      mergedBibtex: merged.mergedBibtex,
      mergedRis: merged.mergedRis,
      fieldDiffs: merged.fieldDiffs,
      preservedPdfPaths: merged.preservedPdfPaths,
      preservedTags: merged.preservedTags,
      citeKeyMapping: merged.citeKeyMapping,
    });
  }

  const unmatchedPreprints: BibliographyEntry[] = preprints
    .filter((_rec, idx) => !matchedPreIndices.has(idx))
    .map((rec) => rec.entry);

  const unmatchedJournals: BibliographyEntry[] = journals
    .filter((_rec, idx) => !matchedJourIndices.has(idx))
    .map((rec) => rec.entry);

  const standaloneEntries: BibliographyEntry[] = [
    ...unmatchedJournals,
    ...others.map((r) => r.entry),
  ];

  const finalEntries: BibliographyEntry[] = [
    ...upgrades.map((u) => u.mergedEntry),
    ...standaloneEntries,
    ...unmatchedPreprints,
  ];

  const byServer: Record<PreprintServer, ServerUpgradeBreakdown> = {
    arXiv: { total: 0, upgraded: 0, unmatched: 0 },
    ChemRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    bioRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    medRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    SSRN: { total: 0, upgraded: 0, unmatched: 0 },
  };

  for (const upg of upgrades) {
    byServer[upg.preprintServer].total += 1;
    byServer[upg.preprintServer].upgraded += 1;
  }
  for (const unm of unmatchedPreprints) {
    const srv = unm.preprintServer ?? detectPreprintInfo(unm).server ?? 'arXiv';
    byServer[srv].total += 1;
    byServer[srv].unmatched += 1;
  }

  const allFinalPdfs = mergeUniqueStrings(...finalEntries.map((e) => e.pdfPaths));
  const allFinalTags = mergeTagsCaseInsensitive(...finalEntries.map((e) => e.tags));

  const duplicateCollapsedCount = duplicateMerges.reduce(
    (acc, grp) => acc + grp.mergedIds.length,
    0,
  );

  const summary: LibraryUpgradeSummary = {
    totalInputEntries: entries.length,
    totalOutputEntries: finalEntries.length,
    upgradedPreprintCount: upgrades.length,
    duplicateCollapsedCount,
    unmatchedPreprintCount: unmatchedPreprints.length,
    preservedPdfCount: allFinalPdfs.length,
    preservedTagCount: allFinalTags.length,
    byServer,
  };

  const reportMarkdown = buildMarkdownDiffReport(
    upgrades,
    duplicateMerges,
    unmatchedPreprints,
    summary,
  );

  return {
    upgrades,
    duplicateMerges,
    unmatchedPreprints,
    standaloneEntries,
    finalLibrary: {
      entries: finalEntries,
      bibtex: formatBibtex(finalEntries),
      ris: formatRis(finalEntries),
    },
    summary,
    reportMarkdown,
  };
}
