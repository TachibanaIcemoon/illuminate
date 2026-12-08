import { lazy, Suspense } from "react";
import type { IlluminateAPI } from "../../../../shared/ipc";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import { DATA_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazySpectroscopyWorkspace = lazy(() =>
  import("../../../spectroscopy/SpectroscopyWorkspace").then((mod) => ({
    default: mod.SpectroscopyWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  DATA_MODULES.find((item) => item.id === "spectrum")!;

export interface SpectrumModuleWorkspaceProps
  extends WorkspaceModuleChromeProps {
  className?: string;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
}

export function SpectrumModuleWorkspace({
  className = "workspace-spectroscopy",
  ai,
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
            正在打开 Spectrum 工作区…
          </div>
        }
      >
        <LazySpectroscopyWorkspace
          key={effectiveProjectID}
          projectID={effectiveProjectID}
          className={className}
          ai={ai}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default SpectrumModuleWorkspace;
