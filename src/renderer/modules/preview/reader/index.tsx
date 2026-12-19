import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  anonymizeFolderLabel,
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../../../shared/anonymize";
import { dispatchPaperLookupNavigate } from "../../../../shared/literature/pdfEvents";
import type { LiteratureAPI } from "../../../../shared/literature/types";
import type { Paper } from "../../../../shared/models";
import { Icon } from "../../../components/Icon";
import { PREVIEW_READER_MODULE } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyPdfReader = lazy(() =>
  import("../../../pdf").then((mod) => ({ default: mod.PdfReader })),
);

export const moduleDefinition: SkillModuleDefinition = PREVIEW_READER_MODULE;

const LINKAGE_STYLE_ELEMENT_ID = "illuminate-preview-linkage-styles";

const PREVIEW_LINKAGE_STYLES = `
.preview-linkage-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--line);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--surface) 88%, var(--system-blue-soft)) 0%,
    color-mix(in srgb, var(--paper) 84%, var(--surface)) 100%
  );
  backdrop-filter: blur(14px) saturate(140%);
  -webkit-backdrop-filter: blur(14px) saturate(140%);
  color: var(--ink);
  font-size: 11.5px;
}

.preview-linkage-bar__meta {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.preview-linkage-bar__doi {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 280px;
  height: 23px;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--signal-green) 34%, var(--line));
  background: var(--signal-green-soft);
  color: var(--signal-green);
  font-family: Cascadia Mono, Consolas, ui-monospace, monospace;
  font-size: 11px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-linkage-bar__journal {
  display: inline-flex;
  align-items: center;
  max-width: 240px;
  height: 23px;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--surface) 84%, transparent);
  color: var(--graphite);
  font-size: 11px;
  font-weight: 560;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-linkage-bar__switcher {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.preview-linkage-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 240px;
  height: 25px;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid var(--line-strong);
  background: color-mix(in srgb, var(--surface) 88%, transparent);
  color: var(--ink);
  font: inherit;
  font-size: 11.5px;
  font-weight: 560;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 120ms ease, background 120ms ease, color 120ms ease, box-shadow 120ms ease;
}

.preview-linkage-pill > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-linkage-pill:hover:not(:disabled) {
  border-color: var(--system-blue);
  background: var(--hover);
}

.preview-linkage-pill[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--system-blue) 62%, var(--line));
  background: var(--system-blue-soft);
  color: var(--system-blue-strong);
  font-weight: 640;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

.preview-linkage-pill:disabled {
  opacity: 0.55;
  cursor: default;
}

.preview-linkage-pill--file {
  border-style: dashed;
  color: var(--graphite);
}

.preview-linkage-bar__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-inline-start: auto;
}

.preview-linkage-jump-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--system-blue) 38%, var(--line));
  background: color-mix(in srgb, var(--system-blue-soft) 72%, var(--surface));
  color: var(--system-blue-strong);
  font: inherit;
  font-size: 11.5px;
  font-weight: 610;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 120ms ease, background 120ms ease;
}

.preview-linkage-jump-btn:hover {
  border-color: var(--system-blue);
  background: var(--system-blue-soft);
}
`;

export function ensurePreviewLinkageStyles(): void {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById(LINKAGE_STYLE_ELEMENT_ID)) return;
  const style = document.createElement("style");
  style.id = LINKAGE_STYLE_ELEMENT_ID;
  style.textContent = PREVIEW_LINKAGE_STYLES;
  document.head.appendChild(style);
}

function extractFileBasename(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return rawPath.trim();
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? trimmed;
}

function getLiteratureBridge(): Pick<LiteratureAPI, "revealFile"> | undefined {
  if (typeof window === "undefined") return undefined;
  return (
    window as Window & {
      illuminate?: { literature?: Pick<LiteratureAPI, "revealFile"> };
    }
  ).illuminate?.literature;
}

export interface PreviewReaderWorkspaceProps
  extends WorkspaceModuleChromeProps {
  papers: readonly Paper[];
  selectedPaper?: Paper;
  desktopAvailable: boolean;
  headerSlot?: ReactNode;
  renderPdfReader?: (paper: Paper) => ReactNode;
  onImport: () => void;
  onDropPDFs?: (files: File[]) => void;
  onPageChange: (paperID: string, pageIndex: number, pageCount: number) => void;
  onToggleBookmark: (paperID: string, pageIndex: number) => void;
  onSelectPaper?: (paperID: string) => void;
  onOpenInLiterature?: (doiOrTitle: string) => void;
  onRevealSupplementPath?: (filePath: string) => void;
}

export function PreviewReaderWorkspace({
  papers,
  selectedPaper,
  desktopAvailable,
  headerSlot,
  renderPdfReader,
  onImport,
  onDropPDFs,
  onPageChange,
  onToggleBookmark,
  onSelectPaper,
  onOpenInLiterature,
  onRevealSupplementPath,
  ...chrome
}: PreviewReaderWorkspaceProps) {
  ensurePreviewLinkageStyles();
  const [draggingPDFs, setDraggingPDFs] = useState(false);
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );

  useEffect(() => {
    setDraggingPDFs(false);
  }, [selectedPaper?.id]);

  const linkage = useMemo(() => {
    if (!selectedPaper) return undefined;

    const isSupplement =
      selectedPaper.attachmentRole === "supplement" &&
      Boolean(selectedPaper.parentPaperId);

    const familyRootId = isSupplement
      ? selectedPaper.parentPaperId!
      : selectedPaper.parentPaperId ?? selectedPaper.id;

    const mainPaper =
      selectedPaper.parentPaperId !== undefined
        ? papers.find((item) => item.id === selectedPaper.parentPaperId)
        : selectedPaper;

    const siblingSupplements = papers.filter(
      (item) => item.parentPaperId === familyRootId && item.id !== familyRootId,
    );
    const supplementPdfs =
      selectedPaper.attachmentRole === "supplement" &&
      !siblingSupplements.some((item) => item.id === selectedPaper.id)
        ? [selectedPaper, ...siblingSupplements]
        : siblingSupplements;

    const importedPdfFilenames = new Set(
      supplementPdfs.map((item) => item.filename.trim().toLowerCase()),
    );

    const rawPaths = [
      ...(mainPaper?.supplementPaths ?? []),
      ...(selectedPaper.supplementPaths ?? []),
    ];
    const seenPaths = new Set<string>();
    const nonPdfOrExternalPaths: string[] = [];
    for (const raw of rawPaths) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const dedupKey = cleaned.toLowerCase();
      if (seenPaths.has(dedupKey)) continue;
      seenPaths.add(dedupKey);
      const base = extractFileBasename(cleaned).toLowerCase();
      if (/\.pdf$/i.test(base) && importedPdfFilenames.has(base)) {
        continue;
      }
      nonPdfOrExternalPaths.push(cleaned);
    }

    const effectiveDoi =
      (selectedPaper.doi || mainPaper?.doi)?.trim() || undefined;
    const effectiveJournal =
      (selectedPaper.journal || mainPaper?.journal)?.trim() || undefined;
    const effectiveYear = selectedPaper.year ?? mainPaper?.year;

    const shouldRender = Boolean(
      effectiveDoi ||
        effectiveJournal ||
        supplementPdfs.length > 0 ||
        nonPdfOrExternalPaths.length > 0 ||
        selectedPaper.parentPaperId,
    );

    if (!shouldRender) return undefined;

    return {
      mainPaper,
      supplementPdfs,
      nonPdfOrExternalPaths,
      effectiveDoi,
      effectiveJournal,
      effectiveYear,
      hasFamilySwitcher:
        supplementPdfs.length > 0 ||
        nonPdfOrExternalPaths.length > 0 ||
        Boolean(selectedPaper.parentPaperId),
    };
  }, [papers, selectedPaper]);

  const hasFiles = (event: DragEvent<HTMLElement>) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files");

  const emptyPaperDropHandlers = onDropPDFs
    ? {
        onDragOver: (event: DragEvent<HTMLElement>) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDraggingPDFs(true);
        },
        onDragLeave: (event: DragEvent<HTMLElement>) => {
          if (
            !event.currentTarget.contains(event.relatedTarget as Node | null)
          ) {
            setDraggingPDFs(false);
          }
        },
        onDrop: (event: DragEvent<HTMLElement>) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDraggingPDFs(false);
          const files = Array.from(event.dataTransfer.files).filter(
            (file) =>
              file.type === "application/pdf" || /\.pdf$/i.test(file.name),
          );
          if (files.length) onDropPDFs(files);
        },
      }
    : {};

  const handleRevealSupplement = (filePath: string) => {
    if (onRevealSupplementPath) {
      onRevealSupplementPath(filePath);
      return;
    }
    void getLiteratureBridge()?.revealFile(filePath).catch(() => undefined);
  };

  const handleOpenLiterature = () => {
    if (!selectedPaper) return;
    const targetQuery =
      linkage?.effectiveDoi ||
      linkage?.mainPaper?.title ||
      selectedPaper.title;
    if (!targetQuery) return;
    if (onOpenInLiterature) {
      onOpenInLiterature(targetQuery);
      return;
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("illuminate:literature-navigate", {
          detail: {
            tab: "search",
            query: targetQuery,
            doi: linkage?.effectiveDoi,
          },
        }),
      );
    }
  };

  const handleOpenInLookup = () => {
    if (!selectedPaper) return;
    const query =
      (selectedPaper as { doi?: string }).doi?.trim() ||
      linkage?.effectiveDoi?.trim() ||
      selectedPaper.title.trim();
    dispatchPaperLookupNavigate({ tab: "web-lookup", query, autoRun: true });
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("illuminate:skill-route-navigate", {
          detail: { skillId: "lookup" },
        }),
      );
    }
  };

  const handleToggleSplit = () => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("illuminate:pdf-toggle-split", { detail: { open: true } }),
    );
  };

  return (
    <WorkspaceModuleShell
      title="Preview"
      command="/preview"
      icon="library"
      categoryLabel="Preview"
      chrome={chrome}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          height: "100%",
          minWidth: 0,
          minHeight: 0,
          overflow: "hidden",
        }}
      >
        {headerSlot}
        {selectedPaper && (
          <div
            className="preview-linkage-bar"
            role="toolbar"
            aria-label="正文与补充材料联动栏"
          >
            {linkage ? (
              <>
                {(linkage.effectiveDoi || linkage.effectiveJournal) && (
                  <div className="preview-linkage-bar__meta">
                    {linkage.effectiveDoi && (
                      <span
                        className="preview-linkage-bar__doi"
                        title={`DOI: ${linkage.effectiveDoi}`}
                      >
                        <Icon name="check" size={11} />
                        <span>DOI: {linkage.effectiveDoi}</span>
                      </span>
                    )}
                    {linkage.effectiveJournal && (
                      <span
                        className="preview-linkage-bar__journal"
                        title={
                          blindReview.enabled
                            ? anonymizeText(linkage.effectiveJournal)
                            : linkage.effectiveJournal
                        }
                      >
                        {blindReview.enabled
                          ? anonymizeText(linkage.effectiveJournal)
                          : linkage.effectiveJournal}
                        {linkage.effectiveYear ? ` · ${linkage.effectiveYear}` : ""}
                      </span>
                    )}
                  </div>
                )}

                {linkage.hasFamilySwitcher && (
                  <div
                    className="preview-linkage-bar__switcher"
                    role="group"
                    aria-label="正文与补充材料切换"
                  >
                    <button
                      type="button"
                      className="preview-linkage-pill"
                      aria-pressed={
                        linkage.mainPaper
                          ? selectedPaper.id === linkage.mainPaper.id
                          : selectedPaper.attachmentRole !== "supplement"
                      }
                      disabled={
                        !linkage.mainPaper ||
                        (selectedPaper.id !== linkage.mainPaper.id && !onSelectPaper)
                      }
                      title={
                        linkage.mainPaper
                          ? blindReview.enabled
                            ? anonymizeText(linkage.mainPaper.title)
                            : linkage.mainPaper.title
                          : "关联正文未在当前资料库中"
                      }
                      onClick={() => {
                        if (
                          linkage.mainPaper &&
                          selectedPaper.id !== linkage.mainPaper.id
                        ) {
                          onSelectPaper?.(linkage.mainPaper.id);
                        }
                      }}
                    >
                      <Icon name="document" size={12} />
                      <span>正文 PDF</span>
                    </button>

                    {linkage.supplementPdfs.map((supplement, index) => {
                      const isCurrent = selectedPaper.id === supplement.id;
                      const label =
                        linkage.supplementPdfs.length > 1
                          ? `补充材料 (SI ${index + 1}) PDF`
                          : "补充材料 (SI) PDF";
                      const tooltip = blindReview.enabled
                        ? anonymizeText(supplement.title || supplement.filename)
                        : supplement.title || supplement.filename;
                      return (
                        <button
                          key={supplement.id}
                          type="button"
                          className="preview-linkage-pill"
                          aria-pressed={isCurrent}
                          disabled={!isCurrent && !onSelectPaper}
                          title={tooltip}
                          onClick={() => {
                            if (!isCurrent) onSelectPaper?.(supplement.id);
                          }}
                        >
                          <Icon name="document" size={12} />
                          <span>{label}</span>
                        </button>
                      );
                    })}

                    {linkage.nonPdfOrExternalPaths.map((filePath) => {
                      const displayName = blindReview.enabled
                        ? anonymizeFolderLabel(filePath)
                        : extractFileBasename(filePath);
                      const displayPath = blindReview.enabled
                        ? anonymizePath(filePath)
                        : filePath;
                      return (
                        <button
                          key={filePath}
                          type="button"
                          className="preview-linkage-pill preview-linkage-pill--file"
                          title={`定位补充材料文件：${displayPath}`}
                          onClick={() => handleRevealSupplement(filePath)}
                        >
                          <Icon name="folder" size={12} />
                          <span>SI 附件 · {displayName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <div className="preview-linkage-bar__meta">
                <span className="preview-linkage-bar__journal" style={{ gap: 4 }}>
                  <Icon name="document" size={11} />
                  <span>{`本地 PDF 精读 · ${selectedPaper.pageCount} 页`}</span>
                </span>
              </div>
            )}

            <div className="preview-linkage-bar__actions">
              <button
                type="button"
                className="preview-linkage-jump-btn"
                data-testid="preview-linkage-split-btn"
                title="正文与补充材料 (SI) 或同篇跨页双栏同屏对照阅读"
                onClick={handleToggleSplit}
              >
                <Icon name="panel" size={12} />
                <span>双栏对照阅读</span>
              </button>
              <button
                type="button"
                className="preview-linkage-jump-btn"
                data-testid="preview-open-in-lookup-btn"
                title="携带当前论文 DOI 或标题直达查阅台 (/lookup) 检索公开题录与引文"
                onClick={handleOpenInLookup}
              >
                <Icon name="book" size={12} />
                <span>在查阅台追踪引文与题录 (/lookup)</span>
              </button>
              {(linkage || onOpenInLiterature) && (
                <button
                  type="button"
                  className="preview-linkage-jump-btn"
                  onClick={handleOpenLiterature}
                >
                  <Icon name="search" size={12} />
                  <span>在 Literature 中查看引文与指标</span>
                </button>
              )}
            </div>
          </div>
        )}
        <div
          style={{
            flex: "1 1 0",
            minWidth: 0,
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          {selectedPaper ? (
            renderPdfReader ? (
              renderPdfReader(selectedPaper)
            ) : desktopAvailable ? (
              <Suspense
                fallback={
                  <div className="workspace-empty-state" role="status">
                    正在打开 PDF 阅读器…
                  </div>
                }
              >
                <LazyPdfReader
                  paper={selectedPaper}
                  companionPapers={papers}
                  defaultSplitPaperId={
                    linkage?.supplementPdfs.find(
                      (p) => p.id !== selectedPaper.id,
                    )?.id ??
                    (linkage?.mainPaper &&
                    linkage.mainPaper.id !== selectedPaper.id
                      ? linkage.mainPaper.id
                      : undefined)
                  }
                  className="workspace-pdf-reader"
                  onPageChange={(pageIndex, pageCount) =>
                    onPageChange(selectedPaper.id, pageIndex, pageCount)
                  }
                  onToggleBookmark={(pageIndex) =>
                    onToggleBookmark(selectedPaper.id, pageIndex)
                  }
                />
              </Suspense>
            ) : (
              <div className="workspace-empty-state">
                <Icon name="document" size={32} />
                <h2>{selectedPaper.title}</h2>
                <p>浏览器界面预览。请使用 Windows 桌面版打开本地 PDF。</p>
              </div>
            )
          ) : (
            <div
              className="workspace-empty-state"
              data-dragging={draggingPDFs || undefined}
              style={
                draggingPDFs
                  ? {
                      outline: "2px dashed var(--accent, #4f8cff)",
                      outlineOffset: -6,
                    }
                  : undefined
              }
              {...emptyPaperDropHandlers}
            >
              <Icon name="document" size={32} />
              <h2>{papers.length ? "选择一篇论文" : "导入第一篇论文"}</h2>
              <p>阅读进度、书签、笔记和分析会保存在本地资料库。</p>
              <button
                className="button primary-button"
                type="button"
                onClick={onImport}
              >
                导入 PDF
              </button>
            </div>
          )}
        </div>
      </div>
    </WorkspaceModuleShell>
  );
}

export default PreviewReaderWorkspace;
