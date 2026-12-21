import {usePersonal} from "../personal/context";
import {useEffect,useMemo,useRef,useState} from "react";
import {Icon,type IconName} from "./Icon";
import type {Paper} from "../../shared/models";
import type {WorkspaceProject} from "../projects/types";
import type {ResearchConversation} from "../research/types";
import {tools} from "./toolCatalog";
import type {ConversationSkill} from "../research/conversationSkills";
import {anonymizeText} from "../../shared/anonymize";
import {projectPapers} from "../desk/evidence";
import {normalizeTerm} from "../reading/catalog";
import {paperIndex,quickLibrary} from "../reading/quickLibrary";
import {showReadingRoom} from "../reading/roomRoute";
import {savedReadings,validateRecord,type ReadingRecord} from "../reading/records";

interface Props {
  commands?:{title:string;icon:IconName;pick:()=>void}[];
  threads:ResearchConversation[];
  projects:WorkspaceProject[];
  papers:readonly Paper[];
  projectID:string;
  onPaper:(id:string)=>void;
  onThread:(id:string)=>void;
  onProject:(id:string)=>void;
  onTool:(skill:ConversationSkill)=>void;
  close:()=>void;
}

type Option={type:string;icon:IconName;title:string;hint:string;meta?:string;extra?:string;pick:()=>void};
const tabs=[["all","全部"],["chat","对话"],["library","文献"],["projects","项目"],["tools","工具"]] as const;
type Tab=typeof tabs[number][0];

export function QuickFind({commands,threads,projects,papers,projectID,onPaper,onThread,onProject,onTool,close}:Props) {
  const ref=useRef<HTMLDialogElement>(null);
  const [tab,setTab]=useState<Tab>("all");
  const personal=usePersonal();
  const [query,setQuery]=useState("");
  const [index,setIndex]=useState(0);
  const [records,setRecords]=useState<ReadingRecord[]>([]);
  const [issue,setIssue]=useState("");
  const search=useRef<HTMLInputElement>(null);
  const project=projects.find(p=>p.id===projectID&&!p.archivedAt);

  useEffect(()=>{
    const node=ref.current!;
    node.showModal();
    search.current?.focus();
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    let live=true;
    setRecords([]);
    if(project)void savedReadings(project.id).then(items=>{if(live)setRecords(items);},()=>{
      if(live)setIssue("暂时无法读取本项目的阅读记录，仍可搜索本地论文。");
    });
    return ()=>{live=false;};
  },[project?.id]);
  const library=useMemo(()=>{
    const selected=project?projectPapers(project.id,project.paperFolderIDs,papers,threads,project.linkedPaperIDs):[];
    return paperIndex(papers,new Set(selected.map(p=>p.id)));
  },[papers,project,threads]);
  const conversations=useMemo(()=>threads.filter(t=>!t.archivedAt&&(t.messages.length||t.draft.trim())).map(t=>{
    const content=t.messages.filter(m=>!m.sourceProjectID||m.sourceProjectID===t.projectID).map(m=>m.content).join(" ");
    return {thread:t,search:normalizeTerm(anonymizeText(t.title+" "+(t.context?.title??"")+" "+content+" "+t.draft))};
  }),[threads]);
  const options=useMemo(()=>{
    const onlyCommands=/^\s*[>＞]/.test(query);
    const normalized=normalizeTerm(onlyCommands?query.replace(/^\s*[>＞]\s*/,""):query);
    const terms=normalized.split(/\s+/).filter(Boolean);
    const items:Option[]=[];
    const match=(value:string)=>terms.every(t=>value.includes(t));
    const include=(which:Tab)=>tab==="all"||tab===which;
    if(onlyCommands||include("tools")&&terms.length){
      const actions=[...(commands??[]),...(personal?[{title:"新建工具",icon:"plus" as const,pick:()=>personal.create()}]:[])];
      for(const cmd of actions)if(match(normalizeTerm(cmd.title)))items.push({...cmd,type:"命令",hint:"执行操作"});
      if(onlyCommands){
        for(const custom of personal?.tools??[])if(match(normalizeTerm(custom.title)))items.push({title:custom.title,type:"工具",hint:"自建工具",icon:"grid",pick:()=>personal?.use(custom)});
        for(const t of tools)if(match(normalizeTerm(t.title+" "+t.skill.command)))items.push({title:t.title,type:"工具",hint:t.skill.command,icon:t.skill.icon,pick:()=>onTool(t.skill)});
        return items;
      }
    }
    if(include("chat")){
      const hits=conversations.filter(row=>match(row.search));
      for(const {thread} of hits.slice(0,tab==="chat"||terms.length?80:5))items.push({
        type:"对话",icon:"chat",title:anonymizeText(thread.title),hint:anonymizeText(projects.find(p=>p.id===thread.projectID)?.name??""),
        pick:()=>onThread(thread.id)
      });
    }
    if(include("projects")) for(const p of projects){
      if(!p.archivedAt&&match(normalizeTerm(anonymizeText(p.name))))items.push({
        type:"项目",icon:"folder",title:anonymizeText(p.name),hint:"项目空间",pick:()=>onProject(p.id)
      });
    }
    if(include("tools")){
      for(const t of personal?.tools??[]){
        if(match(normalizeTerm(t.title+" 自建工具 "+t.template)))items.push({
          type:"工具",icon:personal?.favorites.includes(t.id)?"star":"grid",title:t.title,hint:"自建工具",pick:()=>personal?.use(t)
        });
      }
      for(const {title,skill} of tools){
        if(match(normalizeTerm([title,skill.title,skill.command,skill.description,...(skill.aliases??[])].join(" "))))items.push({
          type:"工具",icon:skill.icon,title,hint:skill.command,extra:skill.description,pick:()=>onTool(skill)
        });
      }
    }
    if(project&&(include("tools")||tab==="library")&&
        match("文献工作台 论文 文献管理 文献库 联合阅读 数据对照 题录 bibtex ris")){
      items.push({type:"工具",icon:"library",title:"文献工作台",hint:"整理与对照",
        pick:()=>showReadingRoom({projectID,view:"library"})});
    }
    if(project&&include("library")&&terms.length&&match("原文摘录 项目摘录 摘录夹 文献摘录 批注")){
      items.push({type:"工具",icon:"bookmark",title:"项目摘录",hint:"查看原文与批注",
        pick:()=>showReadingRoom({projectID,clips:{}})});
    }
    if(include("library")&&(terms.length||tab==="library")){
      for(const r of records.filter(r=>project&&r.projectID===projectID&&typeof r.title==="string"&&
          match(normalizeTerm(anonymizeText(r.title)))).slice(0,tab==="library"&&terms.length?24:4)){
        items.push({type:"记录",icon:r.kind==="read"?"book":"grid",title:anonymizeText(r.title),
          hint:r.kind==="read"?"联合阅读":"数据对照",meta:"本项目 · "+r.data.coverage.length+" 篇 · "+new Date(r.updatedAt).toLocaleDateString("zh-CN"),
          pick:()=>{
            validateRecord(projectID,r,papers);
            showReadingRoom({projectID,view:r.kind,initial:r,ids:r.data.coverage.map(c=>c.ref.id)});
          }});
      }
      for(const p of quickLibrary(library,query,tab==="library"?100:24))items.push({
        type:"文献",icon:"document",title:p.title,hint:p.hint,meta:p.meta,pick:()=>onPaper(p.id)
      });
    }
    if(terms.length){
      const rank=(option:Option)=>{
        const name=normalizeTerm(option.title),hint=normalizeTerm(option.hint);
        if(name===normalized||hint===normalized||hint==="/"+normalized)return 3;
        if(name.startsWith(terms[0]))return 2;
        return match(name)?1:0;
      };
      items.sort((a,b)=>rank(b)-rank(a));
    }
    return items;
  },[personal,commands,tab,query,conversations,library,records,papers,project,projectID,projects,onTool,onThread,onProject,onPaper]);

  const active=Math.min(index,options.length-1);
  useEffect(()=>{
    ref.current?.querySelector('[aria-selected="true"][role="option"]')?.scrollIntoView({block:"nearest"});
  },[query,active,tab]);
  const choose=(item:Option)=>{
    try{item.pick();close();}
    catch{setIssue("来源论文已移除或标识已变化，请从文献工作台核对。");}
  };
  const openLibrary=()=>{
    showReadingRoom({projectID,view:"library",shelf:"all",query,related:!!query.trim()});
    close();
  };
  const change=(text:string)=>{setQuery(text);setIndex(0);setIssue("");};
  return <dialog className="quick-find" aria-label="搜索对话、文献、项目和工具" ref={ref}
    onCancel={event=>{event.preventDefault();close();}}
    onClick={event=>{if(event.target===event.currentTarget)close();}}
    onKeyDown={event=>{
      if(event.nativeEvent.isComposing||!options.length)return;
      if(event.key==="ArrowUp"||event.key==="ArrowDown"){
        event.preventDefault();
        setIndex((active+(event.key==="ArrowDown"?1:-1)+options.length)%options.length);
      }else if(event.key==="Enter"&&event.target===search.current){
        event.preventDefault();choose(options[active]);
      }
    }}>
    <div className="quick-find-panel">
      <div className="quick-find-search"><Icon name="search" size={19}/>
        <input ref={search} role="combobox" aria-autocomplete="list" aria-expanded="true"
          aria-controls="quick-find-items" aria-activedescendant={active>=0?"find-"+active:undefined}
          placeholder={tab==="library"?"题名、作者、标签、概念或 DOI":"搜索对话、文献、项目或工具，输入 > 查命令"} aria-label="快速搜索" value={query} maxLength={400}
          onChange={e=>change(e.currentTarget.value)}/>
        {query&&<button type="button" aria-label="清除搜索" onClick={()=>{change("");search.current?.focus();}}>
          <Icon name="close" size={15}/></button>}
        <button type="button" aria-label="关闭搜索" onClick={close}>取消</button>
      </div>
      <nav aria-label="搜索范围">{tabs.map(([id,text])=>
        <button key={id} type="button" aria-pressed={tab===id}
          onClick={()=>{setTab(id);setIndex(0);setIssue("");search.current?.focus();}}>{text}</button>)}
      </nav>
      {issue&&<p role="alert">{issue}</p>}
      <div role="listbox" id="quick-find-items" aria-label="查找结果">
        {options.map((item,i)=><button role="option" id={"find-"+i} key={item.type+i} type="button" tabIndex={-1}
          data-kind={item.type} aria-selected={i===active} title={item.extra??item.title}
          onMouseMove={()=>{if(i!==active)setIndex(i);}} onClick={()=>choose(item)}>
          <Icon name={item.icon} size={17}/><span>{item.title}{item.meta&&<em>{item.meta}</em>}</span>
          <small>{item.hint}</small>
        </button>)}
        {!options.length&&<p role="status">没有找到匹配项，试试换一个关键词。</p>}
      </div>
      <footer><span>{tab==="library"?"本地论文与当前项目的已存记录":"本地搜索"}</span>
        {tab==="library"&&project&&<button type="button" onClick={openLibrary}>
          在工作台中查看<Icon name="arrow-right" size={13}/></button>}</footer>
    </div>
  </dialog>;
}
