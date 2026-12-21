import { app, BrowserWindow, dialog } from "electron";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  configureApplicationProfile,
  initializeApplicationServices,
  type ApplicationServices,
} from "./application-startup.js";
import { createApplicationMenu, showApplicationError } from "./application-menu.js";
import { configureWindowsUpdates } from "./application-updates.js";
import { registerIPCHandlers } from "./ipc-handlers.js";
import { createMainWindow, syncNativeTheme } from "./main-window.js";

const compiledDirectory = dirname(fileURLToPath(import.meta.url));
const profile = configureApplicationProfile();
const { isDataPreview } = profile;

if (app.isPackaged && !app.requestSingleInstanceLock()) app.exit(0);

let mainWindow: BrowserWindow | null = null;
let applicationServices: ApplicationServices | undefined;
let disposeIPC: (() => void) | undefined;

// Child processes (Python/Multiwfn/Bader) and OCR workers must not outlive the app.
app.on("before-quit", () => {
  for (const dispose of [
    () => disposeIPC?.(),
    () => applicationServices?.atomic.dispose(),
    () => applicationServices?.calculator.dispose(),
    () => applicationServices?.wavefunction.dispose(),
  ]) {
    try { dispose(); } catch { /* quitting anyway */ }
  }
});
app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

function services(): ApplicationServices {
  if (!applicationServices) throw new Error("illuminate 尚未完成初始化。 ");
  return applicationServices;
}

function showMenuError(error: unknown): Promise<void> {
  return showApplicationError(error, {
    isDataPreview,
    getMainWindow: () => mainWindow,
  });
}

async function createWindow(): Promise<BrowserWindow> {
  return createMainWindow({
    isDataPreview,
    compiledDirectory,
    appPath: app.getAppPath(),
    getMainWindow: () => mainWindow,
    setMainWindow: (window) => { mainWindow = window; },
    showMenuError,
  });
}

app.whenReady().then(async () => {
  applicationServices = await initializeApplicationServices(profile);
  let preferences;
  try {
    preferences = (await applicationServices.store.load()).preferences;
    syncNativeTheme(preferences.appearance);
  } catch {
    // A damaged library is reported by the renderer; keep the system theme.
  }
  const updates=configureWindowsUpdates({isDataPreview,getWindow:()=>mainWindow},preferences);
  const actions = registerIPCHandlers({
    updates,
    getMainWindow: () => mainWindow,
    services,
  });
  disposeIPC = actions.dispose;
  await createWindow();
  createApplicationMenu({
    services,
    chooseAndImportPDFs: actions.chooseAndImportPDFs,
    checkForUpdates: updates?.open,
    showMenuError,
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow().catch(showMenuError);
    }
  });
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "应用启动失败。";
  dialog.showErrorBox("illuminate", message);
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
