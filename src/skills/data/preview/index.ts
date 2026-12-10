import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { previewManifest } from "./manifest";

export function registerPreviewSkill(registry: SkillRegistry = skillRegistry) {
  return registry.register(previewManifest);
}

registerPreviewSkill();

export { previewManifest };
export default previewManifest;
