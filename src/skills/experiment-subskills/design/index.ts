import { skillRegistry } from "../../../core/skills";
import { executeDesignSkill } from "./executor";
import { designManifest } from "./manifest";

skillRegistry.register(designManifest, (action, payload, context) =>
  executeDesignSkill(action, payload, context),
);

export { designManifest } from "./manifest";
export {
  executeDesignSkill,
  loadProjectDesigns,
  persistDesignToProjectStore,
} from "./executor";
export { DesignWorkspace, type DesignWorkspaceProps } from "./DesignWorkspace";
