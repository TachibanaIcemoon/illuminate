import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import type { ApplicationServices } from "./application-startup.js";
import { emptyLibrary } from "../src/shared/models.js";
import { IPC_CHANNELS } from "../src/shared/ipc.js";

const mocked = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
  showMessageBox: vi.fn(),
  openPath: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { getVersion: vi.fn(() => "test") },
  dialog: { showMessageBox: mocked.showMessageBox },
  ipcMain: { handle: (channel: string, handler: (event: IpcMainInvokeEvent) => unknown) => mocked.handlers.set(channel, handler) },
  shell: { openPath: mocked.openPath },
}));
vi.mock("./project-file-ipc.js", () => ({ registerProjectFileHandlers: vi.fn() }));
import { registerIPCHandlers } from "./ipc-handlers.js";

describe("library index recovery IPC", () => {
  let mainWindow: BrowserWindow;
  let event: IpcMainInvokeEvent;
  const recoverIndex = vi.fn();
  let destroyed = false;
  const result = { library: emptyLibrary(), backupFilename: "library.damaged-example.json" };

  beforeEach(() => {
    vi.clearAllMocks();
    mocked.handlers.clear();
    destroyed = false;
    const frame = {};
    const contents = { mainFrame: frame, send: vi.fn() };
    mainWindow = { webContents: contents, isDestroyed: () => destroyed } as unknown as BrowserWindow;
    event = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
    recoverIndex.mockResolvedValue(result);
    registerIPCHandlers({
      getMainWindow: () => mainWindow,
      services: () => ({ store: { root: "test-profile", recoverIndex } }) as unknown as ApplicationServices,
    });
  });

  const invoke = (channel: string = IPC_CHANNELS.libraryRecoverIndex, source?: IpcMainInvokeEvent) =>
    Promise.resolve().then(() => mocked.handlers.get(channel)!(source ?? event));

  it("defaults to cancellation and explains which data a new index cannot restore", async () => {
    mocked.showMessageBox.mockResolvedValueOnce({ response: 0 });
    await expect(invoke()).resolves.toBeUndefined();
    expect(recoverIndex).not.toHaveBeenCalled();
    expect(mocked.showMessageBox).toHaveBeenCalledWith(mainWindow, expect.objectContaining({
      buttons: ["取消", "备份索引并新建"], defaultId: 0, cancelId: 0,
    }));
    const detail = mocked.showMessageBox.mock.calls[0][1].detail as string;
    for (const required of ["library.json", "收藏", "笔记", "设置", "不会自动恢复", "Documents", "Projects", "IndexedDB", "凭据"])
      expect(detail).toContain(required);
  });

  it("returns the store's preserved-index result only after explicit confirmation", async () => {
    mocked.showMessageBox.mockResolvedValueOnce({ response: 1 });
    await expect(invoke()).resolves.toEqual(result);
    expect(recoverIndex).toHaveBeenCalledOnce();
    expect(recoverIndex.mock.invocationCallOrder[0]).toBeGreaterThan(mocked.showMessageBox.mock.invocationCallOrder[0]);
  });

  it("passes through a reopened valid library without inventing a backup", async () => {
    recoverIndex.mockResolvedValueOnce({ library: result.library });
    mocked.showMessageBox.mockResolvedValueOnce({ response: 1 });
    await expect(invoke()).resolves.toEqual({ library: result.library });
  });

  it("rejects foreign pages and subframes before confirmation or disk operations", async () => {
    for (const source of [
      { ...event, sender: {} },
      { ...event, senderFrame: {} },
    ]) {
      await expect(invoke(IPC_CHANNELS.libraryRecoverIndex, source as IpcMainInvokeEvent)).rejects.toThrow("未知页面");
    }
    expect(mocked.showMessageBox).not.toHaveBeenCalled();
    expect(recoverIndex).not.toHaveBeenCalled();
  });

  it("rechecks window ownership after the native dialog closes", async () => {
    mocked.showMessageBox.mockImplementationOnce(async () => {
      mainWindow = { webContents: { mainFrame: {} }, isDestroyed: () => false } as unknown as BrowserWindow;
      return { response: 1 };
    });
    await expect(invoke()).rejects.toThrow("未知页面");
    expect(recoverIndex).not.toHaveBeenCalled();
  });

  it("does not recover after its window was destroyed during confirmation", async () => {
    mocked.showMessageBox.mockImplementationOnce(async () => {
      destroyed = true;
      return { response: 1 };
    });
    await expect(invoke()).rejects.toThrow("窗口已关闭");
    expect(recoverIndex).not.toHaveBeenCalled();
  });

  it("allows only one pending confirmation and releases the guard after cancellation", async () => {
    let finish!: (answer: { response: number }) => void;
    mocked.showMessageBox.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = invoke();
    await Promise.resolve();
    await expect(invoke()).rejects.toThrow("恢复正在进行");
    expect(mocked.showMessageBox).toHaveBeenCalledOnce();
    expect(recoverIndex).not.toHaveBeenCalled();
    finish({ response: 0 });
    await expect(first).resolves.toBeUndefined();
    mocked.showMessageBox.mockResolvedValueOnce({ response: 1 });
    await expect(invoke()).resolves.toEqual(result);
  });

  it("propagates a backup failure and permits a later user retry", async () => {
    mocked.showMessageBox.mockResolvedValue({ response: 1 });
    recoverIndex.mockRejectedValueOnce(new Error("备份失败，原索引已保留"));
    await expect(invoke()).rejects.toThrow("备份失败");
    await expect(invoke()).resolves.toEqual(result);
  });

  it("exposes a data-folder open failure to the caller without recovering anything", async () => {
    mocked.openPath.mockResolvedValueOnce("access denied");
    await expect(invoke(IPC_CHANNELS.libraryRevealDataFolder)).rejects.toThrow("无法打开数据目录");
    expect(mocked.openPath).toHaveBeenCalledWith("test-profile");
    expect(recoverIndex).not.toHaveBeenCalled();
  });
});
