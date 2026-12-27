import {
  cleanDoiString,
  formatAcademicCitation,
  formatAcademicCitationBatch,
  formatEndNoteTaggedBatch,
  type CitationSourceInput,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import {
  computeTitleSimilarity,
  detectPreprintInfo,
  normalizeScientificTitle,
  parseAuthorName,
  type BibliographyEntry,
} from "../../shared/literature/intel/bibliographyPreprintUpgrader";
import { abbreviateJournalIso4 } from "../../shared/literature/intel/journalAbbrevIso4";
import {
  latexToUnicodeAcademic,
  unicodeToBibtexLatex,
} from "../../shared/literature/intel/latexBibtexUnicode";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import type {
  InlineCitationPolishOptions,
  InlineCitationPolishResult,
} from "./lookupViewTypes";
import {
  comparisonRowToCitationInput,
  type PaperComparisonRow,
} from "./paperLookupEngine";

const PREPRINT_VENUE_PATTERN =
  /\b(?:arxiv|chemrxiv|biorxiv|medrxiv|ssrn|preprints?|research\s*square)\b|^corr\b/i;
const PREPRINT_DOI_PREFIX_PATTERN =
  /^(?:10\.48550\/arxiv|10\.26434\/chemrxiv|10\.1101\/|10\.2139\/ssrn|10\.21203\/rs\.|10\.20944\/preprints)/i;
const PREPRINT_URL_PATTERN =
  /^https?:\/\/(?:[\w-]+\.)?(?:arxiv\.org|chemrxiv\.org|biorxiv\.org|medrxiv\.org|ssrn\.com)\//i;

const TITLE_SIMILARITY_STOPWORDS = new Set(
  "a an and are as at be by for from in into is of on or that the their through to toward towards using via with".split(" "),
);

const HTML_NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", minus: "−", plusmn: "±", times: "×",
  middot: "·", bull: "•", deg: "°", micro: "μ", permil: "‰", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ",
  lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
  Delta: "Δ", Gamma: "Γ", Lambda: "Λ", Omega: "Ω", Phi: "Φ", Pi: "Π", Sigma: "Σ", Theta: "Θ",
};

const SUB_DIGITS = "₀₁₂₃₄₅₆₇⁸⁹";
const SUP_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUBSCRIPT_MAP: Readonly<Record<string, string>> = {
  "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎", x: "ₓ", n: "ₙ", i: "ᵢ", j: "ⱼ",
};
const SUPERSCRIPT_MAP: Readonly<Record<string, string>> = {
  "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
};

const IUPAC_ELEMENT_SYMBOLS = new Set(
  (
    "H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn " +
    "Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La " +
    "Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po " +
    "At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg " +
    "Cn Nh Fl Mc Lv Ts Og D T"
  ).split(" "),
);

const AMBIGUOUS_ENGLISH_TWO_LETTER_WORDS = new Set([
  "In", "On", "At", "As", "No", "He", "Be", "Am", "Co",
]);

function collapseWhitespace(value: string): string {
  return value.replace(/[\u00A0\s]+/g, " ").trim();
}

function decodeHtmlEntitiesOnce(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (full, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&#([0-9]{1,7});/g, (full, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    })
    .replace(/&([A-Za-z][A-Za-z0-9]{1,15});/g, (full, name: string) => HTML_NAMED_ENTITIES[name] ?? full);
}

function stripGenericMarkupTags(input: string): string {
  return input.replace(/<\/?[A-Za-z][A-Za-z0-9:_-]*(?:\s[^<>]*?)?>/g, "");
}

function convertSubTagBody(rawBody: string): string {
  const inner = decodeHtmlEntitiesOnce(stripGenericMarkupTags(rawBody)).trim();
  if (!inner) return "";
  const mapped = [...inner].map((ch) =>
    ch >= "0" && ch <= "9" ? SUB_DIGITS[ch.charCodeAt(0) - 48] : ch === "." ? "." : SUBSCRIPT_MAP[ch],
  );
  return mapped.every((c): c is string => c !== undefined) ? mapped.join("") : inner;
}

function convertSupTagBody(rawBody: string): string {
  const inner = decodeHtmlEntitiesOnce(stripGenericMarkupTags(rawBody)).trim();
  if (!inner) return "";
  if (inner === "•" || inner === ".") return "•";
  if (inner === "‡" || inner === "†" || inner === "°" || inner === "*") return inner;
  const mapped = [...inner].map((ch) =>
    ch >= "0" && ch <= "9" ? SUP_DIGITS[ch.charCodeAt(0) - 48] : SUPERSCRIPT_MAP[ch],
  );
  return mapped.every((c): c is string => c !== undefined) ? mapped.join("") : inner;
}

/**
 * Strips residual HTML / JATS XML tags (`<i>`, `<scp>`, `<sub>`, `<sup>`, `<jats:*>`),
 * converts chemical/numeric sub/superscript tags to clean Unicode glyphs, and decodes
 * HTML entities (`&amp;` -> `&`) without treating decoded `<` as HTML markup.
 */
function stripHtmlAndJatsMarkup(raw: string): string {
  if (!raw) return "";
  let s = raw.replace(
    /<(?:[A-Za-z0-9_-]+:)?scp\b[^>]*>\s*([dlrs])\s*<\/(?:[A-Za-z0-9_-]+:)?scp>(?=\s*[-–])/gi,
    (_, letter: string) => letter.toUpperCase(),
  );
  for (let pass = 0; pass < 2; pass += 1) {
    const next = s
      .replace(
        /<(?:[A-Za-z0-9_-]+:)?(?:sub|inf)\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?(?:sub|inf)>/gi,
        (_, body: string) => convertSubTagBody(body),
      )
      .replace(
        /<(?:[A-Za-z0-9_-]+:)?sup\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?sup>/gi,
        (_, body: string) => convertSupTagBody(body),
      );
    if (next === s) break;
    s = next;
  }
  s = stripGenericMarkupTags(s);
  s = decodeHtmlEntitiesOnce(decodeHtmlEntitiesOnce(s));
  return collapseWhitespace(s).normalize("NFC");
}

function cleanFieldToUnicode(raw: string): string {
  if (!raw) return "";
  return collapseWhitespace(latexToUnicodeAcademic(stripHtmlAndJatsMarkup(raw))).normalize("NFC");
}

interface PublishedCandidateRecord {
  readonly sourceId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly journal: string;
  readonly doi: string;
  readonly year?: number;
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
  readonly url?: string;
  readonly linkedPreprintId?: string;
  readonly completenessScore: number;
}

type RawCandidateLike = CitationSourceInput & {
  readonly sourceId?: string;
  readonly arxivId?: string;
  readonly isPreprint?: boolean;
  readonly isRetracted?: boolean;
  readonly citationCount?: number;
};

function toBibliographyEntryStub(item: RawCandidateLike): BibliographyEntry {
  return {
    id: item.sourceId ?? item.id ?? "item",
    sourceFormat: "structured",
    entryType: item.journal ? "article" : "misc",
    title: item.title,
    authors: [...(item.authors ?? [])],
    year: item.year,
    journal: item.journal,
    doi: item.doi,
    url: item.url,
    eprint: item.arxivId,
    pdfPaths: [],
    tags: [],
    notes: [],
  };
}

function isPreprintDoiString(rawDoi: string | undefined): boolean {
  const clean = cleanDoiString(rawDoi);
  return Boolean(clean && PREPRINT_DOI_PREFIX_PATTERN.test(clean));
}

function isPreprintVenueString(rawVenue: string | undefined): boolean {
  if (!rawVenue) return false;
  const cleaned = collapseWhitespace(stripHtmlAndJatsMarkup(rawVenue));
  return Boolean(cleaned && PREPRINT_VENUE_PATTERN.test(cleaned));
}

function detectRowPreprintStatus(input: RawCandidateLike): {
  readonly isPreprint: boolean;
  readonly canonicalPreprintId?: string;
} {
  const cleanDoi = cleanDoiString(input.doi);
  const journal = input.journal?.trim() ?? "";
  const info = detectPreprintInfo(toBibliographyEntryStub(input));
  const canonicalPreprintId = info.canonicalPreprintId ?? info.linkedPreprintId;
  if (
    Boolean(input.isPreprint) ||
    isPreprintDoiString(cleanDoi) ||
    isPreprintVenueString(journal) ||
    info.classification === "preprint" ||
    (!journal && !cleanDoi && input.url && PREPRINT_URL_PATTERN.test(input.url.trim()))
  ) {
    return { isPreprint: true, canonicalPreprintId };
  }
  return { isPreprint: false };
}

function toVerifiedPublishedCandidate(
  raw: RawCandidateLike & { readonly sourceId: string },
): PublishedCandidateRecord | undefined {
  if (raw.isPreprint || raw.isRetracted) return undefined;
  const journal = collapseWhitespace(raw.journal ?? "");
  const cleanDoi = cleanDoiString(raw.doi);
  if (
    !journal ||
    !cleanDoi ||
    !/^10\.\d{4,9}\/\S+$/i.test(cleanDoi) ||
    isPreprintVenueString(journal) ||
    isPreprintDoiString(cleanDoi)
  ) {
    return undefined;
  }

  const info = detectPreprintInfo(toBibliographyEntryStub({ ...raw, journal, doi: cleanDoi }));
  if (info.classification !== "journal") return undefined;

  const completenessScore =
    (raw.volume?.trim() ? 2 : 0) +
    (raw.issue?.trim() ? 1 : 0) +
    (raw.pages?.trim() ? 2 : 0) +
    (typeof raw.year === "number" ? 1 : 0) +
    Math.min(2, Math.log10((raw.citationCount ?? 0) + 1));

  return {
    sourceId: raw.sourceId,
    title: raw.title,
    authors: raw.authors ?? [],
    journal,
    doi: cleanDoi,
    year: raw.year,
    volume: raw.volume?.trim() || undefined,
    issue: raw.issue?.trim() || undefined,
    pages: raw.pages?.trim() || undefined,
    url: raw.url?.trim() || undefined,
    linkedPreprintId: info.linkedPreprintId,
    completenessScore,
  };
}

function extractNormalizedFirstAuthorSurname(authors: readonly string[] | undefined): string {
  if (!authors || authors.length === 0) return "";
  const firstRaw = cleanFieldToUnicode(authors[0] ?? "");
  if (!firstRaw) return "";
  if (/[\u4e00-\u9fff]/u.test(firstRaw)) return firstRaw.replace(/[^\u4e00-\u9fff]/gu, "");

  if (!firstRaw.includes(",")) {
    const tokens = firstRaw.split(/\s+/).filter(Boolean);
    if (
      tokens.length >= 2 &&
      tokens[0]!.length >= 2 &&
      tokens.slice(1).every((tok) => /^(?:[A-Z]\.?){1,3}$/.test(tok))
    ) {
      return tokens[0]!.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
    }
  }
  return parseAuthorName(firstRaw).family.replace(/[^a-z0-9]/g, "");
}

function firstAuthorsMatch(
  preprintAuthors: readonly string[] | undefined,
  candidateAuthors: readonly string[],
): boolean {
  if (!preprintAuthors?.some((a) => a.trim().length > 0)) return true;
  if (!candidateAuthors.some((a) => a.trim().length > 0)) return false;
  const surnameA = extractNormalizedFirstAuthorSurname(preprintAuthors);
  const surnameB = extractNormalizedFirstAuthorSurname(candidateAuthors);
  return Boolean(surnameA && surnameB && surnameA === surnameB);
}

function computeNormalizedTitleTokenSimilarity(
  titleA: string,
  titleB: string,
): { readonly dice: number; readonly jaccard: number; readonly composite: number } {
  const cleanA = stripHtmlAndJatsMarkup(titleA);
  const cleanB = stripHtmlAndJatsMarkup(titleB);
  const normA = normalizeScientificTitle(cleanA);
  const normB = normalizeScientificTitle(cleanB);

  if (!normA || !normB) return { dice: 0, jaccard: 0, composite: 0 };
  if (normA === normB) return { dice: 1, jaccard: 1, composite: 1 };

  const rawA = normA.split(" ").filter(Boolean);
  const rawB = normB.split(" ").filter(Boolean);
  const contentA = rawA.filter((t) => !TITLE_SIMILARITY_STOPWORDS.has(t));
  const contentB = rawB.filter((t) => !TITLE_SIMILARITY_STOPWORDS.has(t));

  const setA = new Set(contentA.length >= 2 ? contentA : rawA);
  const setB = new Set(contentB.length >= 2 ? contentB : rawB);
  if (setA.size < 2 || setB.size < 2) return { dice: 0, jaccard: 0, composite: 0 };

  let intersection = 0;
  for (const tok of setA) if (setB.has(tok)) intersection += 1;
  const union = setA.size + setB.size - intersection;
  const dice = (2 * intersection) / (setA.size + setB.size);
  const jaccard = union > 0 ? intersection / union : 0;
  return { dice, jaccard, composite: computeTitleSimilarity(cleanA, cleanB) };
}

function findBestPublishedCounterpart(
  input: CitationSourceInput,
  canonicalPreprintId: string | undefined,
  candidates: readonly PublishedCandidateRecord[],
): PublishedCandidateRecord | undefined {
  let best: PublishedCandidateRecord | undefined;
  let bestRankScore = -1;

  for (const cand of candidates) {
    if (!firstAuthorsMatch(input.authors, cand.authors)) continue;
    if (
      typeof input.year === "number" &&
      typeof cand.year === "number" &&
      (cand.year - input.year < -1 || cand.year - input.year > 5)
    ) {
      continue;
    }
    const sim = computeNormalizedTitleTokenSimilarity(input.title, cand.title);
    if (sim.dice < 0.86 || sim.composite < 0.86) continue;

    const linkedIdBonus =
      canonicalPreprintId && cand.linkedPreprintId === canonicalPreprintId ? 0.15 : 0;
    const rankScore =
      sim.dice * 0.5 + sim.composite * 0.5 + linkedIdBonus + cand.completenessScore * 0.005;
    if (rankScore > bestRankScore) {
      bestRankScore = rankScore;
      best = cand;
    }
  }
  return best;
}

function normalizeUnicodeChemicalSubscriptsToAscii(title: string): string {
  return title.replace(
    /([A-Za-z)\]])([₀₁₂₃₄₅₆₇⁸⁹]+)/g,
    (_, prefix: string, subDigits: string) =>
      prefix + [...subDigits].map((d) => String(SUB_DIGITS.indexOf(d))).join(""),
  );
}

function readAdjacentAlnumToken(str: string, index: number, direction: -1 | 1): string {
  if (direction === 1) {
    let end = index;
    while (end < str.length && /[A-Za-z0-9]/.test(str[end]!)) end += 1;
    return str.slice(index, end);
  }
  let start = index;
  while (start > 0 && /[A-Za-z0-9]/.test(str[start - 1]!)) start -= 1;
  return str.slice(start, index);
}

function isFormulaOrElementToken(tok: string): boolean {
  return IUPAC_ELEMENT_SYMBOLS.has(tok) || /[A-Z].*[A-Z]|[A-Z][a-z]?[0-9]/.test(tok);
}

function shouldProtectBibtexTitleToken(
  word: string,
  fullText: string,
  startIdx: number,
  endIdx: number,
): boolean {
  if (!word) return false;
  if (/[A-Z].*[A-Z]/.test(word) || /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(word) || /^[0-9]+D$/.test(word)) {
    return true;
  }
  const elemDigitMatch = /^([A-Z][a-z]?)[0-9]+[A-Za-z0-9]*$/.exec(word);
  if (elemDigitMatch && IUPAC_ELEMENT_SYMBOLS.has(elemDigitMatch[1]!)) return true;

  const charBefore = startIdx > 0 ? fullText[startIdx - 1]! : "";
  const charAfter = endIdx < fullText.length ? fullText[endIdx]! : "";

  if (IUPAC_ELEMENT_SYMBOLS.has(word)) {
    if (charAfter === "/" && isFormulaOrElementToken(readAdjacentAlnumToken(fullText, endIdx + 1, 1))) return true;
    if (charBefore === "/" && isFormulaOrElementToken(readAdjacentAlnumToken(fullText, startIdx - 1, -1))) return true;
    if (!AMBIGUOUS_ENGLISH_TWO_LETTER_WORDS.has(word)) {
      if (charAfter === "-") {
        const rightTok = readAdjacentAlnumToken(fullText, endIdx + 1, 1);
        if (word.length === 1 || IUPAC_ELEMENT_SYMBOLS.has(rightTok)) return true;
      }
      if (charBefore === "-" && IUPAC_ELEMENT_SYMBOLS.has(readAdjacentAlnumToken(fullText, startIdx - 1, -1))) {
        return true;
      }
    }
  }
  return /^[A-Z]$/.test(word) && charAfter === "-" && startIdx > 0;
}

function protectBibtexTitleTokens(bibtexEscapedTitle: string): string {
  let out = "";
  let braceDepth = 0;
  let inMath = false;
  let i = 0;

  while (i < bibtexEscapedTitle.length) {
    const ch = bibtexEscapedTitle[i]!;
    if (ch === "\\") {
      if (i + 1 < bibtexEscapedTitle.length && /[A-Za-z]/.test(bibtexEscapedTitle[i + 1]!)) {
        let endCmd = i + 2;
        while (endCmd < bibtexEscapedTitle.length && /[A-Za-z]/.test(bibtexEscapedTitle[endCmd]!)) endCmd += 1;
        out += bibtexEscapedTitle.slice(i, endCmd);
        i = endCmd;
      } else {
        out += bibtexEscapedTitle.slice(i, Math.min(i + 2, bibtexEscapedTitle.length));
        i += 2;
      }
    } else if (ch === "$") {
      inMath = !inMath;
      out += ch;
      i += 1;
    } else if (ch === "{") {
      braceDepth += 1;
      out += ch;
      i += 1;
    } else if (ch === "}") {
      if (braceDepth > 0) braceDepth -= 1;
      out += ch;
      i += 1;
    } else if (braceDepth === 0 && !inMath && /[A-Za-z0-9]/.test(ch)) {
      let endTok = i + 1;
      while (endTok < bibtexEscapedTitle.length && /[A-Za-z0-9]/.test(bibtexEscapedTitle[endTok]!)) endTok += 1;
      const word = bibtexEscapedTitle.slice(i, endTok);
      out += shouldProtectBibtexTitleToken(word, bibtexEscapedTitle, i, endTok) ? `{${word}}` : word;
      i = endTok;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function encodeBibtexSafeText(cleanUnicodeText: string): string {
  return unicodeToBibtexLatex(cleanUnicodeText, {
    diacriticStyle: "bibtex-braced",
    convertChemicalFormulas: false,
    escapeSpecialChars: true,
    protectAcronyms: false,
  });
}

function applyCleanBibtexFieldsToEntry(baseBibtexEntry: string, cleanInput: CitationSourceInput): string {
  const asciiSubTitle = normalizeUnicodeChemicalSubscriptsToAscii(cleanInput.title || "Untitled");
  const safeTitle = protectBibtexTitleTokens(encodeBibtexSafeText(asciiSubTitle));
  let entry = baseBibtexEntry.replace(
    /^(\s*title\s*=\s*\{).*(\},?)$/m,
    (_, prefix: string, suffix: string) => `${prefix}${safeTitle}${suffix}`,
  );
  entry = entry.replace(
    /^(\s*author\s*=\s*\{)(.*)(\},?)$/m,
    (_, prefix: string, rawAuthorLine: string, suffix: string) => {
      const formatted = rawAuthorLine.replace(/\\([{}])/g, "$1").split(" and ").map(encodeBibtexSafeText).join(" and ");
      return `${prefix}${formatted}${suffix}`;
    },
  );
  if (cleanInput.journal?.trim()) {
    const safeJournal = encodeBibtexSafeText(cleanInput.journal.trim());
    entry = entry.replace(
      /^(\s*journal\s*=\s*\{).*(\},?)$/m,
      (_, prefix: string, suffix: string) => `${prefix}${safeJournal}${suffix}`,
    );
  }
  return entry;
}

interface EnhancementSeedItem {
  readonly selfSourceId: string;
  readonly input: CitationSourceInput;
  readonly preprintProbe: RawCandidateLike;
}

interface EnhancementPipelineOutput {
  readonly enhancedInputs: CitationSourceInput[];
  readonly rowUnicodeCleanedFlags: boolean[];
  readonly upgradedPreprintsCount: number;
  readonly iso4NormalizedCount: number;
}

function publicLookupItemToRawCitationInput(
  item: PublicLookupPaperItem,
): CitationSourceInput {
  return {
    id: item.id,
    title: item.title,
    authors: item.authors,
    journal: item.journal,
    year: item.year,
    doi: item.doi,
    url: item.url,
    volume: item.volume,
    issue: item.issue,
    pages: item.pages,
  };
}

function collectPublishedCandidates(
  options: InlineCitationPolishOptions,
  candidatePool: readonly PublicLookupPaperItem[] | undefined,
  rows?: readonly PaperComparisonRow[],
): PublishedCandidateRecord[] {
  const publishedCandidates: PublishedCandidateRecord[] = [];
  if (!options.autoUpgradePreprints) return publishedCandidates;
  for (const item of candidatePool ?? []) {
    const verified = toVerifiedPublishedCandidate({ ...item, sourceId: `pool:${item.id}` });
    if (verified) publishedCandidates.push(verified);
  }
  for (const row of rows ?? []) {
    const verified = toVerifiedPublishedCandidate({ ...row, sourceId: `row:${row.paperId}` });
    if (verified) publishedCandidates.push(verified);
  }
  return publishedCandidates;
}

function runCitationEnhancementPipeline(
  seeds: readonly EnhancementSeedItem[],
  options: InlineCitationPolishOptions,
  publishedCandidates: readonly PublishedCandidateRecord[],
): EnhancementPipelineOutput {
  let upgradedPreprintsCount = 0;
  let iso4NormalizedCount = 0;

  const enhancedInputs: CitationSourceInput[] = [];
  const rowUnicodeCleanedFlags: boolean[] = [];

  for (const seed of seeds) {
    let current = seed.input;

    if (options.autoUpgradePreprints) {
      const preprintStatus = detectRowPreprintStatus(seed.preprintProbe);
      if (preprintStatus.isPreprint && publishedCandidates.length > 0) {
        const eligiblePool = publishedCandidates.filter((c) => c.sourceId !== seed.selfSourceId);
        const match = findBestPublishedCounterpart(current, preprintStatus.canonicalPreprintId, eligiblePool);
        if (match) {
          current = {
            ...current,
            authors: current.authors?.length ? current.authors : match.authors,
            journal: match.journal,
            doi: match.doi,
            year: match.year ?? current.year,
            volume: match.volume,
            issue: match.issue,
            pages: match.pages,
            url: match.url ?? `https://doi.org/${match.doi}`,
          };
          upgradedPreprintsCount += 1;
        }
      }
    }

    let unicodeWasCleaned = false;
    if (options.cleanLatexAndFormulas) {
      const rawTitle = current.title ?? "";
      const cleanedTitle = cleanFieldToUnicode(rawTitle);
      if (cleanedTitle !== rawTitle) unicodeWasCleaned = true;

      let cleanedAuthors = current.authors;
      if (current.authors && current.authors.length > 0) {
        cleanedAuthors = current.authors
          .map((author) => {
            const next = cleanFieldToUnicode(author);
            if (next !== author) unicodeWasCleaned = true;
            return next;
          })
          .filter(Boolean);
      }

      let cleanedJournal = current.journal;
      if (typeof current.journal === "string" && current.journal.length > 0) {
        const nextJournal = cleanFieldToUnicode(current.journal);
        if (nextJournal !== current.journal) unicodeWasCleaned = true;
        cleanedJournal = nextJournal || undefined;
      }

      current = {
        ...current,
        title: cleanedTitle || current.title,
        authors: cleanedAuthors,
        journal: cleanedJournal,
      };
    }
    rowUnicodeCleanedFlags.push(unicodeWasCleaned);

    if (options.useIso4Abbrev && current.journal?.trim()) {
      const inputJournal = collapseWhitespace(current.journal);
      if (!isPreprintVenueString(inputJournal)) {
        const abbreviated = abbreviateJournalIso4(inputJournal);
        if (abbreviated && abbreviated !== inputJournal) {
          current = { ...current, journal: abbreviated };
          iso4NormalizedCount += 1;
        }
      }
    }

    enhancedInputs.push(current);
  }

  return {
    enhancedInputs,
    rowUnicodeCleanedFlags,
    upgradedPreprintsCount,
    iso4NormalizedCount,
  };
}

export function buildEnhancedCitationOutput(params: {
  readonly rows: readonly PaperComparisonRow[];
  readonly style: CitationStyle;
  readonly options: InlineCitationPolishOptions;
  readonly candidatePool?: readonly PublicLookupPaperItem[];
}): InlineCitationPolishResult {
  const { rows, style, options, candidatePool } = params;
  if (rows.length === 0) {
    return {
      formattedText: "",
      perRowCitations: [],
      upgradedPreprintsCount: 0,
      iso4NormalizedCount: 0,
      latexCleanedCount: 0,
      summaryBadgeText: "",
    };
  }

  const publishedCandidates = collectPublishedCandidates(options, candidatePool, rows);
  const seeds: EnhancementSeedItem[] = rows.map((row) => {
    const input = comparisonRowToCitationInput(row);
    return {
      selfSourceId: `row:${row.paperId}`,
      input,
      preprintProbe: input,
    };
  });
  const {
    enhancedInputs,
    rowUnicodeCleanedFlags,
    upgradedPreprintsCount,
    iso4NormalizedCount,
  } = runCitationEnhancementPipeline(seeds, options, publishedCandidates);

  let latexCleanedCount = 0;
  let perRowCitations: string[];
  let formattedText: string;

  if (style === "bibtex" && options.cleanLatexAndFormulas) {
    perRowCitations = enhancedInputs.map((inp, idx) => {
      const rawBibtex = formatAcademicCitation(inp, "bibtex", idx + 1);
      const polishedBibtex = applyCleanBibtexFieldsToEntry(rawBibtex, inp);
      if (rowUnicodeCleanedFlags[idx] || polishedBibtex !== rawBibtex) latexCleanedCount += 1;
      return polishedBibtex;
    });
    formattedText = perRowCitations.join("\n\n");
  } else {
    if (options.cleanLatexAndFormulas) {
      latexCleanedCount = rowUnicodeCleanedFlags.filter(Boolean).length;
    }
    perRowCitations = enhancedInputs.map((inp, idx) => formatAcademicCitation(inp, style, idx + 1));
    formattedText = formatAcademicCitationBatch(enhancedInputs, style);
  }

  const badgeParts: string[] = [];
  if (upgradedPreprintsCount > 0) badgeParts.push(`已自动升级 ${upgradedPreprintsCount} 篇预印本`);
  if (iso4NormalizedCount > 0) badgeParts.push(`ISO-4 缩写 ${iso4NormalizedCount} 条`);
  if (latexCleanedCount > 0) badgeParts.push(`化学式/LaTeX 净化 ${latexCleanedCount} 处`);
  const summaryBadgeText = badgeParts.length > 0 ? badgeParts.join(" · ") : "真源题录已校验";

  return {
    formattedText,
    perRowCitations,
    upgradedPreprintsCount,
    iso4NormalizedCount,
    latexCleanedCount,
    summaryBadgeText,
  };
}

export function formatSingleEnhancedLookupCitation(params: {
  readonly item: PublicLookupPaperItem;
  readonly style: CitationStyle;
  readonly index?: number;
  readonly options: InlineCitationPolishOptions;
  readonly candidatePool?: readonly PublicLookupPaperItem[];
}): string {
  const { item, style, options, candidatePool } = params;
  const citationIndex =
    typeof params.index === "number" && Number.isFinite(params.index) && params.index >= 1
      ? Math.floor(params.index)
      : 1;
  const publishedCandidates = collectPublishedCandidates(options, candidatePool);
  const rawInput = publicLookupItemToRawCitationInput(item);
  const { enhancedInputs } = runCitationEnhancementPipeline(
    [
      {
        selfSourceId: `pool:${item.id}`,
        input: rawInput,
        preprintProbe: {
          ...rawInput,
          sourceId: item.id,
          arxivId: item.arxivId,
          isPreprint: item.isPreprint,
          isRetracted: item.isRetracted,
          citationCount: item.citationCount,
        },
      },
    ],
    options,
    publishedCandidates,
  );
  const enhanced = enhancedInputs[0]!;
  if (style === "bibtex" && options.cleanLatexAndFormulas) {
    return applyCleanBibtexFieldsToEntry(
      formatAcademicCitation(enhanced, "bibtex", citationIndex),
      enhanced,
    );
  }
  return formatAcademicCitation(enhanced, style, citationIndex);
}

export function buildEnhancedEndNoteTaggedOutput(params: {
  readonly rows: readonly PaperComparisonRow[];
  readonly options: InlineCitationPolishOptions;
  readonly candidatePool?: readonly PublicLookupPaperItem[];
}): string {
  const { rows, options, candidatePool } = params;
  if (rows.length === 0) return "";
  const publishedCandidates = collectPublishedCandidates(options, candidatePool, rows);
  const seeds: EnhancementSeedItem[] = rows.map((row) => {
    const input = comparisonRowToCitationInput(row);
    return {
      selfSourceId: `row:${row.paperId}`,
      input,
      preprintProbe: input,
    };
  });
  const { enhancedInputs } = runCitationEnhancementPipeline(
    seeds,
    options,
    publishedCandidates,
  );
  return formatEndNoteTaggedBatch(enhancedInputs);
}
