import {describe,expect,it} from "vitest";
import {comparisonSeries,numericField,quantity,valueAxis} from "./series";
import type {CompareRow} from "./comparison";

const row=(id:string,value:string,checked:CompareRow["verdict"]="pending"):CompareRow=>({
  ref:{id:"p"+id,title:id,pageCount:3},id,page:1,original:{"时间":value},edits:{},verdict:checked,quote:value,note:""
});
describe("comparison chart",()=>{
  it("keeps zero and signed scientific quantities",()=>{
    expect(quantity("−3.5e-2 eV")).toEqual({numeric:-.035,unit:"eV"});
    expect(quantity("0％")).toEqual({numeric:0,unit:"%"});
    expect(quantity("12 ° C")).toEqual({numeric:12,unit:"°C"});
    expect(quantity(".28")).toEqual({numeric:.28,unit:""});
    expect(quantity("1e-999 s")).toBeUndefined();
  });
  it.each(["1–2 h","≤2.5 nm","4 ± 2","3 x 3 x 1","n.d.","0.91 (estimated)","Pt-2","1e309",""])(
    "does not coerce %s into a single value",input=>{expect(quantity(input)).toBeUndefined();});
  it("never pools fields, different units, missing cells or excluded rows",()=>{
    const metrics=comparisonSeries([row("1","0 h"),row("2","2 min"),row("3","3 h","excluded"),
      {...row("4","1 h"),edits:{"时间":"1.5 h"}},row("5","2"),row("6","")],["时间"]);
    expect(metrics).toHaveLength(1);
    expect(metrics[0].entries.map(x=>x.numeric)).toEqual([0,1.5]);
    expect(metrics[0].entries[1].row.id).toBe("4");
  });
  it("keeps identifiers and high precision values out of lossy numeric cells",()=>{
    expect(numericField("样品编号","87")).toBeUndefined();
    expect(numericField("批次","000383")).toBeUndefined();
    expect(numericField("质荷比","0.1234567890123456")).toBeUndefined();
    expect(numericField("面积","0.35")).toMatchObject({numeric:.35,unit:""});
  });
  it("draws around zero and includes the full percentage scale",()=>{
    const axis=valueAxis([quantity("-2 V")!,quantity("3 V")!]);
    expect(axis.zero).toBe(40);
    expect(axis.at(-2)).toBe(0);
    expect(axis.at(3)).toBe(100);
    expect(valueAxis([quantity("0%")!,quantity("75%")!]).max).toBe(100);
    expect(valueAxis([quantity("0")!]).at(0)).toBe(0);
  });
});
