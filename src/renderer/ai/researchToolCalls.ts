import type { ResearchToolCall } from "../research/types";

const marker = "[｜|]{1,2}DSML[｜|]{1,2}\\s*";
const envelope = new RegExp(
  `^<${marker}(calls|function_calls)\\s*>\\s*<${marker}invoke\\s+name="([a-z][a-z0-9_]{0,79})"\\s*>([\\s\\S]*?)</${marker}invoke\\s*>\\s*</${marker}\\1\\s*>$`,
  "i",
);
const parameterTag = `<${marker}parameter\\s+name="([a-z][a-z0-9_]{0,79})"\\s+string="(true|false)"\\s*>([\\s\\S]*?)</${marker}parameter\\s*>`;

export function isToolMarkup(output: string): boolean {
  return /<\/?(?:function_calls\b|tool_call\b|[｜|]+DSML)|"action"\s*:\s*"tool"|"tool_calls"\s*:|"function_call"\s*:/i.test(output);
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

function object(value: unknown): value is Record<string,unknown> {
  return !!value && typeof value==="object" && !Array.isArray(value);
}

/** Accept only one complete envelope. Don't mine arbitrary text or examples
 * for commands, or turn a malformed batch into a partially executed plan. */
export function parseToolCall(output: string): ResearchToolCall | undefined {
  if (output.length > 200_000) return;
  const clean = output.trim();
  const text = (/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(clean)?.[1] ?? clean).trim();
  try {
    if (text.startsWith("<")) return framedCall(text);
    const parsed: unknown = JSON.parse(text);
    if (!object(parsed)) return;
    let name: unknown, args:unknown;
    if (parsed.action==="tool" && Object.keys(parsed).every(k=>["action","tool","arguments"].includes(k))) {
      name=parsed.tool;
      args=parsed.arguments;
    } else if (Object.keys(parsed).length===1 && (parsed.tool_calls || parsed.function_call)) {
      let fn=parsed.function_call;
      if (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length===1) {
        const entry = parsed.tool_calls[0];
        if (!object(entry) || entry.type!=="function") return;
        fn=entry.function;
      }
      if (!object(fn) || !Object.keys(fn).every(k=>k==="name" || k==="arguments")) return;
      name=fn.name;
      args=fn.arguments;
    } else return;
    if (typeof name!=="string" || !/^[a-z][a-z0-9_]{0,79}$/.test(name)) return;
    if (typeof args==="string") args=JSON.parse(args);
    if (!object(args)) return;
    return {action:"tool", tool:name, arguments:args};
  } catch {
    return undefined;
  }
}

/** Some providers emit a one-line drawing announcement followed by a tool.
 * This exception is deliberately limited to an explicit molecular drawing
 * request. It can never authorize a shell, file edit or unrelated action. */
export function drawingAfterAnnouncement(output:string, question:string):ResearchToolCall|undefined {
  if (!/(?:画|绘制|绘图|生成.{0,32}(?:结构|分子)|\bdraw\b)/i.test(question) ||
      /(?:不要|不必|不用|别画|示例|举例|格式|解释|代码|怎么|如何|example|do not|don't|how to)/i.test(question)) return;
  const match=/^(?:我会|我将|我来|好的[，,]|I'll |I will )[^\r\n{}<>]{1,140}\r?\n\s*([\s\S]+)$/i.exec(output.trim());
  if (!match) return;
  const call=parseToolCall(match[1]);
  if (call?.tool!=="reactio_draw" || typeof call.arguments.smiles!=="string" ||
      Object.keys(call.arguments).some(k=>k!=="title" && k!=="smiles")) return;
  return call;
}
