import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, opendir } from "node:fs/promises";
import { join } from "node:path";
import type {
  LocalChange, LocalChunk, LocalMatches, LocalPreview, LocalReceipt, LocalSearch, RecentTextEdit,
} from "../src/shared/localWorkspace.js";
import { atomicWriteFile } from "./atomic-file.js";
import { ProjectFileStore, localFilePath } from "./project-file-store.js";

const MiB = 1024 * 1024;
const CHUNK = 4 * MiB;
const textFile = /\.(?:txt|md|markdown|rst|csv|tsv|tab|dat|xy|xvg|xyz|mol|sdf|pdb|cif|inp|gjf|out|log|jsonl?|ndjson|ya?ml|toml|xml|tex|bib|py|r|jl|m|[cm]?js|[cm]?ts|jsx|tsx|vue|svelte|rs|go|java|c|cpp|h|hpp|cs|rb|swift|kt|css|html|sql|ini)$/i;
const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const changed = () => new Error("文件或工作目录已变化。请重新读取后再确认。");

type Pending = {
  projectID: string;
  root: string;
  path: string;
  kind: LocalChange["kind"];
  bytes: Uint8Array;
  revision?: string;
  originalHash?: string;
  undo?: {bytes:Uint8Array;before:string;after:string};
  expires: number;
};

function normalizeLines(text: string, newline: string) {
  return text.replace(/\r\n?|\n/g, newline);
}

function textValue(value: unknown, allowEmpty = false) {
  if (typeof value !== "string" || (!allowEmpty && !value.length) || value.includes("\0") ||
      value.length > 200_000 || /[\ud800-\udfff]/u.test(value)) throw new Error("请提供有效的文本内容，每次最多 20 万字符。");
  return value;
}

function decode(bytes: Uint8Array) {
  try {
    const text = new TextDecoder("utf-8", {fatal:true}).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch { /* Reject binary or incompatible encodings without writing. */ }
  throw new Error("此文件不是 UTF-8 文本，请通过对应工具处理。");
}

/** The renderer requests a preview. Only the exact bytes held here can be
 * committed, once, to the same project, folder and original file revision. */
export class LocalWorkspace {
  private readonly pending = new Map<string, Pending>();

  // Session-only. Never persist original content or expose undo identifiers to the model.
  private readonly history = new Map<string, {
    projectID:string;root:string;revision:string;expected:string;original:Uint8Array;edit:RecentTextEdit;
  }>();

  async recent(projectID:string):Promise<RecentTextEdit[]> {
    const root=await this.store.resolveBoundRoot(projectID);
    return [...this.history.values()].filter(v=>v.projectID===projectID&&v.root===root).reverse().map(v=>v.edit);
  }

  async undo(projectID:string,id:string) {
    return this.store.serializeMapping(async()=>{
      const item=this.history.get(id);
      if (!item || item.projectID!==projectID) throw Error("此操作已失效。");
      const {root,revision,expected,original,edit}=item;
      const check=async()=>{
        if(root!==await this.root(projectID))throw changed();
        const current=await this.readChunk(projectID,edit.path,0,revision);
        if(current.bytes.length!==current.size||digest(current.bytes)!==expected)throw changed();
      };
      await check();
      await atomicWriteFile(join(root,edit.path),original,{replace:true,beforeCommit:check});
      this.history.delete(id);
    });
  }

  constructor(private readonly store: ProjectFileStore) {}

  private async root(projectID: string) {
    const root = await this.store.resolveBoundRoot(projectID);
    if (!root) throw new Error("请先选择工作文件夹。");
    return root;
  }

  async readChunk(projectID: string, requested: string, offset: number, revision?: string): Promise<LocalChunk> {
    const path = localFilePath(requested);
    const root = await this.root(projectID);
    const target = await this.store.locateLocal(root, path);
    if (!target?.info.isFile()) throw new Error("工作文件夹中没有此文件。");
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > target.info.size || (offset > 0 && !revision))
      throw new Error("文件分段位置无效。");
    const handle = await open(target.targetReal, "r");
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.nlink !== 1 || info.ino !== target.info.ino || info.dev !== target.info.dev)
        throw changed();
      const stamp = digest(JSON.stringify([root, path, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs]));
      if (revision !== undefined && stamp !== revision) throw changed();
      const bytes = new Uint8Array(Math.min(CHUNK, info.size - offset));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
      const end = await handle.stat();
      if (bytesRead !== bytes.length || info.size !== end.size || info.mtimeMs !== end.mtimeMs || end.nlink !== 1)
        throw changed();
      return {path, bytes, size:info.size, revision:stamp};
    } finally { await handle.close(); }
  }

  /** Literal, bounded search. Names are the default. No shell or arbitrary regex. */
  async search(projectID: string, input: LocalSearch): Promise<LocalMatches> {
    if (!input || typeof input.query !== "string" || !input.query.trim() || input.query.length > 200 ||
        (input.inContent !== undefined && typeof input.inContent !== "boolean")) throw new Error("请指定要查找的文件名或文字。");
    const query = input.query.trim().toLowerCase();
    const root = await this.root(projectID);
    const folders = [localFilePath(input.directory ?? "", true)];
    const result: LocalMatches = {matches:[],partial:false,skipped:0};
    let remaining = 24 * MiB, visited = 0;
    for (let i = 0; i < folders.length; i++) {
      const folder = folders[i];
      const location = await this.store.locateLocal(root, folder);
      if (!location?.info.isDirectory()) {
        if (!i) throw new Error("找不到要搜索的子目录。");
        result.skipped++;
        continue;
      }
      const dir = await opendir(location.targetReal);
      for await (const entry of dir) {
        if (++visited > 10_000 || result.matches.length >= 80) return { ...result, partial:true };
        if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) continue;
        let path: string;
        try { path = localFilePath([folder,entry.name].filter(Boolean).join("/")); }
        catch { continue; }
        if (entry.isDirectory()) folders.push(path);
        const candidate = !input.inContent && entry.name.toLowerCase().includes(query);
        if (!candidate && (!input.inContent || !entry.isFile() || !textFile.test(entry.name))) continue;
        const item = await this.store.locateLocal(root,path).catch(() => undefined);
        if (!item) { result.skipped++; continue; }
        if (candidate) {
          result.matches.push({path,directory:entry.isDirectory()});
          continue;
        }
        if (item.info.size > 2 * MiB || item.info.size > remaining) { result.skipped++; continue; }
        remaining -= item.info.size;
        if (await this.root(projectID) !== root) throw changed();
        let contents: string;
        try { contents = decode((await this.readChunk(projectID,path,0)).bytes); }
        catch { result.skipped++; continue; }
        const lines = contents.split(/\r\n?|\n/);
        for (let line=0; line<lines.length; line++) {
          const at = lines[line].toLowerCase().indexOf(query);
          if (at < 0) continue;
          result.matches.push({path, line:line+1, excerpt:lines[line].slice(Math.max(0,at-60), at+query.length+80)});
          if (result.matches.length >= 80) return {...result,partial:true};
        }
      }
    }
    if (await this.root(projectID) !== root) throw changed();
    return result;
  }

  async prepare(projectID: string, change: LocalChange): Promise<LocalPreview> {
    if (!change || !["mkdir","create","edit"].includes(change.kind)) throw new Error("不支持的工作区操作。");
    const root = await this.root(projectID);
    const path = localFilePath(change.path);
    if (change.kind !== "mkdir" && !textFile.test(path))
      throw new Error("此工具只修改受支持的文本文件。二进制格式请使用专用工具导出。");
    const parts = path.split("/");
    const parents: string[] = [];
    for (let n=1; n<parts.length; n++) {
      const parent = parts.slice(0,n).join("/");
      const entry = await this.store.locateLocal(root, parent);
      if (!entry) parents.push(parent);
      else if (!entry.info.isDirectory()) throw new Error("上级路径不是文件夹。");
    }
    const target = await this.store.locateLocal(root, path);
    const ticket = randomUUID();
    const preview: LocalPreview = {ticket,kind:change.kind,path,folder:root,before:"",after:"",parents};
    let undo:Pending["undo"];
    let revision: string | undefined, originalHash: string | undefined, content = "";
    if (change.kind === "edit") {
      if (!target?.info.isFile()) throw new Error("找不到要修改的文件。");
      if (target.info.size > CHUNK) throw new Error("精确编辑支持 4 MiB 以内的 UTF-8 文本。");
      const original = await this.readChunk(projectID,path,0);
      if (original.size !== original.bytes.length) throw changed();
      revision = original.revision;
      originalHash = digest(original.bytes);
      const source = decode(original.bytes);
      const newline = source.includes("\r\n") ? "\r\n" : "\n";
      const before = normalizeLines(textValue(change.oldText),newline);
      const after = normalizeLines(textValue(change.newText,true),newline);
      const start = source.indexOf(before);
      if (start < 0 || start !== source.lastIndexOf(before))
        throw new Error("待替换的原文必须精确匹配一处，请重新读取并补充上下文。");
      if (before === after) throw new Error("修改前后内容一致。");
      undo={bytes:original.bytes,before,after};
      preview.before = before;
      preview.after = after;
      preview.line = source.slice(0,start).split("\n").length;
      const bom = original.bytes[0] === 239 && original.bytes[1] === 187 && original.bytes[2] === 191;
      content = (bom ? "\uFEFF" : "") + source.slice(0,start) + after + source.slice(start+before.length);
    } else {
      if (target) throw new Error("同名文件或目录已存在，未覆盖。修改已有文本请先读取原文。");
      if (change.kind === "create") content = preview.after = textValue(change.content,true);
    }
    if (root !== await this.root(projectID)) throw changed();
    for (const [id,item] of this.pending) if (item.expires <= Date.now() || item.projectID === projectID) this.pending.delete(id);
    this.pending.set(ticket,{projectID,root,path,kind:change.kind,revision,originalHash,undo,
      bytes:new TextEncoder().encode(content),expires:Date.now()+10*60_000});
    return preview;
  }

  async resolve(projectID: string, ticket: string, apply: boolean): Promise<LocalReceipt | null> {
    const item = this.pending.get(ticket);
    if (!item || item.projectID !== projectID) throw new Error("文件变更已过期，请重新发起。");
    this.pending.delete(ticket);
    if (apply !== true) return null;
    return this.store.serializeMapping(async () => {
      const {root,path,kind,bytes} = item;
      if (item.expires <= Date.now() || root !== await this.root(projectID)) throw changed();
      const parts = path.split("/");
      for (let n=1; n<parts.length; n++) {
        const parent = parts.slice(0,n).join("/");
        const dir = await this.store.locateLocal(root,parent);
        if (!dir && kind !== "edit") await mkdir(join(root,parent));
        else if (!dir?.info.isDirectory()) throw changed();
      }
      const current = await this.store.locateLocal(root,path);
      if (kind === "edit") {
        if (!current?.info.isFile() || current.info.size > CHUNK) throw changed();
        await this.readChunk(projectID,path,0,item.revision);
      } else if (current) throw changed();
      const destination = join(root,path);
      if (kind === "mkdir") {
        await mkdir(destination);
        return {kind,path};
      }
      await atomicWriteFile(destination,bytes,{
        replace:kind==="edit",
        beforeCommit:async()=>{
          if (root !== await this.root(projectID)) throw changed();
          const existing = await this.store.locateLocal(root,path);
          if (kind==="edit") {
            const current=await this.readChunk(projectID,path,0,item.revision);
            if (digest(current.bytes)!==item.originalHash) throw changed();
          }
          else if (existing) throw changed();
        },
      });
      if(item.undo && bytes.length<=CHUNK){
        // Recording history is optional. A locked file after commit must not report that the write failed.
        const current=await this.readChunk(projectID,path,0).catch(()=>undefined);
        const expected=digest(bytes);
        if(current&&current.size===bytes.length&&digest(current.bytes)===expected){
          for(const [id,h] of this.history)if(h.root===root&&h.edit.path===path)this.history.delete(id);
          const id=randomUUID();
          const clip=(s:string)=>s.length>3200?s.slice(0,3200)+"…":s;
          this.history.set(id,{projectID,root,expected,revision:current.revision,original:item.undo.bytes,
            edit:{id,time:Date.now(),path,before:clip(item.undo.before),after:clip(item.undo.after)}});
          let size=0;
          for(const [key,h] of [...this.history].reverse()){
            size+=h.original.length;
            if(size>16*MiB)this.history.delete(key);
          }
          while(this.history.size>10)this.history.delete(this.history.keys().next().value!);
        }
      }
      return {kind,path,bytesWritten:bytes.byteLength};
    });
  }
}
