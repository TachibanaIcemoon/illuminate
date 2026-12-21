import { app, dialog, safeStorage, session } from "electron";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CredentialVault } from "./credential-vault.js";
import { LibraryStore } from "./library-store.js";
import { AtomicModelingService } from "./atomic-modeling-service.js";
import { CalculatorService } from "./calculator-service.js";
import { WavefunctionEngineService } from "./wavefunction-engine.js";
import { ReactionStore } from "./reaction-store.js";
import { UnifiedExperimentStore } from "./unified-experiment-store.js";
import { APP_ID, APP_NAME } from "../src/shared/brand.js";
import {
  HPLC_STATISTICS_WORKBOOK_DIRECTORY, HPLC_STATISTICS_WORKBOOK_NAME, HPLC_STATISTICS_WORKBOOK_RESOURCE,
} from "../src/shared/hplc/workbook-source.js";
import type { HplcStore } from "./hplc-store.js";

export interface ApplicationProfile {
  isDataPreview: boolean;
  fixedDataRoot: string | undefined;
}

export interface ApplicationServices {
  store: LibraryStore;
  vault: CredentialVault;
  atomic: AtomicModelingService;
  calculator: CalculatorService;
  wavefunction: WavefunctionEngineService;
  literature?: import("./literature-store.js").LiteratureStore;
  campus?: import("./campus-session.js").CampusSession;
  reaction?: ReactionStore;
  hplc?: HplcStore;
  hplcWorkbookPath?: string;
  unifiedExperiments?: UnifiedExperimentStore;
}

// Run before ready, session access, or window creation so both launch modes
// select their entire profile before Electron creates any profile data.
export function configureApplicationProfile(): ApplicationProfile {
  const isDataPreview = app.commandLine.hasSwitch("data-preview");
  const previewDataRoot = isDataPreview
    ? resolve(app.getPath("appData"), APP_NAME + "-preview")
    : undefined;
  const fixedDataRoot =
    previewDataRoot ??
    (app.isPackaged ? resolve(app.getPath("appData"), APP_NAME) : undefined);
  app.setName(isDataPreview ? APP_NAME + "-preview" : APP_NAME);

  if (fixedDataRoot) {
    // One application, two launch modes. The optional preview launcher cannot
    // redirect either mode into the other's complete profile.
    try {
      for (const directory of [
        fixedDataRoot,
        join(fixedDataRoot, "logs"),
        join(fixedDataRoot, "crashes"),
      ]) {
        mkdirSync(directory, { recursive: true });
      }
      app.commandLine.removeSwitch("user-data-dir");
      app.commandLine.appendSwitch("user-data-dir", fixedDataRoot);
      app.setPath("userData", fixedDataRoot);
      app.setPath("sessionData", fixedDataRoot);
      app.setPath("crashDumps", join(fixedDataRoot, "crashes"));
      app.setAppLogsPath(join(fixedDataRoot, "logs"));
    } catch (error) {
      dialog.showErrorBox(
        isDataPreview ? "无法打开数据预览" : "无法打开 illuminate",
        `资料目录不可用：${fixedDataRoot}\n${error instanceof Error ? error.message : String(error)}`,
      );
      app.exit(1);
    }
  }

  return { isDataPreview, fixedDataRoot };
}

export async function initializeApplicationServices({
  isDataPreview,
  fixedDataRoot,
}: ApplicationProfile): Promise<ApplicationServices> {
  app.setAppUserModelId(isDataPreview ? APP_ID + ".preview" : APP_ID);
  // An explicit profile must isolate library/settings as well as Chromium data.
  // Keep the existing default location for normal launches and migrated users.
  const dataRoot =
    fixedDataRoot ??
    (app.commandLine.hasSwitch("user-data-dir")
      ? resolve(app.getPath("userData"))
      : resolve(app.getPath("appData"), APP_NAME));
  const store = new LibraryStore(dataRoot);
  const vault = new CredentialVault(dataRoot, {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (value) => safeStorage.encryptString(value),
    decrypt: (value) => safeStorage.decryptString(Buffer.from(value)),
  });
  await store.initialize();

  if (isDataPreview) {
    const exportsRoot = join(dataRoot, "Exports");
    mkdirSync(exportsRoot, { recursive: true });
    session.defaultSession.on("will-download", (_event, item) => {
      item.setSavePath(join(exportsRoot, item.getFilename()));
    });
  }

  const { allowMicrophone } = await import("./voice-input.js");
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(permission === "media" && "mediaTypes" in details &&
      allowMicrophone(contents, details.isMainFrame, details.mediaTypes));
  });
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  const appPath = app.getAppPath();
  const resourcesRoot = app.isPackaged ? process.resourcesPath
    : appPath.endsWith(".asar") ? dirname(appPath) : join(appPath, "resources");
  const atomic = new AtomicModelingService(resourcesRoot);
  const calculator = new CalculatorService(resourcesRoot);
  const wavefunction = new WavefunctionEngineService(
    join(resourcesRoot, "wavefunction-engine"),
    dataRoot,
  );
  const { HplcStore } = await import("./hplc-store.js");
  const hplc = new HplcStore(dataRoot, join(resourcesRoot, "hplc-archive", "7z.exe"));
  const workbookDirectory = app.isPackaged || appPath.endsWith(".asar")
    ? join(resourcesRoot, HPLC_STATISTICS_WORKBOOK_RESOURCE) : resolve(appPath, HPLC_STATISTICS_WORKBOOK_DIRECTORY);
  const hplcWorkbookPath = join(workbookDirectory, HPLC_STATISTICS_WORKBOOK_NAME);
  const { LiteratureStore } = await import("./literature-store.js");
  const { CampusSession } = await import("./campus-session.js");
  const campus=new CampusSession(join(dataRoot,"school-account.v1.bin"));
  const literature = new LiteratureStore(dataRoot,store,{key:async()=>{
    const {preferences}=await store.load();
    const config=preferences.configurations.openai;
    if(config&&config.baseURL.replace(/\/+$/,"")!=="https://api.openai.com/v1")return "";
    return vault.read("openai");
  }});
  const reaction = new ReactionStore(dataRoot);
  const unifiedExperiments = new UnifiedExperimentStore(dataRoot, {
    reactionStore: reaction,
    hplcStore: hplc,
    resourcesDirectory: resourcesRoot,
  });
  return {
    store,
    vault,
    atomic,
    calculator,
    wavefunction,
    literature,
    campus,
    hplc,
    hplcWorkbookPath,
    reaction,
    unifiedExperiments,
  };
}
