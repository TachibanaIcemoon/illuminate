import {
  moduleDefinition as previewReaderModuleDefinition,
  PreviewReaderWorkspace,
  type PreviewReaderWorkspaceProps,
} from "../../preview/reader";

export const moduleDefinition = previewReaderModuleDefinition;

export type LiteratureModuleWorkspaceProps = PreviewReaderWorkspaceProps;

export const LiteratureModuleWorkspace = PreviewReaderWorkspace;

export default LiteratureModuleWorkspace;
