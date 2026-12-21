import {describe,it,expect} from "vitest";
import {forkAt} from "../desk/domain";
import {createReadingDrafts} from "./trialReadings";
import type {ResearchConversation,ResearchMessage} from "./types";
import type {StudyRecord} from "./studyRoute";
import {trialDesign,type StudyRounds} from "./studyRounds";
import {currentExperiment,nextAction,projectTopics,resolveStudy,studyTrail,threadTopics} from "./studyProgress";

const seed:StudyRecord={kind:"study",goal:"Qx 系列筛选",steps:[],sources:[],pending:[],notices:[]};
const brief={text:"温度 20–40 °C",count:2,metric:"yieldPct" as const,source:"input" as const};
const matrix={columns:["温度 (°C)"],rows:[{id:"R1-01",settings:["20"]},{id:"R1-02",settings:["40"]}]};
const series:StudyRounds={planID:"plan",columns:matrix.columns,samples:matrix.rows,observed:[{id:"R1-01",metrics:{yieldPct:0}}],
  objectives:["yieldPct"],round:1,source:"手动记录",strategy:"waiting",best:"R1-01"};
const assistant=(id:string,study:StudyRecord,createdAt=10):ResearchMessage=>({id,study,role:"assistant",content:id,state:"complete",createdAt});
const review=(id:string,patch:Partial<StudyRounds>={})=>assistant(id,{...seed,kind:"review",rounds:{...series,...patch}},13);
const thread:ResearchConversation={id:"t",title:"方案",mode:"workspace",createdAt:1,updatedAt:15,projectID:"A",draft:"我还没发送的草稿",
  messages:[assistant("draft",{...seed,brief}),assistant("plan",{...seed,matrix,brief:{...brief,sourceID:"draft",confirmedAt:11}},12),review("first")]};
describe("study trail",()=>{
  it("keeps zero readings and counts cumulative snapshots once after reload",()=>{
    const observed=[...series.observed,{id:"R1-02",metrics:{yieldPct:41}}];
    const samples=[...matrix.rows,{id:"R2-01",settings:["30"]}];
    const record={...thread,messages:[...thread.messages,review("updated",{observed}),review("pick",{observed,samples,round:2,strategy:"explore",proposed:["R2-01"]}),
      review("result",{observed:[...observed,{id:"R2-01",metrics:{yieldPct:48}}],round:2,samples}),
      review("end",{observed:[...observed,{id:"R2-01",metrics:{yieldPct:48}}],round:2,samples,conclusion:true})]};
    const topics=projectTopics([structuredClone(record)],"A");
    expect(topics).toHaveLength(1);
    expect(topics[0].measured).toHaveLength(3);
    expect(topics[0].pending).toEqual([]);
    expect(topics[0].timeline.map(e=>e.kind)).toEqual(["草案","条件确认","生成矩阵","回填","回填","优化","回填","汇总"]);
    expect(nextAction(topics[0])).toContain("阶段报告");
    expect(resolveStudy([record],topics[0].pointer).thread.draft).toBe(thread.draft);
  });
  it("does not combine plans even when their topic titles and sample numbers coincide",()=>{
    const other=assistant("other",{...seed,matrix,brief:{...brief,confirmedAt:18}},18);
    const otherResult=review("new",{planID:"other",observed:[{id:"R1-01",metrics:{yieldPct:88}}]});
    const t={...thread,messages:[...thread.messages,other,otherResult,assistant("search",{...seed,kind:"search"})]};
    const topics=threadTopics(t);
    expect(topics).toHaveLength(2);
    expect(topics.map(x=>x.measured[0].metrics.yieldPct)).toEqual([0,88]);
    expect(studyTrail(t.messages,"other").map(m=>m.id)).toEqual(["other","new"]);
    expect(currentExperiment(t,topics[0].pointer).at(-1)?.id).toBe("first");
    expect(threadTopics({...t,contextStart:3})[0].historical).toBe(true);
  });
  it("avoids inherited copies, remaps linked draft and lets branches diverge",()=>{
    const branch=forkAt(thread,2,"branch");
    expect(branch.messages[1].study?.brief?.sourceID).toBe(branch.messages[0].id);
    expect(projectTopics([thread,branch],"A")).toHaveLength(1);
    const old=structuredClone(branch);for(const m of old.messages)delete m.copiedFrom;
    expect(projectTopics([thread,old],"A")).toHaveLength(1);
    branch.messages.push(review("branch-result",{planID:branch.messages[1].id,observed:[{id:"R1-01",metrics:{yieldPct:12}}]}));
    expect(projectTopics([thread,branch],"A").map(t=>t.measured.length)).toEqual([1,1]);
    expect(threadTopics(thread)[0].measured[0].metrics.yieldPct).toBe(0);
  });
  it("keeps source links inside a copied experiment instead of redirecting to the parent",()=>{
    const ref=threadTopics(thread)[0].pointer;
    const fork=forkAt({...thread,messages:[...thread.messages,{...thread.messages[2],id:"q",study:undefined,
      studyQuery:{projectID:"A",question:{progress:true,missing:false,why:false,next:false,failure:false,best:false,compare:false,project:true},targets:[ref]}}]},3,"branch");
    const pointer=fork.messages[3].studyQuery!.targets[0];
    expect(pointer.threadID).toBe(fork.id);
    expect(pointer.planID).toBe(fork.messages[1].id);
    expect(resolveStudy([fork],pointer).topic.measured[0].metrics.yieldPct).toBe(0);
  });
  it("invalidates archived and transferred pointers and excludes the original project's measurements",()=>{
    const ref=threadTopics(thread)[0].pointer;
    const moved={...thread,projectID:"B",messages:thread.messages.map(m=>({...m,sourceProjectID:"A"}))};
    expect(projectTopics([moved],"B")).toHaveLength(0);
    expect(()=>resolveStudy([moved],ref)).toThrow(/移至/);
    expect(()=>resolveStudy([{...thread,archivedAt:100}],ref)).toThrow(/不可用/);
    expect(()=>resolveStudy([thread],{...ref,messageID:"missing"})).toThrow(/失效/);
    expect(projectTopics([{...thread,projectID:"B"}],"A")).toEqual([]);
  });
  it("reports legacy results with no matching plan, never assigning them to the previous study",()=>{
    const t={...thread,messages:[...thread.messages,review("lost",{planID:"not-present"})]};
    const [original,orphan]=threadTopics(t);
    expect(original.pointer.messageID).toBe("first");
    expect(orphan.unresolved.join()).toMatch(/未找到/);
    expect(orphan.measured).toHaveLength(0);
    expect(trialDesign(t.messages)).toBeUndefined();
    expect(threadTopics({...thread,messages:[assistant("search",{...seed,kind:"search"})]})).toEqual([]);
  });
  it("displays corrections as events without double counting",()=>{
    const t={...thread,messages:[...thread.messages,review("edit",{observed:[{id:"R1-01",metrics:{yieldPct:25}}]})]};
    const [topic]=threadTopics(t);
    expect(topic.timeline.at(-1)?.kind).toBe("更正");
    expect(topic.measured.map(o=>o.metrics.yieldPct)).toEqual([25]);
    expect(topic.pending.map(o=>o.id)).toEqual(["R1-02"]);
  });
  it("keeps independent unsent fields for multiple experiments in the same conversation",()=>{
    const drafts=createReadingDrafts();
    drafts.edit("chat","first","R1-01yieldPct","0");
    drafts.edit("chat","other","R1-01yieldPct","30");
    drafts.edit("chat","other","R1-02yieldPct","71");
    drafts.advance("chat","other","next",[{id:"R1-02",metrics:{yieldPct:0}}]);
    expect(drafts.get("chat","next")).toEqual({"R1-01yieldPct":"30"});
    drafts.clear("chat","next");
    expect(drafts.get("chat","first")?.["R1-01yieldPct"]).toBe("0");
    expect(drafts.get("chat","other")).toBeUndefined();
  });
});
