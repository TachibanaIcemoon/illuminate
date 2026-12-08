import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { atomicWriteJson } from "./atomic-file.js";
import type { SshProfile } from "../src/shared/terminal.js";

export const sessionID = z.uuid();
export const terminalInput = z.string().max(1024 * 1024);
const hostName = z.string().trim().min(1).max(255).regex(/^[\p{L}\p{N}._:%-]+$/u, "请输入主机名、IPv4 或 IPv6 地址。");
export const sshTarget = z.strictObject({
  label: z.string().trim().min(1).max(100),
  host: hostName,
  port: z.number().int().min(1).max(65535),
  username: z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001f\u007f]+$/u),
  auth: z.enum(["password", "key"]),
  keyPath: z.string().min(1).max(2048).refine(isAbsolute, "请使用文件选择器指定私钥。").optional(),
});
const optionalCwd = z
  .string()
  .max(2048)
  .refine((value) => !/[\u0000-\u001f]/.test(value), "工作目录路径无效。")
  .transform((value) => value.trim() || undefined)
  .optional();

export const terminalRequest = z.discriminatedUnion("type", [
  z.strictObject({
    id: sessionID,
    type: z.literal("local"),
    shell: z.enum(["powershell", "cmd"]),
    cwd: optionalCwd,
  }),
  z.strictObject({ id: sessionID, type: z.enum(["ssh", "sftp"]), target: sshTarget, secret: z.string().max(16384) }),
]);

export const terminalExecRequest = z.strictObject({
  id: z
    .string()
    .max(128)
    .optional()
    .transform((value) => (value && value.trim() ? value.trim() : undefined)),
  shell: z.enum(["powershell", "cmd"]).optional(),
  cwd: optionalCwd,
  command: z.string().trim().min(1, "终端命令不能为空。").max(65536),
  timeoutMs: z.number().finite().optional(),
});

export const terminalReadMaxChars = z.number().int().min(100).max(200_000).optional();
const profileSchema = sshTarget.extend({ id: sessionID });
const profilesFile = z.strictObject({ version: z.literal(1), profiles: z.array(profileSchema).max(200) });
const pinsFile = z.strictObject({
  version: z.literal(1),
  pins: z.record(z.string().max(300), z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/)),
});
const hostKey = (host: string, port: number) => JSON.stringify([host.toLowerCase(), port]);

async function loadJson<T>(path: string, schema: z.ZodType<T>, empty: T): Promise<T> {
  try { return schema.parse(JSON.parse(await readFile(path, "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty;
    throw new Error("终端连接配置无法读取。请核对配置文件 " + path, { cause: error });
  }
}

export class TerminalProfiles {
  private readonly profilePath: string;
  private readonly pinsPath: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(root: string) {
    this.profilePath = join(root, "Terminal", "hosts.json");
    this.pinsPath = join(root, "Terminal", "host-keys.json");
  }

  list(): Promise<SshProfile[]> {
    return loadJson(this.profilePath, profilesFile, { version: 1, profiles: [] }).then((value) => value.profiles);
  }

  save(input: unknown): Promise<SshProfile[]> {
    const profile = profileSchema.partial({ id: true }).parse(input);
    if (profile.auth === "key" && !profile.keyPath) throw new Error("请选择用于登录的私钥。");
    return this.serialize(async () => {
      const profiles = await this.list();
      if (profile.id && !profiles.some((item) => item.id === profile.id)) throw new Error("该连接已移除，请重新打开连接管理。");
      const next = [...profiles.filter((item) => item.id !== profile.id),
        { ...profile, id: profile.id ?? randomUUID(), keyPath: profile.auth === "key" ? profile.keyPath : undefined }]
        .sort((a, b) => a.label.localeCompare(b.label, "zh-CN", { numeric: true }));
      if (next.length > 200) throw new Error("最多保存 200 个 SSH 连接。");
      await atomicWriteJson(this.profilePath, { version: 1, profiles: next });
      return next;
    });
  }

  remove(input: unknown): Promise<SshProfile[]> {
    const id = sessionID.parse(input);
    return this.serialize(async () => {
      const next = (await this.list()).filter((profile) => profile.id !== id);
      await atomicWriteJson(this.profilePath, { version: 1, profiles: next });
      return next;
    });
  }

  async fingerprint(host: string, port: number): Promise<string | undefined> {
    return (await this.loadPins()).pins[hostKey(host, port)];
  }

  rememberFingerprint(host: string, port: number, fingerprint: string, previouslySeen: string | undefined): Promise<void> {
    return this.serialize(async () => {
      const current = await this.loadPins();
      const key = hostKey(host, port);
      if (current.pins[key] === fingerprint) return;
      if (current.pins[key] !== previouslySeen) throw new Error("该主机的指纹刚刚发生变更，请重新建立连接。");
      current.pins[key] = fingerprint;
      await atomicWriteJson(this.pinsPath, pinsFile.parse(current));
    });
  }

  private loadPins() {
    return loadJson(this.pinsPath, pinsFile, { version: 1, pins: {} });
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const task = this.queue.then(work);
    this.queue = task.catch(() => undefined);
    return task;
  }
}
