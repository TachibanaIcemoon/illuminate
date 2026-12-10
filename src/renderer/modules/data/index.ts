import {
  moduleDefinition as dataAnalysisModuleDefinition,
  DataAnalysisModuleWorkspace,
  type DataAnalysisModuleWorkspaceProps,
} from "./data-analysis";
import {
  moduleDefinition as hplcModuleDefinition,
  HplcModuleWorkspace,
  type HplcModuleWorkspaceProps,
} from "./hplc";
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

/**
 * Canonical Data workspace module definitions (standalone HPLC merged into `spectrumModuleDefinition`).
 */
export const dataModuleDefinitions = [
  dataAnalysisModuleDefinition,
  spectrumModuleDefinition,
  structureModuleDefinition,
  wavefunctionModuleDefinition,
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
  /** @deprecated Redirect shim to `SpectrumModuleWorkspace` (`initialSubpage="hplc-analysis"`). */
  hplcModuleDefinition,
  /** @deprecated Redirect shim to `SpectrumModuleWorkspace` (`initialSubpage="hplc-analysis"`). */
  HplcModuleWorkspace,
  type HplcModuleWorkspaceProps,
};
