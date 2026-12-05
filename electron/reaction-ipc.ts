import { dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { reactionChannels } from "../src/shared/reaction/ipc.js";
import { agentRequest } from "../src/shared/reaction/agents.js";
import { createProjectInput, projectCommand, projectVersion } from "../src/shared/reaction/project.js";
import { id } from "../src/shared/reaction/schema.js";
import { configurationFor } from "../src/shared/models.js";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import { atomicWriteFile } from "./atomic-file.js";
import { runReactionAgent } from "./reaction-agent.js";
import { MAX_REACTION_BYTES } from "./reaction-store.js";

const fileName = z.string().trim().min(1).max(100).regex(/^[^<>:"/\\|?*\u0000-\u001f]+$/)
  .refine((name) => !/[. ]$/.test(name) && !/^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)/i.test(name));
const format = z.enum(["csv", "json", "xlsx", "png"]);

export function registerReactionHandlers({ getMainWindow, services }: IPCHandlerOptions): void {
  function trustedWindow(event: IpcMainInvokeEvent) {
    const window = getMainWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame)
      throw new Error("反应研究请求来自未知页面。");
    return window;
  }

  const handle = (channel: (typeof reactionChannels)[keyof typeof reactionChannels],
    callback: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      trustedWindow(event);
      return callback(event, ...args);
    });
  };

  let activeAgent: { projectId: string; controller: AbortController } | undefined;
  handle(reactionChannels.list, () => services().reaction!.list());
  handle(reactionChannels.get, (_event, projectId) => services().reaction!.get(id.parse(projectId)));
  handle(reactionChannels.create, (_event, input) => services().reaction!.create(createProjectInput.parse(input)));
  handle(reactionChannels.apply, (_event, projectId, revision, command) => {
    const version = projectVersion.parse({ projectId, revision });
    return services().reaction!.apply(version.projectId, version.revision, projectCommand.parse(command));
  });
  handle(reactionChannels.restore, (_event, text) => services().reaction!.restore(z.string().min(1).max(MAX_REACTION_BYTES).parse(text)));
  handle(reactionChannels.agent, async (event, projectId, revision, input) => {
    const version = projectVersion.parse({ projectId, revision });
    const request = agentRequest.parse(input);
    if (activeAgent) throw new Error("已有反应研究智能体正在运行。");
    const controller = new AbortController();
    activeAgent = { projectId: version.projectId, controller };
    const cancel = () => controller.abort();
    event.sender.once("destroyed", cancel);
    event.sender.once("render-process-gone", cancel);
    try {
      const { store, vault, reaction } = services();
      const { preferences, papers } = await store.load();
      const source = request.source;
      if (source?.paperId && !papers.some((paper) => paper.id === source.paperId && paper.title === source.title))
        throw new Error("来源未在当前资料库中登记。");
      const provider = preferences.provider;
      const configuration = configurationFor(preferences, provider);
      return await runReactionAgent(reaction!, version.projectId, version.revision, request,
        { provider, configuration, apiKey: await vault.read(provider) }, controller.signal);
    } finally {
      activeAgent = undefined;
      event.sender.off("destroyed", cancel);
      event.sender.off("render-process-gone", cancel);
    }
  });
  handle(reactionChannels.cancelAgent, (_event, value) => {
    const projectId = id.parse(value);
    if (activeAgent?.projectId === projectId) activeAgent.controller.abort();
  });
  handle(reactionChannels.export, async (event, name, extension, bytes) => {
    const safeName = fileName.parse(name);
    const kind = format.parse(extension);
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_REACTION_BYTES)
      throw new Error("导出内容类型或大小无效。");
    const window = trustedWindow(event);
    const choice = await dialog.showSaveDialog(window, {
      title: "保存反应研究文件",
      defaultPath: join(services().store.root, safeName + "." + kind),
      filters: [{ name: kind.toUpperCase(), extensions: [kind] }],
    });
    if (choice.canceled || !choice.filePath) return false;
    trustedWindow(event);
    if (!choice.filePath.toLowerCase().endsWith("." + kind)) throw new Error("导出文件扩展名需要与所选格式一致。");
    const existing = await lstat(choice.filePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (existing) {
      if (!existing.isFile() || existing.isSymbolicLink()) throw new Error("请选择常规文件。");
      const answer = await dialog.showMessageBox(window, {
        type: "warning", message: "覆盖已存在的导出文件？", buttons: ["保留文件", "覆盖"], defaultId: 0, cancelId: 0,
      });
      if (answer.response !== 1) return false;
      trustedWindow(event);
      await atomicWriteFile(choice.filePath, bytes);
    } else {
      await writeFile(choice.filePath, bytes, { flag: "wx" });
    }
    return true;
  });
}
