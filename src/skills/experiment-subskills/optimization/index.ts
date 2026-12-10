import { SkillRegistry, skillRegistry } from "../../../core/skills/registry/SkillRegistry";
import { executeOptimizationSkill } from "./executor";
import { optimizationManifest } from "./manifest";

export { optimizationManifest } from "./manifest";
export {
  executeOptimizationSkill,
  loadProjectOptimizationContext,
  persistCampaignToProjectStore,
  probeAvailableOptimizationEngines,
  runCampaignViaPreferredRuntime,
} from "./executor";
export {
  OptimizationWorkspace,
  type OptimizationWorkspaceProps,
} from "./OptimizationWorkspace";

export function registerOptimizationSkill(
  registry: SkillRegistry = skillRegistry,
): void {
  registry.register(optimizationManifest, (action, payload, context) =>
    executeOptimizationSkill(action, payload, context),
  );
}

// Self-register upgraded v2.0.0 manifest & structured executor onto the singleton registry
registerOptimizationSkill(skillRegistry);
