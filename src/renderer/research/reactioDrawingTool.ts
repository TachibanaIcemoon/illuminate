import type { ProjectFilesAPI } from "../../shared/projectFiles";
import { createReactioDrawing, REACTIO_NAMESPACE } from "../chemistry/reactioDrawings";
import { knownKeys } from "../ai/toolContracts";
import type { ResearchToolCall } from "./types";
import { argumentString } from "./context";

const templateSmiles: Record<string, string> = {
  benzene: "c1ccccc1", pyridine: "n1ccccc1", furan: "o1cccc1", thiophene: "s1cccc1",
  cyclopropane: "C1CC1", cyclobutane: "C1CCC1", cyclopentane: "C1CCCC1", cyclohexane: "C1CCCCC1",
  cycloheptane: "C1CCCCCC1", cyclooctane: "C1CCCCCCC1", naphthalene: "c1ccc2ccccc2c1",
};
const commonSmiles: Record<string, string> = {
  苯: "c1ccccc1", 苯环: "c1ccccc1", 萘: "c1ccc2ccccc2c1", 吡啶: "n1ccccc1",
  呋喃: "o1cccc1", 噻吩: "s1cccc1", 环丙烷: "C1CC1", 环戊烷: "C1CCCC1", 环己烷: "C1CCCCC1",
  乙醇: "CCO", 甲醇: "CO", 乙醛: "CC=O", 丙酮: "CC(=O)C", 乙酸: "CC(=O)O",
  甲苯: "Cc1ccccc1", 苯酚: "Oc1ccccc1", 苯胺: "Nc1ccccc1",
};
const drawingVerb = /^(?:(?:请(?:你|您)?|麻烦(?:你|您)?|能不能)\s*)?(?:(?:帮我|给我)\s*)?(?:绘制|画出?|生成|新建)\s*(?:一个|一张|个|张)?\s*(?:(?:二维|2d)\s*)?|^(?:please\s+)?(?:draw|create|generate)\s+(?:(?:a|an|the)\s+)?(?:2d\s+)?/iu;

function call(smiles: string, title: string): ResearchToolCall {
  return { action: "tool", tool: "reactio_draw", arguments: { smiles, title } };
}

/** Complete SMILES and explicit project-file paths are handled locally. */
export function localReactioRequest(topic: string, drawingSkill = true): ResearchToolCall | undefined {
  const clean = topic.trim();
  const verb = drawingVerb.exec(clean);
  if (!verb && !drawingSkill) return undefined;
  const file = drawingSkill && /^(?:导入|打开|import)\s+([\s\S]+\.(?:cdx|cdxml))["']?$/iu.exec(clean);
  if (file) return { action: "tool", tool: "reactio_import", arguments: { path: file[1].trim().replace(/^["']/, "") } };

  const content = clean.slice(verb?.[0].length ?? 0).trim();
  const name = content.replace(/[。.!！?？]+$/u, "")
    .replace(/(?:\s*(?:的)?\s*(?:分子结构式|分子结构|分子|结构式|结构)|\s+(?:ring|molecule|structure))$/iu, "")
    .trim().toLowerCase();
  if (Object.hasOwn(commonSmiles, name)) return call(commonSmiles[name], name === "苯" ? "苯环" : name);
  if (Object.hasOwn(templateSmiles, name)) return call(templateSmiles[name], name === "benzene" ? "苯环" : name);

  const explicit = /^(?:反应(?:式)?\s*(?:SMILES)?|SMILES)(?:\s*[:：]\s*|\s+)([\s\S]+)$/iu.exec(content);
  const value = (explicit?.[1] ?? content).trim().replace(/^`|`$/g, "");
  if (/^[^\s<>]+>[^\s<>]*>[^\s<>]+$/u.test(value)) return call(value, "反应式");
  if (explicit && value && /^[\[\]()A-Za-z0-9+\-=#@%/\\.*:|$&>,;\s]+$/u.test(value)) return call(value, "分子结构");
  if (/^(?=.*[BCNOFPSIcnopsb])[\[\]()A-Za-z0-9+\-=#@%/\\.*:]+$/.test(value) &&
    (/[()[\]0-9=#@+\-./\\]/.test(value) || /^[BCNOFPSIClBr]{1,150}$/.test(value)))
    return call(value, "分子结构");
  return undefined;
}

export async function createReactioFromFile(projectID: string, file: File, signal: AbortSignal): Promise<string> {
  const result = await createReactioDrawing(projectID, file.name.replace(/\.(?:cdx|cdxml)$/i, ""), { file }, signal);
  return JSON.stringify({ saved: true, id: result.id, title: result.title, namespace: REACTIO_NAMESPACE });
}

export async function executeReactioDrawingTool(
  request: ResearchToolCall, projectID: string, projectFiles: ProjectFilesAPI | undefined, signal: AbortSignal,
): Promise<string> {
  if (request.tool === "reactio_import") {
    knownKeys(request.arguments, ["path"]);
    if (!projectFiles) throw new Error("请在桌面程序中导入项目文件。");
    const source = await projectFiles.read(projectID, argumentString(request, "path", 500));
    signal.throwIfAborted();
    return createReactioFromFile(projectID, new File([new Uint8Array(source.bytes).buffer], source.name), signal);
  }
  knownKeys(request.arguments, ["smiles", "title"]);
  const smiles = argumentString(request, "smiles", 20_000);
  const title = request.arguments.title === undefined ? (smiles.includes(">") ? "反应式" : "分子结构") : argumentString(request, "title", 120);
  const drawing = await createReactioDrawing(projectID, title, { smiles }, signal);
  return JSON.stringify({ saved: true, id: drawing.id, title: drawing.title, namespace: REACTIO_NAMESPACE,
    kind: smiles.includes(">") ? "reaction" : "molecule" });
}
