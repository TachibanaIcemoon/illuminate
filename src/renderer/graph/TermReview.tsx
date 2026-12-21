import {useState} from "react";
import {Icon} from "../components/Icon";
import type {TermGroup} from "./conceptAliases";

export function TermReview({groups,value,change}:{
  groups:readonly TermGroup[];
  value:ReadonlyMap<string,string>;
  change:(choices:ReadonlyMap<string,string>)=>void;
}){
  const [draft,setDraft]=useState(()=>new Map(value));
  if(!groups.length)return null;
  const update=(key:string,name?:string)=>setDraft(old=>{
    const next=new Map(old);
    if(name)next.set(key,name);else next.delete(key);
    return next;
  });
  const differs=draft.size!==value.size||[...draft].some(([key,name])=>value.get(key)!==name);
  const undo=()=>{setDraft(new Map());change(new Map());};
  return <details className="graph-terms">
    <summary><Icon name="network" size={15}/>术语归一
      <span>{value.size?"已合并 "+value.size+" 组":groups.length+" 组候选"}</span>
      <Icon name="chevron" size={14}/>
    </summary>
    <p>核对术语含义，选择图上显示的名称。只影响本次视图，切换文献范围后恢复原名。</p>
    {groups.map(({key,options})=><section key={key} data-active={draft.has(key)}>
      <label className="graph-term-row">
        <input type="checkbox" aria-label={"归一 "+key} checked={draft.has(key)}
          onChange={e=>update(key,e.currentTarget.checked?options[0].name:undefined)}/>
        <strong>{key}</strong>
        <small>{options.length} 种写法</small>
      </label>
      {options.map(item=><div key={item.name} className="graph-term-source" title={item.papers.join("\n")}>
        <span>{item.name}</span><small>{item.papers.length} 篇</small>
        {item.definition&&item.definition!==item.name&&<p>{item.definition}</p>}
      </div>)}
      {draft.has(key)&&<label className="graph-term-choice">显示为
        <select aria-label={key+" 归一名称"} value={draft.get(key)} onChange={e=>update(key,e.currentTarget.value)}>
          {options.map(option=><option key={option.name} value={option.name}>{option.name}</option>)}
        </select>
      </label>}
    </section>)}
    <div className="graph-term-controls">
      <button type="button" disabled={!value.size&&!draft.size} onClick={undo}>恢复原名</button>
      <button type="button" className="graph-term-apply" disabled={!differs} onClick={()=>change(draft)}>
        {draft.size?"应用到图谱 · "+draft.size+" 组":"取消合并"}
      </button>
    </div>
  </details>;
}
