import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { wavefunctionManifest } from "./manifest";

export function registerWavefunctionSkill(
  registry: SkillRegistry = skillRegistry,
) {
  return registry.register(wavefunctionManifest);
}

registerWavefunctionSkill();

export { wavefunctionManifest };
export default wavefunctionManifest;
