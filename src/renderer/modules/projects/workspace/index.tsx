import { useEffect } from "react";
import { moduleMetaForWorkspace } from "../../registry";
import type { ModuleDefinition } from "../../types";
import {
  ProjectsWorkspace,
  type ProjectsWorkspaceProps,
} from "../../../projects/ProjectsWorkspace";

const projectMeta = moduleMetaForWorkspace("projects");

export const moduleDefinition: ModuleDefinition = {
  id: "project-workspace",
  category: "projects",
  title: "项目工作区",
  label: projectMeta.label,
  badge: projectMeta.badge,
  description: projectMeta.description,
  workspace: "projects",
  icon: "folder",
  isSkill: true,
  skillID: "project",
  command: "/project",
  quickPrompts: projectMeta.quickPrompts,
};

export interface ProjectWorkspaceModuleProps extends ProjectsWorkspaceProps {
  /** Optional target project ID to focus when opening a specific project from Level-1 项目 dropdown. */
  projectID?: string;
}

export function ProjectWorkspaceModule({
  projectID,
  controller,
  showAll = false,
  ...rest
}: ProjectWorkspaceModuleProps) {
  useEffect(() => {
    if (projectID && projectID !== controller.selectedID) {
      controller.select(projectID);
    }
  }, [projectID, controller.selectedID, controller.select]);

  return (
    <ProjectsWorkspace
      controller={controller}
      showAll={showAll}
      {...rest}
    />
  );
}

export { ProjectsWorkspace, type ProjectsWorkspaceProps };
export default ProjectWorkspaceModule;
