import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { Ajv } from "ajv";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import { z } from "zod";
import { atomicWriteJson } from "./atomic-file.js";
import { ProjectFileStore } from "./project-file-store.js";
import { interpreter, rejected, runProjectScript, type Consent } from "./extension-process.js";
import {
  extensionKey,
  parseToolArgs,
  privateValue,
  type ExternalReply,
  type ExternalRequest,
  type ExternalTool,
  type ServiceInfo,
} from "../src/shared/extensions.js";

const argsSchema = z
  .array(
    z
      .string()
      .max(2048)
      .refine((v) => !v.includes("\0")),
  )
  .max(32);
const configSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(["example", "plugin", "stdio"]),
    file: z.string().max(2048),
    args: argsSchema,
    enabled: z.array(z.string().refine(extensionKey)).max(100),
  })
  .strict();
type Config = z.infer<typeof configSchema>;
type Registered = { info: Omit<ExternalTool, "enabled">; validate: ValidateFunction };
type Session = {
  client: Client;
  tools: Map<string, Registered>;
  ready: boolean;
  revision: number;
  signal: AbortController;
  busy?: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
type Live = { config: Config; session?: Session; issue?: string };
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim();
const keyOf = (server: string, name: string, input: unknown, description: string) =>
  "mcp_" +
  createHash("sha256")
    .update(JSON.stringify([server, name, input, description]))
    .digest("hex")
    .slice(0, 24);
const safeArgs = (args: unknown) => {
  const result = argsSchema.safeParse(args);
  if (
    !result.success ||
    result.data.some(
      (v) => privateValue(v) || /--?(?:api[-_]?key|secret|token|password|authorization)\b/i.test(v),
    )
  )
    throw Error("参数需为无凭据的字符串列表，最多 32 项。");
  return result.data;
};

/** Configurations are project-local. Live processes and approvals are never persisted. */
export class ExtensionHost {
  private readonly files: ProjectFileStore;
  private readonly projects = new Map<string, Promise<Live[]>>();
  private readonly running = new Map<string, AbortController>();
  private saving: Promise<void> = Promise.resolve();
  private disposed = false;
  constructor(
    private readonly root: string,
    private readonly resources: string,
    private readonly consent: Consent,
    private readonly changed: (project: string) => void = () => {},
  ) {
    this.files = new ProjectFileStore(root);
  }

  get example() {
    return join(this.resources, "extensions", "example.illuminate.mjs");
  }
  private configPath(project: string) {
    this.files.root(project);
    return join(this.root, "tool-services", project + ".json");
  }
  private async read(project: string): Promise<Live[]> {
    const path = this.configPath(project);
    let body: string;
    try {
      body = await readFile(path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    try {
      const configs = z.array(configSchema).max(24).parse(JSON.parse(body));
      if (new Set(configs.map((c) => c.id)).size !== configs.length) throw Error();
      return configs.map((config) => ({ config }));
    } catch {
      throw Error("本地扩展配置无法读取，已保留原文件。");
    }
  }
  private rows(project: string) {
    if (this.disposed) throw Error("工具服务已关闭。");
    let result = this.projects.get(project);
    if (!result) {
      result = this.read(project);
      this.projects.set(project, result);
      result.catch(() => this.projects.delete(project));
    }
    return result;
  }
  private async change(project: string, edit: (rows: Live[]) => Live[]) {
    const task = this.saving.then(async () => {
      const before = await this.rows(project);
      const next = edit(before);
      const path = this.configPath(project);
      const configs = next.map((row) => configSchema.parse(row.config));
      await mkdir(dirname(path), { recursive: true });
      await atomicWriteJson(path, configs);
      // Active SDK listeners keep a reference to their original session owner.
      const merged = next.map((row) => {
        const previous = before.find((item) => item.config.id === row.config.id);
        if (!previous) return row;
        previous.config = row.config;
        return previous;
      });
      before.splice(0, before.length, ...merged);
      this.changed(project);
    });
    this.saving = task.catch(() => undefined);
    return task;
  }
  private path(c: Config) {
    return c.kind === "example" ? this.example : c.file;
  }
  private info(row: Live): ServiceInfo {
    const { config: c, session: s } = row;
    const file = basename(this.path(c));
    return {
      id: c.id,
      kind: c.kind,
      label:
        c.kind === "example"
          ? "示例工具"
          : clean(file.replace(/(?:\.illuminate)?\.(?:m?js|cjs|py|exe)$/i, "")),
      file,
      state: !s ? "offline" : s.ready ? "connected" : "connecting",
      issue: row.issue,
      tools: s?.ready
        ? [...s.tools.values()].map((t) => ({ ...t.info, enabled: c.enabled.includes(t.info.key) }))
        : [],
    };
  }
  async list(project: string) {
    return (await this.rows(project)).map((r) => this.info(r));
  }

  async add(project: string, path: string | undefined, argv: string[]) {
    const args = safeArgs(argv);
    const file = path ? await realpath(path) : "";
    if (path && (!isAbsolute(file) || !(await stat(file)).isFile() || file.startsWith("\\\\")))
      throw Error("请选择本机工具程序。");
    if (file) interpreter(file, this.resources);
    const kind = !file ? "example" : file.endsWith(".illuminate.mjs") ? "plugin" : "stdio";
    if (kind !== "stdio" && args.length) throw Error("插件无需启动参数。");
    const config: Config = { kind, id: randomUUID(), file, args, enabled: [] };
    const item: Live = { config };
    await this.change(project, (rows) => {
      if (rows.length >= 24) throw Error("当前项目已添加 24 项服务。");
      if (rows.some((r) => r.config.file === file && JSON.stringify(r.config.args) === JSON.stringify(args)))
        throw Error("项目已添加此服务，可直接连接。");
      return [...rows, item];
    });
    return this.info(item);
  }
  private async find(project: string, id: string) {
    const row = (await this.rows(project)).find((r) => r.config.id === id);
    if (!row) throw Error("当前项目中没有此服务。");
    return row;
  }
  async enable(project: string, id: string, key: string, enabled: boolean) {
    if (typeof enabled !== "boolean" || !extensionKey(key)) throw Error("无效的工具设置。");
    await this.change(project, (rows) => {
      const item = rows.find((r) => r.config.id === id);
      if (!item?.session?.ready || !item.session.tools.has(key)) throw Error("工具列表已更新。");
      const keys = new Set(item.config.enabled.filter((k) => item.session!.tools.has(k)));
      if (enabled) keys.add(key);
      else keys.delete(key);
      // Preserve the session owner for change notifications.
      const next = item.config;
      const copy = { ...item, config: { ...next, enabled: [...keys] } };
      return rows.map((r) => (r === item ? copy : r));
    });
  }
  private async close(project: string, item: Live, issue?: string) {
    const session = item.session;
    item.session = undefined;
    item.issue = issue;
    if (session) {
      clearTimeout(session.timer);
      session.signal.abort();
      await session.client.close().catch(() => undefined);
    }
    this.changed(project);
  }
  async manage(project: string, id: string, action: "connect" | "disconnect" | "remove" | "refresh") {
    const row = await this.find(project, id);
    if (action === "remove") {
      await this.close(project, row);
      return this.change(project, (rows) => rows.filter((r) => r.config.id !== id));
    }
    if (action === "disconnect") return this.close(project, row);
    if (action === "refresh") {
      if (!row.session?.ready) throw Error("请先连接服务。");
      return this.discover(project, row, row.session);
    }
    if (action !== "connect" || row.session) throw Error("连接状态已变化，请刷新。");
    const c = row.config;
    const file = this.path(c);
    if (!isAbsolute(file) || file.startsWith("\\\\") || (await realpath(file).catch(() => "")) !== file)
      throw Error("程序路径变化，请重新添加。");
    const before = await stat(file, { bigint: true });
    if (!before.isFile()) throw Error("程序路径已变化，请重新添加。");
    const external = c.kind === "stdio";
    const program = interpreter(
      external ? file : join(this.resources, "extensions", "host.mjs"),
      this.resources,
    );
    const args = safeArgs(c.args);
    if (
      !(await this.consent(
        "连接本地工具服务",
        file +
          (args.length ? "\n参数 " + JSON.stringify(args) : "") +
          "\n\n程序会以当前系统账号运行，可能读写文件和访问网络。请确认程序及依赖来自可信来源。退出后不会自动启动。",
      ))
    )
      return;
    const after = await stat(file, { bigint: true });
    if (
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      (await realpath(file)) !== file
    )
      throw Error("程序在确认期间已变化，请重新连接。");
    if (this.disposed || (await this.find(project, id)) !== row || row.session) throw Error("服务已变更。");
    const transport = new StdioClientTransport({
      command: program.command,
      args: [...program.args, ...(external ? args : [file])],
      env: program.env,
      cwd: dirname(file),
      stderr: "ignore",
    });
    const client = new Client({ name: "illuminate", version: "0.29.0-alpha" }, { capabilities: {} });
    const session: Session = {
      client,
      tools: new Map(),
      ready: false,
      revision: 0,
      signal: new AbortController(),
    };
    row.session = session;
    row.issue = undefined;
    this.changed(project);
    client.onclose = () => {
      if (row.session !== session) return;
      clearTimeout(session.timer);
      session.signal.abort();
      row.session = undefined;
      row.issue = "工具服务已退出。";
      this.changed(project);
    };
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      if (row.session !== session) return;
      clearTimeout(session.timer);
      session.timer = setTimeout(() => void this.discover(project, row, session).catch(() => undefined), 180);
    });
    try {
      await client.connect(transport, { timeout: 12000, signal: session.signal.signal });
      if (!client.getServerCapabilities()?.tools) throw Error();
      await this.discover(project, row, session);
    } catch {
      if (row.session === session)
        await this.close(project, row, "无法连接。请检查程序路径、依赖及 MCP 标准输入输出支持。");
      throw Error("连接中断或服务未提供有效的 MCP 工具。");
    }
  }
  private async discover(project: string, row: Live, s: Session) {
    const epoch = ++s.revision;
    try {
      const all = new Map<string, Registered>(),
        names = new Set<string>();
      let cursor: string | undefined;
      const validation = {
        strict: false,
        allErrors: false,
        validateFormats: false,
        ownProperties: true,
        addUsedSchema: false,
      };
      const ajv = new Ajv2020(validation);
      const legacy = new Ajv(validation);
      for (let page = 0; page < 20; page++) {
        const result = await s.client.listTools(cursor ? { cursor } : {}, {
          signal: s.signal.signal,
          timeout: 10000,
        });
        for (const t of result.tools) {
          if (all.size >= 100 || !/^[-a-zA-Z0-9._]{1,128}$/.test(t.name) || names.has(t.name)) throw Error();
          names.add(t.name);
          const description = clean(t.description ?? "").slice(0, 450),
            label = clean(t.title ?? t.name).slice(0, 80);
          if (
            JSON.stringify(t.inputSchema).length > 32000 ||
            privateValue(JSON.stringify([label, description, t.inputSchema]))
          )
            throw Error();
          const key = keyOf(row.config.id, t.name, t.inputSchema, label + description);
          const info = { key, name: t.name, label, description, input: t.inputSchema };
          const validator = /draft-07/.test(String(t.inputSchema.$schema)) ? legacy : ajv;
          all.set(key, { info, validate: validator.compile(t.inputSchema) });
        }
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      if (cursor) throw Error();
      if (row.session !== s || epoch !== s.revision) return;
      s.tools = all;
      s.ready = true;
      row.issue = undefined;
      this.changed(project);
    } catch {
      if (row.session === s && epoch === s.revision)
        await this.close(project, row, "工具清单无效、超限或刷新超时，服务已断开。");
      throw Error("未能取得可用工具清单。");
    }
  }
  async execute(request: ExternalRequest): Promise<ExternalReply> {
    const { project, id } = request;
    this.files.root(project);
    if (typeof id !== "string" || !/^[\w-]{1,80}$/.test(id) || this.disposed) throw Error("无效的调用编号。");
    const tag = project + ":" + id;
    if (this.running.has(tag)) throw Error("此操作仍在进行。");
    const control = new AbortController();
    this.running.set(tag, control);
    try {
      if (request.kind === "script")
        return await runProjectScript(
          project,
          request.path,
          control.signal,
          this.files,
          this.resources,
          this.consent,
        );
      if (
        request.kind !== "tool" ||
        !["manual", "chat", "task"].includes(request.via) ||
        !extensionKey(request.key)
      )
        throw Error("调用格式无效。");
      const { key } = request;
      const rows = await this.rows(project);
      const row = rows.find((r) => r.session?.ready && r.session.tools.has(key));
      const session = row?.session;
      const entry = session?.tools.get(key);
      if (!row || !session || !entry || !row.config.enabled.includes(key))
        throw Error("工具未连接、未启用或不属于当前项目。");
      if (session.busy) throw Error("此服务正在执行另一项操作。");
      if (!request.args || typeof request.args !== "object" || Array.isArray(request.args))
        throw Error("参数应为 JSON 对象。");
      const args = parseToolArgs(JSON.stringify(request.args));
      if (!entry.validate(args))
        throw Error(
          "工具参数不符合要求 " +
            (entry.validate.errors?.[0]?.instancePath || entry.validate.errors?.[0]?.message || ""),
        );
      const signal = AbortSignal.any([control.signal, session.signal.signal]);
      session.busy = true;
      try {
        signal.throwIfAborted();
        if (
          !(await this.consent(
            "允许调用外部工具",
            this.path(row.config) +
              "\n" +
              entry.info.name +
              "\n" +
              JSON.stringify(args, null, 2) +
              (request.via === "chat"
                ? "\n\n结果可发送到当前对话模型。"
                : request.via === "task"
                  ? "\n\n结果可能供后续任务步骤使用。"
                  : "") +
              "\n外部程序具有本机账号权限。请核对参数后再允许。",
            signal,
          ))
        )
          return rejected;
        signal.throwIfAborted();
        if (row.session !== session || session.tools.get(key) !== entry || !row.config.enabled.includes(key))
          throw Error("审批期间工具状态已改变，未调用。");
        let result;
        try {
          result = CallToolResultSchema.parse(
            await session.client.callTool({ name: entry.info.name, arguments: args }, undefined, {
              signal,
              timeout: 45000,
            }),
          );
        } catch {
          signal.throwIfAborted();
          throw Error("工具超时、连接中断或返回格式错误。操作可能已发生，请先核对，不会自动重试。");
        }
        signal.throwIfAborted();
        const body =
          result.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n") || (result.structuredContent ? JSON.stringify(result.structuredContent) : "");
        if (!row.config.enabled.includes(key) || session.tools.get(key) !== entry)
          throw Error("工具已停用或发生变化，结果未转发，请核对操作记录。");
        if (!body.trim()) throw Error("工具未返回可显示的文本或结构化结果。");
        if (privateValue(body)) throw Error("输出可能含凭据，已阻止显示与转发。");
        return {
          text: body.length > 32000 ? body.slice(0, 32000) + "\n[输出已节选]" : body,
          failed: !!result.isError,
        };
      } finally {
        session.busy = false;
      }
    } finally {
      this.running.delete(tag);
    }
  }
  cancel(project: string, id: string) {
    this.running.get(project + ":" + id)?.abort();
  }
  dispose() {
    this.disposed = true;
    for (const c of this.running.values()) c.abort();
    for (const [project, rows] of this.projects)
      void rows.then((list) => Promise.all(list.map((r) => this.close(project, r)))).catch(() => undefined);
  }
}
