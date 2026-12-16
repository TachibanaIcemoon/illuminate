import { datasetFromHplcBatch, datasetFromTrendInput } from "../../shared/hplc/curve-assistant";
import type { HplcBatch, HplcResult } from "../../shared/hplc/types";
import type { HplcStatisticsPresetInput } from "../../shared/hplc/statistics-layout";
import type { HplcTrendIndicator, HplcTrendSeries } from "../../shared/hplc/trends";

// Remap each column by report ID, never by the row's position on the current page.
export function batchTrendSelection(batches:HplcBatch[], rows:{batch:HplcBatch;sample:HplcResult}[], preset?:HplcStatisticsPresetInput) {
  const sets=batches.map(batch=>datasetFromHplcBatch(batch,preset));
  const positions=new Map(rows.map(({batch,sample},index)=>[batch.id+":"+sample.id,index]));
  const columns=new Map<string,{indicator:HplcTrendIndicator;series:Map<string,HplcTrendSeries>}>();
  for(const [index,set] of sets.entries()){
    const locations=set.samples.map(sample=>positions.get(batches[index].id+":"+sample.id));
    for(const indicator of set.indicators) {
      let target=columns.get(indicator.id);
      if(!target){
        target={indicator:{...indicator,series:[]},series:new Map()};
        columns.set(indicator.id,target);
      }
      for(const series of indicator.series){
        const key=sets.length>1 ? series.compound??series.title : series.id;
        let dest=target.series.get(key);
        if(!dest){
          dest={...series,id:key,values:Array(rows.length).fill(undefined)};
          target.series.set(key,dest);
          target.indicator.series.push(dest);
        }
        const values=dest.values;
        locations.forEach((position,i)=>{if(position!==undefined)values[position]=series.values[i];});
      }
    }
  }
  const numbers=new Map(batches.map((b,i)=>[b.id,i+1]));
  const samples=rows.map(({batch,sample})=>({
    id:batch.id+":"+sample.id,label:sets.length>1?sample.sample+" ["+numbers.get(batch.id)+"]":sample.sample,
    detail:sets.length>1?batch.name:undefined,path:sample.path,group:sample.group,
    excluded:sample.excluded || !!batch.config.reviews[sample.id]?.excluded,
  }));
  const indicators=Array.from(columns.values(),item=>item.indicator);
  const title=sets.length===1?sets[0].title:sets.length+" 个批次";
  const dataset=datasetFromTrendInput({id:batches.map(b=>b.id).join(":"),title,sourceKind:"batch",samples,indicators});
  if(sets.length===1){
    dataset.compounds=sets[0].compounds;
    dataset.indicators=sets[0].indicators.map((item,i)=>({...item,series:indicators[i].series}));
  }
  return {samples,indicators,dataset};
}
