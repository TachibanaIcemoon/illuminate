import type { ResultKey, SampleReading } from "./trialReadings";

/** Same equal-weight min/max normalization for the optimizer summary and each measured cohort.
 * Use a common reference set when comparing several rounds of the same experiment. */
export function rankMeasured(entries:SampleReading[],keys:ResultKey[],reference=entries) {
  if(!keys.length||!entries.length||!reference.length)return {best:undefined,ties:0};
  const scales=keys.map(key=>{
    const values=reference.map(o=>o.metrics[key]!);
    const min=Math.min(...values);
    return {key,min,width:Math.max(...values)-min};
  });
  const scores=entries.map(r=>scales.reduce((sum,{key,min,width})=>
    sum+(width>0?(r.metrics[key]!-min)/width:0),0));
  const max=Math.max(...scores);
  return {best:entries[scores.indexOf(max)],ties:scores.filter(v=>v===max).length};
}
