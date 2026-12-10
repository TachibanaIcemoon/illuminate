import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { dataManifest } from "./manifest";

export function registerDataSkill(registry: SkillRegistry = skillRegistry) {
  return registry.register(dataManifest);
}

registerDataSkill();

export { dataManifest };
export default dataManifest;
