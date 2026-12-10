export {
  DEFAULT_OPEN_SOURCES,
  LITERATURE_NAV_EVENT,
  LITERATURE_SOURCE_CATALOG,
  buildDeterministicFallbackPlan,
  dispatchLiteratureNavigate,
  extractNormalizedDois,
  normalizeLiteratureDoi,
  planLiteratureQueryWithDeepSeek,
  summarizeRealLiteratureWithDeepSeek,
  validateSummaryDoisAgainstRecords,
  type DoiValidationResult,
  type LiteratureAIAdapter,
  type LiteratureNavEventDetail,
  type LiteratureQueryPlan,
  type LiteratureSourceCatalogEntry,
  type LiteratureSynthesisResult,
} from "./deepseekPlanner";

export {
  LiteratureWorkspace,
  type LiteratureWorkspaceProps,
} from "./LiteratureWorkspace";

export { CitationsTab, type CitationsTabProps } from "./CitationsTab";
export { DownloadsTab, type DownloadsTabProps } from "./DownloadsTab";
export { FullTextTab, type FullTextTabProps } from "./FullTextTab";
export {
  LiteratureSettingsTab,
  type LiteratureSettingsTabProps,
} from "./LiteratureSettingsTab";
export { MetricsTab, type MetricsTabProps } from "./MetricsTab";
export { SearchTab, type SearchTabProps } from "./SearchTab";
export { ZoteroTab, type ZoteroTabProps } from "./ZoteroTab";
