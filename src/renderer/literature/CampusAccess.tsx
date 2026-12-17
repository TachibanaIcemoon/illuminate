import { useEffect, useRef, useState } from "react";
import { anonymizeText } from "../../shared/anonymize";
import type { CampusProfile, CampusStatus, LiteratureAPI } from "../../shared/literature/types";
import { FUDAN_WEBVPN } from "../../shared/literature/fudan";
import { Icon } from "../components/Icon";
import "./campus.css";
import { portalChoices } from "./portals";

export interface PaperProject {
  projectID:string;
  projectName?:string;
  local?:boolean;
  previewFolderID?:string;
  openProject?:(id:string)=>void;
}

const portals = [
  ...portalChoices.map(s=>({name:s.title,url:s.portal})),
  {name:"复旦大学 · 图书馆",url:"https://library.fudan.edu.cn/15/list.htm"},
];
const eventName="illuminate:campus-session";
export const notifyCampusChanged=()=>window.dispatchEvent(new Event(eventName));
export const openCampusSettings=()=>window.dispatchEvent(new Event("illuminate:campus-settings"));
const explain=(error:unknown)=>error instanceof Error ? error.message.replace(/^Error invoking remote method .*?: Error: /,""):"无法打开学校登录页。";
const ready=(info?:CampusStatus)=>info?.phase==="ready" || info?.phase==="verified";
export function useCampus(api?:LiteratureAPI, visible=true) {
  const [status,setStatus]=useState<CampusStatus>();
  const [enabled,setEnabled]=useState<boolean>();
  const [busy,setBusy]=useState(false);
  const [issue,setIssue]=useState("");
  useEffect(()=>{
    if(!visible || !api?.campusStatus)return;
    let active=true;
    const refresh=()=>{void api.campusStatus?.().then(info=>{if(active)setStatus(info);}).catch(()=>undefined);};
    const reset=()=>{setEnabled(undefined);refresh();};
    refresh();
    window.addEventListener(eventName,reset);
    const off=api.onDownloadEvent?.(event=>{
      if((event.task?.useCampus && event.task.finishedAt) ||
        (event.type==="queue_snapshot" && event.tasks.some(t=>t.useCampus&&t.status==="queued")))refresh();
    });
    return ()=>{active=false;window.removeEventListener(eventName,reset);off?.();};
  },[api,visible]);
  const connected=ready(status);
  const automatic=!!status?.account?.enabled;
  const usable=connected||automatic;
  const login=async(profile:CampusProfile,doi?:string)=>{
    if(!api?.campusLogin || busy)return false;
    setIssue("");setBusy(true);
    try{
      const next=await api.campusLogin(profile,doi);
      setStatus(next);setEnabled(true);
      window.dispatchEvent(new Event(eventName));
      return ready(next);
    }catch(cause){setIssue(explain(cause));return false;}
    finally{setBusy(false);}
  };
  const logout=async()=>{
    if(!api?.campusLogout || busy)return;
    setBusy(true);setIssue("");
    try{
      setStatus(await api.campusLogout());
      window.dispatchEvent(new Event(eventName));
    }catch(cause){setIssue(explain(cause));}
    finally{setBusy(false);}
  };
  return {available:!!api?.campusLogin,status,connected,automatic,usable,busy,issue,login,logout,
    enabled:enabled??usable,setEnabled};
}

export type CampusController = ReturnType<typeof useCampus>;
export function CampusLogin({campus,compact=false,doi,onSignedIn,label}:{
  campus:CampusController;compact?:boolean;doi?:string;onSignedIn?:()=>void;label?:string;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [editing,setEditing]=useState(false);
  const [portal,setPortal]=useState("");
  const [resolver,setResolver]=useState("");
  const [custom,setCustom]=useState(false);
  const [advanced,setAdvanced]=useState(false);
  useEffect(()=>{if(editing)dialog.current?.showModal();},[editing]);
  if(!campus.available)return null;
  const open=()=>{
    const profile=campus.status?.profile??{portal:portals[0].url};
    setCustom(!portals.some(p=>p.url===profile.portal));
    setPortal(profile.portal);setResolver(profile.resolver??"");
    setAdvanced(!!profile.resolver);setEditing(true);
  };
  const connect=async()=>{
    if(!portal.trim())return;
    const quickJump=portal===FUDAN_WEBVPN &&
      (campus.status?.account?.profile.portal===portal?!!campus.status.account.profile.quickJump:true);
    const ok=await campus.login({portal:portal.trim(),resolver:advanced?resolver.trim():undefined,quickJump},doi);
    if(ok){setEditing(false);onSignedIn?.();}
  };
  return <>
    <button type="button" disabled={campus.busy} onClick={open} className={compact?"paper-open school-link":"button secondary-button institution-trigger"}>
      <Icon name="shield" size={14}/>{label??(campus.busy?"等待学校登录":campus.connected?"管理登录":campus.automatic?"手动登录":"登录学校")}
    </button>
    {editing&&<dialog ref={dialog} className="library-dialog institution-dialog" aria-label="学校登录"
      onCancel={e=>{if(campus.busy)e.preventDefault();else setEditing(false);}}>
      <div className="institution-dialog-body">
        <header><Icon name="library" size={20}/><h2>学校登录</h2>
          <button className="icon-button" aria-label="关闭登录设置" type="button" disabled={campus.busy}
            onClick={()=>setEditing(false)}><Icon name="close" size={16}/></button></header>
        <p>在独立窗口完成认证后，点击左上角的「完成登录，返回 illuminate」。</p>
        <button type="button" disabled={campus.busy} className="button secondary-button" onClick={()=>{
          dialog.current?.close();setEditing(false);openCampusSettings();
        }}><Icon name="shield" size={14}/>{campus.status?.account?"管理学校账号":"保存学校账号"}</button>
        <label>认证入口
          <select value={custom?"custom":portal} disabled={campus.busy} onChange={e=>{
            const next=e.currentTarget.value; setCustom(next==="custom");setResolver("");setPortal(next==="custom"?"":next);
          }}>
            {portals.map(p=><option key={p.url} value={p.url}>{anonymizeText(p.name)}</option>)}
            <option value="custom">其他高校官网或图书馆</option>
          </select>
        </label>
        {custom?<label>学校官方入口网址<input type="url" disabled={campus.busy} value={portal}
          onChange={e=>setPortal(e.currentTarget.value)} placeholder="https://…"/></label>:<code>{portal}</code>}
        {portal===FUDAN_WEBVPN&&!doi&&<p>将打开左侧「统一认证」的复旦 UIS 页面。请在学校页面完成验证。</p>}
        {doi&&<p>将在当前学校会话里打开 DOI {doi}，请在出版商页面选择机构并完成授权。</p>}
        <details open={advanced} onToggle={e=>setAdvanced(e.currentTarget.open)}>
          <summary>校方提供的代理链接模板（可选）</summary>
          <label>全文解析地址
            <input type="text" value={resolver} disabled={campus.busy} placeholder="https://library.example.edu/login?url={url}"
              onChange={e=>setResolver(e.currentTarget.value)}/>
          </label>
          <small>仅填写校方提供的固定地址。用 {"{url}"} 表示编码后的 DOI 链接，或用 {"{doi}"} 表示 DOI。请勿填入账号、验证码或带票据的网址。</small>
        </details>
        <p>登录状态仅在本次运行中使用。不同数据库可能需要分别确认机构身份。请仅下载订阅和学校许可范围内的文献。</p>
        {campus.issue&&<p role="alert">{anonymizeText(campus.issue)}</p>}
        <footer>
          {campus.connected&&<button type="button" className="button secondary-button" disabled={campus.busy} onClick={()=>void campus.logout().then(()=>setEditing(false))}>
            <Icon name="logout" size={14}/>清除会话</button>}
          <button className="button primary-button" disabled={campus.busy||!portal.trim()} type="button"
            onClick={()=>void connect()}>{campus.busy?"等待认证…":doi?"打开出版商页面":"打开登录窗口"}<Icon name="arrow-right" size={15}/></button>
        </footer>
      </div>
    </dialog>}
  </>;
}

export function CampusBar({campus,project,choices,choose,create,autoImport,toggleImport,saving}: {
  campus:CampusController; project:PaperProject;
  choices?:readonly {id:string;name:string}[];choose?:(id:string)=>void;create?:()=>void;
  autoImport?:boolean;toggleImport?:(enabled:boolean)=>void;saving?:boolean;
}) {
  return <section className="campus-bar" aria-label="学校访问与下载位置">
    <div className="campus-location">
      <button className="campus-symbol" aria-label="打开目标项目" title="打开目标项目" type="button"
        disabled={!project.openProject} onClick={()=>project.openProject?.(project.projectID)}><Icon name="folder" size={17}/></button>
      <div><small>下载至{project.local?"工作文件夹":"项目目录"} / 论文</small>
        {choices?.length&&choose?<select className="campus-project-select" aria-label="论文下载目标项目"
          value={project.projectID} onChange={e=>choose(e.currentTarget.value)}>
          {choices.map(p=><option key={p.id} value={p.id}>{anonymizeText(p.name)}</option>)}
        </select>:<strong>{anonymizeText(project.projectName||"默认工作区")} / 论文</strong>}
      </div>
      {create&&<button type="button" className="icon-button" aria-label="新建下载项目" title="创建项目" onClick={create}><Icon name="plus" size={15}/></button>}
    </div>
    {toggleImport&&<label className="campus-reading" title="下载后自动加入论文阅读库，按项目关联文献文件夹">
      <input type="checkbox" disabled={saving} checked={!!autoImport} onChange={e=>toggleImport(e.currentTarget.checked)}/>同步到阅读库
    </label>}
    <div className="campus-identity" data-connected={campus.connected}>
      {campus.usable ? <label><input type="checkbox" checked={campus.enabled} onChange={e=>campus.setEnabled(e.currentTarget.checked)}/>
        {campus.connected?"使用学校会话":campus.status?.account?.requiresUISBinding?"使用统一认证":"使用保存的学校账号"}</label>:<span>{campus.busy?"等待完成登录":"公开全文"}</span>}
      <small>{campus.connected ? (campus.status?.phase==="verified" ? "上次获取于 "+anonymizeText(campus.status.lastHost??"学校通道") : "已返回 · 逐篇核验订阅") :
        campus.automatic ? campus.enabled?campus.status?.account?.requiresUISBinding?"旧账号待改绑 · 仅手动登录":"下载时登录":"仅公开全文" : "订阅资源可通过学校访问"}</small>
    </div>
    {campus.available&&<button type="button" className="button secondary-button campus-account-link" onClick={openCampusSettings}>学校账号</button>}
    <CampusLogin campus={campus}/>
  </section>;
}
