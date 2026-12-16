import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CampusStatus } from "../../shared/literature/types";
import { FUDAN_WEBVPN, FUDAN_UIS_LOGIN, isFudanWebVPN, needsUISBinding } from "../../shared/literature/fudan";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import { notifyCampusChanged } from "./CampusAccess";
import "./campus-account.css";

const schools=[
  {id:"fudan",title:"复旦大学 · 统一认证（UIS）",portal:FUDAN_WEBVPN,login:FUDAN_UIS_LOGIN},
  {id:"carsi",title:"CARSI · 选择学校",portal:"https://ds.carsi.edu.cn/",login:""},
  {id:"custom",title:"其他学校或图书馆",portal:"",login:""},
];

const describe=(err:unknown)=>err instanceof Error?
  err.message.replace(/^Error invoking remote method .*?: Error: /,""):"学校账号操作未完成。";
const address=(value:string)=>{
  try{
    const url=new URL(value);
    return url.protocol==="https:" && !url.search && !url.hash && !url.username && !url.password?url.href:"";
  }catch{return "";}
};

export default function CampusAccountPanel({close}:{close:()=>void}){
  const api=window.illuminate?.literature;
  const [status,setStatus]=useState<CampusStatus>();
  const [editing,setEditing]=useState(false);
  const [deleting,setDeleting]=useState(false);
  const [busy,setBusy]=useState("");
  const [issue,setIssue]=useState("");
  const [note,setNote]=useState("");
  const [school,setSchool]=useState("fudan");
  const [portal,setPortal]=useState(schools[0].portal);
  const [login,setLogin]=useState(schools[0].login);
  const [resolver,setResolver]=useState("");
  const [submit,setSubmit]=useState(false);
  const [quickJump,setQuickJump]=useState(true);
  const [advanced,setAdvanced]=useState(false);
  const user=useRef<HTMLInputElement>(null);
  const secret=useRef<HTMLInputElement>(null);
  const lock=useRef(false);
  const available=!!api?.saveCampusAccount && !!api?.campusStatus;
  const account=status?.account;
  const needsBinding=!!account?.requiresUISBinding;
  const canRebind=!!account && needsBinding && isFudanWebVPN(account.profile.portal) && isFudanWebVPN(account.loginPage);
  const connected=status?.phase==="ready"||status?.phase==="verified";
  const resetFields=()=>{
    if(user.current)user.current.value="";
    if(secret.current)secret.current.value="";
  };
  const preset=(id:string)=>{
    const s=schools.find(item=>item.id===id)??schools[2];
    setSchool(s.id);setPortal(s.portal);setLogin(s.login);setResolver("");setAdvanced(false);
    setQuickJump(id==="fudan");
    setSubmit(id!=="fudan");
    setIssue("");setNote("");resetFields();
  };
  const edit=(s:CampusStatus)=>{
    const profile=s.account?.profile??s.profile;
    const saved=s.account;
    const choice=isFudanWebVPN(profile.portal)?schools[0]:schools.find(item=>item.portal===profile.portal);
    const unconfigured=!saved && !profile.resolver && profile.portal===schools[1].portal;
    if(unconfigured)preset("fudan");
    else {
      preset(choice?.id??"custom");
      setPortal(choice?.id==="fudan"?FUDAN_WEBVPN:profile.portal);
      setLogin(saved?.requiresUISBinding?choice?.login??"":saved?.loginPage??choice?.login??"");
      setResolver(profile.resolver??"");setAdvanced(Boolean(profile.resolver));
      setQuickJump(saved?!!profile.quickJump:choice?.id==="fudan");
    }
    setEditing(true);if(saved)setSubmit(!saved.requiresUISBinding&&saved.submit);setDeleting(false);
  };
  useEffect(()=>{
    let alive=true;
    if(available)void api.campusStatus?.().then(next=>{
      if(!alive)return;
      setStatus(next);
      if(!next.account&&!next.accountIssue)edit(next);
    }).catch(()=>{if(alive)setIssue("读取学校账号状态失败，请重新打开设置。");});
    return ()=>{alive=false;};
  },[api,available]);

  const act=async(label:string,fn:()=>Promise<void>)=>{
    if(lock.current)return;
    lock.current=true;setBusy(label);setIssue("");setNote("");
    try{await fn();}
    catch(cause){setIssue(describe(cause));}
    finally{lock.current=false;setBusy("");}
  };
  const done=(next:CampusStatus,message:string)=>{
    resetFields();setStatus(next);setEditing(false);setDeleting(false);
    setNote(message);notifyCampusChanged();
  };
  const save=(event:FormEvent)=>{
    event.preventDefault();
    if(!api?.saveCampusAccount||!user.current||!secret.current||!status?.secureStorage||lock.current)return;
    const site=address(portal),page=address(login);
    if(!site||!page){setIssue("请填写学校的 HTTPS 固定网址，登录页只保留域名和路径。");return;}
    if(needsUISBinding(site,page)){setIssue("请选复旦大学统一认证，勿绑定 WebVPN 的本地登录页。");return;}
    const username=user.current.value.trim(),password=secret.current.value;
    if(!username||!password){setIssue("请填写账号和密码。");return;}
    secret.current.value="";
    void act("加密保存",async()=>{
      const next=await api.saveCampusAccount!({profile:{portal:site,resolver:resolver.trim()||undefined,
        quickJump:quickJump&&!resolver.trim()},
        loginPage:page,username,password,submit});
      done(next,"已保存。下次下载论文时将使用这个学校账号。");
    });
  };
  const pick=()=>{
    if(!api?.pickCampusLoginPage)return;
    if(!address(portal)){setIssue("先填写学校的 HTTPS 入口地址。");return;}
    void act("等待选择登录页",async()=>{
      const page=await api.pickCampusLoginPage!(portal);
      if(page!==login)resetFields();
      setLogin(page);setNote("请核对下方绑定的登录页地址后再保存。");
    });
  };
  const disabled=!!busy||!status?.secureStorage;
  const canSave=!!status?.secureStorage && !!login.trim() && !!portal.trim() && !busy;
  return <form className="settings-content campus-account-panel" autoComplete="off" onSubmit={save}>
    <section className="settings-section">
      <header className="settings-section-heading">
        <h2>学校账号</h2>
        <p>下载时使用学校订阅，全文保存到所选项目的「论文」文件夹。</p>
      </header>
      {!available?<p role="alert">请在 Windows 桌面版中设置学校账号。</p>:
       !status&&!issue?<p role="status">正在检查本机加密存储…</p>:null}
      {status&&(!status.secureStorage||status.accountIssue)&&<p role="alert" className="campus-account-warning">
        {status.accountIssue||"Windows 安全存储不可用。可以在文献页手动登录。"}
      </p>}
      {editing&&status&&<fieldset disabled={disabled} className="campus-account-edit">
        <label className="campus-field">
          学校入口
          <select value={school} aria-label="学校入口" onChange={e=>preset(e.currentTarget.value)}>
            {schools.map(s=><option key={s.id} value={s.id}>{anonymizeText(s.title)}</option>)}
          </select>
        </label>
        {school==="custom"&&<label className="campus-field">学校官网或图书馆入口
          <input type="url" required aria-label="学校入口地址" value={portal} placeholder="https://…" maxLength={750}
            onChange={e=>{setPortal(e.currentTarget.value);setLogin("");resetFields();}}/>
        </label>}
        <div className="campus-target">
          <div><Icon name="shield" size={14}/><strong>只在此登录页填入密码</strong>
            {school==="fudan"?<span>WebVPN → UIS</span>:
              <button type="button" disabled={!portal||!api?.pickCampusLoginPage} onClick={pick}>从官网选择</button>}</div>
          <input type="url" aria-label="绑定的登录页" required maxLength={750}
            readOnly={school==="fudan"}
            placeholder="到学校账号密码输入页，点击「选择当前登录页」"
            value={login} onChange={e=>{setLogin(e.currentTarget.value);resetFields();}}/>
        </div>
        <div className="campus-account-pair">
          <label className="campus-field">学校账号
            <input ref={user} type="text" required maxLength={180} aria-label="学校账号" autoComplete="off"
              spellCheck={false} placeholder="学号或工号" aria-autocomplete="none"/>
          </label>
          <label className="campus-field">学校密码
            <input ref={secret} type="password" required maxLength={1024} aria-label="学校密码"
              autoComplete="new-password" spellCheck={false} placeholder="请输入密码"/>
          </label>
        </div>
        <label className="campus-auto">
          <input type="checkbox" checked={submit} onChange={e=>setSubmit(e.currentTarget.checked)}/>
          在兼容的登录页自动提交一次{school==="fudan"&&!submit?"（建议首次手动确认）":""}
        </label>
        <details open={advanced} onToggle={e=>setAdvanced(e.currentTarget.open)}>
          <summary>全文访问 · {resolver.trim()?"校方代理模板":quickJump?"WebVPN 快速跳转":"普通 DOI 链接"}</summary>
          <label className="campus-auto">
            <input type="checkbox" aria-label="WebVPN 快速跳转" disabled={!!resolver.trim()} checked={quickJump&&!resolver.trim()}
              onChange={e=>setQuickJump(e.currentTarget.checked)}/>
            通过学校门户的「快速跳转」打开 DOI
          </label>
          <small>若入口不支持快速跳转，会尝试普通 DOI。学校提供的代理模板优先。</small>
          <label className="campus-field">全文解析地址
            <input type="text" maxLength={800} value={resolver} onChange={e=>setResolver(e.currentTarget.value)}
              placeholder="https://library.example.edu/login?url={url}" aria-label="学校全文解析地址"/>
          </label>
          <small>仅填写校方公开提供的 HTTPS 模板，用 {"{url}"} 或 {"{doi}"} 占位。请勿填写密码或票据。</small>
        </details>
      </fieldset>}
      {!editing&&account&&<div className="campus-saved-info">
        <div className="campus-account-summary">
          <div className="campus-lock"><Icon name="shield" size={21}/></div>
          <div><strong>{anonymizeText(new URL(account.loginPage).host)}</strong>
            <small>{account.usernameHint} · Windows 加密保存</small>
          </div>
          <span data-on={account.enabled&&!needsBinding}>{needsBinding?"待改绑":account.enabled?"已启用":"已停用"}</span>
        </div>
        {needsBinding&&<div className="campus-uis-bind">
          <strong>复旦 WebVPN 已切换到左侧「统一认证」</strong>
          <p>旧登录页已停用。{canRebind?"改绑只更新本机设置。下次登录时，原账号密码只会填入下方 UIS 页面，由你核对后提交。":"请通过「更换账号或密码」重新绑定登录页。"}</p>
          {canRebind&&<><code>{anonymizeText(FUDAN_UIS_LOGIN)}</code>
            <button type="button" className="button primary-button" disabled={!!busy||!api?.bindFudanUIS}
              onClick={()=>void act("正在改绑",async()=>{
                done(await api!.bindFudanUIS!(),"已改绑到复旦 UIS。核对账号后，请在学校页面手动提交。");
              })}>确认改绑到复旦 UIS</button></>}
        </div>}
        <dl>
          {!needsBinding&&<><dt>登录页面</dt><dd>{anonymizeText(account.loginPage)}</dd></>}
          <dt>登录方式</dt><dd>{needsBinding?"手动统一认证，不填入密码":account.submit?"自动填入并提交一次":"仅填入，由我提交"}</dd>
          <dt>全文访问</dt><dd>{account.profile.resolver?"校方代理模板":account.profile.quickJump?"WebVPN 快速跳转":"普通 DOI 链接"}</dd>
          <dt>当前会话</dt><dd>{connected?status?.phase==="verified"?"已取得全文":"已返回，下载时核验权限":account.enabled?"下载时登录":"未连接"}</dd>
        </dl>
        <div className="campus-account-actions">
          <button type="button" className="button secondary-button" disabled={!!busy}
            onClick={()=>void act("更新中",async()=>done(await api!.enableCampusAccount!(!account.enabled),
              account.enabled?"已停用并清除会话。":"已启用，下次下载时打开学校登录页。"))}>
            {account.enabled?"停用并退出":"启用账号"}</button>
          <button type="button" className="button secondary-button" disabled={!!busy}
            onClick={()=>edit(status!)}>更换账号或密码</button>
          {connected&&<button type="button" className="button secondary-button" disabled={!!busy}
            onClick={()=>void act("退出中",async()=>done(await api!.campusLogout!(),"已清除会话。"))}>清除会话</button>}
        </div>
      </div>}
      {!editing&&(account||status?.accountIssue)&&<div className="campus-forget">
        {deleting?<><span>移除本机保存的账号和登录会话？已下载的论文会保留。</span>
          <button type="button" disabled={!!busy} onClick={()=>setDeleting(false)}>取消</button>
          <button type="button" className="campus-remove" disabled={!!busy}
            onClick={()=>void act("删除中",async()=>{
              const next=await api!.forgetCampusAccount!();
              done(next,"");edit(next);setNote("账号和登录会话已清除。");
            })}>确认删除</button></>:
          <button type="button" className="campus-remove" disabled={!!busy} onClick={()=>setDeleting(true)}>删除保存的账号</button>}
      </div>}
      {(!needsBinding||editing)&&<div className="campus-account-tip">
        <Icon name="shield" size={15}/>
        <div>凭据使用当前 Windows 用户的系统加密，仅用于绑定的学校页面。请先核对网址。遇到验证码、扫码、额外授权或不兼容页面时，请在学校窗口完成验证。</div>
      </div>}
      {busy&&<p role="status">{busy}…</p>}
      {note&&<p role="status" className="campus-account-ok">{anonymizeText(note)}</p>}
      {issue&&<p role="alert" className="campus-account-warning">{anonymizeText(issue)}</p>}
    </section>
    <footer className="settings-footer">
      <button type="button" className="button secondary-button" disabled={!!busy}
        onClick={()=>{resetFields();if(editing&&account){setIssue("");setEditing(false);}else close();}}>
        {editing?"取消":"完成"}
      </button>
      {editing?<button type="submit" className="button primary-button" disabled={!canSave}>保存并启用</button>:
        account?.enabled&&<button type="button" className="button primary-button" disabled={!!busy}
          onClick={()=>void act("正在打开学校登录",async()=>{
            done(await api!.signInCampusAccount!(),"登录窗口已返回。实际订阅权限将在下载时逐篇核验。");
          })}>{needsBinding?"手动统一认证":connected?"重新登录":"立即登录"}</button>}
    </footer>
  </form>;
}
