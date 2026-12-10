import type { PaperFolder } from "../../../../shared/models";
import {
  ProjectEditorDialog,
  type ProjectEditorRequest,
} from "../../../projects/ProjectsWorkspace";
import type { WorkspaceProject } from "../../../projects/types";
import type { ProjectController } from "../../../projects/useProjects";

export interface CreateProjectDialogProps {
  controller: ProjectController;
  folders?: readonly PaperFolder[];
  request?: ProjectEditorRequest;
  onCreated?: (project: WorkspaceProject) => void;
  onClose: () => void;
}

export function CreateProjectDialog({
  controller,
  folders = [],
  request = { kind: "create" },
  onCreated,
  onClose,
}: CreateProjectDialogProps) {
  return (
    <ProjectEditorDialog
      request={request}
      controller={controller}
      folders={folders}
      onCreated={onCreated}
      onClose={onClose}
    />
  );
}

export { ProjectEditorDialog, type ProjectEditorRequest };
export default CreateProjectDialog;
