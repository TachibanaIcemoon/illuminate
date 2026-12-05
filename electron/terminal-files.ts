import { randomUUID } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { copyFile, link, rm, stat } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import type { FileEntry, SFTPWrapper, Stats } from "ssh2";
import type { SftpDirectory, SftpEntry, SftpUploadResult, TerminalTransfer } from "../src/shared/terminal.js";

export const remotePath = z.string().min(1).max(4096).regex(/^[^\u0000-\u001f\u007f]+$/u, "远端路径含无效字符。");
export const remoteName = z.string().min(1).max(255).regex(/^[^/\u0000-\u001f\u007f]+$/u, "输入文件名，文件名中不能包含斜杠或控制字符。")
  .refine((name) => name !== "." && name !== "..", "请输入有效的文件名。");

function operation<T>(start: (finish: (error: Error | null | undefined, result?: T) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("SFTP 操作超时。请刷新目录并检查连接。")), 25_000);
    const finish = (error: Error | null | undefined, value?: T) => {
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(value as T);
    };
    try { start(finish); } catch (error) { clearTimeout(timeout); reject(error); }
  });
}

const canonical = (sftp: SFTPWrapper, path: string) => operation<string>((done) => sftp.realpath(path, done));
const readStat = (sftp: SFTPWrapper, path: string) => operation<Stats>((done) => sftp.stat(path, done));
const fileMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

export function safeDownloadName(path: string): string {
  const name = posix.basename(path).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "");
  if (!name || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) return "SFTP-" + (name || "file");
  return name;
}

export async function listSftp(sftp: SFTPWrapper, path: string): Promise<SftpDirectory> {
  const resolved = await canonical(sftp, path);
  const files = await operation<FileEntry[]>((done) => sftp.readdir(resolved, done));
  const entries = files.filter((file) => file.filename !== "." && file.filename !== "..").map((file): SftpEntry => {
    const { attrs } = file;
    const mode = (attrs.mode ?? 0) & constants.S_IFMT;
    return {
      name: file.filename,
      kind: mode === constants.S_IFDIR ? "directory" : mode === constants.S_IFREG ? "file" : mode === constants.S_IFLNK ? "link" : "other",
      size: attrs.size, modifiedAt: attrs.mtime === undefined ? undefined : attrs.mtime * 1000,
    };
  }).sort((a, b) => Number(b.kind === "directory") - Number(a.kind === "directory") ||
    a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  return { path: resolved, entries };
}

async function requireEmptyPath(sftp: SFTPWrapper, path: string) {
  try {
    await operation<Stats>((done) => sftp.lstat(path, done));
  } catch (error) {
    if ((error as { code?: number }).code === 2) return;
    throw error;
  }
  throw new Error("远端已有同名文件或文件夹。");
}

export async function makeSftpDirectory(sftp: SFTPWrapper, directory: string, name: string) {
  const path = posix.join(await canonical(sftp, directory), name);
  await requireEmptyPath(sftp, path);
  await operation<void>((done) => sftp.mkdir(path, done));
}

export async function renameSftpFile(sftp: SFTPWrapper, directory: string, from: string, to: string) {
  if (from === to) return;
  const base = await canonical(sftp, directory);
  const destination = posix.join(base, to);
  await requireEmptyPath(sftp, destination);
  await operation<void>((done) => sftp.rename(posix.join(base, from), destination, done));
}

function transferMeter(
  initial: Omit<TerminalTransfer, "transferred">,
  notify: (progress: TerminalTransfer) => void,
  checkSize?: number,
) {
  let transferred = 0;
  let last = 0;
  notify({ ...initial, transferred });
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      transferred += chunk.length;
      const now = Date.now();
      if (now - last > 80 || transferred >= initial.total) {
        notify({ ...initial, transferred });
        last = now;
      }
      callback(null, chunk);
    },
    flush(callback) {
      if (checkSize !== undefined && transferred !== checkSize) {
        callback(new Error("传输期间文件大小发生变化，请重新传输。"));
      } else callback();
    },
  });
}

export async function uploadSftp(
  sftp: SFTPWrapper, directory: string, paths: string[], signal: AbortSignal, notify: (event: TerminalTransfer) => void,
): Promise<SftpUploadResult> {
  const uploaded: string[] = [];
  const failed: SftpUploadResult["failed"] = [];
  const base = await canonical(sftp, directory);
  for (let index = 0; index < paths.length && !signal.aborted; index++) {
    const path = paths[index];
    const file = basename(path);
    const temporary = posix.join(base, ".illuminate-" + randomUUID() + ".part");
    let handle: Buffer | undefined;
    let staged = false;
    try {
      const finalPath = posix.join(base, remoteName.parse(file));
      const info = await stat(path);
      if (!info.isFile()) throw new Error("请选择文件进行上传。");
      await requireEmptyPath(sftp, finalPath);
      signal.throwIfAborted();
      handle = await operation<Buffer>((done) => sftp.open(temporary, "wx", 0o600, done));
      staged = true;
      signal.throwIfAborted();
      const writer = sftp.createWriteStream(temporary, { handle, autoClose: false });
      const meter = transferMeter({ direction: "upload", file, total: info.size, index: index + 1, count: paths.length }, notify, info.size);
      await pipeline(createReadStream(path), meter, writer, { signal });
      await operation<void>((done) => sftp.close(handle!, done));
      handle = undefined;
      signal.throwIfAborted();
      await requireEmptyPath(sftp, finalPath);
      await operation<void>((done) => sftp.rename(temporary, finalPath, done));
      staged = false;
      uploaded.push(file);
    } catch (error) {
      if (!signal.aborted) failed.push({ file, message: fileMessage(error) });
    } finally {
      if (handle) await operation<void>((done) => sftp.close(handle!, done)).catch(() => undefined);
      if (staged) await operation<void>((done) => sftp.unlink(temporary, done)).catch(() => undefined);
    }
  }
  return { uploaded, failed, cancelled: signal.aborted };
}

export async function downloadSftp(
  sftp: SFTPWrapper, remote: string, destination: string, signal: AbortSignal, notify: (event: TerminalTransfer) => void,
) {
  const info = await readStat(sftp, remote);
  if (!info.isFile()) throw new Error("请选择可下载的远端文件。");
  signal.throwIfAborted();
  const name = basename(destination);
  const temporary = join(dirname(destination), ".illuminate-" + randomUUID() + ".part");
  try {
    const meter = transferMeter({ direction: "download", file: name, total: info.size ?? 0, index: 1, count: 1 }, notify, info.size);
    await pipeline(sftp.createReadStream(remote), meter, createWriteStream(temporary, { flags: "wx" }), { signal });
    signal.throwIfAborted();
    try { await link(temporary, destination); }
    catch (error) {
      if (!["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS", "EXDEV"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await copyFile(temporary, destination, constants.COPYFILE_EXCL);
    }
    return destination;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("本地已有同名文件，请选择另一个保存位置。");
    throw error;
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}
