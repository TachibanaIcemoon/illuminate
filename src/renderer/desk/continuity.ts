import { clipTokens, estimate } from "../../core/agents/runtime/context";
import type { ResearchConversation, ResearchMessage } from "../research/types";
import { batchSnapshot } from "./receipts";
import { currentMessages, ranked, sensitive, skipMemory, privateTurn } from "./contextPolicy";
export { privateTurn } from "./contextPolicy";

export type Link = NonNullable<ResearchMessage["continuity"]>;
// Applies to all historical turns, including pre-upgrade records without exclusion flags.
export function reusableMessages(messages:ResearchMessage[]) {
  return messages.filter((m,i)=>{
    const paired=messages[i+(m.role==="user"?1:-1)];
    const other=paired?.role!==m.role?paired:undefined;
    const question=m.role==="user"?m:other;
    return m.state==="complete" && !m.contextExcluded && !other?.contextExcluded &&
      !m.study?.localOnly && !other?.study?.localOnly && !m.jobID && !other?.jobID &&
      (!question || !privateTurn(question.content) && !sensitive(question.content)) &&
      !sensitive(m.content) && !!m.content.trim();
  });
}

export interface Trace {
  messageID:string;
  label:string;
  detail:string;
  number:number;
}
function facts(m:ResearchMessage, number:number, query:string): Trace[] {
  const rows:Trace[]=[];
  const add=(label:string,value?:string)=>{
    if(!value?.trim() || sensitive(value))return;
    rows.push({messageID:m.id,number,label,detail:clipTokens(value.replace(/\s+/g," ").trim(),300)});
  };
  const study=m.study;
  if(study) {
    add(study.kind==="search"?"检索主题":"研究目标",study.goal);
    if(study.brief?.confirmedAt)add("已确认条件",study.brief.text);
    if(study.failure)add("失败记录",study.failure.run+" · "+study.failure.reason);
    if(study.pending.length)add("当时待核对",study.pending.join("、"));
    const round=study.rounds;
    if(round) {
      const best=round.observed.find(r=>r.id===round.best) ?? round.observed.at(-1);
      const link=round.linked?.find(r=>r.run===best?.id);
      const values=Object.entries(best?.metrics??{}).map(([k,v])=>
        (({yieldPct:"产率",conversionPct:"转化率",selectivityPct:"选择性"} as Record<string,string>)[k]??k)+" "+v+"%").join("，");
      if(best && values)add("实测快照",["第 "+round.round+" 轮",best.id,values,
        link && "HPLC 样品 "+link.sample+" · "+link.product+" · 修订 "+link.revision].filter(Boolean).join(" · "));
      if(round.proposed?.length)add("建议组，非实测",round.proposed.join("、"));
    }
    for(const source of study.sources.slice(0,80)) {
      if(source.doi) add(source.verified?"DOI 已核验":"DOI 待核验",source.doi+" · "+source.title);
    }
  }
  const batch=m.hplcBatchResult;
  if(batch)add("HPLC 快照",batch.batchName+" · "+batch.sampleCount+" 个样品 · "+batch.quantifiedCount+" 个已定量 · "+batch.anomalyCount+" 个异常");
  if(!study?.sources.length)for(const r of m.citations?.slice(0,12)??[])
    add("题录",r.title+" "+(r.url?.match(/^https?:\/\/(?:dx\.)?doi\.org\/([^?#]+)/i)?.[1]??""));
  for(const tool of m.tools??[]) {
    if(tool.state!=="complete")continue;
    if(tool.tool==="read_hplc_batch") {
      const b=batchSnapshot(tool.result);
      if(b)add("HPLC 快照",b.name+" · 修订 "+b.revision+(b.samples!=null?" · "+b.samples+" 个样品":""));
    }
    if(tool.tool==="read_tool_result")try {
      const r=JSON.parse(tool.result);
      if(tool.tool==="read_tool_result" && Number.isInteger(r.page) && r.page>0 && typeof r.title==="string")
        add("已查阅页码",r.title+" · p."+r.page);
    }catch{/* A truncated legacy preview cannot establish provenance. */}
  }
  const content=m.content;
  if(m.role==="user" && /目标|想研究|想探究|只能|不能|限制|待办|计划|确认|决定|改为|下一步|实测|失败/.test(content))
    add("用户记录",content);
  if(!rows.length || query || m.role==="assistant") {
    const chunks = content.length<=450?[content]:content.slice(0,60000).match(/[\s\S]{1,420}/gu)??[];
    const best=query?ranked(chunks,query,t=>t)[0]?.item:chunks[0];
    const sentences=best?.split(/(?<=[。！？!?])\s*/u).filter(Boolean)??[];
    const unique=[...new Set(sentences)];
    add(m.role==="user"?"用户提问":"助手摘录，待核实",unique.slice(0,4).join(" "));
  }
  return rows;
}

/** Build a rolling extractive ledger from original records. No remote summary and no cached
 * prose which could survive a correction, clear, move, or deletion of its source. */
export function traceSummary(messages:ResearchMessage[],query:string,limit:number,offset=0) {
  const all=messages.flatMap((m,i)=>facts(m,i+1+offset,query));
  const sorted=ranked(all,query,t=>t.label+" "+t.detail);
  const priority=(r:typeof sorted[number])=> Math.min(r.score,36)*2+
    (/实测快照|已确认|失败|用户记录|研究目标|待核对|HPLC/.test(r.item.label)?20:
      /DOI 已核验/.test(r.item.label)?8:0);
  sorted.sort((a,b)=>priority(b)-priority(a)||b.item.number-a.item.number);
  const seen=new Set<string>(), labels=new Set<string>();
  const trace:Trace[]=[];
  let used=0;
  // Give each type of evidence a chance before filling the rest by relevance.
  let background=0;
  for(const first of [true,false])for(const {item,score} of sorted){
    if(used>=limit || trace.length>=64)break;
    if(seen.has(item.detail) || (first && labels.has(item.label)))continue;
    const generic=/^用户提问|^助手摘录/.test(item.label)&&!score;
    if(generic && background>=2)continue;
    const cost=estimate(formatTrace(item)+"\n");
    if(used+cost>limit)continue;
    if(generic)background++;
    seen.add(item.detail);
    labels.add(item.label);
    trace.push(item);
    used+=cost;
  }
  trace.sort((a,b)=>a.number-b.number);
  return { trace, summary:trace.map(formatTrace).join("\n") };
}
function formatTrace(t:Trace) { return "[记录 "+t.number+" · "+t.label+"] "+t.detail; }

export function contextDigest(messages:ResearchMessage[],query:string,budget=22000) {
  const complete=reusableMessages(messages);
  const maxCount=Math.min(80,Math.max(6,Math.floor(budget/1000)));
  let remaining=Math.floor(budget*.74),start=complete.length;
  const recent:ResearchMessage[]=[];
  while(start && recent.length<maxCount) {
    const m=complete[start-1];
    const content=clipTokens(m.content,Math.min(9000,Math.floor(budget*.38)));
    const cost=estimate(content)+8;
    if(!content || cost>remaining)break;
    remaining-=cost;
    recent.unshift(content===m.content?m:{...m,content});
    start--;
  }
  const {trace,summary}=traceSummary(complete.slice(0,start),query,Math.floor(budget*.25));
  return {recent,trace,summary,compressed:start,excluded:messages.length-complete.length,
    tokens:estimate(summary)+recent.reduce((s,m)=>s+estimate(m.content)+8,0)};
}

export function continuationRequest(q:string) {
  return /^(?:请|帮我)?(?:接续|延续|接着|继续|根据|沿用|回顾|总结|恢复|回到)(?:我|我们)?(?:上次|上一(?:次|段|个)|昨天|刚才|之前)(?:的)?(?:对话|讨论|聊天|研究|工作|进度|任务|结果|结论|分析|实验|检索|记录|内容|对比|[，,。]|$)/.test(q.trim());
}

export function resolveContinuation(target:ResearchConversation, threads:ResearchConversation[], query:string, recall:boolean) {
  if(!recall || target.archivedAt || skipMemory(query) || privateTurn(query))return;
  const selected=currentMessages(target).findLast(m=>m.state==="complete"&&m.continuity)?.continuity;
  const requested=continuationRequest(query) &&
    (!currentMessages(target).length || /对话|聊天|讨论/.test(query));
  if(!selected && !requested)return;
  const possible=threads.filter(t=>t.projectID===target.projectID && !t.archivedAt &&
    t.id!==target.id && (!selected || selected.threadID===t.id)).sort((a,b)=>b.updatedAt-a.updatedAt);
  for(const source of possible) {
    const available=reusableMessages(currentMessages(source));
    if(selected && available[0]?.id!==selected.start)continue;
    const end=selected?available.findIndex(m=>m.id===selected.through):
      available.findLastIndex(m=>m.role==="assistant");
    if(end<1)continue;
    const rows=available.slice(0,end+1);
    const {trace,summary}=traceSummary(rows,query,3200);
    if(!summary)continue;
    const link:Link={threadID:source.id,through:rows[end].id,start:rows[0].id};
    return {link,source,trace,summary};
  }
}
