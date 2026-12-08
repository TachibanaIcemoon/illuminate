import {
  moduleDefinition as dataAnalysisModuleDefinition,
  DataAnalysisModuleWorkspace,
  type DataAnalysisModuleWorkspaceProps,
} from "./data-analysis";
import {
  moduleDefinition as spectrumModuleDefinition,
  SpectrumModuleWorkspace,
  type SpectrumModuleWorkspaceProps,
} from "./spectrum";
import {
  moduleDefinition as structureModuleDefinition,
  StructureModuleWorkspace,
  type StructureModuleWorkspaceProps,
} from "./structure";
import {
  moduleDefinition as wavefunctionModuleDefinition,
  WavefunctionModuleWorkspace,
  type WavefunctionModuleWorkspaceProps,
} from "./wavefunction";
import {
  moduleDefinition as hplcModuleDefinition,
  HplcModuleWorkspace,
  type HplcModuleWorkspaceProps,
} from "./hplc";

export const dataModuleDefinitions = [
  dataAnalysisModuleDefinition,
  spectrumModuleDefinition,
  structureModuleDefinition,
  wavefunctionModuleDefinition,
  hplcModuleDefinition,
] as const;

export {
  dataAnalysisModuleDefinition,
  DataAnalysisModuleWorkspace,
  type DataAnalysisModuleWorkspaceProps,
  spectrumModuleDefinition,
  SpectrumModuleWorkspace,
  type SpectrumModuleWorkspaceProps,
  structureModuleDefinition,
  StructureModuleWorkspace,
  type StructureModuleWorkspaceProps,
  wavefunctionModuleDefinition,
  WavefunctionModuleWorkspace,
  type WavefunctionModuleWorkspaceProps,
  hplcModuleDefinition,
  HplcModuleWorkspace,
  type HplcModuleWorkspaceProps,
};
