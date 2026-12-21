import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { basename, extname, join } from "node:path";
import { mkdtemp, readFile, rm, rmdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { z } from "zod";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import { atomicWriteFile } from "./atomic-file.js";
import { hplcFromDisk, hplcUploadBatch, type HplcInput } from "./hplc-archive.js";
import { hplcCsv, hplcReportHtml, hplcXlsx } from "./hplc-export.js";
import { hplcChannels, HPLC_FILE_LIMIT, HPLC_FILES, type HplcProgress } from "../src/shared/hplc/ipc.js";
import { HPLC_WORKBOOK_PREVIEW_LIMIT } from "../src/shared/hplc/workbook-source.js";

const uploadSchema = z.array(z.strictObject({ path: z.string().min(1).max(600), bytes: z.instanceof(Uint8Array) })).min(1).max(HPLC_FILE_LIMIT);

export async function printHplcPdf(reportHtml: string): Promise<Buffer> {
  const preview = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, contextIsolation: true, javascript: false, nodeIntegration: false, webSecurity: true,
  } });
  const directory = await mkdtemp(join(tmpdir(), "illuminate-hplc-pdf-"));
  const path = join(directory, "report.html");
  try {
    await atomicWriteFile(path, reportHtml);
    await preview.loadFile(path);
    return await preview.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
  } finally {
    if (!preview.isDestroyed()) preview.destroy();
    await rm(path, { force: true }).catch(() => undefined);
    await rmdir(directory).catch(() => undefined);
  }
}

export function registerHplcHandlers({ getMainWindow, services }: IPCHandlerOptions) {
  const store = () => {
    const instance = services().hplc;
    if (!instance) throw new Error("HPLC Analyzer 批次服务不可用。");
    return instance;
  };
  const trusted = <A extends unknown[], R>(handler: (window: BrowserWindow, ...args: A) => R) =>
    (event: IpcMainInvokeEvent, ...args: A): R => {
      const window = getMainWindow();
      if (!window || window.isDestroyed() || window.webContents !== event.sender || event.senderFrame !== event.sender.mainFrame) {
        throw new Error("拒绝来自未知页面的 HPLC 请求。");
      }
      return handler(window, ...args);
    };
  let importing = false;
  async function importFiles(window: BrowserWindow, files: HplcInput[], label: string, owner?: unknown) {
    // Optional opaque identifier only. Never use it to build filesystem paths.
    const projectID=z.string().min(1).max(160).optional().parse(owner);
    if (importing) throw new Error("正在导入另一个批次，请等待该批次完成。");
    importing = true;
    try {
      const progress = (value: HplcProgress) => {
        if (!window.isDestroyed()) window.webContents.send(hplcChannels.progress, value);
      };
      return await store().import(files, label, progress, projectID);
    } finally {
      importing = false;
    }
  }
  ipcMain.handle(hplcChannels.list, trusted(() => store().list()));
  ipcMain.handle(hplcChannels.get, trusted((_window, id: string) => store().get(id)));
  ipcMain.handle(hplcChannels.statisticsSettings, trusted((_window, id: string) => store().statisticsSettings(id)));
  ipcMain.handle(hplcChannels.saveStatisticsPreset, trusted((_window, value: unknown) => store().saveStatisticsPreset(value)));
  ipcMain.handle(hplcChannels.selectStatisticsPreset, trusted((_window, id: string, preset: unknown) =>
    store().selectStatisticsPreset(id, preset)));
  ipcMain.handle(hplcChannels.workbook, trusted(async () => {
    const source = services().hplcWorkbookPath;
    if (!source) return;
    try {
      const entry = await stat(source);
      if (!entry.isFile() || entry.size > HPLC_WORKBOOK_PREVIEW_LIMIT) throw new Error("统计工作簿超过预览大小限制。");
      return new Uint8Array(await readFile(source));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }));
  ipcMain.handle(hplcChannels.pick, trusted(async (window, mode: unknown, projectID?:unknown) => {
    if (mode !== "files" && mode !== "folder") throw new Error("导入方式无效。");
    const selection = await dialog.showOpenDialog(window, mode === "folder"
      ? { title: "导入 HPLC 文件夹", properties: ["openDirectory"] }
      : { title: "导入 HPLC 数据", properties: ["openFile", "multiSelections"], filters: [{ name: "HPLC 数据", extensions: HPLC_FILES }] });
    if (selection.canceled || window.isDestroyed()) return;
    const files: HplcInput[] = [];
    for (const path of selection.filePaths) await hplcFromDisk(path, basename(path), files);
    const first = basename(selection.filePaths[0], mode === "files" ? extname(selection.filePaths[0]) : undefined);
    return importFiles(window, files, mode === "folder" || files.length === 1 ? first : first + " 等 " + files.length + " 个文件", projectID);
  }));
  ipcMain.handle(hplcChannels.drop, trusted((window, input: unknown, projectID?:unknown) => {
    const { files, title } = hplcUploadBatch(uploadSchema.parse(input).map(({ path, bytes }) =>
      ({ path, size: bytes.byteLength, load: async () => bytes })));
    return importFiles(window, files, title, projectID);
  }));
  ipcMain.handle(hplcChannels.save, trusted((_window, id: string, revision: number, input: unknown) => store().save(id, revision, input)));
  ipcMain.handle(hplcChannels.calibration, trusted((_window, id: string, revision: number, input: unknown) => store().calibration(id, revision, input)));
  ipcMain.handle(hplcChannels.useCurve, trusted((_window, id: string, revision: number, source: string, curve: string) =>
    store().useCurve(id, revision, source, curve)));
  ipcMain.handle(hplcChannels.original, trusted(async (window, id: string, file: string) => {
    const original = await store().original(id, file);
    const selection = await dialog.showSaveDialog(window, { title: "保存 HPLC 原件副本", defaultPath: original.name });
    if (selection.canceled || !selection.filePath || window.isDestroyed()) return;
    await atomicWriteFile(selection.filePath, original.bytes, { replace: false });
    return selection.filePath;
  }));
  ipcMain.handle(hplcChannels.export, trusted(async (window, input: unknown, format: unknown, chart: unknown) => {
    const ids = z.array(z.uuid()).min(1).max(20).parse(input);
    const kind = z.enum(["xlsx", "csv", "pdf", "png", "svg"]).parse(format);
    const batches = await Promise.all([...new Set(ids)].map((id) => store().get(id)));
    let bytes: Uint8Array | undefined;
    if (kind === "png" || kind === "svg") {
      if (!(chart instanceof Uint8Array) || !chart.byteLength || chart.byteLength > 12 * 1024 * 1024) throw new Error("图表数据无效。");
      bytes = chart;
    }
    const selection = await dialog.showSaveDialog(window, {
      title: "导出 HPLC " + kind.toUpperCase(),
      defaultPath: "illuminate-HPLC-" + (batches.length === 1 ? batches[0].id.slice(0, 8) : "comparison") + "." + kind,
      filters: [{ name: kind.toUpperCase(), extensions: [kind] }],
    });
    if (selection.canceled || !selection.filePath || window.isDestroyed()) return;
    const content = bytes ?? (kind === "xlsx" ? hplcXlsx(batches)
      : kind === "csv" ? hplcCsv(batches) : await printHplcPdf(hplcReportHtml(batches)));
    await atomicWriteFile(selection.filePath, content, { replace: false });
    return selection.filePath;
  }));
}
