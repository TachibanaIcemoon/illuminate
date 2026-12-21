import { registerExtensions } from "./extension-ipc.js";
import { viewAction } from "./application-menu.js";
import { app, dialog, ipcMain, Menu, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { lstat } from "node:fs/promises";
import type { AIGenerateMessage, ImportResult, PDFHighlight } from "../src/shared/ipc.js";
import { IPC_CHANNELS } from "../src/shared/ipc.js";
import { windowMenuLabels, type WindowMenuRequest } from "../src/shared/windowMenu.js";
import type { LibraryData, Preferences, Provider } from "../src/shared/models.js";
import { configurationFor } from "../src/shared/models.js";
import { generateAIResponse, readEnvApiKey } from "./ai-service.js";
import { armVoice, cancelVoice, transcribeVoice } from "./voice-input.js";
import { transcribeDeepSeek } from "./deepseek-speech.js";
import { hasLocalSpeechModel, recognizeLocalNeuralSpeech, warmupLocalNeuralAsr } from "./local-neural-asr.js";
import type { ApplicationServices } from "./application-startup.js";
import { fetchGitHubReadme, searchResearchPapers } from "./research-service.js";
import { fetchCitationNeighborhood, searchCitationPapers } from "./citation-service.js";
import type { AtomicModelingRequest } from "../src/shared/atomic.js";
import type { CalculationRequest } from "../src/shared/calculator/protocol.js";
import type { BaderEngineRequest, WavefunctionEngineRequest } from "../src/shared/wavefunction.js";
import { registerProjectFileHandlers } from "./project-file-ipc.js";
import { registerReactionHandlers } from "./reaction-ipc.js";
import { registerHplcHandlers } from "./hplc-ipc.js";
import { registerTerminalHandlers } from "./terminal-ipc.js";
import { registerLiteratureHandlers } from "./literature-ipc.js";
import { registerUnifiedExperimentHandlers } from "./unified-experiment-ipc.js";
import { ocrChannels } from "../src/shared/ocr.js";
import type { DocumentOcrService } from "./document-ocr.js";
import { syncNativeTheme, prepareAssistantWindow } from "./main-window.js";

export interface IPCHandlerOptions {
  updates?:ReturnType<typeof import("./application-updates.js").configureWindowsUpdates>;
  getMainWindow(): BrowserWindow | null;
  services(): ApplicationServices;
}

export interface ApplicationActions {
  chooseAndImportPDFs(): Promise<ImportResult>;
  /** Aborts OCR work still owned by this module (quit-time cleanup). Never throws. */
  dispose(): void;
}

export function registerIPCHandlers({
  updates,
  getMainWindow,
  services,
}: IPCHandlerOptions): ApplicationActions {
  registerProjectFileHandlers({ getMainWindow, services });
  registerReactionHandlers({ getMainWindow, services });
  registerHplcHandlers({ getMainWindow, services });
  registerTerminalHandlers({ getMainWindow, services });
  const literatureIPC = registerLiteratureHandlers({ getMainWindow, services });
  const unifiedExperimentIPC = registerUnifiedExperimentHandlers({ getMainWindow, services });
  const activeAI = new Map<string,AbortController>();
  let documentOcr: Promise<DocumentOcrService> | undefined;
  let recoveryPending = false;

  function assertTrustedSender(event: IpcMainInvokeEvent): void {
    const mainWindow = getMainWindow();
    if (
      !mainWindow ||
      event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      throw new Error("拒绝来自未知页面的请求。 ");
    }
  }

  function notifyLibraryChanged(data: LibraryData): void {
    const mainWindow = getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC_CHANNELS.libraryChanged, data);
    }
  }

  async function chooseAndImportPDFs(): Promise<ImportResult> {
    const mainWindow = getMainWindow();
    if (!mainWindow) return { imported: [], rejected: [] };
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: "导入 PDF",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
    });
    if (selection.canceled) return { imported: [], rejected: [] };
    const result = await services().store.importPDFs(selection.filePaths);
    if (result.imported.length > 0) notifyLibraryChanged(await services().store.load());
    return result;
  }

  const trusted = <T extends unknown[], R>(
    handler: (event: IpcMainInvokeEvent, ...args: T) => R | Promise<R>,
  ) =>
    (event: IpcMainInvokeEvent, ...args: T): R | Promise<R> => {
      assertTrustedSender(event);
      return handler(event, ...args);
    };

  const closeExtensions=registerExtensions({getMainWindow,services},trusted);
  ipcMain.handle(IPC_CHANNELS.voiceLocalAvailable, trusted(()=>hasLocalSpeechModel()));
  ipcMain.handle(IPC_CHANNELS.voiceArm, trusted((event, id: string, engine?: Preferences["voiceEngine"]) => {
    armVoice(event.sender, id);
    if(engine==="sensevoice")warmupLocalNeuralAsr();
  }));
  ipcMain.handle(IPC_CHANNELS.voiceTranscribe, trusted((event, id: string, pcm: Uint8Array, engine?: Preferences["voiceEngine"]) =>
    transcribeVoice(event.sender, id, pcm, engine === "deepseek"
      ? (audio, signal) =>
          transcribeDeepSeek(audio, signal, {
            preferences: async () => (await services().store.load()).preferences,
            key: async () => (await services().vault.read("deepseek")).trim() || readEnvApiKey("deepseek"),
          })
      : engine==="sensevoice"?recognizeLocalNeuralSpeech:undefined)));
  ipcMain.handle(IPC_CHANNELS.voiceCancel, trusted((_event, id: string) => cancelVoice(id)));

  // A closed or crashed renderer can no longer cancel its own long-running work.
  async function withOwnerCleanup<R>(
    event: IpcMainInvokeEvent,
    cancel: () => void | Promise<void>,
    work: () => Promise<R>,
  ): Promise<R> {
    const onGone = () => { void Promise.resolve().then(cancel).catch(() => undefined); };
    event.sender.once("destroyed", onGone);
    event.sender.once("render-process-gone", onGone);
    try {
      return await work();
    } finally {
      event.sender.removeListener("destroyed", onGone);
      event.sender.removeListener("render-process-gone", onGone);
    }
  }

  ipcMain.handle(ocrChannels.recognize, trusted(async (event, input: unknown) => {
    documentOcr ??= import("./document-ocr.js").then(({ DocumentOcrService }) => new DocumentOcrService());
    const service = await documentOcr;
    return withOwnerCleanup(event, () => service.cancelAll(), () => service.recognize(input));
  }));
  ipcMain.handle(ocrChannels.cancel, trusted(async (_event, id: unknown) => (await documentOcr)?.cancel(id)));

  ipcMain.handle(
    IPC_CHANNELS.libraryLoad,
    trusted(() => services().store.load()),
  );
  ipcMain.handle(
    IPC_CHANNELS.libraryRecoverIndex,
    trusted(async (event) => {
      if (recoveryPending) throw new Error("资料库恢复正在进行，请稍候。");
      const mainWindow = getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error("应用窗口已关闭。");
      recoveryPending = true;
      try {
        const answer = await dialog.showMessageBox(mainWindow, {
          type: "warning",
          title: "备份索引并新建资料库",
          message: "是否备份无法读取的索引，并新建空的论文资料库？",
          detail: "此操作只处理 library.json，先保留旧索引副本，再重建索引。旧论文列表、收藏、笔记、研究记录和设置不会自动恢复。\n\n论文原件（Documents）、项目文件（Projects）、项目数据库（IndexedDB）和 API 凭据不会被清除。索引若已恢复正常，将直接重新打开，不会重建。",
          buttons: ["取消", "备份索引并新建"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (answer.response !== 1) return undefined;
        // Navigation/window changes while the native dialog was open must not
        // turn an old renderer request into a new filesystem operation.
        assertTrustedSender(event);
        if (mainWindow.isDestroyed()) throw new Error("应用窗口已关闭。");
        return await services().store.recoverIndex();
      } finally {
        recoveryPending = false;
      }
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.librarySave,
    trusted(async (_event, data: LibraryData) => {
      // The only renderer already owns this returned snapshot. Broadcasting it
      // can race a newer note/page edit and overwrite that newer local state.
      return services().store.save(data);
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.libraryImportPDFs,
    trusted(() => chooseAndImportPDFs()),
  );
  ipcMain.handle(
    IPC_CHANNELS.libraryRemovePaper,
    trusted(async (_event, id: string) => {
      const saved = await services().store.removePaper(id);
      notifyLibraryChanged(saved);
      return saved;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.libraryRevealDataFolder,
    trusted(async () => {
      const errorMessage = await shell.openPath(services().store.root);
      if (errorMessage) throw new Error(`无法打开数据目录：${errorMessage}`);
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.pdfRead,
    trusted((_event, id: string) => services().store.readPDF(id)),
  );
  ipcMain.handle(
    IPC_CHANNELS.pdfAddHighlights,
    trusted((_event, id: string, highlights: PDFHighlight[]) =>
      services().store.addHighlights(id, highlights),
    ),
  );
  ipcMain.handle(
    IPC_CHANNELS.pdfRemoveHighlights,
    trusted((_event, id: string) => services().store.removeHighlights(id)),
  );
  ipcMain.handle(
    IPC_CHANNELS.pdfExport,
    trusted(async (_event, id: string) => {
      if (!getMainWindow()) return false;
      const library = await services().store.load();
      const paper = library.papers.find((item) => item.id === id);
      if (!paper) throw new Error("论文不存在。 ");
      const selection = await dialog.showSaveDialog(getMainWindow()!, {
        title: "导出 PDF 副本",
        defaultPath: paper.filename,
        filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
      });
      if (selection.canceled || !selection.filePath) return false;
      const existing = await lstat(selection.filePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error("请选择常规文件。");
      await services().store.exportPDF(id, selection.filePath);
      return true;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.pdfOpen,
    trusted(async (_event, id: string) => {
      const path = await services().store.locatePDF(id);
      const errorMessage = await shell.openPath(path);
      if (errorMessage) throw new Error(`无法在默认 PDF 阅读器中打开：${errorMessage}`);
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.credentialsRead,
    trusted((_event, provider: Provider) => services().vault.read(provider)),
  );
  ipcMain.handle(
    IPC_CHANNELS.credentialsWrite,
    trusted((_event, provider: Provider, value: string) =>
      services().vault.write(provider, value),
    ),
  );
  ipcMain.handle(
    IPC_CHANNELS.settingsSave,
    trusted(async (_event, preferences: Preferences) => {
      const update=updates?.controller.status();
      if (preferences.updateChannel && update && preferences.updateChannel!==update.channel && ["downloading","ready","installing"].includes(update.phase))
        throw Error("请先取消下载或完成更新，再切换更新渠道。");
      const saved = await services().store.savePreferences(preferences);
      updates?.sync(saved.preferences);
      syncNativeTheme(saved.preferences.appearance);
      notifyLibraryChanged(saved);
      return saved;
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.aiGenerate,
    trusted(
      async (
        event,
        system: string,
        messages: AIGenerateMessage[],
        maxTokens?: number,
        requestID?: string,
        responseFormat?: "json",
        scope="interactive", metered=false,
      ) => {
        if (requestID !== undefined && (typeof requestID !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(requestID)))
          throw new Error("AI 请求标识无效。");
        if (responseFormat !== undefined && responseFormat !== "json")
          throw new Error("AI 响应格式无效。");
        if (typeof scope!=="string" || (scope!=="interactive" && !/^desk-[a-f0-9-]{36}$/.test(scope)))throw Error("请求范围无效。");
        if(scope!=="interactive" && [...activeAI.keys()].filter(k=>k!=="interactive").length>=2)throw Error("后台模型任务已满，请稍后重试。");
        if (activeAI.has(scope)) throw new Error("另一个模型任务正在进行，请完成或停止后再试。" );
        const controller = new AbortController();
        activeAI.set(scope,controller);
        const cancelOwner = () => controller.abort();
        event.sender.once("destroyed", cancelOwner);
        event.sender.once("render-process-gone", cancelOwner);
        try {
          const library = await services().store.load();
          const provider = library.preferences.provider;
          let input:number|undefined, output:number|undefined;
          const text=await generateAIResponse({
            onUsage(value){
              const v=value as Record<string,unknown>|undefined;
              const i=v?.prompt_tokens??v?.input_tokens, o=v?.completion_tokens??v?.output_tokens;
              if(typeof i==="number"&&Number.isSafeInteger(i)&&i>=0)input=i;
              if(typeof o==="number"&&Number.isSafeInteger(o)&&o>=0)output=o;
            },
            provider,
            configuration: configurationFor(library.preferences, provider),
            apiKey: await services().vault.read(provider),
            system,
            messages,
            maxTokens,
            responseFormat,
            signal: controller.signal,
            onProgress: requestID ? (progress) => {
              if (activeAI.get(scope)===controller && !controller.signal.aborted && !event.sender.isDestroyed())
                event.sender.send(IPC_CHANNELS.aiProgress, requestID, progress);
            } : undefined,
          });
          return metered ? {text,usage:input!==undefined&&output!==undefined?{input,output,estimated:false}:undefined} : text;
        } finally {
          event.sender.removeListener("destroyed", cancelOwner);
          event.sender.removeListener("render-process-gone", cancelOwner);
          if (activeAI.get(scope)===controller) activeAI.delete(scope);
        }
      },
    ),
  );
  ipcMain.handle(
    IPC_CHANNELS.aiCancel,
    trusted((_event,scope="interactive") => {
      activeAI.get(scope)?.abort();
      activeAI.delete(scope);
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.researchSearch,
    trusted(async (_event,topic:string,maxResults?:number,requestId?:string)=>{
      const store=services().literature;
      if(!store)return searchResearchPapers(topic,undefined,maxResults);
      const result=await store.search({query:topic,maxResults,readOnly:true,requestId});
      return result.records.map(({title,abstract,year,url,doi,paperId})=>({title,abstract,year,url,doi,paperId:paperId||doi}));
    }),
  );
  ipcMain.handle(
    IPC_CHANNELS.researchGithubReadme,
    trusted((_event, url: string) => fetchGitHubReadme(url)),
  );
  ipcMain.handle(IPC_CHANNELS.citationSearch, trusted((_event, query: unknown) => searchCitationPapers(query)));
  ipcMain.handle(IPC_CHANNELS.citationExpand, trusted((_event, identifier: unknown) => fetchCitationNeighborhood(identifier)));
  ipcMain.handle(IPC_CHANNELS.sideWindow,trusted(()=>prepareAssistantWindow(getMainWindow()!)));
  ipcMain.handle(IPC_CHANNELS.appView,trusted((_event,action:unknown)=>viewAction(getMainWindow(),action)));
  ipcMain.handle(IPC_CHANNELS.updateStatus,trusted(()=>updates?.controller.status()??{phase:"disabled",channel:"stable",autoCheck:false}));
  ipcMain.handle(IPC_CHANNELS.updateAction,trusted((_event,action:unknown)=>{
    if(!updates)throw Error("此版本未包含更新组件。");
    if(action!=="check" && action!=="download" && action!=="cancel" && action!=="install")throw Error("更新操作无效。");
    return updates.controller.action(action);
  }));
  ipcMain.handle(
    IPC_CHANNELS.appVersion,
    trusted(() => app.getVersion()),
  );
  ipcMain.handle(
    IPC_CHANNELS.appShowMenu,
    trusted((_event, request?: WindowMenuRequest) => {
      const window = getMainWindow();
      const menu = Menu.getApplicationMenu();
      if (!window || window.isDestroyed() || !menu) return;
      if (request === undefined) {
        menu.popup({ window });
        return;
      }
      if (!request || typeof request.section !== "string" || !Object.hasOwn(windowMenuLabels, request.section) ||
          !Number.isFinite(request.x) || !Number.isFinite(request.y)) {
        throw new Error("应用菜单或打开位置无效。");
      }
      const { width, height } = window.getContentBounds();
      const zoom = window.webContents.getZoomFactor();
      const x = Math.min(Math.max(Math.round(request.x * zoom), 0), Math.max(0, width - 1));
      const y = Math.min(Math.max(Math.round(request.y * zoom), 0), Math.max(0, height - 1));
      menu.getMenuItemById(request.section)?.submenu?.popup({ window, x, y });
    }),
  );
  ipcMain.handle(IPC_CHANNELS.calculatorCompute, trusted((event, request:CalculationRequest) => {
    const owner=event.sender.id, calculator=services().calculator;
    return withOwnerCleanup(event, () => calculator.cancel(owner, request?.jobID), () => calculator.compute(owner,request));
  }));
  ipcMain.handle(IPC_CHANNELS.calculatorCancel, trusted((event, jobID:string) => services().calculator.cancel(event.sender.id,jobID)));
  ipcMain.handle(IPC_CHANNELS.atomicPerform, trusted((event, request: AtomicModelingRequest) =>
    withOwnerCleanup(event, () => services().atomic.cancel(), () => services().atomic.perform(request))));
  ipcMain.handle(IPC_CHANNELS.atomicCapabilities, trusted(() => services().atomic.capabilities()));
  ipcMain.handle(IPC_CHANNELS.atomicCancel, trusted(() => services().atomic.cancel()));
  ipcMain.handle(IPC_CHANNELS.wavefunctionStatus, trusted(() => services().wavefunction.status()));
  ipcMain.handle(IPC_CHANNELS.wavefunctionConfigure, trusted((_event, tool: "multiwfn" | "bader") => services().wavefunction.configure(tool, getMainWindow() ?? undefined)));
  ipcMain.handle(IPC_CHANNELS.wavefunctionCalculate, trusted((event, request: WavefunctionEngineRequest) =>
    withOwnerCleanup(event, () => services().wavefunction.cancel(request?.jobID), () => services().wavefunction.calculate(request))));
  ipcMain.handle(IPC_CHANNELS.wavefunctionBader, trusted((event, request: BaderEngineRequest) =>
    withOwnerCleanup(event, () => services().wavefunction.cancel(request?.jobID), () => services().wavefunction.bader(request))));
  ipcMain.handle(IPC_CHANNELS.wavefunctionCancel, trusted((_event, jobID: string) => services().wavefunction.cancel(jobID)));

  return {
    chooseAndImportPDFs,
    dispose() {
      closeExtensions();
      cancelVoice();
      for (const controller of activeAI.values())controller.abort();
      activeAI.clear();
      try {
        literatureIPC.dispose();
      } catch {
        // Ignore quit-time cleanup errors.
      }
      try {
        unifiedExperimentIPC.dispose();
      } catch {
        // Ignore quit-time cleanup errors.
      }
      try {
        services().unifiedExperiments?.dispose();
      } catch {
        // Services may not be initialized in isolated test harnesses.
      }
      try {
        services().literature?.dispose();
      } catch {
        // Services may not be initialized in isolated test harnesses.
      }
      void documentOcr?.then((service) => service.dispose()).catch(() => undefined);
    },
  };
}
