import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { BrowserWindow, Menu, clipboard, shell, dialog, session, type Session } from "electron";
import { campusLoginAddress, isFudanAuthPage, isFudanWebVPN, FUDAN_WEBVPN } from "../src/shared/literature/fudan.js";
import { openPortalDoi } from "./campus-portal.js";
import { webLink } from "./paper-metadata.js";
import { paperURL } from "../src/shared/literature/intent.js";
import type { CampusProfile, CampusStatus } from "../src/shared/literature/types.js";
import { articleAddress, checkedProfile, profileKey, schoolUrl } from "./campus-download.js";

interface ActiveSession {
  partition:Session;
  profile:CampusProfile;
  controller:AbortController;
  approved:boolean;
}
function safeLocation(input:string) {
  try {return schoolUrl(input);} catch {return undefined;}
}

// Authentication is performed entirely inside the school website. The old account file
// is never decrypted. Its owner can explicitly erase it from Settings.
export class CampusSession {
  private active?:ActiveSession;
  private loginWindow?:BrowserWindow;
  private readers=new Set<BrowserWindow>();
  constructor(private readonly oldAccountPath?:string) {}
  state(saved:CampusProfile={portal:FUDAN_WEBVPN,quickJump:true}):CampusStatus {
    return {profile:this.active?.profile??saved,phase:this.loginWindow?"signing-in":this.active?.approved?"ready":"signed-out",
      legacyAccount:!!this.oldAccountPath&&existsSync(this.oldAccountPath)};
  }
  async forget(){if(this.oldAccountPath&&existsSync(this.oldAccountPath))await unlink(this.oldAccountPath);}

  async open(parent:BrowserWindow,setting:CampusProfile) {
    const profile=checkedProfile(setting);
    if(parent.isDestroyed())throw Error("登录窗口已关闭。");
    if(this.loginWindow){this.loginWindow.focus();throw Error("请先在学校窗口完成登录。");}
    const entry=campusLoginAddress(profile.portal);
    const url=schoolUrl(entry);
    if(this.active&&profileKey(this.active.profile)!==profileKey(profile))await this.disconnect();
    if(!this.active){
      const partition=session.fromPartition("illuminate-library-"+randomUUID(),{cache:false});
      partition.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
      partition.setPermissionCheckHandler(()=>false);
      partition.on("will-download",(event,item,contents)=>{
        if(![...this.readers].some(win=>!win.isDestroyed()&&win.webContents===contents)){
          event.preventDefault();return;
        }
        // Always prompt the user. Never pick a file, start a queue or import automatically.
        item.setSaveDialogOptions({title:"另存为",properties:["showOverwriteConfirmation"]});
      });
      this.active={partition,profile,controller:new AbortController(),approved:false};
    }
    const active=this.active;
    const profileOptions={session:active.partition,nodeIntegration:false,contextIsolation:true,sandbox:true,
      webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,spellcheck:false,devTools:false};
    const frame=this.loginWindow=new BrowserWindow({parent,title:"学校登录 · "+url.host,width:1070,height:795,
      minWidth:580,minHeight:440,autoHideMenuBar:false,webPreferences:profileOptions});
    return new Promise<CampusStatus>((resolve,reject)=>{
      let complete=false;
      const popups=new Set<BrowserWindow>();
      const menu=Menu.buildFromTemplate([
        {label:"完成登录，返回 illuminate",click:(_item,focused)=>{
          const current=focused instanceof BrowserWindow?focused:frame;
          if(current.webContents.session!==active.partition||active!==this.active)return;
          const address=safeLocation(current.webContents.getURL());
          if(!address||isFudanAuthPage(address)||/\/(?:login|sso|captcha|authserver)(?:\/|$)/i.test(address.pathname)){
            current.setTitle("请先完成统一认证，进入学校资源页后再返回");return;
          }
          complete=true;frame.destroy();
        }},
        {label:"学校入口",click:()=>{void frame.loadURL(entry).catch(()=>undefined);}},
        {label:"后退",click:()=>{if(frame.webContents.navigationHistory.canGoBack())frame.webContents.navigationHistory.goBack();}},
        {label:"刷新",click:()=>frame.reload()},
        {label:"取消",click:()=>frame.destroy()},
      ]);
      frame.setMenu(menu);
      frame.on("closed",()=>{
        for(const child of popups)if(!child.isDestroyed())child.destroy();
        popups.clear();
        this.loginWindow=undefined;
        if(this.active===active && complete){active.approved=true;}
        if(!complete){
          if(this.active===active&&!active.approved)this.dispose();
          reject(new Error("已关闭学校登录窗口。"));
        }
        else resolve(this.state(profile));
      });
      const guard=(win:BrowserWindow)=>{
        const web=win.webContents;
        const allow=(event: Electron.Event,next:string)=>{if(!safeLocation(next))event.preventDefault();};
        web.on("will-navigate",allow);
        web.on("will-redirect",allow);
        web.on("page-title-updated",event=>event.preventDefault());
        web.on("did-navigate",(_e,next)=>{
          const location=safeLocation(next);
          const host=location?.host;
          if(!win.isDestroyed())win.setTitle("学校登录 · "+(host??"请核对地址")+"  |  "+
            (location&&isFudanWebVPN(next)&&isFudanAuthPage(location)?"请使用左侧「统一认证」进入复旦 UIS":
            "验证后点击「完成登录」"));
        });
        web.setWindowOpenHandler(({url:target})=>{
          if(!safeLocation(target))return {action:"deny"};
          return {action:"allow",overrideBrowserWindowOptions:{
            parent:frame, webPreferences:profileOptions, autoHideMenuBar:false,
          }};
        });
        web.on("did-create-window",child=>{
          if(frame.isDestroyed()){child.destroy();return;}
          popups.add(child);
          child.once("closed",()=>popups.delete(child));
          child.setMenu(menu);guard(child);
        });
      };
      guard(frame);
      void frame.loadURL(url.href).catch(()=>{
        if(frame.isDestroyed() || frame.webContents.getURL().startsWith("https://"))return;
        reject(new Error("无法打开学校认证入口，请核对网址或网络。"));
        frame.destroy();
      });
    });
  }

  async openArticle(parent:BrowserWindow,target:{doi?:string;url?:string},direct=false){
    const safe=webLink(paperURL(target));
    if(!safe)throw Error("没有可打开的 HTTPS 论文地址。");
    const active=this.active;
    if(direct||!active?.approved){await shell.openExternal(safe);return;}
    const profile=active.profile;
    const options={session:active.partition,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,
      allowRunningInsecureContent:false,webviewTag:false,spellcheck:false,devTools:false};
    const win=new BrowserWindow({parent,title:"正在打开论文…",width:1160,height:820,webPreferences:options});
    const tracked=(child:BrowserWindow)=>{
      this.readers.add(child);
      child.once("closed",()=>this.readers.delete(child));
      const web=child.webContents;
      const allow=(event:Electron.Event,next:string)=>{if(!safeLocation(next))event.preventDefault();};
      web.on("will-navigate",allow);web.on("will-redirect",allow);
      web.on("page-title-updated",e=>e.preventDefault());
      web.on("did-navigate",(_e,url)=>{if(!child.isDestroyed())child.setTitle("论文原站 · "+(safeLocation(url)?.host??"请核对网址"));});
      web.setWindowOpenHandler(({url})=>safeLocation(url)?{action:"allow",overrideBrowserWindowOptions:{parent:child,webPreferences:options}}:{action:"deny"});
      web.on("did-create-window",tracked);
      child.setMenu(Menu.buildFromTemplate([
        {label:"后退",click:()=>{if(web.navigationHistory.canGoBack())web.navigationHistory.goBack();}},
        {label:"刷新",click:()=>web.reload()},
        {label:"学校入口",click:()=>void child.loadURL(profile.portal).catch(()=>undefined)},
        {label:"复制论文链接",click:()=>clipboard.writeText(safe)},
        {label:"浏览器直达原站",click:()=>void shell.openExternal(safe).catch(()=>undefined)},
      ]));
    };
    tracked(win);
    const closed=new AbortController();
    win.once("closed",()=>closed.abort());
    try{
      let address:string;
      if(profile.resolver?.includes("{url}"))address=schoolUrl(profile.resolver.replace("{url}",encodeURIComponent(safe))).href;
      else if(profile.resolver&&target.doi)address=articleAddress(target.doi,profile).href;
      else if(profile.quickJump||isFudanWebVPN(profile.portal))
        address=(await openPortalDoi(active.partition,profile.portal,new URL(safe),
          AbortSignal.any([closed.signal,active.controller.signal]))).href;
      else address=safe;
      if(win.isDestroyed())return;
      await win.loadURL(address);
    }catch{
      if(win.isDestroyed())return;
      await win.loadURL(profile.portal).catch(()=>undefined);
      if(!win.isDestroyed())void dialog.showMessageBox(win,{type:"info",message:"学校入口未能直接打开这篇论文",
        detail:"请检查登录是否过期。可用上方「复制论文链接」粘贴到学校的快速跳转栏，或选择「浏览器直达原站」。"});
    }
  }
  async disconnect() {
    const active=this.active;
    this.active=undefined;
    if(this.loginWindow&&!this.loginWindow.isDestroyed())this.loginWindow.destroy();
    for(const win of this.readers)if(!win.isDestroyed())win.destroy();
    this.readers.clear();
    if(!active)return;
    active.controller.abort();
    await active.partition.closeAllConnections();
    await active.partition.clearStorageData();
    await active.partition.clearAuthCache();
  }

  dispose(){ void this.disconnect().catch(()=>undefined); }
}
