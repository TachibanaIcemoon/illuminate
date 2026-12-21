import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { extname, join, relative } from "node:path";
import { realpath } from "node:fs/promises";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ExternalReply } from "../src/shared/extensions.js";
import { localFilePath, ProjectFileStore } from "./project-file-store.js";

export type Consent = (title: string, detail: string, signal?: AbortSignal) => Promise<boolean>;
export const rejected: ExternalReply = { text: "已取消，未执行。", cancelled: true };
export function interpreter(file: string, resources: string) {
  const ext = extname(file).toLowerCase();
  if (ext === ".py")
    return {
      command: join(resources, "atomic-runtime", "python.exe"),
      args: ["-u", file],
      env: { PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" } as Record<string, string>,
    };
  if ([".js", ".mjs", ".cjs"].includes(ext))
    return {
      command: process.execPath,
      args: [file],
      env: { ELECTRON_RUN_AS_NODE: "1" } as Record<string, string>,
    };
  if (ext === ".exe") return { command: file, args: [] as string[], env: {} as Record<string, string> };
  throw Error("请选择 Node.js、Python 或可执行程序。");
}

export async function runProjectScript(
  project: string,
  path: string,
  signal: AbortSignal,
  files: ProjectFileStore,
  resources: string,
  consent: Consent,
): Promise<ExternalReply> {
  signal.throwIfAborted();
  const name = localFilePath(path);
  if (!/\.(?:py|mjs|cjs|js)$/i.test(name)) throw Error("仅支持项目文件夹中的 .py、.js、.cjs 或 .mjs 脚本。");
  const root = await files.resolveBoundRoot(project);
  if (!root) throw Error("请先在对话中选择本地工作文件夹。");
  const target = join(root, name);
  const snapshot = async () => {
    const value = await files.readLocal(project, name);
    const actual = await realpath(target);
    if (
      actual !== target ||
      relative(root, actual).startsWith("..") ||
      root !== (await files.resolveBoundRoot(project))
    )
      throw Error("脚本路径或工作目录已变化，请重新选择。");
    return createHash("sha256").update(value.bytes).digest("hex");
  };
  const first = await snapshot();
  const engine = interpreter(target, resources);
  const title = /\.py$/i.test(name) ? "Python" : "Node.js";
  if (
    !(await consent(
      "运行本地脚本",
      title +
        " · " +
        target +
        "\n工作目录 " +
        root +
        "\n\n脚本及其依赖将以当前系统账号运行，可能读写其他目录或访问网络。仅运行你信任的代码。输出会显示在对应对话或任务中。",
      signal,
    ))
  )
    return rejected;
  if (first !== (await snapshot())) throw Error("确认期间脚本已修改，未执行。");
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(engine.command, engine.args, {
      shell: false,
      windowsHide: true,
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...getDefaultEnvironment(), ...engine.env },
    });
    const stdout: Buffer[] = [],
      stderr: Buffer[] = [];
    let size = 0,
      reason = "";
    const stop = (why: string) => {
      if (reason) return;
      reason = why;
      child.kill();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const cancel = () => stop("已停止脚本。");
    const timer = setTimeout(() => stop("脚本超过 60 秒，已请求停止。"), 60000);
    signal.addEventListener("abort", cancel, { once: true });
    const collect = (list: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > 512 * 1024) return stop("输出超过 512 KiB，已请求停止。请缩减输出。");
      list.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.once("error", () => {
      reason = "无法启动本地解释器，请检查运行环境。";
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const output = [
        Buffer.concat(stdout).toString("utf8").trim(),
        Buffer.concat(stderr).toString("utf8").trim(),
      ]
        .filter(Boolean)
        .join("\n");
      const body = output.length > 32000 ? output.slice(0, 32000) + "\n[输出已节选]" : output;
      const header = title + " · " + name + " · " + (reason || "退出码 " + (code ?? "未知"));
      resolve({ failed: !!reason || code !== 0, text: header + (body ? "\n" + body : "") });
    });
  });
}
