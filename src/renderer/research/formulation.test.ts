import {describe,it,expect,vi} from "vitest";
import {readComponents,amountBindings,changeRole,setComponentAmount,formatAxis} from "./formulation";
import {amendAmounts,extractAxes,localScreening,createBrief,validateBrief,organizeScreening,confirmScreening,checkedModelRows} from "./screening";
import {readTrialTable} from "./trialReadings";
import {runStudy} from "./runStudy";
import {studyRequest} from "./studyRoute";
import {analyzeReadings} from "./studyRounds";
import type {StudyRecord} from "./studyRoute";

const example="反应物：HMF\n催化剂：[Cu(MeCN)₄]OTf、MeObpy、ABNO、DMAP\n固定条件：MeCN（溶剂）、空气、温度 室温\n考察变量：待确认\n检测：待确认";
const plan:StudyRecord={kind:"study",goal:example,steps:[],pending:[],sources:[],notices:[]};
const brief=(text:string,count=4)=>({text,count,source:"input" as const,metric:"yieldPct" as const});
describe("coexisting materials and their individual quantities",()=>{
  it("keeps the entire catalyst system and assigns reviewable roles",()=>{
    expect(readComponents(example).map(c=>[c.name,c.role])).toEqual([["HMF","底物"],["[Cu(MeCN)₄]OTf","催化剂"],["MeObpy","配体"],["ABNO","助催化剂"],["DMAP","添加剂"]]);
    expect(extractAxes(example)).toEqual([]);
    expect(()=>validateBrief(brief(example))).toThrow(/浓度/);
    expect(extractAxes(example+"\n考察变量：温度 10-30 °C")).toHaveLength(1);
  });
  it("only treats explicit substitutions as categorical",()=>{
    for(const s of ["催化剂：A、B","反应物：A 和 B","配体：X、Y","固定条件：溶剂选 A、B"])expect(extractAxes(s),s).toEqual([]);
    for(const s of ["催化剂选 A、B","催化剂种类：A、B","催化剂：A 或 B","考察变量：催化剂选 A、B"])
      expect(extractAxes(s),s).toMatchObject([{kind:"levels",label:/种类/.test(s)?"催化剂种类":"催化剂",values:["A","B"]}]);
  });
  it("binds the right compound, unit and levels",()=>{
    const axes=extractAxes(example.replace("考察变量：待确认","考察变量：HMF 浓度 0.05–0.20 M，ABNO 用量 1–3 mol%，DMAP 当量 0.5、1、2 eq，[Cu(MeCN)4]OTf 浓度 1 到 5 mM（步长 1 mM）"));
    expect(axes.map(a=>a.label)).toEqual(["HMF 浓度 (M)","ABNO 负载量 (mol%)","DMAP 当量 (eq)","[Cu(MeCN)₄]OTf 浓度 (mM)"]);
    expect(axes[2]).toMatchObject({kind:"levels",numeric:true,values:["0.5","1","2"]});
    expect(axes[3]).toMatchObject({step:1});
    expect(extractAxes(example+"\n考察变量："+axes.map(formatAxis).join("，"))).toEqual(axes);
  });
  it.each(["ABNO 浓度 1 mM 至 4 mM","调节 ABNO 的初始浓度为 1–4 mmol/L","ABNO浓度1~4 μM","试剂 ABNO 1-4 mg/mL","ABNO 1 至 4 mol/L"])("parses %s",raw=>{
    expect(extractAxes(raw)).toMatchObject([{kind:"range",min:1,max:4,label:expect.stringMatching(/^ABNO 浓度/)}]);
  });
  it("parses independent numeric levels, including repeated units",()=>{
    expect(extractAxes("A 浓度 2 mM、4 mM、8 mM，B 浓度 0.2, 0.5, 1 M，C 1、2 当量")).toMatchObject([
      {label:"A 浓度 (mM)",values:["2","4","8"]},{label:"B 浓度 (M)",values:["0.2","0.5","1"]},{label:"C 当量 (eq)",values:["1","2"]}]);
  });
  it.each(["A浓度 10–20","B 浓度 1 mM 至 5 M","C 浓度 10–20 mol%","D 用量 -1–3 mmol","X 用量 0.3–0.1 mmol","ABNO 浓度 1–4 mM（步长 1 M）","A 1–2 eq，A 浓度 1–2 mM","固定条件：A 1 mM\n考察变量：A 1-2 mM"])("rejects ambiguous conditions %s",raw=>{
    expect(()=>extractAxes(raw)).toThrow();
  });
});

describe("component controls, preservation and downstream modeling",()=>{
  it("distinguishes catalyst systems from alternatives even when the model proposes identity changes",()=>{
    const r=createBrief({...plan,goal:"我想在室温下只考察各组分浓度"},{
      reactants:"HMF",catalyst:"[Cu(MeCN)₄]OTf、MeObpy、ABNO、DMAP",fixed:"室温，空气",
      variables:"催化剂选 [Cu(MeCN)₄]OTf、MeObpy、ABNO、DMAP，温度 20–40 °C",count:4,
    });
    expect(readComponents(r.text)).toHaveLength(5);
    expect(extractAxes(r.text)).toEqual([]);
    expect(()=>validateBrief(r)).toThrow(/组分/);
  });
  it("keeps named equivalents relative to their own substance, with no conversion to concentration",()=>{
    const text=example.replace("待确认","MeObpy 当量（相对 [Cu(MeCN)₄]OTf） 1、2 eq，DMAP 负载量（相对 HMF） 1-5 mol%");
    const axes=extractAxes(text);
    expect(axes).toHaveLength(2);
    expect(axes[0].label).toMatch(/MeObpy 当量.*Cu.*eq/);
    expect(axes[1].label).toContain("相对 HMF");
    expect(()=>extractAxes(text.replace("相对 HMF","相对 DMAP"))).toThrow(/参照/);
    expect(()=>extractAxes(text.replace("相对 HMF","相对 不存在"))).toThrow(/参照/);
    expect(()=>extractAxes(example.replace("待确认","浓度 1-4 mM"))).toThrow(/哪种/);
  });
  it("edits roles, ranges and fixed amounts in the authoritative text without losing other variables",()=>{
    let text=example;
    const find=(name:string)=>readComponents(text).find(c=>c.name===name)!;
    text=changeRole(text,find("DMAP"),"碱");
    text=setComponentAmount(text,find("DMAP"),"当量（相对 HMF） 2 eq");
    text=setComponentAmount(text,find("ABNO"),"负载量 1–3 mol%（步长 1 mol%）");
    text=setComponentAmount(text,find("HMF"),"浓度 10、20 mM");
    expect(find("DMAP").role).toBe("碱");
    expect(extractAxes(text)).toHaveLength(2);
    text=setComponentAmount(text,find("ABNO"),"浓度 5 mM");
    expect(extractAxes(text)).toMatchObject([{label:"HMF 浓度 (mM)"}]);
    text=setComponentAmount(text,find("ABNO"),"浓度 1–8 mM");
    text=setComponentAmount(text,find("HMF"),"");
    expect(extractAxes(text)).toMatchObject([{label:"ABNO 浓度 (mM)"}]);
    expect(amountBindings(text).get("DMAP")?.basis).toBe("HMF");
    expect(text).toContain("室温");
    expect(readComponents(text)).toHaveLength(5);
  });
  it("accepts per-component AI output and passes the confirmed roster to model matrix generation",async()=>{
    const recipe={reactants:"A",catalyst:"B",fixed:"室温",count:4,
      variables:"A 浓度 5-10 mM，B 负载量 1–2 mol%",components:[
        {name:"A",role:"底物" as const},{name:"B",role:"催化剂" as const},{name:"C",role:"反应试剂" as const,amount:"1 eq"},
        {name:"D",role:"配体" as const}
      ]};
    const draft=createBrief({...plan,goal:"比较四种组分的反应"},recipe);
    expect(readComponents(draft.text).map(c=>c.role)).toEqual(["底物","催化剂","反应试剂","配体"]);
    const generate=vi.fn(async(_s:string,_m:any)=>JSON.stringify({rows:[[5,1],[10,1],[5,2],[10,2]]}));
    const res=await confirmScreening({draft,plan,ai:{generate,cancel:vi.fn()},sourceID:"draft",signal:new AbortController().signal});
    expect(res.usedAI).toBe(true);
    expect(res.study.matrix?.columns).toEqual(["A 浓度 (mM)","B 负载量 (mol%)"]);
    expect(res.study.brief?.components?.find(c=>c.name==="C")).toMatchObject({role:"反应试剂",values:[1],variable:false});
    expect(JSON.parse(generate.mock.calls[0][1][0].content).components).toHaveLength(4);
  });
  it("does not accept invented quantities, categories or changed fixed conditions when organizing",async()=>{
    const draft=brief(example);
    const initial=await organizeScreening({draft,plan,ai:{cancel:vi.fn(),generate:vi.fn(async()=>JSON.stringify({
      reactants:"HMF",catalyst:"Cu",fixed:"温度 80°C",variables:"催化剂选 A、B，温度 10-80 °C",count:4
    }))},signal:new AbortController().signal});
    expect(initial.brief?.text).toContain("温度 室温");
    expect(initial.brief?.text).toContain("ABNO");
    expect(extractAxes(initial.brief!.text)).toEqual([]);
  });
  it("preserves names and discrete units through data feedback and next-round recommendations",()=>{
    const text=example.replace("待确认","HMF 浓度 10–30 mM（步长 5 mM），[Cu(MeCN)₄]OTf 浓度 0.5–4 mM，MeObpy 当量 1、2 eq，ABNO 负载量 1–5 mol%，DMAP 当量 1–2 eq");
    const axes=validateBrief(brief(text,8));
    expect(axes.length).toBe(5);
    const matrix=localScreening(axes,8);
    const first=matrix.rows[0];
    const row=[first.id,...first.settings,"35"];
    const headings=["样品编号",...matrix.columns,"产率"];
    expect(readTrialTable([headings,row],matrix)?.issues).toEqual([]);
    expect(readTrialTable([headings.map((h,i)=>i===2?h.replace("(mM)","(M)"):h),row],matrix)?.issues.length).toBeGreaterThan(0);
    expect(readTrialTable([headings,row.map((v,i)=>i===2?"123":v)],matrix)?.issues.length).toBeGreaterThan(0);
    const measurements=matrix.rows.map((r,i)=>({id:r.id,metrics:{yieldPct:i+25}}));
    const study={...plan,matrix,brief:{...brief(text,8),confirmedAt:1}};
    const {rounds}=analyzeReadings({id:"one",matrix,plan:study},{entries:measurements,issues:[]},"","人工",{recommend:3}).study;
    expect(rounds?.columns).toEqual(matrix.columns);
    expect(rounds?.strategy).toBe("model");
    expect(rounds?.samples.length).toBe(11);
    expect(rounds?.samples.every(r=>Number(r.settings[0])%5===0&&["1","2"].includes(r.settings[2]))).toBe(true);
    expect(()=>checkedModelRows([["A",2,1,3,1],[15,3,2,1,1]],axes,2)).toThrow();
  });
  it("understands role declarations in prose and uses the same name for different unit spellings",()=>{
    expect(readComponents("以 A 为底物，B 作为配体，C 作助催化剂").map(c=>c.role)).toEqual(["底物","配体","助催化剂"]);
    expect(extractAxes("A 浓度（mM）1–2，B 浓度 50–100 µM")).toMatchObject([{label:"A 浓度 (mM)"},{label:"B 浓度 (μM)"}]);
  });
});

describe("quantitative dialogue refinements",()=>{
  it("retains fixed ingredients and updates only the requested factors",async()=>{
    const prior={...plan,brief:brief(example)};
    const q="HMF 浓度 10-30 mM，ABNO 负载量 1-3 mol%，设置 6 组";
    const request=studyRequest(q,{messages:[{id:"draft",study:prior,state:"complete",role:"assistant"} as never]});
    expect(request).toMatchObject({kind:"study",retrieve:false});
    const {study}=await runStudy({request:request!,api:{} as never,papers:[],readOnly:false,projectId:"lab",signal:new AbortController().signal,progress:vi.fn()});
    expect(study.brief?.count).toBe(6);
    expect(study.brief?.text).toContain("温度 室温");
    expect(study.matrix).toBeUndefined();
    expect(validateBrief(study.brief!).map(x=>x.label)).toEqual(["HMF 浓度 (mM)","ABNO 负载量 (mol%)"]);
    const update=amendAmounts(study.brief!,"ABNO 负载量 1-5 mol%（步长 2 mol%）")!;
    expect(validateBrief(update)[1]).toMatchObject({min:1,max:5,step:2});
    expect(amendAmounts({...update,confirmedAt:1},q)).toBeUndefined();
  });
  it("leaves genuine alternatives available when numbers are part of names",()=>{
    expect(extractAxes("催化剂选 CuCl2、FeCl3")).toMatchObject([{kind:"levels",values:["CuCl2","FeCl3"]}]);
  });
});
