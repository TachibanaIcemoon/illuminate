import { lazy, Suspense } from "react";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { EXPLORE_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyReactioWorkspace = lazy(() =>
  import("../../../chemistry/ReactioWorkspace").then((mod) => ({
    default: mod.ReactioWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  EXPLORE_MODULES.find((item) => item.id === "draw")!;

export interface DrawModuleWorkspaceProps extends WorkspaceModuleChromeProps {
  className?: string;
  request?: {
    id: string;
    namespace: string;
    projectID: string;
    token: number;
  };
}

export function DrawModuleWorkspace({
  className = "workspace-drawing",
  request,
  ...chrome
}: DrawModuleWorkspaceProps) {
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
            正在打开 Draw 工作区…
          </div>
        }
      >
        <LazyReactioWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          className={className}
          request={request}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default DrawModuleWorkspace;
