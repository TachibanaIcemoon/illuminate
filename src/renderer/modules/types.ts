import type { IconName } from "../components/Icon";
import type { WorkspaceID } from "../components/libraryState";
import type { ConversationSkillID } from "../research/conversationSkills";

/**
 * Canonical Level-1 navigation categories in the 3-level Registry-driven architecture:
 * 1. projects ("项目") — collapsible group: 默认工作区 + user projects + 创建项目
 * 2. explore  ("探索") — collapsible group: Experiment, Literature, Draw, Model
 * 3. data     ("数据") — collapsible group: Preview, Data, Spectrum (includes HPLC), Structure, Wavefunction
 * 4. terminal ("终端") — direct utility at bottom: PowerShell / CMD / SSH + AI live terminal skill
 *
 * Legacy `"literature"` and `"preview"` union members remain accepted on `ModuleCategoryID`
 * so existing sub-module definitions compile cleanly without churn.
 */
export type Level1CategoryID = "projects" | "explore" | "data" | "terminal";

export type ModuleCategoryID = Level1CategoryID | "literature" | "preview";

export type ModuleCategoryMode = "dropdown" | "direct";

export type ExploreModuleID = "experiment" | "literature" | "draw" | "model";

export type DataModuleID =
  | "preview"
  | "calculator"
  | "data"
  | "spectrum"
  | "structure"
  | "wavefunction";

export type UnifiedSkillCommandID =
  | ConversationSkillID
  | "experiment"
  | "design"
  | "separate"
  | "optimization";

export interface Level1CategoryDefinition {
  readonly id: Level1CategoryID;
  readonly label: string;
  readonly icon: IconName;
  readonly mode: ModuleCategoryMode;
  readonly description: string;
  readonly workspace?: WorkspaceID;
  readonly command?: `/${UnifiedSkillCommandID}`;
}

export interface ModuleDefinition {
  readonly id: string;
  readonly category: ModuleCategoryID;
  readonly title: string;
  readonly label?: string;
  readonly badge?: string;
  readonly description?: string;
  readonly workspace: WorkspaceID;
  readonly icon: IconName;
  readonly isSkill?: boolean;
  readonly skillID?: UnifiedSkillCommandID;
  readonly command?: string;
  readonly quickPrompts: readonly string[];
}

export interface SkillModuleDefinition extends ModuleDefinition {
  readonly category: "explore" | "data" | "literature" | "preview" | "terminal";
  readonly label: string;
  readonly badge: string;
  readonly description: string;
  readonly isSkill: true;
  readonly skillID: UnifiedSkillCommandID;
  readonly command: `/${UnifiedSkillCommandID}`;
}

export interface NonSkillModuleDefinition extends ModuleDefinition {
  readonly label: string;
  readonly badge: string;
  readonly description: string;
  readonly isSkill: false;
  readonly skillID?: undefined;
  readonly command: undefined;
}

export interface WorkspaceModuleMeta {
  readonly id: string;
  readonly category?: ModuleCategoryID;
  readonly categoryLabel?: string;
  readonly title: string;
  readonly label: string;
  readonly badge: string;
  readonly description: string;
  readonly workspace: WorkspaceID;
  readonly icon: IconName;
  readonly isSkill: boolean;
  readonly skillID?: UnifiedSkillCommandID;
  readonly command?: `/${UnifiedSkillCommandID}`;
  readonly quickPrompts: readonly string[];
}
