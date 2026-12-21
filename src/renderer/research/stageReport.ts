import type {Paper} from "../../shared/models";
import type {ResearchConversation,ResearchMessage} from "./types";
import type {LinkStatus} from "./linkRevision";
import {conditionLabel,sourcePaper} from "./conditionEvidence";
import {cohorts,compareRounds,readingOrigin} from "./roundComparison";
import {bestSummary,explainNext,reportedFailures} from "./studyInsights";
import {measuredText,metricLabel,threadTopics,usableReading,type StudyTopic} from "./studyProgress";
import {resultLabels,type ResultKey} from "./trialReadings";
import {shareText} from "./shareText";

export interface ReportOptions {
  papers?:readonly Paper[];
  status?:LinkStatus;
  hideSamples?:boolean;
  omitQuotes?:boolean;
}
type ReportThread=Pick<ResearchConversation,"messages">&Partial<Pick<ResearchConversation,"projectID"|"id"|"archivedAt">>;

/** Take only the active plan as it existed at this message. No model text, tool payloads or other conversations. */
export function reportTopic(thread:ReportThread,message:ResearchMessage) {
  if(thread.archivedAt)return;
  const end=thread.messages.findIndex(m=>m.id===message.id);
  if(end<0)return;
  const origin=thread.messages[end];
  const projectID=thread.projectID??origin.sourceProjectID??"";
  if(origin.sourceProjectID&&origin.sourceProjectID!==projectID)return;
  const topics=threadTopics({
    projectID,id:thread.id??"",messages:thread.messages.slice(0,end+1),draft:"",
    mode:"readOnly",createdAt:0,updatedAt:0,title:"研究记录",
  });
  return topics.find(t=>t.pointer.messageID===message.id);
}

const clean=(s:string)=>shareText(s).replace(/[\r\n\t]+/g," ").trim()
  .replaceAll("|","｜").replaceAll("<","＜").replaceAll(">","＞")
  .replaceAll("[","［").replaceAll("]","］").replaceAll("`","｀");
const table=(labels:string[],rows:string[][])=>[labels,labels.map(()=>"---"),...rows]
  .map(r=>"| "+r.map(clean).join(" | ")+" |").join("\n");
const number=(v:number)=>String(Number(v.toFixed(4)));
const measuredKeys=Object.keys(resultLabels) as ResultKey[];

export function stageReport(topic:StudyTopic,options:ReportOptions={}){
  const {plan,matrix,rounds}=topic;
  const refs=plan.brief?.references??[];
  const issues=options.status?.issues??[];
  const affected=new Set(issues.map(i=>i.link.run));
  const main=["# illuminate · "+(rounds?.conclusion?"阶段报告":"研究记录"),
    "## 研究目标",clean(plan.goal),"目标指标 · "+metricLabel(topic.objectives)+"（%）"];
  const when=topic.messages.at(-1)?.createdAt;
  if(when)main.push("记录截至 "+new Date(when).toLocaleString("zh-CN",{hour12:false}));
  if(topic.detached)return [...main,"## 待核对","缺少唯一的计划关联，未导出未核实的测量值。"].join("\n\n");

  if(plan.brief){
    const b=plan.brief;
    main.push(b.confirmedAt?"## 已确认条件":"## 待确认条件草案",
      (b.source==="model"?"AI 草案":"根据输入整理")+(b.userEdited?" · 人工编辑":"")+
      (b.confirmedAt?" · 已人工确认":" · 尚未确认")+" · 首轮 "+b.count+" 组",
      ...shareText(b.text).split("\n").filter(v=>v.trim()).map(s=>"- "+clean(s)));
  }
  if(plan.brief?.components?.length){
    main.push("## 配方组分",table(["物质","作用","本轮设定","参照物"],plan.brief.components.map(c=>[
      clean(c.name),c.role+(c.suggested?"（建议）":""),c.variable?"考察"+c.parameter:c.values?.length?"固定 "+c.values[0]+" "+c.unit:"不调节",clean(c.basis??"")
    ])));
  }
  if(refs.length){
    main.push("## 采用的文献参考条件",
      "参考值不替代矩阵中的筛选范围。下列文献数值均不作为本项目实测。");
    refs.forEach((c,i)=>{
      const missing=options.papers&&!sourcePaper(options.papers,c);
      main.push("### "+(i+1)+". "+c.field+" · "+clean(c.value)+"（"+conditionLabel(c)+"）",
        "文献原值 "+clean(c.original)+" · "+clean(c.title)+" · 第 "+c.page+" 页"+
        (c.doi?" · DOI "+clean(c.doi):"")+(missing?" · 本地来源已失效，请核对摘录":""));
      if(!options.omitQuotes)main.push("> "+clean(c.quote));
    });
  }
  if(plan.sources.length){
    main.push("## 检索题录（不代表已阅读全文）",...plan.sources.map(p=>
      "- "+clean(p.title)+(p.doi?" · DOI "+clean(p.doi):"")+(p.year?" · "+p.year:"")));
  }
  if(matrix){
    main.push("## 首轮条件矩阵",table(["实验编号",...matrix.columns],matrix.rows.map(r=>[r.id,...r.settings])));
  }
  if(!rounds){
    main.push("## 进展","尚无实测。"+explainNext(topic));
    if(topic.unresolved.length)main.push("## 待核对",...topic.unresolved.map(v=>"- "+clean(v)));
    return main.join("\n\n");
  }
  const membership=new Map([...cohorts(topic)].flatMap(([n,c])=>c.ids.map(id=>[id,n] as const)));
  const comparisons=compareRounds(topic,affected);
  main.push("## 各轮实测比较",
    table(["轮次","目标","有效 / 计划","本轮最佳组","实测值","测量来源","较上轮最佳"],
      comparisons.map(r=>[String(r.round),metricLabel(r.objectives),r.count+" / "+r.ids.length,
        r.best?r.best.id+(r.ties>1?"（"+r.ties+" 组并列）":""):"—",
        r.best?measuredText(r.best,r.objectives):"—",r.basis,r.change])),
    "实验归入首次提出该条件的轮次。仅按相同指标、单位及可核对的测量口径计算百分点变化。");
  const keys=measuredKeys.filter(k=>rounds.objectives.includes(k)||rounds.observed.some(o=>o.metrics[k]!=null));
  const rows=rounds.samples.map(sample=>{
    const item=rounds.observed.find(o=>o.id===sample.id);
    const status=!item?"候选 · 未测":affected.has(sample.id)?"原记录 · 待复核":
      usableReading(item,rounds.objectives)?"实测":"实测 · 缺指标";
    return [String(membership.get(sample.id)??"待核对"),sample.id,...sample.settings,status,
      ...keys.map(k=>item?.metrics[k]==null?"—":number(item.metrics[k]!)),
      item?readingOrigin(rounds,sample.id,Object.keys(item.metrics) as ResultKey[]).text:"—"];
  });
  main.push("## 条件与结果明细",
    table(["轮次","实验编号",...rounds.columns,"状态",...keys.map(k=>resultLabels[k]+" (%)"),"来源"],rows));
  const replicates=rounds.observed.flatMap(r=>keys.flatMap(k=>r.replicates?.[k]?
    ["- "+clean(r.id)+" · "+resultLabels[k]+"（%） "+r.replicates[k]!.map(number).join("，")]:[]));
  if(replicates.length)main.push("## 重复测量原值",...replicates);
  if(rounds.linked?.length){
    const batches=[...new Set(rounds.linked.map(link=>link.batchID))];
    main.push("## HPLC 来源",
      table(["实验编号","来源样品","产物 / 指标","批次修订","对应方式","核对状态"],
        rounds.linked.map(l=>[l.run,options.hideSamples?"已隐藏":l.sample,l.product||"转化率",
          "批次 "+(batches.indexOf(l.batchID)+1)+" · 修订 "+l.revision,l.manual===undefined?"旧记录":l.manual?"人工对应":"同号对应",
          affected.has(l.run)?"需复核":options.status?"已核对批次版本":"历史快照"])));
  }
  const decisions=matrix?["首轮 · "+matrix.rows.length+" 组 · "+clean(matrix.method??"首轮矩阵")]:[];
  for(const m of topic.messages){
    const r=m.study?.rounds;
    if(!r?.proposed?.length)continue;
    const method=r.strategy==="model"?"高斯过程与预期改进":"覆盖性补点";
    const ids=r.selection?.trainingIDs??r.observed.filter(item=>usableReading(item,r.objectives)).map(o=>o.id);
    decisions.push("第 "+r.round+" 轮 · "+method+" · "+metricLabel(r.objectives)+" · 输入 "+ids.length+" 组"+
      (r.selection?" · 候选池 "+r.selection.candidates+" 组":"")+" · 建议 "+
      r.proposed.map(id=>{
        const ei=r.expectedImprovement?.[id];
        return clean(id)+(Number.isFinite(ei)?"（EI "+Number(ei!.toPrecision(4))+"）":"");
      }).join("、"));
  }
  if(decisions.length)main.push("## 各轮选点记录",...decisions.map(d=>"- "+d),
    "EI 是用于候选排序的预期改进，不能当作预测产率或实测结果。");
  const failures=reportedFailures(topic);
  if(failures.length)main.push("## 失败与复验",...failures.map(f=>"- "+clean(f.run)+" · "+clean(f.reason)+
    (topic.measured.some(r=>r.id===f.run)?"（已补测）":"（待复验）")));
  const pending=options.hideSamples?
    (topic.unresolved.length?["未纳入或待核对 "+topic.unresolved.length+" 项，已省略来源标识。"]:[]):[...topic.unresolved];
  pending.push(...issues.map(i=>i.link.run+" · "+i.reason));
  if(topic.pending.length)pending.push("尚缺目标实测值 · "+topic.pending.map(r=>r.id).join("、"));
  main.push("## 未纳入及待核对项",...([...new Set(pending)].length?
    [...new Set(pending)].map(t=>"- "+clean(t)):["当前记录没有未决异常。"]));
  main.push("## 当前判断与下一步");
  if(issues.length)main.push("历史 HPLC 来源需要复核，暂不引用旧值作推荐或最佳判断。");
  else main.push(clean(bestSummary(topic)),clean(explainNext(topic)));
  if(comparisons.some((r,i)=>i>0&&!r.comparable&&r.count))
    main.push("不同测量口径下的数值需要按同一方法复验，不能据此断言优化有效。");
  else if(!rounds.conclusion)main.push("仅比较当前已测的实验条件，建议独立复验。");
  return main.join("\n\n");
}
