import type { LibraryData, Paper, Preferences, Provider } from "./models.js";
import type { AtomicModelingAPI } from "./atomic.js";
import type { LocalWorkspaceAPI } from "./localWorkspace.js";
import type { WavefunctionNativeAPI } from "./wavefunction.js";
import type {
  ProjectFileData,
  ProjectFileEntry,
  ProjectFilesAPI as BaseProjectFilesAPI,
} from "./projectFiles.js";
import type { ReactionAPI } from "./reaction/ipc.js";
import type { HplcAPI } from "./hplc/ipc.js";
import type { OcrAPI } from "./ocr.js";
import type { TerminalAPI } from "./terminal.js";
import type { CitationNeighborhood, CitationPaper } from "./citations.js";
import type { LiteratureAPI } from "./literature/types.js";
import type { UnifiedSkillsIPC } from "./unified-skills/types.js";

export type { ProjectFileData, ProjectFileEntry };

export interface ProjectLocalEntry {
  name: string;
  relativePath: string;
  kind: "file" | "directory";
  size: number;
  updatedAt: number;
}

export interface ProjectLocalReadResult {
  path: string;
  bytes: Uint8Array;
}

export interface ProjectFilesAPI extends BaseProjectFilesAPI, LocalWorkspaceAPI {
  getLocalFolder(projectID: string): Promise<string | null>;
  pickLocalFolder(projectID: string): Promise<string | null>;
  unbindLocalFolder(projectID: string): Promise<void>;
  revealLocalFolder(projectID: string): Promise<void>;
  listLocal(projectID: string, directory?: string): Promise<ProjectLocalEntry[]>;
  readLocal(projectID: string, relativePath: string): Promise<ProjectLocalReadResult>;
}

export const projectFileChannels = {
  list: "project-files:list",
  read: "project-files:read",
  write: "project-files:write",
  import: "project-files:import",
  reveal: "project-files:reveal",
  getLocalFolder: "project-files:get-local-folder",
  pickLocalFolder: "project-files:pick-local-folder",
  unbindLocalFolder: "project-files:unbind-local-folder",
  revealLocalFolder: "project-files:reveal-local-folder",
  listLocal: "project-files:list-local",
  readLocal: "project-files:read-local",
  searchLocal: "project-files:search-local",
  readLocalChunk: "project-files:read-local-chunk",
  prepareLocalChange: "project-files:prepare-change",
  resolveLocalChange: "project-files:resolve-change",
  recentTextEdits: "project-files:recent-text-edits",
  undoTextEdit:"project-files:undo-text-edit",
} as const;

export const unifiedSkillsChannels = {
  loadProjectSnapshot: "unified-skills:load-project-snapshot",
  saveDesign: "unified-skills:save-design",
  saveSpectrumResult: "unified-skills:save-spectrum-result",
  saveSeparation: "unified-skills:save-separation",
  saveCampaign: "unified-skills:save-campaign",
  saveTask: "unified-skills:save-task",
  saveExperiment: "unified-skills:save-experiment",
  probeOptimizationEngines: "unified-skills:probe-optimization-engines",
  runOptimizationCalculation: "unified-skills:run-optimization-calculation",
  migrateLegacyProjectData: "unified-skills:migrate-legacy-project-data",
} as const;

export interface ImportResult {
  imported: Paper[];
  rejected: Array<{ filename: string; reason: string }>;
}

export interface LibraryIndexRecovery {
  library: LibraryData;
  backupFilename?: string;
}

export interface AIGenerateMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TokenUsage { input:number; output:number; estimated:boolean }

export interface AIProgress {
  type: "text" | "reasoning";
  delta: string;
}

export interface ResearchPaperSearchResult {
  title: string;
  abstract?: string;
  year?: number;
  url?: string;
  paperId?: string;
}

export interface GitHubReadmeResult {
  text: string;
  url: string;
}

export interface PDFHighlight {
  /** Zero-based page index. Coordinates use PDF points with a bottom-left origin. */
  pageIndex: number;
  rects: Array<{ left: number; bottom: number; right: number; top: number }>;
  color?: "yellow" | "green" | "pink";
  text?: string;
}

export const IPC_CHANNELS = {
  libraryLoad: "library:load",
  libraryRecoverIndex: "library:recover-index",
  librarySave: "library:save",
  libraryImportPDFs: "library:import-pdfs",
  libraryRemovePaper: "library:remove-paper",
  libraryRevealDataFolder: "library:reveal-data-folder",
  libraryChanged: "library:changed",
  pdfRead: "pdf:read",
  pdfAddHighlights: "pdf:add-highlights",
  pdfRemoveHighlights: "pdf:remove-highlights",
  pdfExport: "pdf:export",
  pdfOpen: "pdf:open",
  credentialsRead: "credentials:read",
  credentialsWrite: "credentials:write",
  settingsSave: "settings:save",
  aiGenerate: "ai:generate",
  voiceArm: "voice:arm",
  voiceLocalAvailable: "voice:local-available",
  voiceTranscribe: "voice:transcribe",
  voiceCancel: "voice:cancel",
  aiProgress: "ai:progress",
  aiCancel: "ai:cancel",
  researchSearch: "research:search",
  researchGithubReadme: "research:github-readme",
  citationSearch: "citation:search",
  citationExpand: "citation:expand",
  sideWindow:"app:prepare-assistant-window",
  appVersion: "app:version",
  appView: "app:view-action",
  updateStatus: "update:status",
  updateAction: "update:action",
  updateChanged: "update:changed",
  appShowMenu: "app:show-menu",
  atomicPerform: "atomic:perform",
  calculatorCompute: "calculator:compute",
  calculatorCancel: "calculator:cancel",
  atomicCapabilities: "atomic:capabilities",
  atomicCancel: "atomic:cancel",
  wavefunctionStatus: "wavefunction:status",
  wavefunctionConfigure: "wavefunction:configure",
  wavefunctionCalculate: "wavefunction:calculate",
  wavefunctionBader: "wavefunction:bader",
  wavefunctionCancel: "wavefunction:cancel",
} as const;

export interface IlluminateAPI {
  extensions?: import("./extensions.js").ExtensionAPI;
  voice?: {
    localAvailable?(): Promise<boolean>;
    arm(id: string, engine?: Preferences["voiceEngine"]): Promise<void>;
    transcribe(id: string, pcm: Uint8Array, engine?: Preferences["voiceEngine"]): Promise<string | undefined>;
    cancel(id: string): Promise<void>;
  };
  unifiedSkills?: UnifiedSkillsIPC;
  literature?: LiteratureAPI;
  reaction?: ReactionAPI;
  hplc?: HplcAPI;
  terminal?: TerminalAPI;
  atomic?: AtomicModelingAPI;
  calculator?: import("./calculator/protocol.js").CalculatorAPI;
  wavefunction?: WavefunctionNativeAPI;
  projectFiles?: ProjectFilesAPI;
  ocr?: OcrAPI;
  citations?: {
    search(query: string): Promise<CitationPaper[]>;
    expand(identifier: string): Promise<CitationNeighborhood>;
  };
  library: {
    load(): Promise<LibraryData>;
    recoverIndex(): Promise<LibraryIndexRecovery | undefined>;
    save(data: LibraryData): Promise<LibraryData>;
    importPDFs(): Promise<ImportResult>;
    removePaper(id: string): Promise<LibraryData>;
    revealDataFolder(): Promise<void>;
    onChanged(listener: (data: LibraryData) => void): () => void;
  };
  pdf: {
    read(id: string): Promise<Uint8Array>;
    addHighlights(id: string, highlights: PDFHighlight[]): Promise<number>;
    removeHighlights(id: string): Promise<number>;
    export(id: string): Promise<boolean>;
    open(id: string): Promise<void>;
  };
  credentials: {
    read(provider: Provider): Promise<string>;
    write(provider: Provider, value: string): Promise<void>;
  };
  settings: {
    save(preferences: Preferences): Promise<LibraryData>;
  };
  ai: {
    generate(
      system: string,
      messages: AIGenerateMessage[],
      maxTokens?: number,
      onProgress?: (progress: AIProgress) => void,
      responseFormat?: "json",
      scope?:string,
      onUsage?:(usage:TokenUsage)=>void,
    ): Promise<string>;
    cancel(scope?:string): Promise<void>;
  };
  research: {
    search(topic: string, maxResults?:number, requestId?:string): Promise<ResearchPaperSearchResult[]>;
    githubReadme(url: string): Promise<GitHubReadmeResult>;
  };
  app: {
    platform: NodeJS.Platform;
    prepareAssistantWindow?():Promise<string>;
    version(): Promise<string>;
    view?(action:"zoomIn"|"zoomOut"|"zoomReset"|"fullscreen"|"reload"):Promise<void>;
    updateStatus?():Promise<import("./softwareUpdate.js").UpdateStatus>;
    updateAction?(action:import("./softwareUpdate.js").UpdateAction):Promise<import("./softwareUpdate.js").UpdateStatus>;
    onUpdate?(listener:(state:import("./softwareUpdate.js").UpdateStatus,open:boolean)=>void):()=>void;
    showMenu?(request?: import("./windowMenu.js").WindowMenuRequest): Promise<void>;
  };
}
