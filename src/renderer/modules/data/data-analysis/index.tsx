import { lazy, Suspense } from "react";
import type { IlluminateAPI } from "../../../../shared/ipc";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { DATA_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyScientificDataWorkspace = lazy(() =>
  import("../../../scientific/ScientificDataWorkspace").then((mod) => ({
    default: mod.ScientificDataWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  DATA_MODULES.find((item) => item.id === "data")!;

export interface DataAnalysisModuleWorkspaceProps
  extends WorkspaceModuleChromeProps {
  className?: string;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
}

export function DataAnalysisModuleWorkspace({
  className = "workspace-scientific",
  ai,
  ...chrome
}: DataAnalysisModuleWorkspaceProps) {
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
            正在打开 Data 工作区…
          </div>
        }
      >
        <LazyScientificDataWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          className={className}
          ai={ai}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default DataAnalysisModuleWorkspace;
