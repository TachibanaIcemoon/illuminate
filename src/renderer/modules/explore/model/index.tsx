import { lazy, Suspense } from "react";
import type { IlluminateAPI } from "../../../../shared/ipc";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { EXPLORE_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyModelingWorkspace = lazy(() =>
  import("../../../modeling/ModelingWorkspace").then((mod) => ({
    default: mod.ModelingWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  EXPLORE_MODULES.find((item) => item.id === "model")!;

export interface ModelModuleWorkspaceProps extends WorkspaceModuleChromeProps {
  className?: string;
  documentRequest?: {id:string;projectID:string;token:number};
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
}

export function ModelModuleWorkspace({
  className = "workspace-modeling",
  documentRequest,
  ai,
  ...chrome
}: ModelModuleWorkspaceProps) {
  const effectiveProjectID =
    chrome.projects?.selectedID ?? chrome.projectID ?? DEFAULT_PROJECT_ID;

  return (
    <WorkspaceModuleShell
      title={moduleDefinition.title}
      command={moduleDefinition.command}
      icon={moduleDefinition.icon}
      categoryLabel="探索"
      chrome={chrome}
    >
      <Suspense
        fallback={
          <div className="workspace-empty-state" role="status">
            正在打开 Model 工作区…
          </div>
        }
      >
        <LazyModelingWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          documentRequest={documentRequest}
          className={className}
          ai={ai}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default ModelModuleWorkspace;
