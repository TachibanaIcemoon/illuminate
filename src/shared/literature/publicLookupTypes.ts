export type PublicAcademicSourceID =
  | "openalex"
  | "crossref"
  | "europepmc"
  | "arxiv"
  | "semanticscholar";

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
] as const;

export interface PublicFullTextSnippet {
  readonly section: string;
  readonly text: string;
  readonly source: "europepmc-xml" | "abstract" | "openalex-abstract";
}

export interface PublicLookupPaperItem {
  readonly id: string;
  readonly title: string;
  readonly authors: string[];
  readonly year?: number;
  readonly journal?: string;
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
  readonly doi?: string;
  readonly pmcid?: string;
  readonly pmid?: string;
  readonly arxivId?: string;
  readonly url?: string;
  readonly openAccessPdfUrl?: string;
  readonly isOpenAccess: boolean;
  readonly isPreprint?: boolean;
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
  /** Public sources to query concurrently; defaults to all 5 public sources. */
  readonly sources?: readonly PublicAcademicSourceID[];
  readonly limit?: number;
  readonly yearFrom?: number;
  readonly yearTo?: number;
  readonly openAccessOnly?: boolean;
  /** Whether to fetch Europe PMC Open-Access full-text JATS XML snippets for top OA hits (default true). */
  readonly includeFullTextSnippets?: boolean;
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
