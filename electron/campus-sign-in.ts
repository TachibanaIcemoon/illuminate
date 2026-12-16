import { randomUUID } from "node:crypto";
import type { BrowserWindow, IpcMainEvent } from "electron";
import { CampusAccounts, pageAddress } from "./campus-accounts.js";
import { isFudanAuthPage, isFudanWebVPN } from "../src/shared/literature/fudan.js";

export interface SignInAttempt {
  attach(win:BrowserWindow):void;
  release():void;
}

/** One use per explicit sign-in, shared by the portal and its SSO popup.
 * A nonce ties the form discovery response to this frame and document.
 * Never send a credential to the main app, a subframe or a publisher page. */
export function schoolSignIn(accounts:CampusAccounts, onReturn:()=>void):SignInAttempt {
  const id=accounts.activeID;
  const entry=accounts.status().account;
  if(!id || !entry?.enabled || entry.requiresUISBinding || isFudanWebVPN(entry.loginPage))
    throw Error("请先在设置中确认学校账号的登录页面。");
  const landing=new URL(entry.profile.portal).origin;
  const login=entry.loginPage;
  let consumed=false,awaitingReturn=false,disposed=false;
  const valid=()=>!disposed&&accounts.activeID===id;
  function attach(win: BrowserWindow) {
    const web=win.webContents;
    let token="",target="",isReturn=false;

    const probe=()=>{
      if(!valid()||web.isDestroyed())return;
      token="";
      let address: string;
      try{address=pageAddress(web.mainFrame.url);}catch{return;}
      const dest=new URL(address);
      isReturn=awaitingReturn && dest.origin===landing && address!==login && !isFudanAuthPage(dest);
      if(!isReturn && (consumed||address!==login))return;
      token=randomUUID();target=address;
      web.mainFrame.send("campus-form:probe",{id:token,page:address,phase:isReturn?"return":"login"});
    };
    const label=(text:string)=>{
      if(!win.isDestroyed())win.setTitle("学校登录 · "+new URL(target).host+"  |  "+text);
    };
    const handle=async(event:IpcMainEvent,nonce:unknown,state:unknown)=>{
      const live=()=>valid() && !web.isDestroyed() && token && nonce===token &&
        event.sender===web && event.senderFrame===web.mainFrame && pageAddress(web.mainFrame.url)===target;
      if(!id || !live())return;
      if(isReturn){
        if(state==="returned"&&awaitingReturn){disposed=true;onReturn();}
        return;
      }
      if(target!==login)return;
      if(state==="ready"&&!consumed) {
        consumed=true;
        const pair=await accounts.forSignIn(id,web.mainFrame.url);
        if(!pair||!live()||target!==login)return;
        web.mainFrame.send("campus-form:fill",{...pair,id:token,page:login,phase:"login"});
      }else if(state==="submitting"&&consumed){
        awaitingReturn=true;
        label("已提交一次，请按学校提示完成验证");
      }else if(state==="filled"){
        awaitingReturn=true;
        label("已填入账号，请自行完成验证并点击「完成登录」");
      }else if(state==="manual"){
        label("请在学校网页完成登录，随后点击左上角「完成登录」");
      }
    };
    web.ipc.on("campus-form:state",(event,nonce,state)=>{
      void handle(event,nonce,state).catch(()=>{if(target)label("无法自动填写，请手动登录");});
    });
    web.on("did-start-navigation",details=>{
      if(details.isMainFrame)token="";
    });
    web.on("did-finish-load",probe);
    web.on("did-navigate-in-page",(_e,_url,main)=>{if(main)probe();});
  }
  return {attach,release(){disposed=true;}};
}
