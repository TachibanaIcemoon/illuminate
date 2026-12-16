import { describe, expect, it } from "vitest";
import { defaultHplcConfig, type HplcBatch } from "../../shared/hplc/types";
import { hplcSampleStatistics } from "../../shared/hplc/statistics";
import { batchTrendSelection } from "./batchTrendSelection";
import { groupTrendValues } from "./groupedTrends";
import { sampleExportSheet, sampleLayout } from "./HplcSampleStatistics";
import { exportSheet } from "./sheetExport";
import { readPreviewWorkbook } from "./workbookPreview";

function batch(id:string,amount:number):HplcBatch {
  return {id,name:"批次"+id,createdAt:"",schema:1,revision:0,files:[],reports:[],curves:[],references:[],importWarnings:[],audit:[],
    config:defaultHplcConfig([{id:"a",name:"产物甲",role:"product"},{id:"b",name:"底物乙",role:"substrate"}]),
    analysis:{warnings:[],results:[1,2].map(i=>({id:String(i),sample:"S"+i,fileID:"f"+i,path:"S"+i+".pdf",excluded:false,group:"组一",
      conversionPct:94,remainingPct:6,totalPeakArea:amount*i,
      measurements:[{analyteID:"a",compound:"产物甲",role:"product",state:"matched",yieldPct:amount*i},
        {analyteID:"b",compound:"底物乙",role:"substrate",state:"matched",concentrationMgMl:.51}],
    }))}};
}

describe("HPLC result selection",()=>{
  it("matches duplicate sample IDs across batches in visible row order and across filters",()=>{
    const a=batch("A",30),b=batch("B",45);
    const data=batchTrendSelection([a,b],[{batch:b,sample:b.analysis.results[1]},{batch:a,sample:a.analysis.results[1]},
      {batch:a,sample:a.analysis.results[0]}]);
    expect(data.samples.map(x=>x.label)).toEqual(["S2 [2]","S2 [1]","S1 [1]"]);
    expect(data.indicators.find(i=>i.id==="totalArea")?.series[0].values).toEqual([90,60,30]);
    expect(data.dataset.indicators.find(i=>i.id==="yield")?.series[0].values).toEqual([90,60,30]);
  });
  it("uses the visible substrate column and all selected numerical values in Excel",()=>{
    const data=hplcSampleStatistics([batch("A",61)]);
    const layout=sampleLayout(data,"conversion");
    const file=exportSheet(sampleExportSheet(data,layout,[data.rows[1]]));
    const sheet=readPreviewWorkbook(new Uint8Array(file),"导出.xlsx").sheets[0];
    expect(sheet.rows).toHaveLength(4);
    const headers=sheet.rows[2].map(c=>c.text).join(" ");
    expect(headers).toContain("转化率");expect(headers).not.toContain("剩余量");
    expect(sheet.rows[3][0].text).toBe("S2");
    expect(sheet.rows[3].find(c=>c.value===122)?.highlight).toBe(true);
  });
  it("distinguishes missing cells, excluded values and zeros in group statistics",()=>{
    const samples=[0,1,2,3,4].map(i=>({id:String(i),label:"sample"+i,path:"",excluded:i===3}));
    const grouped=groupTrendValues(samples,[{id:"y",title:"产率",values:[0,4,undefined,91,7]}],["A","A","A","A","B"],false);
    expect(grouped.explicit).toBe(false);
    expect(grouped.rows[0].values[0]).toMatchObject({n:2,value:2});
    expect(grouped.rows[0].values[0].sd).toBeCloseTo(Math.sqrt(8));
    expect(grouped.rows[1].values[0].sd).toBeUndefined();
  });
});
