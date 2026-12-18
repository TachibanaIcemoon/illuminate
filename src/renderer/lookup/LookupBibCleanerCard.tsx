import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ChangeEvent,
} from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import {
  abbreviateJournalIso4,
  canonicalizeJournalTitle,
  expandJournalTitle,
  type Iso4ResolutionSource,
  type JournalDomain,
} from "../../shared/literature/intel/journalAbbrevIso4";
import {
  latexToUnicodeAcademic,
  unicodeToBibtexLatex,
} from "../../shared/literature/intel/latexBibtexUnicode";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import {
  deduplicateAndUpgradeLibrary,
  detectPreprintInfo,
  formatBibtex,
  formatRis,
  parseBibliography,
  type BibliographyEntry,
  type DuplicateMergeGroup,
  type FieldDiffAction,
  type LibraryUpgradeSummary,
  type MergeOptions,
  type PreprintServer,
  type PreprintUpgradeMatch,
  type ServerUpgradeBreakdown,
} from "../../shared/scientific-engines/bio-manuscript/bibliographyPreprintUpgrader";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";

export type BibCleanerJournalMode =
  | "iso4"
  | "iso4-periodless"
  | "full"
  | "preserve";

export type BibCleanerEncodingMode =
  | "unicode"
  | "bibtex-latex"
  | "preserve";

export type BibCleanerOutputFormat = "bibtex" | "ris";

export type BibCleanerDiffTab =
  | "all"
  | "upgrades"
  | "dedup"
  | "journals"
  | "encoding";

export interface BibCleanerOptions {
  /** Upgrade arXiv / ChemRxiv / bioRxiv / medRxiv / SSRN preprints to peer-reviewed journal records. Default: true */
  readonly upgradePreprints?: boolean;
  /** Collapse same-DOI, same-preprint-ID, and high-similarity fuzzy duplicates losslessly. Default: true */
  readonly deduplicateEntries?: boolean;
  /** Citation key strategy when merging a preprint into its published journal record. Default: "prefer-journal" */
  readonly citeKeyStrategy?: NonNullable<MergeOptions["citeKeyStrategy"]>;
  /** Journal title normalization mode (ISO-4, periodless NLM/PubMed ISO-4, canonical full title, or preserve). Default: "iso4" */
  readonly journalMode?: BibCleanerJournalMode;
  /** LaTeX diacritics & \ce{} formulas <-> Unicode normalization mode. Default: "unicode" */
  readonly encodingMode?: BibCleanerEncodingMode;
  /** Protect uppercase/mixed-case scientific acronyms ({DFT}, {NMR}, {pH}) when encodingMode === "bibtex-latex". Default: true */
  readonly protectAcronyms?: boolean;
}

export interface JournalNormalizationDiff {
  readonly entryId: string;
  readonly before: string;
  readonly after: string;
  readonly isCurated: boolean;
  readonly source: Iso4ResolutionSource;
  readonly domain?: JournalDomain;
  readonly publisher?: string;
}

export interface TextEncodingDiff {
  readonly entryId: string;
  readonly field: "title" | "authors" | "journal" | "booktitle" | "abstract";
  readonly before: string;
  readonly after: string;
  readonly mode: Exclude<BibCleanerEncodingMode, "preserve">;
}

export interface BibCleanerPipelineResult {
  readonly parsedInputCount: number;
  readonly outputEntryCount: number;
  readonly upgrades: readonly PreprintUpgradeMatch[];
  readonly duplicateMerges: readonly DuplicateMergeGroup[];
  readonly duplicateCollapsedCount: number;
  readonly unmatchedPreprints: readonly BibliographyEntry[];
  readonly journalDiffs: readonly JournalNormalizationDiff[];
  readonly encodingDiffs: readonly TextEncodingDiff[];
  readonly cleanedEntries: readonly BibliographyEntry[];
  readonly cleanedBibtex: string;
  readonly cleanedRis: string;
  readonly reportMarkdown: string;
  readonly preservedPdfCount: number;
  readonly preservedTagCount: number;
  readonly byServer: LibraryUpgradeSummary["byServer"];
}

export interface BibCleanerPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly defaultOutputFormat: BibCleanerOutputFormat;
  readonly suggestedJournalMode?: BibCleanerJournalMode;
  readonly suggestedEncodingMode?: BibCleanerEncodingMode;
  readonly content: string;
}

const PREPRINT_SERVERS: readonly PreprintServer[] = [
  "arXiv",
  "ChemRxiv",
  "bioRxiv",
  "medRxiv",
  "SSRN",
];

function createEmptyServerBreakdown(): Record<
  PreprintServer,
  ServerUpgradeBreakdown
> {
  return {
    arXiv: { total: 0, upgraded: 0, unmatched: 0 },
    ChemRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    bioRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    medRxiv: { total: 0, upgraded: 0, unmatched: 0 },
    SSRN: { total: 0, upgraded: 0, unmatched: 0 },
  };
}

export const BIB_CLEANER_PRESETS: readonly BibCleanerPreset[] = [
  {
    id: "catalysis-mixed-bib",
    label: "催化化学混合库 (ChemRxiv/arXiv 转正 + \\ce{})",
    description:
      "含 ChemRxiv 与 arXiv 预印本及对应 JACS / ACS Catal. 正式刊、Angew. 重复 DOI、\\ce{} 配合物公式与北欧/东欧学者变音符",
    defaultOutputFormat: "bibtex",
    suggestedJournalMode: "iso4",
    suggestedEncodingMode: "unicode",
    content: [
      "@misc{sorensen2024chemrxiv,",
      "  title = {Photocatalytic \\ce{CO2} Reduction over \\ce{[Cu(NH3)4]^2+}-Modified \\ce{Fe2O3} Nanosheets},",
      "  author = {S{\\\"o}rensen, Bj{\\\"o}rn and M{\\\"u}ller, Fran{\\c{c}}ois and {\\AA}ngstr{\\\"o}m, Lars},",
      "  year = {2024},",
      "  journal = {ChemRxiv},",
      "  doi = {10.26434/chemrxiv-2024-co2fe-v2},",
      "  file = {ChemRxiv Preprint:/papers/sorensen_2024_chemrxiv.pdf:PDF},",
      "  keywords = {CO2RR, photocatalysis, priority-read},",
      "  annote = {Initial turnover frequency baseline},",
      "}",
      "",
      "@article{sorensen2025jacs,",
      "  title = {Photocatalytic \\ce{CO2} Reduction over \\ce{[Cu(NH3)4]^2+}-Modified \\ce{Fe2O3} Nanosheets},",
      "  author = {S{\\\"o}rensen, Bj{\\\"o}rn and M{\\\"u}ller, Fran{\\c{c}}ois and {\\AA}ngstr{\\\"o}m, Lars},",
      "  journal = {Journal of the American Chemical Society},",
      "  year = {2025},",
      "  volume = {147},",
      "  number = {12},",
      "  pages = {4120--4129},",
      "  doi = {10.1021/jacs.5c00412},",
      "  keywords = {JACS, single-atom},",
      "}",
      "",
      "@article{lindqvist2025angew_a,",
      "  title = {Asymmetric Hydrogenation with $\\Delta G^{\\ddagger} = 16.2 \\pm 0.4$~kcal/mol Barrier},",
      "  author = {Lindqvist, {\\O}yvind and Kowalski, {\\L}ukasz},",
      "  journal = {Angewandte Chemie International Edition},",
      "  year = {2025},",
      "  volume = {64},",
      "  number = {8},",
      "  pages = {e202501888},",
      "  doi = {10.1002/anie.202501888},",
      "  keywords = {asymmetric-catalysis},",
      "  file = {Published PDF:/library/angew_2025_01888.pdf:PDF},",
      "}",
      "",
      "@article{lindqvist2025angew_dup,",
      "  title = {Asymmetric Hydrogenation with $\\Delta G^{\\ddagger} = 16.2 \\pm 0.4$~kcal/mol Barrier},",
      "  author = {Lindqvist, {\\O}yvind and Kowalski, {\\L}ukasz},",
      "  journal = {Angew. Chem., Int. Ed.},",
      "  year = {2025},",
      "  doi = {https://doi.org/10.1002/anie.202501888},",
      "  keywords = {DFT-benchmark},",
      "}",
      "",
      "@misc{erdos2024arxiv,",
      "  title = {Machine-Learned Microkinetics for \\ce{2 H2 + O2 <=> 2 H2O} on Pt(111)},",
      "  author = {Erd{\\H{o}}s, P{\\'a}l and Dvo{\\v{r}}{\\'a}k, Ji{\\v{r}}{\\'\\i}},",
      "  year = {2024},",
      "  eprint = {2409.12345v2},",
      "  archiveprefix = {arXiv},",
      "  primaryclass = {physics.chem-ph},",
      "  url = {https://arxiv.org/abs/2409.12345v2},",
      "  keywords = {ML-potential},",
      "}",
      "",
      "@article{erdos2025acscatal,",
      "  title = {Machine-Learned Microkinetics for \\ce{2 H2 + O2 <=> 2 H2O} on Pt(111)},",
      "  author = {Erd{\\H{o}}s, P{\\'a}l and Dvo{\\v{r}}{\\'a}k, Ji{\\v{r}}{\\'\\i}},",
      "  journal = {ACS Catalysis},",
      "  year = {2025},",
      "  volume = {15},",
      "  number = {4},",
      "  pages = {1980--1992},",
      "  doi = {10.1021/acscatal.5c00199},",
      "  note = {arXiv:2409.12345},",
      "}",
    ].join("\n"),
  },
  {
    id: "biocatalysis-ris",
    label: "生物催化 RIS 题录 (bioRxiv 转正 + PubMed 刊名展开)",
    description:
      "含 bioRxiv 预印本转正至 Nature Chemical Biology，以及 Unicode 化学式 Fe₂O₃ / ¹³CO₂ 双向转 BibTeX \\ce{}",
    defaultOutputFormat: "ris",
    suggestedJournalMode: "full",
    suggestedEncodingMode: "bibtex-latex",
    content: [
      "TY  - UNPB",
      "ID  - szabo2024biorxiv",
      "TI  - Directed Evolution of Metalloenzymes for ¹³CO₂ Fixation on Fe₂O₃ Biohybrids",
      "AU  - Szabó, Béla",
      "AU  - Peña, Sofía",
      "PY  - 2024",
      "JO  - bioRxiv",
      "DO  - 10.1101/2024.06.15.599102v1",
      "L1  - /library/biorxiv_metalloenzyme_v1.pdf",
      "KW  - directed-evolution",
      "KW  - metalloenzyme",
      "N1  - Screening hit round 4",
      "ER  - ",
      "",
      "TY  - JOUR",
      "ID  - szabo2025natchembiol",
      "TI  - Directed Evolution of Metalloenzymes for ¹³CO₂ Fixation on Fe₂O₃ Biohybrids",
      "AU  - Szabó, Béla",
      "AU  - Peña, Sofía",
      "PY  - 2025",
      "JO  - Nat Chem Biol",
      "VL  - 21",
      "IS  - 3",
      "SP  - 312",
      "EP  - 321",
      "DO  - 10.1038/s41589-025-01822-x",
      "ER  - ",
      "",
      "TY  - JOUR",
      "ID  - klein2025jmedchem",
      "TI  - α-Ketoglutarate Oxygenase Inhibitors with IC₅₀ ≤ 10⁻³ mM & ΔG‡ Tuning",
      "AU  - Klein, Jürgen",
      "PY  - 2025",
      "JO  - J Med Chem",
      "VL  - 68",
      "IS  - 5",
      "SP  - 5410",
      "EP  - 5424",
      "DO  - 10.1021/acs.jmedchem.5c00210",
      "ER  - ",
    ].join("\n"),
  },
  {
    id: "iso4-acronyms-latex",
    label: "刊名缩写与公式基准 (JACS / PNAS / PCCP)",
    description:
      "社区简称 (JACS, PNAS, ChemComm, PCCP) 一键转 ISO-4 或标准全称，并规范化 LaTeX 公式与特殊字符",
    defaultOutputFormat: "bibtex",
    suggestedJournalMode: "iso4",
    suggestedEncodingMode: "unicode",
    content: [
      "@article{ref_jacs_alias,",
      "  title = {Electrochemical \\ce{NH3} Synthesis on \\ce{CuSO4.5H2O}-Derived Single Sites},",
      "  author = {N{\\o}rskov, Jens K. and Chorkendorff, Ib},",
      "  journal = {JACS},",
      "  year = {2025},",
      "  volume = {147},",
      "  pages = {8810--8819},",
      "  doi = {10.1021/jacs.5c01920},",
      "}",
      "",
      "@article{ref_pnas_alias,",
      "  title = {Ultrafast $10^{-3}$~s Spectroscopy of $\\alpha$-\\ce{Fe2O3} Photoanodes},",
      "  author = {Gr{\\\"a}tzel, Michael},",
      "  journal = {PNAS},",
      "  year = {2024},",
      "  volume = {121},",
      "  pages = {e2401122121},",
      "  doi = {10.1073/pnas.2401122121},",
      "}",
      "",
      "@article{ref_pccp_alias,",
      "  title = {Benchmark {DFT} Spin-State Energetics of \\ce{[Fe(CN)6]^3-} in Water},",
      "  author = {Neese, Frank},",
      "  journal = {PCCP},",
      "  year = {2025},",
      "  volume = {27},",
      "  pages = {1420--1435},",
      "  doi = {10.1039/d4cp04112a},",
      "}",
    ].join("\n"),
  },
];

const LIQUID_GLASS_CARD_STYLE: CSSProperties = {
  borderRadius: 14,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background:
    "linear-gradient(180deg, color-mix(in srgb, rgba(255, 255, 255, 0.90) 80%, var(--surface)) 0%, color-mix(in srgb, var(--surface) 92%, var(--system-blue-soft)) 100%)",
  backdropFilter: "blur(18px) saturate(148%)",
  WebkitBackdropFilter: "blur(18px) saturate(148%)",
  boxShadow:
    "0 10px 26px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.65)",
};

const DIFF_ACTION_META: Readonly<
  Record<
    FieldDiffAction,
    { readonly label: string; readonly badgeClass: string }
  >
> = {
  upgraded: {
    label: "已升级",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
  },
  added: {
    label: "新增补全",
    badgeClass: "paper-lookup-badge paper-lookup-badge--doi",
  },
  preserved: {
    label: "无损保留",
    badgeClass: "paper-lookup-badge paper-lookup-badge--source",
  },
  merged: {
    label: "合并汇集",
    badgeClass: "paper-lookup-badge paper-lookup-badge--page",
  },
};

const DEDUP_REASON_LABELS: Readonly<
  Record<DuplicateMergeGroup["reason"], string>
> = {
  "same-doi": "相同 DOI 去重",
  "same-preprint-id": "相同预印本多版本合并",
  "fuzzy-duplicate": "高相似标题+作者去重",
};

const ISO4_SOURCE_LABELS: Readonly<Record<Iso4ResolutionSource, string>> = {
  curated_exact: "ISO-4 / CASSI 权威库精确匹配",
  curated_alias: "社区简称/别名权威解析",
  iso4_single_word: "ISO-4 单词刊名不缩写规则",
  ltwa_rule_engine: "ISSN LTWA 词根规则推导",
};

const ENCODING_FIELD_LABELS: Readonly<
  Record<TextEncodingDiff["field"], string>
> = {
  title: "论文标题",
  authors: "作者署名",
  journal: "期刊刊名",
  booktitle: "会议/文集",
  abstract: "摘要",
};

function sanitizeCiteKeyToken(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "")
    .toLowerCase();
  return cleaned || fallback;
}

/**
 * Converts `/lookup` PublicLookupPaperItem records into a BibTeX string ready
 * for interactive cleaning, deduplication, and ISO-4 / LaTeX normalization.
 */
export function publicLookupPapersToBibtex(
  papers: readonly PublicLookupPaperItem[],
): string {
  const entries: BibliographyEntry[] = papers.map((item, idx) => {
    const firstAuthor = item.authors[0]?.split(/[,\s]+/)[0];
    const authorToken = sanitizeCiteKeyToken(firstAuthor, "paper");
    const yearToken = item.year !== undefined ? String(item.year) : "";
    const id = `${authorToken}${yearToken}_${idx + 1}`;

    return {
      id,
      sourceFormat: "bibtex",
      entryType: item.isPreprint ? "misc" : "article",
      title: item.title,
      authors: [...item.authors],
      ...(item.year !== undefined ? { year: item.year } : {}),
      ...(item.journal ? { journal: item.journal } : {}),
      ...(item.issn ? { issn: item.issn } : {}),
      ...(item.volume ? { volume: item.volume } : {}),
      ...(item.issue ? { number: item.issue } : {}),
      ...(item.pages ? { pages: item.pages } : {}),
      ...(item.doi ? { doi: item.doi } : {}),
      ...(item.pmid ? { pmid: item.pmid } : {}),
      ...(item.pmcid ? { pmcid: item.pmcid } : {}),
      ...(item.arxivId
        ? { eprint: item.arxivId, archivePrefix: "arXiv" }
        : {}),
      ...((item.url ?? item.openAccessPdfUrl)
        ? { url: item.url ?? item.openAccessPdfUrl }
        : {}),
      ...(item.abstract ? { abstract: item.abstract } : {}),
      pdfPaths: item.localPdfPath ? [item.localPdfPath] : [],
      tags: [],
      notes: [],
    };
  });

  return formatBibtex(entries);
}

function collectUniqueCount(
  entries: readonly BibliographyEntry[],
  pick: (entry: BibliographyEntry) => readonly string[],
  caseInsensitive: boolean,
): number {
  const seen = new Set<string>();
  for (const entry of entries) {
    for (const val of pick(entry)) {
      const trimmed = val.trim();
      if (!trimmed) continue;
      seen.add(caseInsensitive ? trimmed.toLowerCase() : trimmed);
    }
  }
  return seen.size;
}

function normalizeTextValue(
  value: string,
  mode: Exclude<BibCleanerEncodingMode, "preserve">,
  options: {
    readonly convertChemicalFormulas: boolean;
    readonly protectAcronyms: boolean;
  },
): string {
  const unicodeClean = latexToUnicodeAcademic(value, {
    stripProtectiveBraces: true,
    stripFormattingCommands: true,
    convertTypography: true,
  });
  if (mode === "unicode") {
    return unicodeClean;
  }
  return unicodeToBibtexLatex(unicodeClean, {
    diacriticStyle: "bibtex-braced",
    convertChemicalFormulas: options.convertChemicalFormulas,
    escapeSpecialChars: true,
    protectAcronyms: options.protectAcronyms,
  });
}

function runUpgradeWithoutSameTierDedup(
  rawEntries: readonly BibliographyEntry[],
  citeKeyStrategy: NonNullable<MergeOptions["citeKeyStrategy"]>,
): {
  entries: BibliographyEntry[];
  upgrades: PreprintUpgradeMatch[];
  unmatchedPreprints: BibliographyEntry[];
  byServer: Record<PreprintServer, ServerUpgradeBreakdown>;
} {
  const preprintIndices: number[] = [];
  const journalIndices: number[] = [];
  const otherIndices: number[] = [];

  rawEntries.forEach((entry, idx) => {
    const det = detectPreprintInfo(entry);
    if (det.classification === "preprint") {
      preprintIndices.push(idx);
    } else if (det.classification === "journal") {
      journalIndices.push(idx);
    } else {
      otherIndices.push(idx);
    }
  });

  interface PairCandidate {
    preRawIdx: number;
    jourRawIdx: number;
    match: PreprintUpgradeMatch;
  }

  const candidates: PairCandidate[] = [];
  for (const preIdx of preprintIndices) {
    const preEntry = rawEntries[preIdx]!;
    for (const jourIdx of journalIndices) {
      const jourEntry = rawEntries[jourIdx]!;
      const pairReport = deduplicateAndUpgradeLibrary([preEntry, jourEntry], {
        citeKeyStrategy,
      });
      if (pairReport.upgrades.length === 1) {
        candidates.push({
          preRawIdx: preIdx,
          jourRawIdx: jourIdx,
          match: pairReport.upgrades[0]!,
        });
      }
    }
  }

  candidates.sort((a, b) => {
    const aExp = a.match.matchMethod === "explicit-preprint-id" ? 1 : 0;
    const bExp = b.match.matchMethod === "explicit-preprint-id" ? 1 : 0;
    if (bExp !== aExp) return bExp - aExp;
    if (b.match.confidenceScore !== a.match.confidenceScore) {
      return b.match.confidenceScore - a.match.confidenceScore;
    }
    return b.match.titleSimilarity - a.match.titleSimilarity;
  });

  const usedPre = new Set<number>();
  const usedJour = new Set<number>();
  const upgrades: PreprintUpgradeMatch[] = [];

  for (const cand of candidates) {
    if (usedPre.has(cand.preRawIdx) || usedJour.has(cand.jourRawIdx)) continue;
    usedPre.add(cand.preRawIdx);
    usedJour.add(cand.jourRawIdx);
    upgrades.push(cand.match);
  }

  const unmatchedPreprints = preprintIndices
    .filter((idx) => !usedPre.has(idx))
    .map((idx) => rawEntries[idx]!);
  const unmatchedJournals = journalIndices
    .filter((idx) => !usedJour.has(idx))
    .map((idx) => rawEntries[idx]!);
  const others = otherIndices.map((idx) => rawEntries[idx]!);

  const byServer = createEmptyServerBreakdown();
  for (const upg of upgrades) {
    byServer[upg.preprintServer].total += 1;
    byServer[upg.preprintServer].upgraded += 1;
  }
  for (const unm of unmatchedPreprints) {
    const srv = unm.preprintServer ?? detectPreprintInfo(unm).server ?? "arXiv";
    byServer[srv].total += 1;
    byServer[srv].unmatched += 1;
  }

  return {
    entries: [
      ...upgrades.map((u) => u.mergedEntry),
      ...unmatchedJournals,
      ...others,
      ...unmatchedPreprints,
    ],
    upgrades,
    unmatchedPreprints,
    byServer,
  };
}

/**
 * Executes the full deterministic `.bib` / `.ris` cleaning pipeline:
 * 1. Parses BibTeX, RIS, or mixed entries.
 * 2. Applies preprint-to-journal upgrading (`arXiv`, `ChemRxiv`, `bioRxiv`, `medRxiv`, `SSRN`) and lossless deduplication.
 * 3. Canonicalizes journal titles to ISO-4 abbreviations, periodless NLM ISO-4, or full titles.
 * 4. Converts LaTeX diacritics / `\ce{}` chemical formulas / inline math <-> NFC Unicode.
 * 5. Emits lossless `.bib`, `.ris`, structured diff badges, and a Markdown summary report.
 */
export function runBibCleanerPipeline(
  rawInput: string,
  options: BibCleanerOptions = {},
): BibCleanerPipelineResult {
  const upgradePreprints = options.upgradePreprints ?? true;
  const deduplicateEntries = options.deduplicateEntries ?? true;
  const citeKeyStrategy = options.citeKeyStrategy ?? "prefer-journal";
  const journalMode = options.journalMode ?? "iso4";
  const encodingMode = options.encodingMode ?? "unicode";
  const protectAcronyms = options.protectAcronyms ?? true;

  const rawEntries = parseBibliography(rawInput);
  if (rawEntries.length === 0) {
    return {
      parsedInputCount: 0,
      outputEntryCount: 0,
      upgrades: [],
      duplicateMerges: [],
      duplicateCollapsedCount: 0,
      unmatchedPreprints: [],
      journalDiffs: [],
      encodingDiffs: [],
      cleanedEntries: [],
      cleanedBibtex: "",
      cleanedRis: "",
      reportMarkdown: "# 题录智能清洗与规范化报告\n\n尚未检测到有效 `.bib` 或 `.ris` 题录。",
      preservedPdfCount: 0,
      preservedTagCount: 0,
      byServer: createEmptyServerBreakdown(),
    };
  }

  let stageEntries: BibliographyEntry[];
  let upgrades: PreprintUpgradeMatch[] = [];
  let duplicateMerges: DuplicateMergeGroup[] = [];
  let unmatchedPreprints: BibliographyEntry[] = [];
  let byServer = createEmptyServerBreakdown();
  let baseMarkdown = "";

  if (upgradePreprints && deduplicateEntries) {
    const report = deduplicateAndUpgradeLibrary(rawEntries, {
      citeKeyStrategy,
    });
    stageEntries = [...report.finalLibrary.entries];
    upgrades = [...report.upgrades];
    duplicateMerges = [...report.duplicateMerges];
    unmatchedPreprints = [...report.unmatchedPreprints];
    byServer = report.summary.byServer;
    baseMarkdown = report.reportMarkdown;
  } else if (!upgradePreprints && deduplicateEntries) {
    const rawPreprints: BibliographyEntry[] = [];
    const rawNonPreprints: BibliographyEntry[] = [];
    for (const entry of rawEntries) {
      if (detectPreprintInfo(entry).classification === "preprint") {
        rawPreprints.push(entry);
      } else {
        rawNonPreprints.push(entry);
      }
    }
    const preReport = deduplicateAndUpgradeLibrary(rawPreprints, {
      citeKeyStrategy,
    });
    const nonPreReport = deduplicateAndUpgradeLibrary(rawNonPreprints, {
      citeKeyStrategy,
    });
    duplicateMerges = [
      ...nonPreReport.duplicateMerges,
      ...preReport.duplicateMerges,
    ];
    unmatchedPreprints = [...preReport.unmatchedPreprints];
    stageEntries = [
      ...nonPreReport.standaloneEntries,
      ...preReport.unmatchedPreprints,
    ];
    byServer = preReport.summary.byServer;
  } else if (upgradePreprints && !deduplicateEntries) {
    const pairResult = runUpgradeWithoutSameTierDedup(
      rawEntries,
      citeKeyStrategy,
    );
    stageEntries = pairResult.entries;
    upgrades = pairResult.upgrades;
    unmatchedPreprints = pairResult.unmatchedPreprints;
    byServer = pairResult.byServer;
  } else {
    stageEntries = rawEntries.map((entry) => ({
      ...entry,
      authors: [...entry.authors],
      pdfPaths: [...entry.pdfPaths],
      tags: [...entry.tags],
      notes: [...entry.notes],
    }));
    for (const entry of stageEntries) {
      const det = detectPreprintInfo(entry);
      if (det.classification === "preprint") {
        unmatchedPreprints.push(entry);
        const srv = entry.preprintServer ?? det.server ?? "arXiv";
        byServer[srv].total += 1;
        byServer[srv].unmatched += 1;
      }
    }
  }

  const journalDiffs: JournalNormalizationDiff[] = [];
  const encodingDiffs: TextEncodingDiff[] = [];

  const cleanedEntries: BibliographyEntry[] = stageEntries.map((orig) => {
    const entry: BibliographyEntry = {
      ...orig,
      authors: [...orig.authors],
      pdfPaths: [...orig.pdfPaths],
      tags: [...orig.tags],
      notes: [...orig.notes],
      ...(orig.attachments
        ? { attachments: orig.attachments.map((a) => ({ ...a })) }
        : {}),
      ...(orig.citeKeyAliases
        ? { citeKeyAliases: [...orig.citeKeyAliases] }
        : {}),
      ...(orig.secondaryUrls
        ? { secondaryUrls: [...orig.secondaryUrls] }
        : {}),
      ...(orig.extraFields ? { extraFields: { ...orig.extraFields } } : {}),
      ...(orig.extraRisTags
        ? { extraRisTags: orig.extraRisTags.map((t) => ({ ...t })) }
        : {}),
    };

    const det = detectPreprintInfo(entry);
    if (
      journalMode !== "preserve" &&
      entry.journal &&
      entry.journal.trim().length > 0 &&
      det.classification !== "preprint"
    ) {
      const beforeRawJournal = entry.journal.trim();
      const plainJournal = latexToUnicodeAcademic(beforeRawJournal).trim();
      const stripPeriods = journalMode === "iso4-periodless";
      const canonical = canonicalizeJournalTitle(plainJournal, {
        stripPeriods,
      });

      let targetJournal: string;
      if (journalMode === "full") {
        targetJournal = canonical.isCurated
          ? canonical.canonicalFullTitle
          : expandJournalTitle(plainJournal, { allowHeuristicFallback: true });
      } else {
        targetJournal = abbreviateJournalIso4(plainJournal, { stripPeriods });
      }

      if (targetJournal && targetJournal !== beforeRawJournal) {
        journalDiffs.push({
          entryId: entry.id,
          before: beforeRawJournal,
          after: targetJournal,
          isCurated: canonical.isCurated,
          source: canonical.source,
          ...(canonical.domain ? { domain: canonical.domain } : {}),
          ...(canonical.publisher ? { publisher: canonical.publisher } : {}),
        });
        entry.journal = targetJournal;
      }
    }

    if (encodingMode !== "preserve") {
      if (entry.title) {
        const nextTitle = normalizeTextValue(entry.title, encodingMode, {
          convertChemicalFormulas: true,
          protectAcronyms,
        });
        if (nextTitle !== entry.title) {
          encodingDiffs.push({
            entryId: entry.id,
            field: "title",
            before: entry.title,
            after: nextTitle,
            mode: encodingMode,
          });
          entry.title = nextTitle;
        }
      }

      if (entry.authors.length > 0) {
        const beforeAuthorsJoined = entry.authors.join(" and ");
        const nextAuthors = entry.authors.map((author) =>
          normalizeTextValue(author, encodingMode, {
            convertChemicalFormulas: false,
            protectAcronyms: false,
          }),
        );
        const afterAuthorsJoined = nextAuthors.join(" and ");
        if (afterAuthorsJoined !== beforeAuthorsJoined) {
          encodingDiffs.push({
            entryId: entry.id,
            field: "authors",
            before: beforeAuthorsJoined,
            after: afterAuthorsJoined,
            mode: encodingMode,
          });
          entry.authors = nextAuthors;
        }
      }

      if (entry.journal) {
        const nextJournal = normalizeTextValue(entry.journal, encodingMode, {
          convertChemicalFormulas: false,
          protectAcronyms: false,
        });
        if (nextJournal !== entry.journal) {
          encodingDiffs.push({
            entryId: entry.id,
            field: "journal",
            before: entry.journal,
            after: nextJournal,
            mode: encodingMode,
          });
          entry.journal = nextJournal;
        }
      }

      if (entry.booktitle) {
        const nextBooktitle = normalizeTextValue(
          entry.booktitle,
          encodingMode,
          {
            convertChemicalFormulas: false,
            protectAcronyms: false,
          },
        );
        if (nextBooktitle !== entry.booktitle) {
          encodingDiffs.push({
            entryId: entry.id,
            field: "booktitle",
            before: entry.booktitle,
            after: nextBooktitle,
            mode: encodingMode,
          });
          entry.booktitle = nextBooktitle;
        }
      }

      if (entry.abstract) {
        const nextAbstract = normalizeTextValue(entry.abstract, encodingMode, {
          convertChemicalFormulas: true,
          protectAcronyms: false,
        });
        if (nextAbstract !== entry.abstract) {
          encodingDiffs.push({
            entryId: entry.id,
            field: "abstract",
            before: entry.abstract,
            after: nextAbstract,
            mode: encodingMode,
          });
          entry.abstract = nextAbstract;
        }
      }

      if (entry.publisher) {
        entry.publisher = normalizeTextValue(entry.publisher, encodingMode, {
          convertChemicalFormulas: false,
          protectAcronyms: false,
        });
      }

      if (entry.notes.length > 0) {
        entry.notes = entry.notes.map((note) =>
          normalizeTextValue(note, encodingMode, {
            convertChemicalFormulas: true,
            protectAcronyms: false,
          }),
        );
      }
    }

    return entry;
  });

  const duplicateCollapsedCount = duplicateMerges.reduce(
    (acc, grp) => acc + grp.mergedIds.length,
    0,
  );
  const preservedPdfCount = collectUniqueCount(
    cleanedEntries,
    (e) => e.pdfPaths,
    false,
  );
  const preservedTagCount = collectUniqueCount(
    cleanedEntries,
    (e) => e.tags,
    true,
  );

  const cleanedBibtex = formatBibtex(cleanedEntries);
  const cleanedRis = formatRis(cleanedEntries);

  const extraReportLines: string[] = [];
  if (!baseMarkdown) {
    extraReportLines.push(
      "# Reference Library Cleaning & Normalization Report",
      "",
      "## Summary",
      `- **Input Entries**: ${rawEntries.length}`,
      `- **Final Output Entries**: ${cleanedEntries.length}`,
      `- **Preprints Upgraded**: ${upgrades.length}`,
      `- **Duplicates Collapsed**: ${duplicateCollapsedCount}`,
    );
  }
  if (journalDiffs.length > 0) {
    extraReportLines.push("", "## Journal ISO-4 / Title Normalizations");
    for (const jd of journalDiffs) {
      extraReportLines.push(
        `- **\`${jd.entryId}\`**: \`${jd.before}\` -> \`${jd.after}\` (${jd.source})`,
      );
    }
  }
  if (encodingDiffs.length > 0) {
    extraReportLines.push(
      "",
      "## LaTeX / mhchem / Unicode Text Normalizations",
    );
    for (const ed of encodingDiffs) {
      extraReportLines.push(
        `- **\`${ed.entryId}\` (${ed.field}, ${ed.mode})**: \`${ed.before}\` -> \`${ed.after}\``,
      );
    }
  }

  const reportMarkdown = [baseMarkdown, extraReportLines.join("\n")]
    .filter(Boolean)
    .join("\n");

  return {
    parsedInputCount: rawEntries.length,
    outputEntryCount: cleanedEntries.length,
    upgrades,
    duplicateMerges,
    duplicateCollapsedCount,
    unmatchedPreprints,
    journalDiffs,
    encodingDiffs,
    cleanedEntries,
    cleanedBibtex,
    cleanedRis,
    reportMarkdown,
    preservedPdfCount,
    preservedTagCount,
    byServer,
  };
}

/**
 * Builds a pure blue-and-white Liquid Glass 4-stage visual pipeline SVG string
 * containing strictly numeric KPI counters (safe for `<img src="data:image/svg+xml;charset=utf-8,...">`).
 */
export function buildBibCleanerFlowSvg(
  result: BibCleanerPipelineResult,
): string {
  const stages = [
    {
      x: 10,
      title: "1 · 原始题录解析",
      metric: `${result.parsedInputCount} 条 (.bib / .ris)`,
      accent: "#2563eb",
      bg: "#eff6ff",
      border: "#bfdbfe",
    },
    {
      x: 192,
      title: "2 · 预印本转正与去重",
      metric: `转正 ${result.upgrades.length} · 合并 ${result.duplicateCollapsedCount}`,
      accent: result.upgrades.length > 0 ? "#15803d" : "#1d4ed8",
      bg: result.upgrades.length > 0 ? "#f0fdf4" : "#eff6ff",
      border: result.upgrades.length > 0 ? "#bbf7d0" : "#bfdbfe",
    },
    {
      x: 374,
      title: "3 · ISO-4 刊名规范",
      metric: `修订 ${result.journalDiffs.length} 条刊名`,
      accent: "#1d4ed8",
      bg: "#eff6ff",
      border: "#bfdbfe",
    },
    {
      x: 556,
      title: "4 · LaTeX ⇄ Unicode",
      metric: `转换 ${result.encodingDiffs.length} 处 → 洁净 ${result.outputEntryCount} 条`,
      accent: "#0f766e",
      bg: "#f0fdfa",
      border: "#99f6e4",
    },
  ];

  const boxes = stages
    .map(
      (st, idx) =>
        `<g>` +
        `<rect x="${st.x}" y="8" width="166" height="48" rx="10" fill="${st.bg}" stroke="${st.border}" stroke-width="1.2" />` +
        `<text x="${st.x + 12}" y="26" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="11" font-weight="600" fill="#334155">${st.title}</text>` +
        `<text x="${st.x + 12}" y="44" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" font-size="11.5" font-weight="700" fill="${st.accent}">${st.metric}</text>` +
        (idx < stages.length - 1
          ? `<path d="M ${st.x + 170} 32 L ${st.x + 186} 32 M ${st.x + 182} 28 L ${st.x + 187} 32 L ${st.x + 182} 36" stroke="#64748b" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round" />`
          : "") +
        `</g>`,
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="732" height="64" viewBox="0 0 732 64">${boxes}</svg>`;
}

function scrubBibliographyPreviewText(
  formattedText: string,
  entries: readonly BibliographyEntry[],
  enabled: boolean,
): string {
  if (!enabled || !formattedText) return formattedText;
  let output = formattedText;
  for (const entry of entries) {
    for (const rawPath of entry.pdfPaths) {
      if (!rawPath) continue;
      const safePath = anonymizePath(rawPath, { enabled: true });
      if (safePath !== rawPath) {
        output = output.split(rawPath).join(safePath);
        const escapedBibPath = rawPath
          .replace(/\\/g, "\\\\")
          .replace(/:/g, "\\:")
          .replace(/;/g, "\\;");
        const escapedSafePath = safePath
          .replace(/\\/g, "\\\\")
          .replace(/:/g, "\\:")
          .replace(/;/g, "\\;");
        if (escapedBibPath !== rawPath) {
          output = output.split(escapedBibPath).join(escapedSafePath);
        }
      }
    }
  }
  output = output
    .replace(
      /[A-Za-z]\\?:(?:\\\\|[\\/])Users(?:\\\\|[\\/])[^\\/:;\s}]+/gi,
      "<USER_HOME>",
    )
    .replace(/\/(?:Users|home)\/[^/:;\s}]+/g, "<USER_HOME>");
  return anonymizeText(output, { enabled: true });
}

export interface LookupBibCleanerCardProps {
  readonly initialInput?: string;
  readonly defaultExpanded?: boolean;
  readonly defaultJournalMode?: BibCleanerJournalMode;
  readonly defaultEncodingMode?: BibCleanerEncodingMode;
  readonly defaultOutputFormat?: BibCleanerOutputFormat;
  readonly defaultUpgradePreprints?: boolean;
  readonly defaultDeduplicateEntries?: boolean;
  readonly defaultCiteKeyStrategy?: NonNullable<
    MergeOptions["citeKeyStrategy"]
  >;
  readonly lookupPapers?: readonly PublicLookupPaperItem[];
  readonly onCleanedResult?: (result: BibCleanerPipelineResult) => void;
  readonly onFeedback?: (message: string) => void;
}

export function LookupBibCleanerCard({
  initialInput,
  defaultExpanded = true,
  defaultJournalMode = "iso4",
  defaultEncodingMode = "unicode",
  defaultOutputFormat = "bibtex",
  defaultUpgradePreprints = true,
  defaultDeduplicateEntries = true,
  defaultCiteKeyStrategy = "prefer-journal",
  lookupPapers,
  onCleanedResult,
  onFeedback,
}: LookupBibCleanerCardProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );

  const scrub = useCallback(
    (value: string) => (blindReview.enabled ? anonymizeText(value) : value),
    [blindReview.enabled],
  );

  const scrubFieldDiffValue = useCallback(
    (field: string, value: string | undefined): string => {
      if (!value) return "（无）";
      if (!blindReview.enabled) return value;
      if (field === "pdfPaths") {
        return value
          .split(";")
          .map((seg) => anonymizePath(seg.trim()))
          .join("; ");
      }
      return anonymizeText(value);
    },
    [blindReview.enabled],
  );

  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [rawInput, setRawInput] = useState<string>(() =>
    initialInput !== undefined ? initialInput : BIB_CLEANER_PRESETS[0]!.content,
  );
  const [upgradePreprints, setUpgradePreprints] = useState<boolean>(
    defaultUpgradePreprints,
  );
  const [deduplicateEntries, setDeduplicateEntries] = useState<boolean>(
    defaultDeduplicateEntries,
  );
  const [citeKeyStrategy, setCiteKeyStrategy] = useState<
    NonNullable<MergeOptions["citeKeyStrategy"]>
  >(defaultCiteKeyStrategy);
  const [journalMode, setJournalMode] =
    useState<BibCleanerJournalMode>(defaultJournalMode);
  const [encodingMode, setEncodingMode] =
    useState<BibCleanerEncodingMode>(defaultEncodingMode);
  const [protectAcronyms, setProtectAcronyms] = useState<boolean>(true);
  const [outputFormat, setOutputFormat] =
    useState<BibCleanerOutputFormat>(defaultOutputFormat);
  const [activeDiffTab, setActiveDiffTab] = useState<BibCleanerDiffTab>("all");
  const [localNotice, setLocalNotice] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback(
    (msg: string) => {
      setLocalNotice(msg);
      onFeedback?.(msg);
    },
    [onFeedback],
  );

  const pipeline = useMemo<BibCleanerPipelineResult>(
    () =>
      runBibCleanerPipeline(rawInput, {
        upgradePreprints,
        deduplicateEntries,
        citeKeyStrategy,
        journalMode,
        encodingMode,
        protectAcronyms,
      }),
    [
      citeKeyStrategy,
      deduplicateEntries,
      encodingMode,
      journalMode,
      protectAcronyms,
      rawInput,
      upgradePreprints,
    ],
  );

  const flowSvgDataUri = useMemo(() => {
    const svgString = buildBibCleanerFlowSvg(pipeline);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  }, [pipeline]);

  const activeOutputText =
    outputFormat === "bibtex" ? pipeline.cleanedBibtex : pipeline.cleanedRis;

  const scrubbedRawInput = useMemo(
    () =>
      scrubBibliographyPreviewText(
        rawInput,
        pipeline.cleanedEntries,
        blindReview.enabled,
      ),
    [blindReview.enabled, pipeline.cleanedEntries, rawInput],
  );

  const scrubbedOutputPreview = useMemo(
    () =>
      scrubBibliographyPreviewText(
        activeOutputText,
        pipeline.cleanedEntries,
        blindReview.enabled,
      ),
    [activeOutputText, blindReview.enabled, pipeline.cleanedEntries],
  );

  const handleLoadPreset = useCallback(
    (preset: BibCleanerPreset) => {
      setRawInput(preset.content);
      setOutputFormat(preset.defaultOutputFormat);
      if (preset.suggestedJournalMode) {
        setJournalMode(preset.suggestedJournalMode);
      }
      if (preset.suggestedEncodingMode) {
        setEncodingMode(preset.suggestedEncodingMode);
      }
      setExpanded(true);
      notify(`已载入示例题录「${preset.label}」。`);
    },
    [notify],
  );

  const handleLoadLookupPapers = useCallback(() => {
    if (!lookupPapers || lookupPapers.length === 0) return;
    const bib = publicLookupPapersToBibtex(lookupPapers);
    setRawInput(bib);
    setOutputFormat("bibtex");
    setExpanded(true);
    notify(`已从当前论文查阅列表导入 ${lookupPapers.length} 篇题录。`);
  }, [lookupPapers, notify]);

  const handleFilePicked = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const content = await file.text();
        setRawInput(content);
        if (/\.ris$/i.test(file.name) || /^TY\s+-\s+/m.test(content)) {
          setOutputFormat("ris");
        } else {
          setOutputFormat("bibtex");
        }
        setExpanded(true);
        notify(`已读取本地题录文件《${scrub(file.name)}》。`);
      } catch {
        notify("读取题录文件失败，请确认文件为 UTF-8 编码文本。");
      }
    },
    [notify, scrub],
  );

  const handleCopyCleaned = useCallback(async () => {
    if (!activeOutputText) return;
    const payloadToCopy = blindReview.enabled
      ? scrubbedOutputPreview
      : activeOutputText;
    try {
      await navigator.clipboard?.writeText(payloadToCopy);
      onCleanedResult?.(pipeline);
      notify(
        `已复制清洗后的 ${pipeline.outputEntryCount} 条标准 ${outputFormat === "bibtex" ? "BibTeX (.bib)" : "RIS (.ris)"} 题录。`,
      );
    } catch {
      notify("剪贴板写入受限，请直接点击右侧下载按钮保存题录文件。");
    }
  }, [
    activeOutputText,
    blindReview.enabled,
    notify,
    onCleanedResult,
    outputFormat,
    pipeline,
    scrubbedOutputPreview,
  ]);

  const handleDownloadCleaned = useCallback(() => {
    if (!activeOutputText) return;
    const payload = blindReview.enabled
      ? scrubbedOutputPreview
      : activeOutputText;
    const ext = outputFormat === "bibtex" ? "bib" : "ris";
    const mime =
      outputFormat === "bibtex"
        ? "application/x-bibtex;charset=utf-8"
        : "application/x-research-info-systems;charset=utf-8";
    downloadText(`cleaned-references.${ext}`, payload, mime);
    onCleanedResult?.(pipeline);
    notify(`已下载洁净题录文件 cleaned-references.${ext}。`);
  }, [
    activeOutputText,
    blindReview.enabled,
    notify,
    onCleanedResult,
    outputFormat,
    pipeline,
    scrubbedOutputPreview,
  ]);

  const handleDownloadReport = useCallback(() => {
    if (!pipeline.reportMarkdown) return;
    const reportPayload = blindReview.enabled
      ? scrub(pipeline.reportMarkdown)
      : pipeline.reportMarkdown;
    downloadText(
      "题录去重与预印本转正报告.md",
      reportPayload,
      "text/markdown;charset=utf-8",
    );
    notify("已导出《题录去重与预印本转正报告.md》。");
  }, [blindReview.enabled, notify, pipeline.reportMarkdown, scrub]);

  const activeServers = PREPRINT_SERVERS.filter(
    (srv) => pipeline.byServer[srv].total > 0,
  );

  const totalDiffCount =
    pipeline.upgrades.length +
    pipeline.duplicateMerges.length +
    pipeline.journalDiffs.length +
    pipeline.encodingDiffs.length;

  return (
    <section
      className="paper-lookup-glass-panel"
      style={LIQUID_GLASS_CARD_STYLE}
      data-testid="lookup-bib-cleaner-card"
      aria-label="题录智能清洗、预印本转正与 ISO-4 / LaTeX 规范化工作台"
    >
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon name="library" size={16} />
          <strong>
            题录智能清洗、预印本转正与 ISO-4 / LaTeX 规范化 (.bib / .ris)
          </strong>
          <span
            className="paper-lookup-badge paper-lookup-badge--source"
            data-testid="lookup-bib-cleaner-count-badge"
          >
            输入 {pipeline.parsedInputCount} → 洁净 {pipeline.outputEntryCount}{" "}
            条
          </span>
          {pipeline.upgrades.length > 0 && (
            <span
              className="paper-lookup-badge paper-lookup-badge--oa"
              data-testid="lookup-bib-cleaner-upgrade-badge"
            >
              预印本转正 {pipeline.upgrades.length} 篇
            </span>
          )}
          {pipeline.duplicateCollapsedCount > 0 && (
            <span
              className="paper-lookup-badge paper-lookup-badge--doi"
              data-testid="lookup-bib-cleaner-dedup-badge"
            >
              去重合并 {pipeline.duplicateCollapsedCount} 条
            </span>
          )}
          {pipeline.journalDiffs.length + pipeline.encodingDiffs.length > 0 && (
            <span
              className="paper-lookup-badge paper-lookup-badge--page"
              data-testid="lookup-bib-cleaner-norm-badge"
            >
              刊名/编码规范{" "}
              {pipeline.journalDiffs.length + pipeline.encodingDiffs.length} 处
            </span>
          )}
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            className="paper-lookup-action-btn"
            data-testid="lookup-bib-cleaner-collapse-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <Icon name="chevron" size={12} />
            <span>{expanded ? "收起题录清洗器" : "展开题录清洗器"}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {/* Sample Presets & File Loader Toolbar */}
          <div
            className="paper-lookup-chips-row"
            aria-label="题录示例预设与文件导入栏"
          >
            <span className="paper-lookup-chip-label">一键示例题录：</span>
            {BIB_CLEANER_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="paper-lookup-query-chip"
                data-testid={`lookup-bib-cleaner-preset-${preset.id}`}
                title={preset.description}
                onClick={() => handleLoadPreset(preset)}
              >
                <Icon name="spark" size={11} />
                <span>{preset.label}</span>
              </button>
            ))}

            {lookupPapers && lookupPapers.length > 0 && (
              <button
                type="button"
                className="paper-lookup-query-chip"
                data-testid="lookup-bib-cleaner-load-lookup"
                onClick={handleLoadLookupPapers}
              >
                <Icon name="book" size={11} />
                <span>载入当前查阅引文 ({lookupPapers.length})</span>
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".bib,.ris,.txt,text/plain"
              style={{ display: "none" }}
              aria-label="上传本地 .bib 或 .ris 题录文件"
              onChange={(e) => {
                void handleFilePicked(e);
              }}
            />
            <button
              type="button"
              className="paper-lookup-action-btn"
              data-testid="lookup-bib-cleaner-upload-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <Icon name="import" size={12} />
              <span>导入 .bib / .ris 文件</span>
            </button>

            {rawInput.trim().length > 0 && (
              <button
                type="button"
                className="paper-lookup-action-btn"
                data-testid="lookup-bib-cleaner-clear-btn"
                onClick={() => {
                  setRawInput("");
                  notify("已清空题录输入区。");
                }}
              >
                <Icon name="close" size={11} />
                <span>清空</span>
              </button>
            )}
          </div>

          {/* Interactive Cleaning Rule Toggles */}
          <div
            className="paper-lookup-trace-step"
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
            aria-label="题录清洗规则配置栏"
          >
            <div className="paper-lookup-scope-row">
              <label className="paper-lookup-checkbox">
                <input
                  type="checkbox"
                  data-testid="lookup-bib-cleaner-toggle-upgrade"
                  checked={upgradePreprints}
                  onChange={(e) => setUpgradePreprints(e.target.checked)}
                />
                <span>
                  预印本自动转正 (arXiv / ChemRxiv / bioRxiv → 正式期刊)
                </span>
              </label>

              <label className="paper-lookup-checkbox">
                <input
                  type="checkbox"
                  data-testid="lookup-bib-cleaner-toggle-dedup"
                  checked={deduplicateEntries}
                  onChange={(e) => setDeduplicateEntries(e.target.checked)}
                />
                <span>DOI 与高相似题录去重合并（无损保留 PDF/标签）</span>
              </label>

              <label className="paper-lookup-field">
                <span>CiteKey 合并策略</span>
                <select
                  className="paper-lookup-select"
                  aria-label="预印本转正 CiteKey 策略"
                  data-testid="lookup-bib-cleaner-select-citekey"
                  value={citeKeyStrategy}
                  onChange={(e) =>
                    setCiteKeyStrategy(
                      e.target.value as NonNullable<
                        MergeOptions["citeKeyStrategy"]
                      >,
                    )
                  }
                >
                  <option value="prefer-journal">
                    采用正式期刊 CiteKey（旧键写入 ids 别名）
                  </option>
                  <option value="preserve-preprint">
                    保留原稿预印本 CiteKey（零断链兼容 LaTeX 手稿）
                  </option>
                </select>
              </label>
            </div>

            <div className="paper-lookup-scope-row">
              <label className="paper-lookup-field">
                <span>期刊刊名规范</span>
                <select
                  className="paper-lookup-select"
                  aria-label="期刊刊名 ISO-4 缩写或全称模式"
                  data-testid="lookup-bib-cleaner-select-journal"
                  value={journalMode}
                  onChange={(e) =>
                    setJournalMode(e.target.value as BibCleanerJournalMode)
                  }
                >
                  <option value="iso4">
                    ISO-4 标准缩写（J. Am. Chem. Soc.）
                  </option>
                  <option value="iso4-periodless">
                    NLM / PubMed 无句点缩写（J Am Chem Soc）
                  </option>
                  <option value="full">
                    展开为权威期刊全称（Journal of the American Chemical Society）
                  </option>
                  <option value="preserve">保持原刊名不变</option>
                </select>
              </label>

              <label className="paper-lookup-field">
                <span>字符与化学式编码</span>
                <select
                  className="paper-lookup-select"
                  aria-label="LaTeX 变音符与化学式双向转换模式"
                  data-testid="lookup-bib-cleaner-select-encoding"
                  value={encodingMode}
                  onChange={(e) =>
                    setEncodingMode(e.target.value as BibCleanerEncodingMode)
                  }
                >
                  <option value="unicode">
                    转为洁净 Unicode（{`{\\"o}`}→ö · {`\\ce{Fe2O3}`}→Fe₂O₃）
                  </option>
                  <option value="bibtex-latex">
                    转为 BibTeX LaTeX + \ce{"{}"}（ö→{`{\\"o}`} · Fe₂O₃→
                    {`\\ce{Fe2O3}`}）
                  </option>
                  <option value="preserve">保持原字符编码不变</option>
                </select>
              </label>

              {encodingMode === "bibtex-latex" && (
                <label className="paper-lookup-checkbox">
                  <input
                    type="checkbox"
                    data-testid="lookup-bib-cleaner-toggle-acronyms"
                    checked={protectAcronyms}
                    onChange={(e) => setProtectAcronyms(e.target.checked)}
                  />
                  <span>保护科学缩写大小写 ({`{DFT}, {NMR}, {pH}`})</span>
                </label>
              )}
            </div>
          </div>

          {localNotice && (
            <div
              style={{
                fontSize: 12,
                color: "var(--system-blue-strong)",
                fontWeight: 560,
              }}
              role="status"
            >
              {localNotice}
            </div>
          )}

          {/* 4-Stage Visual Pipeline Strip (Safe Data-URI SVG Image) & Provenance KPIs */}
          <div
            className="paper-lookup-trace-step"
            style={{ display: "flex", flexDirection: "column", gap: 8 }}
          >
            <img
              data-testid="lookup-bib-cleaner-flow-img"
              alt={`题录清洗四阶流水线：输入 ${pipeline.parsedInputCount} 条，预印本转正 ${pipeline.upgrades.length} 篇，合并重复 ${pipeline.duplicateCollapsedCount} 条，输出洁净题录 ${pipeline.outputEntryCount} 条`}
              src={flowSvgDataUri}
              style={{
                width: "100%",
                maxWidth: 740,
                height: "auto",
                display: "block",
              }}
            />

            <div className="paper-lookup-chips-row">
              <span className="paper-lookup-badge paper-lookup-badge--source">
                保留本地 PDF 附件 {pipeline.preservedPdfCount} 个
              </span>
              <span className="paper-lookup-badge paper-lookup-badge--page">
                保留个人标签 {pipeline.preservedTagCount} 项
              </span>
              {activeServers.map((srv) => {
                const stats = pipeline.byServer[srv];
                return (
                  <span
                    key={srv}
                    className={
                      stats.upgraded > 0
                        ? "paper-lookup-badge paper-lookup-badge--oa"
                        : "paper-lookup-badge"
                    }
                    data-testid={`lookup-bib-cleaner-server-${srv.toLowerCase()}`}
                  >
                    {srv}: 共 {stats.total} 篇（转正 {stats.upgraded} · 待发表{" "}
                    {stats.unmatched}）
                  </span>
                );
              })}
            </div>
          </div>

          {/* Side-by-Side Raw Input & Cleaned Output Editor */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
              gap: 12,
              alignItems: "stretch",
            }}
          >
            <div
              className="paper-lookup-trace-step"
              style={{ display: "flex", flexDirection: "column", gap: 8 }}
            >
              <div className="paper-lookup-matrix-toolbar">
                <div className="paper-lookup-hit-title-group">
                  <span className="paper-lookup-trace-step-num">
                    原始 .bib / .ris 题录输入
                  </span>
                </div>
                <span className="paper-lookup-badge">
                  已解析 {pipeline.parsedInputCount} 条记录
                </span>
              </div>
              <textarea
                className="paper-lookup-verifier-textarea"
                data-testid="lookup-bib-cleaner-input"
                aria-label="原始 BibTeX 或 RIS 题录输入框"
                placeholder="在此粘贴 BibTeX (@article{...}, @misc{...}) 或 RIS (TY  - JOUR ... ER  - ) 题录，支持混合格式粘贴…"
                style={{
                  minHeight: 220,
                  fontFamily: "var(--font-mono, ui-monospace, monospace)",
                  fontSize: 12,
                }}
                value={blindReview.enabled ? scrubbedRawInput : rawInput}
                onChange={(e) => setRawInput(e.target.value)}
              />
            </div>

            <div
              className="paper-lookup-trace-step"
              style={{ display: "flex", flexDirection: "column", gap: 8 }}
            >
              <div className="paper-lookup-matrix-toolbar">
                <div
                  className="paper-lookup-chips-row"
                  role="radiogroup"
                  aria-label="清洗输出题录格式"
                >
                  <button
                    type="button"
                    className="paper-lookup-query-chip"
                    data-testid="lookup-bib-cleaner-format-bibtex"
                    data-active={outputFormat === "bibtex" ? "true" : undefined}
                    aria-pressed={outputFormat === "bibtex"}
                    onClick={() => setOutputFormat("bibtex")}
                  >
                    <span>洁净 BibTeX (.bib)</span>
                  </button>
                  <button
                    type="button"
                    className="paper-lookup-query-chip"
                    data-testid="lookup-bib-cleaner-format-ris"
                    data-active={outputFormat === "ris" ? "true" : undefined}
                    aria-pressed={outputFormat === "ris"}
                    onClick={() => setOutputFormat("ris")}
                  >
                    <span>洁净 RIS (.ris)</span>
                  </button>
                </div>

                <div className="paper-lookup-matrix-actions">
                  <button
                    type="button"
                    data-testid="lookup-bib-cleaner-copy-btn"
                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                    disabled={pipeline.outputEntryCount === 0}
                    onClick={() => {
                      void handleCopyCleaned();
                    }}
                  >
                    <Icon name="copy" size={12} />
                    <span>
                      复制 {outputFormat === "bibtex" ? ".bib" : ".ris"}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="lookup-bib-cleaner-download-btn"
                    className="paper-lookup-action-btn"
                    disabled={pipeline.outputEntryCount === 0}
                    onClick={handleDownloadCleaned}
                  >
                    <Icon name="download" size={12} />
                    <span>
                      下载 {outputFormat === "bibtex" ? ".bib" : ".ris"}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="lookup-bib-cleaner-download-report-btn"
                    className="paper-lookup-action-btn"
                    disabled={pipeline.parsedInputCount === 0}
                    onClick={handleDownloadReport}
                  >
                    <Icon name="document" size={12} />
                    <span>变更报告 (.md)</span>
                  </button>
                </div>
              </div>

              {pipeline.outputEntryCount === 0 ? (
                <div
                  className="paper-lookup-empty"
                  data-testid="lookup-bib-cleaner-empty"
                  style={{ minHeight: 220 }}
                >
                  <Icon name="book" size={24} />
                  <strong>等待粘贴或导入 .bib / .ris 题录</strong>
                  <p>
                    支持粘贴 Zotero / JabRef / EndNote / Google Scholar 导出的
                    BibTeX 或 RIS 文本，也可点击上方「一键示例题录」体验实时清洗与预印本转正。
                  </p>
                </div>
              ) : (
                <pre
                  className="paper-lookup-citation-preview"
                  data-testid="lookup-bib-cleaner-output-preview"
                  aria-label="清洗后标准题录实时预览"
                  style={{
                    minHeight: 220,
                    maxHeight: 300,
                    overflow: "auto",
                    margin: 0,
                    fontSize: 12,
                  }}
                >
                  {scrubbedOutputPreview}
                </pre>
              )}
            </div>
          </div>

          {/* Live Deduplication & Field-Upgrade Diff Badges Inspector */}
          {pipeline.parsedInputCount > 0 && (
            <div
              className="paper-lookup-trace-step"
              data-testid="lookup-bib-cleaner-diff-panel"
              style={{ display: "flex", flexDirection: "column", gap: 10 }}
              aria-label="实时去重与字段升级差异徽章预览"
            >
              <div className="paper-lookup-matrix-toolbar">
                <div className="paper-lookup-hit-title-group">
                  <Icon name="check" size={14} />
                  <strong>实时去重与字段升级差异审计 (Live Diff Badges)</strong>
                </div>

                <div
                  className="paper-lookup-chips-row"
                  role="tablist"
                  aria-label="差异审计分类筛选"
                >
                  {(
                    [
                      {
                        id: "all",
                        label: `全部变更 (${totalDiffCount})`,
                      },
                      {
                        id: "upgrades",
                        label: `预印本转正 (${pipeline.upgrades.length})`,
                      },
                      {
                        id: "dedup",
                        label: `去重合并 (${pipeline.duplicateMerges.length})`,
                      },
                      {
                        id: "journals",
                        label: `刊名规范 (${pipeline.journalDiffs.length})`,
                      },
                      {
                        id: "encoding",
                        label: `字符/化学式 (${pipeline.encodingDiffs.length})`,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={activeDiffTab === tab.id}
                      className="paper-lookup-query-chip"
                      data-testid={`lookup-bib-cleaner-difftab-${tab.id}`}
                      data-active={
                        activeDiffTab === tab.id ? "true" : undefined
                      }
                      onClick={() => setActiveDiffTab(tab.id)}
                    >
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {totalDiffCount === 0 && (
                <div style={{ fontSize: 12, color: "var(--graphite)" }}>
                  当前题录已符合所选规范标准，未检测到需要合并、转正或改写的字段差异。
                </div>
              )}

              {/* 1. Preprint-to-Journal Upgrade Diff Cards */}
              {(activeDiffTab === "all" || activeDiffTab === "upgrades") &&
                pipeline.upgrades.length > 0 && (
                  <div
                    className="paper-lookup-hit-list"
                    data-testid="lookup-bib-cleaner-upgrades-list"
                  >
                    {pipeline.upgrades.map((upg) => (
                      <div
                        key={`${upg.preprintId}->${upg.journalId}`}
                        className="paper-lookup-snowball-item"
                        data-testid="lookup-bib-cleaner-upgrade-item"
                      >
                        <div className="paper-lookup-hit-top">
                          <div className="paper-lookup-hit-title-group">
                            <span className="paper-lookup-badge paper-lookup-badge--oa">
                              {upg.preprintServer} → 正式期刊
                            </span>
                            <strong>
                              <code>{scrub(upg.preprintId)}</code> →{" "}
                              <code>
                                {scrub(upg.citeKeyMapping.activeCiteKey)}
                              </code>
                            </strong>
                            <span className="paper-lookup-badge paper-lookup-badge--source">
                              {upg.matchMethod === "explicit-preprint-id"
                                ? "预印本 ID 精确关联"
                                : "标题+作者+年份匹配"}{" "}
                              · 置信度{" "}
                              {(upg.confidenceScore * 100).toFixed(1)}%
                            </span>
                            {upg.preservedPdfPaths.length > 0 && (
                              <span className="paper-lookup-badge paper-lookup-badge--doi">
                                保留 PDF {upg.preservedPdfPaths.length} 个
                              </span>
                            )}
                            {upg.preservedTags.length > 0 && (
                              <span className="paper-lookup-badge paper-lookup-badge--page">
                                合并标签 {upg.preservedTags.length} 项
                              </span>
                            )}
                          </div>
                        </div>

                        <div
                          className="paper-lookup-chips-row"
                          style={{ gap: 6 }}
                        >
                          {upg.fieldDiffs.map((diff, dIdx) => {
                            const meta = DIFF_ACTION_META[diff.action];
                            return (
                              <span
                                key={`${diff.field}-${dIdx}`}
                                className={meta.badgeClass}
                                data-testid="lookup-bib-cleaner-field-diff-badge"
                                data-action={diff.action}
                                data-field={diff.field}
                              >
                                [{meta.label}] {diff.field}:{" "}
                                {diff.before !== undefined
                                  ? `${scrubFieldDiffValue(diff.field, diff.before)} → `
                                  : ""}
                                {scrubFieldDiffValue(diff.field, diff.after)}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

              {/* 2. Same-Tier Duplicate Collapse Badges */}
              {(activeDiffTab === "all" || activeDiffTab === "dedup") &&
                pipeline.duplicateMerges.length > 0 && (
                  <div
                    className="paper-lookup-hit-list"
                    data-testid="lookup-bib-cleaner-dedup-list"
                  >
                    {pipeline.duplicateMerges.map((dup) => (
                      <div
                        key={dup.primaryId}
                        className="paper-lookup-snowball-item"
                        data-testid="lookup-bib-cleaner-dedup-item"
                      >
                        <div className="paper-lookup-hit-top">
                          <div className="paper-lookup-hit-title-group">
                            <span className="paper-lookup-badge paper-lookup-badge--doi">
                              {DEDUP_REASON_LABELS[dup.reason]}
                            </span>
                            <strong>
                              主记录 <code>{scrub(dup.primaryId)}</code> 吸收{" "}
                              {dup.mergedIds
                                .map((id) => scrub(id))
                                .join(", ")}
                            </strong>
                            <span className="paper-lookup-badge paper-lookup-badge--source">
                              相似度 {(dup.similarityScore * 100).toFixed(1)}%
                            </span>
                            {dup.preservedPdfPaths.length > 0 && (
                              <span className="paper-lookup-badge paper-lookup-badge--oa">
                                PDF 附件 {dup.preservedPdfPaths.length} 个
                              </span>
                            )}
                            {dup.preservedTags.length > 0 && (
                              <span className="paper-lookup-badge paper-lookup-badge--page">
                                合并标签:{" "}
                                {dup.preservedTags
                                  .map((t) => scrub(t))
                                  .join(" · ")}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

              {/* 3. Journal ISO-4 / Full Title Normalization Diffs */}
              {(activeDiffTab === "all" || activeDiffTab === "journals") &&
                pipeline.journalDiffs.length > 0 && (
                  <div
                    className="paper-lookup-hit-list"
                    data-testid="lookup-bib-cleaner-journals-list"
                  >
                    {pipeline.journalDiffs.map((jd, idx) => (
                      <div
                        key={`${jd.entryId}-journal-${idx}`}
                        className="paper-lookup-snowball-item"
                        data-testid="lookup-bib-cleaner-journal-diff-item"
                      >
                        <div className="paper-lookup-hit-title-group">
                          <span className="paper-lookup-badge paper-lookup-badge--source">
                            <code>{scrub(jd.entryId)}</code>
                          </span>
                          <span>
                            {scrub(jd.before)} →{" "}
                            <strong>{scrub(jd.after)}</strong>
                          </span>
                          <span
                            className={
                              jd.isCurated
                                ? "paper-lookup-badge paper-lookup-badge--oa"
                                : "paper-lookup-badge"
                            }
                          >
                            {ISO4_SOURCE_LABELS[jd.source]}
                            {jd.publisher ? ` · ${scrub(jd.publisher)}` : ""}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

              {/* 4. LaTeX Diacritics & \ce{} Chemical Formulas <-> Unicode Diffs */}
              {(activeDiffTab === "all" || activeDiffTab === "encoding") &&
                pipeline.encodingDiffs.length > 0 && (
                  <div
                    className="paper-lookup-hit-list"
                    data-testid="lookup-bib-cleaner-encoding-list"
                  >
                    {pipeline.encodingDiffs.map((ed, idx) => (
                      <div
                        key={`${ed.entryId}-${ed.field}-${idx}`}
                        className="paper-lookup-snowball-item"
                        data-testid="lookup-bib-cleaner-encoding-diff-item"
                      >
                        <div className="paper-lookup-hit-title-group">
                          <span className="paper-lookup-badge paper-lookup-badge--page">
                            <code>{scrub(ed.entryId)}</code> ·{" "}
                            {ENCODING_FIELD_LABELS[ed.field]}
                          </span>
                          <span className="paper-lookup-badge paper-lookup-badge--source">
                            {ed.mode === "unicode"
                              ? "LaTeX/\\ce → Unicode"
                              : "Unicode → BibTeX LaTeX"}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            color: "var(--ink)",
                            lineHeight: 1.5,
                          }}
                        >
                          <span style={{ color: "var(--graphite)" }}>
                            {scrub(ed.before)}
                          </span>{" "}
                          → <strong>{scrub(ed.after)}</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
