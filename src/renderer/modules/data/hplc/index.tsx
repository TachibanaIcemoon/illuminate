import { lazy, Suspense } from "react";
import type { HplcWorkspaceProps } from "../../../hplc/HplcWorkspace";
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

/**
 * @deprecated Standalone HPLC module has been merged into Unified `Spectrum` (`hplc-analysis` subpage).
 * Retained as a thin backward-compatible redirect shim pointing to `Spectrum`.
 */
export const moduleDefinition: SkillModuleDefinition =
  DATA_MODULES.find((item) => item.id === "spectrum")!;

/**
 * @deprecated Use `SpectrumModuleWorkspaceProps` (`initialSubpage="hplc-analysis"`).
 */
export interface HplcModuleWorkspaceProps
  extends WorkspaceModuleChromeProps,
    Omit<HplcWorkspaceProps, "projectID"> {
  onOpenReaction?: () => void;
}

/**
 * @deprecated Thin redirect shim rendering Unified `Spectrum` opened directly at `hplc-analysis`.
 */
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
            正在跳转至统一 Spectrum (HPLC 定量)…
          </div>
        }
      >
        <LazySpectrumUnifiedWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          initialSubpage="hplc-analysis"
          api={api}
          ai={ai}
          preferences={preferences}
          onOpenSettings={onOpenSettings}
          onOpenReaction={onOpenReaction}
          requestedBatchID={requestedBatchID}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default HplcModuleWorkspace;
