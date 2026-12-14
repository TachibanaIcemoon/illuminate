import { lazy, Suspense } from "react";
import type { MoleculeWorkspaceProps } from "../../../molecule";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { DATA_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyMoleculeWorkspace = lazy(() =>
  import("../../../molecule").then((mod) => ({
    default: mod.MoleculeWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  DATA_MODULES.find((item) => item.id === "structure")!;

export interface StructureModuleWorkspaceProps
  extends WorkspaceModuleChromeProps,
    Omit<MoleculeWorkspaceProps, "projectID"> {}

export function StructureModuleWorkspace({
  className = "workspace-molecule",
  documentRequest,
  initialDataset,
  onDatasetChange,
  projectStore,
  ai,
  ...chrome
}: StructureModuleWorkspaceProps) {
  const effectiveProjectID =
    chrome.projects?.selectedID ?? chrome.projectID ?? DEFAULT_PROJECT_ID;

  return (
    <WorkspaceModuleShell
      title={moduleDefinition.title}
      command={moduleDefinition.command}
      icon={moduleDefinition.icon}
      categoryLabel="数据"
      chrome={chrome}
    >
      <Suspense
        fallback={
          <div className="workspace-empty-state" role="status">
            正在打开 Structure 工作区…
          </div>
        }
      >
        <LazyMoleculeWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          documentRequest={documentRequest}
          className={className}
          initialDataset={initialDataset}
          onDatasetChange={onDatasetChange}
          projectStore={projectStore}
          ai={ai}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default StructureModuleWorkspace;
