import { hplcMean, hplcStandardDeviation } from "../../shared/hplc/curve-assistant";
import type { HplcTrendSample, HplcTrendSeries } from "../../shared/hplc/trends";

/** Group only measured values. The row indexes still refer to the original sheet. */
export function groupTrendValues(samples:readonly HplcTrendSample[], values:readonly HplcTrendSeries[],
  inferred:readonly (string|undefined)[], includeExcluded:boolean) {
  const indexes=new Map<string,number[]>();
  const explicit=samples.some(s=>s.group && s.group!=="未分组");
  samples.forEach((sample,i)=>{
    if(sample.excluded&&!includeExcluded)return;
    const label=(explicit?sample.group:inferred[i])||"未分组";
    const list=indexes.get(label)??[];
    list.push(i);
    indexes.set(label,list);
  });
  const rows=Array.from(indexes,([label,indices])=>({
    label,
    values:values.map(series=>{
      const numbers=indices.map(i=>series.values[i]).filter((n):n is number=>typeof n==="number"&&Number.isFinite(n));
      return {value:hplcMean(numbers),n:numbers.length,sd:numbers.length>1?hplcStandardDeviation(numbers):undefined};
    }),
  }));
  return {rows,explicit};
}
