import { randomUUID } from "node:crypto";
import { app, BrowserWindow, nativeTheme, shell } from "electron";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { BRAND_ASSET } from "../src/shared/brand.js";

const THEME_COLORS = {
  dark: { background: "#08101E", symbol: "#F8FAFC" },
  light: { background: "#F8FAFF", symbol: "#0A1D42" },
} as const;

/** `dist/` exists only after a build; fall back to `public/` so `npm run dev` has an icon. */
export function resolveBrandIcon(appPath: string): string {
  const built = resolve(appPath, "dist", BRAND_ASSET);
  return existsSync(built) ? built : resolve(appPath, "public", BRAND_ASSET);
}

/** Mirrors the saved appearance preference onto Chromium/Windows native chrome. */
export function syncNativeTheme(appearance: unknown): void {
  if (appearance === "light" || appearance === "dark" || appearance === "system") {
    nativeTheme.themeSource = appearance;
  }
}

function applyWindowTheme(window: BrowserWindow): void {
  if (window.isDestroyed()) return;
  const colors = nativeTheme.shouldUseDarkColors ? THEME_COLORS.dark : THEME_COLORS.light;
  window.setBackgroundColor(colors.background);
  if (process.platform === "win32") {
    try {
      window.setTitleBarOverlay({ color: "#00000000", symbolColor: colors.symbol, height: 36 });
    } catch {
      // Overlay is unavailable when the window has no custom title bar.
    }
  }
}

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

const permissions=new WeakMap<BrowserWindow,{token:string;expiry:number}>();
export function prepareAssistantWindow(owner:BrowserWindow){
  const token="illuminate-side-"+randomUUID();
  permissions.set(owner,{token,expiry:Date.now()+4000});
  return token;
}

export async function createMainWindow({
  isDataPreview,
  compiledDirectory,
  appPath,
  getMainWindow,
  setMainWindow,
  showMenuError,
}: MainWindowOptions): Promise<BrowserWindow> {
  const initialColors = nativeTheme.shouldUseDarkColors ? THEME_COLORS.dark : THEME_COLORS.light;
  const window = new BrowserWindow({
    title: isDataPreview ? "illuminate · 数据预览" : "illuminate",
    icon: resolveBrandIcon(appPath),
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: initialColors.background,
    ...(process.platform === "win32" ? {
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#00000000", symbolColor: initialColors.symbol, height: 36 },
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
  window.webContents.setWindowOpenHandler(({ url,frameName,postBody }) => {
    const permission=permissions.get(window);
    if(permission&&permission.token===frameName){
      permissions.delete(window);
      if(!postBody&&permission.expiry>Date.now()&&url==="about:blank"&&getMainWindow()===window)
        return {action:"allow",outlivesOpener:false,overrideBrowserWindowOptions:{
          title:"illuminate · AI 助手",width:442,height:760,minWidth:376,minHeight:520,
          autoHideMenuBar:true,backgroundColor:initialColors.background,icon:resolveBrandIcon(appPath),
          webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,allowRunningInsecureContent:false}
        }};
      return {action:"deny"};
    }
    openExternalLink(url, showMenuError);
    return { action: "deny" };
  });
  window.webContents.on("did-create-window",(child)=>{
    child.setMenu(null);
    child.webContents.setWindowOpenHandler(({url})=>{openExternalLink(url,showMenuError);return {action:"deny"};});
    child.webContents.on("will-navigate",(e,url)=>{e.preventDefault();openExternalLink(url,showMenuError);});
    child.webContents.on("will-attach-webview",e=>e.preventDefault());
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== window.webContents.getURL()) {
      event.preventDefault();
      openExternalLink(url, showMenuError);
    }
  });
  window.once("ready-to-show", () => window.show());
  const onThemeUpdated = () => applyWindowTheme(window);
  nativeTheme.on("updated", onThemeUpdated);
  window.on("closed", () => {
    nativeTheme.removeListener("updated", onThemeUpdated);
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
