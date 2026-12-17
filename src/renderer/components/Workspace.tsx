import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import type { PaperLookupNavigateDetail } from "../../shared/literature/pdfEvents";
import type { LiteratureAPI, LiteratureTabID } from "../../shared/literature/types";
import type { Paper, PaperFolder, Preferences } from "../../shared/models";
import type {
  ExperimentSubpageID,
  SpectrumSubpageID,
} from "../../shared/unified-skills/types";
import { scopedAIClient } from "../ai/scopedClient";
import {
  DataAnalysisModuleWorkspace,
  HplcModuleWorkspace,
  SpectrumModuleWorkspace,
  StructureModuleWorkspace,
  WavefunctionModuleWorkspace,
} from "../modules/data";
import {
  DrawModuleWorkspace,
  ModelModuleWorkspace,
} from "../modules/explore";
import { LiteratureHubModuleWorkspace } from "../modules/literature";
import {
  PreviewKnowledgeNetworkWorkspace,
  PreviewReaderWorkspace,
} from "../modules/preview";
import type { WorkspaceModuleChromeProps } from "../modules/shared/WorkspaceProjectBar";
import { TerminalConsoleModuleWorkspace } from "../modules/terminal";
import { WorkspaceErrorBoundary } from "./WorkspaceErrorBoundary";
import { WORKSPACE_TITLES, type WorkspaceID } from "./libraryState";

export interface WorkspaceSlots {
  experiment?: () => ReactNode;
  literature?: () => ReactNode;
  paperLookup?: () => ReactNode;
  pdfReader?: (paper: Paper) => ReactNode;
  knowledgeGraph?: (papers: readonly Paper[]) => ReactNode;
  research?: () => ReactNode;
  researchRuns?: () => ReactNode;
  skills?: () => ReactNode;
  molecule?: () => ReactNode;
  analysis?: () => ReactNode;
  spectroscopy?: () => ReactNode;
  drawing?: () => ReactNode;
  modeling?: () => ReactNode;
  wavefunction?: () => ReactNode;
  projects?: () => ReactNode;
  reaction?: () => ReactNode;
  hplc?: () => ReactNode;
  terminal?: () => ReactNode;
}

export interface WorkspaceProps {
  workspace: WorkspaceID;
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  selectedPaper?: Paper;
  desktopAvailable: boolean;
  pdf?: IlluminateAPI["pdf"];
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  literature?: LiteratureAPI;
  literatureTab?: LiteratureTabID;
  onLiteratureTabChange?: (tab: LiteratureTabID) => void;
  experimentSubpage?: ExperimentSubpageID;
  experimentGuide?: ReactNode;
  onExperimentSubpageChange?: (subpage: ExperimentSubpageID) => void;
  spectrumSubpage?: SpectrumSubpageID;
  onSpectrumSubpageChange?: (subpage: SpectrumSubpageID) => void;
  onNavigateSkillWorkspace?: (workspace: string, subpageId?: string) => void;
  hplc?: IlluminateAPI["hplc"];
  citations?: IlluminateAPI["citations"];
  terminal?: IlluminateAPI["terminal"];
  preferences?: Preferences;
  projectID?: string;
  chrome?: WorkspaceModuleChromeProps;
  literatureHeaderSlot?: ReactNode;
  requestedBatchID?: string;
  openDocument?: {
    id: string;
    namespace: string;
    projectID: string;
    token: number;
  };
  paperLookupNavigation?: PaperLookupNavigateDetail;
  slots?: WorkspaceSlots;
  generatingConcepts?: boolean;
  conceptGenerationProgress?: string;
  /** Lets the error boundary send the user back to the conversation workspace. */
  onReturnToChat?: () => void;
  onOpenSettings?: () => void;
  onOpenReaction?: () => void;
  onImport: () => void;
  onDropPDFs?: (files: File[]) => void;
  onPageChange: (paperID: string, pageIndex: number, pageCount: number) => void;
  onToggleBookmark: (paperID: string, pageIndex: number) => void;
  onSaveNotes?: (paperID: string, notes: string) => void;
  onOpenPaper: (paperID: string) => void;
  onSelectPaper?: (paperID: string) => void;
  onOpenInPreview?: (paperID: string, folderID?: string) => void;
  onOpenInLiterature?: (doiOrTitle: string) => void;
  onGenerateConcepts?: (paperIDs: string[]) => Promise<void>;
  onCancelConceptGeneration?: () => void;
}

export function Workspace({
  workspace,
  papers,
  folders,
  selectedPaper,
  desktopAvailable,
  pdf,
  ai,
  literature,
  literatureTab,
  onLiteratureTabChange,
  experimentSubpage,
  experimentGuide,
  onExperimentSubpageChange,
  spectrumSubpage,
  onSpectrumSubpageChange,
  onNavigateSkillWorkspace,
  hplc,
  citations,
  terminal,
  preferences,
  projectID,
  chrome,
  literatureHeaderSlot,
  requestedBatchID,
  openDocument,
  paperLookupNavigation,
  slots,
  generatingConcepts,
  conceptGenerationProgress,
  onReturnToChat,
  onOpenSettings,
  onOpenReaction,
  onImport,
  onDropPDFs,
  onPageChange,
  onToggleBookmark,
  onSaveNotes,
  onOpenPaper,
  onSelectPaper,
  onOpenInPreview,
  onOpenInLiterature,
  onGenerateConcepts,
  onCancelConceptGeneration,
}: WorkspaceProps) {
  const paperWorkspace = workspace === "library" || workspace === "favorites";
  const [terminalOpened, setTerminalOpened] = useState(false);

  useEffect(() => {
    if (workspace === "terminal") setTerminalOpened(true);
  }, [workspace]);

  const effectiveProjectID =
    chrome?.projects?.selectedID ?? chrome?.projectID ?? projectID;

  const mergedChrome = useMemo<WorkspaceModuleChromeProps>(
    () => ({
      ...chrome,
      projectID: effectiveProjectID,
    }),
    [chrome, effectiveProjectID],
  );

  const boundaryKey = [
    workspace,
    effectiveProjectID ?? "",
    paperWorkspace ? selectedPaper?.id ?? "" : "",
    openDocument?.namespace ?? "",
    openDocument?.id ?? "",
  ].join(":");

  const workspaceAI = useMemo(
    () =>
      scopedAIClient(
        ai,
        `${workspace}:${effectiveProjectID ?? "default-workspace"}`,
      ),
    [ai, workspace, effectiveProjectID],
  );
  const hplcAI = useMemo(() => scopedAIClient(ai, "hplc"), [ai]);

  return (
    <main
      className="workspace-pane"
      aria-label={
        paperWorkspace && selectedPaper
          ? selectedPaper.title || selectedPaper.filename
          : WORKSPACE_TITLES[workspace]
      }
    >
      <div className="workspace-surface">
        <Suspense
          fallback={
            <div className="workspace-empty-state" role="status">
              正在打开工作区…
            </div>
          }
        >
          {(terminalOpened || workspace === "terminal") && (
            <div
              className="workspace-terminal-host"
              hidden={workspace !== "terminal"}
            >
              <WorkspaceErrorBoundary
                resetKey={`terminal:${effectiveProjectID ?? ""}`}
                title={WORKSPACE_TITLES.terminal}
                onReturnToChat={onReturnToChat}
              >
                {slots?.terminal ? (
                  slots.terminal()
                ) : (
                  <TerminalConsoleModuleWorkspace
                    api={terminal}
                    visible={workspace === "terminal"}
                    {...mergedChrome}
                  />
                )}
              </WorkspaceErrorBoundary>
            </div>
          )}
          {workspace === "terminal" ? null : (
            <WorkspaceErrorBoundary
              resetKey={boundaryKey}
              title={WORKSPACE_TITLES[workspace]}
              onReturnToChat={
                workspace === "research" ? undefined : onReturnToChat
              }
            >
              {workspace === "experiment" ? (
                slots?.experiment ? (
                  slots.experiment()
                ) : (
                  <LazyExperimentWorkspace
                    subpage={experimentSubpage}
                    guide={experimentGuide}
                    requestedOutput={openDocument?.projectID===effectiveProjectID ? openDocument : undefined}
                    onSubpageChange={onExperimentSubpageChange}
                    ai={workspaceAI}
                    onNavigateWorkspace={onNavigateSkillWorkspace}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "skills" ? (
                slots?.skills?.()
              ) : workspace === "reaction" ? (
                slots?.reaction ? (
                  slots.reaction()
                ) : (
                  <LazyExperimentWorkspace
                    initialSubpage="history"
                    ai={workspaceAI}
                    onNavigateWorkspace={onNavigateSkillWorkspace}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "hplc" ? (
                slots?.hplc ? (
                  slots.hplc()
                ) : (
                  <HplcModuleWorkspace
                    api={hplc}
                    ai={hplcAI}
                    preferences={preferences}
                    onOpenSettings={onOpenSettings}
                    onOpenReaction={onOpenReaction}
                    requestedBatchID={
                      requestedBatchID ??
                      (openDocument?.namespace === "hplc"
                        ? openDocument.id
                        : undefined)
                    }
                    {...mergedChrome}
                  />
                )
              ) : workspace === "research-runs" ? (
                slots?.researchRuns ? (
                  slots.researchRuns()
                ) : (
                  <LazyExperimentWorkspace
                    initialSubpage="workflow"
                    ai={workspaceAI}
                    onNavigateWorkspace={onNavigateSkillWorkspace}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "literature" ? (
                slots?.literature ? (
                  slots.literature()
                ) : (
                  <LiteratureHubModuleWorkspace
                    api={literature}
                    ai={workspaceAI}
                    papers={papers}
                    folders={folders}
                    preferences={preferences}
                    activeTab={literatureTab}
                    onTabChange={onLiteratureTabChange}
                    onOpenInPreview={
                      onOpenInPreview ?? ((paperID) => onOpenPaper(paperID))
                    }
                    onOpenAppSettings={onOpenSettings}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "paper-lookup" ? (
                slots?.paperLookup ? (
                  slots.paperLookup()
                ) : (
                  <LazyPaperLookupWorkspace
                    papers={papers}
                    folders={folders}
                    selectedPaper={selectedPaper}
                    desktopAvailable={desktopAvailable}
                    pdf={pdf}
                    literature={literature}
                    ai={workspaceAI}
                    preferences={preferences}
                    navigationRequest={paperLookupNavigation}
                    onNavigateWorkspace={onNavigateSkillWorkspace}
                    onOpenSettings={onOpenSettings}
                    onSaveNotes={onSaveNotes}
                    onOpenPaper={onOpenPaper}
                    onOpenInLiterature={onOpenInLiterature}
                    onImport={onImport}
                    {...mergedChrome}
                  />
                )
              ) : paperWorkspace ? (
                <PreviewReaderWorkspace
                  papers={papers}
                  selectedPaper={selectedPaper}
                  desktopAvailable={desktopAvailable}
                  headerSlot={literatureHeaderSlot}
                  renderPdfReader={slots?.pdfReader}
                  onImport={onImport}
                  onDropPDFs={onDropPDFs}
                  onPageChange={onPageChange}
                  onToggleBookmark={onToggleBookmark}
                  onSelectPaper={onSelectPaper ?? onOpenPaper}
                  onOpenInLiterature={onOpenInLiterature}
                  onRevealSupplementPath={
                    literature?.revealFile
                      ? (filePath) => {
                          void literature.revealFile(filePath);
                        }
                      : undefined
                  }
                  {...mergedChrome}
                  hideProjectBar={
                    Boolean(literatureHeaderSlot) ||
                    mergedChrome.hideProjectBar
                  }
                />
              ) : workspace === "concepts" ? (
                slots?.knowledgeGraph ? (
                  slots.knowledgeGraph(papers)
                ) : (
                  <PreviewKnowledgeNetworkWorkspace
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
                    {...mergedChrome}
                  />
                )
              ) : workspace === "research" ? (
                slots?.research?.()
              ) : workspace === "projects" ? (
                slots?.projects?.()
              ) : workspace === "analysis" ? (
                slots?.analysis ? (
                  slots.analysis()
                ) : (
                  <DataAnalysisModuleWorkspace
                    className="workspace-scientific"
                    ai={workspaceAI}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "spectroscopy" ? (
                slots?.spectroscopy ? (
                  slots.spectroscopy()
                ) : (
                  <SpectrumModuleWorkspace
                    className="workspace-spectroscopy"
                    requestedSpectrumID={openDocument?.namespace==="spectroscopy" ? openDocument.id : undefined}
                    ai={workspaceAI}
                    hplc={hplc}
                    preferences={preferences}
                    onOpenSettings={onOpenSettings}
                    onOpenReaction={onOpenReaction}
                    requestedBatchID={
                      requestedBatchID ??
                      (openDocument?.namespace === "hplc"
                        ? openDocument.id
                        : undefined)
                    }
                    subpage={spectrumSubpage}
                    onSubpageChange={onSpectrumSubpageChange}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "drawing" ? (
                slots?.drawing ? (
                  slots.drawing()
                ) : (
                  <DrawModuleWorkspace
                    className="workspace-drawing"
                    request={openDocument}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "modeling" ? (
                slots?.modeling ? (
                  slots.modeling()
                ) : (
                  <ModelModuleWorkspace
                    className="workspace-modeling"
                    documentRequest={openDocument?.namespace==="modeling"?openDocument:undefined}
                    ai={workspaceAI}
                    {...mergedChrome}
                  />
                )
              ) : workspace === "wavefunction" ? (
                slots?.wavefunction ? (
                  slots.wavefunction()
                ) : (
                  <WavefunctionModuleWorkspace
                    className="workspace-wavefunction"
                    ai={workspaceAI}
                    {...mergedChrome}
                  />
                )
              ) : slots?.molecule ? (
                slots.molecule()
              ) : (
                <StructureModuleWorkspace
                  className="workspace-molecule"
                  documentRequest={openDocument?.namespace === "molecules" ? openDocument : undefined}
                  ai={workspaceAI}
                  {...mergedChrome}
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

const LazyExperimentWorkspace = lazy(() =>
  import("../../skills/explore/experiment").then((mod) => ({
    default: mod.ExperimentWorkspace,
  })),
);

const LazyPaperLookupWorkspace = lazy(() =>
  import("../lookup/PaperLookupWorkspace").then((mod) => ({
    default: mod.PaperLookupWorkspace,
  })),
);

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
