export {
  LITERATURE_NAV_EVENT,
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
  type LiteratureSynthesisResult,
} from "./deepseekPlanner";

export {
  LiteratureWorkspace,
  type LiteratureWorkspaceProps,
} from "./LiteratureWorkspace";

export { CitationsTab, type CitationsTabProps } from "./CitationsTab";
