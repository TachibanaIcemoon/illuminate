import { app, BrowserWindow, shell } from "electron";
import { join, resolve } from "node:path";

export interface MainWindowOptions {
  isDataPreview: boolean;
  compiledDirectory: string;
  appPath: string;
  getMainWindow(): BrowserWindow | null;
  setMainWindow(window: BrowserWindow | null): void;
  showMenuError(error: unknown): Promise<void>;
}

function devServerURL(): string | undefined {
  const value = process.env.VITE_DEV_SERVER_URL;
  if (!value) return undefined;
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
  ) {
    throw new Error("开发服务器地址必须是本机 HTTP 地址。 ");
  }
  return url.href;
}

function openExternalLink(
  value: string,
  showMenuError: MainWindowOptions["showMenuError"],
): void {
  try {
    const url = new URL(value);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    ) {
      void shell.openExternal(url.href).catch(showMenuError);
    }
  } catch {
    // Invalid and non-web links remain inside the denied navigation path.
  }
}

export async function createMainWindow({
  isDataPreview,
  compiledDirectory,
  appPath,
  getMainWindow,
  setMainWindow,
  showMenuError,
}: MainWindowOptions): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    title: isDataPreview ? "illuminate · 数据预览" : "illuminate",
    icon: resolve(appPath, "dist", "brand", "illuminate.png"),
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: "#e6edf8",
    ...(process.platform === "win32" ? {
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#00000000", symbolColor: "#6c7990", height: 36 },
      autoHideMenuBar: true,
    } : {}),
    webPreferences: {
      preload: join(compiledDirectory, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalLink(url, showMenuError);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== window.webContents.getURL()) {
      event.preventDefault();
      openExternalLink(url, showMenuError);
    }
  });
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (getMainWindow() === window) setMainWindow(null);
  });

  // Register the window before navigation: renderer IPC can run as soon as
  // preload/React starts, before loadFile/loadURL has resolved.
  setMainWindow(window);

  try {
    const developmentURL = devServerURL();
    if (developmentURL) {
      await window.loadURL(developmentURL);
    } else {
      const startInMolecules = isDataPreview || app.commandLine.getSwitchValue("workspace") === "molecules";
      await window.loadFile(resolve(appPath, "dist", "index.html"), {
        query: {
          ...(startInMolecules ? { workspace: "molecules" } : {}),
          ...(isDataPreview ? { dataPreview: "1" } : {}),
        },
      });
    }
  } catch (error) {
    if (getMainWindow() === window) setMainWindow(null);
    window.destroy();
    throw error;
  }
  return window;
}
