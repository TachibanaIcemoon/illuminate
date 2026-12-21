import * as XLSX from "xlsx";
import {shareText} from "../research/shareText";
import {schemaLabels,valueOf,verdictLabels,type CompareRow,type Comparison} from "./comparison";
import {numericField} from "./series";
import {coverageLabels} from "./joint";
import {ReadingError} from "./readingModel";

export interface BookSettings {
  checkedOnly:boolean;
  includeQuotes:boolean;
  numeric?:boolean;
}
type Cell = string|number;
type Sheet = {name:string; widths:number[]; data:Cell[][];freeze:number; marks?:Map<string,number>};

export function includedRows(result:Comparison,settings:BookSettings){
  return result.rows.filter(r=>r.verdict!=="excluded"&&(!settings.checkedOnly||r.verdict==="checked"));
}

function comparisonSheets(result:Comparison,settings:BookSettings):Sheet[] {
  const rows:CompareRow[]=includedRows(result,settings);
  if(!rows.length)throw new ReadingError("当前没有可导出的记录。");
  const fields=result.plan.fields;
  const values:Sheet={name:"文献对照",widths:[11,42,10,...fields.map(f=>Math.min(32,Math.max(17,f.length*2+3))),15,14],
    freeze:2,data:[["记录","论文","PDF 页",...fields,"核对状态","人工更正"]],marks:new Map()};
  const numeric:Sheet={name:"数值明细",widths:[11,24,21,17,26,16,16,45,12],freeze:2,
    data:[["记录","字段","数值","单位","表中写法","核对状态","取值来源","论文","PDF 页"]],marks:new Map()};
  const quotes:Sheet={name:"原文依据",widths:[11,42,16,32,12,...(settings.includeQuotes?[92]:[]),42],
    freeze:1,data:[["记录","论文","文献类型","DOI","PDF 页",...(settings.includeQuotes?["原文摘录"]:[]),"核对说明"]]};
  const changes:Sheet={name:"人工更正",widths:[11,42,18,27,27,52],
    freeze:1,data:[["记录","论文","字段","原始摘录","更正值","核对说明"]]};
  const scope:Sheet={name:"处理范围",widths:[42,31,15,12,14,42,12,14,14,38],
    freeze:1,data:[["论文","DOI","处理状态","页数","可读页数","候选页码","匹配行","未通过项","已截断","说明"]]};
  for(const [index,row] of rows.entries()){
    const code="R"+String(index+1).padStart(3,"0");
    const edits=fields.filter(f=>Object.hasOwn(row.edits,f));
    const status=fields.length+3,position=(c:number)=>XLSX.utils.encode_cell({r:index+1,c});
    values.data.push([code,row.ref.title,row.page,...fields.map(f=>valueOf(row,f)),
      verdictLabels[row.verdict],edits.length?"有":""]);
    values.marks!.set(position(status),row.verdict==="checked"?3:4);
    quotes.data.push([code,row.ref.title,row.ref.attachmentRole==="supplement"?"补充材料":"正文",row.ref.doi??"",
      row.page,...(settings.includeQuotes?[row.quote]:[]),row.note]);
    if(settings.numeric){
      for(const field of fields){
        const raw=valueOf(row,field);
        const item=numericField(field,raw);
        if(!item||shareText(raw)!==raw)continue;
        const changed=edits.includes(field);
        numeric.data.push([code,field,item.numeric,item.unit||"未标注",raw,
          verdictLabels[row.verdict],changed?"人工更正":"文献原值",row.ref.title,row.page]);
        numeric.marks!.set("F"+numeric.data.length,row.verdict==="checked"?3:4);
        if(changed)numeric.marks!.set("G"+numeric.data.length,5);
      }
    }
    for(const field of edits){
      values.marks!.set(position(3+fields.indexOf(field)),5);
      changes.data.push([code,row.ref.title,field,row.original[field]??"",row.edits[field],row.note]);
    }
  }
  // Do not expose other titles or the free-form model prompt to the recipient.
  const exportedPapers=new Set(rows.map(r=>r.ref.id));
  for(const c of result.coverage.filter(c=>exportedPapers.has(c.ref.id)))scope.data.push([c.ref.title,c.ref.doi??"",coverageLabels[c.state],
    c.ref.pageCount,c.read,c.pages.join("、"),c.verified,c.rejected,c.truncated?"是":"否",c.reason??""]);
  const guide:Sheet={name:"使用说明",widths:[21,95],freeze:1,data:[
    ["项目","内容"],
    ["来源","illuminate · 文献数据对照"],
    ["类型",schemaLabels[result.plan.kind]],
    ["处理范围","仅列出导出行对应的文献。处理范围中的匹配数按原提取结果统计，可能多于导出行数。"],
    ["范围",settings.checkedOnly?"仅人工核对的记录":"已核对和待核对的记录"],
    ["条目",rows.length],
    ["省略的排除行",result.rows.filter(r=>r.verdict==="excluded").length],
    ["引用",settings.includeQuotes?"可在原文依据中按记录号核对原句。":"已省略引文。请按题名、DOI 和 PDF 页码核对。"],
    ["空白","未提取到有效值或用户已清空，不能当作零。数值和单位以原文文本保留。"],
    ["颜色","蓝色为人工更正。绿色表示用户已核对记录，金色表示仍需人工核对。"],
    ["限制","仅匹配候选片段内的连续原文和字段，不能保证参数归属、实验条件或体系可比。文献数值不得代替本项目实测。"],
  ]};
  if(settings.numeric)guide.data.push(["数值明细",numeric.data.length>1?
    "数值和单位分列，不做换算。82% 的数值为 82，单位为 %。区间、长编号和无法解析的值保留在文献对照中。":
    "本次没有可拆分的数值，已保留原文表格。"]);
  if(result.warning)guide.data.push(["未完成项",result.warning]);
  return [values,...(numeric.data.length>1?[numeric]:[]),quotes,...(changes.data.length>1?[changes]:[]),scope,guide];
}

const text=(v:string)=>shareText(v).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,"").slice(0,32000);
function excelSheet(sheet:Sheet) {
  // Parsed quantities are numeric cells. Untrusted text is never interpreted as an Excel formula.
  const data=sheet.data.map(row=>row.map(v=>typeof v==="string"?text(v):v));
  const ws=XLSX.utils.aoa_to_sheet(data);
  ws["!cols"]=sheet.widths.map(wch=>({wch}));
  ws["!rows"]=data.map((row,i)=>{
    const lines=Math.max(...row.map((v,n)=>String(v).split("\n").reduce((sum,l)=>sum+Math.max(1,
      Math.ceil(l.replace(/[^\x00-\xff]/g,"xx").length/Math.max(3,sheet.widths[n]-3))),0)));
    return {hpt:i===0?29:Math.min(360,Math.max(27,lines*16+9))};
  });
  if(sheet.name!=="使用说明")ws["!autofilter"]={ref:ws["!ref"]!};
  return ws;
}

/** Apply local formatting only to the fresh workbook built above. Never rewrite an imported workbook. */
function formatWorkbook(input:ArrayBuffer,sheets:Sheet[]) {
  const zip=XLSX.CFB.read(new Uint8Array(input),{type:"array"});
  const part=(name:string)=>XLSX.CFB.find(zip,"/xl/"+name) as {content:Uint8Array;size:number};
  const encoder=new TextEncoder(),decoder=new TextDecoder();
  const save=(file:ReturnType<typeof part>,xml:string)=>{
    file.content=encoder.encode(xml);file.size=file.content.length;
  };
  const styles=part("styles.xml");
  let xml=decoder.decode(styles.content);
  const append=(node:string,children:string[])=>{
    const tag=new RegExp("<"+node+' count="(\\d+)">');
    const match=xml.match(tag);
    if(!match)throw new ReadingError("无法设置工作簿格式。");
    const start=Number(match[1]);
    xml=xml.replace(tag,'<'+node+' count="'+(start+children.length)+'">')
      .replace('</'+node+'>',children.join("")+'</'+node+'>');
    return start;
  };
  const font=append("fonts",["FFFFFF","163254","006B50","905006","115CAD"].map((color,i)=>
    '<font>'+(i===0?"<b/>":"")+'<sz val="11"/><color rgb="FF'+color+'"/><name val="Microsoft YaHei"/></font>'));
  const fill=append("fills",["184D89","FFFFFF","F0F6FE","E3F7F0","FFF2D9","E1EFFF"].map(color=>
    '<fill><patternFill patternType="solid"><fgColor rgb="FF'+color+'"/><bgColor indexed="64"/></patternFill></fill>'));
  const firstStyle=append("cellXfs",[0,1,1,2,3,4].map((f,i)=>
    '<xf numFmtId="0" fontId="'+(font+f)+'" fillId="'+(fill+i)+'" borderId="0" xfId="0" applyAlignment="1" applyFont="1" applyFill="1">'+
    '<alignment vertical="center" horizontal="left" wrapText="1"/></xf>'));
  save(styles,xml);
  sheets.forEach((sheet,i)=>{
    const page=part("worksheets/sheet"+(i+1)+".xml");
    let body=decoder.decode(page.content);
    body=body.replace(/<c r="([A-Z]+)(\d+)"([^>]*)>/g,(_,col:string,n:string,attrs:string)=>{
      const r=Number(n);
      const style=firstStyle+(sheet.marks?.get(col+n)??(r===1?0:r%2?2:1));
      return '<c r="'+col+n+'" s="'+style+'"'+attrs.replace(/ s="\d+"/,"")+'>';
    });
    const start=XLSX.utils.encode_cell({r:1,c:sheet.freeze});
    const view='<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane xSplit="'+sheet.freeze+
      '" ySplit="1" topLeftCell="'+start+'" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>';
    body=body.replace(/<sheetViews>[\s\S]*?<\/sheetViews>/,view);
    save(page,body);
  });
  return new Uint8Array(XLSX.CFB.write(zip,{type:"array",fileType:"zip",compression:true})).buffer;
}

export function comparisonWorkbook(result:Comparison,settings:BookSettings){
  const sheets=comparisonSheets(result,settings);
  const book=XLSX.utils.book_new();
  sheets.forEach(sheet=>XLSX.utils.book_append_sheet(book,excelSheet(sheet),sheet.name));
  const input=XLSX.write(book,{type:"array",bookType:"xlsx"}) as ArrayBuffer;
  return formatWorkbook(input,sheets);
}
