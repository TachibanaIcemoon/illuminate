export type Provider = "openai" | "claude" | "deepseek" | "ollama";

/** Swift's default Codable date representation: seconds since 2001-01-01 UTC. */
export type SwiftReferenceDateSeconds = number;

const SWIFT_REFERENCE_DATE_UNIX_MS = Date.UTC(2001, 0, 1);

export function nowAsSwiftReferenceDate(): SwiftReferenceDateSeconds {
  return (Date.now() - SWIFT_REFERENCE_DATE_UNIX_MS) / 1_000;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  reasoning?: string;
}

export interface MindNode {
  id: string;
  label: string;
  detail?: string;
  children?: MindNode[];
}

export interface Concept {
  name: string;
  definition: string;
  related_concepts?: string[];
}

export interface Analysis {
  summary: string;
  mindmap?: MindNode;
  review?: string;
  concepts: Concept[];
  figures?: string;
  model: string;
  createdAt: SwiftReferenceDateSeconds;
  sourceTruncated: boolean;
}

// Alias for early Windows renderer code; both names have the on-disk Swift shape.
export type PaperAnalysis = Analysis;

export interface Paper {
  id: string;
  filename: string;
  title: string;
  pageCount: number;
  addedAt: SwiftReferenceDateSeconds;
  lastPage: number;
  isFavorite: boolean;
  /** Optional library annotations. Older version 2 indexes do not carry these. */
  tags?: string[];
  readingState?: "inbox" | "reading" | "done";
  bookmarks: number[];
  analysis?: Analysis;
  messages: ChatMessage[];
  notes: string;
  reports: Record<string, string>;
  folderID?: string;
  doi?: string;
  authors?: string[];
  journal?: string;
  year?: number;
  literatureRecordId?: string;
  parentPaperId?: string;
  attachmentRole?: "main" | "supplement";
  versionGroup?: string;
  supplementPaths?: string[];
}

export interface PaperFolder {
  id: string;
  name: string;
}

export interface ProviderConfiguration {
  /** Optional working window in tokens, including the answer. */
  contextTokens?: number;
  baseURL: string;
  model: string;
}

export type VoiceEngine = "sensevoice" | "windows" | "deepseek";

export interface Preferences {
  provider: Provider;
  configurations: Partial<Record<Provider, ProviderConfiguration>>;
  readerLevel: string;
  outputLanguage: "zh" | "en";
  appearance: "system" | "light" | "dark";
  voiceKey?: string;
  shortcuts?: import("./shortcuts.js").ShortcutMap;
  updateChannel?: import("./softwareUpdate.js").UpdateChannel;
  autoCheckUpdates?: boolean;
  voiceEngine?: VoiceEngine;
  blindReviewMode?: boolean;
  blindReviewTerms?: string[];
}

export interface ResearchReport {
  id: string;
  topic: string;
  markdown: string;
  date: SwiftReferenceDateSeconds;
}

export interface LibraryData {
  version: 2;
  papers: Paper[];
  preferences: Preferences;
  research: ResearchReport[];
  folders: PaperFolder[];
}

export const providerDefaults: Readonly<Record<Provider, ProviderConfiguration>> = {
  openai: { baseURL: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  claude: {
    baseURL: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-20250514",
  },
  deepseek: { baseURL: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  ollama: { baseURL: "http://localhost:11434/v1", model: "qwen3:8b" },
};

export const defaultPreferences: Preferences = {
  provider: "deepseek",
  configurations: {},
  readerLevel: "researcher",
  outputLanguage: "zh",
  appearance: "light",
};

export function configurationFor(
  preferences: Preferences,
  provider: Provider = preferences.provider,
): ProviderConfiguration {
  return { ...(preferences.configurations[provider] ?? providerDefaults[provider]) };
}

/** Never forward a third-party gateway's key to the official speech API. */
export function hasOfficialDeepSeekEndpoint(preferences: Preferences): boolean {
  try {
    const url = new URL(configurationFor(preferences, "deepseek").baseURL);
    return url.origin === "https://api.deepseek.com" && !url.username && !url.password &&
      !url.search && !url.hash && /^\/(?:v1\/?)?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export const emptyLibrary = (): LibraryData => ({
  version: 2,
  papers: [],
  preferences: {
    ...defaultPreferences,
    configurations: { ...defaultPreferences.configurations },
  },
  research: [],
  folders: [],
});
