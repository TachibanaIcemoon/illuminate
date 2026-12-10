import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { modelManifest } from "./manifest";

export function registerModelSkill(registry: SkillRegistry = skillRegistry) {
  return registry.register(modelManifest);
}

registerModelSkill();

export { modelManifest };
export default modelManifest;
