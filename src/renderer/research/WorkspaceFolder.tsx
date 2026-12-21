import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ProjectLocalEntry } from "../../shared/ipc";
import { anonymizePath, anonymizeText, getBlindReviewState, subscribeBlindReviewState } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import { localFolderBasename } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import type { ReviewChange, ReviewPreview } from "./localFiles";
import "./workspaceFolder.css";

function Sheet({title,children,close}: {title:string; children:ReactNode; close():void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=ref.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  return <dialog ref={ref} className="local-sheet" aria-label={title} onCancel={e=>{e.preventDefault();close();}}>
    <header><Icon name="folder" size={18}/><strong>{title}</strong>
      <button type="button" className="icon-button" aria-label="关闭" onClick={close}><Icon name="close" size={16}/></button>
    </header>
    {children}
  </dialog>;
}

export function useFileReview() {
  const [queue,setQueue]=useState<{preview:ReviewPreview;finish:(allow:boolean)=>void}[]>([]);
  const pending=queue[0];
  const request=useCallback<ReviewChange>((preview,signal)=>new Promise(resolve=>{
    if(signal.aborted) return resolve(false);
    const cancel=()=>finish(false);
    function finish(allow:boolean) {
      signal.removeEventListener("abort",cancel);
      setQueue(current=>current.filter(item=>item.finish!==finish));
      resolve(allow);
    }
    signal.addEventListener("abort",cancel,{once:true});
    setQueue(current=>[...current,{preview,finish}]);
  }),[]);
  const preview=pending?.preview;
  const action=preview?.kind==="command"?"运行命令":preview?.kind==="edit"?"应用修改":preview?.kind==="mkdir"?"创建文件夹":"创建文件";
  const dialog=pending && preview && (
    <Sheet key={preview.ticket} title={preview.kind==="command"?"确认终端命令":"确认本地变更"} close={()=>pending.finish(false)}>
      <div className="local-diff">
        <div className="local-target">{anonymizePath(preview.folder)}</div>
        {preview.kind==="command" ? <>
          <strong>{preview.shell}</strong>
          <pre className="local-preview">{preview.command}</pre>
          <p>命令将以当前 Windows 用户权限运行，可能访问工作文件夹以外的位置。</p>
        </> : <>
        <strong>{anonymizeText(preview.path)}{preview.line ? " · 第 "+preview.line+" 行" : ""}</strong>
        {preview.parents.length>0 && <p>同时创建 {anonymizeText(preview.parents.at(-1)!)}</p>}
        {preview.kind==="edit" && <section className="removed"><b>原文</b><pre>{anonymizeText(preview.before)}</pre></section>}
        {preview.kind!=="mkdir" && <section className="added">
          <b>{preview.kind==="edit"?"替换为":"文件内容"}</b>
          <pre>{anonymizeText(preview.after) || (preview.kind==="edit"?"删除匹配片段":"空文件")}</pre>
        </section>}
        {(anonymizeText(preview.before)!==preview.before || anonymizeText(preview.after)!==preview.after) &&
          <p>预览已脱敏，写入时保留原文。</p>}
        </>}
      </div>
      <footer>
        <button type="button" className="button secondary-button" onClick={()=>pending.finish(false)}>取消</button>
        <button type="button" className="button primary-button" onClick={()=>pending.finish(true)}>{action}</button>
      </footer>
    </Sheet>
  );
  return {request,dialog};
}

interface FolderProps {
  projectID: string;
  projects: ProjectController;
  disabled: boolean;
  canAttach: boolean;
  onAttach(path:string):void;
  onReference(path:string):void;
  onError(message:string):void;
}

export function previewWorkspacePath(projectID:string,path:string,directory:boolean) {
  window.dispatchEvent(new CustomEvent("illuminate:preview-local-file",{detail:{projectID,path,directory}}));
}

function size(bytes:number) {
  if (bytes<1024) return bytes+" B";
  return bytes<1048576 ? Math.ceil(bytes/1024)+" KB" : (bytes/1048576).toFixed(1)+" MB";
}

export function WorkspaceFolder({projectID,projects,disabled,canAttach,onAttach,onReference,onError}:FolderProps) {
  const blindReview=useSyncExternalStore(subscribeBlindReviewState,getBlindReviewState,getBlindReviewState);
  const api=window.illuminate?.projectFiles;
  const folder=projects.projects.find(p=>p.id===projectID)?.localFolderPath;
  const [visible,setVisible]=useState(false);
  const [directory,setDirectory]=useState("");
  const [query,setQuery]=useState("");
  const [revision,refresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [rows,setRows]=useState<ProjectLocalEntry[]>([]);
  const [selected,select]=useState<ProjectLocalEntry>();
  const [preview,setPreview]=useState("");
  const [partial,setPartial]=useState(false);
  const filter=query.trim();

  useEffect(()=>{
    setDirectory("");setQuery("");select(undefined);setError("");
  },[projectID,folder]);
  useEffect(()=>{
    function show(event:Event) {
      const requested=(event as CustomEvent<{projectID:string;path:string;directory:boolean}>).detail;
      if (requested?.projectID!==projectID || !requested.path) return;
      if (!folder) {onError("请先选择保存此文件的工作文件夹。");return;}
      const path=requested.path;
      const name=path.split("/").at(-1)!;
      setQuery("");
      setDirectory(requested.directory ? path : path.split("/").slice(0,-1).join("/"));
      select(requested.directory?undefined:{name,relativePath:path,kind:"file",size:-1,updatedAt:0});
      setVisible(true);
    }
    window.addEventListener("illuminate:preview-local-file",show);
    return ()=>window.removeEventListener("illuminate:preview-local-file",show);
  },[folder,projectID,onError]);
  useEffect(()=>{
    if (!visible || !api || !folder) return;
    let active=true;
    setLoading(true);setRows([]);setError("");setPartial(false);
    const load=async()=>{
      if (!filter) return api.listLocal(projectID,directory);
      const result=await api.searchLocal(projectID,{query:filter,directory});
      if (active) setPartial(result.partial);
      return result.matches.map(({path,directory:dir}):ProjectLocalEntry=>({
        name:path.split("/").at(-1)!,relativePath:path,kind:dir?"directory":"file",size:-1,updatedAt:0,
      }));
    };
    const timer=window.setTimeout(()=>{
      void load().then(list=>{if(active)setRows(list);})
        .catch(e=>{if(active)setError(e.message);})
        .finally(()=>{if(active)setLoading(false);});
    },filter?180:0);
    const changed=()=>refresh(r=>r+1);
    window.addEventListener("illuminate:local-files-changed",changed);
    return ()=>{active=false;clearTimeout(timer);window.removeEventListener("illuminate:local-files-changed",changed);};
  },[visible,api,folder,projectID,directory,filter,revision]);

  useEffect(()=>{
    if (!selected || !api || !visible) return;
    let active=true;
    setPreview("正在读取…");
    void api.readLocalChunk(projectID,selected.relativePath,0).then(({bytes,size})=>{
      if (!active) return;
      try {
        const part=bytes.subarray(0,48_000);
        const text=new TextDecoder("utf-8",{fatal:true}).decode(part,{stream:part.length<size});
        if (text.includes("\0")) throw Error();
        setPreview(text ? anonymizeText(text)+(part.length<size?"\n…":"") : "空文件");
      } catch { setPreview("无法预览此格式。可引用文件或添加为附件。"); }
    }).catch(e=>{if(active)setPreview(e.message);});
    return ()=>{active=false;};
  },[selected,projectID,api,visible,revision,blindReview]);

  if (!api?.pickLocalFolder) return null;
  const close=()=>{setVisible(false);select(undefined);setQuery("");setError("");};
  const enter=(dir:string)=>{setDirectory(dir);setQuery("");select(undefined);};
  const run=async (fn:()=>Promise<void>)=>{
    setBusy(true);setError("");
    try { await fn(); }
    catch(e) {
      const message=e instanceof Error ? e.message : "文件夹操作失败。";
      if (visible) setError(message);else onError(message);
    } finally {setBusy(false);}
  };
  const choose=()=>run(async()=>{
    const chosen=await projects.bindLocalFolder(projectID);
    if (chosen) {enter("");setVisible(true);refresh(r=>r+1);}
  });
  const label=folder?anonymizeText(localFolderBasename(folder)):"选择文件夹";
  const reference=(path:string)=>{close();onReference(path);};
  const attach=(path:string)=>{close();onAttach(path);};
  return <>
    <button type="button" className="local-folder-trigger" disabled={disabled||busy} aria-haspopup="dialog"
      title={folder?anonymizePath(folder):"为当前项目选择本地工作文件夹"}
      aria-label={folder?"浏览工作文件夹":"选择工作文件夹"}
      onClick={()=>folder?setVisible(true):void choose()}>
      <Icon name="folder" size={16}/><span>{label}</span><Icon name="chevron" size={12}/>
    </button>
    {visible && folder && <Sheet title="工作文件夹" close={close}>
      <div className="local-browser">
        <div className="local-directory">
          <button type="button" className="icon-button" aria-label="返回上一级" disabled={!directory && !selected}
            onClick={()=>selected?select(undefined):enter(directory.split("/").slice(0,-1).join("/"))}>
            <Icon name="chevron" size={16} style={{transform:"rotate(180deg)"}}/>
          </button>
          <button type="button" className="local-root" title={anonymizePath(folder)} onClick={()=>enter("")}>{label}</button>
          <span>{anonymizeText(selected?.relativePath ?? directory)}</span>
          <button type="button" className="icon-button" aria-label="刷新文件" title="刷新" onClick={()=>refresh(r=>r+1)}><Icon name="refresh" size={15}/></button>
          <button type="button" className="icon-button" aria-label="在资源管理器中打开" title="在资源管理器中打开" onClick={()=>void run(()=>api.revealLocalFolder(projectID))}><Icon name="folder" size={16}/></button>
        </div>
        {error && <p role="alert">{anonymizeText(error)}</p>}
        {selected ? <pre className="local-preview">{preview}</pre> : <>
          <label className="local-search"><Icon name="search" size={15}/>
            <input type="search" aria-label="搜索文件名" placeholder="搜索文件名" value={query}
              onKeyDown={e=>{if(e.key==="Enter")e.preventDefault();}} onChange={e=>setQuery(e.currentTarget.value)}/>
          </label>
          <div className="local-items">
            {loading ? <p>读取中…</p> : !rows.length && !error ? <p>{filter?"没有匹配的文件":"文件夹为空"}</p> : null}
            {rows.map(item=><div className="local-item" key={item.relativePath}>
              <button type="button" className="local-open" title={anonymizeText(item.relativePath)}
                onClick={()=>item.kind==="directory"?enter(item.relativePath):select(item)}>
                <Icon name={item.kind==="directory"?"folder":"document"} size={16}/>
                <span>{anonymizeText(filter?item.relativePath:item.name)}</span>
                {item.kind==="directory"?<Icon name="chevron" size={13}/>:<small>{item.size>=0?size(item.size):""}</small>}
              </button>
              {item.kind==="file" && <button type="button" className="local-ref" disabled={disabled}
                title="在对话中引用" onClick={()=>reference(item.relativePath)}>引用</button>}
            </div>)}
            {partial && <p>仅显示部分结果，请缩小搜索范围。</p>}
          </div>
        </>}
      </div>
      <footer>
        {selected ? <>
          <button type="button" className="button secondary-button" disabled={disabled} onClick={()=>reference(selected.relativePath)}>引用文件</button>
          <button type="button" className="button primary-button" disabled={disabled||!canAttach} onClick={()=>attach(selected.relativePath)}>添加为附件</button>
        </> : <>
          <button type="button" className="local-unbind" disabled={disabled||busy} title="仅解除关联，保留本地文件"
            onClick={()=>void run(async()=>{await projects.unbindLocalFolder(projectID); close();})}>解除关联</button>
          <button type="button" className="button secondary-button" disabled={disabled||busy} onClick={()=>void choose()}>更换文件夹</button>
          <button type="button" className="button primary-button" onClick={close}>完成</button>
        </>}
      </footer>
    </Sheet>}
  </>;
}
