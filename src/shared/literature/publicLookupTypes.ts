export type PublicAcademicSourceID =
  | "openalex"
  | "crossref"
  | "europepmc"
  | "pubmed"
  | "arxiv"
  | "semanticscholar"
  | "dblp";

export const PUBLIC_ACADEMIC_SOURCES: ReadonlyArray<{
  readonly id: PublicAcademicSourceID;
  readonly label: string;
  readonly endpoint: string;
  readonly requiresApiKey: false;
}> = [
  {
    id: "openalex",
    label: "OpenAlex",
    endpoint: "https://api.openalex.org/works",
    requiresApiKey: false,
  },
  {
    id: "crossref",
    label: "Crossref",
    endpoint: "https://api.crossref.org/works",
    requiresApiKey: false,
  },
  {
    id: "europepmc",
    label: "Europe PMC",
    endpoint: "https://www.ebi.ac.uk/europepmc/webservices/rest",
    requiresApiKey: false,
  },
  {
    id: "pubmed",
    label: "PubMed (NCBI)",
    endpoint: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils",
    requiresApiKey: false,
  },
  {
    id: "arxiv",
    label: "arXiv",
    endpoint: "https://export.arxiv.org/api/query",
    requiresApiKey: false,
  },
  {
    id: "semanticscholar",
    label: "Semantic Scholar",
    endpoint: "https://api.semanticscholar.org/graph/v1/paper/search",
    requiresApiKey: false,
  },
  {
    id: "dblp",
    label: "DBLP",
    endpoint: "https://dblp.org/search/publ/api",
    requiresApiKey: false,
  },
] as const;

export interface PublicFullTextSnippet {
  readonly section: string;
  readonly text: string;
  readonly source:
    | "europepmc-xml"
    | "abstract"
    | "openalex-abstract"
    | "pubmed-abstract";
}

export interface PublicEditorialAlert {
  readonly kind: "retracted" | "withdrawn" | "erratum" | "concern";
  readonly label: string;
  readonly source: PublicAcademicSourceID;
  readonly updatedDoi?: string;
  readonly updatedAt?: string;
}

export interface PublicVenueMetrics {
  readonly sourceId?: string;
  readonly issn?: string;
  readonly displayName?: string;
  /** OpenAlex 2-year mean citedness (public proxy; explicitly NOT Clarivate JIF). */
  readonly twoYearMeanCitedness?: number;
  readonly hIndex?: number;
  readonly worksCount?: number;
  readonly citedByCount?: number;
  readonly isOa?: boolean;
  readonly sourceLabel: "OpenAlex 公开统计（非科睿唯安 JIF）";
}

export type PublicPaperAccessTier =
  | "local_ready"
  | "oa_direct_pdf"
  | "oa_landing_or_xml"
  | "subscription_restricted";

export interface PublicLookupPaperItem {
  readonly id: string;
  readonly title: string;
  readonly authors: string[];
  readonly year?: number;
  readonly journal?: string;
  readonly issn?: string;
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
  readonly doi?: string;
  readonly pmcid?: string;
  readonly pmid?: string;
  readonly arxivId?: string;
  readonly openAlexId?: string;
  readonly url?: string;
  readonly openAccessPdfUrl?: string;
  readonly isOpenAccess: boolean;
  readonly accessTier?: PublicPaperAccessTier;
  readonly oaChannelLabel?: string;
  readonly sourceContributions?: Partial<
    Record<PublicAcademicSourceID, readonly string[]>
  >;
  readonly isPreprint?: boolean;
  readonly isRetracted?: boolean;
  readonly editorialAlerts?: PublicEditorialAlert[];
  readonly venueMetrics?: PublicVenueMetrics;
  readonly referencedOpenAlexIds?: string[];
  readonly citationCount?: number;
  readonly abstract?: string;
  readonly fullTextSnippets: PublicFullTextSnippet[];
  readonly matchedSources: PublicAcademicSourceID[];
  readonly matchedQueries: string[];
  readonly relevanceScore: number;
  /** Populated when already downloaded/imported in local Preview library. */
  readonly localPreviewPaperId?: string;
  readonly localPdfPath?: string;
}

export interface PublicSourceTraceEntry {
  readonly source: PublicAcademicSourceID;
  readonly query: string;
  readonly status: "ok" | "rate_limited" | "timeout" | "error";
  readonly count: number;
  readonly durationMs: number;
  readonly message?: string;
}

export interface PublicPaperLookupRequest {
  /** Primary user research topic, question, keyword, or DOI. */
  readonly query: string;
  /** Optional multi-angle expanded queries (from AI or deterministic planner). */
  readonly expandedQueries?: readonly string[];
  /** Public sources to query concurrently; defaults to all 7 public sources. */
  readonly sources?: readonly PublicAcademicSourceID[];
  readonly limit?: number;
  readonly yearFrom?: number;
  readonly yearTo?: number;
  readonly openAccessOnly?: boolean;
  /** Whether to fetch Europe PMC Open-Access full-text JATS XML snippets for top OA hits (default true). */
  readonly includeFullTextSnippets?: boolean;
  /** Whether to enrich top journals with public OpenAlex venue metrics (default true). */
  readonly includeVenueMetrics?: boolean;
}

export interface PublicPaperLookupResponse {
  readonly query: string;
  readonly executedQueries: string[];
  readonly sourcesQueried: PublicAcademicSourceID[];
  readonly items: PublicLookupPaperItem[];
  readonly traces: PublicSourceTraceEntry[];
  readonly totalRawHits: number;
  readonly deduplicatedCount: number;
  readonly openAccessCount: number;
  readonly retractedOrAlertCount?: number;
  readonly durationMs: number;
}

export interface PublicPaperFetchPdfRequest {
  readonly doi?: string;
  readonly arxivId?: string;
  readonly pmcid?: string;
  readonly title: string;
  readonly authors?: readonly string[];
  readonly journal?: string;
  readonly year?: number;
  readonly openAccessPdfUrl?: string;
  /** When true (default), imports the verified PDF into local Preview library and returns `previewPaperId`. */
  readonly importToPreview?: boolean;
  readonly folderId?: string;
}

export interface PublicPaperFetchPdfResult {
  readonly ok: boolean;
  readonly source?: string;
  readonly detail?: string;
  readonly pdfPath?: string;
  readonly previewPaperId?: string;
  readonly recordId?: string;
  readonly alreadyInPreview?: boolean;
  readonly error?: string;
  readonly landingUrl?: string;
}

export interface PublicSnowballSeed {
  readonly id?: string;
  readonly title: string;
  readonly doi?: string;
  readonly openAlexId?: string;
  readonly pmid?: string;
  readonly arxivId?: string;
  readonly referencedOpenAlexIds?: readonly string[];
}

export interface PublicPaperSnowballRequest {
  readonly seeds: readonly PublicSnowballSeed[];
  readonly limitPerDirection?: number;
}

export type PublicSnowballRelation =
  | "reference"
  | "citation"
  | "co_cited_foundation"
  | "co_citing_frontier";

export interface PublicSnowballNode {
  readonly item: PublicLookupPaperItem;
  readonly relation: PublicSnowballRelation;
  readonly connectedSeedTitles: string[];
  readonly connectionCount: number;
}

export interface PublicPaperSnowballResponse {
  readonly seedsCount: number;
  readonly references: PublicSnowballNode[];
  readonly citations: PublicSnowballNode[];
  readonly coCitedFoundations: PublicSnowballNode[];
  readonly coCitingFrontiers: PublicSnowballNode[];
  readonly sourcesUsed: string[];
  readonly durationMs: number;
}

export interface PublicBibliographyCandidate {
  readonly rawText: string;
  readonly parsedTitle?: string;
  readonly parsedDoi?: string;
  readonly parsedAuthors?: readonly string[];
  readonly parsedYear?: number;
  readonly parsedJournal?: string;
}

export interface PublicBibliographyVerifyRequest {
  readonly rawInput?: string;
  readonly candidates?: readonly PublicBibliographyCandidate[];
}

export type BibliographyVerificationVerdict =
  | "verified"
  | "retracted_or_erratum"
  | "metadata_mismatch"
  | "unverified_not_found";

export interface PublicBibliographyVerifyItemResult {
  readonly index: number;
  readonly candidate: PublicBibliographyCandidate;
  readonly verdict: BibliographyVerificationVerdict;
  readonly verdictLabel: string;
  readonly issues: string[];
  readonly matchedPaper?: PublicLookupPaperItem;
}

export interface PublicBibliographyVerifyResponse {
  readonly totalCount: number;
  readonly verifiedCount: number;
  readonly mismatchCount: number;
  readonly notFoundCount: number;
  readonly retractedCount: number;
  readonly openAccessCount: number;
  readonly results: PublicBibliographyVerifyItemResult[];
  readonly durationMs: number;
}

export interface ExtractedReactionConditionRow {
  readonly sourceRef: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly paperId?: string;
  readonly pageNumber?: number;
  readonly substrateToProduct?: string;
  readonly catalyst?: string;
  readonly catalystLoading?: string;
  readonly catalystLoadingMolPercent?: number;
  readonly solvent?: string;
  readonly temperatureC?: number;
  readonly temperatureRaw?: string;
  readonly timeHours?: number;
  readonly timeRaw?: string;
  readonly lightWavelengthNm?: number;
  readonly lightOrOxidant?: string;
  readonly analyticalMethod?: string;
  readonly yieldOrSelectivity?: string;
  readonly evidenceSnippet: string;
}
