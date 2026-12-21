import { zipStored,xmlText as escape } from "../utils/office";
import { shareText as clean } from "../research/shareText";
import { sourceLabel,type ProjectResearch } from "./record";

const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const rels="http://schemas.openxmlformats.org/package/2006/relationships";
const office="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const word="http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export function wordReport(run:ProjectResearch){
  const parts:string[]=[],links:string[]=[];
  const line=(raw:string,style="Normal")=>parts.push('<w:p><w:pPr><w:pStyle w:val="'+style+'"/></w:pPr><w:r><w:t xml:space="preserve">'+escape(clean(raw))+'</w:t></w:r></w:p>');
  function link(url:string){
    const id="web"+links.length;
    links.push('<Relationship Id="'+id+'" TargetMode="External" Type="'+office+'/hyperlink" Target="'+escape(url)+'"/>');
    parts.push('<w:p><w:hyperlink r:id="'+id+'"><w:r><w:rPr><w:color w:val="1464B5"/><w:sz w:val="19"/></w:rPr><w:t>'+escape(url)+'</w:t></w:r></w:hyperlink></w:p>');
  }
  line("ILLUMINATE     /     DEEP RESEARCH","Caption");
  line(run.topic,"Title");
  line(run.passes.length+" 轮检索   ·   "+run.sources.length+" 条来源   ·   "+run.findings.length+" 条原文摘录","Caption");
  for(const section of run.report?.sections??[]){
    line(section.title,"Heading1");
    line(section.text+"  "+section.refs.map(n=>"["+n+"]").join(" "));
  }
  if(run.report?.questions.length){
    line("仍需核实","Heading1");
    for(const q of run.report.questions)line(q);
  }
  line("证据与来源","Heading1");
  for(const s of run.sources){
    line("["+s.id+"] "+s.title,"Heading2");
    line([s.year,s.origin,sourceLabel(s),s.doi].filter(Boolean).join("  ·  "),"Caption");
    if(s.url)link(s.url);
    if(s.excerptUrl&&s.excerptUrl!==s.url)link(s.excerptUrl);
    for(const f of run.findings.filter(x=>x.source===s.id))line("“"+f.quote+"”","Quote");
  }
  line("核对范围","Heading1");
  line("引文核对仅确认所读片段内存在对应原句，请结合原文判断结论。");
  run.notes.forEach(note=>line(note));
  const styles=[["Normal","Normal",22,"1A2A40"],["Title","Title",37,"102B52"],["Heading1","heading 1",29,"155BA4"],
    ["Heading2","heading 2",23,"1C4168"],["Caption","Caption",19,"526A81"],["Quote","Quote",21,"35506C"]]
    .map(([id,name,size,color])=>{
      const h=String(id).startsWith("Heading"),bold=h||id==="Title";
      return '<w:style w:type="paragraph" w:styleId="'+id+'"'+(id==="Normal"?' w:default="1"':'')+'><w:name w:val="'+name+'"/>'+
        '<w:pPr>'+(bold?'<w:keepNext/>':'')+'<w:spacing w:before="'+(h?180:0)+'" w:after="100" w:line="330" w:lineRule="auto"/>'+
        (id==="Quote"?'<w:ind w:left="260"/>':'')+(h?'<w:outlineLvl w:val="'+(id==="Heading1"?0:1)+'"/>':'')+
        '</w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei"/>'+(bold?'<w:b/>':'')+
        '<w:color w:val="'+color+'"/><w:sz w:val="'+size+'"/></w:rPr></w:style>';
    }).join("");
  return zipStored({
    "[Content_Types].xml":xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    "_rels/.rels":xml+'<Relationships xmlns="'+rels+'"><Relationship Id="rId1" Type="'+office+'/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/_rels/document.xml.rels":xml+'<Relationships xmlns="'+rels+'"><Relationship Id="rId1" Type="'+office+'/styles" Target="styles.xml"/>'+links.join("")+'</Relationships>',
    "word/styles.xml":xml+'<w:styles xmlns:w="'+word+'">'+styles+'</w:styles>',
    "word/document.xml":xml+'<w:document xmlns:w="'+word+'" xmlns:r="'+office+'"><w:body>'+parts.join("")+
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1250" w:right="1200" w:bottom="1250" w:left="1200" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>',
  });
}

export async function evidenceWorkbook(run:ProjectResearch){
  const x=await import("xlsx");
  const book=x.utils.book_new();
  function sheet(name:string,rows:(number|string)[][],widths:number[]){
    const ws=x.utils.aoa_to_sheet(rows);
    ws["!cols"]=widths.map(wch=>({wch}));
    if(rows.length>1)ws["!autofilter"]={ref:ws["!ref"]!};
    x.utils.book_append_sheet(book,ws,name);
  }
  sheet("报告",[["章节","内容","来源编号"],...(run.report?.sections??[]).map(s=>[clean(s.title),clean(s.text),s.refs.join(", ")]),
    ...(run.report?.questions??[]).map(q=>["待核实",clean(q),""])],[32,98,18]);
  sheet("证据",[["来源编号","类型","判断","原文摘录","页码"],...run.findings.map(f=>[f.source,
    {support:"依据",limit:"局限",conflict:"分歧"}[f.stance],clean(f.claim),clean(f.quote),run.sources[f.source-1]?.page??""])],[12,12,48,92,10]);
  sheet("来源",[["编号","标题","发布方","年份","读取范围","DOI","链接","片段原址"],...run.sources.map(s=>[
    s.id,clean(s.title),clean(s.origin),s.year??"",sourceLabel(s),s.doi??"",s.url??"",s.excerptUrl??""])],[10,62,29,10,22,32,70,70]);
  sheet("调研过程",[["轮次","方向","检索词","新增来源","证据缺口"],...run.passes.flatMap((p,i)=>p.leads.map(l=>[
    i+1,clean(l.question),clean(l.query),l.found??0,(p.gaps??[]).map(clean).join(" ")]))],[10,43,48,13,65]);
  return x.write(book,{bookType:"xlsx",type:"array",compression:true}) as ArrayBuffer;
}
