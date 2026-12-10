import { lazy, Suspense } from "react";
import type { CitationWorkspaceProps } from "../../../graph/CitationWorkspace";
import {
  KnowledgeWorkspace,
  analyzeSelectedPaperConcepts,
  type KnowledgeWorkspaceProps,
  type MultiPaperConceptAnalysis,
} from "../../../components/KnowledgeWorkspace";
import {
  DEFAULT_PROJECT_ID,
  KNOWLEDGE_NETWORK_SELECT_EVENT,
  consumeKnowledgeNetworkSelection,
  requestKnowledgeNetworkSelection,
  type KnowledgeNetworkSelectionRequest,
} from "../../../projects/types";
import { PREVIEW_KNOWLEDGE_ITEM } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { NonSkillModuleDefinition } from "../../types";

const LazyCitationWorkspace = lazy(() =>
  import("../../../graph/CitationWorkspace").then((mod) => ({
    default: mod.CitationWorkspace,
  })),
);

export const moduleDefinition: NonSkillModuleDefinition =
  PREVIEW_KNOWLEDGE_ITEM;

export interface PreviewKnowledgeNetworkWorkspaceProps
  extends Omit<CitationWorkspaceProps, "projectID">,
    WorkspaceModuleChromeProps {
  projectID?: string;
}

export type KnowledgeNetworkModuleWorkspaceProps =
  PreviewKnowledgeNetworkWorkspaceProps;

export function PreviewKnowledgeNetworkWorkspace({
  papers,
  folders,
  api,
  request,
  initialTab,
  initialSelectedPaperIDs,
  initialFolderID,
  selectedPaperIDs,
  onSelectedPaperIDsChange,
  onOpenPaper,
  onGenerateConcepts,
  generating,
  generationProgress,
  onCancelGeneration,
  ...chrome
}: PreviewKnowledgeNetworkWorkspaceProps) {
  const effectiveProjectID =
    chrome.projects?.selectedID ?? chrome.projectID ?? DEFAULT_PROJECT_ID;

  return (
    <WorkspaceModuleShell
      title={moduleDefinition.title}
      command={undefined}
      icon={moduleDefinition.icon}
      categoryLabel="Preview"
      chrome={chrome}
    >
      <Suspense
        fallback={
          <div className="workspace-empty-state" role="status">
            正在打开知识网络工作区…
          </div>
        }
      >
        <LazyCitationWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          api={api}
          request={request}
          initialTab={initialTab}
          initialSelectedPaperIDs={initialSelectedPaperIDs}
          initialFolderID={initialFolderID}
          selectedPaperIDs={selectedPaperIDs}
          onSelectedPaperIDsChange={onSelectedPaperIDsChange}
          papers={papers}
          folders={folders}
          onOpenPaper={onOpenPaper}
          onGenerateConcepts={onGenerateConcepts}
          generating={generating}
          generationProgress={generationProgress}
          onCancelGeneration={onCancelGeneration}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export const KnowledgeNetworkModuleWorkspace = PreviewKnowledgeNetworkWorkspace;

export {
  KnowledgeWorkspace,
  analyzeSelectedPaperConcepts,
  requestKnowledgeNetworkSelection,
  consumeKnowledgeNetworkSelection,
  KNOWLEDGE_NETWORK_SELECT_EVENT,
  type CitationWorkspaceProps,
  type KnowledgeWorkspaceProps,
  type MultiPaperConceptAnalysis,
  type KnowledgeNetworkSelectionRequest,
};

export default PreviewKnowledgeNetworkWorkspace;
