import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureAPI,
  LiteratureSnippetItem,
  LiteratureSnippetResponse,
  PaperSearchEnvironmentStatus,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { Icon } from "../components/Icon";
import {
  normalizeLiteratureDoi,
  planLiteratureQueryWithDeepSeek,
  type LiteratureAIAdapter,
} from "./deepseekPlanner";

export interface FullTextTabProps {
  api?: LiteratureAPI;
  ai?: LiteratureAIAdapter;
  environment?: PaperSearchEnvironmentStatus;
  records: readonly UnifiedLiteratureRecord[];
  papers: readonly Paper[];
  externalQuery?: {
    seq: number;
    query: string;
  };
  findLinkedPreviewPaper: (record: UnifiedLiteratureRecord) => Paper | undefined;
  onOpenPaperIdInPreview: (paperId: string) => void;
  onOpenRecordInPreview: (record: UnifiedLiteratureRecord) => Promise<void>;
  onSelectRecord: (record: UnifiedLiteratureRecord) => void;
  onJumpToSearch: (queryOrDoi: string) => void;
  onJumpToSettings: (section?: string) => void;
}

const EXAMPLE_SNIPPET_QUERIES: readonly string[] = [
  "光催化反应母液定容配液与防挥发处理方法",
  "Bayesian optimization automated flow chemistry experimental protocol",
  "Schlenk technique glovebox stock solution degassing procedure",
];

export function FullTextTab({
  api,
  ai,
  environment,
  records,
  papers,
  externalQuery,
  findLinkedPreviewPaper,
  onOpenPaperIdInPreview,
  onOpenRecordInPreview,
  onSelectRecord,
  onJumpToSearch,
  onJumpToSettings,
}: FullTextTabProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = (text: string) => anonymizeText(text, blindReview);

  const [query, setQuery] = useState("");
  const [useDeepSeekExpand, setUseDeepSeekExpand] = useState(true);
  const [year, setYear] = useState("");
  const [venue, setVenue] = useState("");
  const [minCitations, setMinCitations] = useState("");
  const [limit, setLimit] = useState(20);
  const [kindFilter, setKindFilter] = useState<"all" | "body" | "abstract">("all");

  const [loading, setLoading] = useState(false);
  const [expandedQueryUsed, setExpandedQueryUsed] = useState<string>();
  const [response, setResponse] = useState<LiteratureSnippetResponse>();
  const [errorMessage, setErrorMessage] = useState<string>();

  const handledSeqRef = useRef(0);

  const s2Configured = useMemo(() => {
    if (!environment) return false;
    const entry = environment.configEntries.find(
      (item) => item.key === "SEMANTIC_SCHOLAR_API_KEY",
    );
    if (entry) return entry.configured;
    const plat = environment.platforms.find((p) => p.platform === "semantic_scholar");
    return plat ? plat.apiKeyStatus === "configured" : false;
  }, [environment]);

  const recordsByDoi = useMemo(() => {
    const map = new Map<string, UnifiedLiteratureRecord>();
    for (const r of records) {
      const norm = normalizeLiteratureDoi(r.doi);
      if (norm) map.set(norm, r);
    }
    return map;
  }, [records]);

  const recordsById = useMemo(
    () => new Map(records.map((r) => [r.id, r])),
    [records],
  );

  const papersByDoi = useMemo(() => {
    const map = new Map<string, Paper>();
    for (const p of papers) {
      const maybeDoi = (p as Paper & { doi?: string }).doi;
      const norm = normalizeLiteratureDoi(maybeDoi);
      if (norm) map.set(norm, p);
    }
    return map;
  }, [papers]);

  const runSnippetSearch = async (rawInput?: string) => {
    const trimmed = (rawInput ?? query).trim();
    if (!trimmed) {
      setErrorMessage("请输入要检索的正文实验方法、结果段落或科学问题。");
      return;
    }
    setErrorMessage(undefined);
    setExpandedQueryUsed(undefined);

    let effectiveSnippetQuery = trimmed;
    const hasChinese = /[\u4e00-\u9fff]/.test(trimmed);

    setLoading(true);
    try {
      if (useDeepSeekExpand && (hasChinese || trimmed.length > 24)) {
        const plan = await planLiteratureQueryWithDeepSeek(ai, trimmed);
        effectiveSnippetQuery = plan.snippetQuery || plan.effectiveQuery || trimmed;
        if (effectiveSnippetQuery !== trimmed) {
          setExpandedQueryUsed(effectiveSnippetQuery);
        }
      }

      if (!api) {
        setErrorMessage(
          "当前处于浏览器界面预览模式，Semantic Scholar 全文片段检索需在桌面版连接 PaperSearch CLI 执行。",
        );
        return;
      }

      const minCit = minCitations.trim() ? Number(minCitations.trim()) : undefined;
      const res = await api.snippets({
        query: effectiveSnippetQuery,
        limit,
        year: year.trim() || undefined,
        venue: venue.trim() || undefined,
        minCitationCount:
          typeof minCit === "number" && Number.isFinite(minCit) ? minCit : undefined,
      });
      setResponse(res);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalQuery || externalQuery.seq === handledSeqRef.current) return;
    handledSeqRef.current = externalQuery.seq;
    if (!externalQuery.query.trim()) return;
    setQuery(externalQuery.query);
    void runSnippetSearch(externalQuery.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalQuery]);

  const filteredItems = useMemo(() => {
    const items = response?.items ?? [];
    if (kindFilter === "body") {
      return items.filter((item) => item.contentKind === "body");
    }
    if (kindFilter === "abstract") {
      return items.filter((item) => item.contentKind !== "body");
    }
    return items;
  }, [kindFilter, response]);

  const resolveSnippetLinkage = (item: LiteratureSnippetItem) => {
    const normDoi = normalizeLiteratureDoi(item.paper.doi);
    const matchedRecord =
      (item.paper.recordId ? recordsById.get(item.paper.recordId) : undefined) ??
      (normDoi ? recordsByDoi.get(normDoi) : undefined);

    const previewPaper =
      (item.paper.inPreviewPaperId
        ? papers.find((p) => p.id === item.paper.inPreviewPaperId)
        : undefined) ??
      (matchedRecord ? findLinkedPreviewPaper(matchedRecord) : undefined) ??
      (normDoi ? papersByDoi.get(normDoi) : undefined);

    const hasFullPdf =
      Boolean(previewPaper) ||
      Boolean(matchedRecord?.pdfPath) ||
      Boolean(item.paper.hasFullPdf);

    return { matchedRecord, previewPaper, hasFullPdf };
  };

  const useAbstracts=environment?.adapterSettings.catalogMode==="federated"||environment?.installed===false||!s2Configured;
  const showMissingKeyBanner = !useAbstracts && (
    response?.configured === false ||
    (response?.requiresApiKey && response.items.length === 0));

  return (
    <>
      {showMissingKeyBanner && (
        <div className="lit-banner" data-tone="warning" role="region" aria-label="Semantic Scholar API Key 配置提示">
          <div className="lit-banner-copy">
            <Icon name="warning" size={17} />
            <div>
              <strong>需配置 SEMANTIC_SCHOLAR_API_KEY 以启用全文正文片段检索</strong>
              <div>
                Semantic Scholar 全文实验/方法段落检索（<code>search_semantic_snippets</code>）依赖专属 API Key 以获得稳定配额与正文级命中。配置后即可跨百万篇开放全文定位实验操作原句。
              </div>
            </div>
          </div>
          <div className="lit-banner-actions">
            <button
              type="button"
              className="lit-btn lit-btn-primary lit-btn-sm"
              onClick={() => onJumpToSettings("api-keys")}
            >
              <Icon name="settings" size={13} />
              一键前往 Settings → API Key
            </button>
          </div>
        </div>
      )}

      <section className="lit-card" aria-label="全文正文片段检索">
        <div className="lit-section-head">
          <div>
            <h2 className="lit-section-title">
              <Icon name="document" size={16} />
              {useAbstracts?"题名与摘要片段检索":"正文实验与结果片段检索"}
            </h2>
            <p className="lit-section-sub">
              {useAbstracts?"内置检索使用题录和摘要。需要正文片段时，可在引擎配置中连接 PaperSearch 与 Semantic Scholar。":"检索论文方法、实验和结果段落，正文和摘要片段会分别标记。"}
            </p>
          </div>
          <label className="lit-check-label">
            <input
              type="checkbox"
              checked={useDeepSeekExpand}
              onChange={(e) => setUseDeepSeekExpand(e.target.checked)}
            />
            <span>DeepSeek 自然语言实验方法检索式扩展</span>
          </label>
        </div>

        <form
          className="lit-search-row"
          onSubmit={(e) => {
            e.preventDefault();
            void runSnippetSearch();
          }}
        >
          <input
            type="search"
            className="lit-input lit-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入实验细节或科学问题，如：光催化反应母液定容配液与防挥发处理方法"
            aria-label="正文片段检索词"
          />
          <button
            type="submit"
            className="lit-btn lit-btn-primary"
            disabled={loading}
          >
            <Icon name="search" size={15} />
            {loading ? "检索中…" : useAbstracts ? "检索题名与摘要" : "检索正文片段"}
          </button>
        </form>

        <div className="lit-chip-row">
          <span style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>
            快速示例：
          </span>
          {EXAMPLE_SNIPPET_QUERIES.map((sample) => (
            <button
              key={sample}
              type="button"
              className="lit-source-chip"
              onClick={() => {
                setQuery(sample);
                void runSnippetSearch(sample);
              }}
            >
              {sample}
            </button>
          ))}
        </div>

        <div className="lit-filter-bar">
          <div className="lit-filter-group">
            <input
              type="text"
              className="lit-input"
              style={{ width: 115, padding: "4px 8px", fontSize: 12 }}
              placeholder="年份 如 2020-"
              value={year}
              onChange={(e) => setYear(e.target.value)}
            />
            <input
              type="text"
              className="lit-input"
              style={{ width: 150, padding: "4px 8px", fontSize: 12 }}
              placeholder="期刊/会议 Venue…"
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
            />
            <input
              type="number"
              min={0}
              className="lit-input"
              style={{ width: 115, padding: "4px 8px", fontSize: 12 }}
              placeholder="最低被引数"
              value={minCitations}
              onChange={(e) => setMinCitations(e.target.value)}
            />
            <select
              className="lit-select"
              style={{ padding: "4px 8px", fontSize: 12 }}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            >
              <option value={10}>上限 10 条</option>
              <option value={20}>上限 20 条</option>
              <option value={40}>上限 40 条</option>
            </select>
          </div>

          <div className="lit-mode-pills">
            <button
              type="button"
              className="lit-mode-pill"
              data-active={kindFilter === "all"}
              onClick={() => setKindFilter("all")}
            >
              全部 ({response?.items.length ?? 0})
            </button>
            <button
              type="button"
              className="lit-mode-pill"
              data-active={kindFilter === "body"}
              onClick={() => setKindFilter("body")}
            >
              正文片段 Body ({response?.bodyCount ?? 0})
            </button>
            <button
              type="button"
              className="lit-mode-pill"
              data-active={kindFilter === "abstract"}
              onClick={() => setKindFilter("abstract")}
            >
              题名与摘要 ({(response?.abstractCount ?? 0) + (response?.titleCount ?? 0)})
            </button>
          </div>
        </div>
      </section>

      {expandedQueryUsed && (
        <div className="lit-plan-box">
          <div className="lit-plan-meta">
            <span className="lit-badge" data-tone="blue">
              <Icon name="spark" size={12} />
              DeepSeek 实验方法英文扩展检索式
            </span>
            <code className="lit-mono">{expandedQueryUsed}</code>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="lit-banner" data-tone="warning" role="alert">
          <div className="lit-banner-copy">
            <Icon name="warning" size={16} />
            <span>{scrub(errorMessage)}</span>
          </div>
        </div>
      )}

      {response?.message && !response.configured && (
        <div className="lit-banner" data-tone="warning">
          <div className="lit-banner-copy">
            <Icon name="warning" size={16} />
            <span>{scrub(response.message)}</span>
          </div>
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div className="lit-empty">
          <Icon name="document" size={28} />
          <strong>
            {loading ? "正在检索片段…" : response ? "当前筛选下没有片段" : "输入关键词开始检索"}
          </strong>
          <p>
            {useAbstracts ? "题名和摘要可用于筛选论文，实验条件请核对原文。" : "输入具体实验问题或方法名称，查找正文及摘要片段。"}
          </p>
        </div>
      ) : (
        <div className="lit-record-list">
          {filteredItems.map((item) => {
            const { matchedRecord, previewPaper, hasFullPdf } =
              resolveSnippetLinkage(item);
            const isBody = item.contentKind === "body";

            return (
              <article key={item.id} className="lit-card">
                <div className="lit-section-head">
                  <div className="lit-chip-row">
                    {isBody ? (
                      <span className="lit-badge" data-tone="blue">
                        正文片段 (Body Text)
                      </span>
                    ) : (
                      <span className="lit-badge">
                        {item.contentKind === "title" ? "题名" : "摘要片段"}
                      </span>
                    )}

                    {item.section && isBody && (
                      <span className="lit-badge" data-tone="blue">
                        章节: {scrub(item.section)}
                      </span>
                    )}

                    {hasFullPdf && (
                      <span className="lit-badge" data-tone="green">
                        <Icon name="check" size={11} />
                        已下载完整论文 (Full Paper in Preview)
                      </span>
                    )}

                    {typeof item.score === "number" && (
                      <span className="lit-badge">
                        匹配度 {item.score.toFixed(2)}
                      </span>
                    )}
                  </div>

                  <div className="lit-chip-row">
                    {matchedRecord ? (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        onClick={() => onSelectRecord(matchedRecord)}
                      >
                        跳转至文献详情
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        onClick={() =>
                          onJumpToSearch(item.paper.doi || item.paper.title)
                        }
                      >
                        跳转至 Search 核验/下载
                      </button>
                    )}

                    {previewPaper ? (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm lit-btn-primary"
                        onClick={() => onOpenPaperIdInPreview(previewPaper.id)}
                      >
                        <Icon name="library" size={12} />
                        Open in Preview
                      </button>
                    ) : matchedRecord?.pdfPath ? (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm lit-btn-primary"
                        onClick={() => void onOpenRecordInPreview(matchedRecord)}
                      >
                        <Icon name="library" size={12} />
                        Open in Preview
                      </button>
                    ) : null}
                  </div>
                </div>

                <blockquote
                  className="lit-snippet-quote"
                  data-kind={item.contentKind}
                >
                  “{scrub(item.text)}”
                </blockquote>

                <div className="lit-record-meta">
                  <strong style={{ color: "var(--ink)" }}>
                    {scrub(item.paper.title)}
                  </strong>
                  {item.paper.authors.length > 0 && (
                    <span>
                      {scrub(item.paper.authors.slice(0, 4).join(", "))}
                      {item.paper.authors.length > 4 ? " 等" : ""}
                    </span>
                  )}
                  {item.paper.journal && <span>{scrub(item.paper.journal)}</span>}
                  {item.paper.year && <span>{item.paper.year}</span>}
                  {item.paper.doi && (
                    <span className="lit-mono">DOI: {item.paper.doi}</span>
                  )}
                  {typeof item.paper.citationCount === "number" && (
                    <span className="lit-badge" data-tone="blue">
                      被引 {item.paper.citationCount}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
