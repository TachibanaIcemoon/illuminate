import { dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import { ProjectFileStore } from "./project-file-store.js";

export function registerProjectFileHandlers({ getMainWindow, services }: IPCHandlerOptions) {
  const store = () => new ProjectFileStore(services().store.root);
  const trusted = <T extends unknown[], R>(handler: (...args: T) => R) =>
    (event: IpcMainInvokeEvent, ...args: T): R => {
      const window = getMainWindow();
      if (!window || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame)
        throw new Error("无法从当前页面访问项目文件。");
      return handler(...args);
    };
  ipcMain.handle("project-files:list", trusted((projectID: string, directory?: string) => store().list(projectID, directory)));
  ipcMain.handle("project-files:read", trusted((projectID: string, path: string) => store().read(projectID, path)));
  ipcMain.handle("project-files:write", trusted((projectID: string, path: string, bytes: Uint8Array) => store().write(projectID, path, bytes)));
  ipcMain.handle("project-files:import", trusted(async (projectID: string) => {
    store().root(projectID);
    const result = await dialog.showOpenDialog(getMainWindow()!, {
      title: "导入项目文件", properties: ["openFile", "multiSelections"],
    });
    return result.canceled ? [] : store().import(projectID, result.filePaths);
  }));
  ipcMain.handle("project-files:reveal", trusted(async (projectID: string) => {
    const error = await shell.openPath(await store().ensureRoot(projectID));
    if (error) throw new Error(`无法打开项目文件夹：${error}`);
  }));
}
