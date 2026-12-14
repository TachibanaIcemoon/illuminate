import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./Icon";
import type { WorkspaceProject } from "../projects/types";
import type { ResearchConversation } from "../research/types";
import { tools } from "./toolCatalog";
import type { ConversationSkill } from "../research/conversationSkills";
import { anonymizeText, getBlindReviewState } from "../../shared/anonymize";

interface Props {
  threads: ResearchConversation[];
  projects: WorkspaceProject[];
  onThread:(id:string)=>void;
  onProject:(id:string)=>void;
  onTool:(skill:ConversationSkill)=>void;
  close:()=>void;
}

type Option={type:string;icon:IconName;title:string;hint:string;extra?:string;pick:()=>void};

export function QuickFind({threads,projects,onThread,onProject,onTool,close}:Props) {
  const ref=useRef<HTMLDialogElement>(null);
  const [tab,setTab]=useState<"all"|"tools"|"chat">("all");
  const [query,setQuery]=useState("");
  const [index,setIndex]=useState(0);
  const search=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    const node=ref.current!;
    node.showModal();
    search.current?.focus();
    return ()=>node.close();
  },[]);
  const label=(value:string)=>getBlindReviewState().enabled?anonymizeText(value):value;
  const terms=query.normalize("NFKC").trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const options:Option[]=[];
  const matches=(text:string)=>terms.every(t=>text.normalize("NFKC").toLocaleLowerCase().includes(t));
  if(tab!=="tools"){
    const chat=threads.filter(t=>t.messages.length||t.draft.trim()).filter(t=>
      !terms.length || matches(label(t.title+" "+(t.context?.title??"")+" "+t.messages.map(m=>m.content).join(" "))));
    for(const t of chat.slice(0,tab==="chat"||terms.length?80:5)) options.push({
      type:"对话",icon:"chat",title:label(t.title),hint:label(projects.find(p=>p.id===t.projectID)?.name??""),
      pick:()=>onThread(t.id),
    });
  }
  if(tab==="all") for (const p of projects.filter(p=>!p.archivedAt && matches(label(p.name)))) {
    options.push({type:"项目",icon:"folder",title:label(p.name),hint:"项目空间",pick:()=>onProject(p.id)});
  }
  if(tab!=="chat") {
    for (const {title,skill} of tools) {
      if(matches([title,skill.title,skill.command,skill.description,...(skill.aliases??[])].join(" "))) {
        options.push({type:"工具",icon:skill.icon,title,hint:skill.command,
          extra:skill.description,pick:()=>onTool(skill)});
      }
    }
  }
  if (terms.length) {
    const rank=(option:Option)=>{
      const name=option.title.toLowerCase(),hint=option.hint.toLowerCase();
      if (name===terms.join(" ") || hint===terms[0] || hint==="/"+terms[0]) return 3;
      if (name.startsWith(terms[0])) return 2;
      return terms.every(t=>name.includes(t)) ? 1 : 0;
    };
    options.sort((a,b)=>rank(b)-rank(a));
  }
  const active=Math.min(index,options.length-1);
  useEffect(()=>{
    ref.current?.querySelector('[aria-selected="true"][role="option"]')?.scrollIntoView({block:"nearest"});
  },[query,active,tab]);
  const choose=(item:Option)=>{close();item.pick();};
  return <dialog className="quick-find" aria-label="查找对话和工具" ref={ref}
    onCancel={event=>{event.preventDefault();close();}}
    onClick={event=>{if(event.target===event.currentTarget)close();}}
    onKeyDown={event=>{
      if(event.nativeEvent.isComposing || !options.length) return;
      if(event.key==="ArrowUp"||event.key==="ArrowDown"){
        event.preventDefault();
        setIndex((active+(event.key==="ArrowDown"?1:-1)+options.length)%options.length);
      }else if(event.key==="Enter" && event.target===search.current){
        event.preventDefault();choose(options[active]);
      }
    }}>
    <div className="quick-find-panel">
      <label><Icon name="search" size={19}/>
        <input ref={search} role="combobox" aria-autocomplete="list" aria-expanded="true"
          aria-controls="quick-find-items" aria-activedescendant={active>=0?"find-"+active:undefined}
          placeholder="搜索对话、项目或工具" aria-label="快速搜索" value={query}
          onChange={e=>{setQuery(e.currentTarget.value);setIndex(0);}}/>
        <kbd>Esc</kbd>
      </label>
      <nav aria-label="搜索范围">
        {([["all","全部"],["chat","对话"],["tools","工具"]] as const).map(([id,text])=>
          <button key={id} type="button" aria-pressed={tab===id} onClick={()=>{setTab(id);setIndex(0);search.current?.focus();}}>{text}</button>)}
      </nav>
      <div role="listbox" id="quick-find-items" aria-label="查找结果">
        {options.map((item,i)=><button role="option" id={"find-"+i} key={item.type+i} type="button" tabIndex={-1}
          aria-selected={i===active} title={item.extra??item.title}
          onMouseMove={()=>{if(i!==active)setIndex(i);}} onClick={()=>choose(item)}>
          <Icon name={item.icon} size={17}/><span>{item.title}</span><small>{item.hint}</small>
        </button>)}
        {!options.length && <p role="status">没有找到匹配项，试试换一个关键词。</p>}
      </div>
      <footer><span>↑ ↓ 选择</span><span>Enter 打开</span></footer>
    </div>
  </dialog>;
}
