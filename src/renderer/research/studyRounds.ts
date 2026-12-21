import { rankMeasured } from "./measuredRanking";
import { optimizeReaction, type Observation } from "../../shared/reaction/optimizer";
import { conditionKey } from "../../shared/reaction/space";
import type { HplcBatch } from "../../shared/hplc/types";
import { assessBatch, exactLinks, readLinks, type ExperimentLink, type LinkedResult } from "./hplcStudyLink";
import { targetIn } from "./studyOptimization";
import { maxAxes, metricKeys, screeningPool, valuesOf, type GoalMetric } from "./screening";
import type { RunRow, StudyMatrix, StudyRecord } from "./studyRoute";
import type { ResearchMessage } from "./types";
import { checkReadings, readTrialText, resultLabels, sampleKey, type SampleReading, type TrialInput, type ResultKey } from "./trialReadings";

export interface StudyRounds {
  planID: string;
  columns: string[];
  samples: RunRow[];
  observed: SampleReading[];
  round: number;
  objectives: ResultKey[];
  best?: string;
  strategy: "waiting" | "explore" | "model" | "verify" | "review";
  /** Pending rows are never observations. */
  proposed?: string[];
  expectedImprovement?: Record<string,number>;
  pareto?: string[];
  modelSize?: number;
  /** Snapshot of the optimizer selection. Suggestions are never measurements. */
  selection?: {
    trainingIDs:string[];
    independent:number;
    candidates:number;
    strategy:"initial-exploration"|"matern-ei";
  };
  inferred?: boolean;
  conclusion?: boolean;
  source: string;
  linked?:LinkedResult[];
  /** Last explicit source per metric of each run. Legacy records can be reported as unknown. */
  origins?: Record<string,Partial<Record<ResultKey,"manual"|"table"|"hplc"|"correction"|"repeat">>>;
}

export interface ActiveDesign {
  plan: StudyRecord;
  id: string;
  matrix: StudyMatrix;
  rounds?: StudyRounds;
}

// A literature lookup is its own topic for unqualified chat input. Buttons
// inside a specific experiment explicitly refer to that experiment instead.
export const experimentMessages = (messages:readonly ResearchMessage[]) =>
  messages.filter(m=>m.study?.kind!=="search");

export function trialDesign(messages: readonly ResearchMessage[]): ActiveDesign | undefined {
  let rounds: StudyRounds | undefined;
  for (let i=messages.length-1;i>=0;i--) {
    const { state, study, id } = messages[i];
    if (state !== "complete" || !study) continue;
    if (!rounds && study.rounds) rounds = study.rounds;
    if (study.kind === "study") {
      if (!study.matrix || rounds && rounds.planID !== id) return;
      return {plan: study, id, matrix: study.matrix, rounds};
    }
    // An independently reported table is its own plan. An unrelated search starts a new topic.
    if (rounds?.inferred && rounds.planID === id)
      return {plan: study, id, matrix:{columns:rounds.columns,rows:rounds.samples}, rounds};
    if (study.kind === "search") return;
  }
}

function objectiveKeys(text: string): ResultKey[] {
  const both = /多目标|兼顾|等权|同时优化|产率.{0,6}(?:和|及|与).{0,4}选择性|选择性.{0,6}(?:和|及|与).{0,4}产率/.test(text);
  if (both) return ["yieldPct","selectivityPct"];
  if (/优先.{0,6}选择性|选择性优先|最大化选择性|仅看选择性|只看选择性/i.test(text)) return ["selectivityPct"];
  if (/优先.{0,6}转化率|转化率优先|最大化转化率|仅看转化率|只看转化率/i.test(text)) return ["conversionPct"];
  return ["yieldPct"];
}

export function feedbackIntent(text: string, messages: ResearchMessage[], messageID: string) {
  const design = trialDesign(messages);
  const active = design?.rounds;
  const matrix = active ? {columns:active.columns, rows:active.samples} : design?.matrix;
  if (/^(?:请)?(?:不要|别|不用|假设|如果|帮我查|查找文献|搜索|翻译|解释一下|为什么|我想研究|我要研究|新课题|新的反应)/.test(text.trim())) return;
  const input = readTrialText(text, matrix, active?.observed);
  if (input?.inferred && !design) {
    const previous = messages.findLast(m=>m.state==="complete" && !!m.study)?.study;
    if (previous?.pilot) return;
    const plan: StudyRecord = { kind: "study", goal: previous?.kind === "study" ? previous.goal : "根据本次实测结果比较条件",
      localOnly: previous?.localOnly, steps:[], notices:[], pending:[], sources:[] };
    return {design:{plan, id:messageID, matrix: input.inferred}, input};
  }
  if (!design) return;
  if (input) return {design, input};
  if (active && /(?:下一轮|下一组|贝叶斯优化|继续优化|再做.{0,3}组|最优|最好|最佳|哪组|哪个条件|重新推荐|(?:优先|只看|兼顾).{0,8}(?:产率|转化率|选择性)|结果汇总|目前的结果|收尾|结束优化|汇总结果|阶段报告|总结实验|最终结论)/i.test(text) &&
    !/HPLC|色谱|复核批次|重新查|新体系|范围|假设|温度|时间|预测|举例|文献|设计/i.test(text))
    return {design, input:{entries:[],issues:[]} as TrialInput};
}

export function describeConditions(columns: string[], row: RunRow) {
  return columns.map((column,i) => column.includes(" (") ? column.replace(/ *\((.*)\)$/, " "+row.settings[i]+" $1") : column+" "+row.settings[i]).join("、");
}

function candidateSpace(columns: string[], rows: RunRow[], n: number) {
  // Interpolate only inside the original design. Bound cost, retain trade-offs, and never
  // propose a measured or pending combination under another sample ID.
  const levels = columns.length <= 2 ? (n < 5 ? 5 : 9) : columns.length === 3 ? 5 : 3;
  let points: Record<string, number>[] = [{}];
  for (let i=0; i<columns.length; i++) {
    const values = rows.map(row=>Number(row.settings[i]));
    const min = Math.min(...values), max = Math.max(...values);
    const axis = new Set(Array.from({length:levels}, (_,k)=>Number((min+(max-min)*k/(levels-1)).toPrecision(8))));
    points = points.flatMap(p=>Array.from(axis,x=>({...p,["x"+i]:x})));
  }
  return points.map(values=>({key:conditionKey(values),values}));
}

const labels = (keys: ResultKey[]) => keys.map(k=>resultLabels[k]).join("与");
export const formatMeasured = (entry: SampleReading) =>
  (Object.keys(resultLabels) as ResultKey[]).filter(k=>entry.metrics[k] !== undefined).map(k=>{
    const values=entry.replicates?.[k];
    const mean=entry.metrics[k]!;
    if (!values || values.length<2) return resultLabels[k]+" "+Number(mean.toFixed(4))+"%";
    const sd=Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/(values.length-1));
    return resultLabels[k]+"均值 "+Number(mean.toFixed(4))+"%（n="+values.length+"，样本标准差 "+Number(sd.toFixed(3))+" 个百分点）";
  }).join("，");

export function analyzeReadings(design: ActiveDesign, input: TrialInput, instruction: string, source: string,
  options: {recommend?:number; metric?:GoalMetric; final?:boolean; reviewOnly?:boolean; origin?:"manual"|"table"|"hplc"} = {}) {
  const {plan,matrix,rounds:previous} = design;
  const samples = (previous?.samples ?? matrix.rows).map(row=>({...row, settings:[...row.settings]}));
  const existing = previous?.observed ?? [];
  const checked = checkReadings(input, samples, existing);
  const issues = checked.issues;
  const observed = [...existing.filter(old=>!checked.entries.some(r=>r.id===old.id)), ...checked.entries];
  const requested = options.metric ? metricKeys(options.metric) :
    /(?:优先|只看|多目标|等权|同时优化|最大化|兼顾)/.test(instruction)
    ? objectiveKeys(instruction) : previous?.objectives ?? (plan.brief?metricKeys(plan.brief.metric):objectiveKeys(plan.goal));
  const rowValues = (row: RunRow) => valuesOf(row,matrix.axes);
  const columns = matrix.columns;
  const review: StudyRecord = {
    kind:"review", goal:plan.goal, relatedPlanID:design.id, sources:[], pending:issues, steps:[], localOnly:plan.localOnly,
    notices:["数据来源 · "+source+"。所有候选均为待复核的建议，未执行实验。"],
  };
  if (!columns.length || columns.length>maxAxes || samples.length>128 || !samples.length ||
    samples.some(r=>r.settings.length!==columns.length || r.settings.some((v,i)=>{
      const axis=matrix.axes?.[i];
      if(axis?.kind==="levels")return !axis.values.includes(v);
      return !v.trim() || !Number.isFinite(Number(v)) || (axis && (Number(v)<axis.min || Number(v)>axis.max));
    })) ||
    new Set(samples.map(s=>s.id)).size!==samples.length)
    issues.push("条件表无法唯一对应到有限数值，请检查样品编号和条件。");
  if (!observed.length && !issues.length) issues.push("还没有可用于比较的实测值。");
  if (issues.length) return {study:review, content:"本次记录暂未纳入，原有数据保持不变。"};
  const rounds: StudyRounds = {
    planID:design.id, columns, samples, observed, objectives:requested, source, linked:previous?.linked, inferred:!!input.inferred || previous?.inferred,
    strategy:"waiting", round:previous?.round ?? 1,
  };
  const origins={...previous?.origins};
  for(const incoming of checked.entries) {
    const origin=options.origin??(input.replicate?"repeat":input.correction?"correction":"manual");
    const values={...origins[incoming.id]};
    const raw=input.entries.find(e=>sampleKey(e.id)===sampleKey(incoming.id));
    for(const key of Object.keys(raw?.metrics??incoming.metrics) as ResultKey[])values[key]=origin;
    origins[incoming.id]=values;
  }
  rounds.origins=origins;
  review.rounds = rounds;
  const complete = observed.filter(s => requested.every(key=>s.metrics[key]!==undefined));
  const pending = samples.filter(row=>!complete.some(reading=>reading.id===row.id));
  const observations: Observation[] = complete.map(r=>({
    id:r.id, condition:rowValues(samples.find(row=>row.id===r.id)!), metrics:{...r.metrics},
  }));
  const normalized = requested.map(key=>complete.map(r=>r.metrics[key]!));
  const {best,ties}=rankMeasured(complete,requested);
  rounds.best = best?.id;
  const label = labels(requested) + (requested.length===1 ? "优先" : "等权");
  const summary = ["按"+label+"，已有 "+complete.length+" 组可比较的实测结果。"];
  if (best) {
    const row = samples.find(item=>item.id===best.id)!;
    summary.push("当前实测最佳为 "+best.id+"（"+describeConditions(columns,row)+"），"+formatMeasured(best)+"。");
    if (ties>1) summary.push("有 "+ties+" 组并列。");
  }
  if (input.correction) review.notices.push("已按本次更正计算，修改前的读数保留在此前消息。");
  if (input.replicate) review.steps.push("同一条件的复测按均值比较，保留各次读数，不把复测当成新的独立条件。",
    ...checked.entries.map(item=>item.id+" · "+formatMeasured(item)));
  if (rounds.inferred) review.notices.push("条件由实测记录提取。候选仅使用已观察到的范围，请先检查各组其他条件是否可比。");
  if (requested.length>1) review.notices.push("对各指标按实测范围归一化后等权比较。");
  if (best && (options.final || /收尾|结束优化|汇总(?:目前|当前|结果)|最终结论|阶段报告|总结实验|不再推荐|final report/i.test(instruction))) {
    rounds.conclusion=true;
    rounds.strategy="verify";
    const verify = requested.every(k=>(best.replicates?.[k]?.length??0)>=2);
    summary.push(verify ? "该组包含重复测定。" : "该组仍需独立复验。");
    review.steps.push("比较范围为本对话中编号与指标已核对的 "+complete.length+" 组条件。未测点不参与结论，无法据此证明全局最优。");
    if(pending.length)review.steps.push("未纳入 "+pending.map(r=>r.id).join("、")+"，原因是缺少可比的实测值。");
  } else if (pending.length) {
    review.pending.push("请补充 "+pending.map(r=>r.id).join("、")+" 的"+labels(requested)+"。");
    review.steps.push("保留已核对的读数，补齐本轮后再推荐新条件。");
  } else if (options.reviewOnly || (plan.brief && !options.recommend)) {
    rounds.strategy="review";
    const stats=requested.map((key,i)=>{
      const values=normalized[i];
      return resultLabels[key]+"平均 "+Number((values.reduce((s,n)=>s+n,0)/values.length).toFixed(2))+
        "%，范围 "+Number(Math.min(...values).toFixed(2))+"–"+Number(Math.max(...values).toFixed(2))+"%";
    });
    review.steps.push(stats.join("。")+"。");
    review.steps.push(complete.length<5 ? "实测条件不足 5 组。下一轮先做覆盖性补点，数据充分后再拟合贝叶斯模型。" :
      "可在已确认边界内用贝叶斯优化选取下一轮条件，或结束本轮并进一步分析实测数据。");
  } else {
    const seen = new Set(samples.map(r=>conditionKey(rowValues(r))));
    const available = (matrix.axes ? screeningPool(matrix.axes, matrix.rows.length) :
      candidateSpace(columns, matrix.rows, seen.size)).filter(v=>!seen.has(v.key));
    if (!available.length || samples.length >= 128 || seen.size !== samples.length) {
      rounds.strategy="verify";
      review.steps.push(seen.size !== samples.length ? "存在相同条件的重复记录，请先复核组内波动和样品身份。" :
        "当前范围没有可新增的网格点，请优先复验最佳条件，或给出允许调整的范围。");
    } else {
      const model = optimizeReaction({
        count: Math.min(128-samples.length,Math.max(1,Math.min(12,Math.trunc(options.recommend || 2))),available.length),
        objectives:requested.map(metric=>({metric,direction:"maximize" as const,weight:1})),
      },available,observations);
      rounds.strategy=model.strategy==="matern-ei"?"model":"explore";
      rounds.modelSize=model.modelConditions;
      rounds.selection={trainingIDs:[...model.trainingIds],independent:model.trainingConditions,
        candidates:available.length,strategy:model.strategy};
      rounds.round++;
      const next = model.recommendations.map((candidate,i)=>({
        id:"R"+rounds.round+"-"+String(i+1).padStart(2,"0"),
        settings:columns.map((_,j)=>String(candidate.values["x"+j])),
      }));
      rounds.samples.push(...next);
      rounds.proposed=next.map(r=>r.id);
      rounds.pareto=samples.filter(row=>model.paretoKeys.includes(conditionKey(rowValues(row)))).map(row=>row.id);
      if(rounds.strategy==="model")rounds.expectedImprovement=Object.fromEntries(model.recommendations.flatMap((point,i)=>
        point.expectedImprovement===undefined?[]:[[next[i].id,point.expectedImprovement]]));
      review.steps.push(rounds.strategy==="model"
        ? "用 "+model.modelConditions+" 组实测条件拟合高斯过程，在已给范围内按预期改进选点。"
        : "独立条件数或响应差异不足以拟合模型。先补测覆盖不足的区间。");
      summary.push("已给出第 "+rounds.round+" 轮的 "+next.length+" 组待验证条件。");
    }
  }
  review.steps.push("独立复验当前表现最好的条件与基线，记录误差。只有在相同目标、范围和测量方法下才能比较。");
  return { study:review, content:summary.join("") };
}

/** Only allow quantified product data after explicit approval and the normal batch QC gate. */
export function readingFromHplc(batch:HplcBatch,design:ActiveDesign,instruction:string,explicit?:ExperimentLink) {
  const brief=design.plan.brief;
  const target=brief ? brief.target : targetIn(design.plan.goal+"\n"+instruction);
  if(!(design.plan.saved||brief?.confirmedAt))return;
  const objectives=design.rounds?.objectives??(brief?metricKeys(brief.metric):objectiveKeys(design.plan.goal));
  const pending=(design.rounds?.samples??design.matrix.rows).filter(row=>
    !design.rounds?.observed.some(r=>r.id===row.id && objectives.every(k=>r.metrics[k]!==undefined)));
  if(!explicit && ((!target && objectives.some(k=>k!=="conversionPct")) || batch.importWarnings.length ||
    batch.analysis.warnings.some(w=>w.code!=="name-mismatch-reviewed") || !batch.analysis.results.length))return;
  const mapping=explicit??exactLinks(batch,pending,target??"",objectives);
  if(!explicit && mapping.pairs.length!==batch.analysis.results.length)return;
  try {
    const {entries,evidence}=readLinks(batch,pending,objectives,mapping,design.rounds?.linked);
    const output=analyzeReadings(design,{entries,issues:[]},instruction,"HPLC · "+batch.name,{origin:"hplc"});
    if(output.study.rounds){
      output.study.rounds.linked=[...(design.rounds?.linked??[]),...evidence];
      const included=new Set(evidence.map(item=>item.resultID));
      const omitted=assessBatch(batch,pending,mapping.product,objectives,design.rounds?.linked)
        .flatMap((c,index)=>included.has(c.row.id)?[]:[{sample:c.row.sample||"无编号",reason:"批次第 "+(index+1)+" 行 · "+(c.reasons.join("；")||"本次未选入")}]);
      for(const file of batch.files??[])if(["skipped","failed","duplicate"].includes(file.state))
        omitted.push({sample:file.path.split(/[\\/]/).at(-1)??"未知文件",reason:file.state==="duplicate"?"重复文件":"未取得可用定量结果"});
      if(omitted.length)output.study.omitted=omitted;
      output.study.notices.push((explicit?"已按人工核对的对应关系":"已按相同样品编号")+"纳入 "+entries.length+" 组 HPLC 实测值。");
    }
    return output;
  }catch(cause){
    if(explicit)throw cause;
    return;
  }
}

export function roundSheet(state: StudyRounds, blank=false) {
  const keys = Object.keys(resultLabels) as ResultKey[];
  const table = [["样品编号", ...state.columns,...keys.map(k=>resultLabels[k]+" (%)")]];
  const repeats=!blank && state.observed.some(d=>d.replicates);
  if(repeats) table[0].push("重复测量原值（%）");
  for (const row of state.samples) {
    const data = state.observed.find(r=>r.id===row.id);
    if (blank && data && state.objectives.every(k=>data.metrics[k]!=null)) continue;
    const values=[row.id,...row.settings,...keys.map(k=>blank?"":String(data?.metrics[k]??""))];
    if(repeats)values.push(keys.filter(k=>!!data?.replicates?.[k])
      .map(k=>resultLabels[k]+" "+data!.replicates![k]!.join("、")).join(" / "));
    table.push(values);
  }
  return table;
}
