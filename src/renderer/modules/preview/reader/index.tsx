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
import type { LiteratureAPI } from "../../../../shared/literature/types";
import type { Paper } from "../../../../shared/models";
import PREVIEW_LINKAGE_STYLES from "./ReferenceBar.css?inline";
import { ReferenceButton } from "./ReferenceButton";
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

  const handleOpenInLookup = () => {
    if (!selectedPaper || typeof window === "undefined") return;
    const effectiveDoi = linkage?.effectiveDoi;
    const query =
      effectiveDoi ||
      selectedPaper.title ||
      linkage?.mainPaper?.title ||
      selectedPaper.filename;
    window.dispatchEvent(
      new CustomEvent("illuminate:literature-navigate", {
        detail: {
          tab: "lookup",
          query,
          doi: effectiveDoi,
        },
      }),
    );
    window.dispatchEvent(
      new CustomEvent("illuminate:skill-route-navigate", {
        detail: {
          skillId: "literature",
          subpageId: "lookup",
        },
      }),
    );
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
        {selectedPaper && linkage && (
          <div
            className="preview-linkage-bar"
            role="toolbar"
            aria-label="正文与补充材料联动栏"
          >
            <ReferenceButton key={selectedPaper.id} paper={selectedPaper} main={linkage.mainPaper}/>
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
                  <span>正文<span className="preview-extra"> PDF</span></span>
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
                      aria-label={label}
                      aria-pressed={isCurrent}
                      disabled={!isCurrent && !onSelectPaper}
                      title={tooltip}
                      onClick={() => {
                        if (!isCurrent) onSelectPaper?.(supplement.id);
                      }}
                    >
                      <span>补充材料<span className="preview-extra"> (SI</span>
                        {linkage.supplementPdfs.length>1?" "+(index+1):""}<span className="preview-extra">) PDF</span>
                      </span>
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

            <div
              className="preview-linkage-bar__actions"
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <button
                type="button"
                className="preview-linkage-jump-btn"
                data-testid="preview-open-in-lookup-btn"
                aria-label="在论文查阅台追踪引文与核验题录"
                title="在论文查阅台追踪引文与核验题录 (/lookup)"
                onClick={handleOpenInLookup}
              >
                <Icon name="spark" size={14} />
                <span>查阅台</span>
              </button>
              <button
                type="button"
                className="preview-linkage-jump-btn"
                aria-label="查看引文与指标" title="在文献检索中查看引文与指标"
                onClick={handleOpenLiterature}
              >
                <Icon name="network" size={15} />
                <span>引文与指标</span>
              </button>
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
