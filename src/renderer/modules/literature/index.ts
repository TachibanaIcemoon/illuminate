import { createElement, lazy, Suspense } from "react";
import type { IlluminateAPI } from "../../../shared/ipc";
import type {
  LiteratureAPI,
  LiteratureTabID,
} from "../../../shared/literature/types";
import type { Paper, PaperFolder, Preferences } from "../../../shared/models";
import {
  foldersModuleDefinition,
  PreviewFolderHeader as LiteratureFolderHeader,
  PreviewFoldersManager as LiteratureFoldersManager,
  ensureLiteratureFolderStyles,
  linkedProjectsForFolder,
  papersInFolder,
  knowledgeNetworkModuleDefinition,
  PreviewKnowledgeNetworkWorkspace as KnowledgeNetworkModuleWorkspace,
  KnowledgeWorkspace,
  analyzeSelectedPaperConcepts,
  consumeKnowledgeNetworkSelection,
  requestKnowledgeNetworkSelection,
  KNOWLEDGE_NETWORK_SELECT_EVENT,
  type FolderProjectBindingController,
  type LiteratureFolderHeaderProps,
  type LiteratureFoldersManagerProps,
  type CitationWorkspaceProps,
  type KnowledgeNetworkModuleWorkspaceProps,
  type KnowledgeNetworkSelectionRequest,
  type KnowledgeWorkspaceProps,
  type MultiPaperConceptAnalysis,
} from "../preview";
import { LITERATURE_PLATFORM_MODULE } from "../registry";
import {
  WorkspaceModuleShell,
  type WorkspaceModuleChromeProps,
} from "../shared/WorkspaceProjectBar";
import type { SkillModuleDefinition } from "../types";

export const LITERATURE_NAV_EVENT = "illuminate:literature-navigate" as const;

export const moduleDefinition: SkillModuleDefinition =
  LITERATURE_PLATFORM_MODULE;

export interface LiteratureWorkspaceBaseProps {
  destination?: import("../../literature/CampusAccess").PaperProject;
  api?: LiteratureAPI;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  preferences?: Preferences;
  activeTab?: LiteratureTabID;
  onTabChange?: (tab: LiteratureTabID) => void;
  onOpenInPreview: (paperId: string, folderId?: string) => void;
  onOpenAppSettings?: () => void;
  onImport?: () => void;
  onSaveNotes?: (paperId: string, notes: string) => void;
  onNavigateWorkspace?: (workspace: string, subpage?: string) => void;
  selectedPaper?: Paper;
  desktopAvailable?: boolean;
}

const LazyLiteratureWorkspace = lazy(
  () =>
    import("../../literature").then((mod) => ({
      default: mod.LiteratureWorkspace,
    })),
);

export interface LiteratureHubModuleWorkspaceProps
  extends LiteratureWorkspaceBaseProps,
    WorkspaceModuleChromeProps {}

export function LiteratureHubModuleWorkspace({
  api,
  ai,
  papers,
  folders,
  preferences,
  activeTab,
  onTabChange,
  onOpenInPreview,
  onOpenAppSettings,
  onImport,
  onSaveNotes,
  onNavigateWorkspace,
  selectedPaper,
  desktopAvailable,
  ...chrome
}: LiteratureHubModuleWorkspaceProps) {
  return createElement(WorkspaceModuleShell, {
    title: "Literature",
    command: "/literature",
    icon: "library",
    categoryLabel: "Literature",
    chrome,
    children: createElement(Suspense, {
      fallback: createElement(
        "div",
        { className: "workspace-empty-state", role: "status" },
        "正在打开 Literature 文献检索与管理工作区…",
      ),
      children: createElement(LazyLiteratureWorkspace, {
        projectChoices:chrome.projects?.projects,
        openProject:chrome.onOpenProjectWorkspace,
        createProject:chrome.onCreateProject,
        destination: {
          projectID:chrome.projectID??chrome.projects?.selectedID??"default-workspace",
          projectName:chrome.projects?.projects.find(p=>p.id===(chrome.projectID??chrome.projects?.selectedID))?.name,
          local:!!chrome.projects?.projects.find(p=>p.id===(chrome.projectID??chrome.projects?.selectedID))?.localFolderPath,
        },
        api,
        ai,
        papers,
        folders,
        preferences,
        activeTab,
        onTabChange,
        onOpenInPreview,
        onOpenAppSettings,
        onImport,
        onSaveNotes,
        onNavigateWorkspace,
        selectedPaper,
        desktopAvailable,
      }),
    }),
  });
}

export const literatureModuleDefinitions = [
  LITERATURE_PLATFORM_MODULE,
] as const;

export {
  foldersModuleDefinition,
  LiteratureFolderHeader,
  LiteratureFoldersManager,
  ensureLiteratureFolderStyles,
  linkedProjectsForFolder,
  papersInFolder,
  knowledgeNetworkModuleDefinition,
  KnowledgeNetworkModuleWorkspace,
  KnowledgeWorkspace,
  analyzeSelectedPaperConcepts,
  requestKnowledgeNetworkSelection,
  consumeKnowledgeNetworkSelection,
  KNOWLEDGE_NETWORK_SELECT_EVENT,
  type FolderProjectBindingController,
  type LiteratureFolderHeaderProps,
  type LiteratureFoldersManagerProps,
  type CitationWorkspaceProps,
  type KnowledgeNetworkModuleWorkspaceProps,
  type KnowledgeNetworkSelectionRequest,
  type KnowledgeWorkspaceProps,
  type MultiPaperConceptAnalysis,
};
