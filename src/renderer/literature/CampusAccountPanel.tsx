import {useEffect,useState} from "react";
import type {CampusStatus,WebPaperPreferences} from "../../shared/literature/types";
import {FUDAN_WEBVPN,isFudanWebVPN} from "../../shared/literature/fudan";
import {portalChoices} from "./portals";
import {notifyCampusChanged} from "./CampusAccess";
import "./campus-account.css";

export default function CampusAccountPanel({close}:{close:()=>void}){
  const api=window.illuminate?.literature;
  const [status,setStatus]=useState<CampusStatus>();
  const [prefs,setPrefs]=useState<WebPaperPreferences>();
  const [address,setAddress]=useState(FUDAN_WEBVPN);
  const [resolver,setResolver]=useState("");
  const [quick,setQuick]=useState(true);
  const [busy,setBusy]=useState(false);
  const [issue,setIssue]=useState("");
  const connected=status?.phase==="ready"||status?.phase==="verified";
  const fail=(error:unknown)=>setIssue(error instanceof Error?error.message.replace(/^Error invoking remote method .*?Error: /,""):"暂时无法连接文献服务。");
  useEffect(()=>{
    if(!api?.campusStatus)return;
    void api.campusStatus().then(s=>{
      setStatus(s);
      setAddress(s.profile.portal);
      setQuick(!!s.profile.quickJump||isFudanWebVPN(s.profile.portal));
      setResolver(s.profile.resolver??"");
    }).catch(fail);
    void api.webPreferences?.().then(setPrefs).catch(fail);
  },[api]);
  async function update(work:()=>Promise<CampusStatus>|undefined) {
    if(busy)return;
    setBusy(true);setIssue("");
    try{
      const current=await work();
      if(current){setStatus(current);notifyCampusChanged();}
    }catch(e){fail(e);}finally{setBusy(false);}
  }
  const preset=portalChoices.find(p=>p.portal===address);
  return <div className="settings-content campus-account-panel">
    <section className="settings-section">
      <header className="settings-section-heading"><h3>学校 WebVPN</h3>
        <span className="vpn-phase" data-ready={connected}>{connected?"会话已启用":busy?"等待认证":"未登录"}</span></header>
      <p>在学校网页完成认证，进入资源页后点「完成登录，返回 illuminate」。点击论文标题即可访问原站，自行保存 PDF。</p>
      <fieldset className="campus-account-edit" disabled={busy||connected}>
        <label className="campus-field">学校入口
          <select value={preset?.id??"custom"} onChange={e=>{
            const school=portalChoices.find(p=>p.id===e.target.value);
            setAddress(school?.portal??"");setResolver("");setQuick(!school||school.id==="fudan");
          }}>{portalChoices.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}<option value="custom">自定义 WebVPN</option></select>
        </label>
        {!preset&&<label className="campus-field">WebVPN 入口网址
          <input type="url" value={address} placeholder="https://webvpn.example.edu.cn/" onChange={e=>setAddress(e.target.value)}/></label>}
        {preset&&<small>{preset.portal}</small>}
        {isFudanWebVPN(address)&&<small>复旦用户请用左侧「统一认证」进入 UIS。</small>}
        <details><summary>原文访问方式</summary>
          {!isFudanWebVPN(address)&&<label className="campus-auto"><input type="checkbox" checked={quick}
            onChange={e=>setQuick(e.target.checked)}/>通过学校网页的「快速跳转」打开论文</label>}
          <label className="campus-field">学校提供的代理模板（可选）
            <input value={resolver} onChange={e=>setResolver(e.target.value)} placeholder="https://proxy.example.edu.cn/login?url={url}"/></label>
          <small>模板优先。普通图书馆入口不一定能代理外站，遇到限制可在学校门户内粘贴论文链接。</small>
        </details>
      </fieldset>
      <div className="vpn-buttons">
        <button type="button" className="button primary-button" disabled={busy||!status||!address.trim()}
          onClick={()=>void update(()=>connected?api?.campusLogout?.():api?.campusLogin?.({portal:address.trim(),quickJump:quick,resolver:resolver.trim()||undefined}))}>
          {connected?"退出并清除会话":busy?"等待学校网页…":"登录 WebVPN"}</button>
        {connected&&<button type="button" className="button secondary-button" onClick={close}>完成</button>}
        {status?.legacyAccount&&<button type="button" className="button secondary-button" disabled={busy}
          onClick={()=>{if(window.confirm("删除旧版保存在本机的学校凭据？此操作无法撤销。"))void update(()=>api?.forgetCampusAccount?.());}}>删除旧版学校凭据</button>}
      </div>
      <small>登录仅在本次运行有效。请勿在对话中输入密码。搜索服务无法访问学校会话。</small>
      {issue&&<p role="alert" className="campus-account-warning">{issue}</p>}
    </section>
    <section className="settings-section">
      <header className="settings-section-heading"><h3>文献联网检索</h3></header>
      <label className="campus-field">联网方式
        <select value={prefs?.engine??"public"} disabled={!prefs||busy} onChange={async e=>{
          setBusy(true);setIssue("");
          try{const next=await api?.setWebEngine(e.target.value==="openai"?"openai":"public");if(next){setPrefs(next);notifyCampusChanged();}}
          catch(error){fail(error);}finally{setBusy(false);}
        }}>
          <option value="public">公开网页搜索</option>
          <option value="openai" disabled={!prefs?.hasKey}>OpenAI Web Search（按 API 用量计费）</option>
        </select>
      </label>
      <p>默认用 Bing 搜索公开网页，按需用 OpenAlex 补充题录。切换后会把检索词发给 OpenAI，仍可用当前模型整理结果。后台计划只用公开检索。</p>
      {!prefs?.hasKey&&<small>要启用 OpenAI 联网搜索，请先在模型设置中配置官方接口与密钥。</small>}
    </section>
  </div>;
}
