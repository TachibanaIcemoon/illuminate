import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { exportSheet } from "./sheetExport";
import { readPreviewWorkbook } from "./workbookPreview";
import { workbookTrendData } from "./workbookTrends";

describe("HPLC single table export",()=>{
  it("keeps only the chosen sheet, merged headers, stored precision, missing values and conditional color",()=>{
    const book=XLSX.utils.book_new();
    const input=XLSX.utils.aoa_to_sheet([
      ["HPLC 样品统计"],["样品","产物 A",undefined,"原件"],
      ["编号","产率 (%)","峰面积","来源文件"],["A2",1.23456,10,"A2.pdf"],["A1",undefined,0,"A1.pdf"],
    ]);
    input.B4.z="0.00%";
    input["!merges"]=[XLSX.utils.decode_range("A1:D1"),XLSX.utils.decode_range("B2:C2")];
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([["other"]]),"其他表");
    XLSX.utils.book_append_sheet(book,input,"选中表");
    const original=XLSX.write(book,{bookType:"xlsx",type:"array"});
    const sheet=readPreviewWorkbook(new Uint8Array(original),"原始.xlsx").sheets[1];
    const file=XLSX.read(exportSheet(sheet),{type:"array",cellStyles:true,cellNF:true});
    expect(file.SheetNames).toEqual(["选中表"]);
    const output=file.Sheets["选中表"];
    expect(output["!merges"]).toEqual(input["!merges"]);
    expect(output.B4.v).toBeCloseTo(1.23456);
    expect(output.B4.w).toBe("123.46%");
    expect(output.B4.s.fgColor.rgb).toBe("FDE5E2");
    expect(output.B5).toBeUndefined();
    expect(output.C5.v).toBe(0);
    expect(output.A5.v).toBe("A1");
    expect(sheet.headingRows).toBe(3);
  });
  it("writes text as data, not a spreadsheet formula, and retains all pages",()=>{
    const rows=Array.from({length:72},(_,i)=>[{column:0,text:i===0?"=2+2":"S"+i},{column:1,text:"",value:i}]);
    const bytes=exportSheet({name:"样品统计表",widths:[180,120],headingRows:0,rows});
    const ws=XLSX.read(bytes,{type:"array"}).Sheets["样品统计表"];
    expect(ws.A1.v).toBe("=2+2");expect(ws.A1.f).toBeUndefined();expect(ws.B72.v).toBe(71);
  });
  it("keeps metric columns after the filename and identifies excluded rows",()=>{
    const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([["文件名","产率 (%)","状态"],["A.csv",-5,"已排除"],["B.csv",40,"纳入统计"]]),"数据");
    const s=readPreviewWorkbook(new Uint8Array(XLSX.write(wb,{type:"array",bookType:"xlsx"})),"测试.xlsx").sheets[0];
    const t=workbookTrendData(s);
    expect(t.samples.map(x=>x.excluded)).toEqual([true,false]);expect(t.indicators[0].series[0].values).toEqual([-5,40]);
    expect(s.rows[1][1].highlight).toBe(true);
  });
});
