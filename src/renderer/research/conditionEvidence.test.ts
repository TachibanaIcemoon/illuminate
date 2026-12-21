import {it,expect,describe,vi} from "vitest";
import type {Paper} from "../../shared/models";
import type {EvidenceRow} from "../desk/domain";
import {verifyRows} from "../desk/evidence";
import {adoptConditions,checkReferences,optionsFor,conditionLabel,referenceValues,type ConditionChoice} from "./conditionEvidence";
import {confirmScreening,type ScreeningBrief} from "./screening";

const papers=[{id:"a",title:"甲",pageCount:3,doi:"10.9999/qa-a"},{id:"b",title:"乙",pageCount:5}] as Paper[];
const brief:ScreeningBrief={text:"温度 20–40 °C，时间 1–3 h，共 4 组",count:4,metric:"yieldPct",source:"model"};
const records:EvidenceRow[]=[
  {paper:"a",page:3,title:"甲",quote:"Measured at 30 C for 2 h. Yield 92%.",values:{"温度":"30 C","时间":"2 h","产率":"92%"}},
  {paper:"b",page:5,title:"乙",quote:"Measured at 25 C for 2 h.",values:{"温度":"25 C","时间":"2 h"}},
];
const selected:ConditionChoice[]=[{field:"温度",value:"31 C",row:0},{field:"时间",value:"2 h",row:1}];

describe("verified adoption of evidence",()=>{
  it("only offers verified fields and preserves DOI and real page from the source",()=>{
    const text=records[0].quote;
    expect(verifyRows([{page:3,quote:text,"温度":"30 C","时间":"7 h","产率":"2%"}],
      [{paper:"a",page:3,text,doi:papers[0].doi,title:"甲"}])).toEqual([{paper:"a",page:3,quote:text,title:"甲",doi:papers[0].doi,values:{"温度":"30 C"}}]);
    expect(optionsFor(records,"温度").conflict).toBe(true);
    expect(optionsFor(records,"时间").conflict).toBe(false);
  });
  it("never drops signs, decimal points or compound suffixes when checking literal fields",()=>{
    const quote="Measured at −35 C for 1.5 h using NaCl, yield 0.8%.";
    const pages=[{page:3,title:"合成",paper:"qa",text:quote}];
    expect(verifyRows([{page:3,quote,"温度":"35 C","时间":"5 h","溶剂":"Na","产率":"8%"}],pages)).toEqual([]);
    expect(verifyRows([{page:3,quote,"温度":"−35 C","时间":"1.5 h","产率":"0.8%"}],pages)).toHaveLength(1);
  });
  it("stores the original, user choice and location separately and never copies paper yield",()=>{
    const next=adoptConditions(brief,records,selected,papers,12);
    expect(next.references?.[0]).toMatchObject({original:"30 C",value:"31 C",page:3,paper:"a",doi:papers[0].doi,reviewedAt:12});
    expect(next.references?.map(conditionLabel)).toEqual(["人工调整","文献原值"]);
    expect(next.references?.map(c=>c.field)).toEqual(["温度","时间"]);
    expect(brief.references).toBeUndefined();
    expect(next.confirmedAt).toBeUndefined();
    expect(next.text).toBe(brief.text);
    expect(referenceValues(next)).toEqual([{field:"温度",value:"31 C"},{field:"时间",value:"2 h"}]);
    expect(JSON.stringify(referenceValues(next))).not.toContain("92%");
  });
  it("rejects invalid pages, unlinked papers, repeated fields, mutated rows and already confirmed designs",()=>{
    expect(()=>adoptConditions(brief,records,selected,[papers[0]],1)).toThrow(/失效/);
    expect(()=>adoptConditions(brief,[{...records[0],page:7}],selected,papers,1)).toThrow(/页码/);
    expect(()=>adoptConditions(brief,records,[...selected,selected[1]],papers,1)).toThrow(/一个来源/);
    expect(()=>adoptConditions(brief,[{...records[0],quote:"edited"}],selected,papers,1)).toThrow(/原句/);
    expect(()=>adoptConditions({...brief,confirmedAt:32},records,selected,papers,1)).toThrow(/确认/);
    const pending=adoptConditions(brief,records,selected,papers,12);
    expect(()=>checkReferences(pending,[papers[1]])).toThrow(/解除关联/);
  });
  it("keeps the user-approved sampling axes unchanged and sends only approved reference values to matrix generation",async()=>{
    const draft=adoptConditions(brief,records,selected,papers,12);
    const generate=vi.fn(async (_system:string,_messages:{content:string}[])=>JSON.stringify({rows:[[20,1],[40,1],[20,3],[40,3]]}));
    const {study}=await confirmScreening({draft,sourceID:"a",plan:{kind:"study",goal:"qa",steps:[],pending:[],notices:[],sources:[]},
      ai:{generate,cancel:async()=>{}},signal:new AbortController().signal});
    expect(study.brief?.references).toEqual(draft.references);
    expect(study.matrix?.rows.length).toBe(4);
    expect(study.rounds).toBeUndefined();
    const request=JSON.parse(generate.mock.calls[0][1][0].content);
    expect(request.axes[0]).toMatchObject({min:20,max:40});
    expect(request.references).toEqual(referenceValues(draft));
    expect(JSON.stringify(request)).not.toContain("92%");
  });
});
