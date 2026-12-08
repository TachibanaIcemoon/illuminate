import { lazy, Suspense } from "react";
import type { ResearchConversation } from "../../../research/types";
import { EXPLORE_MODULES } from "../../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../../types";

const LazyResearchActivityWorkspace = lazy(() =>
  import("../../../research/ResearchActivityWorkspace").then((mod) => ({
    default: mod.ResearchActivityWorkspace,
  })),
);

export const moduleDefinition: SkillModuleDefinition =
  EXPLORE_MODULES.find((item) => item.id === "research")!;

export interface ResearchModuleWorkspaceProps
  extends WorkspaceModuleChromeProps {
  conversations: readonly ResearchConversation[];
  selectedRunID?: string;
  activeRunID?: string;
  canStart: boolean;
  onSelect(id: string): void;
  onStart(): void;
  onReactionProjects(): void;
  onConversation(id: string, projectID: string): void;
  onStop(): void;
}

export function ResearchModuleWorkspace({
  conversations,
  selectedRunID,
  activeRunID,
  canStart,
  onSelect,
  onStart,
  onReactionProjects,
  onConversation,
  onStop,
  ...chrome
}: ResearchModuleWorkspaceProps) {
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
            正在打开 Research 工作区…
          </div>
        }
      >
        <LazyResearchActivityWorkspace
          conversations={conversations}
          selectedRunID={selectedRunID}
          activeRunID={activeRunID}
          canStart={canStart}
          onSelect={onSelect}
          onStart={onStart}
          onReactionProjects={onReactionProjects}
          onConversation={onConversation}
          onStop={onStop}
        />
      </Suspense>
    </WorkspaceModuleShell>
  );
}

export default ResearchModuleWorkspace;
