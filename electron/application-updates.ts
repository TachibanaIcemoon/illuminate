import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { app, dialog, type BrowserWindow, type MessageBoxOptions } from "electron";
import { checkGitHubWindowsUpdate, downloadWindowsUpdate } from "./update-release.js";

interface UpdateOptions {
  isDataPreview: boolean;
  getWindow(): BrowserWindow | null;
}

export function configureWindowsUpdates({ isDataPreview, getWindow }: UpdateOptions): (() => Promise<void>) | undefined {
  const helper = join(process.resourcesPath, "windows-update", "apply.ps1");
  if (!app.isPackaged || process.platform !== "win32" || !existsSync(helper)) return;
  let active: Promise<void> | undefined;
  let dismissed: string | undefined;
  const program = dirname(app.getPath("exe"));
  const kind = existsSync(join(program, ".illuminate-portable.json")) ? "portable" : "installer";

  const show = (options: MessageBoxOptions) => {
    const window = getWindow();
    return window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  };

  async function check(manual: boolean) {
    const current = await checkGitHubWindowsUpdate(app.getVersion());
    if (!current) {
      if (manual) await show({ type: "info", title: "检查更新", message: "当前已是所用发行渠道的最新版。" });
      return;
    }
    if (!manual && dismissed === current.version) return;
    dismissed = current.version;
    const asset = current[kind];
    const choice = await show({
      type: "info", title: "illuminate 更新", message: "发现 v" + current.version,
      detail: "下载大小 " + (asset.bytes / 1024 ** 2).toFixed(0) + " MiB。下载和校验完成后，illuminate 会重启并继续使用当前资料与设置。",
      buttons: ["下载并更新", "稍后"], defaultId: 0, cancelId: 1,
    });
    if (choice.response !== 0) return;

    const temporary = await realpath(app.getPath("temp"));
    const directory = await mkdtemp(join(temporary, "illuminate-download-"));
    const window = getWindow();
    let started = false;
    try {
      await downloadWindowsUpdate(asset, join(directory, asset.name), (fraction) => {
        if (window && !window.isDestroyed()) window.setProgressBar(fraction);
      }, AbortSignal.timeout(45 * 60_000));
      const launcher = join(directory, "apply.ps1");
      const plan = join(directory, "update-plan.json");
      await copyFile(helper, launcher);
      await writeFile(plan, JSON.stringify({
        kind, directory: program, version: current.version, package: asset.name,
        sha256: asset.sha256, bytes: asset.bytes, pid: process.pid, preview: isDataPreview,
      }), { flag: "wx" });
      const shell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const child = spawn(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", launcher, "-Plan", plan], { cwd: temporary, detached: true, windowsHide: true, stdio: "ignore" });
      await new Promise<void>((resolve, reject) => {
        child.once("spawn", resolve);
        child.once("error", reject);
      });
      started = true;
      child.unref();
      app.quit();
    } finally {
      if (window && !window.isDestroyed()) window.setProgressBar(-1);
      if (!started && dirname(directory) === temporary) await rm(directory, { recursive: true, force: true });
    }
  }

  function begin(manual: boolean): Promise<void> {
    if (!active) active = check(manual).finally(() => { active = undefined; });
    return active;
  }

  if (!isDataPreview) {
    const background = () => void begin(false).catch((error) => console.warn("Update check:", error instanceof Error ? error.message : error));
    setTimeout(background, 15_000).unref();
    setInterval(background, 6 * 60 * 60_000).unref();
  }
  return () => begin(true);
}
