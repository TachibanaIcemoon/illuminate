/**
 * Bibliography Cleanup, Preprint Upgrading, ISO-4 Venue & LaTeX/mhchem Normalization Pipeline.
 *
 * Orchestrates three deterministic literature engines into a single lossless pipeline:
 * 1. Preprint-to-published journal upgrading (`arXiv`, `ChemRxiv`, `bioRxiv`, `medRxiv`, `SSRN`)
 *    and fuzzy/DOI/preprint-ID deduplication preserving PDF attachments, tags, notes, and cite-key aliases.
 * 2. Academic journal title canonicalization to ISO 4:1997 abbreviations or expanded full titles.
 * 3. Bidirectional author/title/booktitle/abstract LaTeX diacritics & `\ce{...}` (`mhchem`) <-> NFC Unicode normalization.
 */

import {
  deduplicateAndUpgradeLibrary,
  detectPreprintInfo,
  formatBibtex,
  formatRis,
  parseBibtex,
  parseRis,
  type BibliographyEntry,
  type DuplicateMergeGroup,
  type MergeOptions,
  type PreprintServer,
  type PreprintUpgradeMatch,
  type ServerUpgradeBreakdown,
  type UpgradeFieldDiff,
  type UpgraderOptions,
} from "../scientific-engines/bio-manuscript/bibliographyPreprintUpgrader.js";
import {
  abbreviateJournalIso4,
  canonicalizeJournalTitle,
  expandJournalTitle,
  type Iso4AbbreviateOptions,
  type Iso4ResolutionSource,
} from "./intel/journalAbbrevIso4.js";
import {
  latexToUnicodeAcademic,
  unicodeToBibtexLatex,
} from "./intel/latexBibtexUnicode.js";

export type BibliographyTextFormat = "bibtex" | "ris";
export type BibliographyInputFormat = BibliographyTextFormat | "auto";
export type JournalNormalizationStyle = "iso4_abbrev" | "expanded_full" | "preserve";
export type TextEncodingTarget = "unicode" | "bibtex_latex" | "preserve";

export type BibliographyChangeKind =
  | "preprint_upgraded"
  | "duplicate_merged"
  | "journal_normalized"
  | "text_encoding_normalized";

export interface CleanBibliographyInput {
  readonly rawText: string;
  readonly format?: BibliographyInputFormat;
  readonly journalStyle?: JournalNormalizationStyle;
  readonly textEncoding?: TextEncodingTarget;
  readonly upgradePreprints?: boolean;
  /**
   * Optional explicit output serialization format. Defaults to `detectedFormat`.
   */
  readonly outputFormat?: BibliographyTextFormat;
  /**
   * Cite-key retention policy when merging a preprint into its published journal record.
   * @default "prefer-journal"
   */
  readonly citeKeyStrategy?: MergeOptions["citeKeyStrategy"];
  /**
   * Optional ISO-4 formatting tweaks (such as `stripPeriods: true` for NLM/MEDLINE style).
   */
  readonly iso4Options?: Iso4AbbreviateOptions;
  /**
   * Wrap uppercase/mixed-case acronym tokens (e.g. `DFT`, `NMR`, `pH`) in BibTeX
   * protective braces `{DFT}` when `textEncoding === "bibtex_latex"`.
   * @default false
   */
  readonly protectAcronymsInBibtex?: boolean;
  /**
   * Optional similarity/year-window thresholds forwarded to the deduplicator & preprint upgrader.
   */
  readonly upgraderOptions?: UpgraderOptions;
}

export interface BibliographyChangeLogDetails {
  readonly preprintServer?: PreprintServer;
  readonly matchMethod?: PreprintUpgradeMatch["matchMethod"];
  readonly confidenceScore?: number;
  readonly duplicateReason?: DuplicateMergeGroup["reason"];
  readonly journalResolutionSource?: Iso4ResolutionSource;
  readonly isCuratedJournal?: boolean;
  readonly fieldDiffs?: readonly UpgradeFieldDiff[];
}

export interface BibliographyChangeLogItem {
  readonly kind: BibliographyChangeKind;
  readonly citeKey: string;
  readonly relatedCiteKeys?: readonly string[];
  readonly field: string;
  readonly before?: string;
  readonly after?: string;
  readonly summary: string;
  readonly details?: BibliographyChangeLogDetails;
}

export interface BibliographyCleanupStats {
  readonly totalInputEntries: number;
  readonly totalOutputEntries: number;
  readonly inputBibtexEntries: number;
  readonly inputRisEntries: number;
  readonly isMixedFormatInput: boolean;
  readonly upgradedPreprints: number;
  readonly duplicatesCollapsed: number;
  readonly unmatchedPreprints: number;
  readonly journalsNormalized: number;
  readonly titlesNormalized: number;
  readonly authorListsNormalized: number;
  readonly authorsNormalized: number;
  readonly chemicalFormulasConverted: number;
  readonly diacriticsOrMacrosConverted: number;
  readonly totalFieldChanges: number;
  readonly preservedPdfCount: number;
  readonly preservedTagCount: number;
  readonly byPreprintServer: Record<PreprintServer, ServerUpgradeBreakdown>;
}

export interface CleanBibliographyResult {
  readonly cleanedText: string;
  readonly detectedFormat: BibliographyTextFormat;
  readonly stats: BibliographyCleanupStats;
  readonly changeLog: BibliographyChangeLogItem[];
  readonly markdownDiffReport: string;
  readonly entries: BibliographyEntry[];
}

const PREPRINT_SERVERS: readonly PreprintServer[] = [
  "arXiv",
  "ChemRxiv",
  "bioRxiv",
  "medRxiv",
  "SSRN",
];

const BIBTEX_ENTRY_REGEX = /@[A-Za-z]+\s*[{(]/;
const RIS_TAG_LINE_REGEX = /^[ \t]*TY\s+-\s*/m;

function normalizeIndentedRisText(rawText: string): string {
  return rawText.replace(/^[ \t]+(?=[A-Z0-9]{2}\s+-\s?)/gm, "");
}

/**
 * Detects whether raw bibliography text is BibTeX or RIS (honoring explicit format hints).
 */
export function detectBibliographyFormat(
  rawText: string,
  formatHint: BibliographyInputFormat = "auto",
): BibliographyTextFormat {
  if (formatHint === "bibtex" || formatHint === "ris") {
    return formatHint;
  }
  const hasBib = BIBTEX_ENTRY_REGEX.test(rawText);
  const hasRis = RIS_TAG_LINE_REGEX.test(rawText);
  if (hasRis && !hasBib) {
    return "ris";
  }
  if (hasBib && !hasRis) {
    return "bibtex";
  }
  if (hasBib && hasRis) {
    const bibCount = parseBibtex(rawText).length;
    const risCount = parseRis(normalizeIndentedRisText(rawText)).length;
    return risCount > bibCount ? "ris" : "bibtex";
  }
  return "bibtex";
}

function parseInputEntries(
  rawText: string,
  format: BibliographyInputFormat,
): {
  entries: BibliographyEntry[];
  detectedFormat: BibliographyTextFormat;
  inputBibtexEntries: number;
  inputRisEntries: number;
} {
  if (!rawText.trim()) {
    return {
      entries: [],
      detectedFormat: format === "ris" ? "ris" : "bibtex",
      inputBibtexEntries: 0,
      inputRisEntries: 0,
    };
  }

  if (format === "bibtex") {
    const bibEntries = parseBibtex(rawText);
    return {
      entries: bibEntries,
      detectedFormat: "bibtex",
      inputBibtexEntries: bibEntries.length,
      inputRisEntries: 0,
    };
  }

  if (format === "ris") {
    const risEntries = parseRis(normalizeIndentedRisText(rawText));
    return {
      entries: risEntries,
      detectedFormat: "ris",
      inputBibtexEntries: 0,
      inputRisEntries: risEntries.length,
    };
  }

  const normalizedRisCandidate = normalizeIndentedRisText(rawText);
  const hasBib = BIBTEX_ENTRY_REGEX.test(rawText);
  const hasRis = RIS_TAG_LINE_REGEX.test(rawText);

  const bibEntries = hasBib ? parseBibtex(rawText) : [];
  const risEntries = hasRis ? parseRis(normalizedRisCandidate) : [];

  const detectedFormat: BibliographyTextFormat =
    risEntries.length > 0 && bibEntries.length === 0
      ? "ris"
      : risEntries.length > bibEntries.length
        ? "ris"
        : "bibtex";

  return {
    entries: [...bibEntries, ...risEntries],
    detectedFormat,
    inputBibtexEntries: bibEntries.length,
    inputRisEntries: risEntries.length,
  };
}

function isCorporateBracedAuthor(rawAuthor: string): { isCorporate: boolean; inner: string } {
  const trimmed = rawAuthor.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}") || trimmed.length < 3) {
    return { isCorporate: false, inner: trimmed };
  }
  if (trimmed[1] === "\\") {
    return { isCorporate: false, inner: trimmed };
  }

  let depth = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length) {
      i += 1;
      continue;
    }
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0 && i < trimmed.length - 1) {
        return { isCorporate: false, inner: trimmed };
      }
    }
  }

  if (depth !== 0) {
    return { isCorporate: false, inner: trimmed };
  }

  const inner = trimmed.slice(1, -1).trim();
  return {
    isCorporate: inner.includes(" ") && !inner.includes(","),
    inner,
  };
}

/**
 * Deterministically normalizes an academic text string (title, author, booktitle,
 * abstract, or journal) to either canonical NFC Unicode or BibTeX-safe LaTeX + `\ce{...}`,
 * idempotently handling mixed LaTeX + Unicode inputs without double-escaping.
 */
export function normalizeAcademicTextEncoding(
  text: string,
  target: TextEncodingTarget,
  options: {
    readonly isAuthor?: boolean;
    readonly isJournal?: boolean;
    readonly protectAcronyms?: boolean;
  } = {},
): string {
  if (!text || target === "preserve") {
    return text;
  }

  const isAuthor = options.isAuthor ?? false;
  const isJournal = options.isJournal ?? false;
  const protectAcronyms = options.protectAcronyms ?? false;

  if (target === "unicode") {
    return latexToUnicodeAcademic(text);
  }

  // target === "bibtex_latex":
  // First decode existing LaTeX/BibTeX/mhchem macros to canonical NFC Unicode so existing
  // `Schr{\"o}dinger`, `\"Oster`, or `\ce{Fe2O3}` are never double-escaped into `\textbackslash{}`.
  if (isAuthor) {
    const corp = isCorporateBracedAuthor(text);
    const baseText = corp.isCorporate ? corp.inner : text;
    const unicodeAuthor = latexToUnicodeAcademic(baseText);
    const encodedAuthor = unicodeToBibtexLatex(unicodeAuthor, {
      diacriticStyle: "bibtex-braced",
      convertChemicalFormulas: false,
      escapeSpecialChars: true,
      protectAcronyms: false,
    });
    return corp.isCorporate ? `{${encodedAuthor}}` : encodedAuthor;
  }

  const unicodeText = latexToUnicodeAcademic(text);
  return unicodeToBibtexLatex(unicodeText, {
    diacriticStyle: "bibtex-braced",
    convertChemicalFormulas: !isJournal,
    escapeSpecialChars: true,
    protectAcronyms: !isJournal && protectAcronyms,
  });
}

function isPreprintVenueIdentifier(entry: BibliographyEntry): boolean {
  const detection = detectPreprintInfo(entry);
  if (detection.classification === "preprint") {
    return true;
  }
  const journal = entry.journal?.trim() ?? "";
  if (!journal) {
    return false;
  }
  return (
    /\b(?:arxiv|chemrxiv|biorxiv|medrxiv)\b/i.test(journal) ||
    /\b10\.(?:48550|26434|1101|2139)\//.test(journal)
  );
}

/**
 * Normalizes a bibliography entry's journal title according to `journalStyle`
 * (`"iso4_abbrev"`, `"expanded_full"`, or `"preserve"`), safeguarding preprint IDs.
 */
export function normalizeEntryJournalTitle(
  entry: BibliographyEntry,
  journalStyle: JournalNormalizationStyle,
  iso4Options?: Iso4AbbreviateOptions,
): {
  readonly journal?: string;
  readonly changed: boolean;
  readonly before?: string;
  readonly after?: string;
  readonly resolutionSource?: Iso4ResolutionSource;
  readonly isCurated?: boolean;
} {
  const rawJournal = entry.journal?.trim();
  if (!rawJournal || journalStyle === "preserve" || isPreprintVenueIdentifier(entry)) {
    return { journal: entry.journal, changed: false };
  }

  const decodedJournal = latexToUnicodeAcademic(rawJournal).trim().replace(/\s+/g, " ");
  if (!decodedJournal) {
    return { journal: entry.journal, changed: false };
  }

  const canonicalRecord = canonicalizeJournalTitle(decodedJournal, iso4Options);
  const normalizedJournal =
    journalStyle === "iso4_abbrev"
      ? abbreviateJournalIso4(decodedJournal, iso4Options)
      : expandJournalTitle(decodedJournal);

  if (!normalizedJournal || normalizedJournal === rawJournal || normalizedJournal === decodedJournal) {
    return {
      journal: entry.journal,
      changed: false,
      resolutionSource: canonicalRecord.source,
      isCurated: canonicalRecord.isCurated,
    };
  }

  return {
    journal: normalizedJournal,
    changed: true,
    before: rawJournal,
    after: normalizedJournal,
    resolutionSource: canonicalRecord.source,
    isCurated: canonicalRecord.isCurated,
  };
}

function countChemicalFormulaConversions(
  before: string,
  after: string,
  target: TextEncodingTarget,
): number {
  if (before === after || target === "preserve") {
    return 0;
  }
  if (target === "unicode") {
    return (before.match(/\\ce\s*\{/g) ?? []).length;
  }
  // target === "bibtex_latex": count `\ce{...}` expressions generated from Unicode formulas
  const beforeCe = before.match(/\\ce\s*\{/g) ?? [];
  const afterCe = after.match(/\\ce\{/g) ?? [];
  return Math.max(0, afterCe.length - beforeCe.length);
}

function hasDiacriticOrMacroConversion(
  before: string,
  after: string,
  chemCount: number,
): boolean {
  if (before === after) {
    return false;
  }
  if (chemCount === 0) {
    return true;
  }
  // Check if non-\ce portions also changed (diacritics, Greek/math, protective braces, typography)
  const stripCe = (s: string): string => s.replace(/\\ce\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, "");
  const strippedBefore = stripCe(before);
  const strippedAfter = stripCe(after);
  return (
    /\\["'`^~=.cvuHkrdb]|\\(?:aa|AA|ae|AE|oe|OE|o|O|l|L|ss|SS|alpha|beta|gamma|delta|Delta|pm|times|le|ge)\b|\$|[^\x00-\x7F]|--|---/.test(
      strippedBefore,
    ) ||
    /\\["'`^~=.cvuHkrdb]|\\(?:aa|AA|ae|AE|oe|OE|o|O|l|L|ss|SS|alpha|beta|gamma|delta|Delta|pm|times|le|ge)\b|\$/.test(
      strippedAfter,
    )
  );
}

function createEmptyServerBreakdown(): Record<PreprintServer, ServerUpgradeBreakdown> {
  return {
    arXiv: { total: 0, upgraded: 0, unmatched: 0 },
    ChemRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    bioRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    medRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    SSRN: { total: 0, upgraded: 0, unmatched: 0 },
  };
}

function collectDistinctStringsCaseInsensitive(lists: ReadonlyArray<readonly string[]>): number {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const item of list) {
      const clean = item.trim().toLowerCase();
      if (clean) {
        seen.add(clean);
      }
    }
  }
  return seen.size;
}

function collectDistinctPaths(lists: ReadonlyArray<readonly string[]>): number {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const raw of list) {
      const clean = raw.trim().replace(/\\/g, "/").replace(/^file:\/\/\/?/i, "");
      if (clean) {
        seen.add(clean);
      }
    }
  }
  return seen.size;
}

interface DeduplicationStageResult {
  readonly entries: BibliographyEntry[];
  readonly upgrades: PreprintUpgradeMatch[];
  readonly duplicateMerges: DuplicateMergeGroup[];
  readonly unmatchedPreprints: BibliographyEntry[];
  readonly byPreprintServer: Record<PreprintServer, ServerUpgradeBreakdown>;
}

function runUpgradeAndDeduplicationStage(
  inputEntries: readonly BibliographyEntry[],
  upgradePreprints: boolean,
  upgraderOptions: UpgraderOptions,
): DeduplicationStageResult {
  if (inputEntries.length === 0) {
    return {
      entries: [],
      upgrades: [],
      duplicateMerges: [],
      unmatchedPreprints: [],
      byPreprintServer: createEmptyServerBreakdown(),
    };
  }

  if (upgradePreprints) {
    const report = deduplicateAndUpgradeLibrary(inputEntries, upgraderOptions);
    return {
      entries: report.finalLibrary.entries.map((entry) => ({
        ...entry,
        authors: [...entry.authors],
        pdfPaths: [...entry.pdfPaths],
        tags: [...entry.tags],
        notes: [...entry.notes],
      })),
      upgrades: report.upgrades,
      duplicateMerges: report.duplicateMerges,
      unmatchedPreprints: report.unmatchedPreprints,
      byPreprintServer: report.summary.byServer,
    };
  }

  // upgradePreprints === false:
  // Partition preprints vs non-preprints so same-tier duplicates (duplicate DOIs,
  // multi-version arXiv v1/v2 preprints, fuzzy duplicates) are still collapsed losslessly
  // while preprints are NOT upgraded into published journal entries.
  const firstIndexById = new Map<string, number>();
  const preprintPartition: BibliographyEntry[] = [];
  const nonPreprintPartition: BibliographyEntry[] = [];

  inputEntries.forEach((entry, idx) => {
    if (!firstIndexById.has(entry.id)) {
      firstIndexById.set(entry.id, idx);
    }
    const det = detectPreprintInfo(entry);
    if (det.classification === "preprint") {
      preprintPartition.push(entry);
    } else {
      nonPreprintPartition.push(entry);
    }
  });

  const preReport =
    preprintPartition.length > 0
      ? deduplicateAndUpgradeLibrary(preprintPartition, upgraderOptions)
      : undefined;
  const nonPreReport =
    nonPreprintPartition.length > 0
      ? deduplicateAndUpgradeLibrary(nonPreprintPartition, upgraderOptions)
      : undefined;

  const combinedDuplicateMerges: DuplicateMergeGroup[] = [
    ...(preReport?.duplicateMerges ?? []),
    ...(nonPreReport?.duplicateMerges ?? []),
  ];

  const earliestOrderForEntry = (entry: BibliographyEntry): number => {
    let best = firstIndexById.get(entry.id) ?? Number.MAX_SAFE_INTEGER;
    for (const alias of entry.citeKeyAliases ?? []) {
      const aliasIdx = firstIndexById.get(alias);
      if (aliasIdx !== undefined && aliasIdx < best) {
        best = aliasIdx;
      }
    }
    return best;
  };

  const combinedEntries = [
    ...(preReport?.finalLibrary.entries ?? []),
    ...(nonPreReport?.finalLibrary.entries ?? []),
  ]
    .sort((a, b) => earliestOrderForEntry(a) - earliestOrderForEntry(b))
    .map((entry) => ({
      ...entry,
      authors: [...entry.authors],
      pdfPaths: [...entry.pdfPaths],
      tags: [...entry.tags],
      notes: [...entry.notes],
    }));

  const unmatchedPreprints = preReport?.unmatchedPreprints ?? [];
  const byServer = createEmptyServerBreakdown();
  for (const pre of unmatchedPreprints) {
    const srv = pre.preprintServer ?? detectPreprintInfo(pre).server ?? "arXiv";
    byServer[srv].total += 1;
    byServer[srv].unmatched += 1;
  }

  return {
    entries: combinedEntries,
    upgrades: [],
    duplicateMerges: combinedDuplicateMerges,
    unmatchedPreprints,
    byPreprintServer: byServer,
  };
}

function buildPipelineMarkdownReport(params: {
  readonly detectedFormat: BibliographyTextFormat;
  readonly outputFormat: BibliographyTextFormat;
  readonly upgradePreprints: boolean;
  readonly journalStyle: JournalNormalizationStyle;
  readonly textEncoding: TextEncodingTarget;
  readonly stats: BibliographyCleanupStats;
  readonly upgrades: readonly PreprintUpgradeMatch[];
  readonly duplicateMerges: readonly DuplicateMergeGroup[];
  readonly unmatchedPreprints: readonly BibliographyEntry[];
  readonly changeLog: readonly BibliographyChangeLogItem[];
}): string {
  const {
    detectedFormat,
    outputFormat,
    upgradePreprints,
    journalStyle,
    textEncoding,
    stats,
    upgrades,
    duplicateMerges,
    unmatchedPreprints,
    changeLog,
  } = params;

  const lines: string[] = [
    "# Bibliography Cleanup & Normalization Report",
    "",
    "## Pipeline Summary",
    `- **Detected Format**: \`${detectedFormat}\`${stats.isMixedFormatInput ? " *(mixed BibTeX + RIS input)*" : ""} -> **Output Format**: \`${outputFormat}\``,
    `- **Options**: \`upgradePreprints=${String(upgradePreprints)}\`, \`journalStyle=${journalStyle}\`, \`textEncoding=${textEncoding}\``,
    `- **Input Entries**: ${stats.totalInputEntries} -> **Final Output Entries**: ${stats.totalOutputEntries}`,
    `- **Preprints Upgraded to Published Journals**: ${stats.upgradedPreprints}`,
    `- **Duplicates Collapsed**: ${stats.duplicatesCollapsed}`,
    `- **Unmatched Preprints Remaining**: ${stats.unmatchedPreprints}`,
    `- **Journals Normalized**: ${stats.journalsNormalized}`,
    `- **Titles Normalized**: ${stats.titlesNormalized} | **Author Lists Normalized**: ${stats.authorListsNormalized} (${stats.authorsNormalized} authors)`,
    `- **Chemical Formulas Normalized**: ${stats.chemicalFormulasConverted} | **Diacritics / Macros Normalized**: ${stats.diacriticsOrMacrosConverted}`,
    `- **Lossless Preservation**: ${stats.preservedPdfCount} PDF paths, ${stats.preservedTagCount} distinct user tags`,
    "",
    "## Preprint Server Breakdown",
    "| Server | Total Preprints | Upgraded | Unmatched |",
    "| --- | ---: | ---: | ---: |",
  ];

  for (const server of PREPRINT_SERVERS) {
    const row = stats.byPreprintServer[server];
    lines.push(`| ${server} | ${row.total} | ${row.upgraded} | ${row.unmatched} |`);
  }

  if (upgrades.length > 0) {
    lines.push("", "## Preprint-to-Journal Upgrades");
    for (const upg of upgrades) {
      lines.push(
        "",
        `### \`${upg.preprintId}\` -> \`${upg.mergedEntry.id}\` (${upg.preprintServer}, confidence ${(upg.confidenceScore * 100).toFixed(1)}%)`,
        `- **Match Method**: \`${upg.matchMethod}\` (titleSim=${upg.titleSimilarity.toFixed(3)}, authorSim=${upg.authorSimilarity.toFixed(3)}${upg.yearDelta !== undefined ? `, yearDelta=${upg.yearDelta >= 0 ? `+${upg.yearDelta}` : upg.yearDelta}` : ""})`,
      );
      for (const diff of upg.fieldDiffs) {
        const beforeStr = diff.before !== undefined ? `\`${diff.before}\`` : "*(none)*";
        const afterStr = diff.after !== undefined ? `\`${diff.after}\`` : "*(none)*";
        lines.push(`- **[${diff.action.toUpperCase()}] ${diff.field}**: ${beforeStr} -> ${afterStr}`);
      }
    }
  }

  if (duplicateMerges.length > 0) {
    lines.push("", "## Collapsed Duplicates");
    for (const dup of duplicateMerges) {
      lines.push(
        `- **\`${dup.primaryId}\`** absorbed ${dup.mergedIds.map((id) => `\`${id}\``).join(", ")} (\`${dup.reason}\`, PDFs: ${dup.preservedPdfPaths.length}, Tags: ${dup.preservedTags.length})`,
      );
    }
  }

  const journalChanges = changeLog.filter((c) => c.kind === "journal_normalized");
  if (journalChanges.length > 0) {
    lines.push("", "## Journal Title Normalizations");
    for (const item of journalChanges) {
      const sourceBadge = item.details?.journalResolutionSource
        ? ` *(${item.details.journalResolutionSource})*`
        : "";
      lines.push(`- **\`${item.citeKey}\`**: \`${item.before ?? ""}\` -> \`${item.after ?? ""}\`${sourceBadge}`);
    }
  }

  const encodingChanges = changeLog.filter((c) => c.kind === "text_encoding_normalized");
  if (encodingChanges.length > 0) {
    lines.push("", "## Author, Title & Chemical Formula Encoding Normalizations");
    for (const item of encodingChanges) {
      lines.push(
        `- **\`${item.citeKey}\`** [\`${item.field}\`]: \`${item.before ?? ""}\` -> \`${item.after ?? ""}\``,
      );
    }
  }

  if (unmatchedPreprints.length > 0) {
    lines.push("", "## Unmatched Preprints");
    for (const pre of unmatchedPreprints) {
      lines.push(
        `- **\`${pre.id}\`** (${pre.preprintServer ?? "Preprint"}, ${pre.year ?? "n.d."}): ${pre.title}`,
      );
    }
  }

  if (changeLog.length === 0) {
    lines.push(
      "",
      "_No modifications required; all entries already conform to the target configuration._",
    );
  }

  return lines.join("\n");
}

/**
 * End-to-end bibliography cleanup & normalization pipeline.
 *
 * Orchestrates:
 * 1. Format auto-detection & lossless BibTeX / RIS parsing
 * 2. Preprint-to-published journal upgrading + lossless same-tier deduplication
 * 3. Journal title ISO-4 abbreviation (`"iso4_abbrev"`) or full canonical expansion (`"expanded_full"`)
 * 4. Author, title, booktitle, abstract & venue LaTeX diacritics / `\ce{...}` <-> NFC Unicode normalization
 * 5. Deterministic serialization, structured audit `changeLog`, `stats`, and GFM `markdownDiffReport`
 */
export function cleanAndNormalizeBibliography(
  input: CleanBibliographyInput,
): CleanBibliographyResult {
  const format = input.format ?? "auto";
  const journalStyle = input.journalStyle ?? "iso4_abbrev";
  const textEncoding = input.textEncoding ?? "unicode";
  const upgradePreprints = input.upgradePreprints ?? true;
  const protectAcronyms = input.protectAcronymsInBibtex ?? false;

  const parsed = parseInputEntries(input.rawText, format);
  const detectedFormat = parsed.detectedFormat;
  const outputFormat = input.outputFormat ?? detectedFormat;
  const isMixedFormatInput = parsed.inputBibtexEntries > 0 && parsed.inputRisEntries > 0;

  if (parsed.entries.length === 0) {
    const emptyStats: BibliographyCleanupStats = {
      totalInputEntries: 0,
      totalOutputEntries: 0,
      inputBibtexEntries: 0,
      inputRisEntries: 0,
      isMixedFormatInput: false,
      upgradedPreprints: 0,
      duplicatesCollapsed: 0,
      unmatchedPreprints: 0,
      journalsNormalized: 0,
      titlesNormalized: 0,
      authorListsNormalized: 0,
      authorsNormalized: 0,
      chemicalFormulasConverted: 0,
      diacriticsOrMacrosConverted: 0,
      totalFieldChanges: 0,
      preservedPdfCount: 0,
      preservedTagCount: 0,
      byPreprintServer: createEmptyServerBreakdown(),
    };
    return {
      cleanedText: "",
      detectedFormat,
      stats: emptyStats,
      changeLog: [],
      markdownDiffReport: buildPipelineMarkdownReport({
        detectedFormat,
        outputFormat,
        upgradePreprints,
        journalStyle,
        textEncoding,
        stats: emptyStats,
        upgrades: [],
        duplicateMerges: [],
        unmatchedPreprints: [],
        changeLog: [],
      }),
      entries: [],
    };
  }

  const upgraderOptions: UpgraderOptions = {
    ...input.upgraderOptions,
    ...(input.citeKeyStrategy
      ? { citeKeyStrategy: input.citeKeyStrategy }
      : input.upgraderOptions?.citeKeyStrategy
        ? { citeKeyStrategy: input.upgraderOptions.citeKeyStrategy }
        : {}),
  };

  // Stage 1: Preprint-to-published journal upgrading + lossless deduplication
  const dedupStage = runUpgradeAndDeduplicationStage(
    parsed.entries,
    upgradePreprints,
    upgraderOptions,
  );

  const changeLog: BibliographyChangeLogItem[] = [];

  for (const upg of dedupStage.upgrades) {
    const upgradedVenue = upg.mergedEntry.journal ?? upg.mergedEntry.booktitle ?? "Published Venue";
    changeLog.push({
      kind: "preprint_upgraded",
      citeKey: upg.mergedEntry.id,
      relatedCiteKeys: [upg.preprintId],
      field: "entry",
      before: `${upg.preprintServer} (${upg.preprintId})`,
      after: `${upgradedVenue} (${upg.mergedEntry.id}${upg.mergedEntry.doi ? `, doi:${upg.mergedEntry.doi}` : ""})`,
      summary: `Upgraded ${upg.preprintServer} preprint '${upg.preprintId}' to '${upg.mergedEntry.id}' in ${upgradedVenue} (${upg.matchMethod}, confidence ${(upg.confidenceScore * 100).toFixed(1)}%)`,
      details: {
        preprintServer: upg.preprintServer,
        matchMethod: upg.matchMethod,
        confidenceScore: upg.confidenceScore,
        fieldDiffs: upg.fieldDiffs,
      },
    });
  }

  for (const dup of dedupStage.duplicateMerges) {
    changeLog.push({
      kind: "duplicate_merged",
      citeKey: dup.primaryId,
      relatedCiteKeys: dup.mergedIds,
      field: "entry",
      before: dup.mergedIds.join(", "),
      after: dup.primaryId,
      summary: `Merged duplicate record(s) [${dup.mergedIds.join(", ")}] into '${dup.primaryId}' (${dup.reason}; preserved ${dup.preservedPdfPaths.length} PDFs, ${dup.preservedTags.length} tags)`,
      details: {
        duplicateReason: dup.reason,
      },
    });
  }

  // Stage 2 & 3: Journal ISO-4 / full expansion + Author / Title / Chemical formula encoding normalization
  let journalsNormalized = 0;
  let titlesNormalized = 0;
  let authorListsNormalized = 0;
  let authorsNormalized = 0;
  let chemicalFormulasConverted = 0;
  let diacriticsOrMacrosConverted = 0;

  const normalizedEntries: BibliographyEntry[] = dedupStage.entries.map((rawEntry) => {
    const entry: BibliographyEntry = {
      ...rawEntry,
      authors: [...rawEntry.authors],
      pdfPaths: [...rawEntry.pdfPaths],
      tags: [...rawEntry.tags],
      notes: [...rawEntry.notes],
    };

    // 2a. Journal style canonicalization (ISO-4 abbreviation or full expansion)
    const journalNorm = normalizeEntryJournalTitle(entry, journalStyle, input.iso4Options);
    if (journalNorm.changed && journalNorm.journal) {
      entry.journal = journalNorm.journal;
      journalsNormalized += 1;
      changeLog.push({
        kind: "journal_normalized",
        citeKey: entry.id,
        field: "journal",
        before: journalNorm.before,
        after: journalNorm.after,
        summary: `Normalized journal (${journalStyle}): '${journalNorm.before}' -> '${journalNorm.after}'`,
        details: {
          journalResolutionSource: journalNorm.resolutionSource,
          isCuratedJournal: journalNorm.isCurated,
        },
      });
    }

    // 2b. Text encoding normalization (LaTeX diacritics + \ce{...} <-> NFC Unicode)
    if (textEncoding !== "preserve") {
      // Title
      if (entry.title) {
        const beforeTitle = entry.title;
        const afterTitle = normalizeAcademicTextEncoding(beforeTitle, textEncoding, {
          protectAcronyms,
        });
        if (afterTitle !== beforeTitle) {
          entry.title = afterTitle;
          titlesNormalized += 1;
          const chemCount = countChemicalFormulaConversions(beforeTitle, afterTitle, textEncoding);
          chemicalFormulasConverted += chemCount;
          if (hasDiacriticOrMacroConversion(beforeTitle, afterTitle, chemCount)) {
            diacriticsOrMacrosConverted += 1;
          }
          changeLog.push({
            kind: "text_encoding_normalized",
            citeKey: entry.id,
            field: "title",
            before: beforeTitle,
            after: afterTitle,
            summary: `Normalized title encoding to ${textEncoding}`,
          });
        }
      }

      // Booktitle (for conference proceedings / book chapters)
      if (entry.booktitle) {
        const beforeBook = entry.booktitle;
        const afterBook = normalizeAcademicTextEncoding(beforeBook, textEncoding, {
          protectAcronyms,
        });
        if (afterBook !== beforeBook) {
          entry.booktitle = afterBook;
          const chemCount = countChemicalFormulaConversions(beforeBook, afterBook, textEncoding);
          chemicalFormulasConverted += chemCount;
          if (hasDiacriticOrMacroConversion(beforeBook, afterBook, chemCount)) {
            diacriticsOrMacrosConverted += 1;
          }
          changeLog.push({
            kind: "text_encoding_normalized",
            citeKey: entry.id,
            field: "booktitle",
            before: beforeBook,
            after: afterBook,
            summary: `Normalized booktitle encoding to ${textEncoding}`,
          });
        }
      }

      // Authors
      if (entry.authors.length > 0) {
        const beforeAuthorsStr = entry.authors.join(" and ");
        let entryChangedAuthors = 0;
        const nextAuthors = entry.authors.map((author) => {
          const nextAuthor = normalizeAcademicTextEncoding(author, textEncoding, {
            isAuthor: true,
          });
          if (nextAuthor !== author) {
            entryChangedAuthors += 1;
          }
          return nextAuthor;
        });

        if (entryChangedAuthors > 0) {
          entry.authors = nextAuthors;
          authorListsNormalized += 1;
          authorsNormalized += entryChangedAuthors;
          diacriticsOrMacrosConverted += 1;
          changeLog.push({
            kind: "text_encoding_normalized",
            citeKey: entry.id,
            field: "authors",
            before: beforeAuthorsStr,
            after: nextAuthors.join(" and "),
            summary: `Normalized ${entryChangedAuthors} author name(s) to ${textEncoding}`,
          });
        }
      }

      // Abstract
      if (entry.abstract) {
        const beforeAbs = entry.abstract;
        const afterAbs = normalizeAcademicTextEncoding(beforeAbs, textEncoding, {
          protectAcronyms: false,
        });
        if (afterAbs !== beforeAbs) {
          entry.abstract = afterAbs;
          const chemCount = countChemicalFormulaConversions(beforeAbs, afterAbs, textEncoding);
          chemicalFormulasConverted += chemCount;
          if (hasDiacriticOrMacroConversion(beforeAbs, afterAbs, chemCount)) {
            diacriticsOrMacrosConverted += 1;
          }
          changeLog.push({
            kind: "text_encoding_normalized",
            citeKey: entry.id,
            field: "abstract",
            before: beforeAbs,
            after: afterAbs,
            summary: `Normalized abstract encoding to ${textEncoding}`,
          });
        }
      }

      // Journal encoding (e.g. `\&` <-> `&` or accented journal titles when not a preprint ID)
      if (entry.journal && !isPreprintVenueIdentifier(entry)) {
        const beforeJour = entry.journal;
        const afterJour = normalizeAcademicTextEncoding(beforeJour, textEncoding, {
          isJournal: true,
        });
        if (afterJour !== beforeJour) {
          entry.journal = afterJour;
          diacriticsOrMacrosConverted += 1;
          changeLog.push({
            kind: "text_encoding_normalized",
            citeKey: entry.id,
            field: "journal",
            before: beforeJour,
            after: afterJour,
            summary: `Normalized journal character encoding to ${textEncoding}`,
          });
        }
      }
    }

    return entry;
  });

  // Refresh unmatchedPreprints references so the Markdown report displays normalized titles
  const normalizedById = new Map<string, BibliographyEntry>(
    normalizedEntries.map((e) => [e.id, e]),
  );
  const normalizedUnmatchedPreprints = dedupStage.unmatchedPreprints.map(
    (pre) => normalizedById.get(pre.id) ?? pre,
  );

  const cleanedText =
    outputFormat === "ris" ? formatRis(normalizedEntries) : formatBibtex(normalizedEntries);

  const duplicatesCollapsed = dedupStage.duplicateMerges.reduce(
    (sum, grp) => sum + grp.mergedIds.length,
    0,
  );

  const stats: BibliographyCleanupStats = {
    totalInputEntries: parsed.entries.length,
    totalOutputEntries: normalizedEntries.length,
    inputBibtexEntries: parsed.inputBibtexEntries,
    inputRisEntries: parsed.inputRisEntries,
    isMixedFormatInput,
    upgradedPreprints: dedupStage.upgrades.length,
    duplicatesCollapsed,
    unmatchedPreprints: normalizedUnmatchedPreprints.length,
    journalsNormalized,
    titlesNormalized,
    authorListsNormalized,
    authorsNormalized,
    chemicalFormulasConverted,
    diacriticsOrMacrosConverted,
    totalFieldChanges: changeLog.length,
    preservedPdfCount: collectDistinctPaths(normalizedEntries.map((e) => e.pdfPaths)),
    preservedTagCount: collectDistinctStringsCaseInsensitive(normalizedEntries.map((e) => e.tags)),
    byPreprintServer: dedupStage.byPreprintServer,
  };

  const markdownDiffReport = buildPipelineMarkdownReport({
    detectedFormat,
    outputFormat,
    upgradePreprints,
    journalStyle,
    textEncoding,
    stats,
    upgrades: dedupStage.upgrades,
    duplicateMerges: dedupStage.duplicateMerges,
    unmatchedPreprints: normalizedUnmatchedPreprints,
    changeLog,
  });

  return {
    cleanedText,
    detectedFormat,
    stats,
    changeLog,
    markdownDiffReport,
    entries: normalizedEntries,
  };
}
