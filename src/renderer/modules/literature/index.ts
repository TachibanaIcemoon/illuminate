import {
  moduleDefinition as foldersModuleDefinition,
  LiteratureFolderHeader,
  LiteratureFoldersManager,
  ensureLiteratureFolderStyles,
  linkedProjectsForFolder,
  papersInFolder,
  type FolderProjectBindingController,
  type LiteratureFolderHeaderProps,
  type LiteratureFoldersManagerProps,
} from "./folders";
import {
  moduleDefinition as knowledgeNetworkModuleDefinition,
  KnowledgeNetworkModuleWorkspace,
  KnowledgeWorkspace,
  analyzeSelectedPaperConcepts,
  consumeKnowledgeNetworkSelection,
  requestKnowledgeNetworkSelection,
  KNOWLEDGE_NETWORK_SELECT_EVENT,
  type CitationWorkspaceProps,
  type KnowledgeNetworkModuleWorkspaceProps,
  type KnowledgeNetworkSelectionRequest,
  type KnowledgeWorkspaceProps,
  type MultiPaperConceptAnalysis,
} from "./knowledge-network";

export const literatureModuleDefinitions = [
  foldersModuleDefinition,
  knowledgeNetworkModuleDefinition,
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
