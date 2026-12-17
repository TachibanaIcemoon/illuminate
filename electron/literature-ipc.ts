import { dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { IPC_CHANNELS } from "../src/shared/ipc.js";
import {
  literatureChannels,
  type CampusAccountInput,
  type CampusProfile,
  type AttachSupplementRequest,
  type DownloadOaSupplementRequest,
  type LiteratureAPI,
  type LiteratureAdapterSettings,
  type LiteratureCitationLookupRequest,
  type LiteratureDownloadEnqueueRequest,
  type LiteratureJournalMetricsRequest,
  type LiteratureSearchRequest,
  type LiteratureSnippetRequest,
  type LiteratureZoteroEditRequest,
  type LiteratureZoteroExportRequest,
  type LiteratureZoteroSaveRequest,
  type LookupZoteroSyncRequest,
  type OpenInPreviewRequest,
  type PublicBibliographyVerifyRequest,
  type PublicPaperFetchPdfRequest,
  type PublicPaperLookupRequest,
  type PublicPaperSnowballRequest,
  type SchoolSetupRequest,
} from "../src/shared/literature/types.js";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import type { LiteratureStore } from "./literature-store.js";
import { checkedProfile } from "./campus-download.js";

function exportExtensionForFormat(format: LiteratureZoteroExportRequest["format"]): string {
  switch (format) {
    case "bibtex":
    case "biblatex":
      return "bib";
    case "ris":
      return "ris";
    case "csljson":
      return "json";
    case "csv":
      return "csv";
    case "bibliography":
      return "txt";
    default:
      return "txt";
  }
}

export function registerLiteratureHandlers({
  getMainWindow,
  services,
}: IPCHandlerOptions): { dispose(): void } {
  let attachedStore: LiteratureStore | undefined;
  let unsubscribeDownload: (() => void) | undefined;
  let unsubscribeLibrary: (() => void) | undefined;
  const registeredChannels: string[] = [];

  function assertTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow {
    const mainWindow = getMainWindow();
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      throw new Error("拒绝来自未知页面的 Literature 请求。");
    }
    return mainWindow;
  }

  async function broadcastLibraryChanged(): Promise<void> {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      const data = await services().store.load();
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.libraryChanged, data);
      }
    } catch {
      // Ignore transient read failures during shutdown.
    }
  }

  function ensureStoreAttached(store: LiteratureStore): LiteratureStore {
    if (attachedStore === store) return store;
    unsubscribeDownload?.();
    unsubscribeLibrary?.();
    attachedStore = store;

    unsubscribeDownload = store.onDownloadEvent((event) => {
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(literatureChannels.onDownloadEvent, event);
      }
    });

    unsubscribeLibrary = store.onLibraryChanged(() => {
      void broadcastLibraryChanged();
    });

    return store;
  }

  function getLiteratureStore(): LiteratureStore {
    const lit = services().literature;
    if (!lit) {
      throw new Error("Literature 服务尚未初始化。");
    }
    return ensureStoreAttached(lit);
  }

  try {
    const initialLit = services().literature;
    if (initialLit) {
      ensureStoreAttached(initialLit);
    }
  } catch {
    // Services getter may initialize asynchronously in startup/test harnesses.
  }

  function handle<Args extends unknown[], Result>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: Args) => Result | Promise<Result>,
  ): void {
    ipcMain.removeHandler?.(channel);
    ipcMain.handle(channel, (event, ...rawArgs) => {
      assertTrustedWindow(event);
      return handler(event, ...(rawArgs as Args));
    });
    registeredChannels.push(channel);
  }

  const campus = () => {
    const current=services().campus;
    if(!current)throw Error("当前环境不支持学校会话。");
    return current;
  };
  handle(literatureChannels.campusStatus, async () =>
    campus().state((await getLiteratureStore().getSettings()).campusProfile));
  handle(literatureChannels.campusLogin, async (event, profile:CampusProfile, doi?:string)=>{
    const safe=checkedProfile(profile);
    const status=await campus().open(assertTrustedWindow(event),safe,doi);
    await getLiteratureStore().saveAdapterSettings({campusProfile:safe});
    return status;
  });
  handle(literatureChannels.campusLogout, async ()=>{
    const service=campus();
    await service.disconnect();
    return service.state((await getLiteratureStore().getSettings()).campusProfile);
  });
  handle(literatureChannels.saveCampusAccount, (_event, input:CampusAccountInput) =>
    campus().changeAccount(store=>store.save(input)));
  handle(literatureChannels.forgetCampusAccount, async ()=>{
    await campus().changeAccount(store=>store.forget());
    return campus().state((await getLiteratureStore().getSettings()).campusProfile);
  });
  handle(literatureChannels.enableCampusAccount, (_event, enabled:boolean)=>
    campus().changeAccount(store=>store.enable(enabled)));
  handle(literatureChannels.bindFudanUIS, ()=>
    campus().changeAccount(store=>store.bindFudanUIS()));
  handle(literatureChannels.signInCampusAccount, event=>campus().signIn(assertTrustedWindow(event),true));
  handle(literatureChannels.pickCampusLoginPage, (event,portal:string)=>
    campus().pickLoginPage(assertTrustedWindow(event),portal));
  handle(literatureChannels.revealTaskFile,async (_event,taskId:string)=>{
    const task=(await getLiteratureStore().listDownloads()).find(t=>t.taskId===taskId);
    if(!task?.pdfPath || !existsSync(task.pdfPath) || !/\.pdf$/i.test(task.pdfPath))
      throw Error("文件已移动或尚未下载。");
    shell.showItemInFolder(task.pdfPath);
  });
  handle(
    literatureChannels.environment,
    (_event, options?: { validateKeys?: boolean }) =>
      getLiteratureStore().environment(options),
  );

  handle(
    literatureChannels.saveAdapterSettings,
    (_event, patch: Partial<LiteratureAdapterSettings>) => {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        throw new Error("设置参数格式无效。");
      }
      return getLiteratureStore().saveAdapterSettings(patch);
    },
  );

  handle(literatureChannels.pickDownloadDirectory, async (event) => {
    const window = assertTrustedWindow(event);
    const current = await getLiteratureStore().getSettings();
    const selection = await dialog.showOpenDialog(window, {
      title: "选择文献与补充材料默认下载目录",
      defaultPath: current.downloadDirectory,
      properties: ["openDirectory", "createDirectory"],
    });
    assertTrustedWindow(event);
    if (selection.canceled || !selection.filePaths[0]) return null;
    return selection.filePaths[0];
  });

  handle(literatureChannels.pickCliExecutable, async (event) => {
    const window = assertTrustedWindow(event);
    const selection = await dialog.showOpenDialog(window, {
      title: "选择 PaperSearch CLI（dist/cli.js、paper-search.cmd 或可执行文件）",
      properties: ["openFile"],
      filters:
        process.platform === "win32"
          ? [
              {
                name: "PaperSearch CLI",
                extensions: ["js", "mjs", "cjs", "cmd", "exe"],
              },
              { name: "所有文件", extensions: ["*"] },
            ]
          : [{ name: "PaperSearch CLI", extensions: ["*"] }],
    });
    assertTrustedWindow(event);
    if (selection.canceled || !selection.filePaths[0]) return null;
    return selection.filePaths[0];
  });

  handle(literatureChannels.setConfigKey, (_event, key: string, value: string) => {
    if (typeof key !== "string" || typeof value !== "string") {
      throw new Error("配置键值参数无效。");
    }
    return getLiteratureStore().setConfigKey(key, value);
  });

  handle(literatureChannels.unsetConfigKey, (_event, key: string) => {
    if (typeof key !== "string") {
      throw new Error("配置键名无效。");
    }
    return getLiteratureStore().unsetConfigKey(key);
  });

  handle(literatureChannels.testConfigKey, (_event, key?: string) => {
    if (key !== undefined && typeof key !== "string") {
      throw new Error("配置键名无效。");
    }
    return getLiteratureStore().testConfigKey(key);
  });

  handle(literatureChannels.checkUpdates, () => getLiteratureStore().checkUpdates());

  handle(
    literatureChannels.installOrUpdateCli,
    (_event, action: "install" | "update") => {
      if (action !== "install" && action !== "update") {
        throw new Error("未知的 CLI 安装/更新操作。");
      }
      return getLiteratureStore().installOrUpdateCli(action);
    },
  );

  handle(
    literatureChannels.installSchoolExtension,
    (_event, options?: { force?: boolean }) =>
      getLiteratureStore().installSchoolExtension(options),
  );

  handle(literatureChannels.configureSchool, (_event, request: SchoolSetupRequest) => {
    if (!request || typeof request !== "object") {
      throw new Error("学校认证配置参数无效。");
    }
    return getLiteratureStore().configureSchool(request);
  });

  handle(literatureChannels.listCarsiSchools, (_event, keyword: string) =>
    getLiteratureStore().listCarsiSchools(typeof keyword === "string" ? keyword : ""),
  );

  handle(literatureChannels.testSchoolLogin, (_event, doi: string) =>
    getLiteratureStore().testSchoolLogin(typeof doi === "string" ? doi : ""),
  );

  handle(literatureChannels.openExternalSettings, (_event, page?: string) =>
    getLiteratureStore().openExternalSettings(typeof page === "string" ? page : undefined),
  );

  handle(literatureChannels.failuresReport, () => getLiteratureStore().failuresReport());

  handle(literatureChannels.listRecords, () => getLiteratureStore().listRecords());

  handle(literatureChannels.searchHistory, () => getLiteratureStore().searchHistory());

  handle(literatureChannels.clearSearchHistory, () =>
    getLiteratureStore().clearSearchHistory(),
  );

  handle(literatureChannels.search, (_event, request: LiteratureSearchRequest) => {
    if (!request || typeof request !== "object" || typeof request.query !== "string") {
      throw new Error("文献检索请求参数无效。");
    }
    return getLiteratureStore().search(request);
  });

  handle(
    literatureChannels.publicLookup,
    (_event, request: PublicPaperLookupRequest) => {
      if (!request || typeof request !== "object" || typeof request.query !== "string") {
        throw new Error("公开学术接口查阅参数无效。");
      }
      return getLiteratureStore().publicLookup(request);
    },
  );

  handle(
    literatureChannels.publicFetchPdf,
    (_event, request: PublicPaperFetchPdfRequest) => {
      if (!request || typeof request !== "object" || typeof request.title !== "string") {
        throw new Error("公开开放全文 PDF 拉取参数无效。");
      }
      return getLiteratureStore().publicFetchPdf(request);
    },
  );

  handle(
    literatureChannels.publicSnowball,
    (_event, request: PublicPaperSnowballRequest) => {
      if (!request || typeof request !== "object" || !Array.isArray(request.seeds)) {
        throw new Error("公开引文滚雪球追踪参数无效。");
      }
      return getLiteratureStore().publicSnowball(request);
    },
  );

  handle(
    literatureChannels.publicVerifyBibliography,
    (_event, request: PublicBibliographyVerifyRequest) => {
      if (
        !request ||
        typeof request !== "object" ||
        (request.rawInput !== undefined && typeof request.rawInput !== "string") ||
        (request.candidates !== undefined && !Array.isArray(request.candidates))
      ) {
        throw new Error("批量引文核验请求参数无效。");
      }
      return getLiteratureStore().publicVerifyBibliography(request);
    },
  );

  handle(literatureChannels.verifyDois, (_event, dois: string[]) => {
    if (!Array.isArray(dois)) {
      throw new Error("DOI 列表参数无效。");
    }
    return getLiteratureStore().verifyDois(dois.map((d) => String(d)));
  });

  handle(literatureChannels.snippets, (_event, request: LiteratureSnippetRequest) => {
    if (!request || typeof request !== "object" || typeof request.query !== "string") {
      throw new Error("正文片段检索请求参数无效。");
    }
    return getLiteratureStore().snippets(request);
  });

  handle(
    literatureChannels.metrics,
    (_event, request: LiteratureJournalMetricsRequest) => {
      if (!request || typeof request !== "object" || !Array.isArray(request.journals)) {
        throw new Error("期刊指标查询参数无效。");
      }
      return getLiteratureStore().metrics(request);
    },
  );

  handle(
    literatureChannels.citations,
    (_event, request: LiteratureCitationLookupRequest) => {
      if (!request || typeof request !== "object") {
        throw new Error("引文关系查询参数无效。");
      }
      return getLiteratureStore().citations(request);
    },
  );

  handle(
    literatureChannels.enqueueDownload,
    (event, request: LiteratureDownloadEnqueueRequest) => {
      if (!request || typeof request !== "object" || !Array.isArray(request.items)) {
        throw new Error("下载任务参数无效。");
      }
      const parent=assertTrustedWindow(event);
      return getLiteratureStore().enqueueDownload(request,async()=>{await campus().signIn(parent);});
    },
  );

  handle(literatureChannels.cancelDownload, (_event, taskId: string) => {
    if (typeof taskId !== "string" || !taskId.trim()) {
      throw new Error("下载任务 ID 无效。");
    }
    return getLiteratureStore().cancelDownload(taskId.trim());
  });

  handle(literatureChannels.retryDownload, async (event, taskId: string, useEntitledAccess?:boolean) => {
    if (typeof taskId !== "string" || !taskId.trim()) {
      throw new Error("下载任务 ID 无效。");
    }
    if (useEntitledAccess!==undefined && typeof useEntitledAccess!=="boolean") throw Error("机构访问选项无效。");
    const store=getLiteratureStore();
    const service=services().campus;
    if(service?.state().account?.enabled && useEntitledAccess!==false){
      const selected=(await store.listDownloads()).find(task=>task.taskId===taskId.trim());
      if(selected?.status==="failed" && (useEntitledAccess || selected.useCampus))
        await service.signIn(assertTrustedWindow(event));
    }
    return store.retryDownload(taskId.trim(),useEntitledAccess);
  });

  handle(literatureChannels.listDownloads, () => getLiteratureStore().listDownloads());

  handle(literatureChannels.discoverOaSupplements, (_event, recordId: string) => {
    if (typeof recordId !== "string" || !recordId.trim()) {
      throw new Error("文献记录 ID 无效。");
    }
    return getLiteratureStore().discoverOaSupplements(recordId.trim());
  });

  handle(
    literatureChannels.downloadOaSupplement,
    (_event, request: DownloadOaSupplementRequest) => {
      if (!request || typeof request !== "object" || typeof request.recordId !== "string") {
        throw new Error("开放获取 SI 下载参数无效。");
      }
      return getLiteratureStore().downloadOaSupplement(request);
    },
  );

  handle(literatureChannels.attachSupplements, async (event, request: AttachSupplementRequest) => {
    if (!request || typeof request !== "object" || typeof request.recordId !== "string") {
      throw new Error("关联补充材料参数无效。");
    }
    const store = getLiteratureStore();
    let filePaths = request.filePaths;

    if (!filePaths || filePaths.length === 0) {
      const window = assertTrustedWindow(event);
      const selection = await dialog.showOpenDialog(window, {
        title: "选择本地 Supporting Information (SI) 补充材料文件",
        properties: ["openFile", "multiSelections"],
        filters: [
          {
            name: "科研补充材料 (PDF / 表格 / 晶体 / 谱图 / 压缩包)",
            extensions: [
              "pdf",
              "docx",
              "doc",
              "xlsx",
              "xls",
              "csv",
              "cif",
              "xyz",
              "mol",
              "sdf",
              "zip",
              "txt",
              "mp4",
            ],
          },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      assertTrustedWindow(event);
      if (selection.canceled || selection.filePaths.length === 0) {
        const existing = (await store.listRecords()).find((r) => r.id === request.recordId);
        if (!existing) throw new Error("未找到指定的文献记录。");
        return existing;
      }
      filePaths = selection.filePaths;
    }

    return store.attachSupplements({
      ...request,
      filePaths,
    });
  });

  handle(literatureChannels.revealFile, (_event, filePath: string) => {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new Error("文件路径无效。");
    }
    const resolvedPath = resolve(filePath.trim());
    if (!isAbsolute(resolvedPath) || !existsSync(resolvedPath)) {
      throw new Error("文件在磁盘上不存在或已被移动。");
    }
    shell.showItemInFolder(resolvedPath);
  });

  handle(literatureChannels.openInPreview, async (_event, request: OpenInPreviewRequest) => {
    if (!request || typeof request !== "object" || typeof request.recordId !== "string") {
      throw new Error("Open in Preview 参数无效。");
    }
    return getLiteratureStore().openInPreview(request);
  });

  handle(literatureChannels.zoteroStatus, () => getLiteratureStore().zoteroStatus());

  handle(literatureChannels.zoteroOpen, () => getLiteratureStore().zoteroOpen());

  handle(literatureChannels.zoteroAllow, () => getLiteratureStore().zoteroAllow());

  handle(literatureChannels.zoteroCollectionsAndTags, () =>
    getLiteratureStore().zoteroCollectionsAndTags(),
  );

  handle(
    literatureChannels.zoteroItems,
    (_event, options?: Parameters<LiteratureAPI["zoteroItems"]>[0]) =>
      getLiteratureStore().zoteroItems(options),
  );

  handle(literatureChannels.zoteroItemDetail, (_event, item: string) => {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error("Zotero 条目标识无效。");
    }
    return getLiteratureStore().zoteroItemDetail(item);
  });

  handle(literatureChannels.zoteroDuplicates, (_event, collection?: string) =>
    getLiteratureStore().zoteroDuplicates(
      typeof collection === "string" ? collection : undefined,
    ),
  );

  handle(
    literatureChannels.zoteroExport,
    async (event, request: LiteratureZoteroExportRequest) => {
      if (!request || typeof request !== "object" || typeof request.format !== "string") {
        throw new Error("Zotero 导出参数无效。");
      }
      const store = getLiteratureStore();
      let outputFilePath: string | undefined;

      if (request.saveToFile) {
        const window = assertTrustedWindow(event);
        const ext = exportExtensionForFormat(request.format);
        const settings = await store.getSettings();
        const selection = await dialog.showSaveDialog(window, {
          title: "保存 Zotero 参考文献导出文件",
          defaultPath: join(settings.downloadDirectory, `zotero-export.${ext}`),
          filters: [{ name: request.format.toUpperCase(), extensions: [ext] }],
        });
        assertTrustedWindow(event);
        if (selection.canceled || !selection.filePath) {
          return { count: 0, format: request.format, text: "" };
        }
        outputFilePath = selection.filePath;
      }

      return store.zoteroExport(request, outputFilePath);
    },
  );

  handle(
    literatureChannels.zoteroPreviewSave,
    (_event, request: LiteratureZoteroSaveRequest) => {
      if (!request || typeof request !== "object") {
        throw new Error("Zotero 归档预览参数无效。");
      }
      return getLiteratureStore().zoteroPreviewSave(request);
    },
  );

  handle(literatureChannels.zoteroCommitSave, (_event, approvalToken: string) => {
    if (typeof approvalToken !== "string" || !approvalToken.trim()) {
      throw new Error("缺少 Zotero 归档授权确认令牌。");
    }
    return getLiteratureStore().zoteroCommitSave(approvalToken.trim());
  });

  handle(
    literatureChannels.zoteroPreviewEdit,
    (_event, request: LiteratureZoteroEditRequest) => {
      if (!request || typeof request !== "object" || typeof request.action !== "string") {
        throw new Error("Zotero 编辑预览参数无效。");
      }
      return getLiteratureStore().zoteroPreviewEdit(request);
    },
  );

  handle(literatureChannels.zoteroCommitEdit, (_event, approvalToken: string) => {
    if (typeof approvalToken !== "string" || !approvalToken.trim()) {
      throw new Error("缺少 Zotero 编辑授权确认令牌。");
    }
    return getLiteratureStore().zoteroCommitEdit(approvalToken.trim());
  });

  handle(
    literatureChannels.lookupZoteroPreviewSync,
    (_event, request: LookupZoteroSyncRequest) => {
      if (!request || typeof request !== "object" || !Array.isArray(request.items)) {
        throw new Error("Zotero 双向同步预览请求参数无效。");
      }
      return getLiteratureStore().lookupZoteroPreviewSync(request);
    },
  );

  handle(
    literatureChannels.lookupZoteroCommitSync,
    (_event, approvalToken: string) => {
      if (typeof approvalToken !== "string" || !approvalToken.trim()) {
        throw new Error("缺少 Zotero 双向同步授权确认令牌。");
      }
      return getLiteratureStore().lookupZoteroCommitSync(approvalToken.trim());
    },
  );

  return {
    dispose() {
      unsubscribeDownload?.();
      unsubscribeDownload = undefined;
      unsubscribeLibrary?.();
      unsubscribeLibrary = undefined;
      attachedStore = undefined;
      for (const channel of registeredChannels) {
        ipcMain.removeHandler?.(channel);
      }
      registeredChannels.length = 0;
    },
  };
}
