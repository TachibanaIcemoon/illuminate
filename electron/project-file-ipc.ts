import { dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { projectFileChannels } from "../src/shared/ipc.js";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import { ProjectFileStore } from "./project-file-store.js";
import { LocalWorkspace } from "./local-workspace.js";
import type { LocalChange, LocalSearch } from "../src/shared/localWorkspace.js";

export function registerProjectFileHandlers({ getMainWindow, services }: IPCHandlerOptions) {
  const store = () => new ProjectFileStore(services().store.root);
  let workspace: {root:string; files:LocalWorkspace} | undefined;
  function local() {
    const root = services().store.root;
    if (!workspace || workspace.root !== root) workspace = { root, files:new LocalWorkspace(store()) };
    return workspace.files;
  }
  const trusted = <T extends unknown[], R>(handler: (...args: T) => R) =>
    (event: IpcMainInvokeEvent, ...args: T): R => {
      const window = getMainWindow();
      if (!window || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame)
        throw new Error("无法从当前页面访问项目文件。");
      return handler(...args);
    };
  ipcMain.handle(projectFileChannels.list, trusted((projectID: string, directory?: string) => store().list(projectID, directory)));
  ipcMain.handle(projectFileChannels.read, trusted((projectID: string, path: string) => store().read(projectID, path)));
  ipcMain.handle(projectFileChannels.write, trusted((projectID: string, path: string, bytes: Uint8Array) => store().write(projectID, path, bytes)));
  ipcMain.handle(projectFileChannels.import, trusted(async (projectID: string) => {
    store().root(projectID);
    const result = await dialog.showOpenDialog(getMainWindow()!, {
      title: "导入项目文件", properties: ["openFile", "multiSelections"],
    });
    return result.canceled ? [] : store().import(projectID, result.filePaths);
  }));
  ipcMain.handle(projectFileChannels.reveal, trusted(async (projectID: string) => {
    const error = await shell.openPath(await store().ensureRoot(projectID));
    if (error) throw new Error(`无法打开项目文件夹：${error}`);
  }));
  ipcMain.handle(projectFileChannels.getLocalFolder, trusted((projectID: string) => store().getLocalFolder(projectID)));
  ipcMain.handle(projectFileChannels.pickLocalFolder, trusted(async (projectID: string) => {
    const currentStore = store();
    const existing = await currentStore.getLocalFolder(projectID);
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return null;
    const result = await dialog.showOpenDialog(window, {
      title: "选择工作文件夹",
      defaultPath: existing ?? undefined,
      properties: ["openDirectory"],
    });
    if (result.canceled || window.isDestroyed() || !result.filePaths[0]) return null;
    return currentStore.bindLocalFolder(projectID, result.filePaths[0]);
  }));
  ipcMain.handle(projectFileChannels.unbindLocalFolder, trusted((projectID: string) => store().unbindLocalFolder(projectID)));
  ipcMain.handle(projectFileChannels.revealLocalFolder, trusted(async (projectID: string) => {
    const target = await store().resolveRevealFolder(projectID);
    const error = await shell.openPath(target);
    if (error) throw new Error(`无法打开项目文件夹：${error}`);
  }));
  ipcMain.handle(projectFileChannels.listLocal, trusted((projectID: string, directory?: string) => store().listLocal(projectID, directory)));
  ipcMain.handle(projectFileChannels.readLocal, trusted((projectID: string, relativePath: string) => store().readLocal(projectID, relativePath)));
  ipcMain.handle(projectFileChannels.searchLocal, trusted((id: string, input: LocalSearch) => local().search(id,input)));
  ipcMain.handle(projectFileChannels.readLocalChunk, trusted((id: string, path: string, offset: number, revision?: string) =>
    local().readChunk(id,path,offset,revision)));
  ipcMain.handle(projectFileChannels.prepareLocalChange, trusted((id: string, change: LocalChange) => local().prepare(id,change)));
  ipcMain.handle(projectFileChannels.recentTextEdits, trusted((id:string)=>local().recent(id)));
  ipcMain.handle(projectFileChannels.undoTextEdit, trusted((id:string,key:string)=>local().undo(id,key)));
  ipcMain.handle(projectFileChannels.resolveLocalChange, trusted((id: string, ticket: string, apply: boolean) =>
    local().resolve(id,ticket,apply)));
}
