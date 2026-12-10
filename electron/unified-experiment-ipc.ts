import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { unifiedSkillsChannels } from "../src/shared/ipc.js";
import type {
  DesignPlanPayload,
  OptimizationCampaignPayload,
  ResearchWorkflowTaskRecord,
  SeparationPlanPayload,
  SpectrumQuantPayload,
  UnifiedExperimentRecord,
  UnifiedSkillsIPC,
} from "../src/shared/unified-skills/types.js";
import type { IPCHandlerOptions } from "./ipc-handlers.js";
import { UnifiedExperimentStore } from "./unified-experiment-store.js";

export function registerUnifiedExperimentHandlers({
  getMainWindow,
  services,
}: IPCHandlerOptions): { dispose(): void } {
  const registeredChannels: string[] = [];
  let fallbackStore: UnifiedExperimentStore | undefined;

  function assertTrustedWindow(event: IpcMainInvokeEvent): BrowserWindow {
    const mainWindow = getMainWindow();
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      throw new Error("拒绝来自未知页面的统一科学实验存储请求。");
    }
    return mainWindow;
  }

  function resolveStore(): UnifiedExperimentStore {
    const currentServices = services();
    if (currentServices.unifiedExperiments) {
      return currentServices.unifiedExperiments;
    }
    fallbackStore ??= new UnifiedExperimentStore(currentServices.store.root, {
      reactionStore: currentServices.reaction,
      hplcStore: currentServices.hplc,
    });
    return fallbackStore;
  }

  function handle<T extends unknown[], R>(
    channel: string,
    callback: (event: IpcMainInvokeEvent, ...args: T) => R | Promise<R>,
  ): void {
    ipcMain.removeHandler?.(channel);
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      assertTrustedWindow(event);
      return callback(event, ...(args as T));
    });
    registeredChannels.push(channel);
  }

  handle<[string], Awaited<ReturnType<UnifiedSkillsIPC["loadProjectSnapshot"]>>>(
    unifiedSkillsChannels.loadProjectSnapshot,
    (_event, projectId) => resolveStore().loadProjectSnapshot(projectId),
  );

  handle<[string, DesignPlanPayload], Awaited<ReturnType<UnifiedSkillsIPC["saveDesign"]>>>(
    unifiedSkillsChannels.saveDesign,
    (_event, projectId, design) => resolveStore().saveDesign(projectId, design),
  );

  handle<[string, SpectrumQuantPayload], Awaited<ReturnType<UnifiedSkillsIPC["saveSpectrumResult"]>>>(
    unifiedSkillsChannels.saveSpectrumResult,
    (_event, projectId, result) => resolveStore().saveSpectrumResult(projectId, result),
  );

  handle<[string, SeparationPlanPayload], Awaited<ReturnType<UnifiedSkillsIPC["saveSeparation"]>>>(
    unifiedSkillsChannels.saveSeparation,
    (_event, projectId, separation) => resolveStore().saveSeparation(projectId, separation),
  );

  handle<[string, OptimizationCampaignPayload], Awaited<ReturnType<UnifiedSkillsIPC["saveCampaign"]>>>(
    unifiedSkillsChannels.saveCampaign,
    (_event, projectId, campaign) => resolveStore().saveCampaign(projectId, campaign),
  );

  handle<[string, ResearchWorkflowTaskRecord], Awaited<ReturnType<UnifiedSkillsIPC["saveTask"]>>>(
    unifiedSkillsChannels.saveTask,
    (_event, projectId, task) => resolveStore().saveTask(projectId, task),
  );

  handle<[string, UnifiedExperimentRecord], Awaited<ReturnType<UnifiedSkillsIPC["saveExperiment"]>>>(
    unifiedSkillsChannels.saveExperiment,
    (_event, projectId, experiment) => resolveStore().saveExperiment(projectId, experiment),
  );

  handle<[], Awaited<ReturnType<UnifiedSkillsIPC["probeOptimizationEngines"]>>>(
    unifiedSkillsChannels.probeOptimizationEngines,
    () => resolveStore().probeOptimizationEngines(),
  );

  handle<
    [Parameters<UnifiedSkillsIPC["runOptimizationCalculation"]>[0]],
    Awaited<ReturnType<UnifiedSkillsIPC["runOptimizationCalculation"]>>
  >(unifiedSkillsChannels.runOptimizationCalculation, (_event, request) =>
    resolveStore().runOptimizationCalculation(request),
  );

  handle<[string], Awaited<ReturnType<UnifiedSkillsIPC["migrateLegacyProjectData"]>>>(
    unifiedSkillsChannels.migrateLegacyProjectData,
    (_event, projectId) => resolveStore().migrateLegacyProjectData(projectId),
  );

  return {
    dispose() {
      for (const channel of registeredChannels) {
        ipcMain.removeHandler?.(channel);
      }
      registeredChannels.length = 0;
      fallbackStore?.dispose();
      fallbackStore = undefined;
    },
  };
}
