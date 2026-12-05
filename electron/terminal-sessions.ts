import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { Client, ConnectConfig, SFTPWrapper } from "ssh2";
import type { LocalShell, SshTarget, TerminalEvent, TerminalOpen, TerminalTransfer } from "../src/shared/terminal.js";

const require = createRequire(import.meta.url);
const maxSessions = 12;
const maxPrivateKeyBytes = 1024 * 1024;
export type VerifyHost = (target: SshTarget, fingerprint: string, isOpen: () => boolean) => Promise<boolean>;

interface Session {
  id: string;
  columns: number;
  rows: number;
  pending: string;
  timer?: ReturnType<typeof setTimeout>;
  dispose?: () => void;
  input?: (text: string) => void;
  resize?: (columns: number, rows: number) => void;
  ssh?: Client;
  sftp?: Promise<SFTPWrapper>;
  transfer?: AbortController;
}

function shellCommand(shell: LocalShell): { file: string; args: string[] } {
  if (process.platform !== "win32") throw new Error("当前桌面版的本地终端面向 Windows。");
  const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  return shell === "cmd" ? { file: join(system, "cmd.exe"), args: ["/d"] }
    : { file: join(system, "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoLogo", "-NoProfile"] };
}

async function readPrivateKey(path: string): Promise<Buffer> {
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxPrivateKeyBytes) throw new Error("私钥文件不可读或超过 1 MiB。");
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== buffer.length) throw new Error("读取私钥时文件内容发生变化，请重新选择。");
    return buffer;
  } finally {
    await handle.close();
  }
}

export class TerminalSessions {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly send: (event: TerminalEvent) => void) {}

  async open(request: TerminalOpen, verifyHost: VerifyHost): Promise<void> {
    if (this.sessions.has(request.id)) throw new Error("终端标签已经打开。");
    if (this.sessions.size >= maxSessions) throw new Error("最多同时打开 12 个终端会话。");
    const session: Session = { id: request.id, columns: 80, rows: 24, pending: "" };
    this.sessions.set(request.id, session);
    try {
      if (request.type === "local") this.openLocal(session, request.shell);
      else await this.openSSH(session, request.target, request.secret, request.type === "sftp", verifyHost);
      if (this.isLive(session)) this.send({ id: session.id, type: "ready" });
    } catch (error) {
      this.finish(session);
      throw error;
    }
  }

  input(id: string, text: string) {
    this.sessions.get(id)?.input?.(text);
  }

  resize(id: string, columns: number, rows: number) {
    const session = this.sessions.get(id);
    if (!session || (session.columns === columns && session.rows === rows)) return;
    session.columns = columns;
    session.rows = rows;
    session.resize?.(columns, rows);
  }

  close(id: string) {
    const session = this.sessions.get(id);
    if (session) this.finish(session, { id, type: "closed" });
  }

  closeAll() {
    for (const session of this.sessions.values()) this.finish(session);
  }

  cancelTransfer(id: string) {
    this.sessions.get(id)?.transfer?.abort();
  }

  sftp(id: string): Promise<SFTPWrapper> {
    const session = this.sessions.get(id);
    const client = session?.ssh;
    if (!session || !client) throw new Error("请在已连接的 SSH 标签页打开 SFTP。");
    if (session.sftp) return session.sftp;
    const pending = new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((error, channel) => {
        if (error) { reject(error); return; }
        if (!this.isLive(session)) {
          channel.end();
          reject(new Error("SSH 会话已断开。"));
          return;
        }
        const clear = () => { if (session.sftp === pending) session.sftp = undefined; };
        channel.once("close", clear);
        channel.once("end", clear);
        channel.once("error", clear);
        resolve(channel);
      });
    });
    session.sftp = pending;
    void pending.catch(() => { if (session.sftp === pending) session.sftp = undefined; });
    return pending;
  }

  async transfer<T>(
    id: string,
    work: (sftp: SFTPWrapper, signal: AbortSignal, progress: (event: TerminalTransfer) => void) => Promise<T>,
  ): Promise<T> {
    const session = this.sessions.get(id);
    if (!session?.ssh) throw new Error("SSH 会话已断开。");
    if (session.transfer) throw new Error("此连接已有文件正在传输。");
    const controller = new AbortController();
    session.transfer = controller;
    try {
      const sftp = await this.sftp(id);
      controller.signal.throwIfAborted();
      return await work(sftp, controller.signal, (progress) => {
        if (this.isLive(session)) this.send({ id, type: "transfer", progress });
      });
    } finally {
      if (session.transfer === controller) session.transfer = undefined;
    }
  }

  private isLive(session: Session) {
    return this.sessions.get(session.id) === session;
  }

  private output(session: Session, text: string) {
    if (!text || !this.isLive(session)) return;
    session.pending += text;
    if (session.pending.length >= 64 * 1024) this.flush(session);
    else session.timer ??= setTimeout(() => this.flush(session), 12);
  }

  private flush(session: Session) {
    clearTimeout(session.timer);
    session.timer = undefined;
    const text = session.pending;
    session.pending = "";
    if (text) this.send({ id: session.id, type: "output", text });
  }

  private finish(session: Session, event?: TerminalEvent) {
    if (!this.isLive(session)) return;
    this.sessions.delete(session.id);
    this.flush(session);
    session.transfer?.abort();
    try { session.dispose?.(); } catch { /* the process or stream may already be closed */ }
    if (event) this.send(event);
  }

  private openLocal(session: Session, shell: LocalShell) {
    const { file, args } = shellCommand(shell);
    const entry = require.resolve("node-pty").replace(/([/\\])app\.asar([/\\])/, "$1app.asar.unpacked$2");
    const { spawn } = require(entry) as typeof import("node-pty");
    const child = spawn(file, args, { cwd: homedir(), cols: session.columns, rows: session.rows,
      name: "xterm-256color", useConptyDll: true, env: { ...process.env, TERM: "xterm-256color" } });
    session.dispose = () => child.kill();
    session.input = (text) => child.write(text);
    session.resize = (columns, rows) => child.resize(columns, rows);
    child.onData((text) => this.output(session, text));
    child.onExit(({ exitCode }) => {
      session.dispose = undefined;
      this.finish(session, { id: session.id, type: "closed", message: "本地终端已退出 · " + exitCode });
    });
  }

  private async openSSH(session: Session, target: SshTarget, secret: string, filesOnly: boolean, verifyHost: VerifyHost) {
    const { Client } = require("ssh2") as typeof import("ssh2");
    const client = new Client();
    let privateKey: Buffer | undefined;
    try {
      if (target.auth === "key") {
        if (!target.keyPath) throw new Error("请选择用于登录的 SSH 私钥。");
        privateKey = await readPrivateKey(target.keyPath);
      } else if (!secret.length) throw new Error("请输入 SSH 登录密码。");
      if (!this.isLive(session)) return;
      const verification = { message: "" };
      const config: ConnectConfig = {
        host: target.host, port: target.port, username: target.username,
        ...(privateKey ? { privateKey, passphrase: secret || undefined } : { password: secret }),
        readyTimeout: 75_000, keepaliveInterval: 20_000, keepaliveCountMax: 3,
        hostVerifier: (key: Buffer, confirm: (ok: boolean) => void) => {
          const fingerprint = "SHA256:" + createHash("sha256").update(key).digest("base64").replace(/=+$/, "");
          void verifyHost(target, fingerprint, () => this.isLive(session)).then((accepted) => {
            if (!accepted) verification.message = "SSH 主机指纹未确认，连接已取消。";
            confirm(accepted && this.isLive(session));
          }, (error: unknown) => {
            verification.message = error instanceof Error ? error.message : "SSH 主机指纹验证失败。";
            confirm(false);
          });
        },
      };
      await new Promise<void>((resolve, reject) => {
        let established = false;
        session.dispose = () => client.destroy();
        client.on("error", (error) => {
          const message = verification.message || error.message;
          if (!established) reject(new Error(message));
          else this.finish(session, { id: session.id, type: "error", message });
        });
        client.on("close", () => {
          if (!established) reject(new Error(verification.message || "SSH 连接在登录完成前断开。"));
          else this.finish(session, { id: session.id, type: "closed", message: "SSH 连接已结束。" });
        });
        client.once("ready", () => {
          if (!this.isLive(session)) { reject(new Error("SSH 连接已取消。")); return; }
          if (filesOnly) {
            session.ssh = client;
            void this.sftp(session.id).then(() => {
              if (!this.isLive(session)) { reject(new Error("SFTP 连接已取消。")); return; }
              established = true;
              resolve();
            }, reject);
            return;
          }
          client.shell({ term: "xterm-256color", cols: session.columns, rows: session.rows }, (error, channel) => {
            if (error) { reject(error); return; }
            if (!this.isLive(session)) {
              channel.destroy();
              reject(new Error("SSH 连接已取消。"));
              return;
            }
            const out = new StringDecoder("utf8");
            const err = new StringDecoder("utf8");
            channel.on("data", (chunk: Buffer) => this.output(session, out.write(chunk)));
            channel.stderr.on("data", (chunk: Buffer) => this.output(session, err.write(chunk)));
            channel.on("error", (error: Error) => this.finish(session, { id: session.id, type: "error", message: error.message }));
            channel.on("close", (code?: number) => {
              this.output(session, out.end() + err.end());
              this.finish(session, { id: session.id, type: "closed",
                message: code === undefined ? "远端终端已退出。" : "远端终端已退出 · " + code });
            });
            session.ssh = client;
            session.input = (text) => { channel.write(text); };
            session.resize = (columns, rows) => channel.setWindow(rows, columns, 0, 0);
            established = true;
            resolve();
          });
        });
        client.connect(config);
      });
    } finally {
      privateKey?.fill(0);
    }
  }
}
