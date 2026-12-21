/** Only metadata and JSON cross the isolated renderer bridge. Program paths stay in the main process. */
export type ToolSource = "example" | "plugin" | "stdio";
export type ExternalTool = {
  key: string;
  name: string;
  label: string;
  description: string;
  input: Record<string, unknown>;
  enabled: boolean;
};
export type ServiceInfo = {
  id: string;
  label: string;
  file: string;
  kind: ToolSource;
  state: "connected" | "offline" | "connecting";
  tools: ExternalTool[];
  issue?: string;
};
export type ExternalRequest = {
  id: string;
  project: string;
} & (
  | { kind: "tool"; key: string; args: Record<string, unknown>; via: "manual" | "chat" | "task" }
  | { kind: "script"; path: string }
);
export type ExternalReply = { text: string; failed?: boolean; cancelled?: boolean };
export interface ExtensionAPI {
  list(project: string): Promise<ServiceInfo[]>;
  add(project: string, example: boolean, args: string[]): Promise<ServiceInfo | undefined>;
  manage(project: string, id: string, action: "connect" | "disconnect" | "refresh" | "remove"): Promise<void>;
  enable(project: string, id: string, key: string, enabled: boolean): Promise<void>;
  execute(request: ExternalRequest): Promise<ExternalReply>;
  cancel(project: string, id: string): Promise<void>;
  saveExample(): Promise<boolean>;
  onChange(listener: (project: string) => void): () => void;
}
export const extensionChannels = {
  list: "extensions:list",
  add: "extensions:add",
  manage: "extensions:manage",
  enable: "extensions:enable",
  execute: "extensions:execute",
  cancel: "extensions:cancel",
  saveExample: "extensions:save-example",
  changed: "extensions:changed",
} as const;
export const extensionKey = (name: string) => /^mcp_[a-f0-9]{24}$/.test(name);
export const privateValue = (text: string) =>
  /sk-[\w-]{12,}|(?:github[_]pat[_]|gh[pousr]_)[\w-]{16,}|BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[\w.-]{8,}|(?:api[-_ ]?key|password|access[-_ ]?token|密码|密钥)["']?\s*[:=]\s*["']?[^\s,}]+/i.test(
    text,
  );
export function parseToolArgs(raw: string) {
  let value: unknown;
  try {
    value = JSON.parse(raw || "{}");
  } catch {
    throw Error("参数需要是有效的 JSON 对象。");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("请用 JSON 对象填写参数。");
  if (raw.length > 16000 || privateValue(raw) || privateValue(JSON.stringify(value)))
    throw Error("请将参数限制在 16000 字符内，并移除密钥和密码。");
  return value as Record<string, unknown>;
}
