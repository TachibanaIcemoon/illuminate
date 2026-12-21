import {valueOf,type CompareRow} from "./comparison";

import {units} from "./measurements";
const categories=new Set(["反应物","催化剂","溶剂","软件","计算方法","泛函","基组","赝势","k 点","编号","样品编号","序号","样品","材料","ID"]);
const priority=["产率","收率","选择性","转化率","温度","时间","截断能","时间步长","模拟时长"];

export interface Quantity {numeric:number;unit:string}
export interface ReadingValue extends Quantity {row:CompareRow;raw:string}
export interface Series {key:string;field:string;unit:string;entries:ReadingValue[]}

/** Preserve units exactly. An interval or inequality is not a point measurement. */
export function quantity(input:string):Quantity|undefined{
  const text=input.trim().replace(/−/g,"-").replace(/％/g,"%");
  const match=/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*?)$/.exec(text);
  if(!match)return;
  const unit=match[2].replace(/^℃$/,"°C").replace(/^°\s+C$/,"°C");
  if(unit&&!units.has(unit))return;
  const numeric=Number(match[1]);
  if(!Number.isFinite(numeric)||Math.abs(numeric)>1e90||numeric===0&&/[1-9]/.test(match[1].split(/[Ee]/)[0]))return;
  return {numeric,unit};
}

export function numericField(field:string,raw:string) {
  if(categories.has(field)||/(?:编号|序号|文献号|ID|第.*组|标识|标号)$/i.test(field))return;
  const value=quantity(raw);
  if(!value)return;
  // Keep long identifiers, leading-zero codes and high precision strings as text.
  const digits=raw.trim().replace(/^[+−-]/,"").split(/[eE]/)[0].split(/[^0-9.]/)[0];
  if((!value.unit&&/^0\d/.test(digits))||digits.replace(".","").replace(/^0+/,"").length>15)return;
  if(value.numeric!==0&&Math.abs(value.numeric)<2.23e-308)return;
  return value;
}

export function comparisonSeries(rows:readonly CompareRow[],fields:readonly string[]) {
  const result=new Map<string,Series>();
  for(const field of fields){
    if(categories.has(field))continue;
    for(const row of rows){
      if(row.verdict==="excluded")continue;
      const raw=valueOf(row,field),value=numericField(field,raw);
      if(!value)continue;
      const key=JSON.stringify([field,value.unit]);
      const set=result.get(key)??{key,field,unit:value.unit,entries:[] as ReadingValue[]};
      set.entries.push({row,raw,...value});result.set(key,set);
    }
  }
  const order=(field:string)=>priority.includes(field)?priority.indexOf(field):priority.length;
  return [...result.values()].filter(group=>group.entries.length>=2).sort((a,b)=>
    order(a.field)-order(b.field)||b.entries.length-a.entries.length);
}

export function valueAxis(entries:readonly Quantity[]){
  let min=0,max=entries[0]?.unit.endsWith("%")?100:0;
  for(const item of entries){min=Math.min(min,item.numeric);max=Math.max(max,item.numeric);}
  if(min===max)max=1;
  const at=(x:number)=>Math.max(0,Math.min(100,100*((x-min)/(max-min))));
  const ticks=Array.from({length:5},(_,i)=>Number((min+(max-min)*(i/4)).toPrecision(4)));
  return {min,max,ticks,zero:at(0),at};
}
