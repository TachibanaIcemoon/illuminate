import { constants } from "node:fs";
import { copyFile, lstat, mkdir, open, readdir, realpath, unlink } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ProjectFileData, ProjectFileEntry } from "../src/shared/projectFiles.js";

const MAX_FILE_BYTES = 128 * 1024 * 1024;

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

/** Project working files are profile-local; no access to unrelated directories. */
export class ProjectFileStore {
  constructor(private readonly dataRoot: string) {}

  root(projectID: string): string {
    if (typeof projectID !== "string" || !/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(projectID))
      throw new Error("项目标识无效。");
    return resolve(this.dataRoot, "Projects", projectID);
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
    if (!info) return [];
    if (!info.isDirectory()) throw new Error("请选择项目内的文件夹。");
    const names = await readdir(target, { withFileTypes: true });
    if (names.length > 2000) throw new Error("此目录条目超过2000个，请使用更具体的子目录。");
    const entries = await Promise.all(names.filter((name) => !name.isSymbolicLink()).map(async (item) => {
      const stat = await lstat(join(target, item.name));
      return {
        path: [path, item.name].filter(Boolean).join("/"),
        name: item.name,
        size: stat.size,
        directory: stat.isDirectory(),
      };
    }));
    return entries.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
  }

  async read(projectID: string, requested: string): Promise<ProjectFileData> {
    const path = projectFilePath(requested);
    const { target, info } = await this.locate(projectID, path);
    if (!info?.isFile()) throw new Error("项目内没有此文件，请先列出项目文件。");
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
