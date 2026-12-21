import { sanitizeShortcuts } from "../src/shared/shortcuts.js";
import type {
  Analysis,
  ChatMessage,
  Concept,
  LibraryData,
  MindNode,
  Paper,
  PaperFolder,
  Preferences,
  Provider,
  ProviderConfiguration,
  ResearchReport,
} from "../src/shared/models.js";
import { defaultPreferences } from "../src/shared/models.js";
import { assertSafeId, InputValidationError } from "./validation.js";

export class LibraryValidationError extends InputValidationError {
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "LibraryValidationError";
  }
}

type JSONObject = Record<string, unknown>;

function objectAt(value: unknown, path: string): JSONObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new LibraryValidationError(path, "应为对象");
  }
  return value as JSONObject;
}

function arrayAt(value: unknown, path: string, maxLength = 10_000): unknown[] {
  if (!Array.isArray(value)) {
    throw new LibraryValidationError(path, "应为数组");
  }
  if (value.length > maxLength) {
    throw new LibraryValidationError(path, `项目数超过上限 ${maxLength}`);
  }
  return value;
}

function stringAt(value: unknown, path: string, maxLength = 1_000_000): string {
  if (typeof value !== "string") {
    throw new LibraryValidationError(path, "应为文本");
  }
  if (value.length > maxLength) {
    throw new LibraryValidationError(path, `文本长度超过上限 ${maxLength}`);
  }
  if (value.includes("\0")) {
    throw new LibraryValidationError(path, "不能包含空字符");
  }
  return value;
}

function finiteNumberAt(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new LibraryValidationError(path, "应为有限数字");
  }
  return value;
}

function integerAt(value: unknown, path: string, minimum = 0): number {
  const result = finiteNumberAt(value, path);
  if (!Number.isInteger(result) || result < minimum) {
    throw new LibraryValidationError(path, `应为不小于 ${minimum} 的整数`);
  }
  return result;
}

function booleanAt(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") {
    throw new LibraryValidationError(path, "应为布尔值");
  }
  return value;
}

function idAt(value: unknown, path: string): string {
  try {
    return assertSafeId(value, path);
  } catch {
    throw new LibraryValidationError(path, "应为 UUID");
  }
}

function parseMindNode(value: unknown, path: string, depth = 0): MindNode {
  if (depth > 64) {
    throw new LibraryValidationError(path, "导图嵌套过深");
  }
  const source = objectAt(value, path);
  const childrenValue = source.children;
  return {
    id: stringAt(source.id, `${path}.id`, 1_000),
    label: stringAt(source.label, `${path}.label`, 10_000),
    ...(source.detail === undefined
      ? {}
      : { detail: stringAt(source.detail, `${path}.detail`, 100_000) }),
    ...(childrenValue === undefined
      ? {}
      : {
          children: arrayAt(childrenValue, `${path}.children`, 10_000).map((child, index) =>
            parseMindNode(child, `${path}.children[${index}]`, depth + 1),
          ),
        }),
  };
}

function parseConcept(value: unknown, path: string): Concept {
  const source = objectAt(value, path);
  const related = source.related_concepts;
  return {
    name: stringAt(source.name, `${path}.name`, 10_000),
    definition: stringAt(source.definition, `${path}.definition`, 1_000_000),
    ...(related === undefined
      ? {}
      : {
          related_concepts: arrayAt(related, `${path}.related_concepts`, 10_000).map(
            (item, index) => stringAt(item, `${path}.related_concepts[${index}]`, 10_000),
          ),
        }),
  };
}

function parseAnalysis(value: unknown, path: string): Analysis {
  const source = objectAt(value, path);
  return {
    summary: stringAt(source.summary, `${path}.summary`),
    ...(source.mindmap === undefined
      ? {}
      : { mindmap: parseMindNode(source.mindmap, `${path}.mindmap`) }),
    ...(source.review === undefined
      ? {}
      : { review: stringAt(source.review, `${path}.review`) }),
    concepts: arrayAt(source.concepts, `${path}.concepts`, 20_000).map((concept, index) =>
      parseConcept(concept, `${path}.concepts[${index}]`),
    ),
    ...(source.figures === undefined
      ? {}
      : { figures: stringAt(source.figures, `${path}.figures`) }),
    model: stringAt(source.model, `${path}.model`, 10_000),
    createdAt: finiteNumberAt(source.createdAt, `${path}.createdAt`),
    sourceTruncated: booleanAt(source.sourceTruncated, `${path}.sourceTruncated`),
  };
}

function parseMessage(value: unknown, path: string): ChatMessage {
  const source = objectAt(value, path);
  const role = stringAt(source.role, `${path}.role`, 32);
  if (role !== "user" && role !== "assistant" && role !== "system") {
    throw new LibraryValidationError(`${path}.role`, "角色无效");
  }
  return {
    id: idAt(source.id, `${path}.id`),
    role,
    content: stringAt(source.content, `${path}.content`),
    ...(source.reasoning === undefined ? {} : { reasoning: stringAt(source.reasoning, `${path}.reasoning`) }),
  };
}

function parseReports(value: unknown, path: string): Record<string, string> {
  const source = objectAt(value, path);
  const entries = Object.entries(source);
  if (entries.length > 10_000) {
    throw new LibraryValidationError(path, "报告数量超过上限 10000");
  }
  return Object.fromEntries(
    entries.map(([key, item]) => [
      stringAt(key, `${path} 的键`, 10_000),
      stringAt(item, `${path}.${key}`),
    ]),
  );
}

function parseAttachmentRole(
  value: unknown,
  path: string,
): "main" | "supplement" {
  const role = stringAt(value, path, 32);
  if (role !== "main" && role !== "supplement") {
    throw new LibraryValidationError(path, "附件角色只支持 main 或 supplement");
  }
  return role;
}

function parsePaper(value: unknown, path: string): Paper {
  const source = objectAt(value, path);
  const filename = stringAt(source.filename, `${path}.filename`, 1_024);
  if (filename.trim().length === 0) {
    throw new LibraryValidationError(`${path}.filename`, "不能为空");
  }
  const pageCount = integerAt(source.pageCount, `${path}.pageCount`, 1);
  const analysis = source.analysis;
  const folderID = source.folderID;
  const doi = source.doi;
  const authors = source.authors;
  const journal = source.journal;
  const year = source.year;
  const literatureRecordId = source.literatureRecordId;
  const parentPaperId = source.parentPaperId;
  const attachmentRole = source.attachmentRole;
  const supplementPaths = source.supplementPaths;
  const { tags, readingState } = source;
  if (readingState !== undefined && readingState !== "inbox" && readingState !== "reading" && readingState !== "done") {
    throw new LibraryValidationError(`${path}.readingState`, "未知的阅读标记");
  }
  return {
    id: idAt(source.id, `${path}.id`),
    filename,
    title: stringAt(source.title, `${path}.title`, 100_000),
    pageCount,
    addedAt: finiteNumberAt(source.addedAt, `${path}.addedAt`),
    lastPage: integerAt(source.lastPage, `${path}.lastPage`),
    isFavorite: booleanAt(source.isFavorite, `${path}.isFavorite`),
    ...(readingState === undefined ? {} : { readingState }),
    ...(source.versionGroup===undefined?{}:{versionGroup:idAt(source.versionGroup,path+".versionGroup")}),
    ...(tags === undefined ? {} : { tags: arrayAt(tags, `${path}.tags`, 40).map((tag, i) =>
      stringAt(tag, `${path}.tags[${i}]`, 48)) }),
    bookmarks: arrayAt(source.bookmarks, `${path}.bookmarks`, 100_000).map(
      (bookmark, index) => integerAt(bookmark, `${path}.bookmarks[${index}]`),
    ),
    ...(analysis === undefined ? {} : { analysis: parseAnalysis(analysis, `${path}.analysis`) }),
    messages: arrayAt(source.messages, `${path}.messages`, 100_000).map((message, index) =>
      parseMessage(message, `${path}.messages[${index}]`),
    ),
    notes: stringAt(source.notes, `${path}.notes`, 10_000_000),
    reports: parseReports(source.reports, `${path}.reports`),
    ...(folderID === undefined ? {} : { folderID: idAt(folderID, `${path}.folderID`) }),
    ...(doi === undefined ? {} : { doi: stringAt(doi, `${path}.doi`, 512) }),
    ...(authors === undefined
      ? {}
      : {
          authors: arrayAt(authors, `${path}.authors`, 500).map((item, i) =>
            stringAt(item, `${path}.authors[${i}]`, 300),
          ),
        }),
    ...(journal === undefined ? {} : { journal: stringAt(journal, `${path}.journal`, 1_000) }),
    ...(year === undefined ? {} : { year: integerAt(year, `${path}.year`, 1000) }),
    ...(literatureRecordId === undefined
      ? {}
      : { literatureRecordId: stringAt(literatureRecordId, `${path}.literatureRecordId`, 256) }),
    ...(parentPaperId === undefined
      ? {}
      : { parentPaperId: idAt(parentPaperId, `${path}.parentPaperId`) }),
    ...(attachmentRole === undefined
      ? {}
      : { attachmentRole: parseAttachmentRole(attachmentRole, `${path}.attachmentRole`) }),
    ...(supplementPaths === undefined
      ? {}
      : {
          supplementPaths: arrayAt(supplementPaths, `${path}.supplementPaths`, 500).map(
            (item, i) => stringAt(item, `${path}.supplementPaths[${i}]`, 4_096),
          ),
        }),
  };
}

const providers: readonly Provider[] = ["openai", "claude", "deepseek", "ollama"];

function parseProvider(value: unknown, path: string): Provider {
  const provider = stringAt(value, path, 32) as Provider;
  if (!providers.includes(provider)) {
    throw new LibraryValidationError(path, "AI 服务商无效");
  }
  return provider;
}

function parseProviderConfiguration(value: unknown, path: string): ProviderConfiguration {
  const source = objectAt(value, path);
  return {
    ...(typeof source.contextTokens === "number" && [8192,16384,32768,65536,131072,262144].includes(source.contextTokens)
      ? {contextTokens:source.contextTokens} : {}),
    baseURL: stringAt(source.baseURL, `${path}.baseURL`, 4_096),
    model: stringAt(source.model, `${path}.model`, 1_024),
  };
}

export function parsePreferences(value: unknown, path = "preferences"): Preferences {
  const source = objectAt(value, path);
  const rawConfigurations = objectAt(source.configurations, `${path}.configurations`);
  const configurations: Partial<Record<Provider, ProviderConfiguration>> = {};
  for (const [key, configuration] of Object.entries(rawConfigurations)) {
    const provider = parseProvider(key, `${path}.configurations 的键`);
    configurations[provider] = parseProviderConfiguration(
      configuration,
      `${path}.configurations.${provider}`,
    );
  }
  const outputLanguage = stringAt(source.outputLanguage, `${path}.outputLanguage`, 16);
  if (outputLanguage !== "zh" && outputLanguage !== "en") {
    throw new LibraryValidationError(`${path}.outputLanguage`, "只支持 zh 或 en");
  }
  const appearance = stringAt(source.appearance, `${path}.appearance`, 16);
  if (appearance !== "system" && appearance !== "light" && appearance !== "dark") {
    throw new LibraryValidationError(`${path}.appearance`, "外观设置无效");
  }
  const blindReviewMode =
    source.blindReviewMode === undefined
      ? undefined
      : booleanAt(source.blindReviewMode, `${path}.blindReviewMode`);
  const blindReviewTerms =
    source.blindReviewTerms === undefined
      ? undefined
      : arrayAt(source.blindReviewTerms, `${path}.blindReviewTerms`, 200)
          .map((item, index) =>
            stringAt(item, `${path}.blindReviewTerms[${index}]`, 120).trim(),
          )
          .filter(Boolean);
  return {
    provider: parseProvider(source.provider, `${path}.provider`),
    configurations,
    readerLevel: stringAt(source.readerLevel, `${path}.readerLevel`, 128),
    outputLanguage,
    appearance,
    ...(source.voiceKey === undefined ? {} : { voiceKey: stringAt(source.voiceKey, `${path}.voiceKey`, 64) }),
    ...(source.shortcuts ? {shortcuts:sanitizeShortcuts(source.shortcuts)} : {}),
    ...(source.updateChannel==="alpha" || source.updateChannel==="beta" || source.updateChannel==="stable" ? {updateChannel:source.updateChannel} : {}),
    ...(typeof source.autoCheckUpdates==="boolean"?{autoCheckUpdates:source.autoCheckUpdates}:{}),
    ...(source.voiceEngine === "sensevoice" || source.voiceEngine === "deepseek" || source.voiceEngine === "windows"
      ? { voiceEngine: source.voiceEngine }
      : {}),
    ...(blindReviewMode === undefined ? {} : { blindReviewMode }),
    ...(blindReviewTerms === undefined ? {} : { blindReviewTerms }),
  };
}

function parseResearchReport(value: unknown, path: string): ResearchReport {
  const source = objectAt(value, path);
  return {
    id: idAt(source.id, `${path}.id`),
    topic: stringAt(source.topic, `${path}.topic`, 100_000),
    markdown: stringAt(source.markdown, `${path}.markdown`, 10_000_000),
    date: finiteNumberAt(source.date, `${path}.date`),
  };
}

function parseFolder(value: unknown, path: string): PaperFolder {
  const source = objectAt(value, path);
  return {
    id: idAt(source.id, `${path}.id`),
    name: stringAt(source.name, `${path}.name`, 10_000),
  };
}

function ensureUniqueIds(items: Array<{ id: string }>, path: string): void {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) {
      throw new LibraryValidationError(path, `包含重复 ID：${item.id}`);
    }
    ids.add(item.id);
  }
}

/** Validates v1/v2 Swift libraries and returns the canonical v2 on-disk shape. */
export function parseLibraryData(value: unknown): LibraryData {
  const source = objectAt(value, "library");
  const version = integerAt(source.version, "library.version", 1);
  if (version !== 1 && version !== 2) {
    throw new LibraryValidationError("library.version", "只支持资料库版本 1 或 2");
  }
  const papers = arrayAt(source.papers, "library.papers").map((paper, index) =>
    parsePaper(paper, `library.papers[${index}]`),
  );
  const preferences =
    source.preferences == null
      ? { ...defaultPreferences, configurations: {} }
      : parsePreferences(source.preferences, "library.preferences");
  const research =
    source.research == null
      ? []
      : arrayAt(source.research, "library.research").map((report, index) =>
          parseResearchReport(report, `library.research[${index}]`),
        );
  const folders =
    source.folders == null
      ? []
      : arrayAt(source.folders, "library.folders").map((folder, index) =>
          parseFolder(folder, `library.folders[${index}]`),
        );
  ensureUniqueIds(papers, "library.papers");
  ensureUniqueIds(research, "library.research");
  ensureUniqueIds(folders, "library.folders");
  return { version: 2, papers, preferences, research, folders };
}

export function isVersionOneLibrary(value: unknown): boolean {
  try {
    return objectAt(value, "library").version === 1;
  } catch {
    return false;
  }
}
