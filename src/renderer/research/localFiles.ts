import type { ProjectFilesAPI } from "../../shared/ipc";
import type { LocalChange, LocalPreview } from "../../shared/localWorkspace";
import { knownKeys } from "../ai/toolContracts";
import type { LocalSource } from "../utils/fileSources";
import { argumentString } from "./context";
import type { ResearchToolCall } from "./types";

export type ReviewPreview = LocalPreview | {
  kind:"command"; folder:string; command:string; shell:string; ticket:string;
};
export type ReviewChange = (preview: ReviewPreview, signal: AbortSignal) => Promise<boolean>;

export const localFileTools = [
  "search_project_files", "analyze_project_file", "create_project_directory",
  "write_project_file", "edit_project_file",
] as const;

export const isLocalWrite = (name:string) =>
  name==="write_project_file" || name==="edit_project_file" || name==="create_project_directory";

export function asksForLocalFiles(question: string) {
  return /@"[^"]+"|(?:工作区|项目|当前|本地|这个|该|此|指定|选择|打开|切换|绑定|关联|列出|浏览|搜索|查看|读取|新建|创建|写入|保存到|保存为|编辑|修改|更新)(?:中|里|的|下|到|本地|工作|磁盘|一下|一个|\s)*(?:文件|目录)|(?:文件夹|目录)(?:里|下|中|内)|(?:写入|生成|读取|保存|编辑|修改|查看|分析|总结|查找|打开|新建|创建|更新).{0,100}\.(?:md|txt|csv|tsv|xlsx|docx|pdf|xyz|lammpstrj|dump|dcd|pdb|gro|mol2|cube|cub|fchk|cdxml|cdx|json|py|dat|log|yaml|yml)(?![a-z])|\b(?:workspace|local folder|directory)\b/i.test(question);
}

export function permitsLocalChange(question: string) {
  return /写|保存|建|新增|生成|导出|追加|改|替换|更新|修订|修复|整理|放到|放入|存为|存到|记录到|补充|添加|\b(?:save|write|edit|replace|create|mkdir|update|append|fix|export|add|change|modify)\b/i.test(question)
    && !/不要|别(?:再)?(?:写|改|动|建|存|更新)|不(?:要|用|必|需要|允许|能|许|可)(?:修改|写入|保存|创建|更改)|仅(?:解释|查看|预览|列出)|只读|只(?:看|解释|预览)|如何|怎么(?:样)?(?:写|改|建|存)|\b(?:do not|don't|read.only|how to)\b/i.test(question);
}

export function requestedChange(call: ResearchToolCall): LocalChange {
  const path=argumentString(call,"path",1024);
  const field=(key:string)=>{
    const value=call.arguments[key];
    if (typeof value!=="string") throw Error("缺少文本参数 "+key);
    return value;
  };
  switch(call.tool) {
    case "create_project_directory":
      knownKeys(call.arguments,["path"]);
      return {kind:"mkdir",path};
    case "write_project_file":
      knownKeys(call.arguments,["path","content"]);
      return {kind:"create",path,content:field("content")};
    case "edit_project_file":
      knownKeys(call.arguments,["path","oldText","newText"]);
      return {kind:"edit",path,oldText:field("oldText"),newText:field("newText")};
    default:throw Error("未知文件操作。");
  }
}

/** Reconstruct a browser-backed file in bounded IPC chunks, then use the
 * same format readers as drag-and-drop. A changed source cannot mix chunks. */
export async function localSource(files: ProjectFilesAPI, projectID: string, path: string, signal: AbortSignal): Promise<LocalSource> {
  const pieces: Blob[] = [];
  let offset = 0, revision: string | undefined;
  while (true) {
    signal.throwIfAborted();
    const page = await files.readLocalChunk(projectID,path,offset,revision);
    signal.throwIfAborted();
    if (revision && page.revision !== revision) throw Error("工作区文件已变化，请重新选择。");
    revision = page.revision;
    pieces.push(new Blob([page.bytes as BlobPart]));
    offset += page.bytes.length;
    if (offset === page.size) return {path:page.path,blob:new Blob(pieces)};
    if (!page.bytes.length || offset>page.size) throw Error("工作区文件分段不完整。");
  }
}

/** Character-based paging must not load a multi-gigabyte text file just to
 * read its header. Preserve the decoder across UTF-8 chunk boundaries. */
export async function readLocalText(files:ProjectFilesAPI, projectID:string, path:string, offset:number, limit:number, signal:AbortSignal) {
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let start=0, consumed=0, revision:string|undefined, text="";
  for (;;) {
    signal.throwIfAborted();
    const chunk=await files.readLocalChunk(projectID,path,start,revision);
    signal.throwIfAborted();
    revision=chunk.revision;
    start+=chunk.bytes.length;
    const done=start===chunk.size;
    if (start>chunk.size || (!done && !chunk.bytes.length)) throw Error("文件分段不完整。");
    let page:string;
    try { page=decoder.decode(chunk.bytes,{stream:!done}); }
    catch { throw Error("此文件不是 UTF-8 文本，请使用专用解析器。"); }
    if (page.includes("\0")) throw Error("此文件包含二进制内容，请使用专用解析器。");
    if (consumed+page.length>offset) text+=page.slice(Math.max(0,offset-consumed),offset+limit-consumed);
    consumed+=page.length;
    if (done || text.length>=limit) return JSON.stringify({path:chunk.path,offset,text,
      totalCharacters:done?consumed:undefined,hasMore:!done || consumed>offset+limit});
  }
}

export async function reviewAndWrite(
  files: ProjectFilesAPI, projectID:string, change: LocalChange, signal:AbortSignal,
  review:ReviewChange, checkActive:()=>void,
) {
  signal.throwIfAborted();
  checkActive();
  const preview=await files.prepareLocalChange(projectID,change);
  let sent=false;
  try {
    signal.throwIfAborted();
    checkActive();
    if (!await review(preview, signal)) return null;
    signal.throwIfAborted();
    checkActive();
    sent=true;
    const receipt=await files.resolveLocalChange(projectID,preview.ticket,true);
    if (!receipt) throw Error("未保存文件。");
    if (typeof window!=="undefined") window.dispatchEvent(new CustomEvent("illuminate:local-files-changed",{detail:{projectID}}));
    return receipt;
  } finally {
    if (!sent) await files.resolveLocalChange(projectID,preview.ticket,false).catch(()=>undefined);
  }
}
