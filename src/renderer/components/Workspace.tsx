import { lazy, Suspense, useEffect, useMemo, useState, type DragEvent } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper, PaperFolder, Preferences } from "../../shared/models";
import { scopedAIClient } from "../ai/scopedClient";
import { Icon } from "./Icon";
import { WorkspaceErrorBoundary } from "./WorkspaceErrorBoundary";
import { WORKSPACE_TITLES, type WorkspaceID } from "./libraryState";

const PdfReader = lazy(() =>
  import("../pdf").then((module) => ({ default: module.PdfReader })),
);
const CitationWorkspace = lazy(() =>
  import("../graph/CitationWorkspace").then((module) => ({
    default: module.CitationWorkspace,
  })),
);
const MoleculeWorkspace = lazy(() =>
  import("../molecule").then((module) => ({
    default: module.MoleculeWorkspace,
  })),
);
const ScientificDataWorkspace = lazy(() =>
  import("../scientific/ScientificDataWorkspace").then((module) => ({
    default: module.ScientificDataWorkspace,
  })),
);
const SpectroscopyWorkspace = lazy(() =>
  import("../spectroscopy/SpectroscopyWorkspace").then((module) => ({
    default: module.SpectroscopyWorkspace,
  })),
);
const ReactioWorkspace = lazy(() =>
  import("../chemistry/ReactioWorkspace").then((module) => ({
    default: module.ReactioWorkspace,
  })),
);
const ModelingWorkspace = lazy(() =>
  import("../modeling/ModelingWorkspace").then((module) => ({
    default: module.ModelingWorkspace,
  })),
);
const WavefunctionWorkspace = lazy(() =>
  import("../wavefunction/WavefunctionWorkspace").then((module) => ({
    default: module.WavefunctionWorkspace,
  })),
);
const HplcWorkspace = lazy(() =>
  import("../hplc/HplcWorkspace").then((module) => ({
    default: module.HplcWorkspace,
  })),
);

export interface WorkspaceSlots {
  pdfReader?: (paper: Paper) => React.ReactNode;
  knowledgeGraph?: (papers: readonly Paper[]) => React.ReactNode;
  research?: () => React.ReactNode;
  researchRuns?: () => React.ReactNode;
  skills?: () => React.ReactNode;
  molecule?: () => React.ReactNode;
  analysis?: () => React.ReactNode;
  spectroscopy?: () => React.ReactNode;
  drawing?: () => React.ReactNode;
  modeling?: () => React.ReactNode;
  wavefunction?: () => React.ReactNode;
  projects?: () => React.ReactNode;
  reaction?: () => React.ReactNode;
  hplc?: () => React.ReactNode;
  terminal?: () => React.ReactNode;
}

export interface WorkspaceProps {
  workspace: WorkspaceID;
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  selectedPaper?: Paper;
  desktopAvailable: boolean;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  hplc?: IlluminateAPI["hplc"];
  citations?: IlluminateAPI["citations"];
  preferences?: Preferences;
  projectID?: string;
  requestedBatchID?: string;
  openDocument?: {
    id: string;
    namespace: string;
    projectID: string;
    token: number;
  };
  slots?: WorkspaceSlots;
  generatingConcepts?: boolean;
  conceptGenerationProgress?: string;
  /** Lets the error boundary send the user back to the conversation workspace. */
  onReturnToChat?: () => void;
  onOpenSettings?: () => void;
  onImport: () => void;
  onDropPDFs?: (files: File[]) => void;
  onPageChange: (paperID: string, pageIndex: number, pageCount: number) => void;
  onToggleBookmark: (paperID: string, pageIndex: number) => void;
  onOpenPaper: (paperID: string) => void;
  onGenerateConcepts?: (paperIDs: string[]) => Promise<void>;
  onCancelConceptGeneration?: () => void;
}

export function Workspace({
  workspace,
  papers,
  folders,
  selectedPaper,
  desktopAvailable,
  ai,
  hplc,
  citations,
  preferences,
  projectID,
  requestedBatchID,
  openDocument,
  slots,
  generatingConcepts,
  conceptGenerationProgress,
  onReturnToChat,
  onOpenSettings,
  onImport,
  onDropPDFs,
  onPageChange,
  onToggleBookmark,
  onOpenPaper,
  onGenerateConcepts,
  onCancelConceptGeneration,
}: WorkspaceProps) {
  const paperWorkspace = workspace === "library" || workspace === "favorites";
  const [terminalOpened, setTerminalOpened] = useState(false);
  const [draggingPDFs, setDraggingPDFs] = useState(false);
  useEffect(() => {
    if (workspace === "terminal") setTerminalOpened(true);
  }, [workspace]);
  useEffect(() => {
    setDraggingPDFs(false);
  }, [workspace, selectedPaper?.id]);
  const boundaryKey = [
    workspace,
    projectID ?? "",
    paperWorkspace ? selectedPaper?.id ?? "" : "",
    openDocument?.namespace ?? "",
    openDocument?.id ?? "",
  ].join(":");
  const workspaceAI = useMemo(
    () => scopedAIClient(ai, `${workspace}:${projectID ?? "default-workspace"}`),
    [ai, workspace, projectID],
  );
  const hplcAI = useMemo(() => scopedAIClient(ai, "hplc"), [ai]);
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
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDraggingPDFs(false);
        },
        onDrop: (event: DragEvent<HTMLElement>) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDraggingPDFs(false);
          const files = Array.from(event.dataTransfer.files).filter(
            (file) => file.type === "application/pdf" || /\.pdf$/i.test(file.name),
          );
          if (files.length) onDropPDFs(files);
        },
      }
    : {};

  return (
    <main className="workspace-pane" aria-label={paperWorkspace && selectedPaper
      ? selectedPaper.title || selectedPaper.filename : WORKSPACE_TITLES[workspace]}>
      <div className="workspace-surface">
        <Suspense
          fallback={
            <div className="workspace-empty-state" role="status">
              正在打开工作区…
            </div>
          }
        >
          {(terminalOpened || workspace === "terminal") && (
            <div className="workspace-terminal-host" hidden={workspace !== "terminal"}>
              <WorkspaceErrorBoundary
                resetKey={`terminal:${projectID ?? ""}`}
                title={WORKSPACE_TITLES.terminal}
                onReturnToChat={onReturnToChat}
              >
                {slots?.terminal?.()}
              </WorkspaceErrorBoundary>
            </div>
          )}
          {workspace === "terminal" ? null : (
          <WorkspaceErrorBoundary
            resetKey={boundaryKey}
            title={WORKSPACE_TITLES[workspace]}
            onReturnToChat={workspace === "research" ? undefined : onReturnToChat}
          >
          {workspace === "skills" ? (
            slots?.skills?.()
          ) : workspace === "reaction" ? (
            slots?.reaction?.()
          ) : workspace === "hplc" ? (
            (slots?.hplc?.() ?? (
              <HplcWorkspace
                api={hplc}
                ai={hplcAI}
                preferences={preferences}
                onOpenSettings={onOpenSettings}
                requestedBatchID={
                  requestedBatchID ??
                  (openDocument?.namespace === "hplc" ? openDocument.id : undefined)
                }
                projectID={projectID}
              />
            ))
          ) : workspace === "research-runs" ? (
            slots?.researchRuns?.()
          ) : paperWorkspace ? (
            selectedPaper ? (
              slots?.pdfReader ? (
                slots.pdfReader(selectedPaper)
              ) : desktopAvailable ? (
                <PdfReader
                  paper={selectedPaper}
                  className="workspace-pdf-reader"
                  onPageChange={(pageIndex, pageCount) =>
                    onPageChange(selectedPaper.id, pageIndex, pageCount)
                  }
                  onToggleBookmark={(pageIndex) =>
                    onToggleBookmark(selectedPaper.id, pageIndex)
                  }
                />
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
                    ? { outline: "2px dashed var(--accent, #4f8cff)", outlineOffset: -6 }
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
            )
          ) : workspace === "concepts" ? (
            slots?.knowledgeGraph ? (
              slots.knowledgeGraph(papers)
            ) : (
              <CitationWorkspace
                key={projectID}
                projectID={projectID ?? "default-workspace"}
                api={citations}
                request={openDocument}
                papers={papers}
                folders={folders}
                onOpenPaper={onOpenPaper}
                onGenerateConcepts={
                  desktopAvailable ? onGenerateConcepts : undefined
                }
                generating={generatingConcepts}
                generationProgress={conceptGenerationProgress}
                onCancelGeneration={
                  desktopAvailable ? onCancelConceptGeneration : undefined
                }
              />
            )
          ) : workspace === "research" ? (
            slots?.research?.()
          ) : workspace === "projects" ? (
            slots?.projects?.()
          ) : workspace === "analysis" ? (
            (slots?.analysis?.() ?? (
              <ScientificDataWorkspace
                key={projectID}
                projectID={projectID}
                className="workspace-scientific"
                ai={workspaceAI}
              />
            ))
          ) : workspace === "spectroscopy" ? (
            (slots?.spectroscopy?.() ?? (
              <SpectroscopyWorkspace
                key={projectID}
                projectID={projectID}
                className="workspace-spectroscopy"
                ai={workspaceAI}
              />
            ))
          ) : workspace === "drawing" ? (
            (slots?.drawing?.() ?? (
              <ReactioWorkspace
                key={projectID}
                projectID={projectID}
                className="workspace-drawing"
                request={openDocument}
              />
            ))
          ) : workspace === "modeling" ? (
            (slots?.modeling?.() ?? (
              <ModelingWorkspace
                key={projectID}
                projectID={projectID}
                className="workspace-modeling"
                ai={workspaceAI}
              />
            ))
          ) : workspace === "wavefunction" ? (
            (slots?.wavefunction?.() ?? (
              <WavefunctionWorkspace
                key={projectID}
                projectID={projectID}
                className="workspace-wavefunction"
                ai={workspaceAI}
              />
            ))
          ) : slots?.molecule ? (
            slots.molecule()
          ) : (
            <MoleculeWorkspace
              key={projectID}
              className="workspace-molecule"
              ai={workspaceAI}
              projectID={projectID}
            />
          )}
          </WorkspaceErrorBoundary>
          )}
          <DispatchWorkspaceDocumentRequest request={openDocument} />
        </Suspense>
      </div>
    </main>
  );
}

/** Effects inside the Suspense boundary run after the target lazy workspace has mounted. */
function DispatchWorkspaceDocumentRequest({
  request,
}: {
  request?: WorkspaceProps["openDocument"];
}) {
  useEffect(() => {
    if (request)
      window.dispatchEvent(
        new CustomEvent("illuminate:open-workspace-document", {
          detail: { ...request, routed: true },
        }),
      );
  }, [request?.token]);
  return null;
}
