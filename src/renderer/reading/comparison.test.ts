import {describe,it,expect,vi} from "vitest";
import * as XLSX from "xlsx";
import type {Paper} from "../../shared/models";
import {compareSelected,fromDesk,openComparison,parseFields,reviewRow,schemas,valueOf,verifiedRows,type CompareRow} from "./comparison";
import {comparisonWorkbook,includedRows} from "./workbook";
import {reviewedConditions} from "./reviewedConditions";
import {ReadingIndex,reference,type Extract} from "./sources";

const paper=(id:string):Paper=>({id,title:"Sample "+id,filename:"secret-file",pageCount:3,addedAt:1,lastPage:0,
  isFavorite:false,notes:"private notes",messages:[],reports:{},bookmarks:[],doi:"10.9999/fixture."+id});
const p=paper("A"),q=paper("B");
const quote="Sample A with Pt in ethanol at −35 C for 5 h gave a yield of 0% and selectivity 70%.";
const fragment:Extract={ref:reference(p),text:quote,id:"D1P2S1",page:2,score:1};
const model={id:fragment.id,quote,values:{"催化剂":"Pt","溶剂":"ethanol","时间":"5 h","产率":"0%","温度":"−35 C","选择性":"70%"}};
const plan={kind:"reaction" as const,fields:schemas.reaction,goal:"synthetic"};
const row=()=>verifiedRows({rows:[model]},[fragment],plan.fields).rows[0];
describe("source-aware comparisons",()=>{
  it("preserves negative values, zero and units without merging independent experiments",()=>{
    const result=verifiedRows({rows:[model,model,{...model,values:{"温度":"35 C","时间":"5 h","产率":"80%"}},
      {...model,id:"D3P1S1"},{...model,quote:"other"},{...model,values:{"产率":80}}]},[fragment],plan.fields);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].original).toMatchObject({"温度":"−35 C","产率":"0%"});
    expect(result.rows[1].original).toEqual({"时间":"5 h"});
    expect(result.rejected).toBe(5);
  });
  it("only accepts known fields, including custom and calculation parameters",()=>{
    expect(parseFields("软件, 泛函、软件 ; 步长")).toEqual(["软件","泛函","步长"]);
    for (const s of [" ","__proto__","constructor","=danger","x".repeat(35)])expect(()=>parseFields(s)).toThrow();
    const text="Plane-wave DFT calculations used PBE with VASP at 450 eV.";
    const fields=verifiedRows({rows:[{id:fragment.id,quote:text,values:{"软件":"VASP","泛函":"PBE","截断能":"450 eV","溶剂":"used"}}]},
      [{...fragment,text}],schemas.compute);
    expect(fields.rows[0].original).toEqual({"软件":"VASP","泛函":"PBE","截断能":"450 eV"});
  });
  it("preserves source values when a reviewer edits a field",()=>{
    const first=row();
    expect(()=>reviewRow(first,plan.fields,{...first.original,"温度":"25 °C"},"","checked")).toThrow(/说明/);
    const next=reviewRow(first,plan.fields,{...first.original,"温度":"25 °C"},"复核后另行标注","checked");
    expect(next.original["温度"]).toBe("−35 C");expect(valueOf(next,"温度")).toBe("25 °C");
    expect(valueOf(first,"温度")).toBe("−35 C");expect(first.verdict).toBe("pending");
  });
  it("adapts rows from the task centre and rejects missing references",()=>{
    const evidence={paper:p.id,title:p.title,page:2,quote,values:{"产率":"0%"}};
    expect(fromDesk([evidence],[p]).rows[0].ref.id).toBe(p.id);
    expect(()=>fromDesk([evidence],[q])).toThrow();
    expect(()=>fromDesk([{...evidence,page:5}],[p])).toThrow();
  });
  it("retries incomplete papers only, leaving a prior human review intact",async()=>{
    const index=new ReadingIndex();
    vi.spyOn(index,"load").mockImplementation(async item=>({fingerprint:item.id,truncated:false,
      pageCount:3,pages:[{page:2,text:quote}]}));
    const ask=vi.fn().mockResolvedValueOnce(JSON.stringify({rows:[model]})).mockRejectedValueOnce(Error("network"))
      .mockResolvedValueOnce(JSON.stringify({rows:[{...model,id:"D2P2S1"}]}));
    const options={papers:[p,q],api:{read:vi.fn()},index,
      job:{ask,progress:vi.fn(),signal:new AbortController().signal},onUpdate:vi.fn()};
    const first=await compareSelected({...options,initial:openComparison(options.papers,plan)});
    expect(first.rows).toHaveLength(1);expect(first.coverage[1].state).toBe("error");
    first.rows[0].verdict="checked";
    const second=await compareSelected({...options,initial:first});
    expect(ask).toHaveBeenCalledTimes(3);
    expect(second.rows).toHaveLength(2);expect(second.rows[0].verdict).toBe("checked");
    expect(second.rows[1].ref.id).toBe(q.id);
    await expect(compareSelected({...options,initial:second,papers:[p]})).rejects.toThrow(/变化/);
  });
});

describe("Excel handoff",()=>{
  const settings={checkedOnly:true,includeQuotes:true};
  const project=()=>{
    const result=openComparison([p,q],plan);
    const first=row();
    const checked=reviewRow(first,plan.fields,{...first.original,"催化剂":"=untrusted()"},"确认 · reader@example.invalid","checked");
    const excluded:CompareRow={...first,verdict:"excluded",quote:"EXCLUDED"};
    result.rows=[checked,{...first,quote:"pending sample"},excluded];
    return result;
  };
  it("exports actual xlsx with frozen headers, rows, original quote and corrections",()=>{
    const data=project();
    const bytes=comparisonWorkbook(data,settings);
    const book=XLSX.read(bytes,{type:"array"});
    expect(book.SheetNames).toEqual(["文献对照","原文依据","人工更正","处理范围","使用说明"]);
    const rows=(n:string)=>XLSX.utils.sheet_to_json<Cell[]>(book.Sheets[n],{header:1});
    type Cell=string|number;
    expect(rows("文献对照")).toHaveLength(2);
    expect(rows("文献对照")[1]).toContain("0%");
    expect(rows("文献对照")[1]).toContain("−35 C");
    expect(rows("文献对照")[1]).toContain("=untrusted()");
    expect(rows("原文依据")[1]).toContain(quote);
    expect(rows("人工更正")[1]).toContain("Pt");
    expect(rows("人工更正")[1]).toContain("=untrusted()");
    const exported=JSON.stringify(book.Sheets);
    expect(exported).not.toMatch(/reader@example|EXCLUDED|pending sample|secret-file|private notes/);
    for(const sheet of Object.values(book.Sheets))for(const c of Object.values(sheet))expect(c?.f).toBeUndefined();
    const zip=XLSX.CFB.read(new Uint8Array(bytes),{type:"array"});
    const xml=(f:string)=>new TextDecoder().decode((XLSX.CFB.find(zip,"/xl/"+f) as {content:Uint8Array}).content);
    expect(xml("styles.xml")).toContain("FF184D89");
    expect(xml("worksheets/sheet1.xml")).toContain('state="frozen"');
    expect(xml("worksheets/sheet1.xml")).toContain("autoFilter");
  });
  it("exports real numeric cells with the unit alongside, excluding unrelated titles and private prompts",()=>{
    const data=project();
    data.plan={...data.plan,goal:"private prompt"};
    data.rows[0].edits["选择性"]="35–40%";
    const book=XLSX.read(comparisonWorkbook(data,{...settings,numeric:true}),{type:"array"});
    const sheet=book.Sheets["数值明细"];
    const contents=XLSX.utils.sheet_to_json<(string|number)[]>(sheet,{header:1});
    expect(contents.find(r=>r[1]==="温度")?.slice(2,5)).toEqual([-35,"C","−35 C"]);
    expect(contents.find(r=>r[1]==="产率")?.slice(2,5)).toEqual([0,"%","0%"]);
    expect(contents.some(r=>r[1]==="选择性")).toBe(false);
    expect(JSON.stringify(book.Sheets)).not.toMatch(/private prompt|Sample B|EXCLUDED/);
    expect(sheet.C2.t).toBe("n");
  });
  it("does not share quotations by default when explicitly omitted, never exports exclusions",()=>{
    const data=project();
    const limited={checkedOnly:false,includeQuotes:false};
    expect(includedRows(data,limited)).toHaveLength(2);
    const book=XLSX.read(comparisonWorkbook(data,limited),{type:"array"});
    expect(JSON.stringify(book.Sheets)).not.toMatch(/EXCLUDED|pending sample|Sample A with Pt/);
    expect(()=>comparisonWorkbook({...data,rows:[]},settings)).toThrow();
  });
});

describe("reviewed draft handoff",()=>{
  it("checks the scope and original value while keeping human edits separate",()=>{
    const table=openComparison([p],plan);
    const source=row();
    table.rows=[source];
    expect(reviewedConditions(table,[p])).toEqual([]);
    table.rows=[reviewRow(source,plan.fields,{...source.original,"温度":"−35 °C","时间":"","反应物":"new"},"confirmed","checked")];
    expect(reviewedConditions(table,[q])).toEqual([]);
    expect(reviewedConditions(table,[{...p,doi:"10.9999/elsewhere"}])).toEqual([]);
    const item=reviewedConditions(table,[p])[0];
    expect(item.evidence.values).toEqual({"温度":"−35 C","催化剂":"Pt","溶剂":"ethanol"});
    expect(item.suggested).toEqual({"温度":"−35 °C","催化剂":"Pt","溶剂":"ethanol"});
    table.plan={...plan,kind:"compute"};
    expect(reviewedConditions(table,[p])).toEqual([]);
  });
});
