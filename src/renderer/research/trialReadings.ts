import type { RunRow, StudyMatrix } from "./studyRoute";

export const resultLabels = {
  yieldPct: "产率", selectivityPct: "选择性", conversionPct: "转化率",
} as const;
export type ResultKey = keyof typeof resultLabels;
export type Readings = Partial<Record<ResultKey, number>>;

// A chat can hold several independent experiments. Keep each entry form separate.
// Keep these strings out of saved conversations, model prompts and numeric analysis.
export function createReadingDrafts() {
  const drafts = new Map<string, Map<string,Record<string,string>>>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(fn => fn());
  const get = (threadID:string, sourceID:string) => {
    return drafts.get(threadID)?.get(sourceID);
  };
  return {
    get,
    subscribe(fn:()=>void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    edit(threadID:string, sourceID:string, field:string, value:string) {
      const values = {...get(threadID, sourceID)};
      if (value !== "") values[field] = value;
      else delete values[field];
      const cache=drafts.get(threadID)??new Map();
      if(Object.keys(values).length)cache.set(sourceID,values);
      else cache.delete(sourceID);
      if(cache.size)drafts.set(threadID,cache);
      else drafts.delete(threadID);
      notify();
    },
    advance(threadID:string,from:string,to:string,observed:SampleReading[]) {
      // A partial HPLC or chat update must not throw away other unsent values.
      const cache=drafts.get(threadID);
      const previous=cache?.get(from);
      if(!cache||!previous||from===to)return;
      const values={...previous};
      for(const row of observed)for(const key of Object.keys(row.metrics) as ResultKey[]){
        if(row.metrics[key]!==undefined)delete values[row.id+key];
      }
      cache.delete(from);
      if(Object.keys(values).length)cache.set(to,{...values,...cache.get(to)});
      if(!cache.size)drafts.delete(threadID);
      notify();
    },
    clear(threadID:string,sourceID?:string) {
      const cache=drafts.get(threadID);
      if(!cache)return;
      if(sourceID && !cache.delete(sourceID))return;
      if(!sourceID||!cache.size)drafts.delete(threadID);
      notify();
    },
  };
}

export interface SampleReading {
  id: string;
  metrics: Readings;
  replicates?: Partial<Record<ResultKey,number[]>>;
}
export interface TrialInput {
  entries: SampleReading[];
  issues: string[];
  correction?: boolean;
  replicate?: boolean;
  inferred?: StudyMatrix;
}

const fields = /(产率|收率|得率|选择性|转化率|转化|yield|selectivity|conversion)/i;
const labelMap = (label: string): ResultKey => /选择性|selectivity/i.test(label)
  ? "selectivityPct" : /转化|conversion/i.test(label) ? "conversionPct" : "yieldPct";

export function sampleKey(id: string) {
  const m = id.trim().toUpperCase().match(/^R\s*(\d+)[-_\s]+0*(\d+)$/);
  return m ? "R" + Number(m[1]) + "-" + String(Number(m[2])).padStart(2,"0") : id.trim().toUpperCase();
}

export function checkReadings(data: TrialInput, runs: readonly RunRow[], history: SampleReading[] = []) {
  const issues = [...data.issues];
  const entries: SampleReading[] = [];
  for (const entry of data.entries) {
    const id = sampleKey(entry.id);
    const match = runs.find(row => sampleKey(row.id) === id);
    if (!match) { issues.push("当前条件表中没有 " + id + "，请核对批次和样品编号。"); continue; }
    if (entries.some(row=>row.id === match.id)) { issues.push(id + " 出现了两次，请核对重复测量。"); continue; }
    const values = Object.values(entry.metrics);
    if (!values.length || values.some(value=>!Number.isFinite(value) || value < 0 || value > 100) ||
        Object.values(entry.replicates??{}).flat().some(value=>!Number.isFinite(value) || value < 0 || value > 100)) {
      issues.push(id + " 缺少有效百分数或超出了 0–100% 的范围。"); continue;
    }
    const prior = history.find(row=>row.id === match.id);
    const previous = prior?.metrics;
    if (previous && !data.correction && !data.replicate && (Object.keys(entry.metrics) as ResultKey[]).some(key =>
      previous[key] !== undefined && previous[key] !== entry.metrics[key])) {
      issues.push(id + " 与上次记录不一致。如需修订，请明确写“更正 " + id + " 产率为 …%”。");
      continue;
    }
    const metrics={...previous,...entry.metrics};
    const replicates={...prior?.replicates};
    for(const key of Object.keys(entry.metrics) as ResultKey[]) {
      if(data.replicate) {
        const prev=replicates[key] ?? (previous?.[key]===undefined ? [] : [previous[key]!]);
        const all=[...prev,...(entry.replicates?.[key] ?? [entry.metrics[key]!])];
        if(all.length>64) { issues.push(id+" 的重复测定超过 64 次，请按独立实验分批比较。"); continue; }
        replicates[key]=all;
        metrics[key]=all.reduce((sum,value)=>sum+value,0)/all.length;
      } else if(data.correction) delete replicates[key];
    }
    entries.push({ id: match.id, metrics, ...(Object.keys(replicates).length?{replicates}:{}) });
  }
  // A malformed row must never silently disappear from an apparently valid batch.
  return { entries: issues.length ? [] : entries, issues: [...new Set(issues)].slice(0, 6) };
}

function readOne(text: string, implied?: ResultKey): Readings {
  const output: Readings = {};
  const items = text.matchAll(/(产率|收率|得率|选择性|转化率|转化|yield|selectivity|conversion)(?:\s*(?:是|为|约|改为|更正为|变为|[:=]|is))*\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*%?(?![\d.])/gi);
  for (const item of items) {
    const key = labelMap(item[1]);
    output[key] = output[key] === undefined ? Number(item[2]) : NaN;
  }
  if (Object.keys(output).length) return output;
  const reverse = text.match(/([+-]?\d+(?:\.\d+)?)\s*%\s*(产率|收率|得率|选择性|转化率|yield|selectivity|conversion)/i);
  if (reverse) return { [labelMap(reverse[2])]: Number(reverse[1]) };
  if (/峰面积|浓度|吸光|保留时间|误差|area|mg\s*\/|留存|质量分数|转化|纯度|选择性|产率|收率|得率/i.test(text)) return {};
  const plain = text.match(/^\s*[:=,]?\s*(?:为|是|改为|测得)?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(%|(?=[,;。\s]|$))/);
  if (!plain || (!implied && !plain[2])) return {};
  return { [implied ?? "yieldPct"]: Number(plain[1]) };
}

export function readTrialTable(rows: readonly (readonly string[])[], matrix: StudyMatrix): TrialInput | undefined {
  const headings = rows[0]?.map(s=>s.normalize("NFKC").trim()) ?? [];
  const ix = headings.findIndex(v=>/^(?:样品(?:编号|号|名称)?|编号|实验编号|sample(?:[ _-]?(?:name|id|no))?|id|run)$/i.test(v));
  const measurement = headings.flatMap((s,i) => {
    const m = s.match(fields);
    return m && !/预计|预测|目标|理论|predicted|target|peak|峰面积/i.test(s) ? [{i,key:labelMap(m[1])}] : [];
  });
  if (ix === -1 || !measurement.length) return;
  const issues: string[] = [];
  if (rows.length>1001) return {entries:[],issues:["此记录表超过 1,000 行，请分批核对样品编号。"]};
  if (new Set(measurement.map(({key})=>key)).size !== measurement.length)
    issues.push("同一指标对应多列。请保留目标产物对应的一列，或注明要分析的产物。");
  const entries: SampleReading[] = [];
  for (const row of rows.slice(1)) {
    if (!row?.some(s=>s?.trim())) continue;
    const id = row[ix]?.trim() ?? "";
    const metrics: Readings = {};
    for (const { i, key } of measurement) {
      const raw = row[i]?.normalize("NFKC").trim();
      if (!raw) continue;
      metrics[key] = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?$/.test(raw) ? Number(raw.replace("%","")) : NaN;
    }
    if (!Object.keys(metrics).length) continue;
    const run = matrix.rows.find(r => sampleKey(r.id) === sampleKey(id));
    if (run) {
      // Refuse a spreadsheet bearing an edited set point or a changed unit.
      matrix.columns.forEach((column,index)=>{
        const normalized=column.normalize("NFKC");
        const name=normalized.replace(/ \([^()]+\)$/,""), unit=normalized.slice(name.length).trim().slice(1,-1).toLowerCase();
        const position=headings.findIndex(h=>h.startsWith(name) && (!h.slice(name.length) || /^[\s(]/.test(h.slice(name.length))));
        if (position<0) return;
        const units=headings[position].slice(name.length).trim().match(/^\(([^()]+)\)$/)?.[1]?.toLowerCase();
        const value=row[position]?.trim();
        const expected = run.settings[index];
        if (!value || units && units!==unit || (Number.isFinite(Number(expected)) ? Number(value)!==Number(expected) : value!==expected))
          issues.push(id+" 的"+name+"或单位与原条件表不一致，请核对后再回填。");
      });
    }
    entries.push({ id, metrics });
  }
  return entries.length ? { entries, issues } : undefined;
}

/** Only infer a design when headings name measured responses and known, numeric
 * axes. Do not fit arbitrary numeric columns, identifiers or forecast values. */
export function reportedTable(rows: string[][]):TrialInput|undefined {
  if(rows.length<2 || rows.length>65) return;
  const headings=rows[0].map(v=>v.trim().normalize("NFKC"));
  const identity=headings.findIndex(s=>/^(?:样品(?:编号|名称)?|编号|实验编号|sample(?:[ _-]?(?:name|id))?|id|run)$/i.test(s));
  const axes=headings.flatMap((s,i)=>{
    if (/^(?:温度|反应温度|temperature|temp)\s*(?:[/(]?\s*°?C\)?)?$/i.test(s)) return [{i,name:"温度 (°C)"}];
    if (/^(?:时间|反应时间|time)\s*[/(]?\s*(?:h|小时|min|分钟)\)?$/i.test(s))
      return [{i,name:/min|分钟/i.test(s)?"时间 (min)":"时间 (h)"}];
    if (/^(?:催化剂用量|loading)\s*[/(]?\s*mol\s*%\)?$/i.test(s)) return [{i,name:"催化剂用量 (mol%)"}];
    if (/^(?:波长|wavelength)\s*[/(]?\s*nm\)?$/i.test(s)) return [{i,name:"波长 (nm)"}];
    return [];
  });
  if (!headings.some(s=>fields.test(s)) || !axes.length || new Set(axes.map(a=>a.name)).size!==axes.length) return;
  const populated=rows.slice(1).filter(r=>r.some(v=>v.trim()));
  const matrix:StudyMatrix={columns:axes.map(a=>a.name), rows:populated.map((row,i)=>({
    id:identity<0?"R1-"+String(i+1).padStart(2,"0"):row[identity]?.trim()??"",
    settings:axes.map(a=>row[a.i]?.trim()??""),
  }))};
  if(matrix.rows.some(row=>!row.id || !/^[\p{L}\d][\p{L}\d._-]{0,62}$/u.test(row.id) ||
      row.settings.some(v=>!v||!Number.isFinite(Number(v))))) return;
  const identified=identity<0 ? [["样品编号",...headings],...populated.map((r,i)=>[matrix.rows[i].id,...r])] : rows;
  const values=readTrialTable(identified,matrix);
  if(values) return {...values,inferred:matrix};
}

/** A user can report actual conditions before a plan exists. Only extract the stated axes. */
function observedConditions(text: string): TrialInput | undefined {
  const parts = text.split(/[;\n。]|,\s*(?=(?:温度)?\s*-?\d+(?:\.\d+)?\s*(?:°\s*C|度|摄氏度))/i);
  const entries: SampleReading[] = [];
  const rows: RunRow[] = [];
  let columns: string[] = [];
  for (const part of parts) {
    const temp = part.match(/(-?\d+(?:\.\d+)?)\s*(?:°\s*C|度|摄氏度)/i);
    const time = part.match(/(\d+(?:\.\d+)?)\s*(小时|分钟|h(?:ours?)?\b|min(?:utes?)?\b)/i);
    if ((!temp && !time) || !fields.test(part)) continue;
    const metrics = readOne(part);
    if (!Object.keys(metrics).length) continue;
    const labels = [...(temp ? ["温度 (°C)"] : []), ...(time ? ["时间 (h)"] : [])];
    if (columns.length && columns.join("|") !== labels.join("|")) return {entries:[],issues:["各条记录的条件列不一致，请逐行给出相同的变量。"]};
    columns = labels;
    const id = "R1-" + String(entries.length+1).padStart(2,"0");
    const settings = [...(temp ? [String(Number(temp[1]))] : []), ...(time ? [String(Number((Number(time[1])/(/min|分钟/i.test(time[2])?60:1)).toPrecision(8)))] : [])];
    entries.push({id,metrics});
    rows.push({id,settings});
  }
  return rows.length && rows.length <= 64 ? {entries, issues:[], inferred:{columns,rows}} : undefined;
}

export function readTrialText(input: string, matrix?: StudyMatrix, known: SampleReading[] = []): TrialInput | undefined {
  const text = input.normalize("NFKC").replace(/[−–—]/g,"-").trim();
  if (!text || /假设|预期|预计|理论产率|预测|举例|假如|若是|如果|不是实测|不(?:要|用)记录|比如|目标(?:产率|收率)|假定|希望达到|能否达到|能达到|是否能|assuming|expected|predict|example|target yield/i.test(text)) return;
  const lines = text.split(/\r?\n/);
  const table = matrix && lines.length > 1 && /[,\t]/.test(lines[0])
    ? readTrialTable(lines.map(l => l.split(l.includes("\t") ? "\t" : ",").map(v=>v.trim().replace(/^"|"$/g,""))),matrix)
    : undefined;
  if (table && matrix) return table;
  const correction = /更正|修正|纠正|修订|更改为|改为|改成|写错|correct(?:ion)?|replace/i.test(text);
  const ids = [...text.matchAll(/(?<![a-z0-9])(?:[Rr]\s*(\d{1,3})[-_]\s*(\d{1,3})(?![0-9])|(?:样品|第)?\s*(\d{1,2})\s*号|第\s*([一二三四五六七八九十]|\d{1,2})\s*组)/gi)];
  if (!matrix) {
    if (!ids.length && /实测|测得|实验结果|得到|做了|结果是|measured|observed|\d\s*%/.test(text) &&
      !/目标(?:产率|收率)|\d\s*(?:到|至|~|-)\s*\d/.test(text)) return observedConditions(text);
    return;
  }
  const open = matrix.rows.filter(r=>!known.some(k=>k.id===r.id));
  if (ids.length) {
    const currentRound=open[0]?.id.split("-")[0] ?? matrix.rows.at(-1)?.id.split("-")[0];
    const inRound=matrix.rows.filter(row=>row.id.split("-")[0]===currentRound);
    const prefix = text.slice(0,ids[0].index);
    const label = prefix.match(fields)?.[0];
    if (!/\d/.test(text.replace(/[Rr]\s*\d+[-_]\s*\d+|\d+\s*号|第\s*\d+\s*组/g,"")) ||
        (!fields.test(text) && !/\d\s*%/.test(text))) return;
    const replicate=!correction && /复测|重复测|独立重复|重复实验|又做了|复验|replicat|retest/i.test(text);
    const entries: SampleReading[] = [];
    for (const [i,m] of ids.entries()) {
      const ordinal=Number(m[3] ?? m[4]) || "一二三四五六七八九十".indexOf(m[4])+1;
      const raw = m[3] || m[4] ? inRound[ordinal-1]?.id ?? "未知编号" : "R"+m[1]+"-"+m[2];
      const body = text.slice(m.index!+m[0].length,ids[i+1]?.index);
      if (/^\s*(?:(?:产率|选择性|转化率)\s*%\s*[,，]?\s*)+$/.test(body)) continue;
      const assigned=matrix.rows.find(row=>sampleKey(row.id)===sampleKey(raw));
      if (assigned) {
        const temp=body.match(/(-?\d+(?:\.\d+)?)\s*(?:°\s*C|摄氏度|度)/i);
        const time=body.match(/(\d+(?:\.\d+)?)\s*(小时|分钟|h(?:ours?)?\b|min(?:utes?)?\b)/i);
        const mismatch=matrix.columns.some((name,index)=>{
          if (temp && name.startsWith("温度"))return Number(temp[1])!==Number(assigned.settings[index]);
          if (time && name.startsWith("时间")) {
            const mins=Number(time[1])*(/min|分钟/i.test(time[2])?1:60);
            return Math.abs(mins - Number(assigned.settings[index])*(name.includes("min")?1:60))>1e-5;
          }
          return false;
        });
        if(mismatch)return {entries:[],issues:[assigned.id+" 的实测条件与原表不同。请核对编号和条件后再回填。"]};
      }
      if (replicate) {
        const seq=body.match(/(产率|收率|得率|选择性|转化率|yield|selectivity|conversion)(?:分别|依次)?\s*[为是:=]?\s*([+-]?\d[\d.%\s,、;和及+-]*)/i);
        const readings=seq?.[2].match(/[+-]?\d+(?:\.\d+)?/g)?.map(Number);
        if(seq && readings?.length && !fields.test(body.slice((seq.index??0)+seq[0].length))) {
          const key=labelMap(seq[1]);
          entries.push({id:sampleKey(raw),metrics:{[key]:readings[0]},replicates:{[key]:readings}});
          continue;
        }
      }
      const metrics = readOne(body, label ? labelMap(label) : undefined);
      entries.push({id:sampleKey(raw),metrics});
    }
    return {entries,issues:entries.length?[]:["请在样品编号后输入实测百分数。"],correction,replicate};
  }
  const ordered = text.match(/(产率|收率|得率|选择性|转化率|yield|selectivity|conversion)\s*(?:依次|分别|按顺序)?\s*(?:是这几组|是|为|:|=)?\s*([+-]?\d[\d.%\s,、;和及+-]*)/i);
  if (ordered && open.length && (/分别|依次|按顺序|实测|测得|实验结果|按编号/.test(text) || open.length===1 && /%/.test(ordered[2]))) {
    const values = ordered[2].match(/[+-]?\d+(?:\.\d+)?/g) ?? [];
    if (values.length !== open.length || /°C|小时|分钟|\d\s*h\b/i.test(text)) return {entries:[],issues:["待回填的组数与数值不匹配。请用样品编号逐条给出实测值。"]};
    const key = labelMap(ordered[1]);
    return { entries: open.map((row,i)=>({id:row.id,metrics:{[key]:Number(values[i])}})),issues:[] };
  }
}
