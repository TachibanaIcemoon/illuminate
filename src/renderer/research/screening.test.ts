import { describe, expect, it, vi } from "vitest";
import type { HplcBatch } from "../../shared/hplc/types";
import type { IlluminateAPI } from "../../shared/ipc";
import { runStudy } from "./runStudy";
import { analyzeReadings, experimentMessages, feedbackIntent, readingFromHplc, trialDesign, type ActiveDesign } from "./studyRounds";
import { studyReport, studyRequest, type StudyRecord } from "./studyRoute";
import { approvesBrief, checkedModelRows, confirmScreening, createBrief, extractAxes, localScreening, organizeScreening, requestedCount, validateBrief } from "./screening";
import type { ResearchMessage } from "./types";
import { readTrialTable } from "./trialReadings";
import type { StudyAPI } from "./studySearch";

const goal="研究测试体系，目标产物是 X，温度 20–40 °C，时间 1–3 h，共 8 组";
const draft:StudyRecord={kind:"study",goal,steps:[],notices:[],pending:[],sources:[]};
const params=(text=goal)=>({...createBrief({...draft,goal:text}),text});
const signal=()=>new AbortController().signal;
const msg=(id:string,study:StudyRecord)=>({id,study,role:"assistant",state:"complete"} as ResearchMessage);
const design=():ActiveDesign=>{
  const brief={...params(),confirmedAt:1};
  const matrix=localScreening(validateBrief(brief),8);
  return {id:"approved",plan:{...draft,brief,matrix},matrix};
};
const ai=(answer:string)=>({generate:vi.fn(async()=>answer),cancel:vi.fn()}) as IlluminateAPI["ai"];

describe("guided experiments",()=>{
  it("recognizes explicit chat approval only, and keeps the active experiment through a literature detour",()=>{
    for(const v of ["确认条件","确认上述条件，生成首轮条件矩阵","就按这些条件生成矩阵！"])expect(approvesBrief(v)).toBe(true);
    for(const v of ["确认","不要确认条件","确认条件？","改成八组并确认条件","我怎么确认条件"])expect(approvesBrief(v)).toBe(false);
    const d=design();
    const history=[msg(d.id,d.plan),msg("other",{...draft,kind:"search"})];
    expect(trialDesign(history)).toBeUndefined();
    expect(trialDesign(experimentMessages(history))?.id).toBe(d.id);
    expect(trialDesign(experimentMessages([...history,msg("new",draft)]))).toBeUndefined();
  });
  it("keeps the user's bounds and requires separate approval after organizing natural language", async()=>{
    const condition={...params("反应物为 A，温度 20–40 °C。分六组。"),count:6};
    const api=ai(JSON.stringify({reactants:"A",catalyst:"B",fixed:"固定光源",variables:"温度 10–60 °C",count:10}));
    const r=await organizeScreening({draft:condition,plan:draft,ai:api,signal:signal()});
    expect(r.matrix).toBeUndefined();
    expect(r.brief?.count).toBe(6);
    expect(r.brief?.confirmedAt).toBeUndefined();
    expect(extractAxes(r.brief!.text)).toEqual([{label:"温度 (°C)",kind:"range",min:20,max:40}]);
    expect(condition.text).toContain("分六组");
    await expect(organizeScreening({draft:condition,plan:draft,ai:ai("{broken"),signal:signal()})).rejects.toThrow(/保留/);
    await expect(organizeScreening({draft:condition,plan:{...draft,localOnly:true},ai:api,signal:signal()})).rejects.toThrow();
    expect(api.generate).toHaveBeenCalledTimes(1);
  });
  it("respects step sizes, named categories and user group counts",()=>{
    const text="反应温度 25–45 °C，步长 5 °C，时间 1–3 h（步长 0.5 h），溶剂选择 A、B，共 6 组";
    const axes=extractAxes(text);
    expect(axes[0]).toMatchObject({kind:"range",min:25,max:45,step:5});
    expect(axes[1]).toMatchObject({kind:"range",min:1,max:3,step:0.5});
    expect(axes[2]).toMatchObject({kind:"levels",values:["A","B"]});
    expect(()=>checkedModelRows([[26,1,"A"],[45,3,"B"]],axes,2)).toThrow();
    expect(()=>extractAxes("温度 20-40度，步长 3℃")).toThrow();
    expect(()=>extractAxes("温度 20-40度，步长 2 h")).toThrow();
    expect(()=>extractAxes("反应温度 40-20°C，时间 2-4h")).toThrow();
    expect(()=>validateBrief(params("时间 1–2 h，步长 0.5 h，共 6 组"))).toThrow();
    const matrix=localScreening(axes,6);
    const plan={...draft,brief:{...params(text),confirmedAt:1},matrix};
    const d={id:"test",plan,matrix};
    const data=matrix.rows.map((r,i)=>({id:r.id,metrics:{yieldPct:10+i*4}}));
    const rounds=analyzeReadings(d,{entries:data,issues:[]},"","测量",{recommend:4}).study.rounds!;
    expect(rounds.strategy).toBe("model");
    expect(rounds.samples).toHaveLength(10);
    expect(rounds.samples.every(r=>Number(r.settings[0])%5===0 && Number(r.settings[1])%0.5===0 &&
      ["A","B"].includes(r.settings[2]))).toBe(true);
    expect(requestedCount("总共九组，每一组进行独立重复")).toBe(9);
    expect(requestedCount("第一组和第二组")).toBeUndefined();
  });

  it("requires explicit sample mapping and rechecks HPLC revision and identity at commit",()=>{
    const d=design();
    const batch={id:"batch",name:"series",revision:4,reports:[],importWarnings:[],
      analysis:{warnings:[],results:[{id:"entry",fileID:"f1",sample:"S-4",path:"file.csv",measurements:[
        {state:"matched",role:"product",compound:"X",yieldPct:65}]}]}} as unknown as HplcBatch;
    const mapping={revision:4,product:"X",pairs:[{run:"R1-02",row:"entry"}]};
    expect(readingFromHplc(batch,d,"")).toBeUndefined();
    const result=readingFromHplc(batch,d,"",mapping)!.study.rounds!;
    expect(result.observed[0]).toMatchObject({id:"R1-02",metrics:{yieldPct:65}});
    expect(result.linked?.[0]).toMatchObject({sample:"S-4",file:"file.csv",run:"R1-02"});
    expect(()=>readingFromHplc({...batch,revision:5},d,"",mapping)).toThrow(/已更新/);
    expect(()=>readingFromHplc(batch,d,"",{...mapping,pairs:[...mapping.pairs,{run:"R1-01",row:"entry"}]})).toThrow(/重复/);
    expect(()=>readingFromHplc(batch,{...d,rounds:result},"",{...mapping,pairs:[{run:"R1-06",row:"entry"}]})).toThrow(/重复/);
    batch.analysis.results[0].excluded=true;
    expect(()=>readingFromHplc(batch,d,"",mapping)).toThrow(/核对/);
  });
  it("retrieves and ranks before drafting, with no matrix until explicit confirmation", async()=>{
    const events:string[]=[];
    const request=studyRequest("我想探究 QA 反应，目标产物是 X",{messages:[]},"design")!;
    expect(request.retrieve).toBe(true);
    const recipe={reactants:"QA",catalyst:"测试催化剂",fixed:"其余固定",target:"X",variables:"温度 20–40 °C，时间 1–3 h",count:6};
    const api={research:{search:async()=>{events.push("search");return [{title:"QA reaction",abstract:"QA reaction conditions",year:2025}];}},
      ai:{generate:async(system:string)=>{if(system.includes("研究助理"))events.push("draft");return JSON.stringify({
        summary:"条件待验证",pending:[],steps:[],findings:[],recipe});}}} as unknown as StudyAPI;
    const res=await runStudy({request:{...request,query:"QA reaction"},api,projectId:"P",papers:[],signal:signal(),
      progress:vi.fn(),readOnly:true,onEvidence:async record=>{events.push("evidence");expect(record.matrix).toBeUndefined();}});
    expect(events).toEqual(["search","evidence","draft"]);
    expect(res.study.matrix).toBeUndefined();
    expect(res.study.brief?.text).toContain("测试催化剂");
    expect(res.study.brief?.count).toBe(6);
    expect(trialDesign([msg("draft",res.study)])).toBeUndefined();
    expect(studyRequest("只检索 QA 相关文献，不设计实验",{messages:[]})?.kind).toBe("search");
  });
  it("uses the edited text for the matrix and rejects out-of-range AI responses",async()=>{
    const input={...params("目标产物：Y，温度 30 到 45 °C，时间 2 至 4 h"),count:3};
    const good=await confirmScreening({draft:input,plan:draft,sourceID:"d",signal:signal(),
      ai:ai(JSON.stringify({rows:[[30,2],[45,4],[35,3]]}))});
    expect(good.usedAI).toBe(true);
    expect(good.study.brief?.target).toBe("Y");
    expect(good.study.matrix?.rows.map(r=>r.settings)).toEqual([["30","2"],["45","4"],["35","3"]]);
    const bad=await confirmScreening({draft:input,plan:draft,sourceID:"d",signal:signal(),
      ai:ai(JSON.stringify({rows:[[20,2],[45,4],[35,3]]}))});
    expect(bad.usedAI).toBe(false);
    expect(bad.study.matrix?.rows).toHaveLength(3);
    expect(bad.study.matrix?.rows.every(r=>+r.settings[0]>=30 && +r.settings[0]<=45)).toBe(true);
    expect(bad.study.notices.join("")).toMatch(/本地试验设计/);
  });
  it("keeps explicit categories and concentration units, covers levels, rejects duplicates",()=>{
    const text="温度 10-40 °C，催化剂选 A、B，溶剂选 D、E，浓度 1–4 mM，首轮十二组";
    expect(requestedCount(text)).toBe(12);
    const draft=params(text);
    const axes=validateBrief(draft);
    expect(axes.map(a=>a.label)).toEqual(["温度 (°C)","催化剂","溶剂","浓度 (mM)"]);
    const matrix=localScreening(axes,draft.count);
    expect(matrix.rows.length).toBe(12);
    expect(new Set(matrix.rows.map(r=>r.settings.join("|"))).size).toBe(12);
    expect(new Set(matrix.rows.map(r=>r.settings[1]))).toEqual(new Set(["A","B"]));
    expect(()=>checkedModelRows([[20,"Z","E",2],[21,"B","D",3]],axes,2)).toThrow();
    expect(()=>checkedModelRows([[20],[20]],[axes[0]],2)).toThrow();
    expect(()=>validateBrief({...draft,count:0})).toThrow();
    expect(()=>validateBrief({...draft,text:"不含变量"})).toThrow();
    expect(()=>validateBrief({...draft,text:"催化剂选 A、B"})).toThrow();
    expect(()=>extractAxes("时间 1-5 h，时间 1-6 h")).toThrow();
    const first=matrix.rows[0];
    expect(readTrialTable([["样品编号",...matrix.columns,"产率"],[first.id,...first.settings,"56"]],matrix)?.issues).toEqual([]);
  });
  it("pauses after measured feedback and cycles twice before reporting only measured results",()=>{
    const d=design();
    const data=d.matrix.rows.map((r,i)=>({id:r.id,metrics:{yieldPct:12+i}}));
    const one=analyzeReadings(d,{entries:data,issues:[]},"","测量").study;
    expect(one.rounds).toMatchObject({round:1,best:"R1-08",strategy:"review"});
    expect(one.rounds?.samples).toHaveLength(8);
    const next=analyzeReadings({...d,rounds:one.rounds},{entries:[],issues:[]},"","测量",{recommend:3}).study;
    expect(next.rounds).toMatchObject({round:2,strategy:"model",modelSize:8});
    expect(next.rounds?.proposed).toEqual(["R2-01","R2-02","R2-03"]);
    const threads=[msg(d.id,d.plan),msg("s1",one),msg("s2",next)];
    d.plan.sources=[{title:"Matched paper",via:"crossref",doi:"10.9999/matched"}];
    const report=studyReport({messages:[...threads,msg("other",{...draft,kind:"search",sources:[{title:"Unrelated",via:"other"}]})]},
      {...threads[2],content:"已得到新候选。"});
    expect(report).toContain("10.9999/matched");
    expect(report).toContain("已确认条件");
    expect(report).toContain("第 2 轮 · 高斯过程");
    expect(report).not.toContain("Unrelated");
    expect(studyReport({messages:threads},{...threads[1],content:"第一阶段"})).not.toContain("R2-01");
    const partial=feedbackIntent("R2-01 产率 73%，R2-02 产率 70%",threads,"s3")!;
    const half=analyzeReadings(partial.design,partial.input,"","反馈").study;
    expect(half.rounds?.strategy).toBe("waiting");
    expect(half.pending.join("")).toContain("R2-03");
    const more=analyzeReadings({...d,rounds:half.rounds},{entries:[{id:"R2-03",metrics:{yieldPct:80}}],issues:[]},"","反馈").study;
    const another=analyzeReadings({...d,rounds:more.rounds},{entries:[],issues:[]},"","反馈",{recommend:2}).study;
    expect(another.rounds?.modelSize).toBe(11);
    expect(new Set(another.rounds?.samples.map(s=>s.settings.join("/"))).size).toBe(13);
    const end=analyzeReadings({...d,rounds:another.rounds},{entries:[],issues:[]},"","反馈",{final:true}).study;
    expect(end.rounds?.best).toBe("R2-03");
    expect(end.rounds?.conclusion).toBe(true);
    expect(end.rounds?.observed).toHaveLength(11);
    expect(end.steps.join("")).toMatch(/未纳入/);
  });
  it("accepts an explicitly matched partial HPLC batch, never a raw area or duplicate",()=>{
    const d=design();
    const batch=(labels:string[],raw=false)=>({name:"QA",reports:[],importWarnings:[],
      analysis:{warnings:[],results:labels.map((sample,i)=>({id:"row"+i,sample,excluded:false,totalPeakArea:1000,measurements:raw?[]:[
        {compound:"X",role:"product",state:"matched",yieldPct:30+i}],conversionPct:70}))}} as unknown as HplcBatch);
    expect(readingFromHplc(batch(["R1-03","R1-01"]),d,"")?.study.rounds?.observed).toEqual([
      {id:"R1-01",metrics:{yieldPct:31,conversionPct:70}},
      {id:"R1-03",metrics:{yieldPct:30,conversionPct:70}},
    ]);
    expect(readingFromHplc(batch(["R1-01"],true),d,"")).toBeUndefined();
    expect(readingFromHplc(batch(["R1-03","R1-03"]),d,"")).toBeUndefined();
    expect(readingFromHplc(batch(["R3-04"]),d,"")).toBeUndefined();
  });
});
