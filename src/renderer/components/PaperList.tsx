import type { Paper, PaperFolder } from "../../shared/models";
import { useState,useSyncExternalStore } from "react";
import {anonymizeText as mask,getBlindReviewState,subscribeBlindReviewState} from "../../shared/anonymize";
import { Icon } from "./Icon";
import { formatPaperDate } from "./libraryState";
import { stateOf, statusNames } from "../reading/catalog";
import "../reading/shelf.css";

interface PaperListProps {
  visible?:boolean;
  onClose?():void;
  title: string;
  papers: readonly Paper[];
  query: string;
  selectedPaperID?: string;
  loading?: boolean;
  onQueryChange: (query: string) => void;
  onSelectPaper: (paperID: string) => void;
  onToggleFavorite: (paperID: string) => void;
  onManage?: () => void;
  onImport: () => void;
  /** When provided, `.pdf` files dropped on the list are handed to the desktop importer. */
  onDropPDFs?: (files: File[]) => void;
  folders?: readonly PaperFolder[];
  onMovePaper?: (paperID: string, folderID?: string) => void;
  onRenamePaper?: (paperID: string) => void;
  onRemovePaper?: (paperID: string) => void;
}

export function PaperList({
  visible=true, onClose,
  title,
  papers,
  query,
  selectedPaperID,
  loading = false,
  onQueryChange,
  onSelectPaper,
  onToggleFavorite,
  onImport,
  onManage,
  onDropPDFs,
  folders = [],
  onMovePaper,
  onRenamePaper,
  onRemovePaper,
}: PaperListProps) {
  useSyncExternalStore(subscribeBlindReviewState,getBlindReviewState,getBlindReviewState);
  const selectedPaper = papers.find((paper) => paper.id === selectedPaperID);
  const [dragging, setDragging] = useState(false);
  const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
  const dropHandlers = onDropPDFs ? {
    onDragOver: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDragging(true);
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      const files = Array.from(event.dataTransfer.files).filter((file) =>
        file.type === "application/pdf" || /\.pdf$/i.test(file.name));
      if (files.length) onDropPDFs(files);
    },
  } : {};
  return (
    <section id="workspace-shelf" data-edge-panel="shelf" inert={!visible}
      className="paper-list-pane" aria-labelledby="paper-list-title" data-dragging={dragging || undefined}
      style={dragging ? { outline: "2px dashed var(--accent, #4f8cff)", outlineOffset: -4 } : undefined}
      {...dropHandlers}>
      <header className="pane-header paper-list-header">
        <div>
          <h1 id="paper-list-title">{mask(title)}</h1>
          <span className="pane-count">{papers.length} 篇</span>
        </div>
        <div className="shelf-actions">
        <button
          className="icon-button"
          onClick={onImport}
          title="导入 PDF"
          type="button"
        >
          <Icon name="import" />
          <span className="sr-only">导入 PDF</span>
        </button>
        {onClose && <button type="button" className="icon-button edge-close" aria-label="关闭论文列表" onClick={onClose}>
          <Icon name="close" size={15}/>
        </button>}
        </div>
      </header>

      {onManage&&<button type="button" className="paper-manage-open" onClick={onManage}>
        <Icon name="grid" size={15}/>整理与对照<Icon name="chevron" size={13}/>
      </button>}
      <label className="search-box" htmlFor="paper-search">
        <Icon name="search" size={16} />
        <input
          id="paper-search"
          type="search"
          placeholder="搜索标题、作者、DOI 或标签"
          value={query}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          onKeyDown={event=>{
            if(event.nativeEvent.isComposing||!papers.length)return;
            if(event.key==="Enter"&&query.trim()){
              event.preventDefault();onSelectPaper(papers[0].id);
            }else if(event.key==="ArrowDown"){
              event.preventDefault();
              event.currentTarget.closest(".paper-list-pane")?.querySelector<HTMLElement>(".paper-row")?.focus();
            }
          }}
          autoComplete="off"
        />
        {query && (
          <button
            className="search-clear"
            onClick={() => onQueryChange("")}
            type="button"
          >
            <Icon name="close" size={14} />
            <span className="sr-only">清除搜索</span>
          </button>
        )}
      </label>

      <div className="paper-list" role="listbox" aria-label={title}>
        {loading ? (
          <PaperListSkeleton />
        ) : papers.length > 0 ? (
          papers.map((paper) => (
            <PaperRow
              key={paper.id}
              paper={paper}
              selected={paper.id === selectedPaperID}
              onSelect={() => onSelectPaper(paper.id)}
              onToggleFavorite={() => onToggleFavorite(paper.id)}
            />
          ))
        ) : (
          <div className="compact-empty-state">
            <div className="empty-state-icon">
              <Icon name={query ? "search" : "document"} size={22} />
            </div>
            <strong>{query ? "未找到匹配论文" : "这里还没有论文"}</strong>
            <p>
              {query
                ? "换一个关键词，或清除搜索条件。"
                : onDropPDFs ? "导入 PDF 后，论文会显示在这里。也可以直接把 PDF 拖到此处。" : "导入 PDF 后，论文会显示在这里。"}
            </p>
            {!query && (
              <button className="button secondary-button" onClick={onImport} type="button">
                导入 PDF
              </button>
            )}
          </div>
        )}
      </div>
      {selectedPaper && (
        <footer className="paper-management">
          <label>所在文件夹
            <select aria-label="移动论文到文件夹" value={selectedPaper.folderID ?? ""}
              onChange={(event) => onMovePaper?.(selectedPaper.id, event.target.value || undefined)}>
              <option value="">未分类</option>
              {folders.map((folder) => <option key={folder.id} value={folder.id}>{mask(folder.name)}</option>)}
            </select>
          </label>
          <div>
            <button type="button" className="button secondary-button" onClick={() => onRenamePaper?.(selectedPaper.id)}>重命名</button>
            <button type="button" className="button danger-button" onClick={() => onRemovePaper?.(selectedPaper.id)}>移除论文</button>
          </div>
        </footer>
      )}
    </section>
  );
}

function PaperRow({
  paper,
  selected,
  onSelect,
  onToggleFavorite,
}: {
  paper: Paper;
  selected: boolean;
  onSelect: () => void;
  onToggleFavorite: () => void;
}) {
  const readPage = Math.min(Math.max(paper.lastPage + 1, 1), paper.pageCount || 1);
  const progress = paper.pageCount > 0 ? (readPage / paper.pageCount) * 100 : 0;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if(event.key==="ArrowDown"||event.key==="ArrowUp"){
      event.preventDefault();
      const target=event.key==="ArrowDown"?event.currentTarget.nextElementSibling:event.currentTarget.previousElementSibling;
      if(target instanceof HTMLElement)target.focus();
      else if(event.key==="ArrowUp")document.getElementById("paper-search")?.focus();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect();
    }
  };

  return (
    <div
      className="paper-row"
      data-selected={selected}
      role="option"
      aria-selected={selected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
    >
      <div className="paper-row-leading">
        <Icon name="document" size={20} />
      </div>
      <div className="paper-row-copy">
        <strong title={mask(paper.title||paper.filename)}>{mask(paper.title||paper.filename)}</strong>
        <p className="paper-byline" title={mask(paper.journal??paper.authors?.[0]??"")}>
          {mask([paper.year, paper.journal || paper.authors?.[0] || (!paper.year ? formatPaperDate(paper.addedAt) : "")].filter(Boolean).join(" · "))}
        </p>
        <p className="paper-brief">
          {paper.attachmentRole==="supplement" && <b>SI</b>}
          <span>{paper.pageCount} 页</span>
          <span>{paper.analysis ? "已分析" : "未分析"}</span>
          <span data-status={stateOf(paper)}>{statusNames[stateOf(paper)]}</span>
        </p>
        {!!paper.tags?.length&&<p className="paper-byline paper-tags" title={mask(paper.tags.join("、"))}>#{mask(paper.tags.join("  #"))}</p>}
        {paper.lastPage > 0 && (
          <div
            className="reading-progress"
            role="progressbar"
            aria-label={`阅读至第 ${readPage} 页`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
          >
            <span style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>
      <button
        className="paper-favorite-button"
        data-active={paper.isFavorite}
        onClick={(event) => {
          event.stopPropagation();
          onToggleFavorite();
        }}
        title={paper.isFavorite ? "取消收藏" : "加入收藏"}
        type="button"
      >
        <Icon name="star" size={16} filled={paper.isFavorite} />
        <span className="sr-only">
          {paper.isFavorite ? "取消收藏" : "加入收藏"}
        </span>
      </button>
    </div>
  );
}

function PaperListSkeleton() {
  return (
    <div className="paper-list-skeleton" aria-label="正在载入论文" aria-busy="true">
      {[0, 1, 2, 3].map((item) => (
        <div className="skeleton-row" key={item}>
          <span className="skeleton-icon" />
          <div>
            <span className="skeleton-line wide" />
            <span className="skeleton-line" />
          </div>
        </div>
      ))}
    </div>
  );
}
