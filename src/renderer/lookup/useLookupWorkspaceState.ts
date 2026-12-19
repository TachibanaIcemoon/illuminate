import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type { IlluminateAPI } from "../../shared/ipc";
import {
  CITATION_STYLE_LABELS,
  buildPrismaLookupReviewMarkdown,
  formatAcademicCitationBatch,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import {
  buildDesignHandoffFromConditions,
  extractReactionConditionsFromSources,
  requestLiteratureDesignHandoff,
} from "../../shared/literature/designHandoff";
import {
  dispatchOpenPaperAtPage,
  type PaperLookupNavigateDetail,
} from "../../shared/literature/pdfEvents";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicAcademicSourceID,
  type PublicBibliographyVerifyResponse,
  type PublicLookupPaperItem,
  type PublicPaperLookupResponse,
  type PublicPaperSnowballResponse,
  type PublicSnowballSeed,
} from "../../shared/literature/publicLookupTypes";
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
import type { WorkspaceModuleChromeProps } from "../modules/shared/WorkspaceProjectBar";
import {
  DEFAULT_PROJECT_ID,
  requestKnowledgeNetworkSelection,
} from "../projects/types";
import { saveResearchNote } from "../research/context";
import { downloadText } from "../utils/download";
import {
  buildEnhancedCitationOutput,
  buildEnhancedEndNoteTaggedOutput,
  formatSingleEnhancedLookupCitation,
} from "./invisibleCitationEnhancer";
import { listLookupDisciplineTemplates } from "./lookupQuickTemplates";
import {
  DEFAULT_INLINE_CITATION_POLISH_OPTIONS,
  TRACE_STATUS_LABELS,
  buildSafeExternalPaperUrl,
  type InlineCitationPolishOptions,
  type PaperLookupTabID,
  type WebLookupSortMode,
} from "./lookupViewTypes";
import type { LookupWebStreamingProgress } from "./LookupWebSearchView";
import {
  buildConditionSources,
  buildDeterministicCrossSynthesis,
  buildSelectedSnowballSeeds,
  buildSiAndTableSources,
  buildSourceTraceSummary,
  buildZoteroSyncItems,
} from "./lookupWorkspaceDerived";
import {
  PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS,
  buildDeterministicPublicLookupBrief,
  buildPaperComparisonMatrix,
  clearPersistentPdfPageCache,
  comparisonRowToCitationInput,
  computeIncrementalNewPaperKeys,
  deleteLookupSnapshot,
  exportComparisonMatrixMarkdown,
  findMatchingLocalPaperForLookupItem,
  getPaperLookupIndexStats,
  getPdfPageCacheStats,
  hasConfiguredAiProvider,
  hydratePdfPageCacheFromIndexedDB,
  indexPapersBatch,
  listLookupSnapshots,
  makeLookupPaperKey,
  planAutonomousLookupQueries,
  publicLookupItemToCitationInput,
  runPublicBibliographyVerifyClient,
  runPublicPaperLookupClient,
  runPublicPaperSnowballClient,
  saveLookupSnapshot,
  searchAcrossPapers,
  synthesizePublicLookupBrief,
  togglePinLookupSnapshot,
  type PaperLookupSnapshot,
  type PaperPassageHit,
  type PdfPageCacheStats,
  type PublicLiteratureCapableAPI,
} from "./paperLookupEngine";
import { runProgressivePublicPaperLookup } from "./progressivePublicLookup";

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

export function useLookupWorkspaceState(props: PaperLookupWorkspaceProps) {
  const {
    papers,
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
    onSaveNotes,
    onOpenPaper,
    onOpenInLiterature,
  } = props;

  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = useCallback(
    (value: string) => (blindReview.enabled ? anonymizeText(value) : value),
    [blindReview.enabled],
  );

  const [activeTab, setActiveTab] = useState<PaperLookupTabID>(initialTab);

  // Stage 1: Public 7-Source Streaming Web Lookup State
  const [webQuery, setWebQuery] = useState<string>(
    initialWebQuery || initialWebResponse?.query || "",
  );
  const [enabledSources, setEnabledSources] = useState<
    PublicAcademicSourceID[]
  >(() => PUBLIC_ACADEMIC_SOURCES.map((s) => s.id));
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

  const [streamingProgress, setStreamingProgress] =
    useState<LookupWebStreamingProgress | null>(null);
  const [pendingSourceIds, setPendingSourceIds] = useState<
    PublicAcademicSourceID[]
  >([]);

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
  const [fetchingPdfIds, setFetchingPdfIds] = useState<Record<string, boolean>>(
    {},
  );
  const [fetchedPreviewMap, setFetchedPreviewMap] = useState<
    Record<string, string>
  >({});
  const [fetchErrorMap, setFetchErrorMap] = useState<Record<string, string>>(
    {},
  );
  const [webSortBy, setWebSortBy] = useState<WebLookupSortMode>("relevance");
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

  // Stage 3a: Local PDF Per-Page Full-Text Passage Search State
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

  // Stage 3b & Stage 4: Comparison Matrix & Inline-Polished Citations State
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
  const [citationPolishOptions, setCitationPolishOptions] =
    useState<InlineCitationPolishOptions>(
      DEFAULT_INLINE_CITATION_POLISH_OPTIONS,
    );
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
    props.projects?.selected?.id ??
    props.projects?.selectedID ??
    props.projectID ??
    DEFAULT_PROJECT_ID;

  // Snapshots & Incremental Watch
  const [lookupSnapshots, setLookupSnapshots] = useState<PaperLookupSnapshot[]>(
    () => listLookupSnapshots(effectiveProjectID),
  );
  const [activeSnapshotId, setActiveSnapshotId] = useState<string | null>(null);
  const [incrementalWatching, setIncrementalWatching] =
    useState<boolean>(false);
  const [incrementalNewKeys, setIncrementalNewKeys] = useState<string[]>([]);

  // Stage 2: Citation Snowballing Drawer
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

  // Batch Bibliography Verifier State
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

  useEffect(() => {
    setLookupSnapshots(listLookupSnapshots(effectiveProjectID));
    setActiveSnapshotId(null);
    setIncrementalNewKeys([]);
  }, [effectiveProjectID]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const hydrated = await hydratePdfPageCacheFromIndexedDB(papers);
      if (cancelled) return;
      if (hydrated > 0) setIndexTick((v) => v + 1);
      const stats = await getPdfPageCacheStats();
      if (!cancelled) setPdfCacheStats(stats);
    })();
    return () => {
      cancelled = true;
    };
  }, [papers, indexTick]);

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
        if (active && Array.isArray(records)) setLiteratureRecords(records);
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
        if (indexAbortRef.current === controller) setIndexing(false);
      }
    },
    [desktopAvailable, papers, resolvePdfReader],
  );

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

  const parseYear = (raw: string): number | undefined => {
    const num = Number(raw.trim());
    return raw.trim() && Number.isInteger(num) && num > 1500 ? num : undefined;
  };
  const parsedWebYearFrom = useMemo(
    () => parseYear(webYearFromInput),
    [webYearFromInput],
  );
  const parsedWebYearTo = useMemo(
    () => parseYear(webYearToInput),
    [webYearToInput],
  );
  const parsedYearFrom = useMemo(
    () => parseYear(yearFromInput),
    [yearFromInput],
  );
  const parsedYearTo = useMemo(() => parseYear(yearToInput), [yearToInput]);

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
    setPendingSourceIds([]);
    setStreamingProgress(null);
    setFeedbackBanner("已停止本次公开学术接口查阅请求。");
  }, []);

  const handleRunPublicWebLookup = useCallback(
    async (overrideGoal?: string) => {
      const targetGoal = (overrideGoal ?? webQuery).trim();
      if (!targetGoal) {
        setFeedbackBanner("请输入研究课题、科学问题、关键词或 DOI 后开始查阅。");
        return;
      }
      if (overrideGoal !== undefined) setWebQuery(overrideGoal);

      const token = ++webLookupTokenRef.current;
      const aiClient =
        ai ?? (typeof window !== "undefined" ? window.illuminate?.ai : undefined);

      setWebSearching(true);
      setWebSynthesisUsedAI(false);
      setWebFilterText("");
      setFetchErrorMap({});
      setPendingSourceIds([...enabledSources]);
      setStreamingProgress({
        completedCount: 0,
        totalSources: enabledSources.length,
        isComplete: false,
      });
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
          `步骤 2/4：正在渐进流式请求 ${enabledSources.length} 大公开学术接口…`,
        );

        const response = await runProgressivePublicPaperLookup(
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
            literature: resolvedLiterature,
            localPapers: papers,
            literatureRecords,
            shouldAbort: () => token !== webLookupTokenRef.current,
            onProgress: (snap) => {
              if (token !== webLookupTokenRef.current) return;
              setPendingSourceIds([...snap.pendingSources]);
              setStreamingProgress({
                completedCount: snap.completedCount,
                totalSources: snap.totalSources,
                isComplete: snap.isComplete,
                firstPaintMs: snap.firstPaintMs,
              });
              if (!snap.isComplete) {
                setWebStageLabel(
                  `步骤 2/4：已返回 ${snap.completedCount}/${snap.totalSources} 源 · 实时融合 ${snap.response.items.length} 篇…`,
                );
              }
              if (snap.response.items.length > 0 || snap.isComplete) {
                setWebResponse(snap.response);
                setWebSynthesisMarkdown(
                  buildDeterministicPublicLookupBrief(
                    targetGoal,
                    snap.response.items,
                  ),
                );
              }
            },
          },
        );
        if (token !== webLookupTokenRef.current) return;

        setWebResponse(response);
        setPendingSourceIds([]);
        if (response.items.length > 0) {
          setPinnedPublicItems((prev) => {
            const next = { ...prev };
            for (const item of response.items) next[item.id] = item;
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
        setWebSynthesisMarkdown(
          buildDeterministicPublicLookupBrief(targetGoal, response.items),
        );
        setWebStageLabel("");
      } catch (cause) {
        if (token !== webLookupTokenRef.current) return;
        setWebStageLabel("");
        setPendingSourceIds([]);
        setFeedbackBanner(
          cause instanceof Error
            ? `公开接口查阅出错：${cause.message}`
            : "公开接口查阅未完成，请检查网络连接。",
        );
      } finally {
        if (token === webLookupTokenRef.current) {
          setWebSearching(false);
          setPendingSourceIds([]);
        }
      }
    },
    [
      ai,
      effectiveProjectID,
      enabledSources,
      literatureRecords,
      papers,
      parsedWebYearFrom,
      parsedWebYearTo,
      preferences?.provider,
      resolvedLiterature,
      selectedMatrixIds,
      webOpenAccessOnly,
      webQuery,
    ],
  );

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
        setFeedbackBanner(
          "已完成 AI 深度查阅综述（全部引文通过真实 DOI 守卫校验）。",
        );
      }
    } finally {
      setWebSynthesizingAI(false);
    }
  }, [ai, preferences?.provider, webResponse]);

  const handleExportWebLookupReport = useCallback(() => {
    if (!webResponse) return;
    const bib =
      citationStyle === "csljson"
        ? formatAcademicCitationBatch(
            webResponse.items.map(publicLookupItemToCitationInput),
            citationStyle,
          )
        : webResponse.items
            .map((item, idx) =>
              formatSingleEnhancedLookupCitation({
                item,
                style: citationStyle,
                index: idx + 1,
                options: citationPolishOptions,
                candidatePool: webResponse.items,
              }),
            )
            .join(citationStyle === "bibtex" || citationStyle === "ris" ? "\n\n" : "\n");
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
      "## 一、七源并发检索轨迹",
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
  }, [citationPolishOptions, citationStyle, webResponse, webSynthesisMarkdown]);

  const handleOpenLocalPaperReader = useCallback(
    (
      paperId: string,
      pageNumber = 1,
      searchQuery?: string,
      folderId?: string,
    ) => {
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
        findMatchingLocalPaperForLookupItem(item, papers, literatureRecords)
          ?.id;

      if (existingLocalId) {
        handleOpenLocalPaperReader(
          existingLocalId,
          1,
          webResponse?.query?.slice(0, 60),
        );
        return;
      }

      const fetchPdfFn = resolvedLiterature?.publicFetchPdf;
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
      literatureRecords,
      onOpenPaper,
      papers,
      resolvedLiterature?.publicFetchPdf,
      webResponse?.query,
    ],
  );

  const sourceTraceSummary = useMemo(
    () =>
      buildSourceTraceSummary({
        webResponse,
        enabledSources,
        webSearching,
        pendingSourceIds,
      }),
    [enabledSources, pendingSourceIds, webResponse, webSearching],
  );

  const allKnownPublicItems = useMemo<readonly PublicLookupPaperItem[]>(() => {
    const map = new Map<string, PublicLookupPaperItem>();
    for (const item of Object.values(pinnedPublicItems)) map.set(item.id, item);
    for (const item of webResponse?.items ?? []) map.set(item.id, item);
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

  const citationPolishResult = useMemo(
    () =>
      buildEnhancedCitationOutput({
        rows: matrixRows,
        style: citationStyle,
        options: citationPolishOptions,
        candidatePool: allKnownPublicItems,
      }),
    [allKnownPublicItems, citationPolishOptions, citationStyle, matrixRows],
  );

  const handleToggleCitationPolishOption = useCallback(
    (key: keyof InlineCitationPolishOptions) => {
      setCitationPolishOptions((prev) => ({ ...prev, [key]: !prev[key] }));
    },
    [],
  );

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
        if (prev.includes(matrixId)) return prev.filter((id) => id !== matrixId);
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

  const deterministicCrossSynthesis = useMemo(
    () => buildDeterministicCrossSynthesis(matrixRows),
    [matrixRows],
  );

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

  const formattedBibliography = citationPolishResult.formattedText;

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

  const formatSingleWebItemCitation = useCallback(
    (item: PublicLookupPaperItem, rankNum: number) =>
      formatSingleEnhancedLookupCitation({
        item,
        style: citationStyle,
        index: rankNum,
        options: citationPolishOptions,
        candidatePool: allKnownPublicItems,
      }),
    [allKnownPublicItems, citationPolishOptions, citationStyle],
  );

  const handleDownloadEndNoteEnw = useCallback(() => {
    const enwText = buildEnhancedEndNoteTaggedOutput({
      rows: matrixRows,
      options: citationPolishOptions,
      candidatePool: allKnownPublicItems,
    });
    if (!enwText) return;
    downloadText(
      "illuminate-citations.enw",
      enwText,
      "application/x-endnote-refer;charset=utf-8",
    );
    setFeedbackBanner(
      `已导出全部 ${matrixRows.length} 篇 EndNote (.enw) 题录文件。`,
    );
  }, [allKnownPublicItems, citationPolishOptions, matrixRows]);

  const handleQuickLoadWebItemsToCitations = useCallback(() => {
    const sourceItems = webResponse?.items?.length
      ? webResponse.items
      : allKnownPublicItems;
    if (sourceItems.length === 0) return;
    const ids = sourceItems.slice(0, 8).map((it) => {
      const localId =
        fetchedPreviewMap[it.id] ??
        it.localPreviewPaperId ??
        findMatchingLocalPaperForLookupItem(it, papers, literatureRecords)?.id;
      return localId ?? `pub:${it.id}`;
    });
    setSelectedMatrixIds(ids);
    setFeedbackBanner(`已载入当前检索结果前 ${ids.length} 篇文献至引文导出列表。`);
  }, [
    allKnownPublicItems,
    fetchedPreviewMap,
    literatureRecords,
    papers,
    webResponse?.items,
  ]);

  const handleQuickLoadLocalPapersToCitations = useCallback(() => {
    if (papers.length === 0) return;
    const ids = papers.slice(0, 8).map((p) => p.id);
    setSelectedMatrixIds(ids);
    setFeedbackBanner(`已载入本地资料库前 ${ids.length} 篇论文至引文导出列表。`);
  }, [papers]);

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
      for (const it of snap.response.items) next[it.id] = it;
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
      setLookupSnapshots(togglePinLookupSnapshot(effectiveProjectID, snapshotId));
    },
    [effectiveProjectID],
  );

  const handleDeleteSnapshot = useCallback(
    (snapshotId: string) => {
      setLookupSnapshots(deleteLookupSnapshot(effectiveProjectID, snapshotId));
      if (activeSnapshotId === snapshotId) setActiveSnapshotId(null);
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
      setPendingSourceIds([...enabledSources]);
      try {
        const freshResponse = await runProgressivePublicPaperLookup(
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
            literature: resolvedLiterature,
            localPapers: papers,
            literatureRecords,
            onProgress: (snap) => {
              setPendingSourceIds([...snap.pendingSources]);
              setStreamingProgress({
                completedCount: snap.completedCount,
                totalSources: snap.totalSources,
                isComplete: snap.isComplete,
                firstPaintMs: snap.firstPaintMs,
              });
              if (snap.response.items.length > 0) {
                setWebResponse(snap.response);
              }
            },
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
          for (const it of freshResponse.items) next[it.id] = it;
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
        setPendingSourceIds([]);
      }
    },
    [
      activeSnapshotId,
      effectiveProjectID,
      enabledSources,
      literatureRecords,
      lookupSnapshots,
      papers,
      parsedWebYearFrom,
      parsedWebYearTo,
      resolvedLiterature,
      selectedMatrixIds,
      webOpenAccessOnly,
      webPlannedQueries,
      webQuery,
      webResponse,
    ],
  );

  const selectedSnowballSeeds = useMemo(
    () =>
      buildSelectedSnowballSeeds({
        selectedMatrixIds,
        allKnownPublicItems,
        papers,
        literatureRecords,
        webResponse,
      }),
    [allKnownPublicItems, literatureRecords, papers, selectedMatrixIds, webResponse],
  );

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
          { seeds, limitPerDirection: 8 },
          {
            literature: resolvedLiterature,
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
    [literatureRecords, papers, resolvedLiterature],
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
        return prev.length >= 8
          ? [...prev.slice(1), matrixKey]
          : [...prev, matrixKey];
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
        for (const item of incomingItems) next[item.id] = item;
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
          webPlannedQueries.length > 0 ? [...webPlannedQueries] : [fallbackQuery],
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
        const nextResp: PublicPaperLookupResponse = {
          ...base,
          items: nextItems,
          totalRawHits: Math.max(
            base.totalRawHits + newlyMerged.length,
            nextItems.length,
          ),
          deduplicatedCount: nextItems.length,
          openAccessCount: nextItems.filter((it) => it.isOpenAccess).length,
          retractedOrAlertCount: nextItems.filter(
            (it) =>
              Boolean(it.isRetracted) ||
              Boolean(it.editorialAlerts && it.editorialAlerts.length > 0),
          ).length,
        };
        webResponseRef.current = nextResp;
        setWebResponse(nextResp);
        setWebSynthesisMarkdown(
          buildDeterministicPublicLookupBrief(nextResp.query, nextResp.items),
        );
      }
      if (newlyMergedKeys.length > 0) {
        setIncrementalNewKeys((prev) => [...new Set([...prev, ...newlyMergedKeys])]);
      }
      setSelectedMatrixIds((prev) => {
        let next = [...prev];
        for (const item of incomingItems) {
          const resolvedLocal =
            fetchedPreviewMap[item.id] ??
            item.localPreviewPaperId ??
            findMatchingLocalPaperForLookupItem(item, papers, literatureRecords)?.id;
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
    (item: PublicLookupPaperItem) => handleMergeWatchItems([item]),
    [handleMergeWatchItems],
  );

  const handleSendToKnowledgeNetwork = useCallback(() => {
    const localIdSet = new Set<string>();
    for (const matId of selectedMatrixIds) {
      if (!matId.startsWith("pub:") && !matId.startsWith("lit:")) {
        if (papers.some((p) => p.id === matId)) localIdSet.add(matId);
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
      for (const p of papers.slice(0, 6)) localIdSet.add(p.id);
    }
    requestKnowledgeNetworkSelection({
      paperIDs: [...localIdSet],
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

  const conditionSources = useMemo(() => {
    void indexTick;
    return buildConditionSources({ matrixRows, papers, allKnownPublicItems });
  }, [allKnownPublicItems, indexTick, matrixRows, papers]);

  const extractedReactionConditions = useMemo(
    () => extractReactionConditionsFromSources(conditionSources),
    [conditionSources],
  );

  const siAndTableSources = useMemo(() => {
    void indexTick;
    return buildSiAndTableSources({
      conditionSources,
      matrixRows,
      papers,
      allKnownPublicItems,
      fetchedPreviewMap,
      literatureRecords,
    });
  }, [
    allKnownPublicItems,
    conditionSources,
    fetchedPreviewMap,
    indexTick,
    literatureRecords,
    matrixRows,
    papers,
  ]);

  const zoteroSyncItems = useMemo(
    () =>
      buildZoteroSyncItems({
        matrixRows,
        allKnownPublicItems,
        webItems: webResponse?.items ?? [],
        extractedReactionConditions,
        fetchedPreviewMap,
        papers,
        literatureRecords,
      }),
    [
      allKnownPublicItems,
      extractedReactionConditions,
      fetchedPreviewMap,
      literatureRecords,
      matrixRows,
      papers,
      webResponse?.items,
    ],
  );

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

  const handleExportPrismaReview = useCallback(() => {
    const topic =
      webResponse?.query ||
      webQuery.trim() ||
      query.trim() ||
      matrixRows[0]?.title ||
      "文献检索与证据综述";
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
      traces: webResponse?.traces ?? [],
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
          literature: resolvedLiterature,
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
  }, [bibRawInput, literatureRecords, papers, resolvedLiterature]);

  const handleBibFilePicked = useCallback(async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setBibRawInput(text);
      setFeedbackBanner(
        `已载入引文文件《${file.name}》，点击「公开库逐条核验」即可开始核查。`,
      );
    } catch {
      setFeedbackBanner(
        "读取引文文件失败，请确认文件为 UTF-8 编码的 .bib / .ris / .txt。",
      );
    }
  }, []);

  return {
    scrub,
    activeTab,
    setActiveTab,
    effectiveProjectID,
    resolvedLiterature,
    workspaceRootRef,
    webSearchInputRef,
    localSearchInputRef,
    bibTextareaRef,
    bibFileInputRef,
    feedbackBanner,
    setFeedbackBanner,
    showSettingsActionInBanner,
    setShowSettingsActionInBanner,
    webQuery,
    setWebQuery,
    enabledSources,
    togglePublicSource,
    webOpenAccessOnly,
    setWebOpenAccessOnly,
    webYearFromInput,
    setWebYearFromInput,
    webYearToInput,
    setWebYearToInput,
    disciplineTemplates,
    webSearching,
    webStageLabel,
    webStrategyNote,
    webPlannerUsedAI,
    webPlannedQueries,
    webResponse,
    sourceTraceSummary,
    streamingProgress,
    lookupSnapshots,
    activeSnapshotId,
    incrementalWatching,
    incrementalNewKeys,
    handleRestoreSnapshot,
    handleTogglePinSnapshot,
    handleDeleteSnapshot,
    handleRunIncrementalWatch,
    handleMergeWatchItems,
    handleMergeSingleWatchItem,
    webSynthesisMarkdown,
    webSynthesisUsedAI,
    webSynthesizingAI,
    handleRunPublicWebLookup,
    handleCancelPublicWebLookup,
    handleRunAiWebSynthesis,
    handleExportWebLookupReport,
    webFilterText,
    setWebFilterText,
    webSortBy,
    setWebSortBy,
    fetchedPreviewMap,
    fetchingPdfIds,
    fetchErrorMap,
    selectedMatrixIds,
    setSelectedMatrixIds,
    toggleMatrixPaper,
    selectedSnowballSeeds,
    snowballOpen,
    setSnowballOpen,
    snowballLoading,
    snowballResponse,
    snowballSeedTitles,
    handleRunSnowball,
    handleSendToKnowledgeNetwork,
    handleMergeDiscoveredPaper,
    handleOpenLocalPaperReader,
    handleFetchPublicPdfAndRead,
    scopeFilter,
    setScopeFilter,
    yearFromInput,
    setYearFromInput,
    yearToInput,
    setYearToInput,
    includeLiteratureRecords,
    setIncludeLiteratureRecords,
    literatureRecords,
    pdfCacheStats,
    indexStats,
    indexing,
    indexProgress,
    runFullTextIndex,
    handleForceRefreshPdfCache,
    query,
    setQuery,
    passageHits,
    quotedHitKeys,
    handleQuoteToPaperNote,
    allKnownPublicItems,
    matrixRows,
    citationStyle,
    setCitationStyle,
    citationPolishOptions,
    handleToggleCitationPolishOption,
    citationPolishResult,
    aiSynthesizing,
    aiSynthesisText,
    setAiSynthesisText,
    deterministicCrossSynthesis,
    handleRunAiComparison,
    handleCancelAiComparison,
    handleSaveMatrixToProjectNote,
    extractedReactionConditions,
    handleHandoffConditionsToDesign,
    siAndTableSources,
    zoteroSyncItems,
    handleCopyAllCitations,
    handleDownloadCitations,
    handleDownloadEndNoteEnw,
    handleQuickLoadWebItemsToCitations,
    handleQuickLoadLocalPapersToCitations,
    formatSingleWebItemCitation,
    handleExportPrismaReview,
    bibRawInput,
    setBibRawInput,
    bibVerifying,
    bibVerifyResponse,
    setBibVerifyResponse,
    handleRunBibVerify,
    handleBibFilePicked,
  };
}
