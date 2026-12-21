/** Only relative paths and agent-supplied text cross the tool boundary.
 * The OS directory comes from the desktop folder picker. */
export type LocalChange =
  | { kind: "mkdir"; path: string }
  | { kind: "create"; path: string; content: string }
  | { kind: "edit"; path: string; oldText: string; newText: string };

export interface LocalPreview {
  ticket: string;
  kind: LocalChange["kind"];
  path: string;
  folder: string;
  before: string;
  after: string;
  line?: number;
  parents: string[];
}

export interface LocalReceipt {
  path: string;
  kind: LocalChange["kind"];
  bytesWritten?: number;
}

export interface LocalSearch {
  query: string;
  directory?: string;
  inContent?: boolean;
}

export interface LocalMatches {
  matches: { path: string; line?: number; excerpt?: string; directory?: boolean }[];
  partial: boolean;
  skipped: number;
}

export interface LocalChunk {
  path: string;
  size: number;
  revision: string;
  bytes: Uint8Array;
}

export interface RecentTextEdit {
  id: string;
  path: string;
  time: number;
  before: string;
  after: string;
}
export interface LocalWorkspaceAPI {
  recentTextEdits?(projectID: string): Promise<RecentTextEdit[]>;
  undoTextEdit?(projectID: string, id: string): Promise<void>;
  searchLocal(projectID: string, request: LocalSearch): Promise<LocalMatches>;
  readLocalChunk(projectID: string, path: string, offset: number, revision?: string): Promise<LocalChunk>;
  prepareLocalChange(projectID: string, change: LocalChange): Promise<LocalPreview>;
  resolveLocalChange(projectID: string, ticket: string, apply: boolean): Promise<LocalReceipt | null>;
}
