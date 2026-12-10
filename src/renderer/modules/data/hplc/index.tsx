import { lazy, Suspense } from "react";
import { Icon } from "../../../components/Icon";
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
    Omit<HplcWorkspaceProps, "projectID"> {
  onOpenReaction?: () => void;
}

export function HplcModuleWorkspace({
  api,
  ai,
  preferences,
  onOpenSettings,
  requestedBatchID,
  onOpenReaction,
  ...chrome
}: HplcModuleWorkspaceProps) {
  const effectiveProjectID =
    chrome.projects?.selectedID ?? chrome.projectID ?? DEFAULT_PROJECT_ID;

  const composedChrome: WorkspaceModuleChromeProps = {
    ...chrome,
    projectBarActions:
      onOpenReaction || chrome.projectBarActions ? (
        <>
          {onOpenReaction && (
            <button
              type="button"
              className="workspace-project-bar-btn"
              onClick={onOpenReaction}
            >
              <Icon name="flask" size={13} />
              反应贝叶斯优化 (/reaction)
            </button>
          )}
          {chrome.projectBarActions}
        </>
      ) : undefined,
  };

  return (
    <WorkspaceModuleShell
      title={moduleDefinition.title}
      command={moduleDefinition.command}
      icon={moduleDefinition.icon}
      categoryLabel="数据"
      chrome={composedChrome}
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
