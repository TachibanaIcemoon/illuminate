import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { BrowserWindow, type Session } from "electron";
import { CampusError, schoolUrl } from "./campus-download.js";

/** Only use the portal's own UI to resolve a DOI. No proxy URL generation,
 * password access or browser bridge. The school's URL is used in memory. */
export async function openPortalDoi(partition:Session, portal:string, article:URL, signal:AbortSignal):Promise<URL> {
  signal.throwIfAborted();
  const home=schoolUrl(portal);
  if(article.origin!=="https://doi.org" || !/^\/10\.\d{4,9}\//.test(article.pathname))throw new CampusError("address");
  const nonce=randomUUID();
  const window=new BrowserWindow({
    title:"学校文献入口",show:false,skipTaskbar:true,width:1160,height:800,
    webPreferences:{session:partition,contextIsolation:true,nodeIntegration:false,sandbox:true,webviewTag:false,
      allowRunningInsecureContent:false,webSecurity:true,devTools:false,spellcheck:false,backgroundThrottling:false,
      preload:fileURLToPath(new URL("./campus-portal-form.cjs",import.meta.url))}
  });
  const web=window.webContents;
  try {
    return await new Promise<URL>((resolve,reject)=>{
      let finished=false;
      let initiated=false;
      const finish=(result:URL|CampusError)=>{
        if(finished)return;
        finished=true;
        clearTimeout(timer);
        signal.removeEventListener("abort",abort);
        if(result instanceof URL)resolve(result);
        else reject(result);
      };
      const abort=()=>finish(new CampusError("timeout"));
      const timer=setTimeout(()=>finish(new CampusError("portal")),16000);
      signal.addEventListener("abort",abort,{once:true});
      const capture=(value:string)=>{
        if(finished||!initiated)return;
        try {
          const target=schoolUrl(value);
          if(target.origin!==home.origin || target.href===home.href || target.href===web.getURL() ||
             /\/(?:login|sso|captcha|authserver)(?:\/|$)/i.test(target.pathname)){
            finish(new CampusError("portal"));return;
          }
          finish(target);
        }catch{finish(new CampusError("address"));}
      };
      web.setWindowOpenHandler(({url})=>{capture(url);return {action:"deny"};});
      const redirect=(e:Electron.Event,address:string)=>{
        if(initiated){e.preventDefault();capture(address);return;}
        try {if(schoolUrl(address).origin===home.origin)return;}catch{/* require manual sign-in */}
        e.preventDefault();finish(new CampusError("login"));
      };
      web.on("will-navigate",redirect);
      web.on("will-redirect",redirect);
      web.ipc.on("campus-portal:state",(event,id,step)=>{
        if(finished||id!==nonce||event.sender!==web||event.senderFrame!==web.mainFrame)return;
        if(step==="jump")initiated=true;
        else finish(new CampusError(step==="login"?"login":"portal"));
      });
      web.on("did-finish-load",()=>{
        if(finished||initiated)return;
        const current=web.mainFrame.url;
        try{
          const page=schoolUrl(current);
          if(page.origin!==home.origin || /\/(?:login|sso|captcha|authserver)(?:\/|$)/i.test(page.pathname))
            throw new CampusError("login");
          web.mainFrame.send("campus-portal:open",nonce,home.origin,article.href);
        }catch{finish(new CampusError("login"));}
      });
      web.on("destroyed",()=>finish(new CampusError("portal")));
      web.on("render-process-gone",()=>finish(new CampusError("portal")));
      void window.loadURL(home.href).catch(()=>finish(new CampusError("portal")));
    });
  } finally {
    if(!window.isDestroyed())window.destroy();
  }
}
