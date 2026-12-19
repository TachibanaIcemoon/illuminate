import type { Ref } from "react";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper, PaperFolder } from "../../shared/models";
import { Icon } from "../components/Icon";
import {
  QUICK_ACADEMIC_CHIPS,
  SOURCE_KIND_LABELS,
  renderScientificText,
} from "./lookupViewTypes";
import type {
  PaperPassageHit,
  PdfPageCacheStats,
} from "./paperLookupEngine";

export interface LookupLocalSearchViewProps {
  readonly localSearchInputRef?: Ref<HTMLInputElement>;
  readonly scrub: (value: string) => string;
  readonly papers: readonly Paper[];
  readonly folders: readonly PaperFolder[];
  readonly literatureRecords: readonly UnifiedLiteratureRecord[];
  readonly scopeFilter: string;
  readonly onScopeFilterChange: (scope: string) => void;
  readonly yearFromInput: string;
  readonly onYearFromChange: (yearFrom: string) => void;
  readonly yearToInput: string;
  readonly onYearToChange: (yearTo: string) => void;
  readonly includeLiteratureRecords: boolean;
  readonly onIncludeLiteratureRecordsChange: (include: boolean) => void;
  readonly pdfCacheStats: PdfPageCacheStats | null;
  readonly indexStats: {
    readonly indexedPdfCount: number;
    readonly totalPapers: number;
    readonly totalIndexedPages: number;
  };
  readonly indexing: boolean;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly passageHits: readonly PaperPassageHit[];
  readonly selectedMatrixIds: readonly string[];
  readonly quotedHitKeys: Readonly<Record<string, boolean>>;
  readonly onForceRefreshPdfCache: () => void | Promise<void>;
  readonly onImport?: () => void;
  readonly onSwitchToWebLookup: () => void;
  readonly onLoadHitPapersToMatrix: (hitPaperIds: string[]) => void;
  readonly onOpenLocalPaperReader: (
    paperId: string,
    pageNumber?: number,
    searchQuery?: string,
    folderId?: string,
  ) => void;
  readonly onOpenInLiterature?: (doiOrTitle: string) => void;
  readonly onSaveNotesAvailable: boolean;
  readonly onQuoteToPaperNote: (
    hit: PaperPassageHit,
    quoteStateKey: string,
  ) => void;
  readonly onToggleMatrixPaper: (paperId: string) => void;
}

export function LookupLocalSearchView({
  localSearchInputRef,
  scrub,
  papers,
  folders,
  literatureRecords,
  scopeFilter,
  onScopeFilterChange,
  yearFromInput,
  onYearFromChange,
  yearToInput,
  onYearToChange,
  includeLiteratureRecords,
  onIncludeLiteratureRecordsChange,
  pdfCacheStats,
  indexStats,
  indexing,
  query,
  onQueryChange,
  passageHits,
  selectedMatrixIds,
  quotedHitKeys,
  onForceRefreshPdfCache,
  onImport,
  onSwitchToWebLookup,
  onLoadHitPapersToMatrix,
  onOpenLocalPaperReader,
  onOpenInLiterature,
  onSaveNotesAvailable,
  onQuoteToPaperNote,
  onToggleMatrixPaper,
}: LookupLocalSearchViewProps) {
  const favoriteCount = papers.filter((p) => p.isFavorite).length;
  const distinctHitPaperCount = new Set(passageHits.map((h) => h.paperId)).size;

  return (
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
              onChange={(e) => onScopeFilterChange(e.target.value)}
            >
              <option value="__all__">全部本地论文 ({papers.length})</option>
              <option value="__favorites__">仅收藏 ({favoriteCount})</option>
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
              onChange={(e) => onYearFromChange(e.target.value)}
            />
            <span>—</span>
            <input
              type="number"
              className="paper-lookup-year-input"
              placeholder="截止年"
              aria-label="截止年份"
              value={yearToInput}
              onChange={(e) => onYearToChange(e.target.value)}
            />
          </label>

          <label className="paper-lookup-checkbox">
            <input
              type="checkbox"
              checked={includeLiteratureRecords}
              onChange={(e) =>
                onIncludeLiteratureRecordsChange(e.target.checked)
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
            onClick={() => void onForceRefreshPdfCache()}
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
            onChange={(e) => onQueryChange(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="icon-button"
              aria-label="清空检索词"
              onClick={() => onQueryChange("")}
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
                onQueryChange(query === chip.query ? "" : chip.query)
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
              onClick={onSwitchToWebLookup}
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
              <strong>{distinctHitPaperCount}</strong> 篇文献）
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
                  onLoadHitPapersToMatrix(hitPaperIds);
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
                <article key={hitKey} className="paper-lookup-hit-card">
                  <div className="paper-lookup-hit-top">
                    <div className="paper-lookup-hit-title-group">
                      <strong className="paper-lookup-hit-title">
                        {renderScientificText(scrub(hit.paperTitle))}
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
                        <span className="paper-lookup-badge">{hit.year}</span>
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
                          onOpenLocalPaperReader(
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
                            onOpenInLiterature(hit.doi || hit.paperTitle)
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
                          disabled={!onSaveNotesAvailable}
                          onClick={() =>
                            onQuoteToPaperNote(hit, quoteStateKey)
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
                          onClick={() => onToggleMatrixPaper(hit.paperId)}
                        >
                          <Icon name={inMatrix ? "check" : "grid"} size={13} />
                          <span>
                            {inMatrix ? "已加入对比矩阵" : "加入对比矩阵"}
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
  );
}
