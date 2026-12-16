import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { checkPdf } from "./campus-download.js";
import { copyFile, lstat, mkdir, open, readFile, readdir, realpath, unlink } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ProjectLocalEntry, ProjectLocalReadResult } from "../src/shared/ipc.js";
import type { ProjectFileData, ProjectFileEntry } from "../src/shared/projectFiles.js";
import { atomicWriteJson } from "./atomic-file.js";

const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_LOCAL_FILE_BYTES = 64 * 1024 * 1024;
const LOCAL_FOLDERS_FILENAME = "project-local-folders.v1.json";
const mappingQueues = new Map<string, Promise<unknown>>();

export function projectFilePath(value: unknown, allowRoot = false): string {
  if (typeof value !== "string" || value.length > 1024)
    throw new Error("项目文件路径无效。");
  const path = value.replaceAll("\\", "/");
  if (allowRoot && path === "") return "";
  const parts = path.split("/");
  if (isAbsolute(path) || parts.some((part) =>
    !part || part === "." || part === ".." || /[\x00-\x1f<>:"|?*]/.test(part) ||
    /[ .]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))
    throw new Error("请使用项目内的相对文件路径，例如 Results/structure.sdf。");
  return parts.join("/");
}

const privateEntry = /^(?:\.git|\.svn|\.hg|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.env(?:\..*)?|\.venv|node_modules|__pycache__|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?|(?:credentials?|secrets?|passwords?|access[_-]?tokens?|api[_-]?keys?)(?:\..*)?|.*\.(?:key|p12|pfx|pem|kdbx))$/i;

export function localFilePath(value: unknown, allowRoot = false) {
  const path = projectFilePath(value, allowRoot);
  if (path.split("/").some(name => privateEntry.test(name) || /[\u202a-\u202e\u2066-\u2069]/u.test(name)))
    throw new Error("工作区禁止访问凭据、私有配置或保留目录。");
  return path;
}

/** The application archive and the user-selected working directory are separate. */
export class ProjectFileStore {
  constructor(private readonly dataRoot: string) {}

  private validateProjectID(projectID: string): string {
    if (typeof projectID !== "string" || !/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(projectID))
      throw new Error("项目标识无效。");
    return projectID;
  }

  private localFoldersPath(): string {
    return resolve(this.dataRoot, LOCAL_FOLDERS_FILENAME);
  }

  /** Commit approvals and changes of root in the same order across IPC requests. */
  serializeMapping<T>(work: () => Promise<T>): Promise<T> {
    const key = this.localFoldersPath();
    const previous = mappingQueues.get(key) ?? Promise.resolve();
    const task = previous.then(work);
    const settled = task.catch(() => undefined);
    mappingQueues.set(key, settled);
    void settled.then(() => {
      if (mappingQueues.get(key) === settled) mappingQueues.delete(key);
    });
    return task;
  }

  private async loadLocalFolderMap(): Promise<Record<string, string>> {
    try {
      const raw = JSON.parse(await readFile(this.localFoldersPath(), "utf8")) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new Error("项目本地文件夹映射格式无效。");
      const result: Record<string, string> = Object.create(null);
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(key) && typeof value === "string" && value.length > 0 && isAbsolute(value)) {
          result[key] = value;
        }
      }
      return result;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return Object.create(null);
      throw error;
    }
  }

  async getLocalFolder(projectID: string): Promise<string | null> {
    this.validateProjectID(projectID);
    const map = await this.loadLocalFolderMap();
    return map[projectID] ?? null;
  }

  async bindLocalFolder(projectID: string, directoryPath: string): Promise<string> {
    this.validateProjectID(projectID);
    if (typeof directoryPath !== "string" || !directoryPath.trim() || !isAbsolute(directoryPath))
      throw new Error("请选择有效的本地文件夹绝对路径。");
    const resolved = await realpath(directoryPath);
    const info = await lstat(resolved);
    if (!info.isDirectory()) throw new Error("所选路径不是文件夹。");
    await this.serializeMapping(async () => {
      const map = await this.loadLocalFolderMap();
      map[projectID] = resolved;
      await atomicWriteJson(this.localFoldersPath(), map);
    });
    return resolved;
  }

  async unbindLocalFolder(projectID: string): Promise<void> {
    this.validateProjectID(projectID);
    await this.serializeMapping(async () => {
      const map = await this.loadLocalFolderMap();
      if (!(projectID in map)) return;
      delete map[projectID];
      await atomicWriteJson(this.localFoldersPath(), map);
    });
  }

  async resolveRevealFolder(projectID: string): Promise<string> {
    const local = await this.getLocalFolder(projectID);
    if (local) {
      const info = await lstat(local).catch(() => undefined);
      if (info?.isDirectory()) return local;
    }
    return this.ensureRoot(projectID);
  }

  private isInsideRealRoot(boundReal: string, targetReal: string): boolean {
    const rel = relative(boundReal, targetReal);
    return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
  }

  async resolveBoundRoot(projectID: string): Promise<string | null> {
    const configured = await this.getLocalFolder(projectID);
    if (!configured) return null;
    const resolved = await realpath(configured).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!resolved) throw new Error("关联的本地文件夹不存在或已被移动，请重新关联。");
    if (relative(configured, resolved) !== "") throw new Error("工作文件夹指向已变化，请重新选择。");
    const info = await lstat(resolved);
    if (!info.isDirectory()) throw new Error("关联的本地路径不再是文件夹，请重新关联。");
    return resolved;
  }

  async locateLocal(boundReal: string, normalizedPath: string) {
    normalizedPath = projectFilePath(normalizedPath, true);
    const candidate = normalizedPath ? resolve(boundReal, ...normalizedPath.split("/")) : boundReal;
    if (!this.isInsideRealRoot(boundReal, candidate))
      throw new Error("文件路径超出当前项目关联的本地文件夹。");
    let current = boundReal;
    for (const name of normalizedPath.split("/").filter(Boolean)) {
      localFilePath(name);
      current = join(current, name);
      const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (!info) return undefined;
      if (info.isSymbolicLink() || (info.isFile() && info.nlink > 1))
        throw new Error("链接可能超出当前工作文件夹，已阻止访问。");
      if (current !== candidate && !info.isDirectory()) throw new Error("路径中的上级目录不是文件夹。");
    }
    const targetReal = await realpath(candidate).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!targetReal) return undefined;
    if (!this.isInsideRealRoot(boundReal, targetReal))
      throw new Error("文件路径超出当前项目关联的本地文件夹。");
    localFilePath(relative(boundReal, targetReal), true);
    if (relative(candidate, targetReal) !== "") throw new Error("文件路径与工作区实际路径不一致。");
    const info = await lstat(targetReal);
    return { targetReal, info };
  }

  async listLocal(projectID: string, directory = ""): Promise<ProjectLocalEntry[]> {
    this.validateProjectID(projectID);
    const normalized = projectFilePath(directory, true);
    const boundReal = await this.resolveBoundRoot(projectID);
    if (!boundReal) return [];
    const located = await this.locateLocal(boundReal, normalized);
    if (!located) throw new Error("关联的本地文件夹内不存在该子目录。");
    if (!located.info.isDirectory()) throw new Error("请选择关联文件夹内的子目录。");
    const items = await readdir(located.targetReal, { withFileTypes: true });
    if (items.length > 2000) throw new Error("此目录条目超过2000个，请使用更具体的子目录。");
    const entries: ProjectLocalEntry[] = [];
    for (const item of items) {
      // Ignore entries whose names are not valid relative segments (e.g. trailing dots or reserved names)
      let relativePath: string;
      try {
        relativePath = localFilePath([normalized, item.name].filter(Boolean).join("/"));
      } catch {
        continue;
      }
      const stat = await lstat(join(located.targetReal, item.name)).catch(() => undefined);
      if (!stat || stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1) ||
          (!stat.isFile() && !stat.isDirectory())) continue;
      entries.push({
        name: item.name,
        relativePath,
        kind: stat.isDirectory() ? "directory" : "file",
        size: stat.isDirectory() ? 0 : stat.size,
        updatedAt: Math.round(stat.mtimeMs),
      });
    }
    return entries.sort(
      (a, b) =>
        Number(b.kind === "directory") - Number(a.kind === "directory") ||
        a.name.localeCompare(b.name),
    );
  }

  async readLocal(projectID: string, relativePath: string): Promise<ProjectLocalReadResult> {
    this.validateProjectID(projectID);
    const normalized = projectFilePath(relativePath);
    const boundReal = await this.resolveBoundRoot(projectID);
    if (!boundReal) throw new Error("当前项目未关联本地文件夹。");
    const located = await this.locateLocal(boundReal, normalized);
    if (!located || !located.info.isFile())
      throw new Error("关联的本地文件夹内没有此文件。");
    if (located.info.size > MAX_LOCAL_FILE_BYTES)
      throw new Error("本地文件夹单次读取上限为 64 MiB。");
    const handle = await open(located.targetReal, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_LOCAL_FILE_BYTES)
        throw new Error("本地文件过大或无法读取（上限 64 MiB）。");
      const bytes = await handle.readFile();
      if (bytes.length > MAX_LOCAL_FILE_BYTES)
        throw new Error("本地文件在读取期间超过 64 MiB 上限，请重试。");
      return { path: normalized, bytes: new Uint8Array(bytes) };
    } finally {
      await handle.close();
    }
  }

  root(projectID: string): string {
    this.validateProjectID(projectID);
    return resolve(this.dataRoot, "Projects", projectID);
  }

  /** Bind a queue entry to the directory selected when the user submitted it. */
  async paperDestination(projectID:string) {
    const archive=this.root(projectID);
    const local=await this.resolveBoundRoot(projectID);
    const storage=local?"local" as const:"archive" as const;
    const stamp=createHash("sha256").update(JSON.stringify([projectID,storage,local??archive])).digest("hex");
    return {root:local??archive,storage,stamp};
  }

  async savePaper(projectID:string, stamp:string, label:string, bytes:Uint8Array, signal:AbortSignal) {
    if(!checkPdf(bytes))throw Error("保存失败，收到的文件不是完整 PDF。");
    return this.serializeMapping(async()=>{
      signal.throwIfAborted();
      const {root,storage,stamp:live}=await this.paperDestination(projectID);
      if (live!==stamp)throw Error("项目关联的目录已改变。请核对项目后重新提交，未写入新目录。");
      const title=label.normalize("NFKC").replace(/[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g," ")
        .replace(/\s+/g," ").trim().replace(/^\.+/,"").slice(0,92).trim() || "Article";
      const digest=createHash("sha256").update(bytes).digest("hex");
      const folder="论文";
      if(storage==="local"){
        const found=await this.locateLocal(root,folder);
        if(!found)await mkdir(join(root,folder));
        const dest=await this.locateLocal(root,folder);
        if(!dest?.info.isDirectory())throw Error("项目的论文目录不可用。");
      }
      for(let i=0;i<100;i++){
        signal.throwIfAborted();
        const path=localFilePath(folder+"/"+title+" "+digest.slice(0,8)+(i?" ("+i+")":"")+".pdf");
        let file=join(root,path);
        let exists=false;
        if(storage==="local"){
          const found=await this.locateLocal(root,path);
          exists=!!found;
        }else{
          const found=await this.locate(projectID,path,true);
          file=found.target;exists=!!found.info;
        }
        if(exists){
          const stat=await lstat(file);
          if(stat.isSymbolicLink()||!stat.isFile()||stat.nlink!==1)throw Error("论文目录存在同名链接或非文件。");
          if(stat.size===bytes.length && createHash("sha256").update(await readFile(file)).digest("hex")===digest)
            return {file,path,storage,digest};
          continue;
        }
        if(relative(join(root,folder),await realpath(join(root,folder)))!=="")throw Error("论文目录已改变，已取消保存。");
        const handle=await open(file,"wx");
        let completed=false;
        try{
          await handle.writeFile(bytes,{signal});
          await handle.sync();
          signal.throwIfAborted();
          completed=true;
        } finally {
          await handle.close();
          if(!completed)await unlink(file).catch(()=>undefined);
        }
        return {file,path,storage,digest};
      }
      throw Error("同名文件过多，请整理项目论文目录。");
    });
  }

  private async locate(projectID: string, path: string, createParents = false) {
    const root = this.root(projectID);
    const target = resolve(root, ...path.split("/"));
    const remainder = relative(root, target);
    if (remainder.startsWith(`..${sep}`) || remainder === ".." || isAbsolute(remainder))
      throw new Error("文件路径超出当前项目。");
    // Check each existing component before following it or making directories.
    const components = [resolve(this.dataRoot), join(this.dataRoot, "Projects"), root];
    let part = root;
    for (const name of path.split("/").slice(0, -1)) {
      if (!name) continue;
      part = join(part, name);
      components.push(part);
    }
    for (const directory of components) {
      const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (info?.isSymbolicLink() || (info && !info.isDirectory()))
        throw new Error("项目目录包含无法使用的链接或非目录文件。");
      if (!info && createParents) await mkdir(directory, { recursive: true });
    }
    const info = await lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (info?.isSymbolicLink()) throw new Error("项目文件不能是指向其他位置的链接。");
    return { target, info };
  }

  async list(projectID: string, directory = ""): Promise<ProjectFileEntry[]> {
    const path = projectFilePath(directory, true);
    const { target, info } = await this.locate(projectID, path);
    if (info && !info.isDirectory()) throw new Error("请选择项目内的文件夹。");
    const merged = new Map<string, ProjectFileEntry>();
    if (info) {
      const names = await readdir(target, { withFileTypes: true });
      if (names.length > 2000) throw new Error("此目录条目超过2000个，请使用更具体的子目录。");
      const internalEntries = await Promise.all(names.filter((name) => !name.isSymbolicLink()).map(async (item) => {
        const stat = await lstat(join(target, item.name));
        return {
          path: [path, item.name].filter(Boolean).join("/"),
          name: item.name,
          size: stat.size,
          directory: stat.isDirectory(),
        };
      }));
      for (const entry of internalEntries) merged.set(entry.path, entry);
    }
    const boundReal = await this.resolveBoundRoot(projectID).catch(() => null);
    if (boundReal) {
      const located = await this.locateLocal(boundReal, path);
      if (located) {
        if (!located.info.isDirectory()) {
          if (!info) throw new Error("请选择项目内的文件夹。");
        } else {
          const localEntries = await this.listLocal(projectID, path);
          for (const item of localEntries) {
            if (!merged.has(item.relativePath)) {
              merged.set(item.relativePath, {
                path: item.relativePath,
                name: item.name,
                size: item.size,
                directory: item.kind === "directory",
              });
            }
          }
        }
      }
    }
    return [...merged.values()].sort(
      (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name),
    );
  }

  async read(projectID: string, requested: string): Promise<ProjectFileData> {
    const path = projectFilePath(requested);
    const { target, info } = await this.locate(projectID, path);
    if (!info?.isFile()) {
      const boundReal = await this.resolveBoundRoot(projectID).catch(() => null);
      if (boundReal) {
        const located = await this.locateLocal(boundReal, path);
        if (located?.info.isFile()) {
          const local = await this.readLocal(projectID, path);
          return { path: local.path, name: basename(local.path), bytes: local.bytes };
        }
      }
      throw new Error("项目内没有此文件，请先列出项目文件。");
    }
    if (info.size > MAX_FILE_BYTES) throw new Error("此文件超过128MB，请通过对应工作区的大文件导入入口读取。");
    const handle = await open(target, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error("项目文件过大或无法读取。");
      const bytes = await handle.readFile();
      if (bytes.length > MAX_FILE_BYTES) throw new Error("项目文件在读取期间变大，请重试。");
      return { path, name: basename(target), bytes: new Uint8Array(bytes) };
    } finally { await handle.close(); }
  }

  async write(projectID: string, requested: string, bytes: Uint8Array) {
    const path = projectFilePath(requested);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_FILE_BYTES)
      throw new Error("导出内容无效或超过128MB。");
    const { target } = await this.locate(projectID, path, true);
    let handle;
    try { handle = await open(target, "wx"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error("项目内已存在同名文件，请换一个导出路径。");
      throw error;
    }
    let complete = false;
    try { await handle.writeFile(bytes); await handle.sync(); complete = true; }
    finally {
      await handle.close();
      if (!complete) await unlink(target).catch(() => undefined);
    }
    return { path, name: basename(target), bytesWritten: bytes.byteLength };
  }

  async import(projectID: string, sources: readonly string[]): Promise<ProjectFileEntry[]> {
    if (sources.length > 100) throw new Error("一次最多导入100个项目文件。");
    const entries: ProjectFileEntry[] = [];
    // Validate all inputs before copying the first one, so a bad later file leaves no partial batch.
    const inputs = await Promise.all(sources.map(async (source) => {
      const original = await realpath(source);
      const info = await lstat(original);
      if (!info.isFile() || info.size > MAX_FILE_BYTES)
        throw new Error(`${basename(source)} 不是可读取文件或超过128MB。`);
      return { source, original, info };
    }));
    const created: string[] = [];
    try {
    for (const { source, original, info } of inputs) {
      const name = basename(source), dot = name.lastIndexOf("."),
        stem = dot > 0 ? name.slice(0, dot) : name,
        extension = dot > 0 ? name.slice(dot) : "";
      let copied = false;
      for (let n = 0; n < 1000 && !copied; n++) {
        const path = projectFilePath(`Sources/${stem}${n ? ` (${n + 1})` : ""}${extension}`);
        const { target } = await this.locate(projectID, path, true);
        try { await copyFile(original, target, constants.COPYFILE_EXCL); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
          throw error;
        }
        created.push(target);
        entries.push({ path, name: basename(target), size: info.size, directory: false });
        copied = true;
      }
      if (!copied) throw new Error(`同名副本过多，未导入 ${name}。`);
    }
    } catch (error) {
      const cleanup = await Promise.allSettled(created.map((path) => unlink(path)));
      const retained = created.filter((_path, index) => cleanup[index].status === "rejected");
      if (retained.length) throw new Error(`导入未完成，部分本次副本清理失败：${retained.map((path) => relative(this.root(projectID), path)).join("、")}。原始文件未改动。`);
      throw error;
    }
    return entries;
  }

  async ensureRoot(projectID: string): Promise<string> {
    const { target } = await this.locate(projectID, "", true);
    await mkdir(target, { recursive: true });
    return target;
  }
}
