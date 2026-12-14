import { isToolMarkup } from "./researchToolCalls";

/** Display only an answer string while the JSON tool protocol is incomplete. */
export function workspaceReplyPreview(output: string): string {
  const clean = output.replace(/^\s*```(?:json)?\s*/i, "").trimStart();
  const match = /^\{\s*"answer"\s*:\s*"/.exec(clean);
  if (!match) return "";
  return partialJSONString(clean.slice(match[0].length));
}

export function researchReplyPreview(output: string): string {
  const clean = output.trimStart();
  if (!clean || clean.startsWith("{") || isToolMarkup(clean) ||
      /(?:^|\n)\s*(?:\x60{3}json\s*)?\{\s*"?(?:action|tool_calls|function_call)?\s*"?\s*:?[^\n]*$/i.test(clean)) return "";
  if (clean.startsWith("```")) {
    const newline = clean.indexOf("\n");
    if (newline < 0 && /^```(?:j(?:s(?:o(?:n)?)?)?)?\s*$/i.test(clean)) return "";
    const language = (newline < 0 ? clean : clean.slice(0, newline)).slice(3).trim();
    const body = newline < 0 ? "" : clean.slice(newline + 1).trimStart();
    if (language.toLowerCase() === "json" || isToolMarkup(body) || (!language && (!body || body.startsWith("{")))) return "";
  }
  // Actual Markdown code is visible; provider tool wrappers remain hidden.
  if (clean === "<" || /^<[｜|]/.test(clean) || isToolMarkup(clean)) return "";
  return output;
}

function partialJSONString(value: string): string {
  let result = "";
  for (let i = 0; i < value.length; i++) {
    const character = value[i];
    if (character === '"') break;
    if (character !== "\\") { result += character; continue; }
    const escaped = value[++i];
    if (!escaped) break;
    const replacements: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
    if (escaped === "u") {
      const hex = value.slice(i + 1, i + 5);
      if (!/^[0-9a-f]{4}$/i.test(hex)) break;
      result += String.fromCharCode(parseInt(hex, 16));
      i += 4;
    } else if (escaped in replacements) result += replacements[escaped];
    else break;
  }
  return result;
}
