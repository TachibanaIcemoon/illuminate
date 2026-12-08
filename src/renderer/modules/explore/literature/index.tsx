import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import type { Paper } from "../../../../shared/models";
import { Icon } from "../../../components/Icon";
import { EXPLORE_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyPdfReader = lazy(() =>
  import("../../../pdf").then((mod) => ({ default: mod.PdfReader })),
);

export const moduleDefinition: SkillModuleDefinition =
  EXPLORE_MODULES.find((item) => item.id === "literature")!;

export interface LiteratureModuleWorkspaceProps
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
}

export function LiteratureModuleWorkspace({
  papers,
  selectedPaper,
  desktopAvailable,
  headerSlot,
  renderPdfReader,
  onImport,
  onDropPDFs,
  onPageChange,
  onToggleBookmark,
  ...chrome
}: LiteratureModuleWorkspaceProps) {
  const [draggingPDFs, setDraggingPDFs] = useState(false);

  useEffect(() => {
    setDraggingPDFs(false);
  }, [selectedPaper?.id]);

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

  return (
    <WorkspaceModuleShell
      title={moduleDefinition.title}
      command={moduleDefinition.command}
      icon={moduleDefinition.icon}
      categoryLabel="探索"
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

export default LiteratureModuleWorkspace;
