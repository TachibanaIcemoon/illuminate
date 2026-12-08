import { lazy, Suspense } from "react";
import type { HplcWorkspaceProps } from "../../../hplc/HplcWorkspace";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { DATA_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyHplcWorkspace = lazy(() =>
  import("../../../hplc/HplcWorkspace").then((mod) => ({
    default: mod.HplcWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  DATA_MODULES.find((item) => item.id === "hplc")!;

export interface HplcModuleWorkspaceProps
  extends WorkspaceModuleChromeProps,
    Omit<HplcWorkspaceProps, "projectID"> {}

export function HplcModuleWorkspace({
  api,
  ai,
  preferences,
  onOpenSettings,
  requestedBatchID,
  ...chrome
}: HplcModuleWorkspaceProps) {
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
            正在打开 HPLC 工作区…
          </div>
        }
      >
        <LazyHplcWorkspace
          api={api}
          ai={ai}
          preferences={preferences}
          onOpenSettings={onOpenSettings}
          requestedBatchID={requestedBatchID}
          projectID={effectiveProjectID}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default HplcModuleWorkspace;
