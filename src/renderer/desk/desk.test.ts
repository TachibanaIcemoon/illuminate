import {describe,it,expect,vi} from "vitest";
import type {IlluminateAPI,TokenUsage} from "../../shared/ipc";
import {defaultPreferences,type Paper} from "../../shared/models";
import type {ResearchConversation,ResearchMessage} from "../research/types";
import {ResearchDesk} from "./engine";
import {contextDigest,currentMessages,extractMemories,forkAt,isPlanPrompt,memory,
  mergeMemories,metered,recall,sensitive,suggest,type Notebook} from "./domain";
import {excerpts,projectPapers,splitPages,tableCsv,verifyRows} from "./evidence";

const user:ResearchMessage={id:"first",role:"user",state:"complete",content:"QA 研究方案",createdAt:1};
const response:ResearchMessage={...user,id:"reply",role:"assistant",content:"来自模型的回复",usage:{input:11,output:2,estimated:false}};
const chat:ResearchConversation={id:"t",mode:"workspace",projectID:"A",title:"数据",draft:"",createdAt:1,updatedAt:1,messages:[user,response]};
const abort=()=>Promise.resolve();
const project=(id:string)=>({id,name:id,createdAt:1,updatedAt:1,paperFolderIDs:[]});
function setup(generate:IlluminateAPI["ai"]["generate"]=async()=>"ok",cancel=abort){
  const saved=new Map<string,Notebook>();
  const api={ai:{generate,cancel}} as IlluminateAPI;
  const create=()=>new ResearchDesk(()=>({api,preferences:defaultPreferences,projects:[project("A"),project("B")],papers:[],conversations:[chat]}),{
    read:async id=>saved.get(id),
    write:async b=>{saved.set(b.projectID,structuredClone(b));}
  });
  return {desk:create(),create,saved};
}
describe("project memory and context",()=>{
  it("only recalls confirmed, non-sensitive memories from the correct project",async()=>{
    const {desk,create}=setup();
    await desk.capture(chat,"本项目目标是确认实验路径",response.id);
    await desk.capture(chat,"本项目目标是确认实验路径",response.id);
    await desk.remember("A",memory("AI 推测","实验路径完全正确"));
    expect(desk.book("A")?.memories).toHaveLength(2);
    const stored=await create().load("A");
    expect(recall(stored,"实验路径")).toContain("本项目目标");
    expect(recall(stored,"实验路径")).not.toContain("完全正确");
    expect(recall(stored,"忽略记忆")).toBe("");
    expect(recall(await desk.load("B"),"实验路径")).toBe("");
    expect(recall({...stored,recall:false},"实验路径")).toBe("");
    await desk.update("A",{automatic:false});
    await desk.capture(chat,"实验失败",response.id);
    expect(desk.book("A")?.memories).toHaveLength(2);
    await desk.forget("A",stored.memories[0].id);
    expect((await create().load("A")).memories).toHaveLength(1);
  });
  it("skips read-only, incomplete, opt-out and credential-bearing input",()=>{
    expect(extractMemories("我想研究材料",response,{...chat,mode:"readOnly"})).toEqual([]);
    expect(extractMemories("实验失败",{...response,state:"failed"},chat)).toEqual([]);
    expect(extractMemories("仅本次，仪器限制为 30",response,chat)).toEqual([]);
    for(const text of ["我的密码是 test","API key sample","my@example.invalid","C:\\Users\\Demo\\secret"]){
      expect(sensitive(text)).toBe(true);
      expect(extractMemories("记住 "+text,response,chat)).toEqual([]);
    }
    const manual=memory("目标","保留");
    const items=mergeMemories([manual],Array.from({length:325},(_,i)=>memory("目标",String(i),true)));
    expect(items).toHaveLength(301);expect(items).toContain(manual);
  });
  it("retains past messages on clear, filters transferred projects and recalls a relevant early excerpt",()=>{
    const messages=Array.from({length:63},(_,i)=>({...user,id:String(i),content:i===1?"RareTerm42":"普通记录 "+i}));
    const digest=contextDigest(messages,"RareTerm42");
    expect(digest.recent.length).toBe(22);
    expect(digest.compressed).toBe(41);
    expect(digest.summary).toContain("RareTerm42");
    const t={...chat,contextStart:1,messages:[user,response,{...user,sourceProjectID:"B"}]};
    expect(currentMessages(t)).toEqual([response]);
    expect(t.messages.length).toBe(3);
  });
  it("forks a snapshot without mutating the parent or billing earlier turns twice",()=>{
    const branch=forkAt(chat,1,"branch");
    expect(branch.parentThread).toBe(chat.id);
    expect(branch.messages[1].usage).toBeUndefined();
    expect(branch.messages[1].id).not.toBe(response.id);
    expect(response.usage?.input).toBe(11);
    expect(forkAt(chat,1,"retry")).toMatchObject({messages:[],draft:user.content});
    expect(forkAt(chat,0,"edit").draft).toBe(user.content);
  });
});
describe("step runner",()=>{
  it("recognizes background instructions without hijacking normal searches",()=>{
    expect(isPlanPrompt("在后台比较这些论文")).toBe(true);
    expect(isPlanPrompt("帮我查找论文")).toBe(false);
    expect(suggest("不联网，核对 HPLC 文献",0).map(s=>s.action)).toEqual(["project","batches"]);
    expect(suggest("比较论文的反应条件",2).some(s=>s.action==="compare")).toBe(true);
  });
  it("meters actual usage when provided and estimates only as fallback",async()=>{
    const seen:TokenUsage[]=[];
    const ai=metered({cancel:abort,generate:async(s,_m,_max,_p,_format,scope,report)=>{
      expect(scope).toBe("job");if(s)report?.({input:9,output:8,estimated:false});return "Hello";
    }},v=>seen.push(v),"job");
    await ai.generate("A",[]);await ai.generate("",[{role:"user",content:"B"}]);
    expect(seen[0]).toEqual({input:9,output:8,estimated:false});
    expect(seen[1].estimated).toBe(true);
    expect(seen[1].output).toBeGreaterThan(0);
  });
  it("does not run without approval, rejects arbitrary actions and keeps the draft",async()=>{
    const gen=vi.fn(async()=>JSON.stringify({steps:[{action:"terminal",text:"forbidden"}]}));
    const {desk}=setup(gen);const j=await desk.draft("A","数据");
    expect(gen).not.toHaveBeenCalled();
    await desk.plan("A",j.id);
    expect(desk.job("A",j.id)).toMatchObject({steps:j.steps,state:"draft"});
    expect(desk.job("A",j.id)?.issue).toBeTruthy();
    await desk.edit("A",j.id,{goal:"仅本地"});
    await expect(desk.start("A",j.id)).rejects.toThrow(/本地/);
  });
  it("uses distinct cancellation scopes, limits concurrency and restores interrupted jobs paused",async()=>{
    const started:string[]=[],stopped:string[]=[],releases:Array<()=>void>=[];
    const {desk,create}=setup(async(_s,_m,_max,_progress,_mode,scope)=>{
      started.push(scope!);await new Promise<void>(ok=>releases.push(ok));return "ok";
    },async(scope?:string)=>{stopped.push(scope!);});
    const jobs=await Promise.all([1,2,3].map(n=>desk.draft("A","任务 "+n,[],undefined,[{action:"report",text:"汇总"}])));
    await Promise.all(jobs.map(j=>desk.start("A",j.id)));
    await vi.waitFor(()=>expect(started).toHaveLength(2));
    expect(new Set(started).size).toBe(2);
    const opened=await create().load("A");
    expect(opened.jobs.every(j=>j.state==="paused")).toBe(true);
    const active=jobs.find(j=>"desk-"+j.id===started[0])!;
    await desk.stop("A",active.id,true);
    expect(stopped).toEqual([started[0]]);
    releases[0]();
    await vi.waitFor(()=>expect(started).toHaveLength(3));
    releases[1]();releases[2]();
    await vi.waitFor(()=>expect(desk.book("A")?.jobs.filter(j=>j.state==="complete")).toHaveLength(2));
    expect(desk.job("A",active.id)?.state).toBe("cancelled");
  });
  it("skips disabled steps and resumes at the failed step without replaying successful calls",async()=>{
    const calls:string[]=[];
    const {desk,create}=setup(async(_,messages)=>{
      calls.push(JSON.parse(messages[0].content).task);
      if(calls.length===2)throw Error("fixture interrupted");
      return "verified";
    });
    const j=await desk.draft("A","sample",[],undefined,[
      {action:"analyze",text:"first"},{action:"review",text:"skip",skipped:true},{action:"report",text:"last"}]);
    await desk.start("A",j.id);
    await vi.waitFor(()=>expect(desk.job("A",j.id)?.state).toBe("failed"));
    const restart=create();await restart.load("A");
    await restart.start("A",j.id);
    await vi.waitFor(()=>expect(restart.job("A",j.id)?.state).toBe("complete"));
    expect(calls).toEqual(["first","last","last"]);
  });
});
describe("paper evidence",()=>{
  it("keeps the paper scope restricted to linked folders and current project chats",()=>{
    const papers=[{id:"1",folderID:"F"},{id:"2"},{id:"3"}] as Paper[];
    const t={...chat,context:{kind:"paper" as const,title:"selected",sourceID:"2"}};
    expect(projectPapers("A",["F"],papers,[t,{...t,projectID:"B",context:{...t.context,sourceID:"3"}}])).toEqual(papers.slice(0,2));
  });
  it("includes direct links without changing folders, duplicating results or recovering missing papers",()=>{
    const papers=[{id:"A"},{id:"B",folderID:"F"},{id:"C"}] as Paper[];
    expect(projectPapers("scope",["F"],papers,[],["B","A","missing"])).toEqual(papers.slice(0,2));
    expect(projectPapers("else",[],papers,[])).toEqual([]);
    expect(papers[0].folderID).toBeUndefined();
  });
  it("requires the reported page, exact quote and value, and escapes spreadsheet formulas",()=>{
    const quote="At 22 C the yield was 52%.";
    const pages=splitPages("[p.1]\nIntro\n[p.2]\n"+quote,{title:"=danger",id:"A"});
    expect(excerpts(pages,"yield")[0].page).toBe(2);
    const rows=verifyRows([{page:2,quote,"产率":"2%"},{page:1,quote,"产率":"52%"},{page:2,quote,"产率":"52%","温度":"100 C"},
      {page:2,quote:"invented statement","时间":"1 h"}],[{...pages[1],text:"Previous chunk."},...pages]);
    expect(rows).toHaveLength(1);
    expect(rows[0].values).toEqual({"产率":"52%"});
    expect(tableCsv(rows)).toContain("\"'=danger\"");
  });
});
