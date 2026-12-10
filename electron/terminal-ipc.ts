import { clipboard, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import { terminalChannels } from "../src/shared/terminal.js";
import {
  TerminalProfiles,
  sessionID,
  terminalExecRequest,
  terminalInput,
  terminalReadMaxChars,
  terminalRequest,
} from "./terminal-profiles.js";
import { TerminalSessions, type VerifyHost } from "./terminal-sessions.js";
import { downloadSftp, listSftp, makeSftpDirectory, remoteName, remotePath, renameSftpFile, safeDownloadName, uploadSftp } from "./terminal-files.js";

export function registerTerminalHandlers({ getMainWindow, services }: IPCHandlerOptions) {
  const trusted = <Args extends unknown[], Result>(handler: (window: BrowserWindow, ...args: Args) => Result) =>
    (event: IpcMainInvokeEvent, ...args: Args): Result => {
      const window = getMainWindow();
      if (!window || window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame) {
        throw new Error("拒绝来自未知页面的终端请求。");
      }
      return handler(window, ...args);
    };
  const windows = new WeakMap<BrowserWindow, TerminalSessions>();
  let profileStore: TerminalProfiles | undefined;
  const profiles = () => (profileStore ??= new TerminalProfiles(services().store.root));
  function sessions(window: BrowserWindow): TerminalSessions {
    let current = windows.get(window);
    if (!current) {
      current = new TerminalSessions((event) => {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(terminalChannels.event, event);
      });
      const owned = current;
      window.webContents.on("render-process-gone", () => owned.closeAll());
      window.webContents.on("did-start-navigation", (detail) => {
        if (detail.isMainFrame && !detail.isSameDocument) owned.closeAll();
      });
      window.once("closed", () => owned.closeAll());
      windows.set(window, owned);
    }
    return current;
  }
  const verify = (window: BrowserWindow): VerifyHost => async (target, fingerprint, isOpen) => {
    if (!isOpen() || window.isDestroyed()) return false;
    const store = profiles();
    const saved = await store.fingerprint(target.host, target.port);
    if (saved === fingerprint) return isOpen();
    const decision = await dialog.showMessageBox(window, {
      type: "warning",
      title: "核对 SSH 主机指纹",
      message: saved ? "这个 SSH 主机的指纹发生了变更" : "首次连接这个 SSH 主机",
      detail: target.host + " · 端口 " + target.port + "\n当前指纹 " + fingerprint +
        (saved ? "\n原指纹 " + saved : "") + "\n请与主机管理员提供的指纹核对。",
      buttons: ["取消连接", saved ? "已核对，更新指纹并连接" : "已核对，信任并连接"],
      defaultId: 0, cancelId: 0, noLink: true,
    });
    if (decision.response !== 1 || !isOpen() || window.isDestroyed()) return false;
    await store.rememberFingerprint(target.host, target.port, fingerprint, saved);
    return isOpen();
  };

  ipcMain.handle(terminalChannels.profiles, trusted(() => profiles().list()));
  ipcMain.handle(terminalChannels.saveProfile, trusted((_window, input: unknown) => profiles().save(input)));
  ipcMain.handle(terminalChannels.removeProfile, trusted((_window, id: unknown) => profiles().remove(id)));
  ipcMain.handle(terminalChannels.selectKey, trusted(async (window) => {
    const selection = await dialog.showOpenDialog(window, { title: "选择 SSH 私钥", properties: ["openFile"] });
    return selection.canceled || window.isDestroyed() ? undefined : selection.filePaths[0];
  }));
  ipcMain.handle(terminalChannels.open, trusted((window, input: unknown) => sessions(window).open(terminalRequest.parse(input), verify(window))));
  ipcMain.handle(terminalChannels.input, trusted((window, id: unknown, text: unknown) =>
    sessions(window).input(sessionID.parse(id), terminalInput.parse(text))));
  ipcMain.handle(terminalChannels.resize, trusted((window, id: unknown, columns: unknown, rows: unknown) =>
    sessions(window).resize(sessionID.parse(id), z.number().int().min(2).max(1000).parse(columns), z.number().int().min(2).max(500).parse(rows))));
  ipcMain.handle(terminalChannels.close, trusted((window, id: unknown) => sessions(window).close(sessionID.parse(id))));
  ipcMain.handle(terminalChannels.focus, trusted((window, active: unknown) => window.webContents.setIgnoreMenuShortcuts(z.boolean().parse(active))));
  ipcMain.handle(terminalChannels.copy, trusted((_window, text: unknown) => clipboard.writeText(terminalInput.parse(text))));
  ipcMain.handle(terminalChannels.paste, trusted(() => terminalInput.parse(clipboard.readText())));

  ipcMain.handle(terminalChannels.listFiles, trusted(async (window, rawID: unknown, input: unknown) =>
    listSftp(await sessions(window).sftp(sessionID.parse(rawID)), remotePath.parse(input))));
  ipcMain.handle(terminalChannels.upload, trusted(async (window, rawID: unknown, input: unknown) => {
    const id = sessionID.parse(rawID);
    const directory = remotePath.parse(input);
    const manager = sessions(window);
    await manager.sftp(id);
    const selection = await dialog.showOpenDialog(window, { title: "选择要上传的文件", properties: ["openFile", "multiSelections"] });
    if (selection.canceled || window.isDestroyed() || !selection.filePaths.length) return;
    return manager.transfer(id, (sftp, signal, notify) => uploadSftp(sftp, directory, selection.filePaths, signal, notify));
  }));
  ipcMain.handle(terminalChannels.download, trusted(async (window, rawID: unknown, input: unknown) => {
    const id = sessionID.parse(rawID);
    const path = remotePath.parse(input);
    const manager = sessions(window);
    await manager.sftp(id);
    const selection = await dialog.showSaveDialog(window, { title: "保存 SFTP 文件", defaultPath: safeDownloadName(path) });
    if (selection.canceled || window.isDestroyed() || !selection.filePath) return;
    const target = selection.filePath;
    return manager.transfer(id, async (sftp, signal, notify) => {
      try { return await downloadSftp(sftp, path, target, signal, notify); }
      catch (error) { if (signal.aborted) return undefined; throw error; }
    });
  }));
  ipcMain.handle(terminalChannels.makeDirectory, trusted(async (window, id: unknown, path: unknown, name: unknown) =>
    makeSftpDirectory(await sessions(window).sftp(sessionID.parse(id)), remotePath.parse(path), remoteName.parse(name))));
  ipcMain.handle(terminalChannels.renameFile, trusted(async (window, id: unknown, path: unknown, from: unknown, to: unknown) =>
    renameSftpFile(await sessions(window).sftp(sessionID.parse(id)), remotePath.parse(path), remoteName.parse(from), remoteName.parse(to))));
  ipcMain.handle(terminalChannels.cancelTransfer, trusted((window, id: unknown) => sessions(window).cancelTransfer(sessionID.parse(id))));
  ipcMain.handle(terminalChannels.listSessions, trusted((window) => sessions(window).listSessions()));
  ipcMain.handle(terminalChannels.readOutput, trusted((window, rawID: unknown, maxChars?: unknown) =>
    sessions(window).readOutput(z.string().trim().min(1).max(128).parse(rawID), terminalReadMaxChars.parse(maxChars))));
  ipcMain.handle(terminalChannels.execute, trusted((window, input: unknown) =>
    sessions(window).execute(terminalExecRequest.parse(input), verify(window))));
}
