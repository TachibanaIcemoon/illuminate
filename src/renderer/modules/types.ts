import type { IconName } from "../components/Icon";
import type { WorkspaceID } from "../components/libraryState";
import type { ConversationSkillID } from "../research/conversationSkills";

/**
 * Canonical Level-1 navigation categories in the 2-level modular architecture:
 * 1. projects   ("项目")       — dropdown: 默认工作区 + user projects + 创建项目
 * 2. explore    ("探索")       — dropdown: Research, Draw, Model
 * 3. data       ("数据")       — dropdown: Data, Spectrum, Structure, Wavefunction, HPLC
 * 4. literature ("Literature") — dropdown: Search, Full Text, Metrics, Citations, Downloads, Zotero, Settings
 * 5. preview    ("Preview")    — dropdown (adjacent to Literature): PDF 阅读器, 收藏文献, 创建文件夹, user folders, 知识网络 (non-skill)
 * 6. terminal   ("终端")       — direct button: PowerShell / CMD / SSH + AI live terminal skill
 */
export type ModuleCategoryID =
  | "projects"
  | "explore"
  | "data"
  | "literature"
  | "preview"
  | "terminal";

export type ModuleCategoryMode = "dropdown" | "direct";

export type ExploreModuleID = "research" | "draw" | "model";

export type DataModuleID =
  | "data"
  | "spectrum"
  | "structure"
  | "wavefunction"
  | "hplc";

export interface Level1CategoryDefinition {
  readonly id: ModuleCategoryID;
  readonly label: string;
  readonly icon: IconName;
  readonly mode: ModuleCategoryMode;
  readonly description: string;
  readonly workspace?: WorkspaceID;
  readonly command?: `/${ConversationSkillID}`;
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
  readonly skillID?: ConversationSkillID;
  readonly command?: string;
  readonly quickPrompts: readonly string[];
}

export interface SkillModuleDefinition extends ModuleDefinition {
  readonly category: "explore" | "data" | "literature" | "preview" | "terminal";
  readonly label: string;
  readonly badge: string;
  readonly description: string;
  readonly isSkill: true;
  readonly skillID: ConversationSkillID;
  readonly command: `/${ConversationSkillID}`;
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
  readonly skillID?: ConversationSkillID;
  readonly command?: `/${ConversationSkillID}`;
  readonly quickPrompts: readonly string[];
}
