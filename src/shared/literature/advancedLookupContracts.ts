import type { PublicLookupPaperItem } from "./publicLookupTypes.js";

// ============================================================================
// Direction 1: PDF / SI Native Table Grid Reconstruction & Chemical OCSR
// ============================================================================

export const ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT =
  "illuminate:literature-draw-handoff" as const;

export interface PdfPositionedTextAtom {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly hasEOL?: boolean;
}

export interface RecognizedChemicalEntity {
  readonly rawToken: string;
  readonly canonicalName: string;
  readonly smiles: string;
  readonly molecularFormula?: string;
  readonly role:
    | "substrate"
    | "product"
    | "catalyst"
    | "ligand"
    | "solvent"
    | "reagent";
  readonly confidence: "exact-dictionary" | "iupac-rule";
  readonly casNumber?: string;
  readonly pageNumber?: number;
}

export interface ReconstructedReactionTableRow {
  readonly entryLabel: string;
  readonly substrateName?: string;
  readonly substrateSmiles?: string;
  readonly productName?: string;
  readonly productSmiles?: string;
  readonly reactionSmiles?: string;
  readonly catalyst?: string;
  readonly solvent?: string;
  readonly temperatureRaw?: string;
  readonly temperatureC?: number;
  readonly timeRaw?: string;
  readonly timeHours?: number;
  readonly yieldPercent?: number;
  readonly selectivityPercent?: number;
}

export interface ReconstructedPdfTable {
  readonly id: string;
  readonly paperId?: string;
  readonly paperTitle: string;
  readonly pageNumber: number;
  readonly caption: string;
  readonly headers: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
  readonly csvText: string;
  readonly markdownTable: string;
  readonly reactionEntries: readonly ReconstructedReactionTableRow[];
  readonly recognizedChemicals: readonly RecognizedChemicalEntity[];
}

export interface LiteratureDrawHandoffPayload {
  readonly label: string;
  readonly smiles: string;
  readonly reactionSmiles?: string;
  readonly molecularFormula?: string;
  readonly sourceRef: string;
  readonly paperTitle: string;
  readonly createdAt: number;
}

// ============================================================================
// Direction 2: SI NMR / HRMS / IR / HPLC Spectral Fingerprints -> /spectrum
// ============================================================================

export const ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT =
  "illuminate:literature-spectrum-handoff" as const;

export interface NmrPeakShift {
  readonly deltaPpm: number;
  readonly multiplicity?: string;
  readonly couplingHz?: readonly number[];
  readonly integrationH?: number;
  readonly assignment?: string;
}

export interface CompoundSpectralFingerprint {
  readonly id: string;
  readonly compoundName: string;
  readonly smiles?: string;
  readonly sourceRef: string;
  readonly paperId?: string;
  readonly paperTitle: string;
  readonly pageNumber?: number;
  readonly h1Nmr?: {
    readonly frequencyMhz?: number;
    readonly solvent?: string;
    readonly shifts: readonly NmrPeakShift[];
    readonly rawText: string;
  };
  readonly c13Nmr?: {
    readonly frequencyMhz?: number;
    readonly solvent?: string;
    readonly shiftsPpm: readonly number[];
    readonly rawText: string;
  };
  readonly hrms?: {
    readonly ionMode?: string;
    readonly formula?: string;
    readonly calcMz?: number;
    readonly foundMz?: number;
    readonly ppmError?: number;
    readonly rawText: string;
  };
  readonly irCm1?: readonly number[];
  readonly hplcRetention?: {
    readonly retentionTimeMin: number;
    readonly wavelengthNm?: number;
    readonly column?: string;
    readonly mobilePhase?: string;
    readonly eePercent?: number;
    readonly rawText: string;
  };
}

export interface MeasuredPeakComparisonInput {
  readonly position: number;
  readonly unit: "ppm" | "min" | "cm-1" | "m/z";
  readonly label?: string;
  readonly areaPercent?: number;
}

export interface PeakMatchEntry {
  readonly literatureValue: number;
  readonly measuredValue?: number;
  readonly delta?: number;
  readonly unit: "ppm" | "min" | "cm-1" | "m/z";
  readonly matched: boolean;
  readonly note?: string;
}

export interface SpectrumFingerprintMatchReport {
  readonly fingerprintId: string;
  readonly compoundName: string;
  readonly sourceRef: string;
  readonly unit: "ppm" | "min" | "cm-1" | "m/z";
  readonly totalLiteraturePeaks: number;
  readonly matchedCount: number;
  readonly matchRate: number;
  readonly meanAbsDelta?: number;
  readonly verdict: "high_match" | "partial_match" | "no_match";
  readonly entries: readonly PeakMatchEntry[];
  readonly summaryText: string;
}

export interface LiteratureSpectrumHandoffPayload {
  readonly projectId: string;
  readonly fingerprints: readonly CompoundSpectralFingerprint[];
  readonly sourceSummary: string;
  readonly createdAt: number;
}

// ============================================================================
// Direction 3: Paragraph-Aligned Bilingual Reading & Terminology Anchoring
// ============================================================================

export type PdfParagraphRole =
  | "title"
  | "abstract"
  | "heading"
  | "experimental"
  | "results"
  | "caption"
  | "body";

export interface AnchoredScientificTerm {
  readonly termEn: string;
  readonly termZh: string;
  readonly category: "chemical" | "catalyst" | "metric" | "method";
}

export interface AlignedPdfParagraphBlock {
  readonly id: string;
  readonly blockIndex: number;
  readonly pageNumber: number;
  readonly role: PdfParagraphRole;
  readonly sourceText: string;
  readonly translatedZhText: string;
  readonly translationOrigin: "ai-aligned" | "offline-glossary-assisted";
  readonly anchoredTerms: readonly AnchoredScientificTerm[];
  /** Normalized [0..1] vertical bounds from top of PDF page for visual sync. */
  readonly pdfYTopRatio: number;
  readonly pdfYBottomRatio: number;
  /** Short verbatim substring of `sourceText` used to highlight the left PDF text layer. */
  readonly searchAnchorSnippet: string;
}

// ============================================================================
// Direction 4: Topic / Author / Journal Watch Subscriptions & Weekly Digest
// ============================================================================

export type LiteratureWatchKind = "topic" | "author" | "journal";

export interface LiteratureWatchSubscription {
  readonly id: string;
  readonly projectId: string;
  readonly kind: LiteratureWatchKind;
  readonly label: string;
  /** Topic keywords, Author name / ORCID (0000-000x-...), or Journal name / ISSN. */
  readonly queryOrIdentifier: string;
  readonly enabled: boolean;
  readonly intervalHours: number;
  readonly createdAt: number;
  readonly lastCheckedAt?: number;
  readonly knownPaperKeys: readonly string[];
  readonly unreadNewCount: number;
  readonly latestNewItems: readonly PublicLookupPaperItem[];
}

export interface LiteratureWatchDigest {
  readonly projectId: string;
  readonly generatedAt: number;
  readonly totalSubscriptionsChecked: number;
  readonly totalNewCount: number;
  readonly entries: ReadonlyArray<{
    readonly subscriptionId: string;
    readonly label: string;
    readonly kind: LiteratureWatchKind;
    readonly newItems: readonly PublicLookupPaperItem[];
  }>;
  readonly digestMarkdown: string;
}

// ============================================================================
// Direction 5: Measured Results vs Literature SOTA Benchmark Overlay Diagnosis
// ============================================================================

export const ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT =
  "illuminate:literature-benchmark-handoff" as const;

export interface LiteratureSotaPoint {
  readonly id: string;
  readonly sourceRef: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly catalyst?: string;
  readonly solvent?: string;
  readonly temperatureC?: number;
  readonly timeHours?: number;
  readonly yieldPercent: number;
  readonly selectivityPercent?: number;
}

export interface MeasuredExperimentPoint {
  readonly runId: string;
  readonly label: string;
  readonly source: "optimization" | "spectrum" | "design" | "hplc";
  readonly temperatureC?: number;
  readonly timeHours?: number;
  readonly catalyst?: string;
  readonly solvent?: string;
  readonly yieldPercent: number;
  readonly selectivityPercent?: number;
}

export interface LiteratureVsMeasuredDiagnosis {
  readonly topicTitle: string;
  readonly literatureBestYield: number;
  readonly literatureBestRef: string;
  readonly literatureBestConditionSummary: string;
  readonly measuredBestYield?: number;
  readonly measuredBestRunId?: string;
  readonly measuredBestConditionSummary?: string;
  readonly yieldDeltaPercent?: number;
  readonly status:
    | "surpassed_sota"
    | "approaching_sota"
    | "gap_identified"
    | "no_measured_data";
  readonly diagnosticInsights: readonly string[];
  readonly discussionDraftParagraph: string;
  readonly literaturePoints: readonly LiteratureSotaPoint[];
  readonly measuredPoints: readonly MeasuredExperimentPoint[];
}

export interface LiteratureBenchmarkHandoffPayload {
  readonly projectId: string;
  readonly topicQuery: string;
  readonly sotaPoints: readonly LiteratureSotaPoint[];
  readonly createdAt: number;
}

// ============================================================================
// Direction 6: Local Zotero Bidirectional Incremental Writeback & Dry-Run Sync
// ============================================================================

export interface LookupZoteroSyncItemInput {
  readonly doi?: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly journal?: string;
  readonly year?: number;
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
  readonly url?: string;
  readonly localPdfPath?: string;
  readonly isRetracted?: boolean;
  readonly editorialAlertLabels?: readonly string[];
  readonly protocolNotesMarkdown?: string;
  readonly venueMetricNote?: string;
}

export interface LookupZoteroSyncRequest {
  readonly items: readonly LookupZoteroSyncItemInput[];
  readonly collection?: string;
  readonly extraTags?: readonly string[];
  readonly attachLocalPdfs?: boolean;
  readonly writeProtocolNotes?: boolean;
}

export interface LookupZoteroSyncDryRunResult {
  readonly ok: boolean;
  readonly zoteroInstalled: boolean;
  readonly zoteroRunning: boolean;
  readonly zoteroWritable: boolean;
  readonly approvalToken?: string;
  readonly plannedRecordIds: readonly string[];
  readonly plannedTags: readonly string[];
  readonly plannedNotesCount: number;
  readonly plannedPdfAttachments: number;
  readonly previewSummaryMarkdown: string;
  readonly fallbackRisExport: string;
  readonly fallbackCslJsonExport: string;
  readonly message: string;
}

export interface LookupZoteroSyncCommitResult {
  readonly ok: boolean;
  readonly committedCount: number;
  readonly attachedNotesCount: number;
  readonly message: string;
}
