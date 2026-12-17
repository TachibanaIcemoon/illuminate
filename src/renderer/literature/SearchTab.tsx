import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureAPI,
  LiteratureDoiVerifyResponse,
  LiteratureSearchHistoryEntry,
  LiteratureSearchMode,
  LiteratureSearchResponse,
  PaperSearchEnvironmentStatus,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { FEDERATED_SOURCES } from "../../shared/literature/types";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import {
  DEFAULT_OPEN_SOURCES,
  LITERATURE_SOURCE_CATALOG,
  normalizeLiteratureDoi,
  planLiteratureQueryWithDeepSeek,
  summarizeRealLiteratureWithDeepSeek,
  type LiteratureAIAdapter,
  type LiteratureQueryPlan,
  type LiteratureSynthesisResult,
} from "./deepseekPlanner";

export interface SearchTabProps {
  active: boolean;
  targetProjectName?:string;
  api?: LiteratureAPI;
  ai?: LiteratureAIAdapter;
  environment?: PaperSearchEnvironmentStatus;
  records: readonly UnifiedLiteratureRecord[];
  papers: readonly Paper[];
  history: readonly LiteratureSearchHistoryEntry[];
  externalRequest?: {
    seq: number;
    query?: string;
    doi?: string;
  };
  findLinkedPreviewPaper: (record: UnifiedLiteratureRecord) => Paper | undefined;
  onRecordsMerged: (incoming: UnifiedLiteratureRecord[]) => void;
  onRefreshHistory: () => void;
  onSelectRecord: (record: UnifiedLiteratureRecord) => void;
  onDownloadRecord: (
    record: UnifiedLiteratureRecord,
    openInPreviewAfter?: boolean,
  ) => Promise<void>;
  onBatchDownload: (records: UnifiedLiteratureRecord[]) => Promise<void>;
  onOpenInPreview: (record: UnifiedLiteratureRecord) => Promise<void>;
  onJumpToCitations: (record: UnifiedLiteratureRecord) => void;
  onJumpToMetrics: (journals: string[], dois?: string[]) => void;
  onJumpToFullText: (query: string) => void;
  onJumpToSettings: (section?: string) => void;
}

const SEARCH_MODES: ReadonlyArray<{
  id: LiteratureSearchMode;
  label: string;
  placeholder: string;
}> = [
  {
    id: "keyword",
    label: "关键词",
    placeholder: "输入中英文关键词，例如 HMF selective oxidation",
  },
  {
    id: "natural",
    label: "AI 检索",
    placeholder: "描述想找的论文，DeepSeek 将为你规划检索式",
  },
  {
    id: "title",
    label: "标题",
    placeholder: "输入论文完整或部分标题进行精确匹配…",
  },
  {
    id: "author",
    label: "作者",
    placeholder: "输入作者姓名（如 MacMillan, D. W. C. 或 Benjamin List）…",
  },
  {
    id: "doi",
    label: "DOI 核验",
    placeholder: "输入单个或多个 DOI（支持逗号/换行分隔，例如 10.1038/s41586-023-06792-0）…",
  },
  {
    id: "cnki",
    label: "中国知网",
    placeholder: "输入中文检索主题或关键词（单用户合规串行检索）…",
  },
];

const doiLimit = 100;

function verificationNotice(total: number, result: LiteratureDoiVerifyResponse) {
  const checked = result.found.filter(p => p.verified?.doiVerified && !p.verified.doubtful).length;
  const missing = result.notFound.length;
  const skipped = Math.max(0, total - doiLimit);
  const incomplete = Math.max(result.lookupFailed.length, total - checked - missing - skipped);
  const message = [
    `DOI 已核验 ${checked} 条`,
    missing && `未查到 ${missing} 条`,
    incomplete && `暂未完成 ${incomplete} 条`,
    skipped && `还有 ${skipped} 条未提交，请分批核验`,
  ].filter(Boolean).join(" · ");
  return {message, partial: Boolean(missing || incomplete || skipped)};
}

export function SearchTab({
  active,
  targetProjectName,
  api,
  ai,
  environment,
  records,
  history,
  externalRequest,
  findLinkedPreviewPaper,
  onRecordsMerged,
  onRefreshHistory,
  onSelectRecord,
  onDownloadRecord,
  onBatchDownload,
  onOpenInPreview,
  onJumpToCitations,
  onJumpToMetrics,
  onJumpToFullText,
  onJumpToSettings,
}: SearchTabProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = (text: string) => anonymizeText(text, blindReview);

  const [mode, setMode] = useState<LiteratureSearchMode>("keyword");
  const [queryInput, setQueryInput] = useState("");
  const [selectedSources, setSelectedSources] = useState<string[]>(() =>
    environment?.adapterSettings.defaultSources?.length
      ? [...environment.adapterSettings.defaultSources]
      : [...DEFAULT_OPEN_SOURCES],
  );
  const native = !environment?.installed || environment.adapterSettings.catalogMode === "federated";
  const [nativeSources, setNativeSources] = useState<string[]>([...FEDERATED_SOURCES]);
  const activeSources = native ? nativeSources : selectedSources;
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // CNKI specific controls
  const [cnkiType, setCnkiType] = useState<"journal" | "thesis" | "conference" | "newspaper">("journal");
  const [cnkiDegree, setCnkiDegree] = useState<"" | "doctoral" | "master">("");

  // Post-search & request filter/sort controls
  const [yearFilter, setYearFilter] = useState("");
  const [journalFilter, setJournalFilter] = useState("");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [hasPdfOnly, setHasPdfOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"relevance" | "date" | "citations">("relevance");

  // Execution & result states
  const [searching, setSearching] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [statusNotice, setStatusNotice] = useState<ReturnType<typeof verificationNotice>>();
  const [lastResponse, setLastResponse] = useState<LiteratureSearchResponse>();
  const [lastVerifyResult, setLastVerifyResult] = useState<LiteratureDoiVerifyResponse>();
  const [activePlan, setActivePlan] = useState<LiteratureQueryPlan>();
  const [synthesis, setSynthesis] = useState<LiteratureSynthesisResult>();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const handledExternalSeqRef = useRef<number>(0);

  const configuredKeyMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const entry of environment?.configEntries ?? []) {
      map.set(entry.key, entry.configured);
    }
    for (const plat of environment?.platforms ?? []) {
      if (plat.apiKeyStatus === "configured") {
        map.set(plat.platform, true);
      }
    }
    return map;
  }, [environment]);

  const isSourceKeyReady = (sourceId: string, apiKeyName?: string): boolean => {
    if (!apiKeyName) return true;
    if (configuredKeyMap.get(apiKeyName)) return true;
    if (sourceId === "springer" && configuredKeyMap.get("SPRINGER_OPENACCESS_API_KEY")) {
      return true;
    }
    const plat = environment?.platforms.find((p) => p.platform === sourceId);
    return plat?.apiKeyStatus === "configured" || plat?.apiKeyStatus === "not_required";
  };

  const executeSearch = async (override?: {
    rawQuery: string;
    mode?: LiteratureSearchMode;
    sources?: string[];
  }) => {
    const raw = (override?.rawQuery ?? queryInput).trim();
    const activeMode = override?.mode ?? mode;
    if (!raw) {
      setErrorMessage("请输入检索词、自然语言问题或 DOI。");
      return;
    }
    setErrorMessage(undefined);
    setStatusNotice(undefined);
    setLastVerifyResult(undefined);
    setSynthesis(undefined);

    if (!api) {
      if (activeMode === "natural") {
        setSearching(true);
        try {
          const plan = await planLiteratureQueryWithDeepSeek(ai, raw);
          setActivePlan(plan);
        } finally {
          setSearching(false);
        }
      }
      setErrorMessage("当前处于浏览器界面预览模式，真实多源文献检索需在 illuminate 桌面版（Electron）中连接 PaperSearch CLI 执行。");
      return;
    }

    setSearching(true);
    try {
      if (activeMode === "doi") {
        const splitDois = Array.from(
          new Set(
            raw
              .split(/[\s,，;；\r\n]+/)
              .map((token) => normalizeLiteratureDoi(token) || token.trim())
              .filter(Boolean),
          ),
        );
        if (splitDois.length > 1) {
          const verified = await api.verifyDois(splitDois.slice(0, doiLimit));
          setLastResponse(undefined);
          setLastVerifyResult(verified);
          setSelectedIds(new Set());
          onRecordsMerged(verified.found);
          setStatusNotice(verificationNotice(splitDois.length, verified));
          return;
        }
      }

      let effectiveQuery = raw;
      let plannedYear = yearFilter.trim() || undefined;
      let plannedAuthor: string | undefined;
      let plannedJournal = journalFilter.trim() || undefined;
      let plannedSort = sortBy;
      let effectiveSources =
        override?.sources ??
        (activeMode === "cnki"
          ? ["cnki"]
          : activeSources.length > 0
            ? activeSources
            : [...DEFAULT_OPEN_SOURCES]);

      if (activeMode === "natural") {
        const plan = await planLiteratureQueryWithDeepSeek(ai, raw);
        setActivePlan(plan);
        effectiveQuery = plan.effectiveQuery || raw;
        if (!plannedYear && plan.year) {
          plannedYear = plan.year;
          setYearFilter(plan.year);
        }
        if (plan.author) plannedAuthor = plan.author;
        if (!plannedJournal && plan.journal) {
          plannedJournal = plan.journal;
          setJournalFilter(plan.journal);
        }
        if (plan.sortBy) {
          plannedSort = plan.sortBy;
          setSortBy(plan.sortBy);
        }
        if (plan.suggestedSources && plan.suggestedSources.length > 0 && !override?.sources) {
          effectiveSources = plan.suggestedSources;
        }
      } else {
        setActivePlan(undefined);
      }

      let yearFrom: number | undefined;
      let yearTo: number | undefined;
      if (plannedYear) {
        const range = /^(19\d{2}|20\d{2})-(19\d{2}|20\d{2})?$/.exec(plannedYear);
        if (range) {
          yearFrom = Number(range[1]);
          if (range[2]) yearTo = Number(range[2]);
        } else if (/^(19\d{2}|20\d{2})$/.test(plannedYear)) {
          yearFrom = Number(plannedYear);
          yearTo = Number(plannedYear);
        }
      }

      if (native && activeMode !== "cnki") {
        const available = override?.sources ? [...FEDERATED_SOURCES] : nativeSources;
        const requested = available.filter(s => effectiveSources.includes(s));
        effectiveSources = requested.length ? requested : available;
      }
      const response = await api.search({
        query: effectiveQuery,
        mode: activeMode,
        sources: effectiveSources,
        platform: activeMode === "cnki" ? "cnki" : undefined,
        year: plannedYear,
        author: activeMode === "author" ? raw : plannedAuthor,
        journal: plannedJournal,
        sortBy: plannedSort,
        verifyDois: environment?.adapterSettings.autoVerifyDoi ?? true,
        cnkiType: activeMode === "cnki" ? cnkiType : undefined,
        cnkiDegree:
          activeMode === "cnki" && cnkiType === "thesis" && cnkiDegree
            ? cnkiDegree
            : undefined,
        yearFrom,
        yearTo,
      });

      setLastResponse(response);
      onRecordsMerged(response.records);
      onRefreshHistory();
      setSelectedIds(new Set());
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (!externalRequest || externalRequest.seq === handledExternalSeqRef.current) {
      return;
    }
    handledExternalSeqRef.current = externalRequest.seq;
    const targetText = (externalRequest.doi || externalRequest.query || "").trim();
    if (!targetText) return;
    const isDoi = Boolean(normalizeLiteratureDoi(targetText));
    const nextMode: LiteratureSearchMode = isDoi ? "doi" : "keyword";
    setMode(nextMode);
    setQueryInput(targetText);
    void executeSearch({ rawQuery: targetText, mode: nextMode });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalRequest]);

  // Merge latest shared records snapshot into current search results so download/Preview state stays live
  const baseResults = useMemo(() => {
    if (!active) return [];
    const byId = new Map(records.map((r) => [r.id, r]));
    const byDoi = new Map<string, UnifiedLiteratureRecord>();
    for (const rec of records) {
      const norm = normalizeLiteratureDoi(rec.doi);
      if (norm) byDoi.set(norm, rec);
    }

    const sourceList = lastVerifyResult
      ? lastVerifyResult.found
      : lastResponse
        ? lastResponse.records
        : records;

    return sourceList.map((item) => {
      const updatedById = byId.get(item.id);
      if (updatedById) return updatedById;
      const norm = normalizeLiteratureDoi(item.doi);
      return (norm && byDoi.get(norm)) || item;
    });
  }, [active, lastResponse, lastVerifyResult, records]);

  const displayedRecords = useMemo(() => {
    let list = [...baseResults];

    const yTrim = yearFilter.trim();
    if (yTrim) {
      const rangeMatch = /^(19\d{2}|20\d{2})-(19\d{2}|20\d{2})?$/.exec(yTrim);
      if (rangeMatch) {
        const minY = Number(rangeMatch[1]);
        const maxY = rangeMatch[2] ? Number(rangeMatch[2]) : 9999;
        list = list.filter((r) => !r.year || (r.year >= minY && r.year <= maxY));
      } else if (/^\d{4}$/.test(yTrim)) {
        const exactY = Number(yTrim);
        list = list.filter((r) => r.year === exactY);
      }
    }

    const jTrim = journalFilter.trim().toLowerCase();
    if (jTrim) {
      list = list.filter((r) => (r.journal || "").toLowerCase().includes(jTrim));
    }

    if (verifiedOnly) {
      list = list.filter((r) => r.verified?.doiVerified && !r.verified?.doubtful);
    }

    if (hasPdfOnly) {
      list = list.filter(
        (r) =>
          Boolean(r.pdfPath) ||
          Boolean(r.pdfUrl) ||
          Boolean(findLinkedPreviewPaper(r)),
      );
    }

    if (sortBy === "date") {
      list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    } else if (sortBy === "citations") {
      list.sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1));
    }

    return list;
  }, [
    baseResults,
    findLinkedPreviewPaper,
    hasPdfOnly,
    journalFilter,
    sortBy,
    verifiedOnly,
    yearFilter,
  ]);

  const toggleSource = (id: string) => {
    if (native) {
      setNativeSources(prev => prev.includes(id)
        ? prev.length > 1 ? prev.filter(s => s !== id) : prev
        : [...prev, id]);
      return;
    }
    setSelectedSources((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectRecord = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedRecords = useMemo(
    () => displayedRecords.filter((rec) => selectedIds.has(rec.id)),
    [displayedRecords, selectedIds],
  );

  const handleBatchVerifyDois = async () => {
    if (!api) return;
    const rows = selectedRecords.length > 0 ? selectedRecords : displayedRecords;
    const targets = [...new Set(rows.map(r => normalizeLiteratureDoi(r.doi)).filter(Boolean))];
    if (targets.length === 0) {
      setErrorMessage("当前选中或显示的文献中没有可核验的 DOI。");
      return;
    }
    setVerifying(true);
    setErrorMessage(undefined);
    setStatusNotice(undefined);
    try {
      const res = await api.verifyDois(targets.slice(0, doiLimit));
      onRecordsMerged(res.found);
      setStatusNotice(verificationNotice(targets.length, res));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleSynthesizeRealRecords = async () => {
    if (displayedRecords.length === 0) return;
    setSynthesizing(true);
    setErrorMessage(undefined);
    try {
      const targetSubset =
        selectedRecords.length > 0 ? selectedRecords : displayedRecords.slice(0, 15);
      const res = await summarizeRealLiteratureWithDeepSeek(
        ai,
        queryInput || lastResponse?.query || "当前检索文献核心进展与证据对比",
        targetSubset,
      );
      setSynthesis(res);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSynthesizing(false);
    }
  };

  if (!active) return null;
  const currentModeConfig =
    SEARCH_MODES.find((item) => item.id === mode) ?? SEARCH_MODES[0];

  const hasFilters = Boolean(yearFilter.trim() || journalFilter.trim() || verifiedOnly || hasPdfOnly || sortBy !== "relevance");
  const idle = !lastResponse && !lastVerifyResult && !searching && !errorMessage && !baseResults.length;
  return (
    <>
      <section className="lit-card lit-search-card" data-idle={idle} aria-label="多源文献检索与核验">
        <div className="lit-section-head">
          <h2 className="lit-section-title">检索文献</h2>
          <div className="lit-chip-row">
            <button className="lit-btn lit-btn-sm lit-sources-toggle" type="button"
              aria-expanded={filtersOpen} onClick={() => setFiltersOpen((shown) => !shown)}>
              {hasFilters ? "已筛选" : "筛选与排序"}
              <Icon name="chevron" size={12} />
            </button>
          {mode !== "cnki" && (
            <button
              type="button"
              className="lit-btn lit-btn-sm lit-sources-toggle" data-sources="true"
              aria-expanded={sourcesExpanded}
              onClick={() => setSourcesExpanded((v) => !v)}
            >
              <Icon name="library" size={14} />
            检索源 · {activeSources.length || "默认"}
              <Icon name="chevron" size={12} />
            </button>
          )}
          </div>
        </div>

        {/* Mode Selector */}
        <div className="lit-mode-pills" role="tablist" aria-label="检索模式">
          {SEARCH_MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              data-active={mode === item.id}
              className="lit-mode-pill"
              title={item.placeholder}
              onClick={() => setMode(item.id)}
            >
              {item.id === "natural" && <Icon name="spark" size={13} />}
              {item.label}
            </button>
          ))}
        </div>

        {/* CNKI Legal Single-User Compliance Banner */}
        {mode === "cnki" && (
          <div
            className="lit-banner"
            data-tone={environment?.school.installed ? "info" : "warning"}
          >
            <div className="lit-banner-copy">
              <Icon name={environment?.school.installed ? "check" : "warning"} size={16} />
              <div>
                <strong>中国知网 (CNKI) 单用户合规检索说明：</strong>
                <span>
                  仅限个人合法授权与单用户正常科研查阅（系统强制串行执行、单次受控频率 ≤ 50 篇/小时，严禁批量爬虫或绕过验证码/访问控制）。
                  {environment
                    ? environment.school.installed
                      ? " 已检测到桌面浏览器扩展环境就绪。"
                      : " 当前未检测到 PaperSearch 桌面浏览器扩展，请先在设置中完成安装。"
                    : ""}
                </span>
                <div className="lit-chip-row" style={{ marginTop: 6 }}>
                  <label className="lit-check-label">
                    <span>文献类型：</span>
                    <select
                      className="lit-select"
                      style={{ padding: "3px 8px", fontSize: 12 }}
                      value={cnkiType}
                      onChange={(e) =>
                        setCnkiType(e.target.value as typeof cnkiType)
                      }
                    >
                      <option value="journal">学术期刊</option>
                      <option value="thesis">博硕学位论文</option>
                      <option value="conference">会议论文</option>
                      <option value="newspaper">报纸文章</option>
                    </select>
                  </label>
                  {cnkiType === "thesis" && (
                    <label className="lit-check-label">
                      <span>学位级别：</span>
                      <select
                        className="lit-select"
                        style={{ padding: "3px 8px", fontSize: 12 }}
                        value={cnkiDegree}
                        onChange={(e) =>
                          setCnkiDegree(e.target.value as typeof cnkiDegree)
                        }
                      >
                        <option value="">全部博硕</option>
                        <option value="doctoral">博士论文</option>
                        <option value="master">硕士论文</option>
                      </select>
                    </label>
                  )}
                </div>
              </div>
            </div>
            <div className="lit-banner-actions">
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                onClick={() => onJumpToSettings("school")}
              >
                配置桌面扩展与机构认证
              </button>
            </div>
          </div>
        )}

        {/* Search Input Row */}
        <form
          className="lit-search-row"
          onSubmit={(e) => {
            e.preventDefault();
            void executeSearch();
          }}
        >
          <input
            type="search"
            className="lit-input lit-search-input"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder={currentModeConfig.placeholder}
            aria-label="文献检索输入"
          />
          <button
            type="submit"
            className="lit-btn lit-btn-primary"
            disabled={searching}
          >
            <Icon name={mode === "natural" ? "spark" : "search"} size={15} />
            {searching
              ? mode === "natural"
                ? "DeepSeek 规划并检索中…"
                : "多源检索中…"
              : mode === "doi"
                ? "精确检索 / 核验 DOI"
                : mode === "natural"
                  ? "智能规划检索"
                  : "开始检索"}
          </button>
        </form>

        {/* Multi-Database Source Selector Pills */}
        {sourcesExpanded && mode !== "cnki" && (
          <div className="lit-card-subtle">
            <div
              className="lit-section-head"
              style={{ marginBottom: 8 }}
            >
              <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--graphite)" }}>
                选择数据库
              </span>
              <div className="lit-chip-row">
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => native ? setNativeSources([...FEDERATED_SOURCES]) : setSelectedSources([...DEFAULT_OPEN_SOURCES])}
                >
                  {native ? "选择全部" : "推荐核心源"}
                </button>
                {!native && <><button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() =>
                    setSelectedSources(
                      LITERATURE_SOURCE_CATALOG.filter(
                        (s) => !s.requiresApiKey && s.id !== "cnki",
                      ).map((s) => s.id),
                    )
                  }
                >
                  全部免 Key 源
                </button>
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() =>
                    setSelectedSources(["arxiv", "biorxiv", "medrxiv", "chemrxiv"])
                  }
                >
                  预印本库
                </button></>}
              </div>
            </div>
            <div className="lit-chip-row">
              {LITERATURE_SOURCE_CATALOG.filter(
                (src) => src.id !== "cnki" && (!native || FEDERATED_SOURCES.some(s => s === src.id)),
              ).map((src) => {
                const isSelected = activeSources.includes(src.id);
                const keyReady = isSourceKeyReady(src.id, src.apiKeyName);
                return (
                  <button
                    key={src.id}
                    type="button"
                    className="lit-source-chip"
                    data-selected={isSelected}
                    aria-pressed={isSelected}
                    title={src.description}
                    onClick={() => toggleSource(src.id)}
                  >
                    <span>{src.label}</span>
                    {!native && src.requiresApiKey && (
                      <span className="lit-key-tag" data-ok={keyReady || undefined}>
                        {keyReady ? "Key就绪" : "需配置 Key"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {filtersOpen && <div className="lit-filter-group lit-search-options">
          <input
            type="text"
            className="lit-input"
            style={{ width: 112, padding: "4px 8px", fontSize: 12 }}
            placeholder="年份 如 2022-"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            aria-label="按年份过滤"
          />
          <input
            type="text"
            className="lit-input"
            style={{ width: 145, padding: "4px 8px", fontSize: 12 }}
            placeholder="过滤期刊名称…"
            value={journalFilter}
            onChange={(e) => setJournalFilter(e.target.value)}
            aria-label="按期刊过滤"
          />

          <label className="lit-check-label">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
            />
            <span>仅已核验 DOI</span>
          </label>

          <label className="lit-check-label">
            <input
              type="checkbox"
              checked={hasPdfOnly}
              onChange={(e) => setHasPdfOnly(e.target.checked)}
            />
            <span>仅含 PDF</span>
          </label>

          <select
            className="lit-select"
            style={{ padding: "4px 8px", fontSize: 12 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="排序方式"
          >
            <option value="relevance">排序：综合相关度</option>
            <option value="date">排序：发表年份最新</option>
            <option value="citations">排序：被引频次最高</option>
          </select>
          {hasFilters && <button type="button" className="lit-btn lit-btn-sm" onClick={() => {
            setYearFilter("");
            setJournalFilter("");
            setVerifiedOnly(false);
            setHasPdfOnly(false);
            setSortBy("relevance");
          }}>清除筛选</button>}
        </div>}

        {/* Search History Bar */}
        {history.length > 0 && (
          <details className="focus-details lit-history">
            <summary>最近检索</summary>
            <div className="lit-chip-row" aria-label="检索历史">
            {history.slice(0, 8).map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="lit-source-chip"
                title={`实际检索式: ${entry.effectiveQuery} (${entry.totalResults} 条)`}
                onClick={() => {
                  setMode(entry.mode);
                  setQueryInput(entry.query);
                  if (entry.sources.length > 0 && entry.mode !== "cnki") {
                      if (native) {
                        const sources = FEDERATED_SOURCES.filter(s => entry.sources.includes(s));
                        setNativeSources(sources.length ? sources : [...FEDERATED_SOURCES]);
                      } else setSelectedSources(entry.sources);
                  }
                  void executeSearch({
                    rawQuery: entry.query,
                    mode: entry.mode,
                    sources: entry.sources.length > 0 ? entry.sources : undefined,
                  });
                }}
              >
                <span>{scrub(entry.query).slice(0, 32)}</span>
                <span style={{ opacity: 0.65 }}>({entry.totalResults})</span>
              </button>
            ))}
            {api && (
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                onClick={() => {
                  void api.clearSearchHistory().then(() => onRefreshHistory());
                }}
              >
                清空历史
              </button>
            )}
            </div>
          </details>
        )}
      </section>

      {/* DeepSeek Structured Query Plan Card */}
      {activePlan && (
        <section className="lit-plan-box" aria-label="DeepSeek 检索规划详情">
          <div className="lit-section-head">
            <div className="lit-chip-row">
              <span className="lit-badge" data-tone="blue">
                <Icon name="spark" size={12} />
                {activePlan.usedFallback
                  ? "离线确定性检索规划"
                  : "DeepSeek 零幻觉检索规划"}
              </span>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                转换检索式：<code className="lit-mono">{activePlan.effectiveQuery}</code>
              </span>
            </div>
            {activePlan.snippetQuery && (
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-soft"
                onClick={() => onJumpToFullText(activePlan.snippetQuery!)}
              >
                <Icon name="document" size={12} />
                在 Full Text 检索正文方法片段
              </button>
            )}
          </div>
          <div className="lit-plan-meta">
            <span style={{ color: "var(--graphite)" }}>{activePlan.rationale}</span>
            {activePlan.year && <span className="lit-badge">年份: {activePlan.year}</span>}
            {activePlan.author && <span className="lit-badge">作者: {activePlan.author}</span>}
            {activePlan.journal && <span className="lit-badge">期刊: {activePlan.journal}</span>}
            {activePlan.sortBy && (
              <span className="lit-badge">
                排序:{" "}
                {activePlan.sortBy === "citations"
                  ? "高被引优先"
                  : activePlan.sortBy === "date"
                    ? "最新发表"
                    : "综合相关度"}
              </span>
            )}
          </div>
        </section>
      )}

      {/* Errors / Warnings / Status Notices */}
      {errorMessage && (
        <div className="lit-banner" data-tone="warning" role="alert">
          <div className="lit-banner-copy">
            <Icon name="warning" size={16} />
            <span>{scrub(errorMessage)}</span>
          </div>
        </div>
      )}

      {statusNotice && (
        <div className="lit-banner" data-tone={statusNotice.partial ? "warning" : "success"} role="status">
          <div className="lit-banner-copy">
            <Icon name={statusNotice.partial ? "warning" : "check"} size={16} />
            <span>{statusNotice.message}</span>
          </div>
        </div>
      )}

      {lastResponse && lastResponse.failedSources.length > 0 && (
        <div className="lit-banner" data-tone="warning">
          <div className="lit-banner-copy">
            <Icon name="warning" size={15} />
            <span>
              部分数据源未返回结果（{lastResponse.failedSources.join(", ")}）
              {Object.keys(lastResponse.errors).length > 0
                ? `：${Object.entries(lastResponse.errors)
                    .slice(0, 2)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join("；")}`
                : ""}
            </span>
          </div>
          {!native && <button
            type="button"
            className="lit-btn lit-btn-sm"
            onClick={() => onJumpToSettings("api-keys")}
          >
            检查数据源与 Key
          </button>}
        </div>
      )}

      {/* Batch operations apply to the filtered result set. */}
      {displayedRecords.length > 0 && <div className="lit-filter-bar">
        <div className="lit-filter-group">
          <label className="lit-check-label">
            <input
              type="checkbox"
              checked={
                displayedRecords.length > 0 &&
                selectedRecords.length === displayedRecords.length
              }
              onChange={(e) => {
                if (e.target.checked) {
                  setSelectedIds(new Set(displayedRecords.map((r) => r.id)));
                } else {
                  setSelectedIds(new Set());
                }
              }}
            />
            <span>
              全选 ({selectedRecords.length}/{displayedRecords.length})
            </span>
          </label>

        </div>

        <div className="lit-filter-group">
          <button
            type="button"
            className="lit-btn lit-btn-sm"
            disabled={verifying || displayedRecords.length === 0 || !api}
            onClick={() => void handleBatchVerifyDois()}
          >
            <Icon name="check" size={13} />
            {verifying ? "核验中…" : "核验 DOI"}
          </button>

          <button
            type="button"
            className="lit-btn lit-btn-sm"
            disabled={
              (selectedRecords.length === 0 && displayedRecords.length === 0) || !api
            }
            onClick={() => {
              const batch =
                selectedRecords.length > 0
                  ? selectedRecords
                  : displayedRecords.slice(0, 10);
              void onBatchDownload(batch);
            }}
          >
            <Icon name="import" size={13} />
              {selectedRecords.length>0?"下载所选 "+selectedRecords.length+" 篇":"下载前 "+Math.min(10,displayedRecords.length)+" 篇"}
              {targetProjectName&&<span className="lit-batch-project" title={scrub(targetProjectName)}>至「{scrub(targetProjectName)}」</span>}
          </button>

          <button
            type="button"
            className="lit-btn lit-btn-sm lit-btn-soft"
            disabled={displayedRecords.length === 0 || synthesizing}
            onClick={() => void handleSynthesizeRealRecords()}
          >
            <Icon name="spark" size={13} />
            {synthesizing ? "正在归纳文献…" : "AI 归纳"}
          </button>
        </div>
      </div>}

      {/* Zero-Hallucination Real Records Synthesis Result */}
      {synthesis && (
        <section className="lit-plan-box" aria-label="真实文献零幻觉综述归纳">
          <div className="lit-section-head">
            <div className="lit-chip-row">
              <span className="lit-badge" data-tone="green">
                <Icon name="check" size={12} />
                基于 {synthesis.recordCount} 篇真实检出文献归纳（DOI 交叉校验已通过）
              </span>
              {synthesis.validDois.length > 0 && (
                <span className="lit-badge" data-tone="blue">
                  已核验引用 DOI: {synthesis.validDois.length} 个
                </span>
              )}
              {synthesis.hasHallucinatedDois && (
                <span className="lit-badge" data-tone="warning">
                  已自动拦截 {synthesis.strippedDois.length} 个未核验 DOI
                </span>
              )}
            </div>
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              onClick={() => setSynthesis(undefined)}
            >
              关闭归纳
            </button>
          </div>
          <MarkdownText text={scrub(synthesis.summaryMarkdown)} />
        </section>
      )}

      {/* Search Summary Stats */}
      {lastResponse && (
        <div className="lit-provenance">
          <span>
            检出原始记录 <strong>{lastResponse.rawTotal}</strong> 条 → 按 DOI/元数据去重合并后{" "}
            <strong>{lastResponse.deduplicatedTotal}</strong> 篇（当前显示{" "}
            <strong>{displayedRecords.length}</strong> 篇）
          </span>
          <span>
            数据源命中：
            {Object.entries(lastResponse.sourceCounts)
              .map(([src, cnt]) => `${src}(${cnt})`)
              .join(" · ") || lastResponse.sourcesUsed.join(", ")}
          </span>
        </div>
      )}

      {/* Result Cards List */}
      {displayedRecords.length === 0 ? (idle || errorMessage ? null : (
        <div className="lit-empty">
          <Icon name="search" size={28} />
          <strong>
            {searching ? "正在跨数据库并行检索与去重核验…" : "尚无匹配的文献结果"}
          </strong>
          <p>
            {!searching && (baseResults.length ? "试试放宽筛选条件。" : "试试其他关键词或更换检索源。")}
          </p>
        </div>
      )) : (
        <div className="lit-record-list">
          {displayedRecords.map((rec) => {
            const linkedPreviewPaper = findLinkedPreviewPaper(rec);
            const hasLocalPdf = Boolean(rec.pdfPath) || Boolean(linkedPreviewPaper);
            const isChecked = selectedIds.has(rec.id);

            return (
              <article
                key={rec.id}
                className="lit-record-card"
                data-selected={isChecked || undefined}
              >
                <div style={{ paddingTop: 3 }}>
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleSelectRecord(rec.id)}
                    aria-label={`选择文献 ${rec.title}`}
                  />
                </div>

                <div className="lit-record-main">
                  <div className="lit-record-head">
                    <h3
                      className="lit-record-title"
                      onClick={() => onSelectRecord(rec)}
                    >
                      {scrub(rec.title)}
                    </h3>

                    <div className="lit-chip-row">
                      {rec.verified?.doubtful ? (
                        <span
                          className="lit-badge"
                          data-tone="warning"
                          title={rec.verified.note || "不同数据源间年份或标题存在差异，建议复核"}
                        >
                          元数据待复核
                        </span>
                      ) : rec.verified?.doiVerified ? (
                        <span
                          className="lit-badge"
                          data-tone="green"
                          title={`核验数据源: ${rec.verified.verifiedSources.join(", ")}`}
                        >
                          <Icon name="check" size={11} />
                          DOI 已核验
                        </span>
                      ) : rec.doi ? (
                        <span className="lit-badge">DOI 待核验</span>
                      ) : (
                        <span className="lit-badge">无 DOI 记录</span>
                      )}

                      {rec.isPreprint && (
                        <span className="lit-badge" data-tone="warning">
                          预印本 Preprint
                        </span>
                      )}

                      {typeof rec.citationCount === "number" && (
                        <span className="lit-badge" data-tone="blue">
                          被引 {rec.citationCount}
                        </span>
                      )}

                      {linkedPreviewPaper && (
                        <span className="lit-badge" data-tone="green">
                          已入库 Preview
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="lit-record-meta">
                    {rec.authors.length > 0 && (
                      <span>
                        {scrub(rec.authors.slice(0, 5).join(", "))}
                        {rec.authors.length > 5 ? " 等" : ""}
                      </span>
                    )}
                    {rec.journal && <strong>{scrub(rec.journal)}</strong>}
                    {rec.year && <span>{rec.year}</span>}
                    {rec.doi && <span className="lit-mono">DOI: {rec.doi}</span>}
                    {rec.supplements.length > 0 && (
                      <span className="lit-badge" data-tone="blue">
                        SI 补充材料 ×{rec.supplements.length}
                      </span>
                    )}
                  </div>

                  {rec.metrics && (
                    <div className="lit-chip-row">
                      {rec.metrics.impactFactor && (
                        <span className="lit-badge" data-tone="blue">
                          IF: {rec.metrics.impactFactor}
                        </span>
                      )}
                      {rec.metrics.jcrQuartile && (
                        <span className="lit-badge" data-tone="blue">
                          JCR {rec.metrics.jcrQuartile}
                        </span>
                      )}
                      {rec.metrics.casUpgraded && (
                        <span className="lit-badge" data-tone="blue">
                          中科院 {rec.metrics.casUpgraded}
                        </span>
                      )}
                    </div>
                  )}

                  {rec.abstract && (
                    <p className="lit-record-abstract">{scrub(rec.abstract)}</p>
                  )}

                  <div className="lit-record-actions">
                    <div className="lit-chip-row">
                      {rec.sources.map((src) => (
                        <span key={src} className="lit-badge">
                          {src}
                        </span>
                      ))}
                    </div>

                    <div className="lit-chip-row">
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        onClick={() => onSelectRecord(rec)}
                      >
                        详情
                      </button>

                      {(rec.doi || rec.arxivId || rec.paperId) && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm"
                          onClick={() => onJumpToCitations(rec)}
                        >
                          查引文
                        </button>
                      )}

                      {rec.journal && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm"
                          onClick={() =>
                            onJumpToMetrics(
                              [rec.journal],
                              rec.doi ? [rec.doi] : undefined,
                            )
                          }
                        >
                          期刊指标
                        </button>
                      )}

                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        disabled={!api || rec.downloadStatus === "downloading"}
                        onClick={() => void onDownloadRecord(rec, false)}
                      >
                        <Icon name="import" size={12} />
                        {rec.downloadStatus === "downloading"
                          ? "下载中…"
                          : rec.downloadStatus === "queued"
                            ? "队列中"
                            : rec.pdfPath
                              ? "重新下载/补SI"
                              : "下载"}
                      </button>

                      {hasLocalPdf ? (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm lit-btn-primary"
                          onClick={() => void onOpenInPreview(rec)}
                        >
                          <Icon name="library" size={12} />
                          Open in Preview
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm lit-btn-soft"
                          disabled={!api || rec.downloadStatus === "downloading"}
                          onClick={() => void onDownloadRecord(rec, true)}
                        >
                          <Icon name="library" size={12} />
                          下载并打开 Preview
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
