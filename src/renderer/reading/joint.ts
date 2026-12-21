import type {Paper} from "../../shared/models";
import type {IlluminateAPI} from "../../shared/ipc";
import {parseReply,ReadingError,readError,type ReadingJob} from "./readingModel";
import {coverageReason,newCoverage,passageCandidates,sampled,ReadingIndex,
  type Coverage,type Extract,type Proof} from "./sources";
import {isObject,proofFor,proofKey,safeClaim,uniqueProofs} from "./proofs";
import {shareText} from "../research/shareText";

export type ReadKind="answer"|"review"|"local";
const topics=["发现","方法","对比","局限","待核对"] as const;
export type Claim={topic:typeof topics[number];text:string;proofs:Proof[]};
export type JointResult={
  id:string;
  time:number;
  kind:ReadKind;
  question:string;
  coverage:Coverage[];
  claims:Claim[];
  summary:Claim[];
  matches:Proof[];
  rejected:number;
  warning?:string;
  stopped?:boolean;
};
type Inputs={
  papers:readonly Paper[];api:Pick<IlluminateAPI["pdf"],"read">;index:ReadingIndex;
  job:ReadingJob;question:string;kind:ReadKind;onUpdate:(v:JointResult)=>void;
  previous?:JointResult;
};
export const JOINT_GROUP=5;
export function readingCalls(count:number,kind:ReadKind) {
  if(kind==="local")return 0;
  const groups=Math.ceil(count/JOINT_GROUP);
  return groups+(groups>1?1:0);
}

export function verifyClaims(data:unknown,pool:readonly Extract[],prior?:readonly Claim[]){
  if(!isObject(data)||!Array.isArray(data.claims))throw new ReadingError("没有收到带来源的回答。");
  const sources=new Map(pool.map(p=>[p.id,p]));
  const claims:Claim[]=[];
  let rejected=Math.max(0,data.claims.length-20);
  const seen=new Set<string>();
  for(const raw of data.claims.slice(0,20)){
    if(!isObject(raw)||!Array.isArray(raw.evidence)||!raw.evidence.length||raw.evidence.length>10){
      rejected++;continue;
    }
    const all=raw.evidence.map((entry:unknown):Proof[]=>{
      if(prior) {
        if(typeof entry!=="string" || !/^F[1-9]\d*$/.test(entry))return [];
        return prior[Number(entry.slice(1))-1]?.proofs??[];
      }
      const proof=proofFor(entry,sources);
      return proof?[proof]:[];
    });
    if(all.some(proofs=>!proofs.length)){rejected++;continue;}
    const proofs=uniqueProofs(all.flat());
    const text=safeClaim(raw.text,proofs);
    if(!text){rejected++;continue;}
    const topic=topics.find(t=>t===raw.topic)??"发现";
    if(topic==="对比"&&new Set(proofs.map(p=>p.ref.id)).size<2){rejected++;continue;}
    const key=JSON.stringify([text,proofs.map(proofKey)]);
    if(!seen.has(key)){claims.push({topic,text,proofs});seen.add(key);}
  }
  return {claims,rejected};
}

const askSystem=`你是多文献联合阅读助手。用中文简洁回答。只根据本次给出的论文片段，保留条件、限定词和不确定性，不推断未提供的数值，不设计实验。
每条陈述必须给出相应片段 id 和其中一段连续原句，quote 必须原样抄录且至少 8 个字符。禁止拼句、翻译引文或添加引文标记。
同一字段在不同体系下不得直接当成同口径比较。对比至少两篇时分别引用，单篇发现不得归因于全部来源。原文无法支持时省略这条陈述。
按问题组织结果，兼顾不同文献，涉及数值时须在对应原句中出现。topic 只能是发现、方法、对比、局限、待核对。
只返回 JSON {"claims":[{"topic":"发现","text":"简要判断","evidence":[{"id":"D1P2S1","quote":"一段连续的原文"}]}]}，无依据时返回空 claims。`;
const synthSystem=`你是多文献综述整理助手。仅使用给出的已匹配记录，提炼共同点、不同结论与局限，避免声称全面覆盖。
回答所提问题，每个陈述都引用对应的记录 id，不加入未提供的数值、论文、作者或 DOI。没有证据时不编造，原文没有给出的方法要明确局限。
topic 可用发现、方法、对比、局限、待核对。对比需要引用至少两篇不同论文的记录。
仅输出 JSON {"claims":[{"topic":"对比","text":"总结","evidence":["F1","F2"]}]}。`;

export function groupInputs(sources:Extract[]){
  return sources.map(p=>({id:p.id,page:p.page,title:p.ref.title.slice(0,320),text:p.text}));
}

export async function jointReading(input:Inputs):Promise<JointResult>{
  const {papers,api,index,job,kind,onUpdate}=input;
  if(!papers.length)throw new ReadingError("请先选择论文。");
  const question=input.question.trim();
  if(!question || question.length>1800)throw new ReadingError("请用 1 至 1800 个字符描述检索或阅读问题。");
  const previous=input.previous;
  const report:JointResult={
    id:crypto.randomUUID(),time:Date.now(),kind,question,coverage:papers.map(newCoverage),
    claims:[],summary:[],matches:[],rejected:0,
  };
  function publish() {
    onUpdate({...report,coverage:report.coverage.map(c=>({...c})),
      claims:[...report.claims],matches:[...report.matches],summary:[...report.summary]});
  }
  const local=kind==="local";
  const batches:Extract[][]=[];
  const perPaper=local?6:papers.length<3?9:5;
  try {
    for(const [i,p] of papers.entries()){
      job.signal.throwIfAborted();
      let c=report.coverage[i];
      c.state="reading";
      job.progress("读取论文 "+(i+1)+" / "+papers.length);
      publish();
      try{
        const doc=await index.load(p,api,job.signal);
        job.signal.throwIfAborted();
        const selected=passageCandidates(c.ref,doc,i,question,kind,perPaper);
        c=sampled(c,doc,selected);report.coverage[i]=c;
        if(!selected.length){c.state="noMatch";c.reason="当前可读范围内没有匹配的片段。";continue;}
        c.state=local?"ready":"waiting";
        if (local){
          c.verified=selected.length;
          report.matches.push(...selected.map(item=>({ref:item.ref,page:item.page,quote:item.text})));
        }else{
          const group=Math.floor(i/JOINT_GROUP);
          (batches[group]??=[]).push(...selected);
        }
      }catch(error){
        job.signal.throwIfAborted();
        c.state=error instanceof ReadingError?"blank":"error";
        c.reason=coverageReason(error);
      }
    }
    publish();
    if(!local){
      const jobs=batches.filter(group=>group?.length);
      for(const [i,sources] of jobs.entries()){
        job.signal.throwIfAborted();
        const group=new Set(sources.map(s=>s.ref.id));
        const covered=report.coverage.filter(c=>group.has(c.ref.id));
        covered.forEach(c=>{c.state="reading";});publish();
        job.progress("核对文献与原句 · 第 "+(i+1)+" / "+jobs.length+" 批");
        const sameScope=previous&&previous.kind!=="local"&&previous.coverage.length===papers.length&&previous.coverage.every((c,n)=>
          c.ref.id===papers[n].id&&c.fingerprint===report.coverage[n].fingerprint);
        let result;
        try{
          const reply=await job.ask(askSystem,{
            question,mode:kind==="review"?"综述提纲及关键证据":"回答问题",
            previousQuestion:sameScope ? previous.question : undefined,
            sources:groupInputs(sources)
          },6300);
          job.signal.throwIfAborted();
          result=verifyClaims(parseReply(reply),sources);
        }catch(error){
          job.signal.throwIfAborted();
          covered.forEach(c=>{c.state="error";c.reason=readError(error);});
          report.warning=readError(error,"当前批次没有完成。已保留其他批次的有效证据。");
          break;
        }
        report.rejected+=result.rejected;
        report.claims.push(...result.claims);
        for(const c of covered){
          const proofs=uniqueProofs(result.claims.flatMap(a=>a.proofs.filter(p=>p.ref.id===c.ref.id)));
          c.verified=proofs.length;
          c.state=proofs.length?"ready":"noMatch";
          if(!proofs.length)c.reason="没有获得可匹配原文的陈述。";
        }
        publish();
      }
      if(!report.warning&&jobs.length>1&&report.claims.length>1){
        const shortlist=report.claims.slice(0,80);
        // A short structured synthesis maps back to the original, already verified sources.
        const refs=shortlist.map((c,i)=>({id:"F"+(i+1),text:c.text.slice(0,400),
          papers:c.proofs.map(p=>papers.findIndex(item=>item.id===p.ref.id)+1)}));
        job.progress("整理不同论文的可比结论");
        try{
          const reply=await job.ask(synthSystem,{question,records:refs},4600);
          job.signal.throwIfAborted();
          const verified=verifyClaims(parseReply(reply),[],shortlist);
          report.summary=verified.claims;report.rejected+=verified.rejected;
          if(report.claims.length>shortlist.length)report.warning="跨批汇总仅使用前 80 条记录，各批结果已分别保留。";
          if(!report.summary.length)report.warning="跨批汇总缺少可核对的依据，保留分批结果。";
        }catch(error){
          job.signal.throwIfAborted();report.warning="跨批汇总未完成，保留分批结果。"+readError(error,"");
        }
      }
    }
  }catch(error){
    if(!job.signal.aborted)throw error;
    report.stopped=true;report.warning="已停止。仅保留停止前已核验的结果。";
  }finally{
    for (const c of report.coverage)if(c.state==="reading"||c.state==="waiting")c.state="cancelled";
    publish();
  }
  return report;
}

export function jointProofs(report:JointResult){
  return uniqueProofs([...report.claims,...report.summary].flatMap(c=>c.proofs).concat(report.matches));
}

export const coverageLabels:Record<Coverage["state"],string>={
  waiting:"待处理",reading:"处理中",ready:"已匹配",blank:"无文字层",error:"未完成",
  partial:"部分匹配",cancelled:"未处理",noMatch:"未匹配"
};
const line=(text:string)=>shareText(text).replace(/[\r\n\t]/g," ").replace(/[<>`\[\]]/g,s=>({"<":"＜",">":"＞","`":"｀","[":"［","]":"］"})[s]!);

export function jointMarkdown(report:JointResult,includeQuotes=true) {
  const refs=jointProofs(report);
  const labels=new Map(refs.map((p,n)=>[proofKey(p),n+1]));
  const body=["# "+(report.kind==="review"?"文献综述草稿":report.kind==="local"?"本地检索摘录":"联合阅读记录"),
    line(report.question),"范围 · "+report.coverage.length+" 篇已选文献。片段匹配只核对原句是否存在，结论和适用范围需人工核实。"];
  if(report.warning)body.push(line(report.warning));
  if(report.rejected)body.push("已省略 "+report.rejected+" 条缺少出处或未通过校验的陈述。");
  for(const [name,claims] of [["跨批综合",report.summary],["分项证据",report.claims]] as const){
    if(!claims.length)continue;
    body.push("## "+name);
    for(const claim of claims){
      const citations=claim.proofs.map(p=>"["+labels.get(proofKey(p))+"]").join(" ");
      body.push("**"+claim.topic+"**　"+line(claim.text)+" "+citations);
    }
  }
  body.push("## 引文与出处");
  refs.forEach((p,i)=>{
    const role=p.ref.attachmentRole==="supplement"?"补充材料":"PDF";
    body.push("["+ (i+1) +"] "+line(p.ref.title)+" · "+role+" 第 "+p.page+" 页"+
      (p.ref.doi?" · DOI "+line(p.ref.doi):""));
    if(includeQuotes)body.push("> "+line(p.quote));
  });
  body.push("## 处理范围");
  for(const c of report.coverage)body.push("- "+line(c.ref.title)+" · "+coverageLabels[c.state]+
    " · 可读 "+c.read+" / "+c.ref.pageCount+" 页 · 候选 "+c.passages+" 段"+(c.truncated?" · 内容已截断":"")+
    (c.reason?" · "+line(c.reason):""));
  return body.join("\n\n");
}
