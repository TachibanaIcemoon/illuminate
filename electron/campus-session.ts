import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { BrowserWindow, Menu, net, session, type Session } from "electron";
import { CampusAccounts, pageAddress } from "./campus-accounts.js";
import { schoolSignIn } from "./campus-sign-in.js";
import { campusLoginAddress, isFudanAuthPage, isFudanWebVPN, needsUISBinding } from "../src/shared/literature/fudan.js";
import { openPortalDoi } from "./campus-portal.js";
import { inspectPDF } from "./pdf-inspector.js";
import type { CampusProfile, CampusStatus } from "../src/shared/literature/types.js";
import { articleAddress, campusArticle, CampusError, campusPageLimit, campusPDFLimit, checkedProfile,
  defaultCampus, profileKey, schoolUrl, type CampusRead, type CampusReply } from "./campus-download.js";

// Each request uses Chromium's own cookie jar. No cookie or credential is copied into the renderer.
export function sessionReader(partition:Session):CampusRead {
  return (url,signal) => new Promise<CampusReply>((resolve,reject)=>{
    signal.throwIfAborted();
    const request=net.request({session:partition, method:"GET", url:schoolUrl(url.href).href,
      redirect:"manual", credentials:"include", useSessionCookies:true, cache:"no-store"});
    let done=false;
    const finish=(value:CampusReply|Error)=>{
      if(done)return;
      done=true;signal.removeEventListener("abort",abort);
      if(value instanceof Error) reject(value);else resolve(value);
    };
    const abort=()=>{finish(new CampusError("timeout"));request.abort();};
    const fail=()=>finish(new CampusError("offline"));
    signal.addEventListener("abort",abort,{once:true});
    request.setHeader("Accept","application/pdf,text/html,application/xhtml+xml;q=0.9");
    request.on("error",fail);
    request.on("redirect",(status,_method,location)=>{
      finish({status,location,contentType:"",bytes:new Uint8Array()});
      request.abort();
    });
    request.on("response",response=>{
      const status=response.statusCode;
      const header=(name:string)=>String(response.headers[name]??"");
      const contentType=header("content-type");
      const limit=/html/i.test(contentType)?campusPageLimit:campusPDFLimit;
      const chunks:Buffer[]=[];
      let length=0;
      const refuse=()=>{finish(new CampusError("format"));request.abort();};
      response.on("error",fail);
      response.on("aborted",fail);
      if(status!==200){
        finish({status,contentType,location:header("location"),bytes:new Uint8Array()});
        request.abort();return;
      }
      if(Number(header("content-length"))>limit)return refuse();
      response.on("data",(chunk:Buffer)=>{
        if(done)return;
        length+=chunk.length;
        if(length>limit)return refuse();
        chunks.push(chunk);
      });
      response.on("end",()=>{if(!done)finish({status,contentType,bytes:Buffer.concat(chunks,length)});});
    });
    // Electron can close the request's write side before the response event.
    // Only the response stream, network error or abort signal settles the read.
    request.end();
  });
}

interface ActiveSession {
  sessionID:string;
  savedAccountID?:string;
  partition:Session;
  profile:CampusProfile;
  controller:AbortController;
  lastHost?:string;
  approved:boolean;
  limitedUntil?:number;
}

function safeLocation(input:string) {
  try {return schoolUrl(input);} catch {return undefined;}
}

/** Dedicated in-memory web session. Only the optional account is durable. */
export class CampusSession {
  private active?:ActiveSession;
  private loginWindow?:BrowserWindow;
  private pending?:Promise<CampusStatus>;
  private changing=false;
  constructor(readonly accounts?:CampusAccounts) {}

  identity() {
    return this.active?.approved?this.active.sessionID:undefined;
  }

  state(saved:CampusProfile=defaultCampus):CampusStatus {
    const active=this.active;
    const account=this.accounts?.status();
    return {...account,profile:active?.profile??account?.account?.profile??saved,phase:this.loginWindow?"signing-in":!active?.approved?"signed-out":
      active.lastHost?"verified":"ready",lastHost:active?.lastHost};
  }

  async changeAccount(change:(store:CampusAccounts)=>Promise<void>) {
    if(!this.accounts)throw Error("学校账号存储不可用。");
    if(this.changing)throw Error("正在更新学校账号，请稍后重试。");
    this.changing=true;
    try {
      await this.disconnect();
      await change(this.accounts);
      return this.state();
    }finally{this.changing=false;}
  }

  async signIn(parent:BrowserWindow, force=false):Promise<CampusStatus> {
    if(this.changing)throw Error("正在更新学校账号。");
    if(this.pending){this.loginWindow?.focus();return this.pending;}
    if(this.loginWindow){this.loginWindow.focus();throw Error("请先完成当前登录。");}
    if(!force && this.active?.approved)return this.state();
    const account=this.accounts?.status().account;
    if(!account?.enabled)throw Error("请在设置中保存并启用学校账号，或选择手动登录。");
    const accountID=this.accounts?.activeID;
    const begin=async()=>{
      if(this.active)await this.disconnect();
      // A legacy binding can still enter UIS manually, without a preload
      // or any attempt to retrieve credentials.
      if(account.requiresUISBinding && this.accounts?.status().account?.requiresUISBinding){
        return this.open(parent,account.profile);
      }
      if(!this.accounts?.activeID||this.accounts.activeID!==accountID||this.changing)
        throw Error("学校账号已变更，请重新登录。");
      return this.open(parent,account.profile,undefined,{saved:true});
    };
    this.pending=begin();
    try{return await this.pending;}finally{this.pending=undefined;}
  }

  async pickLoginPage(parent:BrowserWindow,portal:string) {
    // Use an independent window: selecting an address never signs the user
    // into the active download session or reads any field on the remote page.
    const picker=new CampusSession();
    let address="";
    try{
      await picker.open(parent,{portal},undefined,{pick:page=>{address=page;}});
      if(!address)throw Error("未选择登录页。");
      return address;
    }finally{await picker.disconnect();}
  }

  async open(parent:BrowserWindow,setting:CampusProfile,doi?:string,mode:{saved?:boolean;pick?:(page:string)=>void}={}) {
    const profile=checkedProfile(setting);
    if(this.changing||parent.isDestroyed())throw Error("暂时无法打开学校登录页。");
    if(this.loginWindow){this.loginWindow.focus();throw Error("请先在已打开的学校窗口完成登录。");}
    const entry=campusLoginAddress(profile.portal);
    const url=doi?articleAddress(doi,profile):schoolUrl(entry);
    if(this.active && profileKey(profile)!==profileKey(this.active.profile))await this.disconnect();
    if(!this.active){
      const partition=session.fromPartition("illuminate-library-"+randomUUID(),{cache:false});
      partition.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
      partition.setPermissionCheckHandler(()=>false);
      partition.on("will-download",event=>event.preventDefault());
      this.active={partition,profile,controller:new AbortController(),approved:false,sessionID:randomUUID(),
        savedAccountID:mode.saved?this.accounts?.activeID:undefined};
    }
    const active=this.active;
    const profileOptions={session:active.partition,nodeIntegration:false,contextIsolation:true,sandbox:true,
      ...(mode.saved?{preload:fileURLToPath(new URL("./campus-form.cjs",import.meta.url))}:{}),
      webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,spellcheck:false,devTools:false};
    const frame=this.loginWindow=new BrowserWindow({parent,title:"学校登录 · "+url.host,width:1070,height:795,
      minWidth:580,minHeight:440,autoHideMenuBar:false,webPreferences:profileOptions});
    return new Promise<CampusStatus>((resolve,reject)=>{
      let complete=false;
      const popups=new Set<BrowserWindow>();
      const finish=()=>{
        if(this.active!==active || frame.isDestroyed() ||
          active.savedAccountID && active.savedAccountID!==this.accounts?.activeID)return;
        complete=true;frame.destroy();
      };
      const attempt=mode.saved && this.accounts?schoolSignIn(this.accounts,finish):undefined;
      const menu=Menu.buildFromTemplate([
        {label:mode.pick?"选择当前登录页":"完成登录，返回 illuminate",click:(_item,focused)=>{
          const current=focused instanceof BrowserWindow?focused:frame;
          if(current.webContents.session!==active.partition)return;
          const address=safeLocation(current.webContents.getURL());
          if(!address)return;
          if(mode.pick){
            const selected=pageAddress(address.href);
            if(needsUISBinding(profile.portal,selected)){
              current.setTitle("请通过左侧「统一认证」进入复旦 UIS，再选择登录页");return;
            }
            mode.pick(selected);
          }else if(isFudanAuthPage(address)){
            current.setTitle("请先完成复旦统一认证，进入学校资源页后再返回");return;
          }
          finish();
        }},
        {label:"学校入口",click:()=>{void frame.loadURL(entry).catch(()=>undefined);}},
        {label:"后退",click:()=>{if(frame.webContents.navigationHistory.canGoBack())frame.webContents.navigationHistory.goBack();}},
        {label:"刷新",click:()=>frame.reload()},
        {label:"取消",click:()=>frame.destroy()},
      ]);
      frame.setMenu(menu);
      frame.on("closed",()=>{
        attempt?.release();
        for(const child of popups)if(!child.isDestroyed())child.destroy();
        popups.clear();
        this.loginWindow=undefined;
        if(this.active===active && complete){active.approved=true;active.lastHost=undefined;}
        if(!complete){
          if(this.active===active&&!active.approved)this.dispose();
          reject(new Error(mode.pick?"已取消选择登录页。":"已关闭登录窗口，尚未提交新的下载请求。"));
        }
        else resolve(this.state(profile));
      });
      const guard=(win:BrowserWindow)=>{
        const web=win.webContents;
        attempt?.attach(win);
        const allow=(event: Electron.Event,next:string)=>{if(!safeLocation(next))event.preventDefault();};
        web.on("will-navigate",allow);
        web.on("will-redirect",allow);
        web.on("page-title-updated",event=>event.preventDefault());
        web.on("did-navigate",(_e,next)=>{
          const location=safeLocation(next);
          const host=location?.host;
          if(!win.isDestroyed())win.setTitle("学校登录 · "+(host??"请核对地址")+"  |  "+
            (location&&isFudanWebVPN(next)&&isFudanAuthPage(location)?"请使用左侧「统一认证」进入复旦 UIS":
            mode.pick?"到达学校账号密码输入页后点击「选择当前登录页」":mode.saved?
            "请核对学校地址，验证后如未返回可点「完成登录」":"验证后点击「完成登录」"));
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

  async download(doi:string,identity:string,signal:AbortSignal) {
    const active=this.active;
    if(!active?.approved || this.loginWindow || active.sessionID!==identity)throw new CampusError("login");
    if(active.limitedUntil && Date.now()<active.limitedUntil)throw new CampusError("limit");
    const timeout=AbortSignal.timeout(90000);
    const scope=AbortSignal.any([signal,active.controller.signal,timeout]);
    try{
      const result=await campusArticle(active.profile,doi,sessionReader(active.partition),scope,
        address=>openPortalDoi(active.partition,active.profile.portal,address,scope));
      scope.throwIfAborted();
      // Check the page tree before marking the transfer successful. A response
      // with just a PDF signature and a trailer can still be an error document.
      try {await inspectPDF(result.bytes);}
      catch {throw new CampusError("format");}
      scope.throwIfAborted();
      active.lastHost=result.host;
      return result;
    }catch(cause){
      signal.throwIfAborted();
      if(active.controller.signal.aborted || this.active!==active)throw new CampusError("login");
      if(timeout.aborted)throw new CampusError("timeout");
      if(cause instanceof CampusError){
        if(cause.code==="limit")active.limitedUntil=Date.now()+60000;
        if(cause.code==="login")active.lastHost=undefined;
        throw cause;
      }
      throw new CampusError("offline");
    }
  }

  async disconnect() {
    const active=this.active;
    this.active=undefined;
    if(this.loginWindow&&!this.loginWindow.isDestroyed())this.loginWindow.destroy();
    if(!active)return;
    active.controller.abort();
    await active.partition.closeAllConnections();
    await active.partition.clearStorageData();
    await active.partition.clearAuthCache();
  }

  dispose(){ void this.disconnect().catch(()=>undefined); }
}
