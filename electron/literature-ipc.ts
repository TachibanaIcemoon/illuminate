import type {DeepLookup} from "../src/shared/deep-research.js";
import {deepLookup} from "./deep-lookup.js";
import { dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { IPC_CHANNELS } from "../src/shared/ipc.js";
import {
  literatureChannels,
  type CampusProfile,
  type AttachSupplementRequest,
  type LiteratureAdapterSettings,
  type LiteratureCitationLookupRequest,
  type LiteratureSearchRequest,
  type LiteratureSnippetRequest,
  type LookupZoteroSyncRequest,
  type OpenInPreviewRequest,
  type PublicBibliographyVerifyRequest,
  type PublicPaperFetchPdfRequest,
  type PublicPaperLookupRequest,
  type PublicPaperSnowballRequest,
} from "../src/shared/literature/types.js";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import type { LiteratureStore } from "./literature-store.js";
import { checkedProfile } from "./campus-download.js";

export function registerLiteratureHandlers({
  getMainWindow,
  services,
}: IPCHandlerOptions): { dispose(): void } {
  let attachedStore: LiteratureStore | undefined;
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
    unsubscribeLibrary?.();
    attachedStore = store;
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
    const status=await campus().open(assertTrustedWindow(event),safe);
    await getLiteratureStore().saveAdapterSettings({campusProfile:safe});
    return status;
  });
  handle(literatureChannels.campusLogout, async ()=>{
    const service=campus();
    await service.disconnect();
    return service.state((await getLiteratureStore().getSettings()).campusProfile);
  });
  handle(literatureChannels.forgetCampusAccount, async ()=>{
    await campus().forget();
    return campus().state((await getLiteratureStore().getSettings()).campusProfile);
  });
  const preferences=async()=>{
    const store=getLiteratureStore();
    return {engine:(await store.getSettings()).webEngine??"public",hasKey:await store.hasOfficialKey()};
  };
  handle(literatureChannels.webPreferences,preferences);
  handle(literatureChannels.setWebEngine,async(_event,engine:"public"|"openai")=>{
    if(engine!=="public"&&engine!=="openai")throw Error("未知联网方式");
    if(engine==="openai"&&!(await getLiteratureStore().hasOfficialKey()))throw Error("请先在模型设置配置 OpenAI 官方接口和密钥。");
    await getLiteratureStore().saveAdapterSettings({webEngine:engine});
    return preferences();
  });
  handle(literatureChannels.deepLookup,(_event,request:DeepLookup)=>
    getLiteratureStore().runWeb(request?.requestId,options=>deepLookup(request,options)));
  handle(literatureChannels.cancelSearch,(_event,id:string)=>getLiteratureStore().cancelSearch(id));
  handle(literatureChannels.openArticle,(event,target:{url?:string;doi?:string},direct?:boolean)=>
    campus().openArticle(assertTrustedWindow(event),target,direct===true));
  handle(literatureChannels.revealTaskFile,async (_event,taskId:string)=>{
    const task=(await getLiteratureStore().listDownloads()).find(t=>t.taskId===taskId);
    if(!task?.pdfPath || !existsSync(task.pdfPath) || !/\.pdf$/i.test(task.pdfPath))
      throw Error("文件已移动或尚未下载。");
    shell.showItemInFolder(task.pdfPath);
  });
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
    literatureChannels.citations,
    (_event, request: LiteratureCitationLookupRequest) => {
      if (!request || typeof request !== "object") {
        throw new Error("引文关系查询参数无效。");
      }
      return getLiteratureStore().citations(request);
    },
  );

  handle(literatureChannels.listDownloads, () => getLiteratureStore().listDownloads());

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

  handle(
    literatureChannels.saveAdapterSettings,
    (_event, patch: Partial<LiteratureAdapterSettings>) => {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        throw new Error("设置参数格式无效。");
      }
      return getLiteratureStore().saveAdapterSettings(patch);
    },
  );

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
    async (_event, request: PublicPaperFetchPdfRequest) => {
      if (!request || typeof request !== "object" || typeof request.title !== "string") {
        throw new Error("公开开放全文 PDF 拉取参数无效。");
      }
      const result = await getLiteratureStore().publicFetchPdf(request);
      if (result.ok && request.importToPreview !== false && result.previewPaperId) {
        await broadcastLibraryChanged();
      }
      return result;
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
