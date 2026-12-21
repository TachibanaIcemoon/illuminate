import {it,expect,describe} from "vitest";
import {studyQuestion,answerStudyQuestion,subjects,recommendation,describeProgress} from "./studyInsights";
import {analyzeReadings,roundSheet} from "./studyRounds";
import {projectTopics,threadTopics} from "./studyProgress";
import type {ResearchConversation,ResearchMessage} from "./types";
import type {StudyMatrix,StudyRecord} from "./studyRoute";

function make(name:string,projectID="A",n=6,flat=false):ResearchConversation{
  const matrix:StudyMatrix={columns:["温度 (°C)"],rows:Array.from({length:n},(_,i)=>({id:"R1-0"+(i+1),settings:[String(10*i)]})),
    axes:[{kind:"range",label:"温度 (°C)",min:0,max:90}]};
  const plan:StudyRecord={kind:"study",goal:name,steps:[],notices:[],pending:[],sources:[],matrix,
    brief:{source:"input",text:"测试",count:n,confirmedAt:1,metric:"yieldPct"}};
  const input={entries:matrix.rows.map((r,i)=>({id:r.id,metrics:{yieldPct:flat?0:i*8}})),issues:[]};
  const result=analyzeReadings({plan,matrix,id:"plan"},input,"","实测",{recommend:2});
  const line=(id:string,study:StudyRecord):ResearchMessage=>({id,role:"assistant",state:"complete",createdAt:2,content:"",study});
  return {id:name,projectID,mode:"readOnly",title:name,createdAt:0,updatedAt:1,draft:"",
    messages:[line("plan",plan),line("next",result.study)]};
}
describe("project questions",()=>{
  it.each(["这个项目做到哪了","还有哪些样品没回填","上次失败的组有哪些？","为什么推荐这一组","下一步该做什么",
    "上次做到哪里了？还差什么？","目前最好的条件是什么","请比较两轮实验"])("recognizes %s",q=>{
      expect(studyQuestion(q)).toBeTruthy();
  });
  it.each(["帮我设计反应实验","继续优化","R1-01 产率 33%，再帮我生成下一轮","推荐下一轮 3 组条件","下载所选文献",
    "请查找文献，题目是实验进展","上传实验报告","记住上次失败的组有哪些","为什么推荐这篇论文？","为什么推荐这个安装包","下一步如何安装软件"])("does not hijack %s",q=>{
      expect(studyQuestion(q)).toBeUndefined();
  });
  it("represents input IDs, measured best, suggestions, EI and scope without making up observations",async()=>{
    const t=make("QxAlpha"),other=make("QxBeta","B");
    const before=JSON.stringify(t);
    const query="上次做到哪了？还有哪些样品没回填？为什么推荐 R2-01？";
    const r=await answerStudyQuestion({thread:t,threads:[t,other],query,request:studyQuestion(query)!});
    expect(r.content).toMatch(/已回填 6 \/ 8/);expect(r.content).toMatch(/实测最佳.*R1-06/);
    expect(r.content).toMatch(/R2-01、R2-02/);expect(r.content).toMatch(/R2-01.*EI.*待测/);
    expect(r.content).toMatch(/6 个独立条件/);expect(r.content).toMatch(/0–90/);
    expect(r.content).not.toContain("QxBeta");
    expect(r.studyQuery?.targets.length).toBe(1);expect(JSON.stringify(t)).toBe(before);
  });
  it("asks before choosing among projects with similar topics and permits named or explicitly focused topics",async()=>{
    const a=make("QxAlpha"),b=make("QxOther"),t={...a,id:"unbound",title:"空白",messages:[]};
    const query="这个项目做到哪了？";
    const r=await answerStudyQuestion({thread:t,threads:[b,a],query,request:studyQuestion(query)!});
    expect(r.content).toContain("请选择");expect(r.studyQuery?.targets).toHaveLength(2);
    expect(subjects([a,b],t,studyQuestion(query)!,"QxOther "+query)[0].pointer.threadID).toBe(b.id);
    const focus=projectTopics([a],"A")[0].pointer;
    expect(subjects([a,b],a,studyQuestion("下一步该做什么")!,"",focus)).toHaveLength(1);
  });
  it("distinguishes coverage exploration from a model even with six equivalent responses",()=>{
    expect(recommendation(threadTopics(make("small","A",3))[0]).join()).toContain("不足 5");
    expect(recommendation(threadTopics(make("flat","A",6,true))[0]).join()).toContain("差异不足");
    expect(recommendation(threadTopics(make("standard"))[0],"R1-01").join()).toContain("首轮");
  });
  it("retains incomplete multi-metric measurements in the next record sheet",()=>{
    const t=make("dual");
    const state=t.messages[1].study!.rounds!;
    const sheet=roundSheet({...state,objectives:["yieldPct","selectivityPct"]},true);
    expect(sheet.slice(1).map(row=>row[0])).toContain("R1-01");
    expect(sheet[1].slice(-3)).toEqual(["","",""]);
    expect(roundSheet(state)[1].slice(-3)).toEqual(["0","",""]);
    expect(roundSheet(state,true).slice(1).map(row=>row[0])).toEqual(["R2-01","R2-02"]);
  });
  it("only counts explicit failures and distinguishes them from missing or zero results",async()=>{
    const t=make("QxAlpha"),request=studyQuestion("上次失败的组有哪些")!;
    expect(await describeProgress(threadTopics(t)[0],request)).toMatch(/没有明确记录/);
    t.messages.push({...t.messages[1],id:"failure",study:{...t.messages[1].study!,rounds:undefined,
      relatedPlanID:"plan",failure:{run:"R2-01",round:2,reason:"容器破损"}}});
    const result=await describeProgress(threadTopics(t)[0],request);
    expect(result).toContain("R2-01 · 容器破损");expect(result).not.toContain("R1-01");
  });
});
