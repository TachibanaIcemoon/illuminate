import { useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceProject } from "../projects/types";
import { readSelection, writeSelection } from "../projects/types";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "./Icon";

export function ChatProject({projects,id,choose,open}:{
  projects:readonly WorkspaceProject[];id:string;choose(id:string):void;open():void;
}) {
  const live=projects.filter(project=>!project.archivedAt);
  const active=live.find(project=>project.id===id);
  if(!active)return null;
  return <div className="window-chat-project">
    <button type="button" onClick={open} aria-label="打开对话所属项目" title="打开项目文件和论文">
      <Icon name="folder" size={15}/>
    </button>
    <label title="切换项目时新建对话，原来的对话仍保留在原项目">
      <span>{anonymizeText(active.name)}</span><Icon name="chevron" size={13}/>
      <select aria-label="切换项目并新建对话" value={id} onChange={e=>choose(e.currentTarget.value)}>
        {live.map(project=><option value={project.id} key={project.id}>{anonymizeText(project.name)}</option>)}
      </select>
    </label>
  </div>;
}

export function clampRail(width:number, viewport:number) {
  return Math.round(Math.max(218,Math.min(376,viewport*.275,width)));
}

/** Draw a guide while dragging. Resize the PDF and graphics panes only once, on release. */
export function RailDivider({compact}:{compact:boolean}){
  const bar=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(()=>Number(readSelection("sidebar-width"))||undefined);
  const drag=useRef<{from:number; x:number; to:number; pointer:number}|null>(null);
  useLayoutEffect(()=>{
    const root=bar.current?.parentElement;
    if(!root)return;
    const update=()=>{
      const position=width?clampRail(width,window.innerWidth):window.innerWidth<=1120?221:Math.min(276,Math.max(232,window.innerWidth*.18));
      if(width && !compact)root.style.setProperty("--user-rail",position+"px");
      else root.style.removeProperty("--user-rail");
      bar.current?.setAttribute("aria-valuenow",String(Math.round(position)));
      bar.current?.setAttribute("aria-valuemax",String(clampRail(1000,window.innerWidth)));
    };
    update(); window.addEventListener("resize",update);
    return ()=>{window.removeEventListener("resize",update);root.style.removeProperty("--user-rail");};
  },[compact,width]);
  const change=(next?:number)=>{
    const shell=bar.current?.parentElement;
    if(shell){
      shell.setAttribute("data-rail-resize","");
      requestAnimationFrame(()=>requestAnimationFrame(()=>shell.removeAttribute("data-rail-resize")));
    }
    const pixels=next===undefined?undefined:clampRail(next,window.innerWidth);
    setWidth(pixels);writeSelection("sidebar-width",pixels?String(pixels):undefined);
  };
  const finish=(commit:boolean)=>{
    const state=drag.current;
    if(!state)return;
    drag.current=null;
    const node=bar.current;
    if(node){
      node.removeAttribute("data-drag");
      node.style.removeProperty("--drag-x");
      if(node.hasPointerCapture(state.pointer))node.releasePointerCapture(state.pointer);
    }
    if(commit && state.to!==state.from)change(state.to);
  };
  return <div ref={bar} className="rail-divider" role="separator" aria-label="调整侧栏宽度" title="拖动调整侧栏宽度，双击恢复"
    aria-orientation="vertical" aria-valuemin={218} tabIndex={compact?-1:0} hidden={compact}
    onDoubleClick={()=>change()}
    onPointerDown={e=>{
      if(e.button!==0 || !e.isPrimary)return;
      const from=Number(e.currentTarget.getAttribute("aria-valuenow"));
      if(!from)return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.setAttribute("data-drag","true");
      drag.current={pointer:e.pointerId,x:e.clientX,from,to:from};
    }}
    onPointerMove={e=>{
      const state=drag.current;
      if(!state||state.pointer!==e.pointerId)return;
      state.to=clampRail(state.from+e.clientX-state.x,window.innerWidth);
      e.currentTarget.style.setProperty("--drag-x",state.to-state.from+"px");
    }}
    onPointerUp={e=>{if(e.pointerId===drag.current?.pointer)finish(true);}}
    onPointerCancel={()=>finish(false)} onLostPointerCapture={()=>finish(false)}
    onKeyDown={e=>{
      if(e.key==="Escape"){finish(false);return;}
      if(e.key==="Home"||e.key==="Enter"){e.preventDefault();change();return;}
      if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
        e.preventDefault();
        const current=Number(e.currentTarget.getAttribute("aria-valuenow"))||245;
        change(current+(e.key==="ArrowRight"?1:-1)*(e.shiftKey?32:12));
      }
    }}/>
}
