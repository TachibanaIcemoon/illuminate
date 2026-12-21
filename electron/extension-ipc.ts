import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { copyFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join } from "node:path";
import { extensionChannels as channels, type ExternalRequest } from "../src/shared/extensions.js";
import type { ExtensionHost } from "./extension-host.js";
import type { IPCHandlerOptions } from "./ipc-handlers.js";

type Trust = <T extends unknown[], R>(
  fn: (e: IpcMainInvokeEvent, ...args: T) => R | Promise<R>,
) => (e: IpcMainInvokeEvent, ...args: T) => R | Promise<R>;
export function registerExtensions({ getMainWindow, services }: IPCHandlerOptions, trusted: Trust) {
  let current: { root: string; host: Promise<ExtensionHost> } | undefined;
  const window = (): BrowserWindow => {
    const value = getMainWindow();
    if (!value || value.isDestroyed()) throw Error("主窗口已关闭。");
    return value;
  };
  const host = () => {
    const root = services().store.root;
    if (current?.root === root) return current.host;
    if (current) void current.host.then((h) => h.dispose()).catch(() => undefined);
    const path = app.getAppPath();
    const resources = app.isPackaged
      ? process.resourcesPath
      : path.endsWith(".asar")
        ? dirname(path)
        : join(path, "resources");
    current = {
      root,
      host: import("./extension-host.js").then(
        ({ ExtensionHost }) =>
          new ExtensionHost(
            root,
            resources,
            async (message, detail, signal) => {
              signal?.throwIfAborted();
              const choice = await dialog.showMessageBox(window(), {
                type: "question",
                buttons: ["取消", "允许一次"],
                defaultId: 0,
                cancelId: 0,
                noLink: true,
                title: "illuminate · 本地工具",
                message,
                detail,
                signal,
              });
              return choice.response === 1 && !signal?.aborted;
            },
            (project) => {
              const main = getMainWindow();
              if (main && !main.isDestroyed() && !main.webContents.isDestroyed())
                main.webContents.send(channels.changed, project);
            },
          ),
      ),
    };
    return current.host;
  };
  ipcMain.handle(
    channels.list,
    trusted(async (_, project: string) => (await host()).list(project)),
  );
  ipcMain.handle(
    channels.add,
    trusted(async (_, project: string, example: boolean, args: string[]) => {
      if (example === true) return (await host()).add(project, undefined, []);
      const result = await dialog.showOpenDialog(window(), {
        title: "选择本地 MCP 服务或 illuminate 插件",
        properties: ["openFile"],
        filters: [{ name: "工具程序", extensions: ["exe", "js", "mjs", "cjs", "py"] }],
      });
      if (result.canceled || !result.filePaths.length) return;
      return (await host()).add(project, result.filePaths[0], args);
    }),
  );
  ipcMain.handle(
    channels.manage,
    trusted(async (_, project: string, id: string, action: Parameters<ExtensionHost["manage"]>[2]) =>
      (await host()).manage(project, id, action),
    ),
  );
  ipcMain.handle(
    channels.enable,
    trusted(async (_, project: string, id: string, key: string, enabled: boolean) =>
      (await host()).enable(project, id, key, enabled),
    ),
  );
  ipcMain.handle(
    channels.execute,
    trusted(async (_, request: ExternalRequest) => (await host()).execute(request)),
  );
  ipcMain.handle(
    channels.cancel,
    trusted(async (_, project: string, id: string) => (await host()).cancel(project, id)),
  );
  ipcMain.handle(
    channels.saveExample,
    trusted(async () => {
      const result = await dialog.showSaveDialog(window(), {
        title: "保存插件模板",
        defaultPath: "my-tools.illuminate.mjs",
        filters: [{ name: "illuminate 插件", extensions: ["mjs"] }],
      });
      if (result.canceled || !result.filePath) return false;
      if (!result.filePath.endsWith(".illuminate.mjs")) throw Error("请保留 .illuminate.mjs 后缀。");
      await copyFile((await host()).example, result.filePath, constants.COPYFILE_EXCL);
      return true;
    }),
  );
  return () => {
    if (current) void current.host.then((h) => h.dispose()).catch(() => undefined);
  };
}
