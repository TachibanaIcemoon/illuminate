import {compareText} from "./roundComparison";
import {MIN_OPTIMIZATION_CONDITIONS} from "../../shared/reaction/optimizer";
import {metricLabel,measuredText,nextAction,projectTopics,resolveStudy,usableReading,
  type StudyPointer,type StudyTopic} from "./studyProgress";
import {describeConditions} from "./studyRounds";
import {sampleKey} from "./trialReadings";
import type {ResearchConversation,ResearchMessage} from "./types";
import {inspectLinks,revisionNotice} from "./linkRevision";
import type {HplcAPI} from "../../shared/hplc/ipc";

export interface StudyQuestion {
  progress:boolean;
  missing:boolean;
  failure:boolean;
  why:boolean;
  best:boolean;
  next:boolean;
  compare:boolean;
  project:boolean;
  run?:string;
}
export interface StudyReply {
  question:StudyQuestion;
  projectID:string;
  targets:StudyPointer[];
}

export function studyQuestion(text:string):StudyQuestion|undefined {
  const q=text.normalize("NFKC").trim();
  if(!q||q.length>380||/^(?:请|帮我)?(?:记住|记一下|创建任务|在后台|规划任务|记录失败|标记失败)/.test(q)||
    /(?:下载|上传|打开终端|翻译|润色|代写|文件夹|重命名|新建项目|导出|生成矩阵|录入|更正|修改为|提交实测|查找文献|检索论文|查文献|查论文|运行命令)/.test(q))return;
  if(/(?:论文|文献|期刊|题录|全文|专利|综述|参考资料|网页|动画|软件|安装包|代码|分支|版本)/.test(q)&&
    !/(?:项目进展|研究进度|实验进度|样品编号|回填|实验组|R\d+[-_]\d+)/i.test(q))return;
  const progress=/(?:项目|课题|研究|实验|我们|上次|当前|昨天|这轮|目前|现在).{0,20}(?:做到哪|到哪[一了步儿里]|进展|进度|第几轮|完成了多少|完成情况|进到哪|还差什么|进行到|做到第|完成到)|^(?:进度|实验状态|项目状态|继续上次(?:实验|研究)|上次的实验怎么样|上次做了什么|这轮实验怎么样|我们的实验到哪了)|project (?:status|progress)/i.test(q);
  const missing=/(?:还差|缺少|缺哪|哪些|多少|还有|未|尚未|没|漏).{0,16}(?:未测|待测|缺测|没测|漏测|没做|没填|未做|没回填|未回填|未完成|没完成|没有回填|没[有]?结果|需要补测|待回填)|(?:未测|缺测|没测|漏测|没做|没填|未做|没回填|未回填|待回填|待补测).{0,12}(?:哪些|多少|组|样品|编号)|还(?:差|缺|剩).{0,7}(?:样品|组|实验|数据|编号|什么)|missing samples?/i.test(q);
  const failure=/(?:哪些|哪几|哪一|上次|失败的|哪些组|几组|多少组|汇总|列出|有没有).{0,18}(?:失败|被排除|异常样品|未通过质[检量])|失败(?:的)?(?:样品|实验|组|记录).{0,10}(?:哪些|哪几|多少|是什么)|failed (?:runs|trials)/i.test(q);
  const why=/(?:为什么|为啥|为何|怎么|如何).{0,14}(?:推荐|选中|选了|选这|建议这|选点|挑|选取|建议用)|(?:推荐|选点|贝叶斯|优化|下一轮).{0,14}(?:原因|依据|理由|基于什么|怎么选|如何选|为什么)|why (?:was|did|recommend)/i.test(q);
  const best=/(?:哪一?组|哪个|目前|当前|现有|现在|迄今|本轮|上轮|本项目|实验|之前|实测).{0,18}(?:最好|最佳|最高|最优)|(?:实测最佳|最佳条件|最优条件|最高产率).{0,9}(?:是什么|多少|哪|如何)|best (?:run|condition)/i.test(q);
  const next=/(?:下一步|下步|接下来|下一轮).{0,12}(?:该|要|可以|建议|应当|需要|能|还)?.{0,4}(?:做什么|干什么|干啥|怎么做|怎么办|怎么安排|怎么走|如何优化|如何安排|怎么继续|做哪些|做啥|有什么建议)|what(?:'s| is) next/i.test(q);
  const compare=/(?:两轮|每轮|各轮|这轮|本轮|上轮|跨轮|第.{1,3}轮).{0,15}(?:相比|提升|提高|变化|比较|差别|差异|对比|进步)|(?:对比|比较|汇总).{0,12}(?:各轮|两轮|本轮|这轮|第.{1,3}轮)/.test(q);
  if(!(progress||missing||failure||why||best||next||compare))return;
  if(!why && /(?:生成|推荐|安排|设计|再做|追加|继续优化).{0,16}(?:下一轮|组条件|组实验|矩阵)|(?:产率|转化率|选择性)\s*[为是]?\s*\d+(?:\.\d+)?\s*%/.test(q))return;
  const run=q.match(/\bR\s*\d+\s*[-_]\s*\d+\b/i)?.[0]??q.match(/R\d+[-_]\d+/i)?.[0];
  return {progress,missing,failure,why,best,next,compare,project:/项目|所有课题|全部课题/.test(q),run:run?sampleKey(run):undefined};
}

/** Restrict first. A global sort order can never choose between two plausible topics. */
export function subjects(threads:readonly ResearchConversation[],thread:ResearchConversation,
  request:StudyQuestion,query:string,focus?:StudyPointer){
  let matches=projectTopics(threads,thread.projectID).filter(t=>!t.historical);
  if(request.run){
    const rows=matches.filter(t=>t.rows.some(r=>sampleKey(r.id)===request.run));
    if(rows.length)matches=rows;
  }
  const named=matches.filter(t=>[t.title,t.threadTitle].some(name=>name.length>=4&&query.includes(name))||
    t.title.match(/[A-Za-z][A-Za-z0-9_-]{2,}/g)?.some(id=>
      !/^(?:hplc|uplc|the|and|study|reaction|project|research|best|run|what|why|this)$/i.test(id)&&
      query.toLowerCase().includes(id.toLowerCase())));
  if(named.length)return named;
  if(focus&&focus.projectID===thread.projectID&&focus.threadID===thread.id&&!request.project){
    const explicit=matches.filter(t=>t.pointer.threadID===focus.threadID&&t.messages.some(m=>m.id===focus.messageID));
    if(explicit.length)return explicit;
  }
  if(!request.project){
    const current=matches.filter(t=>t.pointer.threadID===thread.id);
    if(current.length)return current;
  }
  return matches;
}

const shown=(s:string[],limit=12)=>s.slice(0,limit).join("、")+(s.length>limit?" 等 "+s.length+" 项":"");

export function selectionEvent(topic:StudyTopic,run?:string) {
  return topic.messages.findLast(m=>!!m.study?.rounds?.proposed?.length&&
    (!run||m.study.rounds.proposed.some(id=>sampleKey(id)===run)));
}

export function recommendation(topic:StudyTopic,run?:string):string[]{
  const message=selectionEvent(topic,run);
  const round=message?.study?.rounds;
  if(!round?.proposed?.length){
    if(run&&topic.matrix?.rows.some(r=>sampleKey(r.id)===run))
      return [run+" 属于首轮矩阵，来源为"+(topic.matrix.method??"当时确认的实验设计")+"。没有这组的贝叶斯选点记录。"];
    return [run?"未找到 "+run+" 对应的推荐记录。":"尚无下一轮选点记录，不能推断推荐理由。"];
  }
  const training=round.selection?.trainingIDs??round.observed.filter(r=>usableReading(r,round.objectives)).map(r=>r.id);
  const independent=round.selection?.independent;
  const lines=[
    "第 "+round.round+" 轮 · "+(round.strategy==="model"?"贝叶斯优化（高斯过程 / 预期改进）":"覆盖性补点")+"，目标为"+metricLabel(round.objectives)+(round.objectives.length>1?"等权":"优先")+"。",
    "选点时可用 "+training.length+" 组实测"+(independent!=null?"，对应 "+independent+" 个独立条件":"")+
      (round.selection?"，候选池 "+round.selection.candidates+" 组":"，旧记录未保存候选池大小")+"。",
    "输入编号　"+(shown(training)||"未记录"),
  ];
  if(round.strategy==="model"){
    lines.push("按归一化目标上的预期改进（EI）排序，综合已有表现和不确定性。EI 不是预测产率。");
  }else{
    lines.push(independent===undefined?"旧记录没有保留触发补点的完整原因。":independent<MIN_OPTIMIZATION_CONDITIONS?
      "独立条件不足 "+MIN_OPTIMIZATION_CONDITIONS+" 组，先选择覆盖不足的区域。":
      "目标得分差异不足，暂不拟合高斯过程，先补充覆盖。");
  }
  const bounds=topic.matrix?.axes?.map(a=>a.kind==="levels"?a.label+" "+a.values.join(" / "):
    a.label+" "+a.min+"–"+a.max+(a.step!==undefined?"（步长 "+a.step+"）":""));
  if(bounds?.length)lines.push("候选范围　"+bounds.join("，")+"。");
  else lines.push("旧记录未提供完整变量边界，请回到条件矩阵核实。");
  for(const id of round.proposed.filter(id=>!run||sampleKey(id)===run)){
    const row=round.samples.find(r=>r.id===id);
    const ei=round.expectedImprovement?.[id];
    const measured=topic.measured.find(m=>m.id===id);
    lines.push(id+" · "+(row?describeConditions(round.columns,row):"条件未记录")+
      (Number.isFinite(ei)?" · EI "+Number(ei!.toPrecision(4)):"")+
      (measured?" · 后续实测 "+measuredText(measured,topic.objectives):" · 待测"));
  }
  return lines;
}

export function reportedFailures(topic:StudyTopic) {
  return topic.messages.flatMap(m=>m.study?.failure?[{...m.study.failure,message:m.id}]:[]);
}

export function explainNext(topic:StudyTopic){
  if(topic.unresolved.length&&!topic.measured.length)return "先核对记录与样品来源。";
  if(topic.draft)return "检查待确认条件、组数和文献出处，确认后才能生成矩阵。";
  if(topic.rounds?.conclusion)return "阶段已汇总，建议独立复验当前表现较好的条件与基线。";
  if(topic.pending.length)return "先补齐 "+shown(topic.pending.map(r=>r.id))+" 的"+metricLabel(topic.objectives)+"，再评估候选。";
  if(topic.rounds?.strategy==="verify")return topic.messages.at(-1)?.study?.steps[0]??"复验较好条件和基线。";
  if(!topic.measured.length)return nextAction(topic)+"。";
  if(topic.measured.length<MIN_OPTIMIZATION_CONDITIONS)return "有效组数不足 "+MIN_OPTIMIZATION_CONDITIONS+"，先在已确认范围内补点。";
  return "可按已确认的范围评估下一轮；若有效独立条件或目标差异不足，优化器会先补点。也可以先复验最佳组与基线。";
}

export function bestSummary(topic:StudyTopic){
  const best=topic.measured.find(r=>r.id===topic.rounds?.best);
  const row=topic.rows.find(r=>r.id===best?.id);
  if(!best||!row)return topic.measured.length?"没有可核对的最佳组记录。":"尚无实测，不能判断最佳条件。";
  return "当前可比实测最佳 · "+best.id+"，"+measuredText(best,topic.objectives)+"（"+
    describeConditions(topic.rounds?.columns??topic.matrix?.columns??[],row)+"）。仅限已测范围。";
}

export async function describeProgress(topic:StudyTopic,request:StudyQuestion,
  api?:Pick<HplcAPI,"get">,signal?:AbortSignal):Promise<string>{
  const status=await inspectLinks(api,topic.detached?undefined:topic.rounds,signal);
  const title=topic.title.length>100?topic.title.slice(0,100)+"…":topic.title;
  const lines=[title+" · 第 "+topic.round+" 轮 · "+metricLabel(topic.objectives)];
  lines.push((topic.draft?"条件草案待确认":topic.rounds?.conclusion?"已形成阶段报告":"已回填 "+topic.measured.length+" / "+topic.rows.length+" 组")+
    "，待核对 "+(topic.unresolved.length+status.issues.length)+" 项。");
  if(topic.detached){
    lines.push("计划关联或条件编号待核对，暂不排名或推断推荐原因。");
    return lines.join("\n\n");
  }
  if(status.issues.length)lines.push(revisionNotice(status)+"。先核对历史快照，再继续优化。");
  if((request.missing||request.progress)&&topic.rows.length)
    lines.push(topic.pending.length?"尚未回填完整的编号　"+topic.pending.map(r=>r.id).join("、")+"。":"本轮目标指标已填齐。");
  if(request.failure){
    const failed=reportedFailures(topic);
    lines.push(failed.length?"明确记录的实验失败\n"+failed.map(f=>"第 "+f.round+" 轮 "+f.run+" · "+f.reason+
      (topic.measured.some(r=>r.id===f.run)?"（已补测）":"")).join("\n"):"没有明确记录为失败的实验组。零值、缺测和色谱异常不能直接认定为失败。");
    if(topic.unresolved.length)lines.push("需要核对　"+shown(topic.unresolved,6));
  }
  if(request.compare)lines.push(compareText(topic,new Set(status.issues.map(i=>i.link.run))));
  if(!status.issues.length){
    if(request.best||request.progress||request.next)lines.push(bestSummary(topic));
    if(request.next&&topic.unresolved.length)lines.push("仍有未纳入或待核对的记录，请先查看项目时间线。");
    if(request.why)lines.push(...recommendation(topic,request.run));
    if(request.next||request.progress)lines.push("下一步　"+explainNext(topic));
  }
  return lines.join("\n\n");
}

export async function answerStudyQuestion(options:{
  thread:ResearchConversation;threads:ResearchConversation[];query:string;request:StudyQuestion;
  api?:Pick<HplcAPI,"get">;focus?:StudyPointer;signal?:AbortSignal;
}):Promise<Pick<ResearchMessage,"content"|"studyQuery">>{
  const {threads,thread,request,query,focus,api,signal}=options;
  const topics=subjects(threads,thread,request,query,focus);
  const studyQuery:StudyReply={projectID:thread.projectID,question:request,targets:topics.map(t=>t.pointer)};
  if(!topics.length)return {studyQuery,content:"本项目还没有可续做的实验记录。可以先提出研究目标，或在项目页查看已有历史。"};
  if(topics.length>1)return {studyQuery,content:"找到 "+topics.length+" 项研究，请选择要核对的课题。"};
  const current=topics[0];
  const content=await describeProgress(current,request,api,signal);
  // Validate the exact source even if a project was moved while reading a batch.
  resolveStudy(threads,current.pointer);
  return {studyQuery,content};
}
