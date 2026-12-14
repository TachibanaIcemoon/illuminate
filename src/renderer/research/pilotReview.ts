import { hmfVersion, pilotRows } from "./hmfPilot";
import type { ResearchMessage } from "./types";
import type { StudyRecord } from "./studyRoute";
import { checkReadings, readTrialTable, type SampleReading, type TrialInput } from "./trialReadings";

export interface FeasibilityReadings {
  planID:string;
  observed:SampleReading[];
}

export const pilotMatrix={
  columns:["时间 (min)"],
  rows:pilotRows.filter(row=>!/-SOL-|-MAT-/.test(row.id)).map(r=>({id:r.id,settings:[String(r.min)]})),
};

export function activePilot(messages:readonly ResearchMessage[]){
  const index=messages.findLastIndex(m=>m.state==="complete" && m.study && m.study.kind!=="review");
  const plan=messages[index];
  if(plan?.study?.pilot!==hmfVersion || plan.study.matrix) return;
  const last=messages.slice(index+1).findLast(m=>m.state==="complete" && m.study?.pilotData?.planID===plan.id);
  return {id:plan.id,goal:plan.study.goal,observed:last?.study?.pilotData?.observed??[],localOnly:plan.study.localOnly};
}

export function readPilotText(text:string):TrialInput|undefined{
  const input=text.normalize("NFKC").replace(/[−–—]/g,"-");
  if(/假设|预计|理论产率|如果|预测|举例|不是实测|别记录|预期|assuming|target yield/i.test(input))return;
  if(input.includes("\n") && /样品编号.*产率/.test(input.split("\n")[0]))
    return readTrialTable(input.split(/\r?\n/).map(line=>line.split(/[\t,]/)),pilotMatrix);
  const ids=[...input.matchAll(/\b([AB]-[A-Z]+-\d{3})/gi)];
  if(!ids.length || !/产率|收率|yield|[0-9]\s*%/i.test(input))return;
  const entries:SampleReading[]=[];
  const issues:string[]=[];
  ids.forEach((m,i)=>{
    const id=m[1].toUpperCase();
    const part=input.slice(m.index!+m[0].length,ids[i+1]?.index);
    if (/-MAT-|-SOL-/.test(id)) { issues.push(id+" 为基质或溶剂空白，不能按 DFF 产率录入。"); return; }
    if (/FDCA|HMFCA|FFCA|峰面积|浓度|转化率|选择性/.test(part) && !/DFF\s*(产率|收率)/i.test(part)) {
      issues.push(id+" 需要标明 DFF 产率，请分开填写不同指标。");return;
    }
    const value=part.match(/(?:DFF\s*)?(?:产率|收率|yield)\s*(?:为|是|:|=|改为)?\s*([+-]?\d+(?:\.\d+)?)\s*%/i) ??
      part.match(/^\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)\s*%/);
    if(!value)issues.push("请明确填写 "+id+" 的 DFF 产率（%）。");
    else entries.push({id,metrics:{yieldPct:Number(value[1])}});
  });
  return {entries,issues,correction:/更正|更改|修正/.test(text),replicate:/复测|重复测定/.test(text)};
}

export function checkPilot(previous:NonNullable<ReturnType<typeof activePilot>>,input:TrialInput,source:string){
  const checked=checkReadings(input,pilotMatrix.rows,previous.observed);
  const study:StudyRecord={
    kind:"review",goal:previous.goal,steps:[],sources:[],localOnly:previous.localOnly,
    notices:["数据来源 · "+source,"时间序列与缺组分对照单列，不用于训练条件优化模型。"],
    pending:checked.issues,
  };
  if (checked.issues.length || !checked.entries.length) return {study,content:"这次读数暂未纳入，原有小试记录不变。"};
  const values=[...previous.observed.filter(r=>!checked.entries.some(item=>r.id===item.id)),...checked.entries];
  study.pilotData={planID:previous.id,observed:values};
  for(const block of ["A","B"]){
    const readings=values.filter(r=>r.id.startsWith(block+"-")).sort((a,b)=>a.id.localeCompare(b.id));
    if(!readings.length)continue;
    const details=(match:boolean)=>readings.filter(r=>r.id.includes("-FULL-")===match)
      .map(r=>r.id+" "+Number((r.metrics.yieldPct??0).toFixed(4))+"%").join("、");
    if(details(true))study.steps.push(block+" 批完整体系 · "+details(true));
    if(details(false))study.steps.push(block+" 批对照 · "+details(false));
    const missing=pilotMatrix.rows.filter(r=>r.id.startsWith(block+"-")&&!readings.some(item=>item.id===r.id));
    if(missing.length)study.pending.push("尚缺 "+missing.map(r=>r.id).join("、")+"。");
  }
  study.steps.push("先比较同批起点、终点与对照，再复核独立批次、定量限和测量误差。需继续寻优时，请给出允许筛选的变量范围。");
  return {study,content:"本次核对 "+checked.entries.length+" 个编号，累计记录 "+values.length+" 个小试样品的 DFF 表观产率。未扣除起点值。"};
}
