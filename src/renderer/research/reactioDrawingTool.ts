import type { ProjectFilesAPI } from "../../shared/projectFiles";
import { createReactioDrawing, REACTIO_NAMESPACE } from "../chemistry/reactioDrawings";
import { knownKeys } from "../ai/toolContracts";
import type { ResearchToolCall } from "./types";
import { argumentString } from "./context";

const templateSmiles: Record<string, string> = {
  benzyne: "C1#CC=CC=C1", "o-benzyne": "C1#CC=CC=C1", "1,2-didehydrobenzene": "C1#CC=CC=C1",
  benzene: "c1ccccc1", pyridine: "n1ccccc1", furan: "o1cccc1", thiophene: "s1cccc1",
  cyclopropane: "C1CC1", cyclobutane: "C1CCC1", cyclopentane: "C1CCCC1", cyclohexane: "C1CCCCC1",
  cycloheptane: "C1CCCCCC1", cyclooctane: "C1CCCCCCC1", naphthalene: "c1ccc2ccccc2c1",
};
const commonSmiles: Record<string, string> = {
  苯炔: templateSmiles.benzyne, 邻苯炔: templateSmiles.benzyne, 邻位苯炔: templateSmiles.benzyne,
  本缺: templateSmiles.benzyne, 苯缺: templateSmiles.benzyne,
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

  const content = clean.slice(verb?.[0].length ?? 0).trim().replace(/^一下\s*(?:一个|一张|个)?\s*/u,"");
  const name = content.replace(/[。.!！?？]+$/u, "")
    .replace(/(?:\s*(?:的)?\s*(?:二维|2d)?\s*(?:分子结构式|分子结构|分子|结构式|结构|图稿)|\s+(?:ring|molecule|structure))$/iu, "")
    .trim().toLowerCase();
  if (Object.hasOwn(commonSmiles, name)) return call(commonSmiles[name],
    name === "苯" ? "苯环" : (name === "本缺" || name === "苯缺") ? "苯炔" : name);
  if (Object.hasOwn(templateSmiles, name)) return call(templateSmiles[name],
    name === "benzene" ? "苯环" : templateSmiles[name]===templateSmiles.benzyne ? "苯炔" : name);

  const explicit = /^(?:反应(?:式)?\s*(?:SMILES)?|SMILES)(?:\s*[:：]\s*|\s+)([\s\S]+)$/iu.exec(content);
  const value = (explicit?.[1] ?? content).trim().replace(/^`|`$/g, "");
  if (/^[^\s<>]+>[^\s<>]*>[^\s<>]+$/u.test(value)) return call(value, "反应式");
  if (explicit && value && /^[\[\]()A-Za-z0-9+\-=#@%/\\.*:|$&>,;\s]+$/u.test(value)) return call(value, "分子结构");
  if (/^(?=.*[BCNOFPSIcnopsb])[\[\]()A-Za-z0-9+\-=#@%/\\.*:]+$/.test(value) &&
    (/[()[\]0-9=#@+\-./\\]/.test(value) || /^[BCNOFPSIClBr]{1,150}$/.test(value)))
    return call(value, "分子结构");
  return undefined;
}

// Only remove a complete, positive 3D suffix. Never shorten a substituted
// molecule's name to the nearest known template.
const spatialSuffix = /(?:[\s,，、。;；+和及·]*)(?:(?:并且?|然后|再|同时|以及|顺便|还要|and)\s*)*(?:(?:请|帮我|给我|把它|将它|为它|为其|给它|给出|生成|创建|构建|绘制|画出?|显示|展示|打开|看看|转成|转换成|对应|相应|它|其|的|这个|一个|show|generate|build|create|its|the|a|in|as)\s*)*[·•]?\s*(?:3\s*D|三维|立体)(?:\s*(?:分子|空间|结构|模型|构象|图|预览|展示|给我|看一下|看看|一下|吧|structure|model|view))*\s*[!！。.?？]*$/iu;
const spatialPrefix = /^(?:(?:请|帮我|给我|麻烦|请你)\s*){0,3}(?:生成|画出?|创建|构建|显示|展示|绘制|给出|查看|打开|看看)\s*(?:一个|一张|个)?\s*(?:3\s*D|三维|立体)(?:模型|结构)?\s*(?:的|[:：])?\s*/iu;

export function moleculeBuild(smiles: string, title: string): ResearchToolCall {
  if (!smiles.trim() || smiles.includes(">")) throw Error("请为单个分子生成三维结构。");
  return {action:"tool",tool:"modeling_tool",arguments:{
    tool:"build_model",arguments:{kind:"molecule", parameters:{smiles, title, optimize:true}},
  }};
}

export function wantsSpatialModel(text:string) {
  return /3\s*D|三维|立体/iu.test(text)
    && !/(?:不要|别|无需|不用|不需|仅需二维|只画二维|only 2d|without 3d|do not)/iu.test(text)
    && (spatialSuffix.test(text.slice(-200)) || spatialPrefix.test(text));
}

export function refersToPreviousDrawing(text:string) {
  return text.length<=100 && wantsSpatialModel(text) && /^(?:(?:请|帮我|给我|我想|把|它|这个|刚才的|上一个|这张图|看下|看一下|看|转为|转成|再|生成|对应|的|展示|显示|构建|打开|一下|·|\s){0,20})(?:3\s*d|三维|立体)(?:模型|结构|图|预览|给我|看看|一下|吧|[?!。！？\s])*$/iu.test(text);
}

export function planStructureRequest(text:string, skill?:string) {
  if (skill && skill!=="draw" && skill!=="model") return;
  const topic=text.trim();
  const spatial=wantsSpatialModel(topic);
  const prefix=spatial && spatialPrefix.exec(topic);
  const suffix=spatial && spatialSuffix.exec(topic.slice(-200));
  const content=prefix ? topic.slice(prefix[0].length) : suffix ? topic.slice(0,-suffix[0].length) : topic;
  const draw=localReactioRequest(content,!!skill || !!prefix);
  if (!draw || (skill==="model" && draw.tool!=="reactio_draw")) return;
  if (draw.tool!=="reactio_draw" || (!spatial && skill!=="model")) return {draw};
  const smiles=String(draw.arguments.smiles);
  if (smiles.includes(">")) return;
  const model=moleculeBuild(smiles,String(draw.arguments.title));
  const combined=skill==="draw" || /二维|2\s*d|(?:[,，、;；+]|并|再|和|以及|同时|and)\s*(?:并|再|另|给|生成|构建|创建|画|展示|显示|对应|打开|[·•]|3\s*d|三维|show|build|generate|create)/iu.test(topic);
  return {draw: combined ? draw : undefined,model};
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
