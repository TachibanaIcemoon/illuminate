import {
  moduleDefinition as researchModuleDefinition,
  ResearchModuleWorkspace,
  type ResearchModuleWorkspaceProps,
} from "./research";
import {
  moduleDefinition as literatureModuleDefinition,
  LiteratureModuleWorkspace,
  type LiteratureModuleWorkspaceProps,
} from "./literature";
import {
  moduleDefinition as drawModuleDefinition,
  DrawModuleWorkspace,
  type DrawModuleWorkspaceProps,
} from "./draw";
import {
  moduleDefinition as modelModuleDefinition,
  ModelModuleWorkspace,
  type ModelModuleWorkspaceProps,
} from "./model";

export const exploreModuleDefinitions = [
  researchModuleDefinition,
  literatureModuleDefinition,
  drawModuleDefinition,
  modelModuleDefinition,
] as const;

export {
  researchModuleDefinition,
  ResearchModuleWorkspace,
  type ResearchModuleWorkspaceProps,
  literatureModuleDefinition,
  LiteratureModuleWorkspace,
  type LiteratureModuleWorkspaceProps,
  drawModuleDefinition,
  DrawModuleWorkspace,
  type DrawModuleWorkspaceProps,
  modelModuleDefinition,
  ModelModuleWorkspace,
  type ModelModuleWorkspaceProps,
};
