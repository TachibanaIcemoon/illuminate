/** Shared tool protocol and argument validation; independent of any workbench or React. */
export interface WorkspaceToolCall {
  tool: string;
  arguments: Record<string, unknown>;
}
export interface WorkspaceToolResult {
  tool: string;
  ok: boolean;
  text: string;
}
export interface WorkspaceTools {
  specification: string;
  execute(call: WorkspaceToolCall, signal: AbortSignal): Promise<string>;
}
export function toolObject(
  value: unknown,
  name = "arguments",
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${name}须为对象。`);
  return value as Record<string, unknown>;
}
export function knownKeys(
  object: Record<string, unknown>,
  allowed: readonly string[],
): void {
  const unknown = Object.keys(object).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new Error(`不支持的参数：${unknown.join("、")}。`);
}
export function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error(`${name}须为有限数值。`);
  return value;
}
export function booleanValue(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${name}须为true或false。`);
  return value;
}
export function enumValue<T extends string>(
  value: unknown,
  choices: readonly T[],
  name: string,
): T {
  if (typeof value !== "string" || !choices.includes(value as T))
    throw new Error(`${name}仅支持${choices.join("、")}。`);
  return value as T;
}
export function boundValue(value: unknown, name: string): string {
  if (typeof value === "number") return String(finiteNumber(value, name));
  if (typeof value !== "string" || value.length > 80)
    throw new Error(`${name}须为数值或范围字符串。`);
  return value;
}
export function parseWorkspaceReply(
  text: string,
): { answer: string } | WorkspaceToolCall {
  const clean = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let value: unknown;
  try {
    value = JSON.parse(clean);
  } catch {
    return { answer: text };
  }
  const object = toolObject(value, "模型响应");
  if (typeof object.answer === "string") return { answer: object.answer };
  knownKeys(object, ["tool", "arguments"]);
  if (typeof object.tool !== "string" || object.tool.length > 80)
    throw new Error("模型未返回有效工具名称。");
  return { tool: object.tool, arguments: toolObject(object.arguments ?? {}) };
}

