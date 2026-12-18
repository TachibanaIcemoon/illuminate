/**
 * Multi-Paper Literature Corpus Intelligence Synthesizer.
 *
 * Deterministically aggregates across a corpus of scientific papers:
 *   1. Modulo-10 verified, deduplicated CAS Registry Number chemical inventory
 *      with per-paper provenance and quarantined checksum-failing lookalikes.
 *   2. Cross-paper Schwartz-Hearst acronym glossary with plural/hyphen/case
 *      canonicalization and explicit collision warnings when papers define
 *      the same short-form differently.
 *   3. Canonicalized ISO 4:1997 journal venue distribution unifying full titles,
 *      abbreviations, periodless PubMed strings, and community aliases.
 *   4. Multi-agency research grant inventory & agency breakdown (NSFC, MOST,
 *      NSF, NIH, DOE, ERC, DFG, JSPS) plus double-blind leak risk flags.
 *   5. Per-paper 12-point experimental reproducibility scores and corpus-wide
 *      missing-criterion diagnostics.
 *   6. Cross-corpus in-text citation discourse intent & evaluative polarity summary.
 *   7. Publication-ready GitHub-Flavored Markdown synthesis report.
 */

import {
  extractVerifiedCasNumbers,
  type CasRejectionReason,
} from "./intel/casRegistryValidator.js";
import {
  extractAcronymDefinitions,
  type AlignmentPattern,
  type PaperPageInput,
} from "./intel/acronymGlossaryExtractor.js";
import {
  SUPPORTED_FUNDING_AGENCIES,
  extractFundingGrants,
  type BlindReviewLeakSeverity,
  type FundingAgency,
  type FundingRegion,
  type ManuscriptSectionContext,
} from "./intel/fundingGrantAuditor.js";
import {
  classifyCitationContexts,
  type CitationIntent,
  type CitationPolarity,
} from "./intel/citationContextIntent.js";
import {
  EXPERIMENTAL_REPRO_RUBRIC_IDS,
  scoreExperimentalReproducibility,
  type ExperimentalReproducibilityReport,
  type ReproRubricItemId,
  type ReproducibilityGrade,
  type YieldBasisKind,
} from "./intel/experimentalReproScorer.js";
import {
  canonicalizeJournalTitle,
  type Iso4ResolutionSource,
  type JournalDomain,
} from "./intel/journalAbbrevIso4.js";

// ============================================================================
// Public Contracts
// ============================================================================

export interface LiteratureCorpusDocumentInput {
  readonly docId: string;
  readonly title: string;
  readonly journal?: string;
  readonly year?: number;
  readonly text: string;
}

export interface LiteratureCorpusSynthesisOptions {
  /**
   * Normalize plural acronym/definition variants (e.g. `MOFs` <-> `MOF`)
   * when building the cross-paper glossary and detecting collisions.
   * @default true
   */
  readonly normalizeAcronymPlurals?: boolean;
  /**
   * Strip periods from canonical ISO-4 venue abbreviations (NLM/MEDLINE style).
   * @default false
   */
  readonly stripIso4Periods?: boolean;
  /**
   * Count bare national funding agency disclosures without grant IDs in
   * double-blind leak severity auditing.
   * @default true
   */
  readonly flagBareAgencyDisclosure?: boolean;
  /**
   * Custom top-level Markdown heading title for `markdownReport`.
   * @default "Literature Corpus Synthesis Dossier"
   */
  readonly reportTitle?: string;
}

export interface CorpusAnalyzedDocumentSummary {
  readonly docId: string;
  readonly title: string;
  readonly year?: number;
  readonly rawJournal?: string;
  readonly journalIso4?: string;
  readonly canonicalJournalTitle?: string;
  readonly verifiedCasCount: number;
  readonly acronymCount: number;
  readonly grantCount: number;
  readonly reproducibilityScore: number;
  readonly reproducibilityGrade: ReproducibilityGrade;
  readonly citingSentenceCount: number;
  readonly blindLeakSeverity: BlindReviewLeakSeverity;
}

export interface CorpusCasPaperProvenance {
  readonly docId: string;
  readonly title: string;
  readonly year?: number;
  readonly mentionCount: number;
  readonly hasCasContext: boolean;
  readonly rawMatches: readonly string[];
  readonly contextSnippets: readonly string[];
}

export interface CorpusCasInventoryEntry {
  /** Canonical modulo-10 verified CAS Registry Number (`NNNNNNN-NN-R`). */
  readonly cas: string;
  /** Number of distinct papers containing this verified CAS RN. */
  readonly paperCount: number;
  /** Total verified occurrences across all papers in the corpus. */
  readonly totalMentionCount: number;
  /** True if explicitly labeled (e.g. `CAS`, `CAS No.`, `CAS RN`) in at least one paper. */
  readonly hasExplicitCasLabel: boolean;
  /** Ordered list of distinct `docId`s mentioning this CAS RN. */
  readonly docIds: readonly string[];
  /** Per-paper occurrence breakdown and surrounding text snippets. */
  readonly provenance: readonly CorpusCasPaperProvenance[];
}

export interface CorpusRejectedCasEntry {
  readonly docId: string;
  readonly title: string;
  readonly raw: string;
  readonly normalized: string;
  readonly reason: CasRejectionReason;
  readonly expectedCheckDigit: number | null;
  readonly actualCheckDigit: number | null;
  readonly hasCasContext: boolean;
}

export interface CorpusAcronymPaperDefinition {
  readonly docId: string;
  readonly title: string;
  readonly year?: number;
  readonly pageNumber: number;
  readonly provenanceTag: string;
  readonly surfaceAcronym: string;
  readonly surfaceLongForm: string;
  readonly pattern: AlignmentPattern;
  readonly matchedText: string;
}

export interface CorpusAcronymDefinitionVariant {
  /** Representative human-readable long form from first corpus occurrence of this meaning. */
  readonly longForm: string;
  /** Normalized comparison key (case-folded, dash-normalized, singularized when enabled). */
  readonly normalizedLongForm: string;
  /** Number of distinct papers using this definition. */
  readonly paperCount: number;
  /** Distinct `docId`s defining the acronym with this meaning. */
  readonly docIds: readonly string[];
  /** Detailed paper/page provenance for every occurrence of this meaning. */
  readonly definingPapers: readonly CorpusAcronymPaperDefinition[];
}

export interface CorpusAcronymGlossaryEntry {
  /** Canonical short form (e.g. `"TOF"`, `"MOF"`, `"DMF"`). */
  readonly acronym: string;
  /** Dominant long form (most papers; tie-broken by earliest corpus appearance). */
  readonly primaryLongForm: string;
  /** Number of incompatible normalized long-form meanings observed. */
  readonly distinctDefinitionCount: number;
  /** Total distinct papers defining this short form. */
  readonly paperCount: number;
  /** Distinct `docId`s defining this short form. */
  readonly docIds: readonly string[];
  /** True when two or more incompatible definitions exist for this short form. */
  readonly hasCollision: boolean;
  /** True specifically when incompatible definitions span at least two distinct papers. */
  readonly hasCrossPaperCollision: boolean;
  /** Explicit human-readable collision warning when `hasCollision === true`. */
  readonly collisionWarning?: string;
  /** Grouped meaning variants in descending paper-support order. */
  readonly variants: readonly CorpusAcronymDefinitionVariant[];
}

export interface CorpusAcronymCollisionMeaning {
  readonly longForm: string;
  readonly normalizedLongForm: string;
  readonly docIds: readonly string[];
  readonly titles: readonly string[];
}

export interface CorpusAcronymCollisionWarning {
  readonly acronym: string;
  readonly scope: "cross_paper" | "intra_paper";
  readonly isCrossPaper: boolean;
  readonly distinctMeanings: readonly CorpusAcronymCollisionMeaning[];
  readonly warningMessage: string;
}

export interface CorpusVenueDistributionEntry {
  readonly iso4Abbreviation: string;
  readonly canonicalFullTitle: string;
  readonly iso4CompactKey: string;
  readonly paperCount: number;
  /** Share of total corpus documents (`0..1`, rounded to 4 decimal places). */
  readonly shareOfCorpus: number;
  readonly docIds: readonly string[];
  /** Distinct raw `journal` strings mapped to this canonical ISO-4 venue. */
  readonly rawVenueVariants: readonly string[];
  readonly isCurated: boolean;
  readonly resolutionSource: Iso4ResolutionSource;
  readonly domain?: JournalDomain;
  readonly publisher?: string;
}

export interface CorpusGrantPaperProvenance {
  readonly docId: string;
  readonly title: string;
  readonly year?: number;
  readonly rawId: string;
  readonly section: ManuscriptSectionContext;
  readonly evidenceSnippet: string;
}

export interface CorpusGrantInventoryEntry {
  readonly agency: FundingAgency;
  readonly agencyFullName: string;
  readonly region: FundingRegion;
  readonly id: string;
  readonly programOrDivision?: string;
  readonly piLookupTraceable: boolean;
  readonly paperCount: number;
  readonly docIds: readonly string[];
  readonly provenance: readonly CorpusGrantPaperProvenance[];
}

export interface CorpusAgencyBreakdownEntry {
  readonly agency: FundingAgency;
  readonly agencyFullName: string;
  readonly region: FundingRegion;
  readonly uniqueGrantCount: number;
  readonly mentionCount: number;
  readonly paperCount: number;
  readonly grantIds: readonly string[];
  readonly docIds: readonly string[];
}

export interface CorpusGrantAgencySummary {
  readonly totalUniqueGrants: number;
  readonly totalGrantMentions: number;
  readonly fundedPaperCount: number;
  readonly countsByAgency: Readonly<Record<FundingAgency, number>>;
  readonly paperCountsByAgency: Readonly<Record<FundingAgency, number>>;
  readonly agenciesByFrequency: readonly CorpusAgencyBreakdownEntry[];
  readonly grants: readonly CorpusGrantInventoryEntry[];
  readonly doubleBlindRiskDocIds: readonly string[];
}

export interface CorpusPaperReproducibilityEntry {
  readonly docId: string;
  readonly title: string;
  readonly year?: number;
  readonly journalIso4?: string;
  readonly score: number;
  readonly earnedPoints: number;
  readonly maxPoints: 12;
  readonly grade: ReproducibilityGrade;
  readonly yieldBasis: YieldBasisKind;
  readonly presentItems: readonly ReproRubricItemId[];
  readonly missingItems: readonly ReproRubricItemId[];
  readonly missingItemLabels: readonly string[];
  readonly report: ExperimentalReproducibilityReport;
}

export interface CorpusMissingRubricFrequencyEntry {
  readonly id: ReproRubricItemId;
  readonly label: string;
  readonly missingPaperCount: number;
  readonly missingShare: number;
}

export interface CorpusReproducibilityOverview {
  readonly paperCount: number;
  readonly meanScore: number;
  readonly medianScore: number;
  readonly minScore: number;
  readonly maxScore: number;
  readonly gradeDistribution: Readonly<Record<ReproducibilityGrade, number>>;
  readonly yieldBasisDistribution: Readonly<Record<YieldBasisKind, number>>;
  readonly missingFrequency: Readonly<Record<ReproRubricItemId, number>>;
  readonly mostFrequentlyMissingItems: readonly CorpusMissingRubricFrequencyEntry[];
}

export interface CorpusCitationContrastHighlight {
  readonly docId: string;
  readonly title: string;
  readonly sentence: string;
  readonly citationKeys: readonly string[];
  readonly polarity: CitationPolarity;
  readonly confidence: number;
  readonly matchedCues: readonly string[];
}

export interface CorpusPaperCitationSummary {
  readonly docId: string;
  readonly title: string;
  readonly totalSentences: number;
  readonly citingSentenceCount: number;
  readonly totalMarkerCount: number;
  readonly uniqueReferenceCount: number;
  readonly intentDistribution: Readonly<Record<CitationIntent, number>>;
  readonly polarityDistribution: Readonly<Record<CitationPolarity, number>>;
}

export interface CorpusCitationIntentSummary {
  readonly totalSentences: number;
  readonly totalCitingSentences: number;
  readonly totalCitationMarkers: number;
  readonly intentDistribution: Readonly<Record<CitationIntent, number>>;
  readonly intentProportions: Readonly<Record<CitationIntent, number>>;
  readonly polarityDistribution: Readonly<Record<CitationPolarity, number>>;
  readonly dominantIntent: CitationIntent | null;
  readonly contrastHighlights: readonly CorpusCitationContrastHighlight[];
  readonly perPaper: readonly CorpusPaperCitationSummary[];
}

export interface LiteratureCorpusDossier {
  readonly documentCount: number;
  readonly yearSpan: { readonly minYear: number; readonly maxYear: number } | null;
  readonly documents: readonly CorpusAnalyzedDocumentSummary[];
  readonly casInventory: readonly CorpusCasInventoryEntry[];
  readonly rejectedCasCandidates: readonly CorpusRejectedCasEntry[];
  readonly acronymGlossary: readonly CorpusAcronymGlossaryEntry[];
  readonly acronymCollisions: readonly CorpusAcronymCollisionWarning[];
  readonly venueDistribution: readonly CorpusVenueDistributionEntry[];
  readonly unspecifiedVenueDocIds: readonly string[];
  readonly grantAgencyBreakdown: CorpusGrantAgencySummary;
  readonly reproducibilityByPaper: readonly CorpusPaperReproducibilityEntry[];
  readonly reproducibilitySummary: CorpusReproducibilityOverview;
  readonly citationIntentSummary: CorpusCitationIntentSummary;
  readonly markdownReport: string;
}

// ============================================================================
// Internal Helpers
// ============================================================================

const CITATION_INTENT_TIE_ORDER: readonly CitationIntent[] = [
  "contrast_limitation",
  "corroboration",
  "methodology",
  "background",
];

const RUBRIC_DISPLAY_LABELS: Readonly<Record<ReproRubricItemId, string>> = {
  molar_scale: "Molar scale (mmol / mol / μmol)",
  mass_or_volume: "Reagent mass or volume (mg / g / mL / μL)",
  reagent_purity_or_source: "Reagent purity or commercial source",
  catalyst_loading: "Catalyst loading (mol% / wt% / ppm / catalyst-free)",
  solvent_grade_and_volume: "Solvent grade and volume/concentration",
  temperature: "Reaction temperature (°C / K / rt / reflux)",
  time: "Quantitative reaction time (h / min / s / days)",
  atmosphere: "Reaction atmosphere (N2 / Ar / air / gas / vacuum)",
  workup: "Reaction workup (quench / extraction / drying / concentration)",
  purification: "Product purification (chromatography / recrystallization / distillation)",
  yield_basis: "Yield basis (isolated vs NMR / GC / HPLC)",
  replicate_error_bars: "Replicate error bars (± SD / SEM / RSD)",
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return round2((sorted[mid - 1] + sorted[mid]) / 2);
}

function escapeMarkdownCell(text: string): string {
  return text
    .replace(/\r?\n+/g, " ")
    .replace(/\|/g, "\\|")
    .replace(/\s+/g, " ")
    .trim();
}

function buildCasContextSnippet(
  text: string,
  startIndex: number,
  endIndex: number,
): string {
  const windowStart = Math.max(0, startIndex - 42);
  const windowEnd = Math.min(text.length, endIndex + 36);
  const prefix = windowStart > 0 ? "..." : "";
  const suffix = windowEnd < text.length ? "..." : "";
  const rawSlice = text.slice(windowStart, windowEnd).replace(/\s+/g, " ").trim();
  return `${prefix}${rawSlice}${suffix}`;
}

function splitTextIntoPages(text: string): PaperPageInput[] {
  if (!text || text.trim().length === 0) {
    return [];
  }
  if (text.includes("\f")) {
    const rawPages = text.split("\f");
    const pages: PaperPageInput[] = [];
    for (let idx = 0; idx < rawPages.length; idx += 1) {
      const pageText = rawPages[idx];
      if (pageText.trim().length > 0) {
        pages.push({ pageNumber: idx + 1, text: pageText });
      }
    }
    return pages;
  }
  return [{ pageNumber: 1, text }];
}

function createZeroAgencyRecord(): Record<FundingAgency, number> {
  return {
    NSFC: 0,
    MOST: 0,
    NSF: 0,
    NIH: 0,
    DOE: 0,
    ERC: 0,
    DFG: 0,
    JSPS: 0,
  };
}

function createZeroMissingFrequency(): Record<ReproRubricItemId, number> {
  return {
    molar_scale: 0,
    mass_or_volume: 0,
    reagent_purity_or_source: 0,
    catalyst_loading: 0,
    solvent_grade_and_volume: 0,
    temperature: 0,
    time: 0,
    atmosphere: 0,
    workup: 0,
    purification: 0,
    yield_basis: 0,
    replicate_error_bars: 0,
  };
}

function pickDominantCorpusIntent(
  counts: Readonly<Record<CitationIntent, number>>,
  totalCitingSentences: number,
): CitationIntent | null {
  if (totalCitingSentences === 0) {
    return null;
  }
  let best: CitationIntent = "background";
  let bestCount = -1;
  for (const intent of CITATION_INTENT_TIE_ORDER) {
    if (counts[intent] > bestCount) {
      bestCount = counts[intent];
      best = intent;
    }
  }
  return best;
}

function formatCollisionWarningMessage(
  acronym: string,
  scope: "cross_paper" | "intra_paper",
  meanings: readonly CorpusAcronymCollisionMeaning[],
): string {
  const parts = meanings.map((meaning) => {
    const paperRefs = meaning.docIds
      .map((id, idx) => {
        const title = meaning.titles[idx];
        return title && title !== id ? `${id} ("${title}")` : id;
      })
      .join(", ");
    return `"${meaning.longForm}" [${paperRefs}]`;
  });

  const prefix =
    scope === "cross_paper"
      ? `Cross-paper acronym collision for "${acronym}"`
      : `Intra-paper acronym collision for "${acronym}"`;
  return `${prefix}: defined inconsistently as ${parts.join(" vs. ")}.`;
}

// ============================================================================
// Markdown Report Builder
// ============================================================================

function renderCorpusMarkdownReport(params: {
  readonly reportTitle: string;
  readonly documentCount: number;
  readonly yearSpan: { readonly minYear: number; readonly maxYear: number } | null;
  readonly casInventory: readonly CorpusCasInventoryEntry[];
  readonly rejectedCasCandidates: readonly CorpusRejectedCasEntry[];
  readonly acronymGlossary: readonly CorpusAcronymGlossaryEntry[];
  readonly acronymCollisions: readonly CorpusAcronymCollisionWarning[];
  readonly venueDistribution: readonly CorpusVenueDistributionEntry[];
  readonly unspecifiedVenueDocIds: readonly string[];
  readonly grantAgencyBreakdown: CorpusGrantAgencySummary;
  readonly reproducibilityByPaper: readonly CorpusPaperReproducibilityEntry[];
  readonly reproducibilitySummary: CorpusReproducibilityOverview;
  readonly citationIntentSummary: CorpusCitationIntentSummary;
}): string {
  const {
    reportTitle,
    documentCount,
    yearSpan,
    casInventory,
    rejectedCasCandidates,
    acronymGlossary,
    acronymCollisions,
    venueDistribution,
    unspecifiedVenueDocIds,
    grantAgencyBreakdown,
    reproducibilityByPaper,
    reproducibilitySummary,
    citationIntentSummary,
  } = params;

  const lines: string[] = [`# ${reportTitle}`, ""];

  if (documentCount === 0) {
    lines.push(
      "No literature documents were provided for corpus synthesis.",
    );
    return lines.join("\n");
  }

  const yearLabel = yearSpan
    ? yearSpan.minYear === yearSpan.maxYear
      ? `${yearSpan.minYear}`
      : `${yearSpan.minYear}–${yearSpan.maxYear}`
    : "N/A";

  // Executive Summary
  lines.push("## Executive Corpus Overview", "");
  lines.push(`- **Analyzed Papers**: ${documentCount} (Year span: ${yearLabel})`);
  lines.push(
    `- **Canonical ISO-4 Venues**: ${venueDistribution.length}${
      unspecifiedVenueDocIds.length > 0
        ? ` (${unspecifiedVenueDocIds.length} paper(s) without specified venue)`
        : ""
    }`,
  );
  lines.push(
    `- **Verified Chemical CAS Inventory**: ${casInventory.length} unique modulo-10 verified CAS RN(s)${
      rejectedCasCandidates.length > 0
        ? ` (${rejectedCasCandidates.length} invalid/checksum-failing candidate(s) quarantined)`
        : ""
    }`,
  );
  lines.push(
    `- **Cross-Paper Acronym Glossary**: ${acronymGlossary.length} canonical short-form(s), ${acronymCollisions.length} collision warning(s)`,
  );
  lines.push(
    `- **Extracted Research Grants**: ${grantAgencyBreakdown.totalUniqueGrants} unique grant(s) across ${grantAgencyBreakdown.agenciesByFrequency.length} funding agency/agencies (${grantAgencyBreakdown.fundedPaperCount} funded paper(s))`,
  );
  lines.push(
    `- **Experimental Reproducibility (12-Point Rubric)**: Mean ${reproducibilitySummary.meanScore.toFixed(
      1,
    )}/100 (Median ${reproducibilitySummary.medianScore.toFixed(1)}, Range ${
      reproducibilitySummary.minScore
    }–${reproducibilitySummary.maxScore})`,
  );
  lines.push(
    `- **Classified Citation Contexts**: ${citationIntentSummary.totalCitingSentences} citing sentence(s) (${citationIntentSummary.totalCitationMarkers} marker(s))`,
  );
  lines.push("");

  // Section 1: ISO-4 Venue Distribution
  lines.push("## 1. Canonicalized ISO-4 Venue Distribution", "");
  if (venueDistribution.length === 0) {
    lines.push("_No journal venues were specified in the corpus metadata._", "");
  } else {
    lines.push(
      "| ISO-4 Abbreviation | Canonical Full Title | Domain | Papers | Share | Paper IDs |",
      "| :--- | :--- | :--- | ---: | ---: | :--- |",
    );
    for (const v of venueDistribution) {
      const pct = `${(v.shareOfCorpus * 100).toFixed(1)}%`;
      lines.push(
        `| ${escapeMarkdownCell(v.iso4Abbreviation)} | ${escapeMarkdownCell(
          v.canonicalFullTitle,
        )} | ${escapeMarkdownCell(v.domain ?? "general")} | ${v.paperCount} | ${pct} | ${escapeMarkdownCell(
          v.docIds.join(", "),
        )} |`,
      );
    }
    if (unspecifiedVenueDocIds.length > 0) {
      lines.push(
        "",
        `_Unspecified venue (${unspecifiedVenueDocIds.length}): ${unspecifiedVenueDocIds.join(", ")}_`,
      );
    }
    lines.push("");
  }

  // Section 2: Verified CAS Chemical Inventory
  lines.push("## 2. Verified CAS Chemical Inventory", "");
  if (casInventory.length === 0) {
    lines.push("_No modulo-10 verified CAS Registry Numbers detected._", "");
  } else {
    lines.push(
      "| CAS RN | Papers | Mentions | Explicit CAS Label | Provenance (Doc IDs & Counts) |",
      "| :--- | ---: | ---: | :---: | :--- |",
    );
    for (const item of casInventory) {
      const provText = item.provenance
        .map((p) => `${p.docId} (×${p.mentionCount})`)
        .join(", ");
      lines.push(
        `| \`${escapeMarkdownCell(item.cas)}\` | ${item.paperCount} | ${
          item.totalMentionCount
        } | ${item.hasExplicitCasLabel ? "Yes" : "No"} | ${escapeMarkdownCell(
          provText,
        )} |`,
      );
    }
    lines.push("");
  }

  if (rejectedCasCandidates.length > 0) {
    lines.push(
      "### Quarantined Invalid / Hallucinated CAS Candidates",
      "",
    );
    for (const rej of rejectedCasCandidates) {
      const checkNote =
        rej.reason === "checksum_mismatch" &&
        rej.expectedCheckDigit !== null &&
        rej.actualCheckDigit !== null
          ? ` (expected check digit ${rej.expectedCheckDigit}, found ${rej.actualCheckDigit})`
          : "";
      lines.push(
        `- **\`${escapeMarkdownCell(rej.normalized)}\`** in \`${escapeMarkdownCell(
          rej.docId,
        )}\` — rejected due to \`${rej.reason}\`${checkNote}`,
      );
    }
    lines.push("");
  }

  // Section 3: Cross-Paper Acronym Glossary & Collisions
  lines.push("## 3. Cross-Paper Acronym Glossary & Collision Audit", "");
  if (acronymCollisions.length > 0) {
    lines.push("> [!WARNING]", "> **Acronym Definition Collisions Detected**");
    for (const col of acronymCollisions) {
      lines.push(`> - ${escapeMarkdownCell(col.warningMessage)}`);
    }
    lines.push("");
  }

  if (acronymGlossary.length === 0) {
    lines.push("_No parenthetical acronym definitions detected across the corpus._", "");
  } else {
    lines.push(
      "| Acronym | Primary Long Form | Papers | Status | Definition Provenance |",
      "| :--- | :--- | ---: | :--- | :--- |",
    );
    for (const entry of acronymGlossary) {
      const status = entry.hasCrossPaperCollision
        ? "COLLISION (Cross-Paper)"
        : entry.hasCollision
          ? "COLLISION (Intra-Paper)"
          : "Consistent";
      const variantDesc = entry.variants
        .map((v) => `${v.longForm} [${v.docIds.join(", ")}]`)
        .join("; ");
      lines.push(
        `| **${escapeMarkdownCell(entry.acronym)}** | ${escapeMarkdownCell(
          entry.primaryLongForm,
        )} | ${entry.paperCount} | ${status} | ${escapeMarkdownCell(variantDesc)} |`,
      );
    }
    lines.push("");
  }

  // Section 4: Funding & Grant Agency Breakdown
  lines.push("## 4. Research Funding & Grant Agency Breakdown", "");
  if (grantAgencyBreakdown.agenciesByFrequency.length === 0) {
    lines.push("_No structured research grant identifiers detected across the corpus._", "");
  } else {
    lines.push(
      "| Agency | Region | Unique Grants | Funded Papers | Normalized Grant IDs |",
      "| :--- | :---: | ---: | ---: | :--- |",
    );
    for (const ag of grantAgencyBreakdown.agenciesByFrequency) {
      lines.push(
        `| **${ag.agency}** (${escapeMarkdownCell(ag.agencyFullName)}) | ${
          ag.region
        } | ${ag.uniqueGrantCount} | ${ag.paperCount} | ${escapeMarkdownCell(
          ag.grantIds.join(", "),
        )} |`,
      );
    }
    lines.push("");
  }

  // Section 5: Per-Paper Experimental Reproducibility Scores
  lines.push("## 5. Experimental Reproducibility Scorecard (12-Point Rubric)", "");
  lines.push(
    "| Doc ID | Title | Venue (ISO-4) | Score | Grade | Yield Basis | Missing Criteria Count |",
    "| :--- | :--- | :--- | ---: | :--- | :--- | ---: |",
  );
  for (const rep of reproducibilityByPaper) {
    lines.push(
      `| \`${escapeMarkdownCell(rep.docId)}\` | ${escapeMarkdownCell(
        rep.title,
      )} | ${escapeMarkdownCell(rep.journalIso4 ?? "—")} | **${rep.score}/100** (${
        rep.earnedPoints
      }/12) | \`${rep.grade}\` | \`${rep.yieldBasis}\` | ${rep.missingItems.length} |`,
    );
  }
  lines.push("");

  // Section 6: Citation Intent Summary
  lines.push("## 6. In-Text Citation Discourse Intent Summary", "");
  const intents: readonly CitationIntent[] = [
    "background",
    "methodology",
    "corroboration",
    "contrast_limitation",
  ];
  lines.push(
    "| Discourse Intent | Citing Sentences | Corpus Share |",
    "| :--- | ---: | ---: |",
  );
  for (const intent of intents) {
    const count = citationIntentSummary.intentDistribution[intent];
    const pct = `${(citationIntentSummary.intentProportions[intent] * 100).toFixed(1)}%`;
    lines.push(`| \`${intent}\` | ${count} | ${pct} |`);
  }
  lines.push(
    "",
    `- **Evaluative Polarity**: Positive ${citationIntentSummary.polarityDistribution.positive}, Neutral ${citationIntentSummary.polarityDistribution.neutral}, Negative ${citationIntentSummary.polarityDistribution.negative}`,
  );

  if (citationIntentSummary.contrastHighlights.length > 0) {
    lines.push("", "### Key Contrast & Limitation Contexts", "");
    for (const hl of citationIntentSummary.contrastHighlights.slice(0, 8)) {
      lines.push(
        `- **[${escapeMarkdownCell(hl.docId)}]** ${escapeMarkdownCell(
          hl.sentence,
        )} _(Refs: ${escapeMarkdownCell(hl.citationKeys.join(", "))}; Polarity: ${
          hl.polarity
        })_`,
      );
    }
  }

  return lines.join("\n");
}

// ============================================================================
// Main Corpus Synthesizer Entry Point
// ============================================================================

/**
 * Synthesizes a multi-paper literature intelligence dossier combining verified
 * CAS chemical inventory, cross-paper acronym glossary & collision warnings,
 * canonicalized ISO-4 venue distribution, funding grant agency breakdown,
 * per-paper 12-point experimental reproducibility scores, citation discourse
 * intent summary, and a publication-ready Markdown synthesis report.
 */
export function synthesizeLiteratureCorpusDossier(
  documents: ReadonlyArray<LiteratureCorpusDocumentInput>,
  options?: LiteratureCorpusSynthesisOptions,
): LiteratureCorpusDossier {
  const normalizeAcronymPlurals = options?.normalizeAcronymPlurals ?? true;
  const stripIso4Periods = options?.stripIso4Periods ?? false;
  const flagBareAgencyDisclosure = options?.flagBareAgencyDisclosure ?? true;
  const reportTitle =
    options?.reportTitle?.trim() || "Literature Corpus Synthesis Dossier";

  const safeDocs = Array.isArray(documents) ? documents : [];

  // Normalize document headers once while preserving input corpus sequence
  const normalizedDocs = safeDocs.map((doc, idx) => {
    const cleanId =
      typeof doc.docId === "string" && doc.docId.trim().length > 0
        ? doc.docId.trim()
        : `doc-${idx + 1}`;
    const cleanTitle =
      typeof doc.title === "string" && doc.title.trim().length > 0
        ? doc.title.trim()
        : cleanId;
    const rawJournal =
      typeof doc.journal === "string" && doc.journal.trim().length > 0
        ? doc.journal.trim()
        : undefined;
    const validYear =
      typeof doc.year === "number" &&
      Number.isFinite(doc.year) &&
      Number.isInteger(doc.year) &&
      doc.year >= 1000 &&
      doc.year <= 9999
        ? doc.year
        : undefined;
    const cleanText = typeof doc.text === "string" ? doc.text : "";

    return {
      index: idx,
      docId: cleanId,
      title: cleanTitle,
      rawJournal,
      year: validYear,
      text: cleanText,
    };
  });

  // Year span calculation
  let minYear = Number.POSITIVE_INFINITY;
  let maxYear = Number.NEGATIVE_INFINITY;
  for (const doc of normalizedDocs) {
    if (doc.year !== undefined) {
      if (doc.year < minYear) minYear = doc.year;
      if (doc.year > maxYear) maxYear = doc.year;
    }
  }
  const yearSpan =
    minYear <= maxYear ? { minYear, maxYear } : null;

  // Aggregation accumulators
  interface MutableCasAccumulator {
    cas: string;
    firstSeenDocOrder: number;
    totalMentionCount: number;
    hasExplicitCasLabel: boolean;
    docIds: string[];
    perPaper: Map<
      string,
      {
        docId: string;
        title: string;
        year?: number;
        mentionCount: number;
        hasCasContext: boolean;
        rawMatches: Set<string>;
        contextSnippets: Set<string>;
      }
    >;
  }
  const casMap = new Map<string, MutableCasAccumulator>();
  const rejectedCasCandidates: CorpusRejectedCasEntry[] = [];

  interface MutableAcronymVariant {
    longForm: string;
    normalizedLongForm: string;
    firstSeenOrder: number;
    docIds: string[];
    docIdSet: Set<string>;
    definingPapers: CorpusAcronymPaperDefinition[];
  }
  interface MutableAcronymGroup {
    acronym: string;
    docIds: string[];
    docIdSet: Set<string>;
    variantsByNormLf: Map<string, MutableAcronymVariant>;
  }
  const acronymMap = new Map<string, MutableAcronymGroup>();
  let acronymOccurrenceSeq = 0;

  interface MutableVenueBucket {
    iso4Abbreviation: string;
    canonicalFullTitle: string;
    iso4CompactKey: string;
    isCurated: boolean;
    resolutionSource: Iso4ResolutionSource;
    domain?: JournalDomain;
    publisher?: string;
    paperCount: number;
    docIds: string[];
    rawVenueVariants: string[];
    rawVariantSet: Set<string>;
  }
  const venueMap = new Map<string, MutableVenueBucket>();
  const unspecifiedVenueDocIds: string[] = [];

  interface MutableGrantBucket {
    agency: FundingAgency;
    agencyFullName: string;
    region: FundingRegion;
    id: string;
    programOrDivision?: string;
    piLookupTraceable: boolean;
    docIds: string[];
    docIdSet: Set<string>;
    provenance: CorpusGrantPaperProvenance[];
  }
  const grantMap = new Map<string, MutableGrantBucket>();
  const agencyMentionCounts = createZeroAgencyRecord();
  const agencyDocSets: Record<FundingAgency, Set<string>> = {
    NSFC: new Set<string>(),
    MOST: new Set<string>(),
    NSF: new Set<string>(),
    NIH: new Set<string>(),
    DOE: new Set<string>(),
    ERC: new Set<string>(),
    DFG: new Set<string>(),
    JSPS: new Set<string>(),
  };
  let totalGrantMentions = 0;
  let fundedPaperCount = 0;
  const doubleBlindRiskDocIds: string[] = [];

  const reproducibilityByPaper: CorpusPaperReproducibilityEntry[] = [];
  const gradeDistribution: Record<ReproducibilityGrade, number> = {
    gold_standard: 0,
    reproducible: 0,
    needs_detail: 0,
    insufficient: 0,
  };
  const yieldBasisDistribution: Record<YieldBasisKind, number> = {
    isolated: 0,
    nmr: 0,
    gc: 0,
    hplc: 0,
    unspecified: 0,
    none: 0,
  };
  const missingFrequency = createZeroMissingFrequency();

  let totalCorpusSentences = 0;
  let totalCitingSentences = 0;
  let totalCitationMarkers = 0;
  const corpusIntentDist: Record<CitationIntent, number> = {
    background: 0,
    methodology: 0,
    corroboration: 0,
    contrast_limitation: 0,
  };
  const corpusPolarityDist: Record<CitationPolarity, number> = {
    positive: 0,
    neutral: 0,
    negative: 0,
  };
  const contrastHighlights: CorpusCitationContrastHighlight[] = [];
  const perPaperCitations: CorpusPaperCitationSummary[] = [];

  const documentSummaries: CorpusAnalyzedDocumentSummary[] = [];

  // Process every document in corpus order
  for (const doc of normalizedDocs) {
    // 1. Venue Canonicalization (ISO-4)
    let docJournalIso4: string | undefined;
    let docCanonicalJournalTitle: string | undefined;

    if (doc.rawJournal !== undefined) {
      const venueRec = canonicalizeJournalTitle(doc.rawJournal, {
        stripPeriods: stripIso4Periods,
      });
      docJournalIso4 = venueRec.iso4Abbreviation;
      docCanonicalJournalTitle = venueRec.canonicalFullTitle;

      const bucketKey = venueRec.isCurated
        ? `curated::${venueRec.canonicalFullTitle}`
        : `ltwa::${venueRec.iso4CompactKey}`;

      let bucket = venueMap.get(bucketKey);
      if (!bucket) {
        bucket = {
          iso4Abbreviation: venueRec.iso4Abbreviation,
          canonicalFullTitle: venueRec.canonicalFullTitle,
          iso4CompactKey: venueRec.iso4CompactKey,
          isCurated: venueRec.isCurated,
          resolutionSource: venueRec.source,
          domain: venueRec.domain,
          publisher: venueRec.publisher,
          paperCount: 0,
          docIds: [],
          rawVenueVariants: [],
          rawVariantSet: new Set<string>(),
        };
        venueMap.set(bucketKey, bucket);
      }
      bucket.paperCount += 1;
      if (!bucket.docIds.includes(doc.docId)) {
        bucket.docIds.push(doc.docId);
      }
      if (!bucket.rawVariantSet.has(doc.rawJournal)) {
        bucket.rawVariantSet.add(doc.rawJournal);
        bucket.rawVenueVariants.push(doc.rawJournal);
      }
    } else {
      unspecifiedVenueDocIds.push(doc.docId);
    }

    // 2. CAS Registry Number Extraction & Modulo-10 Verification
    const casReport = extractVerifiedCasNumbers(doc.text);
    for (const match of casReport.verifiedMatches) {
      let acc = casMap.get(match.cas);
      if (!acc) {
        acc = {
          cas: match.cas,
          firstSeenDocOrder: doc.index,
          totalMentionCount: 0,
          hasExplicitCasLabel: false,
          docIds: [],
          perPaper: new Map(),
        };
        casMap.set(match.cas, acc);
      }
      acc.totalMentionCount += 1;
      if (match.hasCasContext) {
        acc.hasExplicitCasLabel = true;
      }

      let paperProv = acc.perPaper.get(doc.docId);
      if (!paperProv) {
        paperProv = {
          docId: doc.docId,
          title: doc.title,
          year: doc.year,
          mentionCount: 0,
          hasCasContext: false,
          rawMatches: new Set<string>(),
          contextSnippets: new Set<string>(),
        };
        acc.perPaper.set(doc.docId, paperProv);
        acc.docIds.push(doc.docId);
      }
      paperProv.mentionCount += 1;
      if (match.hasCasContext) {
        paperProv.hasCasContext = true;
      }
      paperProv.rawMatches.add(match.raw);
      if (paperProv.contextSnippets.size < 3) {
        paperProv.contextSnippets.add(
          buildCasContextSnippet(doc.text, match.startIndex, match.endIndex),
        );
      }
    }

    for (const rej of casReport.rejectedCandidates) {
      rejectedCasCandidates.push({
        docId: doc.docId,
        title: doc.title,
        raw: rej.raw,
        normalized: rej.normalized,
        reason: rej.reason,
        expectedCheckDigit: rej.expectedCheckDigit,
        actualCheckDigit: rej.actualCheckDigit,
        hasCasContext: rej.hasCasContext,
      });
    }

    // 3. Schwartz-Hearst Acronym Extraction
    const pages = splitTextIntoPages(doc.text);
    const acronymResult = extractAcronymDefinitions(pages, {
      normalizePlurals: normalizeAcronymPlurals,
    });
    for (const occ of acronymResult.occurrences) {
      let group = acronymMap.get(occ.canonicalAcronym);
      if (!group) {
        group = {
          acronym: occ.canonicalAcronym,
          docIds: [],
          docIdSet: new Set<string>(),
          variantsByNormLf: new Map<string, MutableAcronymVariant>(),
        };
        acronymMap.set(occ.canonicalAcronym, group);
      }
      if (!group.docIdSet.has(doc.docId)) {
        group.docIdSet.add(doc.docId);
        group.docIds.push(doc.docId);
      }

      let variant = group.variantsByNormLf.get(occ.normalizedLongForm);
      if (!variant) {
        variant = {
          longForm: occ.longForm,
          normalizedLongForm: occ.normalizedLongForm,
          firstSeenOrder: acronymOccurrenceSeq,
          docIds: [],
          docIdSet: new Set<string>(),
          definingPapers: [],
        };
        acronymOccurrenceSeq += 1;
        group.variantsByNormLf.set(occ.normalizedLongForm, variant);
      }
      if (!variant.docIdSet.has(doc.docId)) {
        variant.docIdSet.add(doc.docId);
        variant.docIds.push(doc.docId);
      }
      variant.definingPapers.push({
        docId: doc.docId,
        title: doc.title,
        year: doc.year,
        pageNumber: occ.pageNumber,
        provenanceTag: occ.provenanceTag,
        surfaceAcronym: occ.acronym,
        surfaceLongForm: occ.longForm,
        pattern: occ.pattern,
        matchedText: occ.matchedText,
      });
    }

    // 4. Funding Grant Extraction & Double-Blind Audit
    const grantAudit = extractFundingGrants(doc.text, {
      flagBareAgencyDisclosure,
    });
    if (grantAudit.grants.length > 0) {
      fundedPaperCount += 1;
    }
    if (!grantAudit.blindReviewAudit.isDoubleBlindSafe) {
      if (!doubleBlindRiskDocIds.includes(doc.docId)) {
        doubleBlindRiskDocIds.push(doc.docId);
      }
    }

    for (const g of grantAudit.grants) {
      totalGrantMentions += 1;
      agencyMentionCounts[g.agency] += 1;
      agencyDocSets[g.agency].add(doc.docId);

      const dedupId = g.agency === "JSPS" ? g.id.replace(/^JP/, "") : g.id;
      const grantKey = `${g.agency}::${dedupId}`;

      let gBucket = grantMap.get(grantKey);
      if (!gBucket) {
        gBucket = {
          agency: g.agency,
          agencyFullName: g.agencyFullName,
          region: g.region,
          id: g.id,
          programOrDivision: g.programOrDivision,
          piLookupTraceable: g.piLookupTraceable,
          docIds: [],
          docIdSet: new Set<string>(),
          provenance: [],
        };
        grantMap.set(grantKey, gBucket);
      } else if (!gBucket.programOrDivision && g.programOrDivision) {
        gBucket.programOrDivision = g.programOrDivision;
      }

      if (!gBucket.docIdSet.has(doc.docId)) {
        gBucket.docIdSet.add(doc.docId);
        gBucket.docIds.push(doc.docId);
      }
      gBucket.provenance.push({
        docId: doc.docId,
        title: doc.title,
        year: doc.year,
        rawId: g.rawId,
        section: g.section,
        evidenceSnippet: g.evidenceSnippet,
      });
    }

    // 5. Experimental Reproducibility Scoring (12-Point Rubric)
    const reproReport = scoreExperimentalReproducibility(doc.text);
    reproducibilityByPaper.push({
      docId: doc.docId,
      title: doc.title,
      year: doc.year,
      journalIso4: docJournalIso4,
      score: reproReport.score,
      earnedPoints: reproReport.earnedPoints,
      maxPoints: reproReport.maxPoints,
      grade: reproReport.grade,
      yieldBasis: reproReport.yieldBasis,
      presentItems: reproReport.presentItems,
      missingItems: reproReport.missingItems,
      missingItemLabels: reproReport.missingItemLabels,
      report: reproReport,
    });
    gradeDistribution[reproReport.grade] += 1;
    yieldBasisDistribution[reproReport.yieldBasis] += 1;
    for (const missingId of reproReport.missingItems) {
      missingFrequency[missingId] += 1;
    }

    // 6. Citation Context & Discourse Intent Classification
    const citationReport = classifyCitationContexts(doc.text);
    totalCorpusSentences += citationReport.totalSentences;
    totalCitingSentences += citationReport.citingSentenceCount;
    totalCitationMarkers += citationReport.totalMarkerCount;

    corpusIntentDist.background += citationReport.intentDistribution.background;
    corpusIntentDist.methodology += citationReport.intentDistribution.methodology;
    corpusIntentDist.corroboration += citationReport.intentDistribution.corroboration;
    corpusIntentDist.contrast_limitation +=
      citationReport.intentDistribution.contrast_limitation;

    corpusPolarityDist.positive += citationReport.polarityDistribution.positive;
    corpusPolarityDist.neutral += citationReport.polarityDistribution.neutral;
    corpusPolarityDist.negative += citationReport.polarityDistribution.negative;

    for (const ctx of citationReport.contexts) {
      if (ctx.intent === "contrast_limitation") {
        contrastHighlights.push({
          docId: doc.docId,
          title: doc.title,
          sentence: ctx.sentence,
          citationKeys: ctx.citationKeys,
          polarity: ctx.polarity,
          confidence: ctx.confidence,
          matchedCues: ctx.matchedCues,
        });
      }
    }

    perPaperCitations.push({
      docId: doc.docId,
      title: doc.title,
      totalSentences: citationReport.totalSentences,
      citingSentenceCount: citationReport.citingSentenceCount,
      totalMarkerCount: citationReport.totalMarkerCount,
      uniqueReferenceCount: citationReport.uniqueReferenceCount,
      intentDistribution: citationReport.intentDistribution,
      polarityDistribution: citationReport.polarityDistribution,
    });

    documentSummaries.push({
      docId: doc.docId,
      title: doc.title,
      year: doc.year,
      rawJournal: doc.rawJournal,
      journalIso4: docJournalIso4,
      canonicalJournalTitle: docCanonicalJournalTitle,
      verifiedCasCount: casReport.valid.length,
      acronymCount: acronymResult.entries.length,
      grantCount: grantAudit.grants.length,
      reproducibilityScore: reproReport.score,
      reproducibilityGrade: reproReport.grade,
      citingSentenceCount: citationReport.citingSentenceCount,
      blindLeakSeverity: grantAudit.leakSeverity,
    });
  }

  // Finalize 1: CAS Inventory (sorted by paperCount desc, totalMentionCount desc, corpus first appearance)
  const casInventory: CorpusCasInventoryEntry[] = Array.from(casMap.values())
    .sort(
      (a, b) =>
        b.docIds.length - a.docIds.length ||
        b.totalMentionCount - a.totalMentionCount ||
        a.firstSeenDocOrder - b.firstSeenDocOrder,
    )
    .map((acc) => ({
      cas: acc.cas,
      paperCount: acc.docIds.length,
      totalMentionCount: acc.totalMentionCount,
      hasExplicitCasLabel: acc.hasExplicitCasLabel,
      docIds: acc.docIds,
      provenance: Array.from(acc.perPaper.values()).map((p) => ({
        docId: p.docId,
        title: p.title,
        year: p.year,
        mentionCount: p.mentionCount,
        hasCasContext: p.hasCasContext,
        rawMatches: Array.from(p.rawMatches),
        contextSnippets: Array.from(p.contextSnippets),
      })),
    }));

  // Finalize 2: Cross-Paper Acronym Glossary & Collision Warnings
  const docTitleById = new Map<string, string>();
  for (const doc of normalizedDocs) {
    if (!docTitleById.has(doc.docId)) {
      docTitleById.set(doc.docId, doc.title);
    }
  }

  const acronymGlossary: CorpusAcronymGlossaryEntry[] = [];
  const acronymCollisions: CorpusAcronymCollisionWarning[] = [];

  const sortedAcronymKeys = Array.from(acronymMap.keys()).sort((a, b) =>
    a.localeCompare(b),
  );

  for (const key of sortedAcronymKeys) {
    const group = acronymMap.get(key)!;
    const sortedVariants: CorpusAcronymDefinitionVariant[] = Array.from(
      group.variantsByNormLf.values(),
    )
      .sort(
        (a, b) =>
          b.docIds.length - a.docIds.length ||
          a.firstSeenOrder - b.firstSeenOrder,
      )
      .map((v) => ({
        longForm: v.longForm,
        normalizedLongForm: v.normalizedLongForm,
        paperCount: v.docIds.length,
        docIds: v.docIds,
        definingPapers: v.definingPapers,
      }));

    const hasCollision = sortedVariants.length > 1;
    // Cross-paper collision holds whenever incompatible definitions are not confined to a single docId
    const hasCrossPaperCollision =
      hasCollision &&
      (group.docIds.length > 1 ||
        sortedVariants.some((vA, idxA) =>
          sortedVariants.some(
            (vB, idxB) =>
              idxA < idxB &&
              !(
                vA.docIds.length === 1 &&
                vB.docIds.length === 1 &&
                vA.docIds[0] === vB.docIds[0]
              ),
          ),
        ));

    let collisionWarning: string | undefined;
    if (hasCollision) {
      const scope: "cross_paper" | "intra_paper" = hasCrossPaperCollision
        ? "cross_paper"
        : "intra_paper";
      const distinctMeanings: CorpusAcronymCollisionMeaning[] =
        sortedVariants.map((v) => ({
          longForm: v.longForm,
          normalizedLongForm: v.normalizedLongForm,
          docIds: v.docIds,
          titles: v.docIds.map((id) => docTitleById.get(id) ?? id),
        }));
      collisionWarning = formatCollisionWarningMessage(
        key,
        scope,
        distinctMeanings,
      );
      acronymCollisions.push({
        acronym: key,
        scope,
        isCrossPaper: hasCrossPaperCollision,
        distinctMeanings,
        warningMessage: collisionWarning,
      });
    }

    acronymGlossary.push({
      acronym: key,
      primaryLongForm: sortedVariants[0].longForm,
      distinctDefinitionCount: sortedVariants.length,
      paperCount: group.docIds.length,
      docIds: group.docIds,
      hasCollision,
      hasCrossPaperCollision,
      collisionWarning,
      variants: sortedVariants,
    });
  }

  // Finalize 3: Canonicalized ISO-4 Venue Distribution
  const docCount = normalizedDocs.length;
  const venueDistribution: CorpusVenueDistributionEntry[] = Array.from(
    venueMap.values(),
  )
    .sort(
      (a, b) =>
        b.paperCount - a.paperCount ||
        a.iso4Abbreviation.localeCompare(b.iso4Abbreviation),
    )
    .map((v) => ({
      iso4Abbreviation: v.iso4Abbreviation,
      canonicalFullTitle: v.canonicalFullTitle,
      iso4CompactKey: v.iso4CompactKey,
      paperCount: v.paperCount,
      shareOfCorpus: docCount > 0 ? round4(v.paperCount / docCount) : 0,
      docIds: v.docIds,
      rawVenueVariants: v.rawVenueVariants,
      isCurated: v.isCurated,
      resolutionSource: v.resolutionSource,
      domain: v.domain,
      publisher: v.publisher,
    }));

  // Finalize 4: Funding Grant Agency Breakdown
  const grantsInventory: CorpusGrantInventoryEntry[] = Array.from(
    grantMap.values(),
  ).map((g) => ({
    agency: g.agency,
    agencyFullName: g.agencyFullName,
    region: g.region,
    id: g.id,
    programOrDivision: g.programOrDivision,
    piLookupTraceable: g.piLookupTraceable,
    paperCount: g.docIds.length,
    docIds: g.docIds,
    provenance: g.provenance,
  }));

  const uniqueCountsByAgency = createZeroAgencyRecord();
  const paperCountsByAgency = createZeroAgencyRecord();
  const grantIdsByAgency: Record<FundingAgency, string[]> = {
    NSFC: [],
    MOST: [],
    NSF: [],
    NIH: [],
    DOE: [],
    ERC: [],
    DFG: [],
    JSPS: [],
  };
  const agencyMetaSeen = new Map<
    FundingAgency,
    { fullName: string; region: FundingRegion }
  >();

  for (const g of grantsInventory) {
    uniqueCountsByAgency[g.agency] += 1;
    grantIdsByAgency[g.agency].push(g.id);
    if (!agencyMetaSeen.has(g.agency)) {
      agencyMetaSeen.set(g.agency, {
        fullName: g.agencyFullName,
        region: g.region,
      });
    }
  }
  for (const agency of SUPPORTED_FUNDING_AGENCIES) {
    paperCountsByAgency[agency] = agencyDocSets[agency].size;
  }

  const agenciesByFrequency: CorpusAgencyBreakdownEntry[] =
    SUPPORTED_FUNDING_AGENCIES.filter((ag) => uniqueCountsByAgency[ag] > 0)
      .map((ag) => {
        const meta = agencyMetaSeen.get(ag)!;
        return {
          agency: ag,
          agencyFullName: meta.fullName,
          region: meta.region,
          uniqueGrantCount: uniqueCountsByAgency[ag],
          mentionCount: agencyMentionCounts[ag],
          paperCount: paperCountsByAgency[ag],
          grantIds: grantIdsByAgency[ag],
          docIds: Array.from(agencyDocSets[ag]),
        };
      })
      .sort(
        (a, b) =>
          b.uniqueGrantCount - a.uniqueGrantCount ||
          b.paperCount - a.paperCount ||
          SUPPORTED_FUNDING_AGENCIES.indexOf(a.agency) -
            SUPPORTED_FUNDING_AGENCIES.indexOf(b.agency),
      );

  const grantAgencyBreakdown: CorpusGrantAgencySummary = {
    totalUniqueGrants: grantsInventory.length,
    totalGrantMentions,
    fundedPaperCount,
    countsByAgency: uniqueCountsByAgency,
    paperCountsByAgency,
    agenciesByFrequency,
    grants: grantsInventory,
    doubleBlindRiskDocIds,
  };

  // Finalize 5: Reproducibility Overview
  const scores = reproducibilityByPaper.map((r) => r.score);
  const meanScore =
    scores.length > 0
      ? round2(scores.reduce((acc, s) => acc + s, 0) / scores.length)
      : 0;
  const medianScore = computeMedian(scores);
  const minScore = scores.length > 0 ? Math.min(...scores) : 0;
  const maxScore = scores.length > 0 ? Math.max(...scores) : 0;

  const mostFrequentlyMissingItems: CorpusMissingRubricFrequencyEntry[] =
    EXPERIMENTAL_REPRO_RUBRIC_IDS.filter((id) => missingFrequency[id] > 0)
      .map((id) => ({
        id,
        label: RUBRIC_DISPLAY_LABELS[id],
        missingPaperCount: missingFrequency[id],
        missingShare:
          docCount > 0 ? round4(missingFrequency[id] / docCount) : 0,
      }))
      .sort(
        (a, b) =>
          b.missingPaperCount - a.missingPaperCount ||
          EXPERIMENTAL_REPRO_RUBRIC_IDS.indexOf(a.id) -
            EXPERIMENTAL_REPRO_RUBRIC_IDS.indexOf(b.id),
      );

  const reproducibilitySummary: CorpusReproducibilityOverview = {
    paperCount: reproducibilityByPaper.length,
    meanScore,
    medianScore,
    minScore,
    maxScore,
    gradeDistribution,
    yieldBasisDistribution,
    missingFrequency,
    mostFrequentlyMissingItems,
  };

  // Finalize 6: Citation Intent Summary
  const intentProportions: Record<CitationIntent, number> =
    totalCitingSentences > 0
      ? {
          background: round4(
            corpusIntentDist.background / totalCitingSentences,
          ),
          methodology: round4(
            corpusIntentDist.methodology / totalCitingSentences,
          ),
          corroboration: round4(
            corpusIntentDist.corroboration / totalCitingSentences,
          ),
          contrast_limitation: round4(
            corpusIntentDist.contrast_limitation / totalCitingSentences,
          ),
        }
      : {
          background: 0,
          methodology: 0,
          corroboration: 0,
          contrast_limitation: 0,
        };

  contrastHighlights.sort((a, b) => b.confidence - a.confidence);

  const citationIntentSummary: CorpusCitationIntentSummary = {
    totalSentences: totalCorpusSentences,
    totalCitingSentences,
    totalCitationMarkers,
    intentDistribution: corpusIntentDist,
    intentProportions,
    polarityDistribution: corpusPolarityDist,
    dominantIntent: pickDominantCorpusIntent(
      corpusIntentDist,
      totalCitingSentences,
    ),
    contrastHighlights,
    perPaper: perPaperCitations,
  };

  // Finalize 7: Publication-Ready Markdown Synthesis Report
  const markdownReport = renderCorpusMarkdownReport({
    reportTitle,
    documentCount: docCount,
    yearSpan,
    casInventory,
    rejectedCasCandidates,
    acronymGlossary,
    acronymCollisions,
    venueDistribution,
    unspecifiedVenueDocIds,
    grantAgencyBreakdown,
    reproducibilityByPaper,
    reproducibilitySummary,
    citationIntentSummary,
  });

  return {
    documentCount: docCount,
    yearSpan,
    documents: documentSummaries,
    casInventory,
    rejectedCasCandidates,
    acronymGlossary,
    acronymCollisions,
    venueDistribution,
    unspecifiedVenueDocIds,
    grantAgencyBreakdown,
    reproducibilityByPaper,
    reproducibilitySummary,
    citationIntentSummary,
    markdownReport,
  };
}
