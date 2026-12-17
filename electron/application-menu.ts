import { app, BrowserWindow, dialog, Menu, nativeImage, shell, type MenuItemConstructorOptions } from "electron";
import { APP_NAME, APP_TAGLINE } from "../src/shared/brand.js";
import { resolveBrandIcon } from "./main-window.js";
import { windowMenuLabels } from "../src/shared/windowMenu.js";
import type { ImportResult } from "../src/shared/ipc.js";
import type { ApplicationServices } from "./application-startup.js";

export interface ApplicationDialogOptions {
  isDataPreview: boolean;
  getMainWindow(): BrowserWindow | null;
}

export interface ApplicationMenuOptions {
  services(): ApplicationServices;
  chooseAndImportPDFs(): Promise<ImportResult>;
  checkForUpdates?: () => Promise<void>;
  showMenuError(error: unknown): Promise<void>;
}

export async function showApplicationError(
  error: unknown,
  { isDataPreview, getMainWindow }: ApplicationDialogOptions,
): Promise<void> {
  const message = error instanceof Error ? error.message : "操作失败。";
  const options = {
    type: "error",
    title: isDataPreview ? "illuminate · 数据预览" : APP_NAME,
    message,
  } as const;
  const mainWindow = getMainWindow();
  if (mainWindow) await dialog.showMessageBox(mainWindow, options);
  else await dialog.showMessageBox(options);
}

export function viewAction(window:BrowserWindow|null,action:unknown) {
  if(!window||window.isDestroyed())return;
  const view=window.webContents;
  switch(action){
    case "reload":view.reload();break;
    case "fullscreen":window.setFullScreen(!window.isFullScreen());break;
    case "zoomReset":view.setZoomLevel(0);break;
    case "zoomIn":case "zoomOut":
      view.setZoomLevel(Math.min(5,Math.max(-3,view.getZoomLevel()+(action==="zoomIn"?1:-1))));
      break;
    default:throw Error("未知视图操作");
  }
}

export function createApplicationMenu({
  services,
  chooseAndImportPDFs,
  checkForUpdates,
  showMenuError,
}: ApplicationMenuOptions): void {
  const template: MenuItemConstructorOptions[] = [
    {
      id: "file", label: windowMenuLabels.file,
      submenu: [
        {
          label: "导入 PDF…",
          click: () => void chooseAndImportPDFs().catch(showMenuError),
        },
        {
          label: "打开数据目录",
          click: () =>
            void shell.openPath(services().store.root).then((message) => {
              if (message) throw new Error(message);
            }).catch(showMenuError),
        },
        { type: "separator" },
        { role: "quit", label: "退出" },
      ],
    },
    {
      id: "edit", label: windowMenuLabels.edit,
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
    {
      id: "view", label: windowMenuLabels.view,
      submenu: [
        { click:()=>viewAction(BrowserWindow.getFocusedWindow(),"reload"), label: "重新载入" },
        { click:()=>viewAction(BrowserWindow.getFocusedWindow(),"zoomReset"), label: "实际大小" },
        { click:()=>viewAction(BrowserWindow.getFocusedWindow(),"zoomIn"), label: "放大" },
        { click:()=>viewAction(BrowserWindow.getFocusedWindow(),"zoomOut"), label: "缩小" },
        { type: "separator" },
        { click:()=>viewAction(BrowserWindow.getFocusedWindow(),"fullscreen"), label: "全屏" },
        ...(!app.isPackaged
          ? ([{ role: "toggleDevTools", label: "开发者工具" }] as MenuItemConstructorOptions[])
          : []),
      ],
    },
    {
      label: "窗口",
      submenu: [
        { role: "minimize", label: "最小化" },
        { role: "close", label: "关闭" },
      ],
    },
  ];
  template.push({
    id: "help", label: windowMenuLabels.help, submenu: [
      ...(checkForUpdates ? [{ label: "检查更新…", click: () => void checkForUpdates().catch(showMenuError) },
        { type: "separator" as const }] : []), {
      label: "关于 illuminate",
      click: () => {
        const info = { type: "info", title: "关于 illuminate", message: APP_NAME,
          detail: APP_TAGLINE + "\nV" + app.getVersion(),
          icon: nativeImage.createFromPath(resolveBrandIcon(app.getAppPath())).resize({ width: 64 }),
        } as const;
        const window = BrowserWindow.getFocusedWindow();
        void (window ? dialog.showMessageBox(window, info) : dialog.showMessageBox(info)).catch(showMenuError);
      },
    }],
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
