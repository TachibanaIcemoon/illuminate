import * as XLSX from "xlsx";

export interface ExportCell {
  column:number;
  text:string;
  value?:number;
  numberFormat?:string;
  rows?:number;
  columns?:number;
  highlight?:boolean;
  fill?:string;
}

export interface ExportSheet {
  name:string;
  headingRows:number;
  widths:number[];
  rows:ExportCell[][];
}

// Export exactly one displayed data set. Only values enter this new workbook.
// The original workbook, including formulas, remains separately downloadable.
export function exportSheet(table:ExportSheet):ArrayBuffer {
  if (!table.rows.length || !table.widths.length) throw new Error("没有可以导出的数据。");
  const sheet:XLSX.WorkSheet={};
  const merges:XLSX.Range[]=[];
  const fills=new Map<string,string>();
  for (const [r,row] of table.rows.entries()) for (const cell of row) {
    const c=cell.column;
    const address=XLSX.utils.encode_cell({r,c});
    const numeric=cell.value!==undefined && Number.isFinite(cell.value);
    const fill=cell.highlight ? "#FDE5E2" : cell.fill ?? (r<table.headingRows ? "#E9EFF7" : undefined);
    if (fill && /^#[\da-f]{6}$/i.test(fill)) fills.set(address,fill.slice(1).toUpperCase());
    if(numeric || cell.text || fill) sheet[address]=numeric ?
      {t:"n",v:cell.value,z:cell.numberFormat??"General"} : {t:"s",v:cell.text};
    if ((cell.columns??1)>1 || (cell.rows??1)>1)
      merges.push({s:{r,c},e:{r:r+(cell.rows??1)-1,c:c+(cell.columns??1)-1}});
  }
  sheet["!ref"]=XLSX.utils.encode_range({r:0,c:0},{r:table.rows.length-1,c:table.widths.length-1});
  sheet["!cols"]=table.widths.map(wpx=>({wpx:Math.ceil(wpx)}));
  sheet["!rows"]=Array.from({length:table.headingRows},()=>({hpt:32}));
  sheet["!merges"]=merges;
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,sheet,table.name.replace(/[:\\/?*\[\]]/gu,"_").slice(0,31)||"样品统计表");
  const bytes=XLSX.write(wb,{bookType:"xlsx",type:"array"}) as ArrayBuffer;
  return fills.size ? applyColors(bytes,fills) : bytes;
}

// The bundled SheetJS writer preserves numeric formats but does not write fills.
// Add fills only to the two parts just generated above, never to a user-supplied ZIP.
function applyColors(bytes:ArrayBuffer, fills:Map<string,string>):ArrayBuffer {
  const zip=XLSX.CFB.read(new Uint8Array(bytes),{type:"array"});
  const entry=(name:string)=>XLSX.CFB.find(zip,"/xl/"+name) as {content:Uint8Array;size:number};
  const styles=entry("styles.xml"), page=entry("worksheets/sheet1.xml");
  const decoder=new TextDecoder(),encoder=new TextEncoder();
  let xml=decoder.decode(styles.content);
  const colors=[...new Set(fills.values())].slice(0,128);
  const base=xml.match(/<cellXfs count="\d+">([\s\S]*?)<\/cellXfs>/)?.[1].match(/<xf [^>]*\/>/g);
  if (!base?.length) return bytes;
  const formats=[...base],ids=new Map<string,number>();
  const body=decoder.decode(page.content).replace(/<c r="([A-Z]+\d+)"([^>]*)>/g,(tag,address:string,attributes:string)=>{
    const color=fills.get(address);
    if(!color)return tag;
    const index=colors.indexOf(color);
    const old=Number(attributes.match(/\bs="(\d+)"/)?.[1]??0);
    if(index<0||!base[old])return tag;
    const key=old+"-"+index;
    if(!ids.has(key)){
      ids.set(key,formats.length);
      formats.push(base[old].replace('fillId="0"','fillId="'+(index+2)+'" applyFill="1"'));
    }
    return '<c r="'+address+'" s="'+ids.get(key)+'"'+attributes.replace(/ s="\d+"/,"")+'>';
  });
  const entries=colors.map(c=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+c+'"/><bgColor indexed="64"/></patternFill></fill>').join("");
  xml=xml.replace('<fills count="2">','<fills count="'+(colors.length+2)+'">').replace('</fills>',entries+'</fills>')
    .replace(/<cellXfs count="\d+">[\s\S]*?<\/cellXfs>/,'<cellXfs count="'+formats.length+'">'+formats.join("")+'</cellXfs>');
  styles.content=encoder.encode(xml);styles.size=styles.content.length;
  page.content=encoder.encode(body);page.size=page.content.length;
  const result=XLSX.CFB.write(zip,{type:"array",fileType:"zip",compression:true});
  return new Uint8Array(result).buffer;
}
