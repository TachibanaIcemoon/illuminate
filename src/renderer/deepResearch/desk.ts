import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper } from "../../shared/models";
import { waitForOperation } from "../ai/operation";
import { readPages, excerpts } from "../desk/evidence";
import { checkChatSkill } from "../desk/chatPermissions";
import { deleteDocument,listDocuments,saveDocument } from "../workbench/persistence";
import { conduct,problemText,type ResearchIO } from "./engine";
import { deepNamespace, startRecord,type ProjectResearch,type Depth,type Scope } from "./record";

type Environment={
  api?:IlluminateAPI;
  papers:(projectID:string)=>readonly Paper[];
  allowed:(projectID:string)=>boolean;
  controls:(projectID:string)=>Promise<Parameters<typeof checkChatSkill>[0]>;
};
type Store={
  list:(id:string)=>Promise<ProjectResearch[]>;
  write:(r:ProjectResearch)=>Promise<void>;
  remove:(id:string,key:string)=>Promise<void>;
};
const database:Store={
  list:id=>listDocuments(deepNamespace,id),
  write:r=>saveDocument(deepNamespace,r.projectID,r),
  remove:(id,key)=>deleteDocument(deepNamespace,id,key),
};
export type Draft={topic:string;depth:Depth;scope:Scope;paperIDs:string[]};
const fresh=():Draft=>({topic:"",depth:2,scope:"mixed",paperIDs:[]});
type State={history:ProjectResearch[];current?:string;draft:Draft;loaded:boolean;issue?:string;stopping?:boolean};
const blank:State={history:[],draft:fresh(),loaded:false};

// The owner lives above the page. Navigating, changing project or closing a tab
// never redirects results into the newly selected workspace.
export class DeepDesk {
  private states=new Map<string,State>();
  private loads=new Map<string,Promise<void>>();
  private active=new Map<string,AbortController>();
  private listeners=new Set<()=>void>();
  constructor(private env:()=>Environment,private store=database){}
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  read=(id:string)=>this.states.get(id)??blank;
  private update(id:string,change:Partial<State>){
    this.states.set(id,{...this.read(id),...change});
    for(const f of this.listeners)f();
  }
  async load(id:string){
    if(this.read(id).loaded)return;
    if(this.loads.has(id))return this.loads.get(id);
    const job=this.store.list(id).then(history=>{
      const rows=history.map(r=>r.status==="running"?{...r,status:"paused" as const,error:"上次调研意外中断，已保留完成的步骤。"}:r);
      this.update(id,{loaded:true,history:rows,current:rows[0]?.id});
    }).catch(()=>this.update(id,{issue:"调研记录读取失败，请重试。"})).finally(()=>this.loads.delete(id));
    this.loads.set(id,job);
    return job;
  }
  async check(id:string){
    if(!this.env().allowed(id))throw Error("项目已归档或不可用。");
    const prefs=await this.env().controls(id);
    checkChatSkill(prefs,"deepresearch");
    checkChatSkill(prefs,"literature");
  }
  async open(id:string,topic:string){
    await this.check(id);
    await this.load(id);
    if(!this.read(id).loaded)throw Error("无法载入历史记录。");
    this.update(id,{current:undefined,draft:{...fresh(),topic},issue:undefined});
  }
  edit(id:string,patch:Partial<Draft>){this.update(id,{draft:{...this.read(id).draft,...patch},issue:undefined});}
  select(id:string,key?:string){this.update(id,{current:key,issue:undefined});}
  async remove(id:string,key:string){
    const state=this.read(id);
    if(this.active.has(id)||!state.history.some(r=>r.id===key))return;
    await this.store.remove(id,key);
    const latest=this.read(id);
    this.update(id,{history:latest.history.filter(r=>r.id!==key),current:latest.current===key?undefined:latest.current});
  }
  stop(id:string){
    const active=this.active.get(id);
    if(active){this.update(id,{stopping:true});active.abort();}
  }
  stopUnavailable(){
    for(const id of this.active.keys())if(!this.env().allowed(id))this.stop(id);
  }
  async run(id:string,resume?:string){
    if(this.active.has(id))return;
    const controller=new AbortController(),signal=controller.signal;
    this.active.set(id,controller);
    let last:ProjectResearch|undefined;
    const save=async(record:ProjectResearch)=>{
      try{await this.store.write(record);}
      catch{throw Error("无法保存调研进度，请检查本地存储空间。");}
      last=record;
      this.update(id,{history:[record,...this.read(id).history.filter(x=>x.id!==record.id)]});
    };
    try{
      await this.load(id);
      await this.check(id);
      const {history,draft,loaded}=this.read(id);
      if(!loaded)return;
      const api=this.env().api;
      if(!api?.ai||!api.literature?.deepLookup)throw Error("请在当前版本的桌面应用中使用深度调研。");
      const literature=api.literature;
      const prior=resume?history.find(r=>r.id===resume):undefined;
      if(resume&&(!prior||prior.status==="complete"))return;
      const record=prior?{...prior,status:"running" as const,error:undefined,updatedAt:Date.now()}:
        startRecord(id,draft.topic,draft.depth,draft.scope,draft.paperIDs);
      signal.throwIfAborted();
      await save(record);
      this.update(id,{current:record.id,draft:resume?draft:fresh(),issue:undefined});
      const monitor=async<T>(work:()=>Promise<T>,cancel:()=>Promise<void>)=>{
        signal.throwIfAborted();
        if(!this.env().allowed(id))throw Error("项目已不可用。");
        const abort=()=>void cancel().catch(()=>undefined);
        signal.addEventListener("abort",abort,{once:true});
        try{return await waitForOperation(work(),signal);}
        finally{signal.removeEventListener("abort",abort);}
      };
      const io:ResearchIO={
        save,
        model:(system,input)=>{
          const scope="desk-"+crypto.randomUUID();
          return monitor(()=>api.ai.generate(system,[{role:"user",content:input}],3200,undefined,"json",scope),
            ()=>api.ai.cancel(scope));
        },
        lookup:request=>monitor(()=>literature.deepLookup(request),()=>literature.cancelSearch(request.requestId)),
        local:async(ids,terms)=>{
          const rows:Awaited<ReturnType<ResearchIO["local"]>>=[];
          for(const key of ids){
            signal.throwIfAborted();
            const paper=this.env().papers(id).find(p=>p.id===key);
            if(!paper)continue;
            try{
              const {pages}=await readPages(paper,api,signal);
              for(const hit of excerpts(pages,terms,2)){
                rows.push({title:paper.title,doi:paper.doi,year:paper.year,kind:"local",origin:"项目论文",
                  paperID:key,page:hit.page,text:hit.text});
              }
            }catch{signal.throwIfAborted();}
          }
          return rows;
        },
      };
      await conduct(record,io,controller);
    }catch(error){
      const message=problemText(error);
      if(last&&last.status!=="complete"){
        try{await save({...last,status:signal.aborted?"paused":"failed",updatedAt:Date.now(),error:signal.aborted?undefined:message});}
        catch{
          this.update(id,{issue:"无法保存进度，请检查本地存储。",history:this.read(id).history.map(r=>
            r.id===last?.id?{...r,status:"failed",error:message}:r)});
        }
      }else if(!signal.aborted){
        this.update(id,{issue:error instanceof Error?error.message:message});
      }
    }finally{
      this.active.delete(id);
      this.update(id,{stopping:false});
    }
  }
}
