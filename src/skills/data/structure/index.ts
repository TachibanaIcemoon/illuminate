import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { structureManifest } from "./manifest";

export function registerStructureSkill(
  registry: SkillRegistry = skillRegistry,
) {
  return registry.register(structureManifest);
}

registerStructureSkill();

export { structureManifest };
export default structureManifest;
