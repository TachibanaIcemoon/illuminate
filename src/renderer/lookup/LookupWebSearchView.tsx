import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { formatAcademicCitation, type CitationStyle } from "../../shared/literature/citationFormatter";
import {
  PUBLIC_ACADEMIC_SOURCES, type PublicAcademicSourceID, type PublicLookupPaperItem,
  type PublicPaperLookupResponse, type PublicSnowballSeed,
} from "../../shared/literature/publicLookupTypes";
import type { LiteratureAPI, UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import type { LookupDisciplineTemplate } from "./lookupQuickTemplates";
import {
  CITATION_STYLE_LABELS, EditorialAlertBadge, PUBLIC_WEB_EXAMPLE_TOPICS, TRACE_STATUS_LABELS,
  VenueMetricsBadge, buildSafeExternalPaperUrl, renderScientificText,
  type SourceTraceSummaryItem, type WebLookupSortMode,
} from "./lookupViewTypes";
import { LookupTopicWatchBar } from "./LookupWatchAndSotaPanel";
import {
  PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS, findMatchingLocalPaperForLookupItem, makeLookupPaperKey,
  publicLookupItemToCitationInput, type PaperLookupSnapshot, type PublicLiteratureCapableAPI,
} from "./paperLookupEngine";

export interface LookupWebStreamingProgress {
  readonly completedCount: number;
  readonly totalSources: number;
  readonly isComplete: boolean;
  readonly firstPaintMs?: number;
}

export interface LookupWebSearchViewProps {
  readonly webSearchInputRef?: RefObject<HTMLInputElement | null>;
  readonly scrub: (text: string) => string;
  readonly papers: readonly Paper[];
  readonly literatureRecords: readonly UnifiedLiteratureRecord[];
  readonly effectiveProjectID: string;
  readonly resolvedLiterature?: (Partial<LiteratureAPI> & PublicLiteratureCapableAPI) | undefined;
  readonly webQuery: string;
  readonly onWebQueryChange: (value: string) => void;
  readonly enabledSources: readonly PublicAcademicSourceID[];
  readonly onTogglePublicSource: (sourceId: PublicAcademicSourceID) => void;
  readonly webOpenAccessOnly: boolean;
  readonly onWebOpenAccessOnlyChange: (checked: boolean) => void;
  readonly webYearFromInput: string;
  readonly onWebYearFromChange: (value: string) => void;
  readonly webYearToInput: string;
  readonly onWebYearToChange: (value: string) => void;
  readonly disciplineTemplates: readonly LookupDisciplineTemplate[];
  readonly webSearching: boolean;
  readonly webStageLabel: string;
  readonly webStrategyNote: string;
  readonly webPlannerUsedAI: boolean;
  readonly webPlannedQueries: readonly string[];
  readonly webResponse: PublicPaperLookupResponse | null;
  readonly sourceTraceSummary: readonly SourceTraceSummaryItem[];
  readonly streamingProgress?: LookupWebStreamingProgress | null;
  readonly lookupSnapshots: readonly PaperLookupSnapshot[];
  readonly activeSnapshotId: string | null;
  readonly incrementalWatching: boolean;
  readonly incrementalNewKeys: readonly string[];
  readonly onRestoreSnapshot: (snapshot: PaperLookupSnapshot) => void;
  readonly onTogglePinSnapshot: (snapshotId: string) => void;
  readonly onDeleteSnapshot: (snapshotId: string) => void;
  readonly onRunIncrementalWatch: () => void;
  readonly onMergeWatchItems: (items: readonly PublicLookupPaperItem[]) => void;
  readonly onMergeSingleWatchItem: (item: PublicLookupPaperItem) => void;
  readonly webSynthesisMarkdown: string;
  readonly webSynthesisUsedAI: boolean;
  readonly webSynthesizingAI: boolean;
  readonly onRunPublicWebLookup: (overrideGoal?: string) => void;
  readonly onCancelPublicWebLookup: () => void;
  readonly onRunAiWebSynthesis: () => void;
  readonly onExportWebLookupReport: () => void;
  readonly onLoadTopPapersToMatrix: (topMatrixIds: string[]) => void;
  readonly webFilterText: string;
  readonly onWebFilterTextChange: (value: string) => void;
  readonly webSortBy: WebLookupSortMode;
  readonly onWebSortByChange: (mode: WebLookupSortMode) => void;
  readonly fetchedPreviewMap: Readonly<Record<string, string>>;
  readonly fetchingPdfIds: Readonly<Record<string, boolean>>;
  readonly fetchErrorMap: Readonly<Record<string, string>>;
  readonly selectedMatrixIds: readonly string[];
  readonly citationStyle: CitationStyle;
  readonly snowballLoading: boolean;
  readonly snowballSlot?: ReactNode;
  readonly onOpenLocalPaperReader: (paperId: string, pageNumber?: number, searchQuery?: string) => void;
  readonly onFetchPublicPdfAndRead: (item: PublicLookupPaperItem) => void;
  readonly onToggleMatrixPaper: (matrixId: string, pubItem?: PublicLookupPaperItem) => void;
  readonly onRunSnowball: (seeds: readonly PublicSnowballSeed[]) => void;
  readonly onFeedback: (message: string) => void;
  readonly onOpenInLiterature?: (doiOrTitle: string) => void;
  readonly formatSingleCitation?: (item: PublicLookupPaperItem, rankNum: number) => string;
}

const SORT_OPTIONS: ReadonlyArray<readonly [WebLookupSortMode, string]> = [
  ["relevance", "综合相关度"],
  ["citations", "被引频次 ↓"],
  ["year", "最新发表 ↓"],
  ["oa", "开放全文优先"],
];

type CardSharedCtx = Pick<
  LookupWebSearchViewProps,
  | "scrub" | "papers" | "literatureRecords" | "fetchedPreviewMap" | "fetchingPdfIds"
  | "fetchErrorMap" | "selectedMatrixIds" | "citationStyle" | "snowballLoading"
  | "onOpenLocalPaperReader" | "onFetchPublicPdfAndRead" | "onToggleMatrixPaper"
  | "onRunSnowball" | "onFeedback" | "onOpenInLiterature" | "formatSingleCitation"
>;

function triggerOpenInLiterature(doiOrTitle: string, onOpenInLiterature?: (doiOrTitle: string) => void): void {
  if (onOpenInLiterature) return onOpenInLiterature(doiOrTitle);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("illuminate:literature-navigate", { detail: { tab: "search", query: doiOrTitle, autoSearch: true } }),
    );
    window.dispatchEvent(new CustomEvent("illuminate:skill-route-navigate", { detail: { skillId: "literature" } }));
  }
}

function WebLookupPaperCard({
  item, rankNum, queryContext, webHighlightKeywords, incrementalNewKeySet, abstractExpanded, onToggleAbstract, ctx,
}: {
  readonly item: PublicLookupPaperItem;
  readonly rankNum: number;
  readonly queryContext: string;
  readonly webHighlightKeywords: readonly string[];
  readonly incrementalNewKeySet: ReadonlySet<string>;
  readonly abstractExpanded: boolean;
  readonly onToggleAbstract: (itemId: string) => void;
  readonly ctx: CardSharedCtx;
}) {
  const { scrub } = ctx;
  const matchedLocalPaper = findMatchingLocalPaperForLookupItem(item, ctx.papers, ctx.literatureRecords);
  const resolvedLocalId = ctx.fetchedPreviewMap[item.id] ?? item.localPreviewPaperId ?? matchedLocalPaper?.id;
  const hasLinkedSi = Boolean(resolvedLocalId && ctx.papers.some((p) => p.parentPaperId === resolvedLocalId));
  const isGenuineOa = Boolean(item.isOpenAccess || item.openAccessPdfUrl || item.arxivId);
  const justFetched = Boolean(ctx.fetchedPreviewMap[item.id]);
  const isFetchingPdf = Boolean(ctx.fetchingPdfIds[item.id]);
  const fetchErr = ctx.fetchErrorMap[item.id];
  const matrixId = resolvedLocalId ?? `pub:${item.id}`;
  const inMatrix = ctx.selectedMatrixIds.includes(matrixId) || ctx.selectedMatrixIds.includes(`pub:${item.id}`);
  const xmlSnippets = item.fullTextSnippets.filter((s) => s.source === "europepmc-xml");
  const abstractText = item.abstract?.trim() ?? "";
  const shownAbstract =
    abstractText.length > 340 && !abstractExpanded ? `${abstractText.slice(0, 340).trim()}…` : abstractText;
  const safeExternalUrl = buildSafeExternalPaperUrl(item);
  const isNewIncremental = incrementalNewKeySet.has(makeLookupPaperKey(item));
  const isRetractedItem =
    Boolean(item.isRetracted) ||
    Boolean(item.editorialAlerts?.some((a) => a.kind === "retracted" || a.kind === "withdrawn"));

  return (
    <article
      id={`paper-lookup-web-card-${rankNum}`}
      className="paper-lookup-hit-card paper-lookup-web-card"
      data-retracted={isRetractedItem ? "true" : undefined}
    >
      <div className="paper-lookup-hit-top">
        <div className="paper-lookup-hit-title-group">
          <span className="paper-lookup-badge paper-lookup-badge--page">[#{rankNum}]</span>
          {isNewIncremental && <span className="paper-lookup-badge paper-lookup-badge--new">NEW</span>}
          <strong className="paper-lookup-hit-title">{renderScientificText(scrub(item.title))}</strong>
          <EditorialAlertBadge isRetracted={item.isRetracted} editorialAlerts={item.editorialAlerts} />
          {isGenuineOa && (
            <span className="paper-lookup-badge paper-lookup-badge--oa">
              {item.oaChannelLabel &&
              item.oaChannelLabel !== "本地已入库 PDF" &&
              item.oaChannelLabel !== "公开全文 OA"
                ? `公开全文 OA · ${scrub(item.oaChannelLabel)}`
                : "公开全文 OA"}
            </span>
          )}
          {!resolvedLocalId && !isGenuineOa && (
            <span
              className="paper-lookup-badge"
              data-testid="paper-access-restricted"
              title="公开学术库标记该论文为非开放获取（闭源/订阅期），可通过高校订阅权限或官方 DOI 页访问"
            >
              订阅受限（非 OA）
            </span>
          )}
          {item.isPreprint && <span className="paper-lookup-badge">预印本</span>}
          {resolvedLocalId && <span className="paper-lookup-badge paper-lookup-badge--doi">已在本地资料库</span>}
          {resolvedLocalId && hasLinkedSi && (
            <span className="paper-lookup-badge paper-lookup-badge--oa">含补充材料 SI</span>
          )}
        </div>

        <div className="paper-lookup-hit-title-group">
          {item.matchedSources.map((src) => {
            const label = PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[src] ?? src;
            const contribs = item.sourceContributions?.[src];
            const tip = contribs?.length ? `${label} 贡献：${contribs.join("、")}` : `命中数据源：${label}`;
            return (
              <span key={src} className="paper-lookup-badge paper-lookup-badge--source" title={scrub(tip)}>
                {label}
              </span>
            );
          })}
          {typeof item.citationCount === "number" && (
            <span className="paper-lookup-badge">被引 {item.citationCount}</span>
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
        {item.journal && <span>· {scrub(item.journal)}</span>}
        {item.year !== undefined && <span>· {item.year}</span>}
        {item.doi && (
          <span className="paper-lookup-badge paper-lookup-badge--doi" title={`已核验 DOI: ${item.doi}`}>
            DOI: {item.doi}
          </span>
        )}
        {item.pmcid && <span className="paper-lookup-badge">{item.pmcid}</span>}
        {item.arxivId && <span className="paper-lookup-badge">arXiv:{item.arxivId}</span>}
        <VenueMetricsBadge venueMetrics={item.venueMetrics} />
      </div>

      {xmlSnippets.length > 0 && (
        <div className="paper-lookup-epmc-snippets">
          {xmlSnippets.slice(0, 2).map((snip, sIdx) => (
            <blockquote key={`${item.id}-xml-${sIdx}`} className="paper-lookup-passage paper-lookup-passage--oa">
              <div className="paper-lookup-snippet-tag">
                [{scrub(snip.section)} 原文段落 · Europe PMC 开放全文]
              </div>
              <div>{renderScientificText(scrub(snip.text), webHighlightKeywords)}</div>
            </blockquote>
          ))}
        </div>
      )}

      {shownAbstract && (
        <div className="paper-lookup-web-abstract">
          <span className="paper-lookup-abstract-label">摘要：</span>
          <span>{renderScientificText(scrub(shownAbstract), webHighlightKeywords)}</span>
          {abstractText.length > 340 && (
            <button type="button" className="paper-lookup-inline-link" onClick={() => onToggleAbstract(item.id)}>
              {abstractExpanded ? "收起摘要" : "展开全文摘要"}
            </button>
          )}
        </div>
      )}

      {fetchErr && <div className="paper-lookup-inline-error">{fetchErr}</div>}

      <div className="paper-lookup-hit-actions">
        {resolvedLocalId ? (
          <button
            type="button"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            onClick={() => ctx.onOpenLocalPaperReader(resolvedLocalId, 1, queryContext.slice(0, 60))}
          >
            <Icon name="document" size={13} />
            <span>{justFetched ? "立即打开 PDF 精读" : "打开本地 PDF 精读"}</span>
          </button>
        ) : isGenuineOa ? (
          <button
            type="button"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            disabled={isFetchingPdf}
            onClick={() => ctx.onFetchPublicPdfAndRead(item)}
          >
            <Icon name="import" size={13} />
            <span>{isFetchingPdf ? "正在拉取公开 PDF…" : "公开接口取全文并精读"}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              data-testid="paper-lookup-open-literature"
              className="paper-lookup-action-btn paper-lookup-action-btn--primary"
              onClick={() => triggerOpenInLiterature(item.doi || item.title, ctx.onOpenInLiterature)}
            >
              <Icon name="library" size={13} />
              <span>高校订阅获取 (/literature)</span>
            </button>
            <button
              type="button"
              className="paper-lookup-action-btn"
              disabled={isFetchingPdf}
              onClick={() => ctx.onFetchPublicPdfAndRead(item)}
            >
              <Icon name="import" size={13} />
              <span>{isFetchingPdf ? "正在拉取公开 PDF…" : "尝试查找公开 OA 全文"}</span>
            </button>
          </>
        )}

        <button
          type="button"
          className="paper-lookup-action-btn"
          data-selected={inMatrix ? "true" : undefined}
          aria-pressed={inMatrix}
          onClick={() => ctx.onToggleMatrixPaper(matrixId, item)}
        >
          <Icon name={inMatrix ? "check" : "grid"} size={13} />
          <span>{inMatrix ? "已加入对比矩阵" : "加入对比矩阵"}</span>
        </button>

        <button
          type="button"
          className="paper-lookup-action-btn"
          disabled={ctx.snowballLoading}
          onClick={() =>
            ctx.onRunSnowball([{
              id: item.id, title: item.title, doi: item.doi, openAlexId: item.openAlexId,
              pmid: item.pmid, arxivId: item.arxivId, referencedOpenAlexIds: item.referencedOpenAlexIds,
            }])
          }
        >
          <Icon name="network" size={13} />
          <span>引文追踪</span>
        </button>

        <button
          type="button"
          className="paper-lookup-action-btn"
          onClick={() => {
            const formatted = ctx.formatSingleCitation
              ? ctx.formatSingleCitation(item, rankNum)
              : formatAcademicCitation(publicLookupItemToCitationInput(item), ctx.citationStyle, rankNum);
            void navigator.clipboard
              ?.writeText(formatted)
              .then(() =>
                ctx.onFeedback(
                  `已复制 [#${rankNum}]《${scrub(item.title)}》${CITATION_STYLE_LABELS[ctx.citationStyle]} 引文。`,
                ),
              )
              .catch(() => ctx.onFeedback(formatted));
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
            <span>{item.doi ? "打开 DOI 原文页" : "打开公开原文页"}</span>
          </a>
        )}
      </div>
    </article>
  );
}

export function LookupWebSearchView(props: LookupWebSearchViewProps) {
  const {
    webSearchInputRef, scrub, papers, literatureRecords, effectiveProjectID, resolvedLiterature,
    webQuery, onWebQueryChange, enabledSources, onTogglePublicSource, webOpenAccessOnly, onWebOpenAccessOnlyChange,
    webYearFromInput, onWebYearFromChange, webYearToInput, onWebYearToChange, disciplineTemplates,
    webSearching, webStageLabel, webStrategyNote, webPlannerUsedAI, webPlannedQueries, webResponse,
    sourceTraceSummary, streamingProgress, lookupSnapshots, activeSnapshotId, incrementalWatching, incrementalNewKeys,
    onRestoreSnapshot, onTogglePinSnapshot, onDeleteSnapshot, onRunIncrementalWatch, onMergeWatchItems,
    onMergeSingleWatchItem, webSynthesisMarkdown, webSynthesisUsedAI, webSynthesizingAI, onRunPublicWebLookup,
    onCancelPublicWebLookup, onRunAiWebSynthesis, onExportWebLookupReport, onLoadTopPapersToMatrix,
    webFilterText, onWebFilterTextChange, webSortBy, onWebSortByChange, fetchedPreviewMap, snowballSlot, onFeedback,
  } = props;

  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const resolvedInputRef = webSearchInputRef ?? fallbackInputRef;
  const [expandedAbstractIds, setExpandedAbstractIds] = useState<Record<string, boolean>>({});
  const incrementalNewKeySet = useMemo(() => new Set(incrementalNewKeys), [incrementalNewKeys]);

  const webHighlightKeywords = useMemo(() => {
    const raw = [webResponse?.query ?? webQuery, ...(webResponse?.executedQueries ?? [])].join(" ");
    return [...new Set(raw.split(/[\s,，;；/()]+/).map((t) => t.trim()).filter((t) => t.length >= 2))].slice(0, 12);
  }, [webQuery, webResponse]);

  const displayedWebItems = useMemo<ReadonlyArray<{ item: PublicLookupPaperItem; originalRank: number }>>(() => {
    if (!webResponse) return [];
    const filterNorm = webFilterText.trim().toLowerCase();
    const indexed = webResponse.items.map((item, idx) => ({ item, originalRank: idx + 1 }));
    const filtered = filterNorm
      ? indexed.filter(({ item }) => {
          const hay = [item.title, item.authors.join(" "), item.journal ?? "", item.doi ?? "", item.year ?? "", item.abstract ?? ""]
            .join(" ")
            .toLowerCase();
          return hay.includes(filterNorm);
        })
      : indexed;
    if (webSortBy === "relevance") return filtered;
    return [...filtered].sort((a, b) => {
      if (webSortBy === "citations") {
        return (b.item.citationCount ?? -1) - (a.item.citationCount ?? -1) || a.originalRank - b.originalRank;
      }
      if (webSortBy === "year") {
        return (b.item.year ?? 0) - (a.item.year ?? 0) || a.originalRank - b.originalRank;
      }
      const aOa = Number(Boolean(a.item.isOpenAccess || a.item.openAccessPdfUrl || a.item.arxivId));
      const bOa = Number(Boolean(b.item.isOpenAccess || b.item.openAccessPdfUrl || b.item.arxivId));
      return bOa - aOa || a.originalRank - b.originalRank;
    });
  }, [webFilterText, webResponse, webSortBy]);

  const isProgressiveStreaming = Boolean(
    webSearching && streamingProgress && !streamingProgress.isComplete,
  );

  return (
    <>
      <section className="paper-lookup-glass-panel" aria-label="公开学术接口自主多路查阅栏">
        <form
          className="paper-lookup-web-search-row"
          onSubmit={(e) => {
            e.preventDefault();
            onRunPublicWebLookup();
          }}
        >
          <div className="paper-lookup-search-box paper-lookup-search-box--hero">
            <Icon name="search" size={17} />
            <input
              ref={resolvedInputRef}
              type="search"
              className="paper-lookup-search-input"
              aria-label="公开学术接口全网查阅输入框"
              aria-keyshortcuts="/"
              placeholder="输入课题、科学问题、关键词或 DOI，AI 自动拆解多路检索词并并发查阅 7 大公开学术库…"
              value={webQuery}
              onChange={(e) => onWebQueryChange(e.target.value)}
            />
            {webQuery && (
              <button
                type="button"
                className="icon-button"
                aria-label="清空课题输入"
                onClick={() => onWebQueryChange("")}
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
            <span>{webSearching ? "正在全网查阅…" : "自主全网查阅"}</span>
          </button>
          {webSearching && (
            <button type="button" className="paper-lookup-action-btn" onClick={onCancelPublicWebLookup}>
              <Icon name="close" size={13} />
              <span>停止查阅</span>
            </button>
          )}
        </form>

        <div className="paper-lookup-sources-toolbar">
          <div className="paper-lookup-source-pills" role="group" aria-label="公开免密钥学术数据源开关">
            <span className="paper-lookup-chip-label">优先公开接口：</span>
            {PUBLIC_ACADEMIC_SOURCES.map((source) => {
              const active = enabledSources.includes(source.id);
              return (
                <button
                  key={source.id}
                  type="button"
                  className="paper-lookup-source-pill"
                  data-active={active ? "true" : "false"}
                  aria-pressed={active}
                  onClick={() => onTogglePublicSource(source.id)}
                >
                  <span className="paper-lookup-source-check">{active ? "✓" : "○"}</span>
                  <span>{source.label}</span>
                  <small className="paper-lookup-free-tag">公开免密钥</small>
                </button>
              );
            })}
          </div>

          <div className="paper-lookup-web-filters">
            <label className="paper-lookup-checkbox">
              <input
                type="checkbox"
                checked={webOpenAccessOnly}
                onChange={(e) => onWebOpenAccessOnlyChange(e.target.checked)}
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
                onChange={(e) => onWebYearFromChange(e.target.value)}
              />
              <span>—</span>
              <input
                type="number"
                className="paper-lookup-year-input"
                placeholder="截止年"
                aria-label="公开检索截止年份"
                value={webYearToInput}
                onChange={(e) => onWebYearToChange(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="paper-lookup-chips-row">
          <span className="paper-lookup-chip-label">课题查阅示例：</span>
          {PUBLIC_WEB_EXAMPLE_TOPICS.map((item) => (
            <button
              key={item.label}
              type="button"
              className="paper-lookup-query-chip"
              disabled={webSearching}
              data-active={webQuery === item.query ? "true" : undefined}
              onClick={() => onRunPublicWebLookup(item.query)}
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
          <span className="paper-lookup-chip-label">学科速启模板：</span>
          {disciplineTemplates.map((template) => {
            const isActive = webQuery.trim() === template.sampleQuery.trim();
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
                  onWebQueryChange(template.sampleQuery);
                  resolvedInputRef.current?.focus();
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
        <section className="paper-lookup-trace-card" aria-label="公开接口自主查阅轨迹">
          <div className="paper-lookup-trace-header">
            <div className="paper-lookup-hit-title-group">
              <Icon name="network" size={15} />
              <strong>公开接口自主查阅轨迹</strong>
              <span className="paper-lookup-badge paper-lookup-badge--source">
                {webPlannerUsedAI ? "AI 多路检索拆解" : "双语学术词典确定性拆解"}
              </span>
              {isProgressiveStreaming && streamingProgress && (
                <span
                  className="paper-lookup-badge paper-lookup-badge--venue"
                  data-testid="paper-lookup-streaming-badge"
                >
                  {`渐进流式返回 ${streamingProgress.completedCount}/${streamingProgress.totalSources} 源`}
                  {typeof streamingProgress.firstPaintMs === "number"
                    ? ` · 首屏 ${streamingProgress.firstPaintMs} ms`
                    : ""}
                </span>
              )}
            </div>

            {webStageLabel ? (
              <span className="paper-lookup-trace-live">{webStageLabel}</span>
            ) : (
              webResponse && (
                <span className="paper-lookup-trace-meta">
                  {typeof streamingProgress?.firstPaintMs === "number"
                    ? `首屏 ${streamingProgress.firstPaintMs} ms · `
                    : ""}
                  总耗时 {webResponse.durationMs} ms · 免 API Key 直连
                </span>
              )
            )}
          </div>

          <div className="paper-lookup-trace-grid">
            <div className="paper-lookup-trace-step">
              <span className="paper-lookup-trace-step-num">Step 1 · 多路检索词拆解</span>
              <div className="paper-lookup-trace-queries">
                {(webResponse?.executedQueries ?? webPlannedQueries).map((q) => (
                  <code key={q} className="paper-lookup-executed-pill">
                    {scrub(q)}
                  </code>
                ))}
              </div>
              {webStrategyNote && <small className="paper-lookup-trace-note">{webStrategyNote}</small>}
            </div>

            <div className="paper-lookup-trace-step">
              <span className="paper-lookup-trace-step-num">Step 2 · 七源并发公开接口状态</span>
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
                        {src.status === "idle" || src.status === "pending"
                          ? "检索中…"
                          : src.totalHits === 0 && src.status !== "ok"
                            ? `${TRACE_STATUS_LABELS[src.status]} · ${src.maxDurationMs}ms`
                            : `${src.totalHits} 条 · ${src.maxDurationMs}ms`}
                      </span>
                    </span>
                  ))}
              </div>
            </div>

            <div className="paper-lookup-trace-step">
              <span className="paper-lookup-trace-step-num">Step 3 · DOI 融合去重与开放全文识别</span>
              <div className="paper-lookup-trace-stats">
                <span>
                  去重文献 <strong>{webResponse?.deduplicatedCount ?? 0}</strong> 篇（原始命中{" "}
                  {webResponse?.totalRawHits ?? 0} 条）
                </span>
                <span>
                  开放全文 (OA) <strong>{webResponse?.openAccessCount ?? 0}</strong> 篇
                  {typeof webResponse?.retractedOrAlertCount === "number" &&
                  webResponse.retractedOrAlertCount > 0 ? (
                    <>
                      {" · "}撤稿/勘误预警 <strong>{webResponse.retractedOrAlertCount}</strong> 篇
                    </>
                  ) : null}
                </span>
              </div>
            </div>

            <div className="paper-lookup-trace-step">
              <span className="paper-lookup-trace-step-num">Step 4 · 带引文证据综述</span>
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
            <span style={{ fontSize: 11.5, color: "var(--graphite)" }}>
              执行全网查阅后将按项目自动保存快照，支持重启秒开与一键增量查新
            </span>
          ) : (
            lookupSnapshots.slice(0, 10).map((snap) => (
              <span
                key={snap.id}
                className="paper-lookup-snapshot-pill"
                data-active={activeSnapshotId === snap.id ? "true" : undefined}
                data-pinned={snap.pinned ? "true" : undefined}
              >
                <button
                  type="button"
                  className="paper-lookup-snapshot-restore"
                  title={`恢复快照：${scrub(snap.query)}（${snap.response.items.length} 篇）`}
                  onClick={() => onRestoreSnapshot(snap)}
                >
                  {snap.pinned && <span aria-hidden="true">📌</span>}
                  <span className="paper-lookup-snapshot-restore-text">{scrub(snap.query)}</span>
                  <span className="paper-lookup-tab-count">{snap.response.items.length}</span>
                </button>
                <button
                  type="button"
                  className="paper-lookup-snapshot-icon-btn"
                  aria-label={snap.pinned ? "取消置顶快照" : "置顶快照"}
                  title={snap.pinned ? "取消置顶" : "置顶保留"}
                  onClick={() => onTogglePinSnapshot(snap.id)}
                >
                  ★
                </button>
                <button
                  type="button"
                  className="paper-lookup-snapshot-icon-btn"
                  aria-label="删除快照"
                  title="删除该快照"
                  onClick={() => onDeleteSnapshot(snap.id)}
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
              (lookupSnapshots.length === 0 && !webResponse && !webQuery.trim())
            }
            onClick={() => onRunIncrementalWatch()}
          >
            <Icon name="refresh" size={13} />
            <span>{incrementalWatching ? "正在增量查新…" : "增量查新"}</span>
          </button>
        </div>
      </section>

      <LookupTopicWatchBar
        projectId={effectiveProjectID} currentQuery={webQuery} currentKnownItems={webResponse?.items}
        literature={resolvedLiterature} localPapers={papers} literatureRecords={literatureRecords}
        onFeedback={onFeedback} onMergeItems={onMergeWatchItems} onMergeSingleItem={onMergeSingleWatchItem}
      />

      {/* Empty Welcome State before first search */}
      {!webResponse && !webSearching && (
        <div className="paper-lookup-empty">
          <Icon name="search" size={28} />
          <strong>优先调用七大公开学术接口，像 AI 一样自主多路查阅全网真实论文</strong>
          <p>
            无需配置任何商业 API Key 或外部 CLI，输入任意课题、科学问题或 DOI，即可并发检索{" "}
            <code>OpenAlex</code>、<code>Crossref</code>、<code>Europe PMC</code>、
            <code>PubMed (NCBI)</code>、<code>arXiv</code>、<code>Semantic Scholar</code> 与{" "}
            <code>DBLP</code>
            ，自动识别撤稿/勘误与期刊公开指标、提取开放全文段落，并一键拉取公开 OA PDF 进入阅读器精读。
          </p>
        </div>
      )}

      {/* Grounded Lookup Synthesis Card + Progressive Retrieved Paper Cards */}
      {webResponse && (
        <>
          <section className="paper-lookup-ai-card" aria-label="查阅综述与核心发现">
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
                      onClick={() => onRunAiWebSynthesis()}
                    >
                      <Icon name="spark" size={13} />
                      <span>{webSynthesizingAI ? "正在生成 AI 综述…" : "AI 深度综述"}</span>
                    </button>
                    <button type="button" className="paper-lookup-action-btn" onClick={onExportWebLookupReport}>
                      <Icon name="document" size={13} />
                      <span>导出查阅报告 (.md)</span>
                    </button>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() => {
                        const topMatrixIds = webResponse.items.slice(0, 6).map((it) => {
                          const localId =
                            fetchedPreviewMap[it.id] ??
                            it.localPreviewPaperId ??
                            findMatchingLocalPaperForLookupItem(it, papers, literatureRecords)?.id;
                          return localId ?? `pub:${it.id}`;
                        });
                        onLoadTopPapersToMatrix(topMatrixIds);
                      }}
                    >
                      <Icon name="grid" size={13} />
                      <span>前 {Math.min(6, webResponse.items.length)} 篇载入对比矩阵</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {webSynthesisMarkdown ? (
              <MarkdownText text={scrub(webSynthesisMarkdown)} />
            ) : webSearching ? (
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--graphite)" }}>
                正在并发聚合各公开学术数据源返回结果并实时生成证据综述…
              </p>
            ) : null}

            {webResponse.items.length > 0 && (
              <div className="paper-lookup-ref-jumps">
                <span className="paper-lookup-chip-label">定位代表性文献卡片：</span>
                {webResponse.items.slice(0, 8).map((it, rIdx) => (
                  <button
                    key={it.id}
                    type="button"
                    className="paper-lookup-page-jump"
                    title={scrub(it.title)}
                    onClick={() => {
                      onWebFilterTextChange("");
                      requestAnimationFrame(() => {
                        document
                          .getElementById(`paper-lookup-web-card-${rIdx + 1}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "center" });
                      });
                    }}
                  >
                    [#{rIdx + 1}]
                  </button>
                ))}
              </div>
            )}
          </section>

          {!webSearching && webResponse.items.length === 0 ? (
            <div className="paper-lookup-empty">
              <Icon name="document" size={26} />
              <strong>所选公开学术接口暂未返回匹配文献</strong>
              <p>
                可尝试取消「仅看开放全文 (OA)」筛选、放宽年份区间，或使用更通用的英文学术关键词重新查阅。
              </p>
            </div>
          ) : webResponse.items.length > 0 ? (
            <>
              {snowballSlot}

              <div className="paper-lookup-results-header">
                <span>
                  共融合去重 <strong>{webResponse.deduplicatedCount}</strong> 篇文献，当前展示{" "}
                  <strong>{displayedWebItems.length}</strong> / {webResponse.items.length} 篇（开放获取全文 OA{" "}
                  <strong>
                    {webResponse.items.filter((it) => Boolean(it.isOpenAccess || it.openAccessPdfUrl || it.arxivId)).length}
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
                    onChange={(e) => onWebFilterTextChange(e.target.value)}
                  />
                  <div className="paper-lookup-sort-group" role="group" aria-label="检索结果排序">
                    {SORT_OPTIONS.map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className="paper-lookup-query-chip"
                        data-active={webSortBy === mode ? "true" : undefined}
                        aria-pressed={webSortBy === mode}
                        onClick={() => onWebSortByChange(mode)}
                      >
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="paper-lookup-hit-list">
                {displayedWebItems.map(({ item, originalRank }) => (
                  <WebLookupPaperCard
                    key={item.id}
                    item={item}
                    rankNum={originalRank}
                    queryContext={webResponse.query}
                    webHighlightKeywords={webHighlightKeywords}
                    incrementalNewKeySet={incrementalNewKeySet}
                    abstractExpanded={Boolean(expandedAbstractIds[item.id])}
                    onToggleAbstract={(itemId) =>
                      setExpandedAbstractIds((prev) => ({ ...prev, [itemId]: !prev[itemId] }))
                    }
                    ctx={props}
                  />
                ))}
              </div>
            </>
          ) : null}
        </>
      )}
    </>
  );
}
