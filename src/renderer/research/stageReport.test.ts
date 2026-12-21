import {conversationMarkdown} from "./types";
import {describe,expect,it} from "vitest";
import type {ResearchConversation,ResearchMessage} from "./types";
import type {StudyRounds} from "./studyRounds";
import {studyReport,type StudyRecord} from "./studyRoute";
import {reportTopic,stageReport} from "./stageReport";
import {compareRounds,signedPoints} from "./roundComparison";
import {safeCsv,shareText} from "./shareText";
import {answerStudyQuestion,studyQuestion} from "./studyInsights";

const goal="QxStudy";
const matrix={columns:["温度 (°C)"],rows:[{id:"R1-01",settings:["25"]},{id:"R1-02",settings:["40"]}]};
const plan:StudyRecord={goal,kind:"study",sources:[],notices:[],steps:[],pending:[],matrix,brief:{
  text:"目标 X，温度 25–40 °C",count:2,metric:"yieldPct",source:"model",confirmedAt:1,userEdited:true,
  references:[{field:"温度",paper:"paper-A",page:3,title:"Paper Alpha",doi:"10.9999/example",
    quote:"The test condition was 35 C.",original:"35 C",value:"34 C",reviewedAt:1}],
}};
const original:StudyRounds={
  planID:"p",round:1,samples:matrix.rows,observed:[
    {id:"R1-01",metrics:{yieldPct:0}},{id:"R1-02",metrics:{yieldPct:68}},
  ],origins:{"R1-01":{yieldPct:"manual"},"R1-02":{yieldPct:"manual"}},
  objectives:["yieldPct"],best:"R1-02",strategy:"review",columns:matrix.columns,source:"合成数据"
};
const proposed:StudyRounds={
  ...original,round:2,strategy:"explore",samples:[...matrix.rows,{id:"R2-01",settings:["30"]},{id:"R2-02",settings:["32"]}],
  proposed:["R2-01","R2-02"],selection:{trainingIDs:["R1-01","R1-02"],independent:2,candidates:6,strategy:"initial-exploration"},
};
const state:StudyRounds={...proposed,proposed:undefined,selection:undefined,best:"R2-01",conclusion:true,strategy:"verify",
  observed:[...original.observed,{id:"R2-01",metrics:{yieldPct:74}}],
  origins:{...original.origins,"R2-01":{yieldPct:"manual"}}};
const row=(id:string,study:StudyRecord):ResearchMessage=>({id,state:"complete",content:"Unreviewed model output",createdAt:1,role:"assistant",study});
const review=(id:string,rounds:StudyRounds)=>row(id,{kind:"review",goal,sources:[],rounds,steps:[],notices:[],pending:[]});
function fixture(){
  const last=review("end",state);
  const t:ResearchConversation={id:"chat",projectID:"A",mode:"workspace",createdAt:1,updatedAt:1,title:goal,draft:"private draft",
    messages:[row("p",plan),review("initial",original),row("unrelated",{...plan,kind:"search",goal:"foreign paper"}),
      review("proposal",proposed),last]};
  return structuredClone(t);
}
function get(thread:ResearchConversation){return reportTopic(thread,thread.messages.at(-1)!)!;}
describe("round comparisons",()=>{
  it("compares per-round measured cohorts in percentage points, retains zero and excludes unmeasured candidates",()=>{
    const a=get(fixture()),rows=compareRounds(a);
    expect(rows.map(r=>r.count)).toEqual([2,1]);
    expect(rows[0].best?.id).toBe("R1-02");
    expect(rows[1].change).toEqual("+6 个百分点");
    expect(rows[1].comparable).toBe(true);
    expect(rows[1].ids).toEqual(["R2-01","R2-02"]);
    expect(signedPoints(-0.0000002)).toBe("0 个百分点");
    expect(signedPoints(-22.12345)).toContain("-22.123");
  });
  it("reports the same calculation in chat",async()=>{
    const thread=fixture();
    const query="帮我比较两轮实验的变化";
    const reply=await answerStudyQuestion({thread,threads:[thread],query,request:studyQuestion(query)!});
    expect(reply.content).toContain("+6 个百分点");
  });
  it("does not calculate change against another objective, method, unknown units or stale batch",()=>{
    const thread=fixture();
    thread.messages[3].study!.rounds!.objectives=["selectivityPct"];
    thread.messages[4].study!.rounds!.observed[2].metrics.selectivityPct=20;
    expect(compareRounds(get(thread))[1].change).toContain("目标不同");
    const t=fixture();
    t.messages[3].study!.rounds!.columns=["温度 (K)"];
    expect(compareRounds(get(t))[1].change).toContain("单位不同");
    const mixed=get(fixture());
    mixed.rounds!.origins!["R2-01"].yieldPct="table";
    expect(compareRounds(mixed)[1].change).toContain("口径");
    expect(compareRounds(get(fixture()),new Set(["R2-01"]))[1].best).toBeUndefined();
    expect(compareRounds(get(fixture()),new Set(["R1-01"]))[1].comparable).toBe(false);
  });
  it("keeps known trial IDs only, with no fabricated delta on an old plan",()=>{
    const t=fixture();
    t.messages.splice(3,1);
    expect(compareRounds(get(t))).toHaveLength(1);
    const missing=fixture();
    missing.messages.splice(0,1);
    expect(get(missing).detached).toBe(true);
    expect(compareRounds(get(missing))).toEqual([]);
  });
});

describe("stage report scope and privacy",()=>{
  it("uses an allowlist, stops at the requested message and labels evidence independently of actual results",()=>{
    const t=fixture();
    const foreign={...review("other-project",{...state,observed:[{id:"R1-02",metrics:{yieldPct:96.41}}]}),sourceProjectID:"B"};
    t.messages.splice(3,0,foreign);
    const report=studyReport(t,t.messages.at(-1)!);
    for(const phrase of ["QxStudy","34 C","35 C","人工调整","第 3 页","10.9999/example","实测","候选 · 未测","+6 个百分点","阶段报告","R2-02"])expect(report).toContain(phrase);
    expect(report).not.toMatch(/foreign paper|Unreviewed model output|private draft|96\.41/);
    expect(studyReport(t,t.messages[1])).not.toContain("R2-01");
    expect(()=>studyReport(t,foreign)).toThrow();
    const otherProject=conversationMarkdown({...t,title:"Moved record",messages:[foreign]});
    expect(otherProject).not.toMatch(/Moved record|Unreviewed model output|96\.41/);
    const reduced=stageReport(get(t),{omitQuotes:true,papers:[]});
    expect(reduced).not.toContain("The test condition");
    expect(reduced).toContain("来源已失效");
  });
  it("does not present obsolete results as a new recommendation",()=>{
    const t=get(fixture());
    const link={batchID:"old",file:"local.xlsx",run:"R2-01",sample:"private label",revision:2,resultID:"row",product:"X"};
    t.rounds!.linked=[link];
    const report=stageReport(t,{status:{links:[link],issues:[{link,current:4,reason:"批次已修订"}]},hideSamples:true});
    expect(report).toContain("需复核");expect(report).not.toContain("当前可比实测最佳");
    expect(report).not.toMatch(/private label|local\.xlsx|\+6 个百分点/);
  });
  it("removes absolute paths and common identifiers even with blind-review switched off",()=>{
    const raw=["C:\\Users\\test-owner\\desktop\\Lab secret.csv","backup D:/local-only/Case-01","\\\\server\\vault\\Hidden",
      "/home/operator/records/Lab","file:///Users/demo/private","/mnt/data/export.txt","API Key = local-sentinel",
      "实验者账号：abc123","登录密码:private-credential","qa@site.invalid","https://demo:pass@site.invalid/private",
      "Bearer local_dummy_secret","手机号 13800001111","sk-"+"s".repeat(30),"学号 200012345678"].join("\n");
    expect(shareText(raw)).not.toMatch(/test-owner|Lab|local-only|server|Hidden|operator|vault|private|abc123|site.invalid|sentinel|dummy_secret|13800001111|200012345678|ssssssss/);
    const t=fixture();t.messages[0].study!.brief!.text+="\n"+raw;
    expect(stageReport(get(t))).not.toMatch(/test-owner|Lab|local-only|server|Hidden|operator|vault|private|abc123|site.invalid|sentinel|dummy_secret/);
    expect(shareText("https://doi.org/10.1234/s123?tracking=abc")).toBe("10.1234/s123");
    expect(shareText("产率 0%，1.0 mg/mL，10.1234/paper")).toBe("产率 0%，1.0 mg/mL，10.1234/paper");
  });
  it("keeps negative numbers numerical and quotes possible spreadsheet formulas",()=>{
    const csv=safeCsv([["=unsafe()","@name","-5.3","0","a,b"]]);
    expect(csv).toContain("\"'=unsafe()\"");
    expect(csv).toContain("\"'@name\"");
    expect(csv).toContain('"-5.3","0","a,b"');
  });
});
