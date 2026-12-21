import { useEffect, useRef, useState } from "react";
import { channelFor, hasUpdate, type UpdateAction, type UpdateStatus } from "../../shared/softwareUpdate";
import type { Preferences } from "../../shared/models";
import { Icon } from "./Icon";
import "./shortcut-settings.css";

export function useSoftwareUpdate(open:()=>void) {
  const [state,setState]=useState<UpdateStatus>();
  const revision=useRef(0);
  const app=typeof window==="undefined"?undefined:window.illuminate?.app;
  useEffect(()=>{
    const request=++revision.current;
    const off=app?.onUpdate?.((next,show)=>{
      revision.current++;
      setState(next);
      if(show)open();
    });
    void app?.updateStatus?.().then(value=>{
      if(revision.current===request)setState(value);
    }).catch(()=>undefined);
    return ()=>{revision.current++;off?.();};
  },[app,open]);
  const act=async(action:UpdateAction)=>{
    // The main process may already have published a newer status before
    // this invocation resolves. Do not roll progress or the badge back.
    const request=++revision.current;
    try {
      const value=await app?.updateAction?.(action);
      if(value&&revision.current===request)setState(value);
    } catch {
      if(revision.current===request)setState(old=>old&&({...old,error:"无法完成此次更新操作，请重试。"}));
    }
  };
  return {state,act};
}
export type Updates=ReturnType<typeof useSoftwareUpdate>;

export function UpdateButton({state,open,compact}:{state?:UpdateStatus;open:()=>void;compact:boolean}) {
  if(!state||!hasUpdate(state))return null;
  const label=state.phase==="downloading"?(state.progress??0)+"%":state.phase==="ready"?"重启更新":"更新";
  return <button type="button" className="sidebar-update" onClick={open} title={"更新至 v"+state.version}
    aria-label={label+" · v"+state.version}>
    <Icon name={state.phase==="ready"?"refresh":"download"} size={14}/>{!compact&&<span>{label}</span>}
  </button>;
}

export function SoftwareUpdate({updates:{state,act},version,draft,setDraft}:{
  updates:Updates;version:string;draft:Preferences;setDraft:React.Dispatch<React.SetStateAction<Preferences>>;
}) {
  const channel=draft.updateChannel??state?.channel??channelFor(version);
  const phase=state?.phase;
  const locked=phase==="downloading" || phase==="ready" || phase==="installing";
  const disabled=!state || phase==="disabled";
  const pending=channel!==state?.channel;
  const message=disabled?"此构建未包含更新组件":pending?"请保存设置以切换更新渠道":
    phase==="checking"?"正在检查更新…":phase==="latest"?"已是当前渠道的最新版本":
    phase==="installing"?"正在准备重启…":phase==="ready"?"已下载并通过校验":
    phase==="downloading"?"正在后台下载 · "+state.progress+"%":phase==="error"?"更新未完成":
    phase==="available"?"发现新版本":"检查是否有新版本";
  return <div className="settings-section software-update">
    <h2>软件更新</h2>
    <div className="update-panel">
      <div className="update-version"><strong>illuminate</strong> v{version}
        {state?.kind && <span>Windows x64 · {state.kind==="portable"?"免安装版":"安装版"}</span>}
      </div>
      <h3 role="status">{message}</h3>
      {state?.version&&!pending&&<p>v{state.version} · {((state.bytes??0)/1048576).toFixed(1)} MiB</p>}
      {phase==="downloading"&&<progress max="100" value={state?.progress??0} aria-label="更新下载进度"/>}
      {state?.error&&<p className="shortcut-error" role="alert">{state.error}</p>}
      <div className="update-actions">
        {!locked&&<button type="button" disabled={disabled||pending||phase==="checking"} onClick={()=>void act("check")}
          className={"button "+(hasUpdate(state)?"secondary-button":"primary-button")}>检查更新</button>}
        {hasUpdate(state)&&!locked&&!pending&&<button type="button" className="button primary-button"
          onClick={()=>void act("download")}>{phase==="error"?"重新下载":"下载更新"}</button>}
        {phase==="ready"&&<button type="button" className="button primary-button" onClick={()=>void act("install")}>重启并更新</button>}
        {(phase==="downloading"||phase==="ready")&&<button type="button" className="button secondary-button" onClick={()=>void act("cancel")}>
          {phase==="ready"?"移除下载包":"取消下载"}</button>}
      </div>
      {state?.checkedAt&&<small>上次检查于 {new Date(state.checkedAt).toLocaleString()}</small>}
    </div>
    {state?.notes&&!pending&&<section className="release-text"><h3>更新内容</h3><p>{state.notes}</p></section>}
    <div className="form-group">
      <label><span>更新渠道</span>
        <select value={channel} disabled={disabled||locked} onChange={e=>{
          const updateChannel=e.currentTarget.value as Preferences["updateChannel"];
          setDraft(prev=>({...prev,updateChannel}));
        }}>
          <option value="alpha">Alpha · 全部测试版和正式版</option>
          <option value="beta">Beta · 公开测试版和正式版</option>
          <option value="stable">Stable · 仅正式版</option>
        </select>
      </label>
      <label className="update-auto"><input type="checkbox" disabled={disabled} checked={draft.autoCheckUpdates!==false}
        onChange={e=>{const autoCheckUpdates=e.currentTarget.checked;setDraft(prev=>({...prev,autoCheckUpdates}));}}/>自动检查新版本</label>
      <p>启动后和每 6 小时检查一次。下载期间可继续使用，确认重启时才安装。</p>
    </div>
  </div>;
}
