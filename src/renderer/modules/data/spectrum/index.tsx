import { lazy, Suspense } from "react";
import type { SpectrumUnifiedWorkspaceProps } from "../../../../skills/data/spectrum";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { DATA_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazySpectrumUnifiedWorkspace = lazy(() =>
  import("../../../../skills/data/spectrum").then((mod) => ({
    default: mod.SpectrumUnifiedWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  DATA_MODULES.find((item) => item.id === "spectrum")!;

export interface SpectrumModuleWorkspaceProps
  extends WorkspaceModuleChromeProps,
    Omit<SpectrumUnifiedWorkspaceProps, "projectID" | "projectId"> {}

export function SpectrumModuleWorkspace({
  className = "workspace-spectroscopy",
  ai,
  api,
  hplcApi,
  hplc,
  preferences,
  onOpenSettings,
  onOpenReaction,
  requestedBatchID,
  requestedSpectrumID,
  subpage,
  activeSubpage,
  initialSubpage,
  onSubpageChange,
  experimentID,
  experimentId,
  ...chrome
}: SpectrumModuleWorkspaceProps) {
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
            正在打开统一 Spectrum 工作区…
          </div>
        }
      >
        <LazySpectrumUnifiedWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          experimentID={experimentId ?? experimentID}
          className={className}
          ai={ai}
          api={api ?? hplcApi ?? hplc}
          preferences={preferences}
          onOpenSettings={onOpenSettings}
          onOpenReaction={onOpenReaction}
          requestedBatchID={requestedBatchID}
          requestedSpectrumID={requestedSpectrumID}
          subpage={subpage ?? activeSubpage}
          initialSubpage={initialSubpage}
          onSubpageChange={onSubpageChange}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default SpectrumModuleWorkspace;
