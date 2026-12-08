import { lazy, Suspense } from "react";
import type { TerminalAPI } from "../../../../shared/terminal";
import { DEFAULT_PROJECT_ID } from "../../../projects/types";
import type { ActiveTerminalSessionDetail } from "../../../terminal/TerminalWorkspace";
import { TERMINAL_MODULE } from "../../registry";
import {
  useProjectLocalFolder,
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyTerminalWorkspace = lazy(() =>
  import("../../../terminal/TerminalWorkspace").then((mod) => ({
    default: mod.TerminalWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition = TERMINAL_MODULE;

export function getActiveTerminalSessionID(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { __illuminateActiveTerminalID?: string })
    .__illuminateActiveTerminalID;
}

export type { ActiveTerminalSessionDetail };

export interface TerminalConsoleModuleWorkspaceProps
  extends WorkspaceModuleChromeProps {
  api?: TerminalAPI;
  visible: boolean;
}

export function TerminalConsoleModuleWorkspace({
  api,
  visible,
  projectLocalFolder,
  ...chrome
}: TerminalConsoleModuleWorkspaceProps) {
  const effectiveProjectID =
    chrome.projects?.selectedID ?? chrome.projectID ?? DEFAULT_PROJECT_ID;
  const selectedProject =
    (chrome.projects?.selected && !chrome.projects.selected.archivedAt
      ? chrome.projects.selected
      : undefined) ??
    chrome.projects?.projects.find(
      (item) => item.id === effectiveProjectID && !item.archivedAt,
    );
  const resolvedLocalFolder = useProjectLocalFolder(
    effectiveProjectID,
    projectLocalFolder ?? selectedProject?.localFolderPath,
  );

  return (
    <WorkspaceModuleShell
      title={moduleDefinition.title}
      command={moduleDefinition.command}
      icon={moduleDefinition.icon}
      chrome={{
        ...chrome,
        projectLocalFolder: resolvedLocalFolder,
      }}
    >
      <Suspense
        fallback={
          <div className="workspace-empty-state" role="status">
            正在打开终端工作区…
          </div>
        }
      >
        <LazyTerminalWorkspace
          api={api}
          visible={visible}
          projectLocalFolder={resolvedLocalFolder}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default TerminalConsoleModuleWorkspace;
