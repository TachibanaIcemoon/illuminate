import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { DOCUMENTS_CHANGED_EVENT, readProjectDocument } from "../workbench/persistence";
import type { ModelingSceneHandle } from "../modeling/ModelingScene";
import { validateStructure, type AtomicStructure } from "../modeling/types";
import { downloadBlob } from "../utils/download";
import "./modelResult.css";

const Scene = lazy(async()=>({default:(await import("../modeling/ModelingScene")).ModelingScene}));

function formula(model:AtomicStructure) {
  const counts=new Map<string,number>();
  for (const {element} of model.atoms) counts.set(element,(counts.get(element)??0)+1);
  if (model.pbc.some(Boolean) || counts.size>8) return null;
  const rank=(s:string)=>!counts.has("C")?0:s==="C"?-2:s==="H"?-1:0;
  return [...counts].sort(([a],[b])=>rank(a)-rank(b) || a.localeCompare(b))
    .map(([el,n])=>el+(n>1?String(n).replace(/\d/g,d=>"₀₁₂₃₄₅₆₇₈₉"[Number(d)]):"")).join("");
}

/** Use the geometry that was actually saved. Offscreen chat history must not
 * keep its own WebGL contexts or render loops alive. */
export function ModelResultCard({projectID,id,onOpen}:{projectID:string; id:string; onOpen():void}) {
  const host=useRef<HTMLElement>(null);
  const scene=useRef<ModelingSceneHandle>(null);
  const [visible,setVisible]=useState(false);
  const [model,setModel]=useState<AtomicStructure>();
  const [issue,setIssue]=useState("");
  const [exportIssue,setExportIssue]=useState("");
  const exportMolecule=async()=>{
    if(!model)return;
    try {
      setExportIssue("");
      const {modelToMOL}=await import("../modeling/formats");
      const name=model.title.replace(/[<>:"/\\|?*]/g,"_");
      downloadBlob(name+".mol",new Blob([modelToMOL(model,"mol")],{type:"chemical/x-mdl-molfile"}));
    } catch(error) {
      setExportIssue(error instanceof Error ? error.message : "无法导出 MOL。");
    }
  };
  const [selected,setSelected]=useState<string[]>([]);
  useEffect(()=>{
    const observer=new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting));
    observer.observe(host.current!);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!visible)return;
    let version=0;
    async function refresh() {
      const token=++version;
      try {
        const saved=await readProjectDocument<AtomicStructure>("modeling",projectID,id);
        if(token!==version)return;
        if(!saved)throw Error("此模型已移除。");
        setModel(validateStructure(saved));
        setIssue("");
      } catch(error){
        if(token===version){setModel(undefined);setIssue(error instanceof Error?error.message:"模型读取失败。");}
      }
    }
    function changed(e:Event) {
      const detail=(e as CustomEvent).detail;
      if(detail?.namespace==="modeling" && detail.projectID===projectID && (detail.id===id || detail.batch))void refresh();
    }
    void refresh();
    window.addEventListener(DOCUMENTS_CHANGED_EVENT,changed);
    return ()=>{version++;window.removeEventListener(DOCUMENTS_CHANGED_EVENT,changed);};
  },[projectID,id,visible]);
  return <figure className="chat-model" ref={host} aria-label="三维模型预览" data-model-id={id}>
    <figcaption><strong>{model?.title || "三维模型"}</strong><span>3D</span>{model && formula(model)}
      <button type="button" className="icon-button" title="重置视角" aria-label="重置视角" onClick={()=>scene.current?.fit()}>
        <Icon name="refresh" size={15}/>
      </button>
    </figcaption>
    <div className="chat-model-scene" data-atoms={model?.atoms.length}>
      {issue ? <p role="alert">{issue}</p> : model && model.atoms.length>2000 ?
        <p>大型结构请在三维建模工作区查看。</p> : visible && model ?
        <Suspense fallback={<p>加载三维模型…</p>}>
          <Scene ref={scene} preview structure={model} selected={selected} tool="select" style="ball-stick"
            showCell={model.pbc.some(Boolean)} showLabels={false} imageRange={0}
            onSelect={ids=>setSelected(ids)} onAdd={()=>{}} onMove={()=>{}}/>
        </Suspense> : null}
    </div>
    <div className="chat-model-controls">
      <button type="button" className="button secondary-button" onClick={onOpen} disabled={!!issue}>查看三维模型</button>
      {model && !model.pbc.some(Boolean) && <button type="button" className="button secondary-button" onClick={()=>void exportMolecule()}>下载 MOL</button>}
      {model && <small>{model.atoms.length} 个原子</small>}
    </div>
    {exportIssue && <p role="alert">{exportIssue}</p>}
  </figure>;
}
