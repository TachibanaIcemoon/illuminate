import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { executeSpectrumSkill, type SpectrumSkillAction } from "./executor";
import { spectrumManifest } from "./manifest";
import {
  SpectrumUnifiedWorkspace,
  type SpectrumUnifiedWorkspaceProps,
} from "./SpectrumUnifiedWorkspace";

export function registerSpectrumSkill(registry: SkillRegistry = skillRegistry) {
  return registry.register(spectrumManifest, executeSpectrumSkill);
}

registerSpectrumSkill();

export {
  SpectrumUnifiedWorkspace,
  executeSpectrumSkill,
  spectrumManifest,
  type SpectrumSkillAction,
  type SpectrumUnifiedWorkspaceProps,
};

export default SpectrumUnifiedWorkspace;
