import {rankMeasured} from "./measuredRanking";
import {metricKeys} from "./screening";
import {metricLabel,measuredText,usableReading,type StudyTopic} from "./studyProgress";
import type {StudyRounds} from "./studyRounds";
import type {ResultKey,SampleReading} from "./trialReadings";
import {resultLabels} from "./trialReadings";

export interface RoundSummary {
  round:number;
  ids:string[];
  objectives:ResultKey[];
  count:number;
  best?:SampleReading;
  ties:number;
  basis:string;
  change:string;
  comparable:boolean;
}
const basisNames={manual:"手动录入",correction:"人工更正",repeat:"重复测量",hplc:"HPLC 定量",table:"实测表格"};
export function readingOrigin(state:StudyRounds,id:string,objectives:ResultKey[]){
  const byMetric=state.origins?.[id];
  const link=state.linked?.find(l=>l.run===id);
  const origins=[...new Set(objectives.map(k=>byMetric?.[k]??(link?"hplc":undefined)))];
  if(origins.length!==1)return {text:"多种来源",key:""};
  const kind=origins[0];
  if(!kind)return {text:"旧记录 · 方法待核对",key:""};
  if(kind==="hplc"){
    if(!link)return {text:"HPLC 来源缺失",key:""};
    return {text:"HPLC · "+(link.product||"底物")+" · 修订 "+link.revision,
      key:JSON.stringify([kind,link.batchID,link.revision,link.product,link.method])};
  }
  return {text:basisNames[kind],key:kind==="correction"?"manual":kind};
}

export function signedPoints(delta:number){
  const n=Number(delta.toFixed(4));
  return (n>0?"+":"")+n+" 个百分点";
}

type Cohort={objectives:ResultKey[];ids:string[];units:string};
const unique=(values:string[])=>[...new Set(values)];

/** An observation belongs to the round where its condition was first proposed.
 * Never infer round membership by parsing a user-supplied sample number. */
export function cohorts(topic:StudyTopic) {
  const out=new Map<number,Cohort>();
  const included=new Set<string>();
  const put=(round:number,ids:string[],objectives:ResultKey[],columns:string[])=>{
    const fresh=ids.filter(id=>!included.has(id));
    if(!fresh.length)return;
    fresh.forEach(id=>included.add(id));
    const prev=out.get(round);
    out.set(round,{objectives,ids:[...(prev?.ids??[]),...fresh],units:JSON.stringify(columns)});
  };
  const keys=topic.plan.brief?metricKeys(topic.plan.brief.metric):topic.objectives;
  if(topic.matrix)put(1,topic.matrix.rows.map(r=>r.id),keys,topic.matrix.columns);
  for(const m of topic.messages){
    const r=m.study?.rounds;
    if(!r)continue;
    if(!out.size&&r.inferred)
      put(1,r.samples.map(s=>s.id).filter(id=>!r.proposed?.includes(id)),r.objectives,r.columns);
    if(r.proposed?.length)put(r.round,r.proposed,r.objectives,r.columns);
  }
  return out;
}

export function compareRounds(topic:StudyTopic,excluded:ReadonlySet<string>=new Set()):RoundSummary[]{
  const state=topic.rounds;
  const source=cohorts(topic);
  const records:RoundSummary[]=[];
  if(!state||topic.detached)return [];
  const observed=state.observed.filter(o=>!excluded.has(o.id));
  let previousKey="",previousUnits="";
  for(const [round,group] of [...source].sort(([a],[b])=>a-b)){
    const {objectives,ids,units}=group;
    const valid=observed.filter(o=>usableReading(o,objectives));
    const entries=valid.filter(o=>ids.includes(o.id));
    const {best,ties}=rankMeasured(entries,objectives,valid);
    const basis=entries.map(o=>readingOrigin(state,o.id,objectives));
    const methods=unique(basis.map(x=>x.key));
    const key=methods.length===1?methods[0]:"";
    const names=unique(basis.map(o=>o.text));
    const prior=records.at(-1);
    let change="基线",comparable=false;
    if(!best)change=ids.some(id=>excluded.has(id))?"来源待核对":"尚无实测";
    else if(prior){
      if(!prior.best||round!==prior.round+1)change="缺少上一轮可比实测";
      else if(prior.objectives.join()!==objectives.join())change="目标不同，暂不比较";
      else if(previousUnits!==units||units!==JSON.stringify(state.columns))change="变量或单位不同，暂不比较";
      else if(!key||!previousKey||previousKey!==key)change="测量来源或方法不同，待核对口径";
      else if([...prior.ids,...ids].some(id=>excluded.has(id)))change="来源有修订，待复核";
      else {
        comparable=true;
        change=objectives.map(k=>(objectives.length>1?resultLabels[k]+" ":"")+
          signedPoints(best.metrics[k]!-prior.best!.metrics[k]!)).join("，");
      }
    }
    records.push({round,ids,objectives,count:entries.length,best,ties,change,comparable,
      basis:names.length>1?"多种来源":names[0]??"—"});
    previousKey=key;
    previousUnits=units;
  }
  return records;
}

export function compareText(topic:StudyTopic,excluded?:ReadonlySet<string>){
  const rounds=compareRounds(topic,excluded);
  if(!rounds.length)return "缺少可追溯的轮次或实测数据。";
  return rounds.map(r=>"第 "+r.round+" 轮 · "+metricLabel(r.objectives)+" · 有效 "+r.count+" / "+r.ids.length+" 组"+
    (r.best?" · "+r.best.id+" "+measuredText(r.best,r.objectives):"")+" · "+r.change).join("\n\n");
}
