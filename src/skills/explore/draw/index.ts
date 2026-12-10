import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { drawManifest } from "./manifest";

export function registerDrawSkill(registry: SkillRegistry = skillRegistry) {
  return registry.register(drawManifest);
}

registerDrawSkill();

export { drawManifest };
export default drawManifest;
