import type { ResearchToolCall } from "../research/types";

const marker = "[｜|]{1,2}DSML[｜|]{1,2}\\s*";
const envelope = new RegExp(
  `^<${marker}(calls|function_calls)\\s*>\\s*<${marker}invoke\\s+name="([a-z][a-z0-9_]{0,79})"\\s*>([\\s\\S]*?)</${marker}invoke\\s*>\\s*</${marker}\\1\\s*>$`,
  "i",
);
const parameterTag = `<${marker}parameter\\s+name="([a-z][a-z0-9_]{0,79})"\\s+string="(true|false)"\\s*>([\\s\\S]*?)</${marker}parameter\\s*>`;

export function isToolMarkup(output: string): boolean {
  return /<\/?(?:function_calls\b|tool_call\b|[｜|]+DSML)/i.test(output);
}

function framedCall(text: string): ResearchToolCall | undefined {
  if (text.length > 200_000) return undefined;
  const envelopeMatch = envelope.exec(text);
  if (!envelopeMatch) return undefined;
  const [, , tool, body] = envelopeMatch;
  const args: Record<string, unknown> = Object.create(null);
  let cursor = 0;
  for (const match of body.matchAll(new RegExp(parameterTag, "gi"))) {
    const [parameter, name, string, value] = match;
    if (body.slice(cursor, match.index).trim() || Object.hasOwn(args, name)) return undefined;
    args[name] = string.toLowerCase() === "true" ? value : JSON.parse(value);
    cursor = match.index + parameter.length;
  }
  if (body.slice(cursor).trim()) return undefined;
  return { action: "tool", tool, arguments: args };
}

export function parseToolCall(output: string): ResearchToolCall | undefined {
  const clean = output.trim();
  const text = (/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(clean)?.[1] ?? clean).trim();
  try {
    const parsed: Partial<ResearchToolCall> | undefined = text.startsWith("<") ? framedCall(text) : JSON.parse(text);
    if (!parsed || parsed.action !== "tool" || typeof parsed.tool !== "string" ||
      !parsed.arguments || typeof parsed.arguments !== "object" || Array.isArray(parsed.arguments)) return undefined;
    return { action: "tool", tool: parsed.tool, arguments: parsed.arguments };
  } catch {
    return undefined;
  }
}
