import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type { IlluminateAPI } from "../../shared/ipc";
import type {
  LookupZoteroSyncItemInput,
  MeasuredExperimentPoint,
  RecognizedChemicalEntity,
  ReconstructedPdfTable,
} from "../../shared/literature/advancedLookupContracts";
import {
  CITATION_STYLE_LABELS,
  buildPrismaLookupReviewMarkdown,
  formatAcademicCitation,
  formatAcademicCitationBatch,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import {
  detectCrossPaperEvidenceConflicts,
  type CrossPaperEvidenceInput,
} from "../../shared/literature/crossPaperConflictDetector";
import {
  buildDesignHandoffFromConditions,
  extractReactionConditionsFromSources,
  requestLiteratureDesignHandoff,
  type ConditionExtractionSourceInput,
} from "../../shared/literature/designHandoff";
import {
  RO_CRATE_1_1_PROFILE_URI,
  buildFairRoCrateProvenanceBundle,
  verifyFairRoCrateBundleIntegrity,
  type FairVerifiedCitationInput,
} from "../../shared/literature/fairRoCrateExporter";
import {
  dispatchOpenPaperAtPage,
  type PaperLookupNavigateDetail,
} from "../../shared/literature/pdfEvents";
import {
  recognizeChemicalEntitiesInText,
  reconstructTablesFromPlainText,
} from "../../shared/literature/pdfTableOcsr";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicAcademicSourceID,
  type PublicBibliographyVerifyResponse,
  type PublicEditorialAlert,
  type PublicLookupPaperItem,
  type PublicPaperLookupResponse,
  type PublicPaperSnowballResponse,
  type PublicSnowballNode,
  type PublicSnowballSeed,
  type PublicSourceTraceEntry,
  type PublicVenueMetrics,
} from "../../shared/literature/publicLookupTypes";
import { extractSpectralFingerprintsFromTexts } from "../../shared/literature/siSpectrumFingerprints";
import {
  toComplianceCitedPapers,
  type ComplianceCitedPaperInput,
} from "../../shared/literature/siSubmissionCompliance";
import {
  diagnoseMeasuredVsLiteratureSota,
  extractLiteratureSotaPoints,
} from "../../shared/literature/sotaBenchmarkDiagnosis";
import type {
  LiteratureAPI,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import {
  defaultPreferences,
  type Paper,
  type PaperFolder,
  type Preferences,
} from "../../shared/models";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { ScientificEngineHubPanel } from "../components/ScientificEngineHubPanel";
import { LookupBibCleanerCard } from "./LookupBibCleanerCard";
import { LookupBibliometricsBurstPanel } from "./LookupBibliometricsBurstPanel";
import { LookupManuscriptPreflightPanel } from "./LookupManuscriptPreflightPanel";
import { LookupMetaAndPrismaPanel } from "./LookupMetaAndPrismaPanel";
import { LookupPatentAndReproPanel } from "./LookupPatentAndReproPanel";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../modules/shared/WorkspaceProjectBar";
import {
  DEFAULT_PROJECT_ID,
  requestKnowledgeNetworkSelection,
} from "../projects/types";
import { saveResearchNote } from "../research/context";
import { downloadText } from "../utils/download";
import {
  PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS,
  buildDeterministicPublicLookupBrief,
  buildPaperComparisonMatrix,
  clearPersistentPdfPageCache,
  comparisonRowToCitationInput,
  computeIncrementalNewPaperKeys,
  deleteLookupSnapshot,
  exportComparisonMatrixCsv,
  exportComparisonMatrixMarkdown,
  findMatchingLocalPaperForLookupItem,
  getCachedPaperPages,
  getPaperLookupIndexStats,
  getPdfPageCacheStats,
  hasConfiguredAiProvider,
  hydratePdfPageCacheFromIndexedDB,
  indexPapersBatch,
  listLookupSnapshots,
  makeLookupPaperKey,
  planAutonomousLookupQueries,
  publicLookupItemToCitationInput,
  resolvePaperMetadata,
  runPublicBibliographyVerifyClient,
  runPublicPaperLookupClient,
  runPublicPaperSnowballClient,
  saveLookupSnapshot,
  searchAcrossPapers,
  synthesizePublicLookupBrief,
  togglePinLookupSnapshot,
  type PaperLookupSnapshot,
  type PaperPassageHit,
  type PaperPassageSourceKind,
  type PdfPageCacheStats,
  type PublicLiteratureCapableAPI,
} from "./paperLookupEngine";
import { LookupConflictAndCompliancePanel } from "./LookupConflictAndCompliancePanel";
import {
  getPaperLookupTabShortcutHint,
  resolvePaperLookupKeyAction,
} from "./lookupKeyboardShortcuts";
import { listLookupDisciplineTemplates } from "./lookupQuickTemplates";
import {
  LookupSiAndTableCard,
  LookupZoteroSyncCard,
  type LookupSiSourceInput,
} from "./LookupSiAndZoteroPanel";
import {
  LookupSotaBenchmarkCard,
  LookupTopicWatchBar,
  loadProjectMeasuredPoints,
} from "./LookupWatchAndSotaPanel";
import "./paper-lookup.css";

export type PaperLookupTabID =
  | "web-lookup"
  | "lookup"
  | "matrix"
  | "citations";

export interface PaperLookupWorkspaceProps extends WorkspaceModuleChromeProps {
  readonly papers: readonly Paper[];
  readonly folders: readonly PaperFolder[];
  readonly selectedPaper?: Paper;
  readonly selectedProject?: { readonly id: string; readonly name?: string };
  readonly desktopAvailable?: boolean;
  readonly pdf?: Pick<IlluminateAPI["pdf"], "read">;
  readonly literature?: LiteratureAPI & PublicLiteratureCapableAPI;
  readonly ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  readonly preferences?: Preferences;
  readonly initialTab?: PaperLookupTabID;
  readonly initialWebQuery?: string;
  readonly initialWebResponse?: PublicPaperLookupResponse;
  readonly initialSnowballResponse?: PublicPaperSnowballResponse;
  readonly initialBibVerifyResponse?: PublicBibliographyVerifyResponse;
  readonly navigationRequest?: PaperLookupNavigateDetail;
  readonly onNavigateWorkspace?: (workspace: string, subpage?: string) => void;
  readonly onOpenSettings?: () => void;
  readonly onSaveNotes?: (paperID: string, notes: string) => void;
  readonly onOpenPaper?: (paperID: string) => void;
  readonly onOpenInLiterature?: (doiOrTitle: string) => void;
  readonly onImport?: () => void;
}

const PUBLIC_WEB_EXAMPLE_TOPICS: ReadonlyArray<{
  readonly label: string;
  readonly query: string;
}> = [
  {
    label: "HMF 选择性氧化 → DFF 催化剂与机理",
    query: "查阅 HMF 选择性氧化制备 DFF 的催化剂体系与反应机理最新进展",
  },
  {
    label: "二苯甲酮光催化还原 ketyl radical",
    query: "benzophenone photocatalytic reduction ketyl radical mechanism quantum yield",
  },
  {
    label: "有机合成多目标贝叶斯优化",
    query: "multi-objective Bayesian optimization reaction condition screening organic synthesis",
  },
  {
    label: "固态电解质界面传输机器学习势",
    query: "machine learning interatomic potential solid-state electrolyte Li-ion transport",
  },
];

const QUICK_ACADEMIC_CHIPS: ReadonlyArray<{
  readonly label: string;
  readonly query: string;
}> = [
  { label: "产率 / Yield", query: "产率|收率|yield" },
  { label: "实验条件 / Experimental", query: "°C|℃|experimental|mol%|equiv" },
  { label: "机理 / Mechanism", query: "机理|自由基|过渡态|mechanism|radical|intermediate" },
  { label: "催化剂 / Catalyst", query: "催化剂|配体|catalyst|ligand|photocatalyst" },
  { label: "局限 / Limitation", query: "局限|挑战|副反应|limitation|drawback|challenge" },
];

const CITATION_STYLES: readonly CitationStyle[] = [
  "gbt7714",
  "acs",
  "apa",
  "bibtex",
  "ris",
  "csljson",
];

const SOURCE_KIND_LABELS: Readonly<Record<PaperPassageSourceKind, string>> = {
  "pdf-page": "PDF 原文",
  analysis: "AI 导读与概念",
  notes: "研究笔记",
  "literature-record": "Literature 题录",
};

const TRACE_STATUS_LABELS: Readonly<
  Record<PublicSourceTraceEntry["status"], string>
> = {
  ok: "正常",
  rate_limited: "限流降级",
  timeout: "超时跳过",
  error: "连接受限",
};

function buildSafeExternalPaperUrl(
  item: Pick<PublicLookupPaperItem, "doi" | "url">,
): string | undefined {
  if (item.doi?.trim()) {
    const clean = item.doi
      .trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .trim();
    if (clean) {
      return `https://doi.org/${encodeURI(clean)}`;
    }
  }
  if (item.url && /^https:\/\/[^\s]+$/i.test(item.url.trim())) {
    return item.url.trim();
  }
  return undefined;
}

function renderKeywordHighlightedText(
  text: string,
  keywords: readonly string[],
): ReactNode {
  if (!text || keywords.length === 0) return text;
  const escaped = keywords
    .map((k) => k.trim())
    .filter((k) => k.length >= 2)
    .slice(0, 10)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) return text;

  const pattern = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;
  const lowerSet = new Set(keywords.map((k) => k.trim().toLowerCase()));

  return parts.map((part, idx) =>
    lowerSet.has(part.toLowerCase()) ? (
      <mark key={idx} className="paper-lookup-hit-mark">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

function EditorialAlertBadge({
  isRetracted,
  editorialAlerts,
}: {
  readonly isRetracted?: boolean;
  readonly editorialAlerts?: readonly PublicEditorialAlert[];
}): ReactNode {
  const retracted =
    Boolean(isRetracted) ||
    Boolean(
      editorialAlerts?.some(
        (a) => a.kind === "retracted" || a.kind === "withdrawn",
      ),
    );
  if (retracted) {
    const tip =
      editorialAlerts?.map((a) => a.label).join("；") ||
      "官方公开文献库标记该论文已被撤稿";
    return (
      <span
        data-testid="paper-editorial-alert"
        className="paper-lookup-badge paper-lookup-badge--retracted"
        title={tip}
      >
        ⚠️ 已撤稿
      </span>
    );
  }
  if (editorialAlerts && editorialAlerts.length > 0) {
    const tip = editorialAlerts.map((a) => a.label).join("；");
    return (
      <span
        data-testid="paper-editorial-alert"
        className="paper-lookup-badge paper-lookup-badge--erratum"
        title={tip}
      >
        含勘误/关注声明
      </span>
    );
  }
  return null;
}

function VenueMetricsBadge({
  venueMetrics,
}: {
  readonly venueMetrics?: PublicVenueMetrics;
}): ReactNode {
  if (!venueMetrics) return null;
  const parts: string[] = [];
  if (typeof venueMetrics.twoYearMeanCitedness === "number") {
    parts.push(`2yr 篇均被引 ${venueMetrics.twoYearMeanCitedness.toFixed(2)}`);
  }
  if (typeof venueMetrics.hIndex === "number") {
    parts.push(`h-index ${venueMetrics.hIndex}`);
  }
  parts.push("OpenAlex 公开统计（非 JIF）");
  return (
    <span
      className="paper-lookup-badge paper-lookup-badge--venue"
      title={venueMetrics.sourceLabel}
    >
      {parts.join(" · ")}
    </span>
  );
}

function normalizeLookupSyncDoi(doi?: string): string {
  if (!doi) return "";
  return doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "")
    .trim();
}

function normalizeLookupSyncTitle(title?: string): string {
  if (!title) return "";
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function formatVenueMetricNote(
  venueMetrics?: PublicVenueMetrics,
): string | undefined {
  if (!venueMetrics) return undefined;
  const parts: string[] = [];
  if (venueMetrics.displayName) {
    parts.push(venueMetrics.displayName);
  }
  if (typeof venueMetrics.twoYearMeanCitedness === "number") {
    parts.push(`2yr 篇均被引 ${venueMetrics.twoYearMeanCitedness.toFixed(2)}`);
  }
  if (typeof venueMetrics.hIndex === "number") {
    parts.push(`h-index ${venueMetrics.hIndex}`);
  }
  if (parts.length === 0) return undefined;
  return `${parts.join(" · ")}（${venueMetrics.sourceLabel}）`;
}

export function PaperLookupWorkspace({
  papers,
  folders,
  selectedPaper,
  selectedProject,
  desktopAvailable = true,
  pdf,
  literature,
  ai,
  preferences,
  initialTab = "web-lookup",
  initialWebQuery = "",
  initialWebResponse,
  initialSnowballResponse,
  initialBibVerifyResponse,
  navigationRequest,
  onNavigateWorkspace,
  onOpenSettings,
  onSaveNotes,
  onOpenPaper,
  onOpenInLiterature,
  onImport,
  ...chrome
}: PaperLookupWorkspaceProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = useCallback(
    (value: string) => (blindReview.enabled ? anonymizeText(value) : value),
    [blindReview.enabled],
  );

  // Default primary tab is "web-lookup" (全网公开接口查阅)
  const [activeTab, setActiveTab] = useState<PaperLookupTabID>(initialTab);

  // ==========================================================================
  // Tab 1 State: Autonomous Public Academic API Web Lookup
  // ==========================================================================
  const [webQuery, setWebQuery] = useState<string>(
    initialWebQuery || initialWebResponse?.query || "",
  );
  const [enabledSources, setEnabledSources] = useState<PublicAcademicSourceID[]>(
    () => PUBLIC_ACADEMIC_SOURCES.map((s) => s.id),
  );
  const [webOpenAccessOnly, setWebOpenAccessOnly] = useState<boolean>(false);
  const [webYearFromInput, setWebYearFromInput] = useState<string>("");
  const [webYearToInput, setWebYearToInput] = useState<string>("");
  const [webSearching, setWebSearching] = useState<boolean>(false);
  const [webStageLabel, setWebStageLabel] = useState<string>("");
  const [webStrategyNote, setWebStrategyNote] = useState<string>("");
  const [webPlannerUsedAI, setWebPlannerUsedAI] = useState<boolean>(false);
  const [webPlannedQueries, setWebPlannedQueries] = useState<string[]>(
    () => initialWebResponse?.executedQueries ?? [],
  );
  const [webResponse, setWebResponse] =
    useState<PublicPaperLookupResponse | null>(initialWebResponse ?? null);
  const webResponseRef = useRef<PublicPaperLookupResponse | null>(webResponse);
  webResponseRef.current = webResponse;
  const resolvedLiterature = useMemo<
    (Partial<LiteratureAPI> & PublicLiteratureCapableAPI) | undefined
  >(
    () =>
      literature ??
      (typeof window !== "undefined"
        ? (window.illuminate?.literature as
            | (Partial<LiteratureAPI> & PublicLiteratureCapableAPI)
            | undefined)
        : undefined),
    [literature],
  );
  const [webSynthesisMarkdown, setWebSynthesisMarkdown] = useState<string>(() =>
    initialWebResponse
      ? buildDeterministicPublicLookupBrief(
          initialWebResponse.query,
          initialWebResponse.items,
        )
      : "",
  );
  const [webSynthesisUsedAI, setWebSynthesisUsedAI] = useState<boolean>(false);
  const [webSynthesizingAI, setWebSynthesizingAI] = useState<boolean>(false);
  const [expandedAbstractIds, setExpandedAbstractIds] = useState<
    Record<string, boolean>
  >({});
  const [fetchingPdfIds, setFetchingPdfIds] = useState<Record<string, boolean>>(
    {},
  );
  const [fetchedPreviewMap, setFetchedPreviewMap] = useState<
    Record<string, string>
  >({});
  const [fetchErrorMap, setFetchErrorMap] = useState<Record<string, string>>(
    {},
  );
  const [webSortBy, setWebSortBy] = useState<
    "relevance" | "citations" | "year" | "oa"
  >("relevance");
  const [webFilterText, setWebFilterText] = useState<string>("");
  const [showSettingsActionInBanner, setShowSettingsActionInBanner] =
    useState<boolean>(false);
  const webLookupTokenRef = useRef<number>(0);
  const handledNavTokenRef = useRef<number>(0);
  const [pinnedPublicItems, setPinnedPublicItems] = useState<
    Record<string, PublicLookupPaperItem>
  >(() => {
    if (!initialWebResponse) return {};
    return Object.fromEntries(
      initialWebResponse.items.map((it) => [it.id, it]),
    );
  });

  // ==========================================================================
  // Tab 2 State: Local PDF Per-Page Full-Text Passage Search
  // ==========================================================================
  const [scopeFilter, setScopeFilter] = useState<string>("__all__");
  const [includeLiteratureRecords, setIncludeLiteratureRecords] =
    useState<boolean>(true);
  const [yearFromInput, setYearFromInput] = useState<string>("");
  const [yearToInput, setYearToInput] = useState<string>("");
  const [query, setQuery] = useState<string>("");

  const [literatureRecords, setLiteratureRecords] = useState<
    readonly UnifiedLiteratureRecord[]
  >([]);
  const [indexing, setIndexing] = useState<boolean>(false);
  const [indexProgress, setIndexProgress] = useState<{
    done: number;
    total: number;
  }>({ done: 0, total: 0 });
  const [indexTick, setIndexTick] = useState<number>(0);

  // ==========================================================================
  // Tab 3 & Tab 4 State: Cross-Source Comparison Matrix & Standard Citations
  // ==========================================================================
  const [selectedMatrixIds, setSelectedMatrixIds] = useState<string[]>(() => {
    const initial = papers.slice(0, 4).map((p) => p.id);
    if (
      selectedPaper &&
      !initial.includes(selectedPaper.id) &&
      papers.some((p) => p.id === selectedPaper.id)
    ) {
      return [selectedPaper.id, ...initial.slice(0, 3)];
    }
    return initial;
  });

  const [citationStyle, setCitationStyle] = useState<CitationStyle>("gbt7714");
  const [feedbackBanner, setFeedbackBanner] = useState<string>("");
  const [quotedHitKeys, setQuotedHitKeys] = useState<Record<string, boolean>>(
    {},
  );
  const [aiSynthesisText, setAiSynthesisText] = useState<string>("");
  const [aiSynthesizing, setAiSynthesizing] = useState<boolean>(false);

  const indexAbortRef = useRef<AbortController | null>(null);
  const autoIndexedIdsRef = useRef<string>("");

  const effectiveProjectID =
    selectedProject?.id ??
    chrome.projects?.selected?.id ??
    chrome.projects?.selectedID ??
    chrome.projectID ??
    DEFAULT_PROJECT_ID;

  // Project Lookup History Snapshots & Incremental Watch State
  const [lookupSnapshots, setLookupSnapshots] = useState<PaperLookupSnapshot[]>(
    () => listLookupSnapshots(effectiveProjectID),
  );
  const [activeSnapshotId, setActiveSnapshotId] = useState<string | null>(null);
  const [incrementalWatching, setIncrementalWatching] =
    useState<boolean>(false);
  const [incrementalNewKeys, setIncrementalNewKeys] = useState<string[]>([]);

  // Citation Snowballing Drawer State
  const [snowballOpen, setSnowballOpen] = useState<boolean>(
    Boolean(initialSnowballResponse),
  );
  const [snowballLoading, setSnowballLoading] = useState<boolean>(false);
  const [snowballResponse, setSnowballResponse] =
    useState<PublicPaperSnowballResponse | null>(
      initialSnowballResponse ?? null,
    );
  const [snowballSeedTitles, setSnowballSeedTitles] = useState<string[]>([]);

  // Persistent IndexedDB PDF Cache Stats
  const [pdfCacheStats, setPdfCacheStats] = useState<PdfPageCacheStats | null>(
    null,
  );

  // Batch Bibliography Verifier State (Tab 4)
  const [bibRawInput, setBibRawInput] = useState<string>("");
  const [bibVerifying, setBibVerifying] = useState<boolean>(false);
  const [bibVerifyResponse, setBibVerifyResponse] =
    useState<PublicBibliographyVerifyResponse | null>(
      initialBibVerifyResponse ?? null,
    );
  const bibFileInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceRootRef = useRef<HTMLDivElement | null>(null);
  const webSearchInputRef = useRef<HTMLInputElement | null>(null);
  const localSearchInputRef = useRef<HTMLInputElement | null>(null);
  const bibTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const disciplineTemplates = useMemo(
    () => listLookupDisciplineTemplates(),
    [],
  );

  const [projectMeasuredPoints, setProjectMeasuredPoints] = useState<
    readonly MeasuredExperimentPoint[]
  >([]);

  useEffect(() => {
    let active = true;
    void loadProjectMeasuredPoints({ projectId: effectiveProjectID })
      .then((pts) => {
        if (active) {
          setProjectMeasuredPoints(pts);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [effectiveProjectID]);

  useEffect(() => {
    setLookupSnapshots(listLookupSnapshots(effectiveProjectID));
    setActiveSnapshotId(null);
    setIncrementalNewKeys([]);
  }, [effectiveProjectID]);

  // Hydrate persistent IndexedDB PDF page cache immediately on cold restart (< 10 ms)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const hydrated = await hydratePdfPageCacheFromIndexedDB(papers);
      if (cancelled) return;
      if (hydrated > 0) {
        setIndexTick((v) => v + 1);
      }
      const stats = await getPdfPageCacheStats();
      if (!cancelled) {
        setPdfCacheStats(stats);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [papers, indexTick]);

  // Keep matrix selection valid as library papers load or change, preserving `pub:` public items!
  useEffect(() => {
    setSelectedMatrixIds((prev) => {
      const valid = prev.filter(
        (id) => id.startsWith("pub:") || papers.some((p) => p.id === id),
      );
      if (valid.length > 0) return valid;
      if (papers.length === 0) return prev;
      return papers.slice(0, Math.min(4, papers.length)).map((p) => p.id);
    });
  }, [papers]);

  // Load LiteratureStore bibliographic records when available
  useEffect(() => {
    const listRecords =
      literature?.listRecords ??
      (typeof window !== "undefined"
        ? window.illuminate?.literature?.listRecords
        : undefined);
    if (!listRecords) return;
    let active = true;
    void listRecords()
      .then((records) => {
        if (active && Array.isArray(records)) {
          setLiteratureRecords(records);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [literature]);

  const resolvePdfReader = useCallback(():
    | ((paperId: string) => Promise<Uint8Array>)
    | undefined => {
    if (typeof pdf?.read === "function") return (id: string) => pdf.read(id);
    const globalRead =
      typeof window !== "undefined" ? window.illuminate?.pdf?.read : undefined;
    if (typeof globalRead === "function") {
      return (id: string) => globalRead(id);
    }
    return undefined;
  }, [pdf]);

  const runFullTextIndex = useCallback(
    async (forceRefresh: boolean) => {
      const readPdfBytes = resolvePdfReader();
      if (!readPdfBytes || !desktopAvailable || papers.length === 0) {
        setIndexTick((v) => v + 1);
        if (forceRefresh && (!desktopAvailable || !readPdfBytes)) {
          setFeedbackBanner(
            "当前为预览或离线题录环境，已自动索引所有论文的导读摘要、概念、题录与研究笔记。",
          );
        }
        return;
      }

      indexAbortRef.current?.abort();
      const controller = new AbortController();
      indexAbortRef.current = controller;
      setIndexing(true);
      const targetCount = Math.min(25, papers.length);
      setIndexProgress({ done: 0, total: targetCount });

      try {
        const result = await indexPapersBatch(papers, readPdfBytes, {
          maxPapers: 25,
          forceRefresh,
          signal: controller.signal,
          onProgress: (done, total) => {
            setIndexProgress({ done, total });
            setIndexTick((v) => v + 1);
          },
        });
        if (!controller.signal.aborted) {
          setIndexTick((v) => v + 1);
          if (forceRefresh) {
            setFeedbackBanner(
              `已完成全文索引刷新：共缓存 ${result.stats.indexedPdfCount}/${result.stats.totalPapers} 篇 PDF（${result.stats.totalIndexedPages} 页原文）。`,
            );
          }
        }
      } catch {
        // Ignore abort on unmount or re-trigger
      } finally {
        if (indexAbortRef.current === controller) {
          setIndexing(false);
        }
      }
    },
    [desktopAvailable, papers, resolvePdfReader],
  );

  // Automatic background indexing of up to 25 local PDFs on open
  useEffect(() => {
    if (papers.length === 0) return;
    const signature = papers
      .slice(0, 25)
      .map((p) => `${p.id}:${p.pageCount}`)
      .join("|");
    if (autoIndexedIdsRef.current === signature) return;
    autoIndexedIdsRef.current = signature;
    void runFullTextIndex(false);
  }, [papers, runFullTextIndex]);

  useEffect(() => {
    return () => {
      indexAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!feedbackBanner) {
      setShowSettingsActionInBanner(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setFeedbackBanner("");
      setShowSettingsActionInBanner(false);
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner]);

  const indexStats = useMemo(() => {
    void indexTick;
    return getPaperLookupIndexStats(papers);
  }, [papers, indexTick]);

  const parsedWebYearFrom = useMemo(() => {
    const num = Number(webYearFromInput.trim());
    return webYearFromInput.trim() && Number.isInteger(num) && num > 1500
      ? num
      : undefined;
  }, [webYearFromInput]);

  const parsedWebYearTo = useMemo(() => {
    const num = Number(webYearToInput.trim());
    return webYearToInput.trim() && Number.isInteger(num) && num > 1500
      ? num
      : undefined;
  }, [webYearToInput]);

  const parsedYearFrom = useMemo(() => {
    const num = Number(yearFromInput.trim());
    return yearFromInput.trim() && Number.isInteger(num) && num > 1500
      ? num
      : undefined;
  }, [yearFromInput]);

  const parsedYearTo = useMemo(() => {
    const num = Number(yearToInput.trim());
    return yearToInput.trim() && Number.isInteger(num) && num > 1500
      ? num
      : undefined;
  }, [yearToInput]);

  const togglePublicSource = useCallback((sourceId: PublicAcademicSourceID) => {
    setEnabledSources((prev) => {
      if (prev.includes(sourceId)) {
        if (prev.length <= 1) {
          setFeedbackBanner("请至少保留 1 个公开学术接口用于检索。");
          return prev;
        }
        return prev.filter((id) => id !== sourceId);
      }
      return [...prev, sourceId];
    });
  }, []);

  const handleCancelPublicWebLookup = useCallback(() => {
    webLookupTokenRef.current += 1;
    setWebSearching(false);
    setWebStageLabel("");
    setFeedbackBanner("已停止本次公开学术接口查阅请求。");
  }, []);

  const handleRunPublicWebLookup = useCallback(
    async (overrideGoal?: string) => {
      const targetGoal = (overrideGoal ?? webQuery).trim();
      if (!targetGoal) {
        setFeedbackBanner("请输入研究课题、科学问题、关键词或 DOI 后开始查阅。");
        return;
      }
      if (overrideGoal !== undefined) {
        setWebQuery(overrideGoal);
      }

      const token = ++webLookupTokenRef.current;
      const aiClient =
        ai ?? (typeof window !== "undefined" ? window.illuminate?.ai : undefined);

      setWebSearching(true);
      setWebSynthesisUsedAI(false);
      setWebFilterText("");
      setFetchErrorMap({});
      setWebStageLabel("步骤 1/4：正在拆解多角度互补学术检索式…");

      try {
        const plan = await planAutonomousLookupQueries(
          targetGoal,
          aiClient,
          preferences?.provider,
        );
        if (token !== webLookupTokenRef.current) return;
        setWebPlannedQueries(plan.queries);
        setWebStrategyNote(plan.strategyNote);
        setWebPlannerUsedAI(plan.usedAI);

        setWebStageLabel(
          `步骤 2/4：正在并发请求 ${enabledSources.length} 大公开学术接口（${plan.queries.length} 路检索词）…`,
        );

        const response = await runPublicPaperLookupClient(
          {
            query: targetGoal,
            expandedQueries: plan.queries,
            sources: enabledSources,
            openAccessOnly: webOpenAccessOnly,
            yearFrom: parsedWebYearFrom,
            yearTo: parsedWebYearTo,
            limit: 18,
            includeFullTextSnippets: true,
          },
          {
            literature: literature as PublicLiteratureCapableAPI | undefined,
            localPapers: papers,
            literatureRecords,
          },
        );
        if (token !== webLookupTokenRef.current) return;

        setWebResponse(response);
        if (response.items.length > 0) {
          setPinnedPublicItems((prev) => {
            const next = { ...prev };
            for (const item of response.items) {
              next[item.id] = item;
            }
            return next;
          });
        }

        const savedSnap = saveLookupSnapshot({
          projectId: effectiveProjectID,
          query: targetGoal,
          response,
          selectedMatrixIds,
        });
        setActiveSnapshotId(savedSnap.id);
        setLookupSnapshots(listLookupSnapshots(effectiveProjectID));
        setIncrementalNewKeys([]);

        setWebStageLabel("步骤 4/4：正在生成带真实引文与 DOI 校验的查阅综述…");
        const deterministicBrief = buildDeterministicPublicLookupBrief(
          targetGoal,
          response.items,
        );
        setWebSynthesisMarkdown(deterministicBrief);
        setWebStageLabel("");
      } catch (cause) {
        if (token !== webLookupTokenRef.current) return;
        setWebStageLabel("");
        setFeedbackBanner(
          cause instanceof Error
            ? `公开接口查阅出错：${cause.message}`
            : "公开接口查阅未完成，请检查网络连接。",
        );
      } finally {
        if (token === webLookupTokenRef.current) {
          setWebSearching(false);
        }
      }
    },
    [
      ai,
      enabledSources,
      literature,
      literatureRecords,
      papers,
      parsedWebYearFrom,
      parsedWebYearTo,
      preferences?.provider,
      webOpenAccessOnly,
      webQuery,
    ],
  );

  // Consume cross-module navigation payloads (from Chat `/lookup`, `open_workspace`, or `StudyPapers`)
  useEffect(() => {
    if (!navigationRequest) return;
    const reqToken = navigationRequest.requestToken ?? 1;
    if (handledNavTokenRef.current === reqToken) return;
    handledNavTokenRef.current = reqToken;

    const nextTab = navigationRequest.tab ?? "web-lookup";
    setActiveTab(nextTab);
    if (navigationRequest.query?.trim()) {
      const q = navigationRequest.query.trim();
      if (nextTab === "lookup") {
        setQuery(q);
      } else {
        setWebQuery(q);
        if (navigationRequest.autoRun !== false) {
          void handleRunPublicWebLookup(q);
        }
      }
    }
  }, [navigationRequest, handleRunPublicWebLookup]);

  const handleRunAiWebSynthesis = useCallback(async () => {
    if (!webResponse || webResponse.items.length === 0) return;
    const aiConfigured = await hasConfiguredAiProvider(preferences?.provider);
    if (!aiConfigured) {
      setShowSettingsActionInBanner(true);
      setFeedbackBanner(
        "当前尚未保存 AI 模型 API Key，已为您展示零幻觉离线结构化综述；配置模型后可启用 AI 深度综述。",
      );
      return;
    }
    const aiClient =
      ai ?? (typeof window !== "undefined" ? window.illuminate?.ai : undefined);
    setWebSynthesizingAI(true);
    try {
      const result = await synthesizePublicLookupBrief(
        webResponse.query,
        webResponse.items,
        aiClient,
      );
      setWebSynthesisMarkdown(result.markdown);
      setWebSynthesisUsedAI(result.usedAI);
      if (!result.usedAI) {
        setShowSettingsActionInBanner(true);
        setFeedbackBanner(
          "AI 深度综述未返回结果，已保留零幻觉离线结构化查阅综述。",
        );
      } else {
        setFeedbackBanner("已完成 AI 深度查阅综述（全部引文通过真实 DOI 守卫校验）。");
      }
    } finally {
      setWebSynthesizingAI(false);
    }
  }, [ai, preferences?.provider, webResponse]);

  const handleExportWebLookupReport = useCallback(() => {
    if (!webResponse) return;
    const bib = formatAcademicCitationBatch(
      webResponse.items.map(publicLookupItemToCitationInput),
      citationStyle,
    );
    const traceLines = webResponse.traces.map(
      (t) =>
        `- **${PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[t.source] ?? t.source}** (\`${t.query}\`): ${TRACE_STATUS_LABELS[t.status]} · ${t.count} 条 · ${t.durationMs} ms`,
    );
    const reportMd = [
      `# 公开学术接口论文查阅报告：${webResponse.query}`,
      "",
      `- **查阅时间**：${new Date().toLocaleString("zh-CN")}`,
      `- **多路检索词**：${webResponse.executedQueries.map((q) => `\`${q}\``).join("、")}`,
      `- **融合去重结果**：${webResponse.deduplicatedCount} 篇（原始命中 ${webResponse.totalRawHits} 条，开放全文 OA ${webResponse.openAccessCount} 篇，总耗时 ${webResponse.durationMs} ms）`,
      "",
      "## 一、五源并发检索轨迹",
      "",
      ...(traceLines.length > 0 ? traceLines : ["- 本地缓存回执"]),
      "",
      "## 二、查阅综述与核心发现",
      "",
      webSynthesisMarkdown.trim(),
      "",
      `## 三、核验参考文献（${CITATION_STYLE_LABELS[citationStyle]}）`,
      "",
      bib,
      "",
    ].join("\n");
    downloadText("公开接口论文查阅报告.md", reportMd);
  }, [citationStyle, webResponse, webSynthesisMarkdown]);

  const handleOpenLocalPaperReader = useCallback(
    (paperId: string, pageNumber = 1, searchQuery?: string, folderId?: string) => {
      if (paperId.startsWith("lit:")) {
        const rec = literatureRecords.find((r) => `lit:${r.id}` === paperId);
        if (rec && onOpenInLiterature) {
          onOpenInLiterature(rec.doi || rec.title);
        }
        return;
      }
      if (paperId.startsWith("pub:")) {
        const pubItem = pinnedPublicItems[paperId.slice(4)];
        if (pubItem) {
          const localMatch =
            fetchedPreviewMap[pubItem.id] ??
            pubItem.localPreviewPaperId ??
            findMatchingLocalPaperForLookupItem(
              pubItem,
              papers,
              literatureRecords,
            )?.id;
          if (localMatch) {
            onOpenPaper?.(localMatch);
            dispatchOpenPaperAtPage({
              paperId: localMatch,
              pageNumber: Math.max(1, pageNumber),
            });
            return;
          }
        }
        setActiveTab("web-lookup");
        setFeedbackBanner(
          "该文献尚未下载本地 PDF，可在「全网公开接口查阅」卡片点击「公开接口取全文并精读」一键拉取。",
        );
        return;
      }
      onOpenPaper?.(paperId);
      dispatchOpenPaperAtPage({
        paperId,
        pageNumber: Math.max(1, pageNumber),
        ...(searchQuery ? { searchQuery: searchQuery.slice(0, 80) } : {}),
        ...(folderId ? { folderId } : {}),
      });
    },
    [
      fetchedPreviewMap,
      literatureRecords,
      onOpenInLiterature,
      onOpenPaper,
      papers,
      pinnedPublicItems,
    ],
  );

  const handleFetchPublicPdfAndRead = useCallback(
    async (item: PublicLookupPaperItem) => {
      const existingLocalId =
        fetchedPreviewMap[item.id] ??
        item.localPreviewPaperId ??
        findMatchingLocalPaperForLookupItem(item, papers, literatureRecords)?.id;

      if (existingLocalId) {
        handleOpenLocalPaperReader(
          existingLocalId,
          1,
          webResponse?.query?.slice(0, 60),
        );
        return;
      }

      const fetchPdfFn =
        (literature as PublicLiteratureCapableAPI | undefined)?.publicFetchPdf ??
        (typeof window !== "undefined"
          ? (
              window.illuminate?.literature as
                | PublicLiteratureCapableAPI
                | undefined
            )?.publicFetchPdf
          : undefined);

      if (typeof fetchPdfFn !== "function") {
        const safeUrl = buildSafeExternalPaperUrl(item);
        if (safeUrl && typeof window !== "undefined") {
          window.open(safeUrl, "_blank", "noopener,noreferrer");
          setFeedbackBanner(
            "当前为浏览器预览环境，已在新标签页打开论文公开原文页（Windows 桌面版支持一键拉取 PDF 直接在阅读器精读）。",
          );
        } else {
          setFeedbackBanner(
            "当前预览环境未连接桌面 PDF 下载通道，请使用 Windows 桌面版一键拉取公开 PDF 精读。",
          );
        }
        return;
      }

      setFetchingPdfIds((prev) => ({ ...prev, [item.id]: true }));
      setFetchErrorMap((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });

      try {
        const result = await fetchPdfFn({
          doi: item.doi,
          arxivId: item.arxivId,
          pmcid: item.pmcid,
          title: item.title,
          authors: item.authors,
          journal: item.journal,
          year: item.year,
          openAccessPdfUrl: item.openAccessPdfUrl,
          importToPreview: true,
        });

        if (result.ok && result.previewPaperId) {
          const previewPaperId = result.previewPaperId;
          setFetchedPreviewMap((prev) => ({
            ...prev,
            [item.id]: previewPaperId,
          }));
          setFeedbackBanner(
            `已通过公开开放获取渠道（${result.source ?? "OA"}）拉取全文 PDF 并导入资料库，正在打开阅读器精读…`,
          );
          onOpenPaper?.(previewPaperId);
          dispatchOpenPaperAtPage({
            paperId: previewPaperId,
            pageNumber: 1,
            ...(webResponse?.query
              ? { searchQuery: webResponse.query.slice(0, 60) }
              : {}),
          });
        } else {
          const errMsg =
            result.error ??
            "当前公开开放获取渠道暂未提供该论文的直接 PDF，可点击「打开 DOI 原文页」核对。";
          setFetchErrorMap((prev) => ({ ...prev, [item.id]: errMsg }));
          setFeedbackBanner(errMsg);
        }
      } catch (cause) {
        const errMsg =
          cause instanceof Error ? cause.message : "拉取公开 PDF 失败。";
        setFetchErrorMap((prev) => ({ ...prev, [item.id]: errMsg }));
        setFeedbackBanner(errMsg);
      } finally {
        setFetchingPdfIds((prev) => ({ ...prev, [item.id]: false }));
      }
    },
    [
      fetchedPreviewMap,
      handleOpenLocalPaperReader,
      literature,
      literatureRecords,
      onOpenPaper,
      papers,
      webResponse?.query,
    ],
  );

  // Aggregate per-source trace summaries for Step 2 trace UI
  const sourceTraceSummary = useMemo(() => {
    const traces = webResponse?.traces ?? [];
    const queried = webResponse?.sourcesQueried ?? enabledSources;
    return PUBLIC_ACADEMIC_SOURCES.map((src) => {
      const matching = traces.filter((t) => t.source === src.id);
      const isEnabled = queried.includes(src.id);
      const totalHits = matching.reduce((acc, t) => acc + t.count, 0);
      const maxDurationMs =
        matching.length > 0
          ? Math.max(...matching.map((t) => t.durationMs))
          : 0;
      const hasOk = matching.some((t) => t.status === "ok");
      const status: PublicSourceTraceEntry["status"] | "idle" =
        matching.length === 0
          ? "idle"
          : hasOk
            ? "ok"
            : matching[0]!.status;
      return {
        ...src,
        shortLabel: PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[src.id],
        isEnabled,
        callCount: matching.length,
        totalHits,
        maxDurationMs,
        status,
      };
    });
  }, [enabledSources, webResponse]);

  const webHighlightKeywords = useMemo(() => {
    const raw = [
      webResponse?.query ?? webQuery,
      ...(webResponse?.executedQueries ?? []),
    ].join(" ");
    return [
      ...new Set(
        raw
          .split(/[\s,，;；/()]+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 2),
      ),
    ].slice(0, 12);
  }, [webQuery, webResponse]);

  const displayedWebItems = useMemo<
    ReadonlyArray<{ item: PublicLookupPaperItem; originalRank: number }>
  >(() => {
    if (!webResponse) return [];
    const filterNorm = webFilterText.trim().toLowerCase();
    const indexed = webResponse.items.map((item, idx) => ({
      item,
      originalRank: idx + 1,
    }));
    const filtered = filterNorm
      ? indexed.filter(({ item }) => {
          const hay = [
            item.title,
            item.authors.join(" "),
            item.journal ?? "",
            item.doi ?? "",
            item.year ? String(item.year) : "",
            item.abstract ?? "",
          ]
            .join(" ")
            .toLowerCase();
          return hay.includes(filterNorm);
        })
      : indexed;

    if (webSortBy === "relevance") return filtered;
    return [...filtered].sort((a, b) => {
      if (webSortBy === "citations") {
        return (
          (b.item.citationCount ?? -1) - (a.item.citationCount ?? -1) ||
          a.originalRank - b.originalRank
        );
      }
      if (webSortBy === "year") {
        return (
          (b.item.year ?? 0) - (a.item.year ?? 0) ||
          a.originalRank - b.originalRank
        );
      }
      // "oa"
      return (
        Number(b.item.isOpenAccess) - Number(a.item.isOpenAccess) ||
        a.originalRank - b.originalRank
      );
    });
  }, [webFilterText, webResponse, webSortBy]);

  const allKnownPublicItems = useMemo<readonly PublicLookupPaperItem[]>(() => {
    const map = new Map<string, PublicLookupPaperItem>();
    for (const item of Object.values(pinnedPublicItems)) {
      map.set(item.id, item);
    }
    for (const item of webResponse?.items ?? []) {
      map.set(item.id, item);
    }
    return [...map.values()];
  }, [pinnedPublicItems, webResponse]);

  const passageHits = useMemo<readonly PaperPassageHit[]>(() => {
    void indexTick;
    if (!query.trim()) return [];
    const favoritesOnly = scopeFilter === "__favorites__";
    const folderID =
      scopeFilter !== "__all__" && scopeFilter !== "__favorites__"
        ? scopeFilter
        : undefined;
    return searchAcrossPapers(
      papers,
      query,
      {
        folderID,
        favoritesOnly,
        yearFrom: parsedYearFrom,
        yearTo: parsedYearTo,
        includeLiteratureRecords,
        limit: 80,
        maxHitsPerPaper: 6,
      },
      literatureRecords,
    );
  }, [
    papers,
    query,
    scopeFilter,
    parsedYearFrom,
    parsedYearTo,
    includeLiteratureRecords,
    literatureRecords,
    indexTick,
  ]);

  const matrixRows = useMemo(() => {
    void indexTick;
    if (selectedMatrixIds.length === 0) return [];
    return buildPaperComparisonMatrix(papers, {
      selectedPaperIds: selectedMatrixIds,
      literatureRecords,
      publicLookupItems: allKnownPublicItems,
    });
  }, [
    papers,
    selectedMatrixIds,
    literatureRecords,
    allKnownPublicItems,
    indexTick,
  ]);

  const formattedBibliography = useMemo(() => {
    if (matrixRows.length === 0) return "";
    return formatAcademicCitationBatch(
      matrixRows.map(comparisonRowToCitationInput),
      citationStyle,
    );
  }, [matrixRows, citationStyle]);

  const handleQuoteToPaperNote = useCallback(
    (hit: PaperPassageHit, hitKey: string) => {
      const targetPaper = papers.find((p) => p.id === hit.paperId);
      if (!targetPaper || !onSaveNotes) {
        setFeedbackBanner(
          "该条目尚未导入为本地 PDF 论文，暂不支持直接写入单篇阅读笔记。",
        );
        return;
      }
      const pageBadge = hit.pageNumber ? ` [p.${hit.pageNumber}]` : "";
      const verbatim = `${hit.snippetBefore}${hit.matchedText}${hit.snippetAfter}`
        .replace(/\s+/g, " ")
        .trim();
      const quoteBlock = `> ${verbatim}${pageBadge}\n— 查阅词：\`${query.trim()}\``;
      const existing = targetPaper.notes?.trim() ?? "";
      const nextNotes = existing ? `${existing}\n\n${quoteBlock}` : quoteBlock;
      onSaveNotes(targetPaper.id, nextNotes);
      setQuotedHitKeys((prev) => ({ ...prev, [hitKey]: true }));
      setFeedbackBanner(
        `已将原文片段${pageBadge} 摘录至《${scrub(targetPaper.title)}》研究笔记。`,
      );
    },
    [onSaveNotes, papers, query, scrub],
  );

  const toggleMatrixPaper = useCallback(
    (matrixId: string, pubItem?: PublicLookupPaperItem) => {
      if (pubItem) {
        setPinnedPublicItems((prev) => ({ ...prev, [pubItem.id]: pubItem }));
      }
      setSelectedMatrixIds((prev) => {
        if (prev.includes(matrixId)) {
          return prev.filter((id) => id !== matrixId);
        }
        if (prev.length >= 8) {
          setFeedbackBanner(
            "横向对比矩阵最多同时勾选 8 篇论文，以保证表格清晰可读。",
          );
          return prev;
        }
        return [...prev, matrixId];
      });
    },
    [],
  );

  const deterministicCrossSynthesis = useMemo(() => {
    if (matrixRows.length === 0) return "";
    const years = matrixRows
      .map((r) => r.year)
      .filter((y): y is number => typeof y === "number");
    const yearSpan =
      years.length >= 2
        ? `${Math.min(...years)}–${Math.max(...years)} 年`
        : years.length === 1
          ? `${years[0]} 年`
          : "年份待补充";

    const conceptFreq = new Map<string, number>();
    for (const row of matrixRows) {
      for (const c of row.keyConcepts) {
        conceptFreq.set(c, (conceptFreq.get(c) ?? 0) + 1);
      }
    }
    const sharedConcepts = Array.from(conceptFreq.entries())
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `${name}（${count} 篇共享）`);

    const papersWithMetrics = matrixRows.filter(
      (r) => r.detectedMetrics.length > 0,
    );
    const publicRowCount = matrixRows.filter(
      (r) => r.sourceType === "public-lookup",
    ).length;

    const lines = [
      `**离线确定性横向归纳**（共对比 **${matrixRows.length}** 篇文献${
        publicRowCount > 0 ? `，含 ${publicRowCount} 篇公开接口实时检索文献` : ""
      }，时间跨度：${yearSpan}）：`,
      sharedConcepts.length > 0
        ? `- **跨篇共享核心概念**：${sharedConcepts.slice(0, 6).join("、")}`
        : "- **核心概念分布**：各篇侧重不同子方向（详见下表「核心概念」列）",
      papersWithMetrics.length > 0
        ? `- **原文定量证据覆盖**：已在 ${papersWithMetrics.length}/${matrixRows.length} 篇文献中提取实测产率/选择性/反应条件指标（本地 PDF 点击任意 \`[p.X]\` 可直达原页核对）。`
        : "- **原文定量证据覆盖**：当前所选文献暂未检出数值型指标，可拉取 OA PDF 或点击右上角「建立/刷新全文索引」提取全文页码。",
    ];
    return lines.join("\n");
  }, [matrixRows]);

  const handleRunAiComparison = useCallback(async () => {
    const aiClient =
      ai ?? (typeof window !== "undefined" ? window.illuminate?.ai : undefined);
    if (!aiClient || matrixRows.length < 2) {
      setAiSynthesisText(deterministicCrossSynthesis);
      return;
    }
    const aiConfigured = await hasConfiguredAiProvider(preferences?.provider);
    if (!aiConfigured) {
      setAiSynthesisText(deterministicCrossSynthesis);
      setShowSettingsActionInBanner(true);
      setFeedbackBanner(
        "当前尚未保存 AI 模型 API Key，已展示确定性跨篇证据概览；配置模型后可启用 AI 深度归纳对比。",
      );
      return;
    }

    setAiSynthesizing(true);
    setAiSynthesisText("");
    try {
      const { buildAcademicSystemPrompt } = await import("../ai/paperAI");
      const evidencePayload = matrixRows
        .map((row, idx) => {
          const metrics =
            row.detectedMetrics.length > 0
              ? row.detectedMetrics.join("; ")
              : "未检出定量数值";
          return [
            `### 文献 ${idx + 1}: ${row.title}`,
            `- 作者/期刊/年份/DOI: ${row.authorsLabel} | ${row.journal ?? "未知期刊"} | ${row.year ?? "n.d."} | ${row.doi ?? "无 DOI"}`,
            `- 核心摘要: ${row.coreSummary}`,
            `- 原文定量指标与实验条件: ${metrics}`,
            `- 核心概念: ${row.keyConcepts.join("、") || "无"}`,
          ].join("\n");
        })
        .join("\n\n");

      const prompt = [
        "请基于以下多篇论文已提取的真实摘要与定量实验指标，撰写结构化横向对比归纳（约 350–550 字）：",
        "1. **研究方法与催化/体系路线差异**；",
        "2. **关键定量指标（产率、选择性、转化率、温和度等）横向优劣对比**（严格保留原文数值与 [p.页码] 标记，严禁编造任何未给出的数值或文献）；",
        "3. **对当前实验设计的启发与待验证空白**。",
        "",
        evidencePayload,
      ].join("\n");

      const generated = await aiClient.generate(
        buildAcademicSystemPrompt(preferences ?? defaultPreferences),
        [{ role: "user", content: prompt }],
        2_400,
      );
      setAiSynthesisText(generated.trim() || deterministicCrossSynthesis);
    } catch (cause) {
      setAiSynthesisText(
        `${deterministicCrossSynthesis}\n\n> AI 深度归纳未能完成：${
          cause instanceof Error ? cause.message : "请检查模型连接设置"
        }`,
      );
    } finally {
      setAiSynthesizing(false);
    }
  }, [ai, deterministicCrossSynthesis, matrixRows, preferences]);

  const handleCancelAiComparison = useCallback(() => {
    const aiClient =
      ai ?? (typeof window !== "undefined" ? window.illuminate?.ai : undefined);
    void aiClient?.cancel();
    setAiSynthesizing(false);
  }, [ai]);

  const handleSaveMatrixToProjectNote = useCallback(async () => {
    if (matrixRows.length === 0) return;
    const md = [
      exportComparisonMatrixMarkdown(matrixRows, citationStyle).trim(),
      aiSynthesisText
        ? `\n\n## 横向归纳总结\n\n${aiSynthesisText.trim()}\n`
        : "",
    ].join("");
    const title = `多篇论文横向对比（${matrixRows.length} 篇 · ${new Date().toLocaleDateString("zh-CN")}）`;
    try {
      await saveResearchNote(effectiveProjectID, title, md);
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("illuminate:workspace-documents-changed", {
            detail: { namespace: "notes", projectID: effectiveProjectID },
          }),
        );
      }
      setFeedbackBanner(
        `已将横向对比表与参考文献存入当前项目研究笔记：《${title}》。`,
      );
    } catch (cause) {
      setFeedbackBanner(
        cause instanceof Error ? cause.message : "保存项目研究笔记失败。",
      );
    }
  }, [aiSynthesisText, citationStyle, effectiveProjectID, matrixRows]);

  const handleCopyAllCitations = useCallback(async () => {
    if (!formattedBibliography) return;
    try {
      await navigator.clipboard.writeText(formattedBibliography);
      setFeedbackBanner(
        `已复制全部 ${matrixRows.length} 篇 ${CITATION_STYLE_LABELS[citationStyle]} 标准引文到剪贴板。`,
      );
    } catch {
      setFeedbackBanner(
        "浏览器环境限制剪贴板访问，请使用右侧「下载引文文件」导出。",
      );
    }
  }, [citationStyle, formattedBibliography, matrixRows.length]);

  const handleDownloadCitations = useCallback(() => {
    if (!formattedBibliography) return;
    const ext =
      citationStyle === "bibtex"
        ? "bib"
        : citationStyle === "ris"
          ? "ris"
          : citationStyle === "csljson"
            ? "json"
            : "txt";
    const mime =
      citationStyle === "bibtex"
        ? "application/x-bibtex;charset=utf-8"
        : citationStyle === "ris"
          ? "application/x-research-info-systems;charset=utf-8"
          : citationStyle === "csljson"
            ? "application/json;charset=utf-8"
            : "text/plain;charset=utf-8";
    downloadText(
      `illuminate-citations-${citationStyle}.${ext}`,
      formattedBibliography,
      mime,
    );
  }, [citationStyle, formattedBibliography]);

  const handleForceRefreshPdfCache = useCallback(async () => {
    await clearPersistentPdfPageCache();
    const stats = await getPdfPageCacheStats();
    setPdfCacheStats(stats);
    await runFullTextIndex(true);
  }, [runFullTextIndex]);

  const handleRestoreSnapshot = useCallback((snap: PaperLookupSnapshot) => {
    setActiveSnapshotId(snap.id);
    setWebQuery(snap.query);
    setWebPlannedQueries(snap.response.executedQueries);
    setWebResponse(snap.response);
    setWebSynthesisMarkdown(
      buildDeterministicPublicLookupBrief(snap.query, snap.response.items),
    );
    setWebSynthesisUsedAI(false);
    setIncrementalNewKeys([]);
    setPinnedPublicItems((prev) => {
      const next = { ...prev };
      for (const it of snap.response.items) {
        next[it.id] = it;
      }
      return next;
    });
    if (snap.selectedMatrixIds.length > 0) {
      setSelectedMatrixIds([...snap.selectedMatrixIds]);
    }
    setFeedbackBanner(
      `已恢复历史查阅快照《${snap.query}》（共 ${snap.response.items.length} 篇文献）。`,
    );
  }, []);

  const handleTogglePinSnapshot = useCallback(
    (snapshotId: string) => {
      const next = togglePinLookupSnapshot(effectiveProjectID, snapshotId);
      setLookupSnapshots(next);
    },
    [effectiveProjectID],
  );

  const handleDeleteSnapshot = useCallback(
    (snapshotId: string) => {
      const next = deleteLookupSnapshot(effectiveProjectID, snapshotId);
      setLookupSnapshots(next);
      if (activeSnapshotId === snapshotId) {
        setActiveSnapshotId(null);
      }
    },
    [activeSnapshotId, effectiveProjectID],
  );

  const handleRunIncrementalWatch = useCallback(
    async (explicitSnap?: PaperLookupSnapshot) => {
      const targetSnap =
        explicitSnap ??
        lookupSnapshots.find((s) => s.id === activeSnapshotId) ??
        lookupSnapshots[0];
      const targetQuery = (
        targetSnap?.query ??
        webResponse?.query ??
        webQuery
      ).trim();
      if (!targetQuery) {
        setFeedbackBanner("请先执行一次查阅或选择一条历史快照后再进行增量查新。");
        return;
      }

      const baseline: ReadonlyArray<PublicLookupPaperItem | string> = targetSnap
        ? [...targetSnap.seenPaperKeys, ...targetSnap.response.items]
        : (webResponse?.items ?? []);

      setIncrementalWatching(true);
      try {
        const freshResponse = await runPublicPaperLookupClient(
          {
            query: targetQuery,
            expandedQueries:
              targetSnap?.response.executedQueries ??
              (webPlannedQueries.length > 0 ? webPlannedQueries : undefined),
            sources: enabledSources,
            openAccessOnly: webOpenAccessOnly,
            yearFrom: parsedWebYearFrom,
            yearTo: parsedWebYearTo,
            limit: 18,
            includeFullTextSnippets: true,
          },
          {
            literature: literature as PublicLiteratureCapableAPI | undefined,
            localPapers: papers,
            literatureRecords,
          },
        );

        const newKeys = computeIncrementalNewPaperKeys(
          baseline,
          freshResponse.items,
        );
        setIncrementalNewKeys(newKeys);
        setWebQuery(targetQuery);
        setWebResponse(freshResponse);
        setWebPlannedQueries(freshResponse.executedQueries);
        setWebSynthesisMarkdown(
          buildDeterministicPublicLookupBrief(targetQuery, freshResponse.items),
        );
        setPinnedPublicItems((prev) => {
          const next = { ...prev };
          for (const it of freshResponse.items) {
            next[it.id] = it;
          }
          return next;
        });

        const updatedSnap = saveLookupSnapshot({
          projectId: effectiveProjectID,
          snapshotId: targetSnap?.id,
          query: targetQuery,
          response: freshResponse,
          selectedMatrixIds,
          lastNewCount: newKeys.length,
        });
        setActiveSnapshotId(updatedSnap.id);
        setLookupSnapshots(listLookupSnapshots(effectiveProjectID));
        setFeedbackBanner(
          newKeys.length > 0
            ? `增量查新完成：新发现 ${newKeys.length} 篇文献（已在卡片标记 NEW）！`
            : "增量查新完成：当前课题暂无新增发表文献，题录已同步至最新状态。",
        );
      } catch (cause) {
        setFeedbackBanner(
          cause instanceof Error
            ? `增量查新出错：${cause.message}`
            : "增量查新未完成，请检查网络连接。",
        );
      } finally {
        setIncrementalWatching(false);
      }
    },
    [
      activeSnapshotId,
      effectiveProjectID,
      enabledSources,
      literature,
      literatureRecords,
      lookupSnapshots,
      papers,
      parsedWebYearFrom,
      parsedWebYearTo,
      selectedMatrixIds,
      webOpenAccessOnly,
      webPlannedQueries,
      webQuery,
      webResponse,
    ],
  );

  const incrementalNewKeySet = useMemo(
    () => new Set(incrementalNewKeys),
    [incrementalNewKeys],
  );

  // Active seeds for Snowballing toolbar trigger
  const selectedSnowballSeeds = useMemo<PublicSnowballSeed[]>(() => {
    const seeds: PublicSnowballSeed[] = [];
    const seen = new Set<string>();
    for (const matId of selectedMatrixIds) {
      if (matId.startsWith("pub:")) {
        const pubId = matId.slice(4);
        const found = allKnownPublicItems.find((it) => it.id === pubId);
        if (found && !seen.has(found.title)) {
          seen.add(found.title);
          seeds.push({
            id: found.id,
            title: found.title,
            doi: found.doi,
            openAlexId: found.openAlexId,
            pmid: found.pmid,
            arxivId: found.arxivId,
            referencedOpenAlexIds: found.referencedOpenAlexIds,
          });
        }
      } else {
        const localPaper = papers.find((p) => p.id === matId);
        if (localPaper) {
          const meta = resolvePaperMetadata(localPaper, literatureRecords);
          const matchedPub = allKnownPublicItems.find(
            (it) =>
              it.localPreviewPaperId === localPaper.id ||
              (meta.doi && it.doi === meta.doi),
          );
          if (!seen.has(meta.title)) {
            seen.add(meta.title);
            seeds.push({
              id: localPaper.id,
              title: meta.title,
              doi: meta.doi,
              openAlexId: matchedPub?.openAlexId,
              pmid: matchedPub?.pmid,
              arxivId: matchedPub?.arxivId,
              referencedOpenAlexIds: matchedPub?.referencedOpenAlexIds,
            });
          }
        }
      }
    }
    if (seeds.length > 0) return seeds.slice(0, 6);
    return (webResponse?.items ?? []).slice(0, 3).map((it) => ({
      id: it.id,
      title: it.title,
      doi: it.doi,
      openAlexId: it.openAlexId,
      pmid: it.pmid,
      arxivId: it.arxivId,
      referencedOpenAlexIds: it.referencedOpenAlexIds,
    }));
  }, [allKnownPublicItems, literatureRecords, papers, selectedMatrixIds, webResponse]);

  const handleRunSnowball = useCallback(
    async (seeds: readonly PublicSnowballSeed[]) => {
      if (seeds.length === 0) {
        setFeedbackBanner("请先检索或勾选至少 1 篇种子文献再执行引文滚雪球追踪。");
        return;
      }
      setSnowballOpen(true);
      setSnowballLoading(true);
      setSnowballSeedTitles(seeds.map((s) => s.title));
      try {
        const res = await runPublicPaperSnowballClient(
          {
            seeds,
            limitPerDirection: 8,
          },
          {
            literature: literature as PublicLiteratureCapableAPI | undefined,
            localPapers: papers,
            literatureRecords,
          },
        );
        setSnowballResponse(res);
      } catch (cause) {
        setFeedbackBanner(
          cause instanceof Error
            ? `引文追踪失败：${cause.message}`
            : "引文滚雪球追踪未完成。",
        );
      } finally {
        setSnowballLoading(false);
      }
    },
    [literature, literatureRecords, papers],
  );

  const handleMergeDiscoveredPaper = useCallback(
    (item: PublicLookupPaperItem) => {
      setPinnedPublicItems((prev) => ({ ...prev, [item.id]: item }));
      setWebResponse((prev) => {
        if (!prev) return prev;
        const exists = prev.items.some(
          (existing) =>
            existing.id === item.id ||
            (existing.doi && item.doi && existing.doi === item.doi),
        );
        if (exists) return prev;
        const nextItems = [...prev.items, item];
        return {
          ...prev,
          items: nextItems,
          deduplicatedCount: prev.deduplicatedCount + 1,
          openAccessCount: prev.openAccessCount + (item.isOpenAccess ? 1 : 0),
        };
      });
      const resolvedLocal =
        fetchedPreviewMap[item.id] ??
        item.localPreviewPaperId ??
        findMatchingLocalPaperForLookupItem(item, papers, literatureRecords)?.id;
      const matrixKey = resolvedLocal ?? `pub:${item.id}`;
      setSelectedMatrixIds((prev) => {
        if (prev.includes(matrixKey) || prev.includes(`pub:${item.id}`)) {
          return prev;
        }
        if (prev.length >= 8) {
          return [...prev.slice(1), matrixKey];
        }
        return [...prev, matrixKey];
      });
      setFeedbackBanner(`已将《${scrub(item.title)}》并入当前检索结果与横向对比集。`);
    },
    [fetchedPreviewMap, literatureRecords, papers, scrub],
  );

  const handleMergeWatchItems = useCallback(
    (incomingItems: readonly PublicLookupPaperItem[]) => {
      if (incomingItems.length === 0) return;

      setPinnedPublicItems((prev) => {
        const next = { ...prev };
        for (const item of incomingItems) {
          next[item.id] = item;
        }
        return next;
      });

      const currentResp = webResponseRef.current;
      const fallbackQuery =
        currentResp?.query ||
        webQuery.trim() ||
        incomingItems[0]?.matchedQueries[0] ||
        incomingItems[0]?.title ||
        "项目课题追踪新文献";

      const base: PublicPaperLookupResponse = currentResp ?? {
        query: fallbackQuery,
        executedQueries:
          webPlannedQueries.length > 0
            ? [...webPlannedQueries]
            : [fallbackQuery],
        sourcesQueried: [...enabledSources],
        items: [],
        traces: [],
        totalRawHits: 0,
        deduplicatedCount: 0,
        openAccessCount: 0,
        retractedOrAlertCount: 0,
        durationMs: 0,
      };

      const existingKeys = new Set(
        base.items.map((existing) => makeLookupPaperKey(existing)),
      );
      const newlyMerged: PublicLookupPaperItem[] = [];
      const newlyMergedKeys: string[] = [];

      for (const item of incomingItems) {
        const key = makeLookupPaperKey(item);
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          newlyMerged.push(item);
          newlyMergedKeys.push(key);
        }
      }

      if (newlyMerged.length > 0 || currentResp === null) {
        const nextItems = [...newlyMerged, ...base.items];
        const openAccessCount = nextItems.filter(
          (it) => it.isOpenAccess,
        ).length;
        const retractedOrAlertCount = nextItems.filter(
          (it) =>
            Boolean(it.isRetracted) ||
            Boolean(it.editorialAlerts && it.editorialAlerts.length > 0),
        ).length;
        const nextResp: PublicPaperLookupResponse = {
          ...base,
          items: nextItems,
          totalRawHits: Math.max(
            base.totalRawHits + newlyMerged.length,
            nextItems.length,
          ),
          deduplicatedCount: nextItems.length,
          openAccessCount,
          retractedOrAlertCount,
        };
        webResponseRef.current = nextResp;
        setWebResponse(nextResp);
        setWebSynthesisMarkdown(
          buildDeterministicPublicLookupBrief(nextResp.query, nextResp.items),
        );
      }

      if (newlyMergedKeys.length > 0) {
        setIncrementalNewKeys((prev) => {
          const keySet = new Set(prev);
          for (const k of newlyMergedKeys) {
            keySet.add(k);
          }
          return [...keySet];
        });
      }

      setSelectedMatrixIds((prev) => {
        let next = [...prev];
        for (const item of incomingItems) {
          const resolvedLocal =
            fetchedPreviewMap[item.id] ??
            item.localPreviewPaperId ??
            findMatchingLocalPaperForLookupItem(
              item,
              papers,
              literatureRecords,
            )?.id;
          const matrixKey = resolvedLocal ?? `pub:${item.id}`;
          if (!next.includes(matrixKey) && !next.includes(`pub:${item.id}`)) {
            next =
              next.length >= 8
                ? [...next.slice(1), matrixKey]
                : [...next, matrixKey];
          }
        }
        return next;
      });
    },
    [
      enabledSources,
      fetchedPreviewMap,
      literatureRecords,
      papers,
      webPlannedQueries,
      webQuery,
    ],
  );

  const handleMergeSingleWatchItem = useCallback(
    (item: PublicLookupPaperItem) => {
      handleMergeWatchItems([item]);
    },
    [handleMergeWatchItems],
  );

  const handleSendToKnowledgeNetwork = useCallback(() => {
    const localIdSet = new Set<string>();
    for (const matId of selectedMatrixIds) {
      if (!matId.startsWith("pub:") && !matId.startsWith("lit:")) {
        if (papers.some((p) => p.id === matId)) {
          localIdSet.add(matId);
        }
      } else if (matId.startsWith("pub:")) {
        const pub = allKnownPublicItems.find((it) => it.id === matId.slice(4));
        if (pub) {
          const loc =
            fetchedPreviewMap[pub.id] ??
            pub.localPreviewPaperId ??
            findMatchingLocalPaperForLookupItem(pub, papers, literatureRecords)?.id;
          if (loc) localIdSet.add(loc);
        }
      }
    }
    for (const item of webResponse?.items ?? []) {
      const loc =
        fetchedPreviewMap[item.id] ??
        item.localPreviewPaperId ??
        findMatchingLocalPaperForLookupItem(item, papers, literatureRecords)?.id;
      if (loc) localIdSet.add(loc);
    }
    if (localIdSet.size === 0) {
      for (const p of papers.slice(0, 6)) {
        localIdSet.add(p.id);
      }
    }
    const paperIDs = [...localIdSet];
    requestKnowledgeNetworkSelection({
      paperIDs,
      mode: "citations",
      autoAnalyze: true,
    });
    if (onNavigateWorkspace) {
      onNavigateWorkspace("concepts");
    } else if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("illuminate:skill-route-navigate", {
          detail: { skillId: "preview", subpageId: "knowledge-network" },
        }),
      );
    }
  }, [
    allKnownPublicItems,
    fetchedPreviewMap,
    literatureRecords,
    onNavigateWorkspace,
    papers,
    selectedMatrixIds,
    webResponse?.items,
  ]);

  // Tab 3: Structured Reaction Condition Extraction -> /design, /optimization, /spectrum, /draw Handoffs
  const conditionSources = useMemo<ConditionExtractionSourceInput[]>(() => {
    void indexTick;
    if (matrixRows.length === 0) return [];
    const sources: ConditionExtractionSourceInput[] = [];

    matrixRows.forEach((row, rIdx) => {
      const refNum = rIdx + 1;
      if (row.sourceType === "paper") {
        const paperObj = papers.find((p) => p.id === row.paperId);
        const cachedPages = paperObj ? (getCachedPaperPages(paperObj) ?? []) : [];
        let addedPageSource = false;
        if (cachedPages.length > 0) {
          const perPageRows = extractReactionConditionsFromSources(
            cachedPages.map((pg) => ({
              sourceRef: `[#${refNum} p.${pg.pageNumber}]`,
              paperTitle: row.title,
              doi: row.doi,
              paperId: row.paperId,
              pageNumber: pg.pageNumber,
              texts: [pg.text],
            })),
          );
          for (const matchedPage of perPageRows.slice(0, 2)) {
            const pgText =
              cachedPages.find((p) => p.pageNumber === matchedPage.pageNumber)
                ?.text ?? matchedPage.evidenceSnippet;
            sources.push({
              sourceRef: matchedPage.sourceRef,
              paperTitle: row.title,
              doi: row.doi,
              paperId: row.paperId,
              pageNumber: matchedPage.pageNumber,
              texts: [pgText],
            });
            addedPageSource = true;
          }
        }
        if (!addedPageSource) {
          sources.push({
            sourceRef: row.coreSummaryPage
              ? `[#${refNum} p.${row.coreSummaryPage}]`
              : `[#${refNum}]`,
            paperTitle: row.title,
            doi: row.doi,
            paperId: row.paperId,
            pageNumber: row.coreSummaryPage,
            texts: [
              paperObj?.analysis?.summary ?? "",
              paperObj?.notes ?? "",
              row.coreSummary,
              ...row.detectedMetricItems.map((m) => m.expression),
            ],
          });
        }
        return;
      }

      if (row.sourceType === "public-lookup") {
        const pubItem = allKnownPublicItems.find(
          (it) =>
            `pub:${it.id}` === row.paperId ||
            it.localPreviewPaperId === row.paperId ||
            (row.doi && it.doi === row.doi),
        );
        sources.push({
          sourceRef: `[#${refNum}]`,
          paperTitle: row.title,
          doi: row.doi,
          texts: pubItem
            ? [
                ...pubItem.fullTextSnippets.map((s) => s.text),
                pubItem.abstract ?? "",
              ]
            : [row.coreSummary],
        });
        return;
      }

      sources.push({
        sourceRef: `[#${refNum}]`,
        paperTitle: row.title,
        doi: row.doi,
        texts: [row.coreSummary],
      });
    });

    return sources;
  }, [allKnownPublicItems, indexTick, matrixRows, papers]);

  const extractedReactionConditions = useMemo(
    () => extractReactionConditionsFromSources(conditionSources),
    [conditionSources],
  );

  const siAndTableSources = useMemo<LookupSiSourceInput[]>(() => {
    void indexTick;
    const out: LookupSiSourceInput[] = [];
    const seen = new Set<string>();

    const pushSource = (entry: LookupSiSourceInput) => {
      const trimmed = entry.text.trim();
      if (!trimmed) return;
      const dedupKey = `${entry.paperId ?? entry.paperTitle}::${entry.pageNumber ?? "meta"}::${trimmed.slice(0, 180)}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      out.push({
        ...entry,
        text: trimmed,
      });
    };

    for (const src of conditionSources) {
      pushSource({
        sourceRef: src.sourceRef,
        paperId: src.paperId,
        paperTitle: src.paperTitle,
        pageNumber: src.pageNumber,
        text: src.texts.filter(Boolean).join("\n"),
      });
    }

    matrixRows.forEach((row, rIdx) => {
      const refNum = rIdx + 1;
      let localPaper: Paper | undefined;
      if (row.sourceType === "paper") {
        localPaper = papers.find((p) => p.id === row.paperId);
      } else if (row.sourceType === "public-lookup") {
        const pubItem = allKnownPublicItems.find(
          (it) =>
            `pub:${it.id}` === row.paperId ||
            it.localPreviewPaperId === row.paperId ||
            (row.doi && it.doi === row.doi),
        );
        if (pubItem) {
          const localId =
            fetchedPreviewMap[pubItem.id] ??
            pubItem.localPreviewPaperId ??
            findMatchingLocalPaperForLookupItem(
              pubItem,
              papers,
              literatureRecords,
            )?.id;
          if (localId) {
            localPaper = papers.find((p) => p.id === localId);
          }
          const pubText = [
            ...pubItem.fullTextSnippets.map((s) => s.text),
            pubItem.abstract ?? "",
          ]
            .filter(Boolean)
            .join("\n");
          pushSource({
            sourceRef: `[#${refNum}]`,
            paperId: localPaper?.id,
            paperTitle: row.title,
            text: pubText,
          });
        }
      }

      if (localPaper) {
        const meta = resolvePaperMetadata(localPaper, literatureRecords);
        const cachedPages = getCachedPaperPages(localPaper) ?? [];
        for (const pg of cachedPages.slice(0, 40)) {
          pushSource({
            sourceRef: `[#${refNum} p.${pg.pageNumber}]`,
            paperId: localPaper.id,
            paperTitle: row.title,
            pageNumber: pg.pageNumber,
            text: pg.text,
          });
        }

        const linkedSupplements = papers.filter(
          (p) =>
            p.id !== localPaper!.id && p.parentPaperId === localPaper!.id,
        );
        for (const supp of linkedSupplements) {
          const suppPages = getCachedPaperPages(supp) ?? [];
          for (const pg of suppPages.slice(0, 40)) {
            pushSource({
              sourceRef: `[#${refNum} SI p.${pg.pageNumber}]`,
              paperId: supp.id,
              paperTitle: supp.title || row.title,
              pageNumber: pg.pageNumber,
              text: pg.text,
            });
          }
          if (supp.notes?.trim()) {
            pushSource({
              sourceRef: `[#${refNum} SI]`,
              paperId: supp.id,
              paperTitle: supp.title || row.title,
              text: supp.notes,
            });
          }
        }

        const metaAndNotes = [
          meta.abstract ?? "",
          localPaper.analysis?.summary ?? "",
          localPaper.analysis?.figures ?? "",
          localPaper.notes ?? "",
        ]
          .filter(Boolean)
          .join("\n");
        pushSource({
          sourceRef: `[#${refNum}]`,
          paperId: localPaper.id,
          paperTitle: row.title,
          text: metaAndNotes,
        });
      }
    });

    return out;
  }, [
    allKnownPublicItems,
    conditionSources,
    fetchedPreviewMap,
    indexTick,
    literatureRecords,
    matrixRows,
    papers,
  ]);

  const extractedSiFingerprints = useMemo(
    () => extractSpectralFingerprintsFromTexts(siAndTableSources),
    [siAndTableSources],
  );

  const crossPaperEvidenceInputs = useMemo<CrossPaperEvidenceInput[]>(() => {
    void indexTick;
    if (matrixRows.length === 0) return [];
    return matrixRows.map((row, rIdx) => {
      const refNum = rIdx + 1;
      const refTag = `[#${refNum}]`;
      const matchingCondTexts = conditionSources
        .filter(
          (src) =>
            src.sourceRef === refTag ||
            src.sourceRef.startsWith(`[#${refNum} `) ||
            (row.sourceType === "paper" &&
              src.paperId !== undefined &&
              src.paperId === row.paperId),
        )
        .flatMap((src) => src.texts);

      const extraParts: string[] = [];
      if (row.sourceType === "paper") {
        const localPaper = papers.find((p) => p.id === row.paperId);
        if (localPaper?.analysis?.summary) {
          extraParts.push(localPaper.analysis.summary);
        }
        if (localPaper?.analysis?.review) {
          extraParts.push(localPaper.analysis.review);
        }
        if (localPaper?.notes) {
          extraParts.push(localPaper.notes);
        }
      } else if (row.sourceType === "public-lookup") {
        const pubItem = allKnownPublicItems.find(
          (it) =>
            `pub:${it.id}` === row.paperId ||
            it.localPreviewPaperId === row.paperId ||
            (row.doi && it.doi === row.doi),
        );
        if (pubItem) {
          if (pubItem.abstract) extraParts.push(pubItem.abstract);
          for (const snippet of pubItem.fullTextSnippets) {
            if (snippet.text) extraParts.push(snippet.text);
          }
        }
      }
      if (row.coreSummary) {
        extraParts.push(row.coreSummary);
      }

      const uniqueLines = [
        ...new Set(
          [...matchingCondTexts, ...extraParts]
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      ];
      const isRetracted =
        Boolean(row.isRetracted) ||
        Boolean(
          row.editorialAlerts?.some(
            (a) => a.kind === "retracted" || a.kind === "withdrawn",
          ),
        );

      return {
        sourceRef: refTag,
        title: row.title,
        doi: row.doi,
        year: row.year,
        text: uniqueLines.join("\n"),
        isRetracted,
      };
    });
  }, [allKnownPublicItems, conditionSources, indexTick, matrixRows, papers]);

  const crossPaperConflicts = useMemo(
    () =>
      detectCrossPaperEvidenceConflicts(
        crossPaperEvidenceInputs,
        extractedReactionConditions,
      ),
    [crossPaperEvidenceInputs, extractedReactionConditions],
  );

  const complianceCitedPapers = useMemo<ComplianceCitedPaperInput[]>(() => {
    if (matrixRows.length > 0) {
      return matrixRows.map((row) => ({
        title: row.title,
        doi: row.doi,
        year: row.year,
        authors: row.authors,
        isRetracted:
          Boolean(row.isRetracted) ||
          Boolean(
            row.editorialAlerts?.some(
              (a) => a.kind === "retracted" || a.kind === "withdrawn",
            ),
          ),
        editorialAlertCount: row.editorialAlerts?.length ?? 0,
      }));
    }
    if (webResponse?.items && webResponse.items.length > 0) {
      return toComplianceCitedPapers(webResponse.items);
    }
    return [];
  }, [matrixRows, webResponse?.items]);

  const zoteroSyncItems = useMemo<LookupZoteroSyncItemInput[]>(() => {
    const out: LookupZoteroSyncItemInput[] = [];
    const seenDois = new Set<string>();
    const seenTitles = new Set<string>();

    const buildProtocolNotesForPaper = (params: {
      readonly paperId?: string;
      readonly normDoi: string;
      readonly normTitle: string;
    }): string | undefined => {
      const matching = extractedReactionConditions.filter((cond) => {
        if (params.paperId && cond.paperId && cond.paperId === params.paperId) {
          return true;
        }
        if (
          params.normDoi &&
          cond.doi &&
          normalizeLookupSyncDoi(cond.doi) === params.normDoi
        ) {
          return true;
        }
        if (
          params.normTitle &&
          normalizeLookupSyncTitle(cond.paperTitle) === params.normTitle
        ) {
          return true;
        }
        return false;
      });
      if (matching.length === 0) return undefined;
      const lines = matching.slice(0, 4).map((cond) => {
        const parts = [
          cond.sourceRef,
          [cond.catalyst, cond.catalystLoading].filter(Boolean).join(" "),
          cond.solvent ? `溶剂 ${cond.solvent}` : "",
          cond.temperatureRaw ? `温度 ${cond.temperatureRaw}` : "",
          cond.timeRaw ? `时间 ${cond.timeRaw}` : "",
          cond.lightOrOxidant ? `气氛/光源 ${cond.lightOrOxidant}` : "",
          cond.yieldOrSelectivity ? `结果 ${cond.yieldOrSelectivity}` : "",
        ].filter(Boolean);
        return `- ${parts.join(" · ")}`;
      });
      return `## 文献实验条件摘录\n${lines.join("\n")}`;
    };

    const resolveLocalPdfPath = (params: {
      readonly localPaper?: Paper;
      readonly pubItem?: PublicLookupPaperItem;
      readonly normDoi: string;
      readonly normTitle: string;
    }): string | undefined => {
      if (params.pubItem?.localPdfPath?.trim()) {
        return params.pubItem.localPdfPath.trim();
      }
      const runtimePaperPath = (
        params.localPaper as
          | (Paper & { readonly filePath?: string })
          | undefined
      )?.filePath;
      if (runtimePaperPath?.trim()) {
        return runtimePaperPath.trim();
      }
      const matchedRecord = literatureRecords.find((rec) => {
        if (
          params.localPaper?.literatureRecordId &&
          rec.id === params.localPaper.literatureRecordId
        ) {
          return true;
        }
        if (
          params.localPaper &&
          rec.previewPaperId === params.localPaper.id
        ) {
          return true;
        }
        if (
          params.normDoi &&
          normalizeLookupSyncDoi(rec.doi) === params.normDoi
        ) {
          return true;
        }
        if (
          params.normTitle &&
          normalizeLookupSyncTitle(rec.title) === params.normTitle
        ) {
          return true;
        }
        return false;
      });
      if (matchedRecord?.pdfPath?.trim()) {
        return matchedRecord.pdfPath.trim();
      }
      return undefined;
    };

    const tryAdd = (
      entry: LookupZoteroSyncItemInput,
      normDoi: string,
      normTitle: string,
    ) => {
      if (out.length >= 50) return;
      if (normDoi && seenDois.has(normDoi)) return;
      if (normTitle && seenTitles.has(normTitle)) return;
      if (normDoi) seenDois.add(normDoi);
      if (normTitle) seenTitles.add(normTitle);
      out.push(entry);
    };

    for (const row of matrixRows) {
      if (out.length >= 50) break;
      const normDoi = normalizeLookupSyncDoi(row.doi);
      const normTitle = normalizeLookupSyncTitle(row.title);
      if (!normTitle && !normDoi) continue;

      const pubItem =
        row.sourceType === "public-lookup"
          ? allKnownPublicItems.find(
              (it) =>
                `pub:${it.id}` === row.paperId ||
                it.localPreviewPaperId === row.paperId ||
                (normDoi && normalizeLookupSyncDoi(it.doi) === normDoi),
            )
          : allKnownPublicItems.find(
              (it) =>
                it.localPreviewPaperId === row.paperId ||
                (normDoi && normalizeLookupSyncDoi(it.doi) === normDoi),
            );

      const localPaper =
        row.sourceType === "paper"
          ? papers.find((p) => p.id === row.paperId)
          : pubItem
            ? (papers.find(
                (p) =>
                  p.id ===
                  (fetchedPreviewMap[pubItem.id] ??
                    pubItem.localPreviewPaperId),
              ) ??
              findMatchingLocalPaperForLookupItem(
                pubItem,
                papers,
                literatureRecords,
              ))
            : undefined;

      const isRetracted =
        Boolean(row.isRetracted) ||
        Boolean(
          row.editorialAlerts?.some(
            (a) => a.kind === "retracted" || a.kind === "withdrawn",
          ),
        );
      const editorialAlertLabels =
        row.editorialAlerts && row.editorialAlerts.length > 0
          ? row.editorialAlerts.map((a) => a.label)
          : undefined;

      tryAdd(
        {
          doi: row.doi,
          title: row.title,
          authors: [...row.authors],
          journal: row.journal,
          year: row.year,
          volume: row.volume,
          issue: row.issue,
          pages: row.pages,
          url:
            row.url ??
            buildSafeExternalPaperUrl({ doi: row.doi, url: row.url }),
          localPdfPath: resolveLocalPdfPath({
            localPaper,
            pubItem,
            normDoi,
            normTitle,
          }),
          isRetracted: isRetracted || undefined,
          editorialAlertLabels,
          protocolNotesMarkdown: buildProtocolNotesForPaper({
            paperId: localPaper?.id ?? row.paperId,
            normDoi,
            normTitle,
          }),
          venueMetricNote: formatVenueMetricNote(row.venueMetrics),
        },
        normDoi,
        normTitle,
      );
    }

    for (const pubItem of webResponse?.items ?? []) {
      if (out.length >= 50) break;
      const normDoi = normalizeLookupSyncDoi(pubItem.doi);
      const normTitle = normalizeLookupSyncTitle(pubItem.title);
      if (!normTitle && !normDoi) continue;

      const matchedLocalPaper =
        papers.find(
          (p) =>
            p.id ===
            (fetchedPreviewMap[pubItem.id] ?? pubItem.localPreviewPaperId),
        ) ??
        findMatchingLocalPaperForLookupItem(
          pubItem,
          papers,
          literatureRecords,
        );

      const isRetracted =
        Boolean(pubItem.isRetracted) ||
        Boolean(
          pubItem.editorialAlerts?.some(
            (a) => a.kind === "retracted" || a.kind === "withdrawn",
          ),
        );
      const editorialAlertLabels =
        pubItem.editorialAlerts && pubItem.editorialAlerts.length > 0
          ? pubItem.editorialAlerts.map((a) => a.label)
          : undefined;

      tryAdd(
        {
          doi: pubItem.doi,
          title: pubItem.title,
          authors: [...pubItem.authors],
          journal: pubItem.journal,
          year: pubItem.year,
          volume: pubItem.volume,
          issue: pubItem.issue,
          pages: pubItem.pages,
          url:
            pubItem.url ??
            buildSafeExternalPaperUrl({
              doi: pubItem.doi,
              url: pubItem.url,
            }),
          localPdfPath: resolveLocalPdfPath({
            localPaper: matchedLocalPaper,
            pubItem,
            normDoi,
            normTitle,
          }),
          isRetracted: isRetracted || undefined,
          editorialAlertLabels,
          protocolNotesMarkdown: buildProtocolNotesForPaper({
            paperId: matchedLocalPaper?.id,
            normDoi,
            normTitle,
          }),
          venueMetricNote: formatVenueMetricNote(pubItem.venueMetrics),
        },
        normDoi,
        normTitle,
      );
    }

    return out;
  }, [
    allKnownPublicItems,
    extractedReactionConditions,
    fetchedPreviewMap,
    literatureRecords,
    matrixRows,
    papers,
    webResponse?.items,
  ]);

  const handleHandoffConditionsToDesign = useCallback(() => {
    const topicQuery =
      webResponse?.query ||
      webQuery.trim() ||
      query.trim() ||
      matrixRows[0]?.title ||
      "文献反应条件筛选";
    const handoff = buildDesignHandoffFromConditions({
      projectId: effectiveProjectID,
      topicQuery,
      conditions: extractedReactionConditions,
    });
    requestLiteratureDesignHandoff(handoff);
    if (onNavigateWorkspace) {
      onNavigateWorkspace("experiment", "design");
    } else if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("illuminate:skill-route-navigate", {
          detail: { skillId: "experiment", subpageId: "design" },
        }),
      );
    }
  }, [
    effectiveProjectID,
    extractedReactionConditions,
    matrixRows,
    onNavigateWorkspace,
    query,
    webQuery,
    webResponse?.query,
  ]);

  // Tab 4: PRISMA Review Report Export & Batch Bibliography Verifier
  const handleExportPrismaReview = useCallback(() => {
    const topic =
      webResponse?.query ||
      webQuery.trim() ||
      query.trim() ||
      matrixRows[0]?.title ||
      "文献检索与证据综述";
    const traces = webResponse?.traces ?? [];
    const selectedPapers = matrixRows.map((row) => ({
      ...comparisonRowToCitationInput(row),
      isOpenAccess:
        row.sourceType === "paper" || row.bookmarksAndNotes.includes("OA"),
      isRetracted: row.isRetracted,
      summaryPoint: row.coreSummary,
    }));
    const prismaMd = buildPrismaLookupReviewMarkdown({
      query: topic,
      executedQueries:
        webResponse?.executedQueries ??
        (webPlannedQueries.length > 0 ? webPlannedQueries : [topic]),
      traces,
      totalRawHits: webResponse?.totalRawHits ?? matrixRows.length,
      deduplicatedCount: webResponse?.deduplicatedCount ?? matrixRows.length,
      openAccessCount:
        webResponse?.openAccessCount ??
        selectedPapers.filter((p) => p.isOpenAccess).length,
      retractedOrAlertCount:
        webResponse?.retractedOrAlertCount ??
        matrixRows.filter(
          (r) => r.isRetracted || (r.editorialAlerts?.length ?? 0) > 0,
        ).length,
      selectedPapers,
      synthesisMarkdown:
        webSynthesisMarkdown.trim() || aiSynthesisText.trim() || undefined,
      comparisonMarkdownTable:
        matrixRows.length > 0
          ? exportComparisonMatrixMarkdown(matrixRows, citationStyle)
          : undefined,
      citationStyle,
    });
    downloadText(
      "PRISMA-文献检索综述初稿.md",
      prismaMd,
      "text/markdown;charset=utf-8",
    );
    setFeedbackBanner("已导出 PRISMA 规范检索方法学与证据综述初稿 (.md)。");
  }, [
    aiSynthesisText,
    citationStyle,
    matrixRows,
    query,
    webPlannedQueries,
    webQuery,
    webResponse,
    webSynthesisMarkdown,
  ]);

  const handleRunBibVerify = useCallback(async () => {
    if (!bibRawInput.trim()) {
      setFeedbackBanner("请粘贴 DOI 列表、BibTeX、RIS 或参考文献条目后再开始核验。");
      return;
    }
    setBibVerifying(true);
    try {
      const res = await runPublicBibliographyVerifyClient(
        { rawInput: bibRawInput },
        {
          literature: literature as PublicLiteratureCapableAPI | undefined,
          localPapers: papers,
          literatureRecords,
        },
      );
      setBibVerifyResponse(res);
      setFeedbackBanner(
        `已完成 ${res.totalCount} 条引文公开库逐条核验：真引文 ${res.verifiedCount} 条，不符预警 ${res.mismatchCount} 条，疑似幻觉 ${res.notFoundCount} 条。`,
      );
    } catch (cause) {
      setFeedbackBanner(
        cause instanceof Error ? `引文核验出错：${cause.message}` : "引文核验失败。",
      );
    } finally {
      setBibVerifying(false);
    }
  }, [bibRawInput, literature, literatureRecords, papers]);

  const handleExportFairRoCrateArchive = useCallback(() => {
    const rawProjectName =
      selectedProject?.name?.trim() ||
      chrome.projects?.selected?.name?.trim() ||
      effectiveProjectID;
    const rawTopicQuery =
      webResponse?.query ||
      webQuery.trim() ||
      query.trim() ||
      matrixRows[0]?.title ||
      "文献检索与科研溯源课题";

    const verifiedCitations: FairVerifiedCitationInput[] = [];
    for (const row of matrixRows) {
      const isRetracted =
        Boolean(row.isRetracted) ||
        Boolean(
          row.editorialAlerts?.some(
            (a) => a.kind === "retracted" || a.kind === "withdrawn",
          ),
        );
      const isOpenAccess =
        row.sourceType === "paper" ||
        row.bookmarksAndNotes.includes("OA") ||
        allKnownPublicItems.some(
          (it) =>
            (`pub:${it.id}` === row.paperId ||
              (row.doi && it.doi === row.doi)) &&
            it.isOpenAccess,
        );
      verifiedCitations.push({
        doi: row.doi,
        title: scrub(row.title),
        authors: row.authors.map((a) => scrub(a)),
        year: row.year,
        journal: row.journal ? scrub(row.journal) : undefined,
        isOpenAccess,
        isRetracted,
        url:
          row.url ??
          buildSafeExternalPaperUrl({ doi: row.doi, url: row.url }),
      });
    }

    if (verifiedCitations.length === 0 && webResponse?.items) {
      for (const item of webResponse.items) {
        const isRetracted =
          Boolean(item.isRetracted) ||
          Boolean(
            item.editorialAlerts?.some(
              (a) => a.kind === "retracted" || a.kind === "withdrawn",
            ),
          );
        verifiedCitations.push({
          doi: item.doi,
          title: scrub(item.title),
          authors: item.authors.map((a) => scrub(a)),
          year: item.year,
          journal: item.journal ? scrub(item.journal) : undefined,
          isOpenAccess: item.isOpenAccess,
          isRetracted,
          url: buildSafeExternalPaperUrl(item),
        });
      }
    }

    if (bibVerifyResponse) {
      for (const entry of bibVerifyResponse.results) {
        if (entry.verdict === "verified" && entry.matchedPaper) {
          const mp = entry.matchedPaper;
          const isRetracted =
            Boolean(mp.isRetracted) ||
            Boolean(
              mp.editorialAlerts?.some(
                (a) => a.kind === "retracted" || a.kind === "withdrawn",
              ),
            );
          verifiedCitations.push({
            doi: mp.doi,
            title: scrub(mp.title),
            authors: mp.authors.map((a) => scrub(a)),
            year: mp.year,
            journal: mp.journal ? scrub(mp.journal) : undefined,
            isOpenAccess: mp.isOpenAccess,
            isRetracted,
            url: buildSafeExternalPaperUrl(mp),
          });
        }
      }
    }

    const reconstructedTables: ReconstructedPdfTable[] = [];
    const recognizedChemicals: RecognizedChemicalEntity[] = [];
    for (const src of siAndTableSources) {
      if (!src.text?.trim()) continue;
      const tables = reconstructTablesFromPlainText({
        paperId: src.paperId,
        paperTitle: scrub(src.paperTitle),
        pageNumber: src.pageNumber,
        text: src.text,
      });
      for (const tbl of tables) {
        reconstructedTables.push(tbl);
      }
      const entities = recognizeChemicalEntitiesInText(
        src.text,
        src.pageNumber,
      );
      for (const ent of entities) {
        recognizedChemicals.push(ent);
      }
    }

    const literaturePoints = extractLiteratureSotaPoints(
      extractedReactionConditions,
    );
    const sotaBenchmark = diagnoseMeasuredVsLiteratureSota({
      topicTitle: scrub(rawTopicQuery),
      literaturePoints,
      measuredPoints: projectMeasuredPoints,
    });

    const bundle = buildFairRoCrateProvenanceBundle({
      projectId: effectiveProjectID,
      projectName: scrub(rawProjectName),
      createdAtIso: new Date().toISOString(),
      topicQuery: scrub(rawTopicQuery),
      citations: verifiedCitations,
      reconstructedTables,
      recognizedChemicals,
      spectralFingerprints: extractedSiFingerprints,
      reactionConditions: extractedReactionConditions,
      sotaBenchmark,
      optimalRuns: projectMeasuredPoints.map((pt) => ({
        runId: pt.runId,
        method: pt.source === "optimization" ? "BO" : pt.source,
        label: scrub(pt.label),
        parameters: {
          ...(pt.catalyst ? { catalyst: scrub(pt.catalyst) } : {}),
          ...(pt.solvent ? { solvent: pt.solvent } : {}),
          ...(typeof pt.temperatureC === "number"
            ? { temperatureC: pt.temperatureC }
            : {}),
          ...(typeof pt.timeHours === "number"
            ? { timeHours: pt.timeHours }
            : {}),
        },
        yieldPercent: pt.yieldPercent,
        selectivityPercent: pt.selectivityPercent,
      })),
    });

    const integrity = verifyFairRoCrateBundleIntegrity(bundle);
    if (!integrity.valid) {
      setFeedbackBanner(
        `FAIR 科研溯源包完整性校验异常（不一致构件：${integrity.tamperedFiles.join(", ")}）。`,
      );
      return;
    }

    const archiveJson = JSON.stringify(
      {
        format: "illuminate-fair-rocrate-archive-v1",
        conformsTo: RO_CRATE_1_1_PROFILE_URI,
        projectId: bundle.projectId,
        projectName: bundle.projectName,
        createdAtIso: bundle.createdAtIso,
        topicQuery: bundle.topicQuery,
        rootMerkleSha256: bundle.rootMerkleSha256,
        manifestSha256: bundle.manifestSha256,
        integrityVerified: integrity.valid,
        checkedFileCount: integrity.checkedCount,
        roCrateMetadata: bundle.roCrateMetadataJsonLd,
        sha256Sums: bundle.sha256SumsText,
        auditSummaryMarkdown: bundle.auditSummaryMarkdown,
        files: bundle.files,
      },
      null,
      2,
    );

    downloadText(
      `FAIR-RO-Crate-${bundle.projectId}-${bundle.rootMerkleSha256.slice(0, 12)}.rocrate.json`,
      archiveJson,
      "application/ld+json;charset=utf-8",
    );
    setFeedbackBanner(
      `已导出并通过完整性校验（${integrity.checkedCount} 个构件）的 FAIR 科研溯源包 (RO-Crate 1.1) · Root SHA-256: ${bundle.rootMerkleSha256}`,
    );
  }, [
    allKnownPublicItems,
    bibVerifyResponse,
    chrome.projects?.selected?.name,
    effectiveProjectID,
    extractedReactionConditions,
    extractedSiFingerprints,
    matrixRows,
    projectMeasuredPoints,
    query,
    scrub,
    selectedProject?.name,
    siAndTableSources,
    webQuery,
    webResponse,
  ]);

  const handleBibFilePicked = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      try {
        const text = await file.text();
        setBibRawInput(text);
        setFeedbackBanner(`已载入引文文件《${file.name}》，点击「公开库逐条核验」即可开始核查。`);
      } catch {
        setFeedbackBanner("读取引文文件失败，请确认文件为 UTF-8 编码的 .bib / .ris / .txt。");
      }
    },
    [],
  );

  // Workspace keyboard navigation: Alt+1..4 tab switch, `/` focus search, `Ctrl+Enter` execute search, `Esc` dismiss drawer
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || event.defaultPrevented) {
        return;
      }
      const action = resolvePaperLookupKeyAction(event, {
        hasOpenDrawer: snowballOpen,
      });
      if (!action) {
        return;
      }

      if (action.type === "switch-tab") {
        event.preventDefault();
        setActiveTab(action.tab);
        return;
      }

      if (action.type === "focus-search") {
        const targetInput =
          activeTab === "web-lookup"
            ? webSearchInputRef.current
            : activeTab === "lookup"
              ? localSearchInputRef.current
              : activeTab === "citations"
                ? bibTextareaRef.current
                : (workspaceRootRef.current?.querySelector<
                    HTMLInputElement | HTMLTextAreaElement
                  >(
                    'input[type="search"]:not(:disabled), input[type="text"]:not(:disabled), textarea:not(:disabled)',
                  ) ?? null);
        if (targetInput) {
          event.preventDefault();
          targetInput.focus();
        }
        return;
      }

      if (action.type === "execute-active-search") {
        if (activeTab === "web-lookup") {
          if (!webSearching) {
            event.preventDefault();
            void handleRunPublicWebLookup();
          }
          return;
        }
        if (activeTab === "lookup") {
          event.preventDefault();
          if (
            !indexing &&
            papers.length > 0 &&
            indexStats.indexedPdfCount === 0
          ) {
            void runFullTextIndex(false);
          }
          localSearchInputRef.current?.focus();
          return;
        }
        if (activeTab === "citations") {
          if (!bibVerifying) {
            event.preventDefault();
            void handleRunBibVerify();
          }
        }
        return;
      }

      if (action.type === "dismiss-active-drawer") {
        if (snowballOpen) {
          event.preventDefault();
          setSnowballOpen(false);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    activeTab,
    bibVerifying,
    handleRunBibVerify,
    handleRunPublicWebLookup,
    indexStats.indexedPdfCount,
    indexing,
    papers.length,
    runFullTextIndex,
    snowballOpen,
    webSearching,
  ]);

  return (
    <WorkspaceModuleShell
      title="论文查阅"
      command="/lookup"
      icon="search"
      categoryLabel="文献与资料 · 论文查阅"
      chrome={chrome}
    >
      <div ref={workspaceRootRef} className="paper-lookup-root">
        <header className="paper-lookup-glass-header">
          <div className="paper-lookup-brand">
            <span className="paper-lookup-brand-icon">
              <Icon name="search" size={18} />
            </span>
            <div className="paper-lookup-brand-copy">
              <h1>论文查阅（论文查阅台）</h1>
              <p>
                七大免密钥公开学术接口自主多路查阅 · Europe PMC 开放全文片段 ·
                本地 PDF 持久化全文检索 · 实验条件提取与引文核验
              </p>
            </div>
          </div>

          <div
            className="paper-lookup-tabs"
            role="tablist"
            aria-label="论文查阅功能分区"
          >
            <button
              type="button"
              role="tab"
              className="paper-lookup-tab"
              aria-selected={activeTab === "web-lookup"}
              aria-keyshortcuts={
                getPaperLookupTabShortcutHint("web-lookup").ariaKeyShortcuts
              }
              title={getPaperLookupTabShortcutHint("web-lookup").tooltip}
              onClick={() => setActiveTab("web-lookup")}
            >
              <Icon name="spark" size={14} />
              <span>全网公开接口查阅</span>
              {webResponse && (
                <span className="paper-lookup-tab-count">
                  {webResponse.items.length}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              className="paper-lookup-tab"
              aria-selected={activeTab === "lookup"}
              aria-keyshortcuts={
                getPaperLookupTabShortcutHint("lookup").ariaKeyShortcuts
              }
              title={getPaperLookupTabShortcutHint("lookup").tooltip}
              onClick={() => setActiveTab("lookup")}
            >
              <Icon name="search" size={14} />
              <span>本地 PDF 跨篇原文检索</span>
              {query.trim() && (
                <span className="paper-lookup-tab-count">
                  {passageHits.length}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              className="paper-lookup-tab"
              aria-selected={activeTab === "matrix"}
              aria-keyshortcuts={
                getPaperLookupTabShortcutHint("matrix").ariaKeyShortcuts
              }
              title={getPaperLookupTabShortcutHint("matrix").tooltip}
              onClick={() => setActiveTab("matrix")}
            >
              <Icon name="grid" size={14} />
              <span>多篇横向对比矩阵</span>
              <span className="paper-lookup-tab-count">
                {selectedMatrixIds.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              className="paper-lookup-tab"
              aria-selected={activeTab === "citations"}
              aria-keyshortcuts={
                getPaperLookupTabShortcutHint("citations").ariaKeyShortcuts
              }
              title={getPaperLookupTabShortcutHint("citations").tooltip}
              onClick={() => setActiveTab("citations")}
            >
              <Icon name="book" size={14} />
              <span>标准引文与题录导出</span>
            </button>
          </div>

          <div className="paper-lookup-index-bar">
            <span
              className="paper-lookup-index-pill"
              role="status"
              title="七大公开接口免密钥直连 + 本地 PDF 逐页全文 IndexedDB 持久化缓存"
            >
              <span
                className="paper-lookup-index-dot"
                data-busy={
                  indexing || webSearching || incrementalWatching
                    ? "true"
                    : "false"
                }
              />
              <span>
                {webSearching || incrementalWatching
                  ? `正在并发检索 ${enabledSources.length} 大公开学术库…`
                  : indexing
                    ? `正在索引 ${indexProgress.done}/${indexProgress.total} 篇 PDF…`
                    : `7 大公开源就绪 · 本地已索引 ${indexStats.indexedPdfCount}/${indexStats.totalPapers} 篇 PDF`}
              </span>
            </span>
            {activeTab === "lookup" && (
              <button
                type="button"
                className="paper-lookup-action-btn"
                disabled={indexing || papers.length === 0}
                onClick={() => void handleForceRefreshPdfCache()}
              >
                <Icon name="refresh" size={13} />
                <span>刷新全文索引缓存</span>
              </button>
            )}
          </div>
        </header>

        {feedbackBanner && (
          <div className="paper-lookup-banner" role="status">
            <span>{feedbackBanner}</span>
            <div className="paper-lookup-matrix-actions">
              {showSettingsActionInBanner && onOpenSettings && (
                <button
                  type="button"
                  className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                  onClick={onOpenSettings}
                >
                  <Icon name="settings" size={12} />
                  <span>打开 AI 模型设置</span>
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label="关闭提示"
                onClick={() => {
                  setFeedbackBanner("");
                  setShowSettingsActionInBanner(false);
                }}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          </div>
        )}

        <div className="paper-lookup-body">
          {/* ================================================================
              TAB 1 (DEFAULT): 全网公开接口查阅 (AI Public Web Lookup)
             ================================================================ */}
          {activeTab === "web-lookup" && (
            <>
              <section
                className="paper-lookup-glass-panel"
                aria-label="公开学术接口自主多路查阅栏"
              >
                <form
                  className="paper-lookup-web-search-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRunPublicWebLookup();
                  }}
                >
                  <div className="paper-lookup-search-box paper-lookup-search-box--hero">
                    <Icon name="search" size={17} />
                    <input
                      ref={webSearchInputRef}
                      type="search"
                      className="paper-lookup-search-input"
                      aria-label="公开学术接口全网查阅输入框"
                      aria-keyshortcuts="/"
                      placeholder="输入课题、科学问题、关键词或 DOI，AI 自动拆解多路检索词并并发查阅 7 大公开学术库…"
                      value={webQuery}
                      onChange={(e) => setWebQuery(e.target.value)}
                    />
                    {webQuery && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="清空课题输入"
                        onClick={() => setWebQuery("")}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="paper-lookup-hero-submit"
                    disabled={webSearching || !webQuery.trim()}
                  >
                    <Icon name="spark" size={15} />
                    <span>
                      {webSearching ? "正在全网查阅…" : "自主全网查阅"}
                    </span>
                  </button>
                  {webSearching && (
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={handleCancelPublicWebLookup}
                    >
                      <Icon name="close" size={13} />
                      <span>停止查阅</span>
                    </button>
                  )}
                </form>

                <div className="paper-lookup-sources-toolbar">
                  <div
                    className="paper-lookup-source-pills"
                    role="group"
                    aria-label="公开免密钥学术数据源开关"
                  >
                    <span className="paper-lookup-chip-label">
                      优先公开接口：
                    </span>
                    {PUBLIC_ACADEMIC_SOURCES.map((source) => {
                      const active = enabledSources.includes(source.id);
                      return (
                        <button
                          key={source.id}
                          type="button"
                          className="paper-lookup-source-pill"
                          data-active={active ? "true" : "false"}
                          aria-pressed={active}
                          onClick={() => togglePublicSource(source.id)}
                        >
                          <span className="paper-lookup-source-check">
                            {active ? "✓" : "○"}
                          </span>
                          <span>{source.label}</span>
                          <small className="paper-lookup-free-tag">
                            公开免密钥
                          </small>
                        </button>
                      );
                    })}
                  </div>

                  <div className="paper-lookup-web-filters">
                    <label className="paper-lookup-checkbox">
                      <input
                        type="checkbox"
                        checked={webOpenAccessOnly}
                        onChange={(e) => setWebOpenAccessOnly(e.target.checked)}
                      />
                      <span>仅看开放全文 (OA)</span>
                    </label>

                    <label className="paper-lookup-field">
                      <span>年份</span>
                      <input
                        type="number"
                        className="paper-lookup-year-input"
                        placeholder="起始年"
                        aria-label="公开检索起始年份"
                        value={webYearFromInput}
                        onChange={(e) => setWebYearFromInput(e.target.value)}
                      />
                      <span>—</span>
                      <input
                        type="number"
                        className="paper-lookup-year-input"
                        placeholder="截止年"
                        aria-label="公开检索截止年份"
                        value={webYearToInput}
                        onChange={(e) => setWebYearToInput(e.target.value)}
                      />
                    </label>
                  </div>
                </div>

                <div className="paper-lookup-chips-row">
                  <span className="paper-lookup-chip-label">
                    课题查阅示例：
                  </span>
                  {PUBLIC_WEB_EXAMPLE_TOPICS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className="paper-lookup-query-chip"
                      disabled={webSearching}
                      data-active={webQuery === item.query ? "true" : undefined}
                      onClick={() => void handleRunPublicWebLookup(item.query)}
                    >
                      <Icon name="spark" size={12} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>

                <div
                  className="paper-lookup-chips-row"
                  data-testid="paper-lookup-discipline-templates"
                  role="group"
                  aria-label="学科课题查阅速启模板"
                >
                  <span className="paper-lookup-chip-label">
                    学科速启模板：
                  </span>
                  {disciplineTemplates.map((template) => {
                    const isActive =
                      webQuery.trim() === template.sampleQuery.trim();
                    return (
                      <button
                        key={template.id}
                        type="button"
                        className="paper-lookup-query-chip"
                        data-testid={`paper-lookup-template-pill-${template.id}`}
                        data-template-id={template.id}
                        data-active={isActive ? "true" : undefined}
                        disabled={webSearching}
                        title={`${template.disciplineLabel} · ${template.title}（推荐期刊：${template.sampleJournalTitle} · ISSN ${template.sampleJournalIssn}）`}
                        onClick={() => {
                          setWebQuery(template.sampleQuery);
                          webSearchInputRef.current?.focus();
                        }}
                      >
                        <Icon name="book" size={12} />
                        <span>{scrub(template.disciplineLabel)}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Live Autonomous Lookup Trace Card */}
              {(webSearching || webResponse) && (
                <section
                  className="paper-lookup-trace-card"
                  aria-label="公开接口自主查阅轨迹"
                >
                  <div className="paper-lookup-trace-header">
                    <div className="paper-lookup-hit-title-group">
                      <Icon name="network" size={15} />
                      <strong>公开接口自主查阅轨迹</strong>
                      <span className="paper-lookup-badge paper-lookup-badge--source">
                        {webPlannerUsedAI
                          ? "AI 多路检索拆解"
                          : "双语学术词典确定性拆解"}
                      </span>
                    </div>
                    {webStageLabel ? (
                      <span className="paper-lookup-trace-live">
                        {webStageLabel}
                      </span>
                    ) : (
                      webResponse && (
                        <span className="paper-lookup-trace-meta">
                          总耗时 {webResponse.durationMs} ms · 免 API Key 直连
                        </span>
                      )
                    )}
                  </div>

                  <div className="paper-lookup-trace-grid">
                    <div className="paper-lookup-trace-step">
                      <span className="paper-lookup-trace-step-num">
                        Step 1 · 多路检索词拆解
                      </span>
                      <div className="paper-lookup-trace-queries">
                        {(
                          webResponse?.executedQueries ?? webPlannedQueries
                        ).map((q) => (
                          <code key={q} className="paper-lookup-executed-pill">
                            {scrub(q)}
                          </code>
                        ))}
                      </div>
                      {webStrategyNote && (
                        <small className="paper-lookup-trace-note">
                          {webStrategyNote}
                        </small>
                      )}
                    </div>

                    <div className="paper-lookup-trace-step">
                      <span className="paper-lookup-trace-step-num">
                        Step 2 · 七源并发公开接口状态
                      </span>
                      <div className="paper-lookup-trace-sources">
                        {sourceTraceSummary
                          .filter((s) => s.isEnabled)
                          .map((src) => (
                            <span
                              key={src.id}
                              className="paper-lookup-trace-source-chip"
                              data-status={src.status}
                            >
                              <strong>{src.label}</strong>
                              <span>
                                {src.status === "idle"
                                  ? "请求中…"
                                  : src.totalHits === 0 && src.status !== "ok"
                                    ? `${TRACE_STATUS_LABELS[src.status]} · ${src.maxDurationMs}ms`
                                    : `${src.totalHits} 条 · ${src.maxDurationMs}ms`}
                              </span>
                            </span>
                          ))}
                      </div>
                    </div>

                    <div className="paper-lookup-trace-step">
                      <span className="paper-lookup-trace-step-num">
                        Step 3 · DOI 融合去重与开放全文识别
                      </span>
                      <div className="paper-lookup-trace-stats">
                        <span>
                          去重文献{" "}
                          <strong>
                            {webResponse?.deduplicatedCount ?? 0}
                          </strong>{" "}
                          篇（原始命中 {webResponse?.totalRawHits ?? 0} 条）
                        </span>
                        <span>
                          开放全文 (OA){" "}
                          <strong>{webResponse?.openAccessCount ?? 0}</strong>{" "}
                          篇
                          {typeof webResponse?.retractedOrAlertCount ===
                            "number" &&
                          webResponse.retractedOrAlertCount > 0 ? (
                            <>
                              {" · "}撤稿/勘误预警{" "}
                              <strong>
                                {webResponse.retractedOrAlertCount}
                              </strong>{" "}
                              篇
                            </>
                          ) : null}
                        </span>
                      </div>
                    </div>

                    <div className="paper-lookup-trace-step">
                      <span className="paper-lookup-trace-step-num">
                        Step 4 · 带引文证据综述
                      </span>
                      <div className="paper-lookup-trace-stats">
                        <span>
                          零幻觉 DOI 守卫已启用 · 仅引用真实检索条目{" "}
                          {webResponse && webResponse.items.length > 0
                            ? `[1]..[${Math.min(10, webResponse.items.length)}]`
                            : ""}
                        </span>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Project Lookup History Snapshots & Incremental Watch Bar */}
              <section
                className="paper-lookup-snapshots-bar"
                data-testid="paper-lookup-snapshots-bar"
                aria-label="查阅历史快照与增量查新"
              >
                <div className="paper-lookup-snapshot-list">
                  <span className="paper-lookup-chip-label">
                    <Icon name="book" size={12} /> 查阅历史快照与增量查新：
                  </span>
                  {lookupSnapshots.length === 0 ? (
                    <span
                      style={{ fontSize: 11.5, color: "var(--graphite)" }}
                    >
                      执行全网查阅后将按项目自动保存快照，支持重启秒开与一键增量查新
                    </span>
                  ) : (
                    lookupSnapshots.slice(0, 10).map((snap) => (
                      <span
                        key={snap.id}
                        className="paper-lookup-snapshot-pill"
                        data-active={
                          activeSnapshotId === snap.id ? "true" : undefined
                        }
                        data-pinned={snap.pinned ? "true" : undefined}
                      >
                        <button
                          type="button"
                          className="paper-lookup-snapshot-restore"
                          title={`恢复快照：${scrub(snap.query)}（${snap.response.items.length} 篇）`}
                          onClick={() => handleRestoreSnapshot(snap)}
                        >
                          {snap.pinned && <span aria-hidden="true">📌</span>}
                          <span className="paper-lookup-snapshot-restore-text">
                            {scrub(snap.query)}
                          </span>
                          <span className="paper-lookup-tab-count">
                            {snap.response.items.length}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="paper-lookup-snapshot-icon-btn"
                          aria-label={snap.pinned ? "取消置顶快照" : "置顶快照"}
                          title={snap.pinned ? "取消置顶" : "置顶保留"}
                          onClick={() => handleTogglePinSnapshot(snap.id)}
                        >
                          ★
                        </button>
                        <button
                          type="button"
                          className="paper-lookup-snapshot-icon-btn"
                          aria-label="删除快照"
                          title="删除该快照"
                          onClick={() => handleDeleteSnapshot(snap.id)}
                        >
                          ×
                        </button>
                      </span>
                    ))
                  )}
                </div>

                <div className="paper-lookup-matrix-actions">
                  {incrementalNewKeys.length > 0 && (
                    <span className="paper-lookup-badge paper-lookup-badge--new">
                      NEW +{incrementalNewKeys.length} 篇新发现
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid="paper-lookup-incremental-watch"
                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                    disabled={
                      incrementalWatching ||
                      webSearching ||
                      (lookupSnapshots.length === 0 &&
                        !webResponse &&
                        !webQuery.trim())
                    }
                    onClick={() => void handleRunIncrementalWatch()}
                  >
                    <Icon name="refresh" size={13} />
                    <span>
                      {incrementalWatching ? "正在增量查新…" : "增量查新"}
                    </span>
                  </button>
                </div>
              </section>

              <LookupTopicWatchBar
                projectId={effectiveProjectID}
                currentQuery={webQuery}
                currentKnownItems={webResponse?.items}
                literature={resolvedLiterature}
                localPapers={papers}
                literatureRecords={literatureRecords}
                onFeedback={setFeedbackBanner}
                onMergeItems={handleMergeWatchItems}
                onMergeSingleItem={handleMergeSingleWatchItem}
              />

              {/* Empty Welcome State before first search */}
              {!webResponse && !webSearching && (
                <div className="paper-lookup-empty">
                  <Icon name="search" size={28} />
                  <strong>
                    优先调用七大公开学术接口，像 AI 一样自主多路查阅全网真实论文
                  </strong>
                  <p>
                    无需配置任何商业 API Key 或外部 CLI，输入任意课题、科学问题或
                    DOI，即可并发检索 <code>OpenAlex</code>、
                    <code>Crossref</code>、<code>Europe PMC</code>、
                    <code>PubMed (NCBI)</code>、<code>arXiv</code>、
                    <code>Semantic Scholar</code> 与 <code>DBLP</code>
                    ，自动识别撤稿/勘误与期刊公开指标、提取开放全文段落，并一键拉取公开
                    OA PDF 进入阅读器精读。
                  </p>
                </div>
              )}

              {/* Grounded Lookup Synthesis Card + Retrieved Paper Cards */}
              {webResponse && (
                <>
                  <section
                    className="paper-lookup-ai-card"
                    aria-label="查阅综述与核心发现"
                  >
                    <div className="paper-lookup-ai-card-header">
                      <div className="paper-lookup-hit-title-group">
                        <Icon name="spark" size={15} />
                        <strong>查阅综述与核心发现</strong>
                        <span className="paper-lookup-badge paper-lookup-badge--doi">
                          {webSynthesisUsedAI
                            ? "AI 深度综述 · 真实 DOI 守卫核验 ✓"
                            : "结构化证据综述 · 零幻觉真源引文"}
                        </span>
                      </div>

                      <div className="paper-lookup-matrix-actions">
                        {webResponse.items.length > 0 && (
                          <>
                            <button
                              type="button"
                              className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                              disabled={webSynthesizingAI}
                              onClick={() => void handleRunAiWebSynthesis()}
                            >
                              <Icon name="spark" size={13} />
                              <span>
                                {webSynthesizingAI
                                  ? "正在生成 AI 综述…"
                                  : "AI 深度综述"}
                              </span>
                            </button>
                            <button
                              type="button"
                              className="paper-lookup-action-btn"
                              onClick={handleExportWebLookupReport}
                            >
                              <Icon name="document" size={13} />
                              <span>导出查阅报告 (.md)</span>
                            </button>
                            <button
                              type="button"
                              className="paper-lookup-action-btn"
                              onClick={() => {
                                const topMatrixIds = webResponse.items
                                  .slice(0, 6)
                                  .map((it) => {
                                    const localId =
                                      fetchedPreviewMap[it.id] ??
                                      it.localPreviewPaperId ??
                                      findMatchingLocalPaperForLookupItem(
                                        it,
                                        papers,
                                        literatureRecords,
                                      )?.id;
                                    return localId ?? `pub:${it.id}`;
                                  });
                                setSelectedMatrixIds(topMatrixIds);
                                setActiveTab("matrix");
                              }}
                            >
                              <Icon name="grid" size={13} />
                              <span>前 {Math.min(6, webResponse.items.length)} 篇载入对比矩阵</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <MarkdownText text={scrub(webSynthesisMarkdown)} />

                    {webResponse.items.length > 0 && (
                      <div className="paper-lookup-ref-jumps">
                        <span className="paper-lookup-chip-label">
                          定位代表性文献卡片：
                        </span>
                        {webResponse.items.slice(0, 8).map((it, rIdx) => (
                          <button
                            key={it.id}
                            type="button"
                            className="paper-lookup-page-jump"
                            title={scrub(it.title)}
                            onClick={() => {
                              setWebFilterText("");
                              requestAnimationFrame(() => {
                                document
                                  .getElementById(
                                    `paper-lookup-web-card-${rIdx + 1}`,
                                  )
                                  ?.scrollIntoView({
                                    behavior: "smooth",
                                    block: "center",
                                  });
                              });
                            }}
                          >
                            [#{rIdx + 1}]
                          </button>
                        ))}
                      </div>
                    )}
                  </section>

                  {webResponse.items.length === 0 ? (
                    <div className="paper-lookup-empty">
                      <Icon name="document" size={26} />
                      <strong>所选公开学术接口暂未返回匹配文献</strong>
                      <p>
                        可尝试取消「仅看开放全文 (OA)」筛选、放宽年份区间，或使用更通用的英文学术关键词重新查阅。
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Selection & Citation Graph Workflow Toolbar */}
                      <div
                        className="paper-lookup-workflow-bar"
                        aria-label="引文图谱追踪与知识网络联动栏"
                      >
                        <div className="paper-lookup-hit-title-group">
                          <Icon name="network" size={15} />
                          <span style={{ fontSize: 12.5 }}>
                            已选对比集 <strong>{selectedMatrixIds.length}</strong>{" "}
                            篇 · 可追踪参考文献与施引前沿，或一键送入知识网络图谱
                          </span>
                        </div>

                        <div className="paper-lookup-matrix-actions">
                          <button
                            type="button"
                            data-testid="paper-lookup-snowball-trigger"
                            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                            disabled={
                              snowballLoading ||
                              selectedSnowballSeeds.length === 0
                            }
                            onClick={() =>
                              void handleRunSnowball(selectedSnowballSeeds)
                            }
                          >
                            <Icon name="network" size={13} />
                            <span>
                              {snowballLoading
                                ? "正在追踪引文网络…"
                                : `引文滚雪球追踪 (${selectedSnowballSeeds.length})`}
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid="paper-lookup-send-to-knowledge"
                            className="paper-lookup-action-btn"
                            onClick={handleSendToKnowledgeNetwork}
                          >
                            <Icon name="spark" size={13} />
                            <span>送入知识网络 (/knowledge)</span>
                          </button>
                        </div>
                      </div>

                      {/* Collapsible Citation Snowballing Drawer Panel */}
                      {snowballOpen && (
                        <section
                          className="paper-lookup-snowball-panel"
                          data-testid="paper-lookup-snowball-panel"
                          aria-label="引文滚雪球追踪面板"
                        >
                          <div className="paper-lookup-ai-card-header">
                            <div className="paper-lookup-hit-title-group">
                              <Icon name="network" size={15} />
                              <strong>
                                引文滚雪球追踪（基于{" "}
                                {snowballResponse?.seedsCount ??
                                  snowballSeedTitles.length}{" "}
                                篇种子文献）
                              </strong>
                              {snowballResponse && (
                                <span className="paper-lookup-badge paper-lookup-badge--source">
                                  {snowballResponse.sourcesUsed.join(" + ") ||
                                    "OpenAlex"}{" "}
                                  · {snowballResponse.durationMs} ms
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="paper-lookup-action-btn"
                              onClick={() => setSnowballOpen(false)}
                            >
                              <Icon name="close" size={12} />
                              <span>收起面板</span>
                            </button>
                          </div>

                          {snowballLoading ? (
                            <div
                              style={{
                                fontSize: 12.5,
                                color: "var(--system-blue-strong)",
                              }}
                            >
                              正在从公开引文图谱解析双向参考文献、最新施引前沿与共同引用基石…
                            </div>
                          ) : snowballResponse ? (
                            <div className="paper-lookup-snowball-grid">
                              {snowballResponse.seedsCount >= 2 && (
                                <>
                                  <div className="paper-lookup-snowball-col">
                                    <div className="paper-lookup-snowball-col-header">
                                      <span>
                                        共同引用基石（
                                        {
                                          snowballResponse.coCitedFoundations
                                            .length
                                        }
                                        ）
                                      </span>
                                      <small>多篇种子共同参考</small>
                                    </div>
                                    {snowballResponse.coCitedFoundations
                                      .length === 0 ? (
                                      <span
                                        style={{
                                          fontSize: 12,
                                          color: "var(--graphite)",
                                        }}
                                      >
                                        当前种子集暂无重叠共同参考文献
                                      </span>
                                    ) : (
                                      snowballResponse.coCitedFoundations.map(
                                        (node: PublicSnowballNode) => (
                                          <div
                                            key={`cocited-${node.item.id}`}
                                            className="paper-lookup-snowball-item"
                                          >
                                            <div className="paper-lookup-hit-title-group">
                                              <strong>
                                                {scrub(node.item.title)}
                                              </strong>
                                              <span className="paper-lookup-badge paper-lookup-badge--page">
                                                关联 {node.connectionCount} 篇种子
                                              </span>
                                              <EditorialAlertBadge
                                                isRetracted={
                                                  node.item.isRetracted
                                                }
                                                editorialAlerts={
                                                  node.item.editorialAlerts
                                                }
                                              />
                                              <VenueMetricsBadge
                                                venueMetrics={
                                                  node.item.venueMetrics
                                                }
                                              />
                                            </div>
                                            <div className="paper-lookup-web-meta-line">
                                              <span>
                                                {node.item.authors
                                                  .slice(0, 3)
                                                  .join(", ") || "作者待核"}
                                              </span>
                                              {node.item.journal && (
                                                <span>
                                                  · {scrub(node.item.journal)}
                                                </span>
                                              )}
                                              {node.item.year && (
                                                <span>· {node.item.year}</span>
                                              )}
                                              {typeof node.item.citationCount ===
                                                "number" && (
                                                <span>
                                                  · 被引 {node.item.citationCount}
                                                </span>
                                              )}
                                            </div>
                                            <div className="paper-lookup-hit-actions">
                                              <button
                                                type="button"
                                                className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                                onClick={() =>
                                                  handleMergeDiscoveredPaper(
                                                    node.item,
                                                  )
                                                }
                                              >
                                                <Icon name="grid" size={12} />
                                                <span>并入当前结果与对比集</span>
                                              </button>
                                              <button
                                                type="button"
                                                className="paper-lookup-action-btn"
                                                onClick={() =>
                                                  void handleFetchPublicPdfAndRead(
                                                    node.item,
                                                  )
                                                }
                                              >
                                                <Icon name="import" size={12} />
                                                <span>获取公开 PDF</span>
                                              </button>
                                            </div>
                                          </div>
                                        ),
                                      )
                                    )}
                                  </div>

                                  <div className="paper-lookup-snowball-col">
                                    <div className="paper-lookup-snowball-col-header">
                                      <span>
                                        共同施引前沿（
                                        {
                                          snowballResponse.coCitingFrontiers
                                            .length
                                        }
                                        ）
                                      </span>
                                      <small>同时引用多篇种子的新进展</small>
                                    </div>
                                    {snowballResponse.coCitingFrontiers
                                      .length === 0 ? (
                                      <span
                                        style={{
                                          fontSize: 12,
                                          color: "var(--graphite)",
                                        }}
                                      >
                                        当前种子集暂无共同施引前沿论文
                                      </span>
                                    ) : (
                                      snowballResponse.coCitingFrontiers.map(
                                        (node: PublicSnowballNode) => (
                                          <div
                                            key={`cociting-${node.item.id}`}
                                            className="paper-lookup-snowball-item"
                                          >
                                            <div className="paper-lookup-hit-title-group">
                                              <strong>
                                                {scrub(node.item.title)}
                                              </strong>
                                              <span className="paper-lookup-badge paper-lookup-badge--page">
                                                共引 {node.connectionCount} 篇种子
                                              </span>
                                              <EditorialAlertBadge
                                                isRetracted={
                                                  node.item.isRetracted
                                                }
                                                editorialAlerts={
                                                  node.item.editorialAlerts
                                                }
                                              />
                                              <VenueMetricsBadge
                                                venueMetrics={
                                                  node.item.venueMetrics
                                                }
                                              />
                                            </div>
                                            <div className="paper-lookup-web-meta-line">
                                              <span>
                                                {node.item.authors
                                                  .slice(0, 3)
                                                  .join(", ") || "作者待核"}
                                              </span>
                                              {node.item.journal && (
                                                <span>
                                                  · {scrub(node.item.journal)}
                                                </span>
                                              )}
                                              {node.item.year && (
                                                <span>· {node.item.year}</span>
                                              )}
                                              {typeof node.item.citationCount ===
                                                "number" && (
                                                <span>
                                                  · 被引 {node.item.citationCount}
                                                </span>
                                              )}
                                            </div>
                                            <div className="paper-lookup-hit-actions">
                                              <button
                                                type="button"
                                                className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                                onClick={() =>
                                                  handleMergeDiscoveredPaper(
                                                    node.item,
                                                  )
                                                }
                                              >
                                                <Icon name="grid" size={12} />
                                                <span>并入当前结果与对比集</span>
                                              </button>
                                              <button
                                                type="button"
                                                className="paper-lookup-action-btn"
                                                onClick={() =>
                                                  void handleFetchPublicPdfAndRead(
                                                    node.item,
                                                  )
                                                }
                                              >
                                                <Icon name="import" size={12} />
                                                <span>获取公开 PDF</span>
                                              </button>
                                            </div>
                                          </div>
                                        ),
                                      )
                                    )}
                                  </div>
                                </>
                              )}

                              <div className="paper-lookup-snowball-col">
                                <div className="paper-lookup-snowball-col-header">
                                  <span>
                                    核心参考文献（
                                    {snowballResponse.references.length}）
                                  </span>
                                  <small>向上溯源理论基础</small>
                                </div>
                                {snowballResponse.references.length === 0 ? (
                                  <span
                                    style={{
                                      fontSize: 12,
                                      color: "var(--graphite)",
                                    }}
                                  >
                                    公开库暂未公开该文献的参考文献清单
                                  </span>
                                ) : (
                                  snowballResponse.references.map(
                                    (node: PublicSnowballNode) => (
                                      <div
                                        key={`ref-${node.item.id}`}
                                        className="paper-lookup-snowball-item"
                                      >
                                        <div className="paper-lookup-hit-title-group">
                                          <strong>
                                            {scrub(node.item.title)}
                                          </strong>
                                          {node.item.isOpenAccess && (
                                            <span className="paper-lookup-badge paper-lookup-badge--oa">
                                              OA
                                            </span>
                                          )}
                                          <EditorialAlertBadge
                                            isRetracted={node.item.isRetracted}
                                            editorialAlerts={
                                              node.item.editorialAlerts
                                            }
                                          />
                                          <VenueMetricsBadge
                                            venueMetrics={node.item.venueMetrics}
                                          />
                                        </div>
                                        <div className="paper-lookup-web-meta-line">
                                          <span>
                                            {node.item.authors
                                              .slice(0, 3)
                                              .join(", ") || "作者待核"}
                                          </span>
                                          {node.item.journal && (
                                            <span>
                                              · {scrub(node.item.journal)}
                                            </span>
                                          )}
                                          {node.item.year && (
                                            <span>· {node.item.year}</span>
                                          )}
                                          {typeof node.item.citationCount ===
                                            "number" && (
                                            <span>
                                              · 被引 {node.item.citationCount}
                                            </span>
                                          )}
                                        </div>
                                        <div className="paper-lookup-hit-actions">
                                          <button
                                            type="button"
                                            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                            onClick={() =>
                                              handleMergeDiscoveredPaper(
                                                node.item,
                                              )
                                            }
                                          >
                                            <Icon name="grid" size={12} />
                                            <span>并入当前结果与对比集</span>
                                          </button>
                                          <button
                                            type="button"
                                            className="paper-lookup-action-btn"
                                            onClick={() =>
                                              void handleFetchPublicPdfAndRead(
                                                node.item,
                                              )
                                            }
                                          >
                                            <Icon name="import" size={12} />
                                            <span>获取公开 PDF</span>
                                          </button>
                                        </div>
                                      </div>
                                    ),
                                  )
                                )}
                              </div>

                              <div className="paper-lookup-snowball-col">
                                <div className="paper-lookup-snowball-col-header">
                                  <span>
                                    最新施引文献（
                                    {snowballResponse.citations.length}）
                                  </span>
                                  <small>向下追踪后续演进</small>
                                </div>
                                {snowballResponse.citations.length === 0 ? (
                                  <span
                                    style={{
                                      fontSize: 12,
                                      color: "var(--graphite)",
                                    }}
                                  >
                                    暂无公开施引文献记录
                                  </span>
                                ) : (
                                  snowballResponse.citations.map(
                                    (node: PublicSnowballNode) => (
                                      <div
                                        key={`cit-${node.item.id}`}
                                        className="paper-lookup-snowball-item"
                                      >
                                        <div className="paper-lookup-hit-title-group">
                                          <strong>
                                            {scrub(node.item.title)}
                                          </strong>
                                          {node.item.isOpenAccess && (
                                            <span className="paper-lookup-badge paper-lookup-badge--oa">
                                              OA
                                            </span>
                                          )}
                                          <EditorialAlertBadge
                                            isRetracted={node.item.isRetracted}
                                            editorialAlerts={
                                              node.item.editorialAlerts
                                            }
                                          />
                                          <VenueMetricsBadge
                                            venueMetrics={node.item.venueMetrics}
                                          />
                                        </div>
                                        <div className="paper-lookup-web-meta-line">
                                          <span>
                                            {node.item.authors
                                              .slice(0, 3)
                                              .join(", ") || "作者待核"}
                                          </span>
                                          {node.item.journal && (
                                            <span>
                                              · {scrub(node.item.journal)}
                                            </span>
                                          )}
                                          {node.item.year && (
                                            <span>· {node.item.year}</span>
                                          )}
                                          {typeof node.item.citationCount ===
                                            "number" && (
                                            <span>
                                              · 被引 {node.item.citationCount}
                                            </span>
                                          )}
                                        </div>
                                        <div className="paper-lookup-hit-actions">
                                          <button
                                            type="button"
                                            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                            onClick={() =>
                                              handleMergeDiscoveredPaper(
                                                node.item,
                                              )
                                            }
                                          >
                                            <Icon name="grid" size={12} />
                                            <span>并入当前结果与对比集</span>
                                          </button>
                                          <button
                                            type="button"
                                            className="paper-lookup-action-btn"
                                            onClick={() =>
                                              void handleFetchPublicPdfAndRead(
                                                node.item,
                                              )
                                            }
                                          >
                                            <Icon name="import" size={12} />
                                            <span>获取公开 PDF</span>
                                          </button>
                                        </div>
                                      </div>
                                    ),
                                  )
                                )}
                              </div>
                            </div>
                          ) : null}
                        </section>
                      )}

                      <div className="paper-lookup-results-header">
                        <span>
                          共融合去重{" "}
                          <strong>{webResponse.deduplicatedCount}</strong>{" "}
                          篇文献，当前展示{" "}
                          <strong>{displayedWebItems.length}</strong> /{" "}
                          {webResponse.items.length} 篇（开放获取全文 OA{" "}
                          <strong>
                            {
                              webResponse.items.filter((it) => it.isOpenAccess)
                                .length
                            }
                          </strong>{" "}
                          篇）
                        </span>

                        <div className="paper-lookup-results-controls">
                          <input
                            type="search"
                            className="paper-lookup-inline-filter"
                            aria-label="在当前检索结果中快速筛选"
                            placeholder="结果内筛选（标题 / 作者 / 期刊 / DOI）…"
                            value={webFilterText}
                            onChange={(e) => setWebFilterText(e.target.value)}
                          />
                          <div
                            className="paper-lookup-sort-group"
                            role="group"
                            aria-label="检索结果排序"
                          >
                            {(
                              [
                                ["relevance", "综合相关度"],
                                ["citations", "被引频次 ↓"],
                                ["year", "最新发表 ↓"],
                                ["oa", "开放全文优先"],
                              ] as const
                            ).map(([mode, label]) => (
                              <button
                                key={mode}
                                type="button"
                                className="paper-lookup-query-chip"
                                data-active={
                                  webSortBy === mode ? "true" : undefined
                                }
                                aria-pressed={webSortBy === mode}
                                onClick={() => setWebSortBy(mode)}
                              >
                                <span>{label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="paper-lookup-hit-list">
                        {displayedWebItems.map(({ item, originalRank }) => {
                          const rankNum = originalRank;
                          const matchedLocalPaper =
                            findMatchingLocalPaperForLookupItem(
                              item,
                              papers,
                              literatureRecords,
                            );
                          const resolvedLocalId =
                            fetchedPreviewMap[item.id] ??
                            item.localPreviewPaperId ??
                            matchedLocalPaper?.id;
                          const justFetched = Boolean(
                            fetchedPreviewMap[item.id],
                          );
                          const isFetchingPdf = Boolean(
                            fetchingPdfIds[item.id],
                          );
                          const fetchErr = fetchErrorMap[item.id];
                          const matrixId =
                            resolvedLocalId ?? `pub:${item.id}`;
                          const inMatrix =
                            selectedMatrixIds.includes(matrixId) ||
                            selectedMatrixIds.includes(`pub:${item.id}`);
                          const xmlSnippets = item.fullTextSnippets.filter(
                            (s) => s.source === "europepmc-xml",
                          );
                          const abstractExpanded = Boolean(
                            expandedAbstractIds[item.id],
                          );
                          const abstractText = item.abstract?.trim() ?? "";
                          const shownAbstract =
                            abstractText.length > 340 && !abstractExpanded
                              ? `${abstractText.slice(0, 340).trim()}…`
                              : abstractText;
                          const safeExternalUrl =
                            buildSafeExternalPaperUrl(item);
                          const isNewIncremental = incrementalNewKeySet.has(
                            makeLookupPaperKey(item),
                          );
                          const isRetractedItem =
                            Boolean(item.isRetracted) ||
                            Boolean(
                              item.editorialAlerts?.some(
                                (a) =>
                                  a.kind === "retracted" ||
                                  a.kind === "withdrawn",
                              ),
                            );

                          return (
                            <article
                              key={item.id}
                              id={`paper-lookup-web-card-${rankNum}`}
                              className="paper-lookup-hit-card paper-lookup-web-card"
                              data-retracted={
                                isRetractedItem ? "true" : undefined
                              }
                            >
                              <div className="paper-lookup-hit-top">
                                <div className="paper-lookup-hit-title-group">
                                  <span className="paper-lookup-badge paper-lookup-badge--page">
                                    [#{rankNum}]
                                  </span>
                                  {isNewIncremental && (
                                    <span className="paper-lookup-badge paper-lookup-badge--new">
                                      NEW
                                    </span>
                                  )}
                                  <strong className="paper-lookup-hit-title">
                                    {scrub(item.title)}
                                  </strong>
                                  <EditorialAlertBadge
                                    isRetracted={item.isRetracted}
                                    editorialAlerts={item.editorialAlerts}
                                  />
                                  {item.isOpenAccess && (
                                    <span className="paper-lookup-badge paper-lookup-badge--oa">
                                      公开全文 OA
                                    </span>
                                  )}
                                  {item.isPreprint && (
                                    <span className="paper-lookup-badge">
                                      预印本
                                    </span>
                                  )}
                                  {resolvedLocalId && (
                                    <span className="paper-lookup-badge paper-lookup-badge--doi">
                                      已在本地资料库
                                    </span>
                                  )}
                                </div>

                                <div className="paper-lookup-hit-title-group">
                                  {item.matchedSources.map((src) => (
                                    <span
                                      key={src}
                                      className="paper-lookup-badge paper-lookup-badge--source"
                                    >
                                      {PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[
                                        src
                                      ] ?? src}
                                    </span>
                                  ))}
                                  {typeof item.citationCount === "number" && (
                                    <span className="paper-lookup-badge">
                                      被引 {item.citationCount}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="paper-lookup-web-meta-line">
                                <span>
                                  {item.authors.length > 0
                                    ? scrub(
                                        item.authors.length > 4
                                          ? `${item.authors.slice(0, 4).join(", ")} et al.`
                                          : item.authors.join(", "),
                                      )
                                    : "作者待核"}
                                </span>
                                {item.journal && (
                                  <span>· {scrub(item.journal)}</span>
                                )}
                                {item.year !== undefined && (
                                  <span>· {item.year}</span>
                                )}
                                {item.doi && (
                                  <span
                                    className="paper-lookup-badge paper-lookup-badge--doi"
                                    title={`已核验 DOI: ${item.doi}`}
                                  >
                                    DOI: {item.doi}
                                  </span>
                                )}
                                {item.pmcid && (
                                  <span className="paper-lookup-badge">
                                    {item.pmcid}
                                  </span>
                                )}
                                {item.arxivId && (
                                  <span className="paper-lookup-badge">
                                    arXiv:{item.arxivId}
                                  </span>
                                )}
                                <VenueMetricsBadge
                                  venueMetrics={item.venueMetrics}
                                />
                              </div>

                              {/* Europe PMC Open-Access Verbatim Full-Text Body Snippets */}
                              {xmlSnippets.length > 0 && (
                                <div className="paper-lookup-epmc-snippets">
                                  {xmlSnippets.slice(0, 2).map((snip, sIdx) => (
                                    <blockquote
                                      key={`${item.id}-xml-${sIdx}`}
                                      className="paper-lookup-passage paper-lookup-passage--oa"
                                    >
                                      <div className="paper-lookup-snippet-tag">
                                        [{scrub(snip.section)} 原文段落 · Europe
                                        PMC 开放全文]
                                      </div>
                                      <div>
                                        {renderKeywordHighlightedText(
                                          scrub(snip.text),
                                          webHighlightKeywords,
                                        )}
                                      </div>
                                    </blockquote>
                                  ))}
                                </div>
                              )}

                              {/* Abstract with Keyword Highlighting */}
                              {shownAbstract && (
                                <div className="paper-lookup-web-abstract">
                                  <span className="paper-lookup-abstract-label">
                                    摘要：
                                  </span>
                                  <span>
                                    {renderKeywordHighlightedText(
                                      scrub(shownAbstract),
                                      webHighlightKeywords,
                                    )}
                                  </span>
                                  {abstractText.length > 340 && (
                                    <button
                                      type="button"
                                      className="paper-lookup-inline-link"
                                      onClick={() =>
                                        setExpandedAbstractIds((prev) => ({
                                          ...prev,
                                          [item.id]: !abstractExpanded,
                                        }))
                                      }
                                    >
                                      {abstractExpanded ? "收起摘要" : "展开全文摘要"}
                                    </button>
                                  )}
                                </div>
                              )}

                              {fetchErr && (
                                <div className="paper-lookup-inline-error">
                                  {fetchErr}
                                </div>
                              )}

                              <div className="paper-lookup-hit-actions">
                                {resolvedLocalId ? (
                                  <button
                                    type="button"
                                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                    onClick={() =>
                                      handleOpenLocalPaperReader(
                                        resolvedLocalId,
                                        1,
                                        webResponse.query.slice(0, 60),
                                      )
                                    }
                                  >
                                    <Icon name="document" size={13} />
                                    <span>
                                      {justFetched
                                        ? "立即打开 PDF 精读"
                                        : "打开本地 PDF 精读"}
                                    </span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                    disabled={isFetchingPdf}
                                    onClick={() =>
                                      void handleFetchPublicPdfAndRead(item)
                                    }
                                  >
                                    <Icon name="import" size={13} />
                                    <span>
                                      {isFetchingPdf
                                        ? "正在拉取公开 PDF…"
                                        : "公开接口取全文并精读"}
                                    </span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  className="paper-lookup-action-btn"
                                  data-selected={inMatrix ? "true" : undefined}
                                  aria-pressed={inMatrix}
                                  onClick={() =>
                                    toggleMatrixPaper(matrixId, item)
                                  }
                                >
                                  <Icon
                                    name={inMatrix ? "check" : "grid"}
                                    size={13}
                                  />
                                  <span>
                                    {inMatrix
                                      ? "已加入对比矩阵"
                                      : "加入对比矩阵"}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  className="paper-lookup-action-btn"
                                  disabled={snowballLoading}
                                  onClick={() =>
                                    void handleRunSnowball([
                                      {
                                        id: item.id,
                                        title: item.title,
                                        doi: item.doi,
                                        openAlexId: item.openAlexId,
                                        pmid: item.pmid,
                                        arxivId: item.arxivId,
                                        referencedOpenAlexIds:
                                          item.referencedOpenAlexIds,
                                      },
                                    ])
                                  }
                                >
                                  <Icon name="network" size={13} />
                                  <span>引文追踪</span>
                                </button>

                                <button
                                  type="button"
                                  className="paper-lookup-action-btn"
                                  onClick={() => {
                                    const formatted = formatAcademicCitation(
                                      publicLookupItemToCitationInput(item),
                                      citationStyle,
                                      rankNum,
                                    );
                                    void navigator.clipboard
                                      ?.writeText(formatted)
                                      .then(() =>
                                        setFeedbackBanner(
                                          `已复制 [#${rankNum}]《${scrub(item.title)}》${CITATION_STYLE_LABELS[citationStyle]} 引文。`,
                                        ),
                                      )
                                      .catch(() =>
                                        setFeedbackBanner(formatted),
                                      );
                                  }}
                                >
                                  <Icon name="copy" size={13} />
                                  <span>复制引文</span>
                                </button>

                                {safeExternalUrl && (
                                  <a
                                    href={safeExternalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="paper-lookup-action-btn paper-lookup-external-link"
                                  >
                                    <Icon name="book" size={13} />
                                    <span>
                                      {item.doi
                                        ? "打开 DOI 原文页"
                                        : "打开公开原文页"}
                                    </span>
                                  </a>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}

          {/* ================================================================
              TAB 2: 本地 PDF 跨篇原文检索 (Local PDF Passage Search)
             ================================================================ */}
          {activeTab === "lookup" && (
            <>
              <section
                className="paper-lookup-glass-panel"
                aria-label="跨论文检索范围与关键词"
              >
                <div className="paper-lookup-scope-row">
                  <label className="paper-lookup-field">
                    <span>检索范围</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="论文检索范围"
                      value={scopeFilter}
                      onChange={(e) => setScopeFilter(e.target.value)}
                    >
                      <option value="__all__">
                        全部本地论文 ({papers.length})
                      </option>
                      <option value="__favorites__">
                        仅收藏 ({papers.filter((p) => p.isFavorite).length})
                      </option>
                      {folders.map((folder) => {
                        const count = papers.filter(
                          (p) => p.folderID === folder.id,
                        ).length;
                        return (
                          <option key={folder.id} value={folder.id}>
                            文件夹 · {scrub(folder.name)} ({count})
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <label className="paper-lookup-field">
                    <span>年份</span>
                    <input
                      type="number"
                      className="paper-lookup-year-input"
                      placeholder="起始年"
                      aria-label="起始年份"
                      value={yearFromInput}
                      onChange={(e) => setYearFromInput(e.target.value)}
                    />
                    <span>—</span>
                    <input
                      type="number"
                      className="paper-lookup-year-input"
                      placeholder="截止年"
                      aria-label="截止年份"
                      value={yearToInput}
                      onChange={(e) => setYearToInput(e.target.value)}
                    />
                  </label>

                  <label className="paper-lookup-checkbox">
                    <input
                      type="checkbox"
                      checked={includeLiteratureRecords}
                      onChange={(e) =>
                        setIncludeLiteratureRecords(e.target.checked)
                      }
                    />
                    <span>
                      含已检索 Literature 题录
                      {literatureRecords.length > 0
                        ? ` (${literatureRecords.length})`
                        : ""}
                    </span>
                  </label>

                  <span
                    className="paper-lookup-idb-pill"
                    role="status"
                    title="IndexedDB illuminate-pdf-lookup-index-v1 持久化逐页缓存"
                  >
                    <Icon name="check" size={12} />
                    <span>
                      {pdfCacheStats?.indexedDbAvailable
                        ? `持久化缓存 ${pdfCacheStats.persistentEntries} 篇 · 内存就绪 ${indexStats.indexedPdfCount}/${indexStats.totalPapers} 篇 (${indexStats.totalIndexedPages} 页)`
                        : `内存缓存就绪 ${indexStats.indexedPdfCount}/${indexStats.totalPapers} 篇 (${indexStats.totalIndexedPages} 页)`}
                    </span>
                  </span>

                  <button
                    type="button"
                    className="paper-lookup-action-btn"
                    disabled={indexing || papers.length === 0}
                    onClick={() => void handleForceRefreshPdfCache()}
                  >
                    <Icon name="refresh" size={13} />
                    <span>刷新全文索引缓存</span>
                  </button>

                  {onImport && (
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      style={{ marginInlineStart: "auto" }}
                      onClick={onImport}
                    >
                      <Icon name="import" size={13} />
                      <span>导入本地 PDF</span>
                    </button>
                  )}
                </div>

                <div className="paper-lookup-search-box">
                  <Icon name="search" size={16} />
                  <input
                    ref={localSearchInputRef}
                    type="search"
                    className="paper-lookup-search-input"
                    aria-label="跨论文全文检索输入框"
                    aria-keyshortcuts="/"
                    placeholder='输入多关键词或精确短语（如："94.2% yield" Pd/C、80 °C、ketyl radical、外标定量）…'
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="清空检索词"
                      onClick={() => setQuery("")}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </div>

                <div className="paper-lookup-chips-row">
                  <span className="paper-lookup-chip-label">快捷学术检索：</span>
                  {QUICK_ACADEMIC_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      className="paper-lookup-query-chip"
                      data-active={query === chip.query ? "true" : undefined}
                      onClick={() =>
                        setQuery((prev) =>
                          prev === chip.query ? "" : chip.query,
                        )
                      }
                    >
                      <Icon name="spark" size={12} />
                      <span>{chip.label}</span>
                    </button>
                  ))}
                </div>
              </section>

              {papers.length === 0 && literatureRecords.length === 0 ? (
                <div className="paper-lookup-empty">
                  <Icon name="library" size={28} />
                  <strong>本地资料库暂无已导入论文</strong>
                  <p>
                    您可以在「全网公开接口查阅」标签页直接检索并一键拉取公开 OA
                    PDF，或点击下方导入本地 PDF 文献进行逐页原文检索。
                  </p>
                  <div className="paper-lookup-matrix-actions">
                    <button
                      type="button"
                      className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                      onClick={() => setActiveTab("web-lookup")}
                    >
                      <Icon name="spark" size={14} />
                      <span>前往全网公开接口查阅</span>
                    </button>
                    {onImport && (
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={onImport}
                      >
                        <Icon name="import" size={14} />
                        <span>导入本地 PDF 论文</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : !query.trim() ? (
                <div className="paper-lookup-empty">
                  <Icon name="search" size={26} />
                  <strong>输入检索词或点击上方快捷学术标签开始跨篇查阅</strong>
                  <p>
                    支持多关键词组合与英文双引号精确短语（如{" "}
                    <code>&quot;94.2% yield&quot;</code>），命中结果自动定位到具体{" "}
                    <code>[p.X]</code> 页码并支持一键跳转 PDF 阅读器或摘录至研究笔记。
                  </p>
                </div>
              ) : passageHits.length === 0 ? (
                <div className="paper-lookup-empty">
                  <Icon name="document" size={26} />
                  <strong>未检索到匹配的原文片段</strong>
                  <p>
                    可尝试放宽文件夹/年份筛选、缩短关键词，或点击右上角「建立/刷新全文索引」确保全部
                    PDF 页码已解析。
                  </p>
                </div>
              ) : (
                <>
                  <div className="paper-lookup-results-header">
                    <span>
                      共命中 <strong>{passageHits.length}</strong> 处原文与导读证据（来自{" "}
                      <strong>
                        {new Set(passageHits.map((h) => h.paperId)).size}
                      </strong>{" "}
                      篇文献）
                    </span>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() => {
                        const hitPaperIds = [
                          ...new Set(
                            passageHits
                              .map((h) => h.paperId)
                              .filter((id) => !id.startsWith("lit:")),
                          ),
                        ].slice(0, 8);
                        if (hitPaperIds.length > 0) {
                          setSelectedMatrixIds(hitPaperIds);
                          setActiveTab("matrix");
                        }
                      }}
                    >
                      <Icon name="grid" size={13} />
                      <span>将命中本地论文全部载入对比矩阵</span>
                    </button>
                  </div>

                  <div className="paper-lookup-hit-list">
                    {passageHits.map((hit, idx) => {
                      const hitKey = `${hit.paperId}:${hit.sourceKind}:${hit.pageNumber ?? 0}:${idx}`;
                      const quoteStateKey = `${hit.paperId}:${hit.sourceKind}:${hit.pageNumber ?? 0}:${hit.matchedText}:${hit.snippetBefore.slice(-20)}`;
                      const isLocalPaper = !hit.paperId.startsWith("lit:");
                      const inMatrix = selectedMatrixIds.includes(hit.paperId);
                      const targetPage = hit.pageNumber ?? 1;

                      return (
                        <article
                          key={hitKey}
                          className="paper-lookup-hit-card"
                        >
                          <div className="paper-lookup-hit-top">
                            <div className="paper-lookup-hit-title-group">
                              <strong className="paper-lookup-hit-title">
                                {scrub(hit.paperTitle)}
                              </strong>
                              <span className="paper-lookup-badge paper-lookup-badge--source">
                                {SOURCE_KIND_LABELS[hit.sourceKind]}
                              </span>
                              {hit.pageNumber !== undefined && (
                                <span className="paper-lookup-badge paper-lookup-badge--page">
                                  第 {hit.pageNumber} 页 [p.{hit.pageNumber}]
                                </span>
                              )}
                            </div>

                            <div className="paper-lookup-hit-title-group">
                              {hit.journal && (
                                <span className="paper-lookup-badge">
                                  {scrub(hit.journal)}
                                </span>
                              )}
                              {hit.year !== undefined && (
                                <span className="paper-lookup-badge">
                                  {hit.year}
                                </span>
                              )}
                              {hit.doi && (
                                <span
                                  className="paper-lookup-badge paper-lookup-badge--doi"
                                  title={`DOI: ${hit.doi}`}
                                >
                                  DOI: {hit.doi}
                                </span>
                              )}
                            </div>
                          </div>

                          <blockquote className="paper-lookup-passage">
                            <span>{scrub(hit.snippetBefore)}</span>
                            <mark className="paper-lookup-hit-mark">
                              {scrub(hit.matchedText)}
                            </mark>
                            <span>{scrub(hit.snippetAfter)}</span>
                          </blockquote>

                          <div className="paper-lookup-hit-actions">
                            {isLocalPaper ? (
                              <button
                                type="button"
                                className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                onClick={() =>
                                  handleOpenLocalPaperReader(
                                    hit.paperId,
                                    targetPage,
                                    hit.matchedText,
                                    hit.folderID,
                                  )
                                }
                              >
                                <Icon name="document" size={13} />
                                <span>
                                  {hit.pageNumber !== undefined
                                    ? `跳转阅读第 ${hit.pageNumber} 页`
                                    : "跳转阅读第 1 页"}
                                </span>
                              </button>
                            ) : (
                              onOpenInLiterature && (
                                <button
                                  type="button"
                                  className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                  onClick={() =>
                                    onOpenInLiterature(
                                      hit.doi || hit.paperTitle,
                                    )
                                  }
                                >
                                  <Icon name="search" size={13} />
                                  <span>在 Literature 中查看并下载全文</span>
                                </button>
                              )
                            )}

                            {isLocalPaper && (
                              <>
                                <button
                                  type="button"
                                  className="paper-lookup-action-btn"
                                  disabled={!onSaveNotes}
                                  onClick={() =>
                                    handleQuoteToPaperNote(hit, quoteStateKey)
                                  }
                                >
                                  <Icon name="note" size={13} />
                                  <span>
                                    {quotedHitKeys[quoteStateKey]
                                      ? "已摘录至笔记 ✓"
                                      : "摘录至该文笔记"}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  className="paper-lookup-action-btn"
                                  data-selected={inMatrix ? "true" : undefined}
                                  aria-pressed={inMatrix}
                                  onClick={() => toggleMatrixPaper(hit.paperId)}
                                >
                                  <Icon
                                    name={inMatrix ? "check" : "grid"}
                                    size={13}
                                  />
                                  <span>
                                    {inMatrix
                                      ? "已加入对比矩阵"
                                      : "加入对比矩阵"}
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}

          {/* ================================================================
              TAB 3: 多篇横向对比矩阵 (Comparison Matrix: Web + Local PDFs)
             ================================================================ */}
          {activeTab === "matrix" && (
            <>
              <section
                className="paper-lookup-glass-panel"
                aria-label="横向对比文献选择器"
              >
                <div className="paper-lookup-matrix-toolbar">
                  <div>
                    <strong>
                      勾选对比论文（支持同时对比全网公开检索文献与本地 PDF，已选{" "}
                      {selectedMatrixIds.length} 篇）
                    </strong>
                  </div>
                  <div className="paper-lookup-matrix-actions">
                    {allKnownPublicItems.length > 0 && (
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() =>
                          setSelectedMatrixIds(
                            allKnownPublicItems
                              .slice(0, Math.min(4, allKnownPublicItems.length))
                              .map((it) => `pub:${it.id}`),
                          )
                        }
                      >
                        选前 4 篇全网检索文献
                      </button>
                    )}
                    {papers.length > 0 && (
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() =>
                          setSelectedMatrixIds(
                            papers
                              .slice(0, Math.min(4, papers.length))
                              .map((p) => p.id),
                          )
                        }
                      >
                        选前 4 篇本地 PDF
                      </button>
                    )}
                    {papers.some((p) => p.isFavorite) && (
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() =>
                          setSelectedMatrixIds(
                            papers
                              .filter((p) => p.isFavorite)
                              .slice(0, 8)
                              .map((p) => p.id),
                          )
                        }
                      >
                        仅选收藏
                      </button>
                    )}
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() => setSelectedMatrixIds([])}
                    >
                      清空选择
                    </button>
                  </div>
                </div>

                {allKnownPublicItems.length > 0 && (
                  <div className="paper-lookup-selector-section">
                    <span className="paper-lookup-chip-label">
                      全网公开接口已检索候选（{allKnownPublicItems.length} 篇，无需先下 PDF 即可直接横向对比）：
                    </span>
                    <div className="paper-lookup-selector-grid">
                      {allKnownPublicItems.map((pubItem) => {
                        const key = `pub:${pubItem.id}`;
                        const checked =
                          selectedMatrixIds.includes(key) ||
                          Boolean(
                            pubItem.localPreviewPaperId &&
                              selectedMatrixIds.includes(
                                pubItem.localPreviewPaperId,
                              ),
                          );
                        return (
                          <label
                            key={key}
                            className="paper-lookup-paper-check"
                            data-checked={checked ? "true" : undefined}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleMatrixPaper(key, pubItem)}
                            />
                            <span className="paper-lookup-paper-check-info">
                              <strong>{scrub(pubItem.title)}</strong>
                              <small>
                                {[
                                  pubItem.journal
                                    ? scrub(pubItem.journal)
                                    : undefined,
                                  pubItem.year
                                    ? String(pubItem.year)
                                    : undefined,
                                  pubItem.isOpenAccess ? "公开全文 OA" : "公开题录",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </small>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {papers.length > 0 ? (
                  <div className="paper-lookup-selector-section">
                    {allKnownPublicItems.length > 0 && (
                      <span className="paper-lookup-chip-label">
                        本地资料库已导入 PDF 论文（{papers.length} 篇）：
                      </span>
                    )}
                    <div className="paper-lookup-selector-grid">
                      {papers.map((paper) => {
                        const meta = resolvePaperMetadata(
                          paper,
                          literatureRecords,
                        );
                        const checked = selectedMatrixIds.includes(paper.id);
                        return (
                          <label
                            key={paper.id}
                            className="paper-lookup-paper-check"
                            data-checked={checked ? "true" : undefined}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleMatrixPaper(paper.id)}
                            />
                            <span className="paper-lookup-paper-check-info">
                              <strong>{scrub(meta.title)}</strong>
                              <small>
                                {[
                                  meta.journal ? scrub(meta.journal) : undefined,
                                  meta.year ? String(meta.year) : undefined,
                                  `${paper.pageCount} 页`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </small>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  allKnownPublicItems.length === 0 && (
                    <p
                      style={{
                        margin: 0,
                        fontSize: 12.5,
                        color: "var(--graphite)",
                      }}
                    >
                      暂无已选论文，可先在「全网公开接口查阅」检索并点击「加入对比矩阵」，或导入本地
                      PDF。
                    </p>
                  )
                )}
              </section>

              {matrixRows.length === 0 ? (
                <div className="paper-lookup-empty">
                  <Icon name="grid" size={26} />
                  <strong>
                    请在上方勾选至少 1–2 篇全网查阅文献或本地 PDF 生成横向对比矩阵
                  </strong>
                  <p>
                    系统将自动从 Europe PMC 开放全文片段、公开摘要及本地 PDF
                    全文中确定性抽取定量指标（产率、选择性、温度时间、TOF/TON、R²
                    等）并保留出处溯源。
                  </p>
                </div>
              ) : (
                <>
                  <div className="paper-lookup-matrix-toolbar">
                    <div className="paper-lookup-matrix-actions">
                      {aiSynthesizing ? (
                        <button
                          type="button"
                          className="paper-lookup-action-btn"
                          onClick={handleCancelAiComparison}
                        >
                          <Icon name="close" size={13} />
                          <span>停止 AI 归纳</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                          disabled={matrixRows.length < 2}
                          onClick={() => void handleRunAiComparison()}
                        >
                          <Icon name="spark" size={13} />
                          <span>AI 深度归纳对比</span>
                        </button>
                      )}
                    </div>

                    <div className="paper-lookup-matrix-actions">
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() =>
                          downloadText(
                            "论文横向对比矩阵.md",
                            exportComparisonMatrixMarkdown(
                              matrixRows,
                              citationStyle,
                            ),
                          )
                        }
                      >
                        <Icon name="document" size={13} />
                        <span>导出对比表 (.md)</span>
                      </button>
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() =>
                          downloadText(
                            "论文横向对比矩阵.csv",
                            exportComparisonMatrixCsv(
                              matrixRows,
                              citationStyle,
                            ),
                            "text/csv;charset=utf-8",
                          )
                        }
                      >
                        <Icon name="chart" size={13} />
                        <span>导出 Excel CSV (.csv)</span>
                      </button>
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() => void handleSaveMatrixToProjectNote()}
                      >
                        <Icon name="note" size={13} />
                        <span>存入当前研究笔记</span>
                      </button>
                    </div>
                  </div>

                  <section
                    className="paper-lookup-ai-card"
                    aria-label="多篇文献横向归纳"
                  >
                    <div className="paper-lookup-ai-card-header">
                      <strong>
                        {aiSynthesisText
                          ? "多篇方法学与定量证据横向归纳"
                          : "确定性跨篇证据概览（无需联网 AI 即可实时核查）"}
                      </strong>
                      {aiSynthesisText && (
                        <button
                          type="button"
                          className="paper-lookup-action-btn"
                          onClick={() => setAiSynthesisText("")}
                        >
                          切换回离线概览
                        </button>
                      )}
                    </div>
                    <MarkdownText
                      text={scrub(
                        aiSynthesisText || deterministicCrossSynthesis,
                      )}
                    />
                  </section>

                  <div className="paper-lookup-table-wrap">
                    <table className="paper-lookup-table">
                      <thead>
                        <tr>
                          <th style={{ width: "22%" }}>
                            题名 / 年份 / 期刊 / DOI
                          </th>
                          <th style={{ width: "24%" }}>摘要与核心方法</th>
                          <th style={{ width: "25%" }}>
                            原文定量指标与实验条件 [p.X]
                          </th>
                          <th style={{ width: "15%" }}>核心概念</th>
                          <th style={{ width: "14%" }}>来源状态与研究笔记</th>
                        </tr>
                      </thead>
                      <tbody>
                        {matrixRows.map((row) => (
                          <tr key={row.paperId}>
                            <td>
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 5,
                                }}
                              >
                                <div className="paper-lookup-hit-title-group">
                                  <strong style={{ fontSize: 13 }}>
                                    {scrub(row.title)}
                                  </strong>
                                  <EditorialAlertBadge
                                    isRetracted={row.isRetracted}
                                    editorialAlerts={row.editorialAlerts}
                                  />
                                </div>
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    color: "var(--graphite)",
                                  }}
                                >
                                  {scrub(row.authorsLabel)}
                                  {row.journal ? ` · ${scrub(row.journal)}` : ""}
                                  {row.year ? ` (${row.year})` : ""}
                                </span>
                                <VenueMetricsBadge
                                  venueMetrics={row.venueMetrics}
                                />
                                {row.doi && (
                                  <span
                                    className="paper-lookup-badge paper-lookup-badge--doi"
                                    title={`DOI: ${row.doi}`}
                                  >
                                    DOI: {row.doi}
                                  </span>
                                )}
                                <div>
                                  {row.sourceType === "paper" ? (
                                    <button
                                      type="button"
                                      className="paper-lookup-page-jump"
                                      onClick={() =>
                                        handleOpenLocalPaperReader(
                                          row.paperId,
                                          1,
                                        )
                                      }
                                    >
                                      打开阅读器 [p.1]
                                    </button>
                                  ) : (
                                    row.doi && (
                                      <a
                                        href={`https://doi.org/${encodeURI(row.doi)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="paper-lookup-page-jump"
                                        style={{ textDecoration: "none" }}
                                      >
                                        DOI 原文页 ↗
                                      </a>
                                    )
                                  )}
                                </div>
                              </div>
                            </td>

                            <td>
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 6,
                                }}
                              >
                                <span>{scrub(row.coreSummary)}</span>
                                {row.coreSummaryPage !== undefined && (
                                  <div>
                                    <button
                                      type="button"
                                      className="paper-lookup-page-jump"
                                      title={`跳转至第 ${row.coreSummaryPage} 页`}
                                      onClick={() =>
                                        handleOpenLocalPaperReader(
                                          row.paperId,
                                          row.coreSummaryPage,
                                        )
                                      }
                                    >
                                      [p.{row.coreSummaryPage}]
                                    </button>
                                  </div>
                                )}
                              </div>
                            </td>

                            <td>
                              {row.detectedMetricItems.length > 0 ? (
                                <div className="paper-lookup-metric-list">
                                  {row.detectedMetricItems.map((item, mIdx) => (
                                    <span
                                      key={`${row.paperId}-m-${mIdx}`}
                                      className="paper-lookup-metric-pill"
                                    >
                                      <span>{scrub(item.expression)}</span>
                                      {item.pageNumber !== undefined && (
                                        <button
                                          type="button"
                                          className="paper-lookup-page-jump"
                                          title={`跳转至 PDF 阅读器第 ${item.pageNumber} 页核对原文`}
                                          onClick={() =>
                                            handleOpenLocalPaperReader(
                                              row.paperId,
                                              item.pageNumber,
                                              item.expression,
                                            )
                                          }
                                        >
                                          [p.{item.pageNumber}]
                                        </button>
                                      )}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span
                                  style={{
                                    color: "var(--graphite)",
                                    fontSize: 12,
                                  }}
                                >
                                  未检出原文定量数值（绝不伪造）
                                </span>
                              )}
                            </td>

                            <td>
                              {row.keyConcepts.length > 0 ? (
                                <div className="paper-lookup-concept-pills">
                                  {row.keyConcepts.map((concept) => (
                                    <span
                                      key={concept}
                                      className="paper-lookup-badge"
                                      style={{ cursor: "pointer" }}
                                      title="点击以此概念跨篇检索"
                                      onClick={() => {
                                        if (row.sourceType === "public-lookup") {
                                          void handleRunPublicWebLookup(concept);
                                          setActiveTab("web-lookup");
                                        } else {
                                          setQuery(concept);
                                          setActiveTab("lookup");
                                        }
                                      }}
                                    >
                                      {scrub(concept)}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span style={{ color: "var(--graphite)" }}>
                                  —
                                </span>
                              )}
                            </td>

                            <td>
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 6,
                                }}
                              >
                                {row.bookmarkPages.length > 0 && (
                                  <div className="paper-lookup-metric-list">
                                    {row.bookmarkPages.map((pg) => (
                                      <button
                                        key={pg}
                                        type="button"
                                        className="paper-lookup-page-jump"
                                        title={`跳转至书签第 ${pg} 页`}
                                        onClick={() =>
                                          handleOpenLocalPaperReader(
                                            row.paperId,
                                            pg,
                                          )
                                        }
                                      >
                                        书签 [p.{pg}]
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <span
                                  style={{
                                    fontSize: 12,
                                    color: "var(--graphite)",
                                  }}
                                >
                                  {scrub(row.bookmarksAndNotes)}
                                </span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Reaction Condition Extraction Table -> 1-Click /design Experiment Design Handoff */}
                  <section
                    className="paper-lookup-conditions-panel"
                    data-testid="paper-lookup-conditions-panel"
                    aria-label="文献反应条件结构化提取与实验设计联动"
                  >
                    <div className="paper-lookup-ai-card-header">
                      <div className="paper-lookup-hit-title-group">
                        <Icon name="flask" size={15} />
                        <strong>文献反应条件结构化提取与实验设计联动</strong>
                        <span className="paper-lookup-badge paper-lookup-badge--source">
                          检出 {extractedReactionConditions.length} 条可溯源实验条件
                          · 未提及项标 —（零伪造）
                        </span>
                      </div>

                      <div className="paper-lookup-matrix-actions">
                        <button
                          type="button"
                          data-testid="paper-lookup-handoff-design"
                          className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                          onClick={handleHandoffConditionsToDesign}
                        >
                          <Icon name="flask" size={13} />
                          <span>提取因子范围至实验设计 (/design)</span>
                        </button>
                      </div>
                    </div>

                    {extractedReactionConditions.length === 0 ? (
                      <div
                        style={{
                          fontSize: 12.5,
                          color: "var(--graphite)",
                          lineHeight: 1.5,
                        }}
                      >
                        当前对比文献的公开摘要或已缓存页中暂未检出显式反应条件（温度、时间、溶剂、催化剂或产率），绝不伪造任何实验数值。您仍可点击右上角「提取因子范围至实验设计
                        (/design)」载入待人工核定的基础实验骨架，或先拉取公开 OA PDF
                        全文后再提取。
                      </div>
                    ) : (
                      <div className="paper-lookup-table-wrap">
                        <table className="paper-lookup-table">
                          <thead>
                            <tr>
                              <th>溯源角标</th>
                              <th>催化剂与用量</th>
                              <th>溶剂</th>
                              <th>温度</th>
                              <th>时间</th>
                              <th>气氛 / 光源</th>
                              <th>检测方法</th>
                              <th>产率 / 选择性</th>
                              <th>原文证据句</th>
                            </tr>
                          </thead>
                          <tbody>
                            {extractedReactionConditions.map((cond, cIdx) => (
                              <tr key={`${cond.sourceRef}-${cIdx}`}>
                                <td style={{ whiteSpace: "nowrap" }}>
                                  {cond.paperId && cond.pageNumber ? (
                                    <button
                                      type="button"
                                      className="paper-lookup-page-jump"
                                      title={`跳转至《${scrub(cond.paperTitle)}》第 ${cond.pageNumber} 页`}
                                      onClick={() =>
                                        handleOpenLocalPaperReader(
                                          cond.paperId!,
                                          cond.pageNumber!,
                                        )
                                      }
                                    >
                                      {cond.sourceRef}
                                    </button>
                                  ) : (
                                    <span className="paper-lookup-badge paper-lookup-badge--page">
                                      {cond.sourceRef}
                                    </span>
                                  )}
                                </td>
                                <td>
                                  {[cond.catalyst, cond.catalystLoading]
                                    .filter(Boolean)
                                    .join(" · ") || "—"}
                                </td>
                                <td>{cond.solvent ?? "—"}</td>
                                <td>{cond.temperatureRaw ?? "—"}</td>
                                <td>{cond.timeRaw ?? "—"}</td>
                                <td>{cond.lightOrOxidant ?? "—"}</td>
                                <td>{cond.analyticalMethod ?? "—"}</td>
                                <td>
                                  {cond.yieldOrSelectivity ? (
                                    <span className="paper-lookup-metric-pill">
                                      {scrub(cond.yieldOrSelectivity)}
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td className="paper-lookup-conditions-evidence">
                                  {cond.evidenceSnippet
                                    ? scrub(cond.evidenceSnippet)
                                    : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </>
              )}

              <LookupSotaBenchmarkCard
                projectId={effectiveProjectID}
                topicQuery={
                  webQuery.trim() ||
                  webResponse?.query ||
                  query.trim() ||
                  "文献催化反应体系"
                }
                extractedConditions={extractedReactionConditions}
                onNavigateWorkspace={onNavigateWorkspace}
                onFeedback={setFeedbackBanner}
              />

              <LookupSiAndTableCard
                projectId={effectiveProjectID}
                sources={siAndTableSources}
                onNavigateWorkspace={onNavigateWorkspace}
                onFeedback={setFeedbackBanner}
              />

              <LookupConflictAndCompliancePanel
                fingerprints={extractedSiFingerprints}
                citedPapers={complianceCitedPapers}
                conflictSummaryMarkdown={
                  crossPaperConflicts.conflictSummaryMarkdown
                }
                onFeedback={setFeedbackBanner}
              />

              <LookupMetaAndPrismaPanel
                initialCollapsed
                projectId={effectiveProjectID}
                topicQuery={webQuery || query}
                onFeedback={setFeedbackBanner}
              />

              <LookupBibliometricsBurstPanel
                defaultExpanded={false}
                papers={webResponse?.items}
              />

              <LookupPatentAndReproPanel
                defaultCollapsed
                onFeedback={setFeedbackBanner}
              />

              <LookupManuscriptPreflightPanel initialExpanded={false} />

              <ScientificEngineHubPanel
                defaultDomain="literature-intel"
                title="文献计量、合规审计与八大领域 128 科研计算总控台"
              />
            </>
          )}

          {/* ================================================================
              TAB 4: 标准引文与题录导出 (GB/T 7714 · ACS · APA · BibTeX · RIS)
             ================================================================ */}
          {activeTab === "citations" && (
            <>
              <section
                className="paper-lookup-glass-panel"
                aria-label="标准引文格式切换与导出"
              >
                <div className="paper-lookup-matrix-toolbar">
                  <div
                    className="paper-lookup-style-switcher"
                    role="radiogroup"
                    aria-label="引文格式标准"
                  >
                    {CITATION_STYLES.map((style) => (
                      <button
                        key={style}
                        type="button"
                        className="paper-lookup-query-chip"
                        data-active={
                          citationStyle === style ? "true" : undefined
                        }
                        aria-pressed={citationStyle === style}
                        onClick={() => setCitationStyle(style)}
                      >
                        <span>{CITATION_STYLE_LABELS[style]}</span>
                      </button>
                    ))}
                  </div>

                  <div className="paper-lookup-matrix-actions">
                    <button
                      type="button"
                      className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                      disabled={!formattedBibliography}
                      onClick={() => void handleCopyAllCitations()}
                    >
                      <Icon name="copy" size={13} />
                      <span>一键复制全部引文</span>
                    </button>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      disabled={!formattedBibliography}
                      onClick={handleDownloadCitations}
                    >
                      <Icon name="import" size={13} />
                      <span>
                        下载引文文件 (
                        {citationStyle === "bibtex"
                          ? ".bib"
                          : citationStyle === "ris"
                            ? ".ris"
                            : citationStyle === "csljson"
                              ? "CSL-JSON (.json)"
                              : ".txt"}
                        )
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="paper-lookup-export-prisma"
                      className="paper-lookup-action-btn"
                      onClick={handleExportPrismaReview}
                    >
                      <Icon name="document" size={13} />
                      <span>导出 PRISMA 检索综述初稿 (.md)</span>
                    </button>
                    <button
                      type="button"
                      data-testid="paper-lookup-export-rocrate-btn"
                      className="paper-lookup-action-btn"
                      onClick={handleExportFairRoCrateArchive}
                    >
                      <Icon name="check" size={13} />
                      <span>导出 FAIR 科研溯源包 (RO-Crate + SHA-256)</span>
                    </button>
                  </div>
                </div>

                {matrixRows.length === 0 ? (
                  <div className="paper-lookup-empty">
                    <Icon name="book" size={26} />
                    <strong>尚未勾选需要生成引文的论文</strong>
                    <p>
                      可在「全网公开接口查阅」卡片点击「加入对比矩阵」，或在「多篇横向对比矩阵」中勾选目标文献，此处将基于公开权威元数据生成零幻觉标准引文。
                    </p>
                  </div>
                ) : (
                  <>
                    <pre
                      className="paper-lookup-citation-preview"
                      aria-label="格式化标准引文预览"
                    >
                      {scrub(formattedBibliography)}
                    </pre>

                    <div className="paper-lookup-citation-audit-list">
                      <strong style={{ fontSize: 12.5 }}>
                        题录元数据完整性核查（已选 {matrixRows.length}{" "}
                        篇，缺失字段绝不编造）
                      </strong>
                      {matrixRows.map((row, idx) => {
                        const singleCitation = formatAcademicCitation(
                          comparisonRowToCitationInput(row),
                          citationStyle,
                          idx + 1,
                        );
                        const missingFields: string[] = [];
                        if (row.authors.length === 0) missingFields.push("作者");
                        if (!row.journal) missingFields.push("期刊");
                        if (row.year === undefined) missingFields.push("年份");
                        if (!row.doi) missingFields.push("DOI");

                        return (
                          <div
                            key={row.paperId}
                            className="paper-lookup-citation-audit-row"
                          >
                            <div
                              style={{
                                display: "flex",
                                flexWrap: "wrap",
                                alignItems: "center",
                                gap: 8,
                                minWidth: 0,
                              }}
                            >
                              <strong>
                                [{idx + 1}] {scrub(row.title)}
                              </strong>
                              <EditorialAlertBadge
                                isRetracted={row.isRetracted}
                                editorialAlerts={row.editorialAlerts}
                              />
                              <VenueMetricsBadge
                                venueMetrics={row.venueMetrics}
                              />
                              {missingFields.length === 0 ? (
                                <span
                                  className="paper-lookup-badge paper-lookup-badge--doi"
                                  title="作者、期刊、年份、DOI 均已齐备"
                                >
                                  元数据完整 ✓
                                </span>
                              ) : (
                                <span className="paper-lookup-badge">
                                  待补充：{missingFields.join(" / ")}
                                </span>
                              )}
                            </div>

                            <div className="paper-lookup-matrix-actions">
                              {missingFields.length > 0 &&
                                onOpenInLiterature && (
                                  <button
                                    type="button"
                                    className="paper-lookup-action-btn"
                                    onClick={() =>
                                      onOpenInLiterature(row.doi || row.title)
                                    }
                                  >
                                    <Icon name="search" size={12} />
                                    <span>在 Literature 核验补全 DOI</span>
                                  </button>
                                )}
                              <button
                                type="button"
                                className="paper-lookup-action-btn"
                                onClick={() => {
                                  void navigator.clipboard
                                    ?.writeText(singleCitation)
                                    .then(() =>
                                      setFeedbackBanner(
                                        `已复制《${scrub(row.title)}》单条引文。`,
                                      ),
                                    )
                                    .catch(() => undefined);
                                }}
                              >
                                <Icon name="copy" size={12} />
                                <span>复制单条</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                <LookupBibCleanerCard defaultExpanded={false} />
              </section>

              <LookupZoteroSyncCard
                items={zoteroSyncItems}
                literature={resolvedLiterature}
                onFeedback={setFeedbackBanner}
              />

              {/* Batch .bib / .ris / DOI Bibliography Verifier & OA Enrichment */}
              <section
                className="paper-lookup-verifier-panel"
                data-testid="paper-lookup-bib-verifier"
                aria-label="批量引文核验打假与 OA 补全器"
              >
                <div className="paper-lookup-matrix-toolbar">
                  <div className="paper-lookup-hit-title-group">
                    <Icon name="check" size={15} />
                    <strong>批量引文核验打假与 OA 补全器</strong>
                    <span className="paper-lookup-badge paper-lookup-badge--source">
                      支持 DOI 列表 · BibTeX (.bib) · RIS (.ris) · 稿件参考文献表
                    </span>
                  </div>

                  <div className="paper-lookup-matrix-actions">
                    <input
                      ref={bibFileInputRef}
                      type="file"
                      accept=".bib,.ris,.txt,text/plain"
                      style={{ display: "none" }}
                      aria-label="上传引文文件 (.bib/.ris/.txt)"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        void handleBibFilePicked(file);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() => bibFileInputRef.current?.click()}
                    >
                      <Icon name="import" size={13} />
                      <span>导入 .bib / .ris / .txt 文件</span>
                    </button>
                    {bibRawInput && (
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() => {
                          setBibRawInput("");
                          setBibVerifyResponse(null);
                        }}
                      >
                        <Icon name="close" size={12} />
                        <span>清空输入</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="paper-lookup-bib-verify-btn"
                      className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                      disabled={bibVerifying || !bibRawInput.trim()}
                      onClick={() => void handleRunBibVerify()}
                    >
                      <Icon name="search" size={13} />
                      <span>
                        {bibVerifying ? "正在逐条核验…" : "公开库逐条核验"}
                      </span>
                    </button>
                  </div>
                </div>

                <textarea
                  ref={bibTextareaRef}
                  className="paper-lookup-verifier-textarea"
                  aria-label="批量引文核验输入框"
                  aria-keyshortcuts="/"
                  placeholder="在此粘贴论文初稿或 AI 生成的参考文献列表（支持纯 DOI、BibTeX @article{...}、RIS TY  - ... 或 [1] 作者. 标题. 期刊...），逐条连接 Crossref / OpenAlex / PubMed 核查真伪、撤稿状态与免费 OA 全文…"
                  value={bibRawInput}
                  onChange={(e) => setBibRawInput(e.target.value)}
                />

                {bibVerifyResponse && (
                  <>
                    <div
                      className="paper-lookup-verifier-summary"
                      role="status"
                      aria-label="批量引文核验统计汇总"
                    >
                      <span className="paper-lookup-badge paper-lookup-badge--doi">
                        已核验真引文 {bibVerifyResponse.verifiedCount}
                      </span>
                      <span className="paper-lookup-badge paper-lookup-badge--erratum">
                        元数据不符预警 {bibVerifyResponse.mismatchCount}
                      </span>
                      <span className="paper-lookup-badge paper-lookup-badge--retracted">
                        未检出疑似幻觉 {bibVerifyResponse.notFoundCount}
                      </span>
                      <span className="paper-lookup-badge paper-lookup-badge--retracted">
                        撤稿或勘误 {bibVerifyResponse.retractedCount}
                      </span>
                      <span className="paper-lookup-badge paper-lookup-badge--oa">
                        免费 OA 全文可用 {bibVerifyResponse.openAccessCount}
                      </span>
                      <span
                        style={{ fontSize: 11.5, color: "var(--graphite)" }}
                      >
                        共核验 {bibVerifyResponse.totalCount} 条 · 耗时{" "}
                        {bibVerifyResponse.durationMs} ms
                      </span>
                    </div>

                    <div className="paper-lookup-hit-list">
                      {bibVerifyResponse.results.map((entry) => {
                        const matched = entry.matchedPaper;
                        return (
                          <article
                            key={`verify-${entry.index}`}
                            className="paper-lookup-verifier-card"
                            data-verdict={entry.verdict}
                          >
                            <div className="paper-lookup-hit-top">
                              <div className="paper-lookup-hit-title-group">
                                <span className="paper-lookup-badge paper-lookup-badge--page">
                                  [#{entry.index + 1}]
                                </span>
                                <span
                                  className={`paper-lookup-badge ${
                                    entry.verdict === "verified"
                                      ? "paper-lookup-badge--doi"
                                      : entry.verdict === "metadata_mismatch"
                                        ? "paper-lookup-badge--erratum"
                                        : "paper-lookup-badge--retracted"
                                  }`}
                                >
                                  {entry.verdictLabel}
                                </span>
                                {matched && (
                                  <>
                                    <EditorialAlertBadge
                                      isRetracted={matched.isRetracted}
                                      editorialAlerts={matched.editorialAlerts}
                                    />
                                    {matched.isOpenAccess && (
                                      <span className="paper-lookup-badge paper-lookup-badge--oa">
                                        免费 OA 全文可用
                                      </span>
                                    )}
                                    <VenueMetricsBadge
                                      venueMetrics={matched.venueMetrics}
                                    />
                                  </>
                                )}
                              </div>

                              {matched && (
                                <div className="paper-lookup-matrix-actions">
                                  <button
                                    type="button"
                                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                                    onClick={() =>
                                      handleMergeDiscoveredPaper(matched)
                                    }
                                  >
                                    <Icon name="check" size={12} />
                                    <span>采纳官方题录并加入当前列表</span>
                                  </button>
                                  {matched.isOpenAccess && (
                                    <button
                                      type="button"
                                      className="paper-lookup-action-btn"
                                      onClick={() =>
                                        void handleFetchPublicPdfAndRead(
                                          matched,
                                        )
                                      }
                                    >
                                      <Icon name="import" size={12} />
                                      <span>获取公开 PDF</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            <div
                              style={{
                                fontSize: 11.5,
                                color: "var(--graphite)",
                                fontFamily:
                                  "Cascadia Mono, Consolas, ui-monospace, monospace",
                              }}
                            >
                              原始输入：{scrub(entry.candidate.rawText)}
                            </div>

                            {entry.issues.length > 0 && (
                              <ul className="paper-lookup-verifier-issues">
                                {entry.issues.map((iss, iIdx) => (
                                  <li key={iIdx}>{scrub(iss)}</li>
                                ))}
                              </ul>
                            )}

                            {matched && (
                              <div className="paper-lookup-web-meta-line">
                                <strong>
                                  官方题录：{scrub(matched.title)}
                                </strong>
                                {matched.authors.length > 0 && (
                                  <span>
                                    · {scrub(matched.authors.slice(0, 4).join(", "))}
                                  </span>
                                )}
                                {matched.journal && (
                                  <span>· {scrub(matched.journal)}</span>
                                )}
                                {matched.year && <span>· {matched.year}</span>}
                                {matched.doi && (
                                  <span className="paper-lookup-badge paper-lookup-badge--doi">
                                    DOI: {matched.doi}
                                  </span>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}

                <LookupBibCleanerCard defaultExpanded={false} />
              </section>
            </>
          )}
        </div>
      </div>
    </WorkspaceModuleShell>
  );
}
