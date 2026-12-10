import { skillRegistry } from "../../../core/skills";
import { executeSeparateSkill } from "./executor";
import { separateManifest } from "./manifest";

skillRegistry.register(separateManifest, (action, payload, context) =>
  executeSeparateSkill(action, payload, context),
);

export { separateManifest } from "./manifest";
export {
  executeSeparateSkill,
  loadProjectSeparations,
  persistSeparationToProjectStore,
} from "./executor";
export { SeparateWorkspace, type SeparateWorkspaceProps } from "./SeparateWorkspace";
