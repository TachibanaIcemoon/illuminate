import type { ProjectFilesAPI } from "../../shared/ipc";
import type {
  LocalShell,
  TerminalAPI,
  TerminalExecResult,
  TerminalSessionInfo,
} from "../../shared/terminal";
import { knownKeys } from "../ai/toolContracts";
import type { WorkspaceID } from "../components/libraryState";
import { argumentString, boundedJSON } from "./context";
import type { ResearchAgentMode, ResearchToolCall } from "./types";

declare global {
  interface Window {
    __illuminateActiveTerminalID?: string;
  }
}

export const TERMINAL_TOOL_NAMES = [
  "terminal_list_sessions",
  "terminal_open_session",
  "terminal_run_command",
  "terminal_read_output",
] as const;

export type TerminalToolName = (typeof TERMINAL_TOOL_NAMES)[number];

export function isTerminalToolName(tool: string): tool is TerminalToolName {
  return (TERMINAL_TOOL_NAMES as readonly string[]).includes(tool);
}

let cachedFocusedSessionID: string | undefined;
let listenerBound = false;

function ensureTerminalSessionListener(): void {
  if (listenerBound || typeof window === "undefined") return;
  listenerBound = true;
  if (typeof window.__illuminateActiveTerminalID === "string" && window.__illuminateActiveTerminalID) {
    cachedFocusedSessionID = window.__illuminateActiveTerminalID;
  }
  window.addEventListener("illuminate:terminal-active-session", (event: Event) => {
    const detail = (event as CustomEvent<{ id?: string }>).detail;
    const nextID = typeof detail?.id === "string" && detail.id ? detail.id : undefined;
    cachedFocusedSessionID = nextID;
    window.__illuminateActiveTerminalID = nextID;
  });
}

export function getFocusedTerminalSessionID(): string | undefined {
  ensureTerminalSessionListener();
  if (typeof window !== "undefined" && typeof window.__illuminateActiveTerminalID === "string") {
    return window.__illuminateActiveTerminalID || undefined;
  }
  return cachedFocusedSessionID;
}

export function setFocusedTerminalSessionID(id?: string): void {
  ensureTerminalSessionListener();
  cachedFocusedSessionID = id || undefined;
  if (typeof window !== "undefined") {
    window.__illuminateActiveTerminalID = id || undefined;
  }
}

function parseShellArg(raw: unknown): LocalShell | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string") {
    throw new Error('shell 参数仅支持 "powershell" 或 "cmd"。');
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "powershell" || normalized === "pwsh" || normalized === "ps") {
    return "powershell";
  }
  if (normalized === "cmd" || normalized === "cmd.exe" || normalized === "command") {
    return "cmd";
  }
  throw new Error('shell 参数仅支持 "powershell" 或 "cmd"。');
}

async function resolveDefaultCwd(
  explicitCwd: unknown,
  projectID: string,
  projectFiles?: Partial<ProjectFilesAPI>,
  projectLocalFolder?: string,
): Promise<string | undefined> {
  if (explicitCwd !== undefined && explicitCwd !== null && explicitCwd !== "") {
    if (typeof explicitCwd !== "string" || explicitCwd.trim().length > 1024) {
      throw new Error("cwd 路径参数无效或过长。");
    }
    return explicitCwd.trim();
  }
  if (projectLocalFolder?.trim()) {
    return projectLocalFolder.trim();
  }
  if (projectFiles?.getLocalFolder) {
    try {
      const bound = await projectFiles.getLocalFolder(projectID);
      if (bound?.trim()) return bound.trim();
    } catch {
      /* Ignore unbound or unavailable local folder */
    }
  }
  return undefined;
}

export interface TerminalToolExecutionOptions {
  projectID: string;
  workspaceRoot?: string;
  projectLocalFolder?: string;
  mode: ResearchAgentMode;
  terminal?: Partial<TerminalAPI>;
  projectFiles?: Partial<ProjectFilesAPI>;
  signal: AbortSignal;
  onNavigate?: (workspace: WorkspaceID) => void;
}

export interface TerminalCommandReceipt {
  kind: "terminal_exec";
  sessionID: string;
  shell: string;
  command: string;
  exitCode: number | null;
  timedOut: boolean;
  output: string;
}

export function parseTerminalCommandReceipt(
  tool: string,
  rawResult: string,
): TerminalCommandReceipt | undefined {
  if (tool !== "terminal_run_command") return undefined;
  try {
    const parsed = JSON.parse(rawResult) as Partial<TerminalExecResult> | null;
    if (
      parsed &&
      typeof parsed.sessionID === "string" &&
      typeof parsed.command === "string" &&
      typeof parsed.output === "string"
    ) {
      return {
        kind: "terminal_exec",
        sessionID: parsed.sessionID,
        shell: typeof parsed.shell === "string" ? parsed.shell : "powershell",
        command: parsed.command,
        exitCode: typeof parsed.exitCode === "number" ? parsed.exitCode : null,
        timedOut: parsed.timedOut === true,
        output: parsed.output,
      };
    }
  } catch {
    /* Non-JSON or truncated receipt */
  }
  return undefined;
}

export async function inspectTerminalBoundContext(options: {
  projectID: string;
  sourceID?: string;
  terminal?: Partial<TerminalAPI>;
  projectFiles?: Partial<ProjectFilesAPI>;
  projectLocalFolder?: string;
  signal: AbortSignal;
}): Promise<string> {
  const { projectID, sourceID, terminal, projectFiles, projectLocalFolder, signal } = options;
  signal.throwIfAborted();
  const localFolder = await resolveDefaultCwd(undefined, projectID, projectFiles, projectLocalFolder);
  signal.throwIfAborted();
  const folderLine = `项目关联本地目录：${localFolder ?? "未关联本地文件夹（默认使用用户主目录）"}`;
  if (!terminal?.listSessions) {
    return `${folderLine}\n当前环境未连接桌面终端服务（仅 Windows 桌面版可执行实时终端命令）。`;
  }
  const sessions = await terminal.listSessions();
  signal.throwIfAborted();
  const focusedID =
    (sourceID && sourceID !== "terminal" && sessions.some((item) => item.id === sourceID)
      ? sourceID
      : undefined) ??
    getFocusedTerminalSessionID() ??
    [...sessions].reverse().find((item) => item.type !== "sftp" && item.state !== "closed")?.id;

  const sessionSummary = sessions.map((item: TerminalSessionInfo) => ({
    ...item,
    focused: item.id === focusedID,
  }));

  let recentScreen = "";
  if (focusedID && terminal.readOutput) {
    try {
      const output = await terminal.readOutput(focusedID, 8_000);
      signal.throwIfAborted();
      if (output.output.trim()) {
        recentScreen = `\n当前焦点终端（${focusedID}）最近屏幕输出：\n\`\`\`text\n${output.output.slice(-8_000)}\n\`\`\``;
      } else {
        recentScreen = `\n当前焦点终端（${focusedID}）暂无屏幕输出。`;
      }
    } catch {
      /* Session may have closed concurrently */
    }
  }

  return [
    folderLine,
    `活动终端会话列表（共 ${sessions.length} 个）：`,
    boundedJSON(sessionSummary, 12_000),
    recentScreen,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function executeTerminalTool(
  call: ResearchToolCall,
  options: TerminalToolExecutionOptions,
): Promise<string> {
  const { projectID, projectLocalFolder, mode, terminal, projectFiles, signal } = options;
  signal.throwIfAborted();
  const terminalAPI =
    terminal ?? (typeof window !== "undefined" ? window.illuminate?.terminal : undefined);
  if (!terminalAPI) {
    throw new Error("当前环境未连接桌面终端接口，请在 Windows 桌面版中使用终端技能。");
  }

  if (call.tool === "terminal_list_sessions") {
    knownKeys(call.arguments, []);
    if (!terminalAPI.listSessions) {
      throw new Error("当前桌面终端尚未支持会话列表查询。");
    }
    const sessions = await terminalAPI.listSessions();
    signal.throwIfAborted();
    const focusedID = getFocusedTerminalSessionID();
    const localFolder = await resolveDefaultCwd(undefined, projectID, projectFiles, projectLocalFolder);
    return boundedJSON({
      activeSessionID: focusedID ?? null,
      projectLocalFolder: localFolder ?? null,
      count: sessions.length,
      sessions: sessions.map((session) => ({
        ...session,
        focused: session.id === focusedID,
      })),
    });
  }

  if (call.tool === "terminal_read_output") {
    knownKeys(call.arguments, ["sessionId", "id", "maxChars"]);
    if (!terminalAPI.readOutput) {
      throw new Error("当前桌面终端尚未支持输出读取。");
    }
    const explicitID =
      call.arguments.sessionId !== undefined
        ? argumentString(call, "sessionId", 120)
        : call.arguments.id !== undefined
          ? argumentString(call, "id", 120)
          : undefined;
    const maxCharsRaw = call.arguments.maxChars;
    const maxChars =
      maxCharsRaw === undefined
        ? 12_000
        : typeof maxCharsRaw === "number" && Number.isFinite(maxCharsRaw)
          ? Math.max(256, Math.min(32_000, Math.floor(maxCharsRaw)))
          : undefined;
    if (maxChars === undefined) {
      throw new Error("maxChars 须为 256–32000 之间的数值。");
    }

    let targetID = explicitID ?? getFocusedTerminalSessionID();
    if (!targetID && terminalAPI.listSessions) {
      const sessions = await terminalAPI.listSessions();
      signal.throwIfAborted();
      targetID = [...sessions]
        .reverse()
        .find((session) => session.type !== "sftp" && session.state !== "closed")?.id;
    }
    if (!targetID) {
      return boundedJSON({
        sessionID: null,
        state: "empty",
        output: "",
        message: "当前没有活动终端标签页；可使用 terminal_open_session 或 terminal_run_command 自动启动。",
      });
    }
    const snapshot = await terminalAPI.readOutput(targetID, maxChars);
    signal.throwIfAborted();
    return boundedJSON({
      sessionID: snapshot.id,
      state: snapshot.state,
      output: snapshot.output,
    });
  }

  if (call.tool === "terminal_open_session") {
    knownKeys(call.arguments, ["shell", "cwd"]);
    if (mode !== "workspace") {
      throw new Error("当前对话为「只读」模式，未新建终端会话。请切换为「工作区内修改」模式后执行。");
    }
    if (!terminalAPI.open) {
      throw new Error("当前桌面终端不支持打开新会话。");
    }
    const shell = parseShellArg(call.arguments.shell) ?? "powershell";
    const cwd = options.workspaceRoot ?? await resolveDefaultCwd(
      call.arguments.cwd,
      projectID,
      projectFiles,
      projectLocalFolder,
    );
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    await terminalAPI.open({
      id,
      type: "local",
      shell,
      ...(cwd ? { cwd } : {}),
    });
    signal.throwIfAborted();
    setFocusedTerminalSessionID(id);
    return boundedJSON({
      sessionID: id,
      shell,
      cwd: cwd ?? null,
      status: "ready",
      message: `已打开本地 ${shell === "powershell" ? "PowerShell" : "CMD"} 终端会话${cwd ? `（工作目录：${cwd}）` : ""}。`,
    });
  }

  if (call.tool === "terminal_run_command") {
    knownKeys(call.arguments, ["sessionId", "id", "shell", "cwd", "command", "timeoutMs"]);
    if (mode !== "workspace") {
      throw new Error("当前对话为「只读」模式，未在终端执行命令。请切换为「工作区内修改」模式后执行。");
    }
    if (!terminalAPI.execute) {
      throw new Error("当前桌面终端接口不支持直接命令执行。");
    }
    const command = argumentString(call, "command", 8_000);
    const shell = parseShellArg(call.arguments.shell);
    const explicitID =
      call.arguments.sessionId !== undefined
        ? argumentString(call, "sessionId", 120)
        : call.arguments.id !== undefined
          ? argumentString(call, "id", 120)
          : undefined;
    const timeoutRaw = call.arguments.timeoutMs;
    let timeoutMs: number | undefined;
    if (timeoutRaw !== undefined) {
      if (typeof timeoutRaw !== "number" || !Number.isFinite(timeoutRaw)) {
        throw new Error("timeoutMs 须为毫秒数值（1000–60000）。");
      }
      timeoutMs = Math.max(1_000, Math.min(60_000, Math.floor(timeoutRaw)));
    }
    const cwd = options.workspaceRoot ?? await resolveDefaultCwd(
      call.arguments.cwd,
      projectID,
      projectFiles,
      projectLocalFolder,
    );
    signal.throwIfAborted();

    let targetID = explicitID;
    if (!targetID && !options.workspaceRoot) {
      const focusedID = getFocusedTerminalSessionID();
      if (focusedID && terminalAPI.listSessions) {
        try {
          const sessions = await terminalAPI.listSessions();
          const focusedSession = sessions.find(
            (item) => item.id === focusedID && item.type !== "sftp" && item.state !== "closed",
          );
          if (focusedSession && (!shell || !focusedSession.shell || focusedSession.shell === shell)) {
            targetID = focusedSession.id;
          }
        } catch {
          targetID = focusedID;
        }
      } else if (focusedID && !shell) {
        targetID = focusedID;
      }
    }
    signal.throwIfAborted();

    const result = await terminalAPI.execute({
      ...(targetID ? { id: targetID } : {}),
      ...(shell ? { shell } : {}),
      ...(cwd ? { cwd } : {}),
      command,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    signal.throwIfAborted();
    if (result.sessionID) {
      setFocusedTerminalSessionID(result.sessionID);
    }
    return boundedJSON({
      sessionID: result.sessionID,
      shell: result.shell,
      command: result.command,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      output: result.output,
    });
  }

  throw new Error(`未知的终端工具：${call.tool}`);
}
