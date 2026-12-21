import {useState} from "react";
import { Icon } from "../components/Icon";
import { amountBindings, changeRole, componentKey, defaultMeasure, quantities, readComponents,
  roles, setComponentAmount, type Binding, type Component, type Measure, type Role } from "./formulation";
import {extractAxes} from "./screening";
import "./componentControls.css";

type Mode="range"|"levels"|"fixed";
const shown=(item:Binding)=>item.values.join(item.range?"–":"、")+" "+item.unit+(item.basis?"（相对 "+item.basis+"）":"");
const modes={range:"范围",levels:"离散值",fixed:"固定值"};
interface EditorProps{
  text:string;
  component:Component;
  binding?:Binding;
  apply:(next:string)=>void;
  close:()=>void;
}
function QuantityEditor({text,component,binding,apply,close}:EditorProps){
  const [measure,setMeasure]=useState<Measure>(binding?.measure??defaultMeasure(component.role));
  const [basis,relativeTo]=useState(binding?.basis??"");
  const relative=measure==="负载量"||measure==="当量";
  const others=readComponents(text).filter(c=>c.name!==component.name);
  const [unit,setUnit]=useState<string>(binding?.unit??quantities[measure][0]);
  const [mode,setMode]=useState<Mode>(!binding||binding.range?"range":binding.values.length>1?"levels":"fixed");
  const [lo,lower]=useState(String(binding?.values[0]??""));
  const [hi,upper]=useState(String(binding?.values.at(-1)??""));
  const [step,stride]=useState(binding?.step??"");
  const [levels,list]=useState(binding&&!binding.range?binding.values.join("、"):"");
  const [issue,setIssue]=useState("");
  const number=(value:string)=>{
    if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())||Number(value)>1e9)throw Error("请填写有效的非负数值。");
    return value.trim();
  };
  function submit(){
    try {
      let spec:string;
      if(mode==="levels"){
        const values=levels.trim().split(/[、，,;；|\s]+/).map(number);
        if(values.length<2||values.length>24||new Set(values.map(Number)).size!==values.length)
          throw Error("请填写 2 至 24 个不同的水平。");
        spec=values.join("、");
      }else{
        spec=number(lo);
        if(mode==="range"){
          if(Number(number(hi))<=Number(lo))throw Error("上限必须大于下限。");
          spec+="–"+number(hi);
        }
      }
      const parameter=measure+(relative&&basis?"（相对 "+basis+"）":"")+" "+spec+" "+unit+(mode==="range"&&step.trim()?"（步长 "+number(step)+" "+unit+"）":"");
      const next=setComponentAmount(text,component,parameter);
      if(next.length>6000)throw Error("条件草案过长，请精简后重试。");
      extractAxes(next);
      const saved=amountBindings(next).get(componentKey(component.name));
      if(!saved||saved.unit!==unit||saved.measure!==measure)throw Error("无法匹配原文，请在文本框中单列此组分及用量。");
      apply(next);
    }catch(e){setIssue(e instanceof Error?e.message:"请检查数值。");}
  }
  return <div className="mix-edit" role="group" aria-label={component.name+" 用量设置"}
    onKeyDown={e=>{if(e.nativeEvent.isComposing)return;
      if(e.key==="Escape"){e.stopPropagation();close();}
      if(e.key==="Enter"&&e.target instanceof HTMLInputElement){e.preventDefault();submit();}}}>
    <div className="mix-form">
      <label>调节项<select aria-label="调节项" value={measure} onChange={e=>{
        const m=e.target.value as Measure;
        setMeasure(m);setUnit(quantities[m][0]);lower("");upper("");stride("");list("");setIssue("");
      }}>{Object.keys(quantities).map(m=><option key={m}>{m}</option>)}</select></label>
      <label>设置方式<select aria-label="设置方式" value={mode} onChange={e=>{setMode(e.target.value as Mode);setIssue("");}}>
        {Object.entries(modes).map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </select></label>
      {mode==="levels"?<label className="mix-levels">水平<input aria-label="离散水平" placeholder="用顿号或逗号分隔" value={levels}
        onChange={e=>list(e.target.value)}/></label>:<label>{mode==="range"?"下限":"数值"}<input inputMode="decimal"
          aria-label={mode==="range"?"下限":"固定值"} value={lo} onChange={e=>lower(e.target.value)}/></label>}
      {mode==="range"&&<>
        <label>上限<input inputMode="decimal" aria-label="上限" value={hi} onChange={e=>upper(e.target.value)}/></label>
        <label>步长<input inputMode="decimal" placeholder="可选" aria-label="步长" value={step} onChange={e=>stride(e.target.value)}/></label>
      </>}
      <label>单位<select aria-label="组分单位" value={unit} onChange={e=>{setUnit(e.target.value);lower("");upper("");stride("");list("");setIssue("");}}>
        {quantities[measure].map(u=><option key={u}>{u}</option>)}</select></label>
    </div>
    {relative&&<div className="mix-form mix-reference"><label>参照物
      <select aria-label="参照物" value={basis} onChange={e=>relativeTo(e.target.value)}>
        <option value="">未指定</option>
        {others.map(c=><option key={c.name}>{c.name}</option>)}
      </select></label>
      <small>{basis?"相对 "+basis+" 的摩尔用量":"请选择参照物，或在固定条件中注明。"}</small></div>}
    {issue&&<p role="alert">{issue}</p>}
    <div className="mix-actions">
      {binding&&<button type="button" className="mix-clear" onClick={()=>apply(setComponentAmount(text,component,""))}>清除设定</button>}
      <button type="button" onClick={close}>取消</button>
      <button type="button" className="mix-apply" onClick={submit}>应用</button>
    </div>
  </div>;
}

export function ComponentControls({text,locked,open,onOpen,change}:{
  text:string;locked:boolean;open:string;onOpen:(key:string)=>void;change:(value:string)=>void;
}){
  const rows=readComponents(text);
  const bindings=amountBindings(text,rows);
  const [adding,setAdding]=useState("");
  const [role,setRole]=useState<Role>("反应试剂");
  const [error,setError]=useState("");
  const close=()=>{onOpen("");setError("");};
  function commit(value:string){change(value);close();}
  function add(){
    const name=adding.trim();
    if(!name||name.length>70||/[\r\n:：；;，、|<>]|^[=+@-]/.test(name))return setError("请填写一个物质名称。");
    if(rows.some(r=>componentKey(r.name)===componentKey(name)))return setError("此组分已在配方中。");
    const line=(role==="待确认"?"组分":role)+"："+name;
    const next=text.trimEnd()+"\n"+line;
    if(next.length>6000||!readComponents(next).some(r=>componentKey(r.name)===componentKey(name)))return setError("无法识别此名称，请在文本框中补全。");
    setAdding("");commit(next);
  }
  const choices=roles.map(item=><option key={item}>{item}</option>);
  return <section className="mix-panel" aria-label="组分与用量">
    <div className="mix-header">
      <b>组分与用量</b>
      {rows.length>0&&<small>{rows.length} 种 · 共同使用</small>}
      <button type="button" disabled={locked||!!open} onClick={()=>onOpen("add")}><Icon name="plus" size={13}/>添加组分</button>
    </div>
    {rows.map(c=>{
      const key=componentKey(c.name);
      const value=bindings.get(key);
      const expanded=open==="edit:"+key;
      const varying=value&&value.values.length>1;
      return <div key={key} className="mix-item" data-vary={!!varying} data-expanded={expanded}>
        <div className="mix-line">
          <strong title={c.name}>{c.name}</strong>
          <select value={c.role} disabled={locked||!!open} aria-label={c.name+" 作用"} title={c.suggested?"推测作用，请核对":"组分作用"}
            onChange={e=>commit(changeRole(text,c,e.target.value as Role))}>{choices}</select>
          <span>{value?(varying?value.measure+" ":"固定 ")+shown(value):"未设用量"}</span>
          <button type="button" onClick={()=>expanded?close():onOpen("edit:"+key)} disabled={locked||!!open&&!expanded}
            aria-label={"设置 "+c.name+" 的浓度或用量"} aria-expanded={expanded}>
            {expanded?"收起":value?"调整":"调"+defaultMeasure(c.role)}<Icon name="chevron" size={12}/></button>
        </div>
        {expanded&&!locked&&<QuantityEditor component={c} text={text} binding={value} apply={commit} close={close}/>}
      </div>;
    })}
    {open==="add"&&!locked&&<div className="mix-edit">
      <div className="mix-form">
        <label className="mix-levels">物质名称<input aria-label="新增物质名称" value={adding} maxLength={70} placeholder="输入名称或化学式"
          onChange={e=>setAdding(e.target.value)}/></label>
        <label>作用<select aria-label="新增组分作用" value={role} onChange={e=>setRole(e.target.value as Role)}>{choices}</select></label>
      </div>
      {error&&<p role="alert">{error}</p>}
      <div className="mix-actions"><button type="button" onClick={close}>取消</button><button type="button" className="mix-apply" onClick={add}>加入</button></div>
    </div>}
    {!!rows.length&&<small className="mix-note">{rows.some(c=>c.suggested)?"作用为初步判断，可修改。":""}未设为变量的组分保持不变。</small>}
  </section>;
}
