import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, readdir } from "node:fs/promises";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { HPLC_BYTES_LIMIT, HPLC_FILE_LIMIT, HPLC_SINGLE_LIMIT } from "../src/shared/hplc/ipc.js";

const execute = promisify(execFile);
const invalidWindowsPart = /[<>:"|?*\u0000-\u001f]|[. ]$/u;
const reservedWindowsPart = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu;

export function hplcRelativePath(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/");
  if (!path || path.length > 600 || isAbsolute(path) ||
    parts.some((part) => !part || part === "." || part === ".." || invalidWindowsPart.test(part) ||
      reservedWindowsPart.test(part))) throw new Error("不安全或无效的文件路径。");
  return parts.join("/");
}

export interface HplcInput { path: string; load(): Promise<Uint8Array>; size?: number }

export function hplcUploadBatch(inputs: readonly HplcInput[]) {
  if (!inputs.length || inputs.length > HPLC_FILE_LIMIT) throw new Error("每批支持导入 1–1,000 个文件。");
  if (inputs.some(({ size }) => (size ?? 0) > HPLC_SINGLE_LIMIT) ||
      inputs.reduce((total, { size }) => total + (size ?? 0), 0) > HPLC_BYTES_LIMIT) throw new Error("批次大小超过限制。");
  const files = inputs.map((input) => ({ ...input, path: hplcRelativePath(input.path) }));
  const firstPath = files[0].path;
  const first = files.length === 1 ? basename(firstPath, extname(firstPath)) : firstPath.split("/")[0];
  const title = files.length > 1 && !files.every(({ path }) => path.startsWith(first + "/"))
    ? first + " 等 " + files.length + " 个文件" : first;
  return { files, title };
}

export async function hplcFromDisk(path: string, name: string, result: HplcInput[]): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      await hplcFromDisk(join(path, entry.name), name ? name + "/" + entry.name : entry.name, result);
    }
  } else if (info.isFile()) {
    if (result.length >= HPLC_FILE_LIMIT) throw new Error("单批最多导入 1,000 个文件。");
    result.push({ path: name, size: info.size, load: () => loadLocalFile(path) });
  }
}

async function loadLocalFile(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > HPLC_SINGLE_LIMIT) throw new Error("文件类型无效或超过 64 MiB。");
  return readFile(path);
}

async function checkExtractedPath(directory: string, relative: string, size: number) {
  const parts = relative.split("/");
  let path = directory;
  for (let i = 0; i < parts.length; i++) {
    path = join(path, parts[i]);
    const info = await lstat(path);
    if (info.isSymbolicLink() || (i === parts.length - 1 ? !info.isFile() || info.size !== size || info.nlink > 1 : !info.isDirectory())) {
      throw new Error("解压内容与归档索引不符，或包含链接。");
    }
  }
  return path;
}

export async function expandHplcArchive(tool: string, archive: string, destination: string): Promise<HplcInput[]> {
  const cli = async (args: string[]) => {
    try {
      return (await execute(resolve(tool), args, {
        windowsHide: true, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: 90_000,
      })).stdout;
    } catch (error) {
      const diagnostic = error as { stderr?: string; message: string; code?: number | string };
      if (diagnostic.code === "ENOENT") throw new Error("此版本的归档运行时缺失，请重新解压或安装应用。");
      throw new Error("归档读取或解压失败" + (diagnostic.stderr ? "：" + diagnostic.stderr.trim().slice(0, 450) : "。"));
    }
  };
  const listing = await cli(["l", "-slt", "-ba", "-sccUTF-8", "--", archive]);
  const files = new Map<string, { path: string; size: number }>();
  const seen = new Set<string>();
  let total = 0;
  for (const block of listing.trim().split(/\r?\n\r?\n+/)) {
    const entries = block.split(/\r?\n/).map((line) => /^([^=]+?) = ?(.*)$/.exec(line));
    const data = new Map(entries.flatMap((entry) => entry ? [[entry[1], entry[2]] as const] : []));
    const name = data.get("Path");
    if (!name) continue;
    const path = hplcRelativePath(name.replace(/[/\\]+$/, ""));
    const key = path.normalize("NFC").toLowerCase();
    if (seen.has(key) || data.get("Encrypted") === "+" || data.get("Alternate Stream") === "+" ||
      data.get("Symbolic Link") || data.get("Hard Link") || data.get("Copy Link") ||
      /(?:^|\s)l[rwx-]{9}(?:\s|$)/i.test(data.get("Attributes") ?? "")) {
      throw new Error("归档存在重名、加密、数据流或链接，无法安全解压。");
    }
    seen.add(key);
    if (seen.size > HPLC_FILE_LIMIT * 2) throw new Error("归档条目超过 2,000 个。");
    if (data.get("Folder") === "+" || /^[D][A-Z_ ]*$/.test(data.get("Attributes") ?? "") || /[/\\]$/.test(name)) continue;
    const size = Number(data.get("Size"));
    if (!Number.isSafeInteger(size) || size < 0 || size > HPLC_SINGLE_LIMIT) throw new Error("归档条目无有效大小或超过 64 MiB。");
    total += size;
    if (files.size >= HPLC_FILE_LIMIT || total > HPLC_BYTES_LIMIT) throw new Error("归档展开超过 1,000 个文件或 256 MiB。");
    files.set(key, { path, size });
  }
  if (!files.size) throw new Error("归档没有可读取的文件。");
  await mkdir(destination);
  await cli(["x", "-y", "-aoa", "-spd", "-sccUTF-8", "-o" + destination, "--", archive]);
  const actual: HplcInput[] = [];
  await hplcFromDisk(destination, "", actual);
  if (actual.length !== files.size) throw new Error("解压后的文件数与归档索引不符。");
  const inputs: HplcInput[] = [];
  for (const { path, size } of files.values()) {
    const localPath = await checkExtractedPath(destination, path, size);
    inputs.push({ path, size, load: () => loadLocalFile(localPath) });
  }
  return inputs;
}
