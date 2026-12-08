export const terminalChannels = {
  profiles: "terminal:profiles",
  saveProfile: "terminal:save-profile",
  removeProfile: "terminal:remove-profile",
  selectKey: "terminal:select-key",
  open: "terminal:open",
  input: "terminal:input",
  resize: "terminal:resize",
  close: "terminal:close",
  focus: "terminal:focus",
  event: "terminal:event",
  copy: "terminal:copy",
  paste: "terminal:paste",
  listFiles: "terminal:list-files",
  upload: "terminal:upload",
  download: "terminal:download",
  makeDirectory: "terminal:make-directory",
  renameFile: "terminal:rename-file",
  cancelTransfer: "terminal:cancel-transfer",
  listSessions: "terminal:list-sessions",
  readOutput: "terminal:read-output",
  execute: "terminal:execute",
} as const;

export type LocalShell = "powershell" | "cmd";

export interface SshTarget {
  label: string;
  host: string;
  port: number;
  username: string;
  auth: "password" | "key";
  keyPath?: string;
}

export interface SshProfile extends SshTarget {
  id: string;
}

export interface TerminalLocalOpen {
  id: string;
  type: "local";
  shell: LocalShell;
  cwd?: string;
}

export interface TerminalRemoteOpen {
  id: string;
  type: "ssh" | "sftp";
  target: SshTarget;
  secret: string;
}

export type TerminalOpen = TerminalLocalOpen | TerminalRemoteOpen;

export interface TerminalSessionInfo {
  id: string;
  type: "local" | "ssh" | "sftp";
  shell?: LocalShell;
  title: string;
  location?: string;
  state: "opening" | "ready" | "closed" | "error";
}

export interface TerminalExecRequest {
  id?: string;
  shell?: LocalShell;
  cwd?: string;
  command: string;
  timeoutMs?: number;
}

export interface TerminalExecResult {
  sessionID: string;
  shell: string;
  command: string;
  output: string;
  exitCode: number | null;
  timedOut: boolean;
}

export type TerminalEvent =
  | { id: string; type: "opened"; session: TerminalSessionInfo }
  | { id: string; type: "output"; text: string }
  | { id: string; type: "ready" }
  | { id: string; type: "closed"; message?: string }
  | { id: string; type: "error"; message: string }
  | { id: string; type: "transfer"; progress: TerminalTransfer };

export interface TerminalTransfer {
  direction: "upload" | "download";
  file: string;
  transferred: number;
  total: number;
  index: number;
  count: number;
}

export interface SftpEntry {
  name: string;
  kind: "directory" | "file" | "link" | "other";
  size?: number;
  modifiedAt?: number;
}

export interface SftpDirectory {
  path: string;
  entries: SftpEntry[];
}

export interface SftpUploadResult {
  uploaded: string[];
  failed: { file: string; message: string }[];
  cancelled: boolean;
}

export interface TerminalAPI {
  profiles(): Promise<SshProfile[]>;
  saveProfile(profile: SshTarget & { id?: string }): Promise<SshProfile[]>;
  removeProfile(id: string): Promise<SshProfile[]>;
  selectKey(): Promise<string | undefined>;
  open(request: TerminalOpen): Promise<void>;
  input(id: string, text: string): Promise<void>;
  resize(id: string, columns: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
  focus(active: boolean): Promise<void>;
  onEvent(listener: (event: TerminalEvent) => void): () => void;
  copy(text: string): Promise<void>;
  paste(): Promise<string>;
  listFiles(id: string, path: string): Promise<SftpDirectory>;
  upload(id: string, directory: string): Promise<SftpUploadResult | undefined>;
  download(id: string, path: string): Promise<string | undefined>;
  makeDirectory(id: string, directory: string, name: string): Promise<void>;
  renameFile(id: string, directory: string, from: string, to: string): Promise<void>;
  cancelTransfer(id: string): Promise<void>;
  listSessions(): Promise<TerminalSessionInfo[]>;
  readOutput(id: string, maxChars?: number): Promise<{ id: string; output: string; state: string }>;
  execute(request: TerminalExecRequest): Promise<TerminalExecResult>;
}
