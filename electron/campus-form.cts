// Sandboxed preload only on an explicitly requested saved-account login.
// No bridge, arbitrary selectors, script evaluation or reading back form values.
import { ipcRenderer } from "electron";

type Probe={id:string; page:string; phase:"login"|"return"};
type Fill=Probe & {username:string; password:string; submit:boolean};

if(process.isMainFrame && process.contextIsolated) {
  const page=()=>location.origin+location.pathname;
  // The Fudan WebVPN host is a gateway, never a password destination.
  const gateway=()=>location.hostname.replace(/\.$/,"")==="webvpn.fudan.edu.cn";
  const current=(request:Probe)=>window===window.top && location.protocol==="https:" && page()===request.page;
  const visible=(el:HTMLElement)=>el.getClientRects().length>0 && el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const tell=(request:Probe,state:string)=>ipcRenderer.send("campus-form:state",request.id,state);
  const challenge=()=>Array.from(document.querySelectorAll<HTMLElement>(
    '[autocomplete="one-time-code"],[name*="captcha" i],[id*="captcha" i],[name*="otp" i],[name*="verify" i],'+
    '[name*="mfa" i],[name*="yzm" i],[src*="captcha" i],input[placeholder*="验证码"],input[placeholder*="动态"],iframe'
  )).some(visible) || /验证码|动态口令|短信验证|二次验证|双重验证|安全验证|扫码确认|one.time code|verification code/i.test(document.body?.innerText??"");

  const loginLabel=(el:HTMLElement)=>/^(?:登录|登陆|统一身份认证|立即登录|账号登录|用户登录|login|signin|logon|signon|submit|确认登录)$/i
    .test((el.textContent||(el instanceof HTMLInputElement?el.value:"")||el.title||"").replace(/\s+/g,""));
  // Some WebVPN pages are script widgets. Never trigger an HTML GET or
  // follow a link. Only activate a single, visible in-form sign-in control.
  function scriptButton(form:HTMLFormElement) {
    if(form.hasAttribute("method")||form.hasAttribute("action")||
       form.querySelector('a[formaction],button:not([type]),button[type=submit],input[type=submit],input[type=image]'))return;
    const candidates=new Set<HTMLElement>();
    for(const el of form.querySelectorAll<HTMLElement>('button[type="button"],[role="button"],span,input[type="button"]')){
      if(!visible(el)||!loginLabel(el)||el.closest('a, [formaction], [formmethod], [formtarget]'))continue;
      const button=el.closest<HTMLElement>('button[type="button"],[role="button"]')??el;
      if(form.contains(button)&&loginLabel(button))candidates.add(button);
    }
    return candidates.size===1?[...candidates][0]:undefined;
  }

  function locate(request:Probe) {
    if(gateway()||!current(request))return;
    const usable=(input:HTMLInputElement)=>!input.disabled&&!input.readOnly&&visible(input);
    const fields=Array.from(document.querySelectorAll<HTMLInputElement>('input[type="password"]')).filter(usable);
    if(fields.length!==1)return;
    const password=fields[0];
    const form=password.form;
    if(!form || !form.contains(password) ||
       (form.target && form.target!=="_self") || new URL(form.action||location.href).origin!==location.origin ||
       form.querySelector("[formaction],[formmethod],[formtarget]") ||
       document.querySelector('[form][formaction],[form][formmethod],[form][formtarget]'))return;
    const scripted=form.method.toLowerCase()!=="post";
    const action=scripted?scriptButton(form):undefined;
    if(scripted&&!action)return;
    const inputs=Array.from(form.querySelectorAll<HTMLInputElement>("input")).filter(usable);
    const users=inputs.filter(input=>input.form===form && ["text","email","tel","number"].includes(input.type) &&
      (input.autocomplete==="username" || /^(请输入)?(?:用户名|账号|学号|工号|学号或工号|校园账号)$/.test(input.placeholder) ||
        [input.id,input.name].some(s=>
        /^(?:user(?:name|id|code)?|jusername|login(?:name|id)?|account(?:name)?|email|student(?:id|no)?|uid|uname|netid|usernameinput)$/i.test(s.replace(/[-._]/g,"")))));
    if(users.length!==1 || users[0].value || password.value)return;
    const username=users[0];
    if(password.autocomplete==="new-password")return;
    if(/新密码|确认密码|再次输入密码|new password|confirm password/i.test(password.placeholder))return;
    const submitters=Array.from(form.querySelectorAll<HTMLButtonElement|HTMLInputElement>(
      'button:not([type]),button[type="submit"],input[type="submit"]')).filter(el=>el.form===form&&visible(el));
    const button=action??(submitters.length===1?submitters[0]:undefined);
    const extra=inputs.some(el=>el!==password&&el!==username && !["submit","checkbox","radio","button","reset"].includes(el.type));
    return {form,username,password,scripted,button:button&&loginLabel(button)&&!extra?button:undefined};
  }

  let offer:Probe|undefined;
  let timer:number|undefined;
  const stop=()=>{window.clearTimeout(timer);offer=undefined;};
  window.addEventListener("pagehide",stop);
  ipcRenderer.on("campus-form:probe",(_event,request:Probe)=>{
    stop();
    if(!current(request))return;
    if(request.phase==="return"){
      window.setTimeout(()=>{
        if(!current(request)||challenge()||!document.body?.innerText.trim()||
           document.querySelector('input[type="password"]')||
           /登录失败|登录超时|登录过期|密码错误|认证失败|账号锁定|请登录|登录验证|access denied|sign in|log in|password|captcha/i.test(document.body.innerText))return;
        if(/退出登录|安全退出|退出系统|注销|已登录|登录成功|快速跳转|sign out|log out|signed in/i.test(document.body.innerText))
          tell(request,"returned");
      },300);
      return;
    }
    if(gateway())return;
    let count=0;
    const probe=()=>{
      if(!current(request))return;
      if(locate(request)){offer=request;tell(request,"ready");return;}
      if(++count<18)timer=window.setTimeout(probe,200);
      else tell(request,"manual");
    };
    probe();
  });
  ipcRenderer.on("campus-form:fill",async(_event,data:Fill)=>{
    if(gateway()||!offer||data.id!==offer.id||offer.page!==data.page)return;
    stop();
    const fields=locate(data);
    if(!fields){tell(data,"manual");return;}
    const {form,password,username,button,scripted}=fields;
    const put=(input:HTMLInputElement,value:string)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set?.call(input,value);
      input.dispatchEvent(new Event("input",{bubbles:true}));
      input.dispatchEvent(new Event("change",{bubbles:true}));
    };
    const valid=()=>current(data)&&form.isConnected&&
      (scripted?!!scriptButton(form):form.method==="post")&&password.form===form&&username.form===form&&
      (!form.target||form.target==="_self")&&new URL(form.action||location.href).origin===location.origin&&
      form.contains(password)&&form.contains(username)&&password.type==="password"&&visible(password)&&visible(username);
    let interrupted=false;
    const handOver=(event:Event)=>{if(event.isTrusted)interrupted=true;};
    const controls=["pointerdown","keydown","submit"] as const;
    for(const type of controls)document.addEventListener(type,handOver,true);
    try {
      if(!valid())return;
      if(scripted)form.addEventListener("submit",e=>{
        if(form.method!=="post"||new URL(form.action||location.href).origin!==location.origin)e.preventDefault();
      },true);
      put(username,data.username);
      if(!valid()||username.value!==data.username||password.value){tell(data,"manual");return;}
      put(password,data.password);
      // Let the school's own validation display a second factor. Never submit
      // a second time if the user or the page has already taken over.
      if(data.submit)await new Promise<void>(resolve=>window.setTimeout(resolve,280));
      if(!data.submit||interrupted||!valid()||!button||button.matches(':disabled,[aria-disabled="true"]')||
         !visible(button)||!loginLabel(button)||!form.contains(button)||
         (scripted?scriptButton(form)!==button:!("form" in button)||button.form!==form)||
         button.hasAttribute("formaction")||button.hasAttribute("formmethod")||button.hasAttribute("formtarget")||
         username.value!==data.username||password.value!==data.password||!form.checkValidity()||challenge()){
        tell(data,"filled");return;
      }
      tell(data,"submitting");
      if(scripted)button.click();
      else HTMLFormElement.prototype.requestSubmit.call(form,button);
    } catch {tell(data,"manual");}
    finally {
      for(const type of controls)document.removeEventListener(type,handOver,true);
      data.password="";data.username="";
    }
  });
}
