import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { app, dialog, type BrowserWindow, type MessageBoxOptions } from "electron";
import { IPC_CHANNELS } from "../src/shared/ipc.js";
import type { Preferences } from "../src/shared/models.js";
import { channelFor, type UpdateStatus } from "../src/shared/softwareUpdate.js";
import { UpdateController } from "./update-controller.js";
import { checkGitHubWindowsUpdate, downloadWindowsUpdate } from "./update-release.js";

interface UpdateOptions {
  isDataPreview: boolean;
  getWindow(): BrowserWindow | null;
}

export function configureWindowsUpdates({isDataPreview,getWindow}: UpdateOptions, preferences?:Preferences) {
  const helper=join(process.resourcesPath,"windows-update","apply.ps1");
  if (!app.isPackaged || process.platform!=="win32" || !existsSync(helper)) return;
  const version=app.getVersion();
  const program=dirname(app.getPath("exe"));
  const kind=existsSync(join(program,".illuminate-portable.json")) ? "portable" : "installer";
  const publish=(status:UpdateStatus,open=false)=>{
    const win=getWindow();
    if (!win || win.isDestroyed()) return;
    win.setProgressBar(status.phase==="downloading"?(status.progress??0)/100:-1);
    win.webContents.send(IPC_CHANNELS.updateChanged,status,open);
  };
  const controller=new UpdateController({
    kind,publish,
    check:channel=>checkGitHubWindowsUpdate(version,fetch,channel),
    async prepare(release,progress,signal) {
      const asset=release[kind];
      const temp=await realpath(app.getPath("temp"));
      const directory=await mkdtemp(join(temp,"illuminate-download-"));
      const discard=async()=>{
        if(dirname(directory)===temp && await realpath(directory)===directory)
          await rm(directory,{recursive:true,force:true,maxRetries:3});
      };
      try {
        await downloadWindowsUpdate(asset,join(directory,asset.name),progress,
          AbortSignal.any([signal,AbortSignal.timeout(45*60_000)]));
        await copyFile(helper,join(directory,"apply.ps1"));
        await writeFile(join(directory,"update-plan.json"),JSON.stringify({
          kind,directory:program,version:release.version,package:asset.name,
          sha256:asset.sha256,bytes:asset.bytes,pid:process.pid,preview:isDataPreview,
        }),{flag:"wx"});
      } catch(error) { await discard();throw error; }
      return {discard,async install(){
        const win=getWindow();
        if(!win || win.isDestroyed())return false;
        const options:MessageBoxOptions={type:"question",title:"重启并更新",
          message:"安装 illuminate v"+release.version+"？",
          detail:"请先保存工作并等任务结束。程序将关闭，更新后会重新打开，保留你的资料和设置。",
          buttons:["重启并更新","稍后"],defaultId:1,cancelId:1};
        if((await dialog.showMessageBox(win,options)).response!==0)return false;
        const shell=join(process.env.SystemRoot??"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe");
        const child=spawn(shell,["-NoLogo","-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass",
          "-File",join(directory,"apply.ps1"),"-Plan",join(directory,"update-plan.json")],
          {cwd:temp,detached:true,windowsHide:true,stdio:"ignore"});
        await new Promise<void>((resolve,reject)=>{
          child.once("spawn",resolve);child.once("error",reject);
        });
        child.unref();
        app.quit();
        return true;
      }};
    },
  },preferences?.updateChannel??channelFor(version),preferences?.autoCheckUpdates!==false);
  if(!isDataPreview){
    setTimeout(()=>controller.background(),15_000).unref();
    setInterval(()=>controller.background(),6*60*60_000).unref();
  }
  app.once("before-quit",()=>controller.dispose());
  return {
    controller,
    open:async()=>{publish(controller.status(),true);await controller.action("check");},
    sync:(prefs:Preferences)=>controller.preferences(prefs.updateChannel??channelFor(version),prefs.autoCheckUpdates!==false),
  };
}
