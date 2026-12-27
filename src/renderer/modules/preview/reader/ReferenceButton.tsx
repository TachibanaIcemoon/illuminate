import {Fragment,type ReactNode,useEffect,useRef,useState} from "react";
import type {Paper} from "../../../../shared/models";
import {anonymizeText} from "../../../../shared/anonymize";
import {tokenizeScientificRichText} from "../../../../shared/literature/chemicalFormulaTypography";
import {Icon} from "../../../components/Icon";
import {
  CITATION_EXPORT_META,
  bibliography,
  doiKey,
  shortCitation,
  type CitationExportFormat,
} from "../../../reading/catalog";
import {downloadText} from "../../../utils/download";

type Format="text"|CitationExportFormat;
const formatOrder:readonly Format[]=["text","gbt7714","acs","apa","bib","enw","ris","csljson"];
const labels:Record<Format,string>={
  text:"简明引用",
  gbt7714:"GB/T 7714",
  acs:"ACS",
  apa:"APA",
  bib:"BibTeX",
  enw:"EndNote",
  ris:"RIS",
  csljson:"CSL-JSON",
};

function renderScientificText(text:string):ReactNode{
  if(!text)return text;
  const tokens=tokenizeScientificRichText(text);
  if(tokens.length===1&&tokens[0]?.kind==="text")return tokens[0].value;
  return tokens.map((tok,i)=>
    tok.kind==="sub"?<sub key={i} style={{lineHeight:0}}>{tok.value}</sub>:
    tok.kind==="sup"?<sup key={i} style={{lineHeight:0}}>{tok.value}</sup>:
    <Fragment key={i}>{tok.value}</Fragment>
  );
}

function ReferenceCard({paper,main,close}:{paper:Paper;main?:Paper;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [format,setFormat]=useState<Format>("text");
  const [status,setStatus]=useState("");
  const [useMain,setUseMain]=useState(!!main);
  const [iso4Abbrev,setIso4Abbrev]=useState(false);
  const [cleanLatexAndChem,setCleanLatexAndChem]=useState(true);
  const record=useMain&&main?main:paper;
  const polishOptions={iso4Abbrev,cleanLatexAndChem};
  const body=format==="text"?shortCitation(record,polishOptions):bibliography([record],format,polishOptions);
  const doi=doiKey(record);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const copy=async(text:string)=>{
    try{await navigator.clipboard.writeText(text);setStatus("已复制");}
    catch{setStatus("暂时无法复制，可直接选取文字。");}
  };
  return <dialog ref={ref} className="preview-reference" aria-label="查看与复制题录"
    onCancel={event=>{event.preventDefault();close();}}>
    <header><Icon name="book" size={18}/><b>文献题录</b>
      <button type="button" onClick={close} aria-label="关闭题录"><Icon name="close" size={17}/></button>
    </header>
    <div className="preview-reference__body">
      {main&&<div role="group" aria-label="题录来源">
        <button type="button" aria-pressed={useMain} onClick={()=>{setUseMain(true);setStatus("");}}>引用正文</button>
        <button type="button" aria-pressed={!useMain} onClick={()=>{setUseMain(false);setStatus("");}}>当前补充材料</button>
      </div>}
      <h3>{renderScientificText(anonymizeText(record.title))}</h3>
      {doi&&<button type="button" className="preview-reference__doi" aria-label="复制 DOI" title="复制 DOI"
        onClick={()=>void copy(doi)}>DOI <span>{doi}</span><Icon name="copy" size={13}/></button>}
      <div role="group" aria-label="题录格式">
        {formatOrder.map(k=><button type="button" key={k} aria-pressed={format===k}
           onClick={()=>{setStatus("");setFormat(k);}}>{labels[k]}</button>)}
      </div>
      <div role="group" aria-label="题录净化选项" style={{gap:14,fontSize:12,marginTop:4}}>
        <label style={{display:"inline-flex",alignItems:"center",gap:5,cursor:"pointer",userSelect:"none"}}>
          <input type="checkbox" checked={iso4Abbrev} onChange={e=>{setStatus("");setIso4Abbrev(e.target.checked);}}/>
          <span>ISO-4 期刊缩写</span>
        </label>
        <label style={{display:"inline-flex",alignItems:"center",gap:5,cursor:"pointer",userSelect:"none"}}>
          <input type="checkbox" checked={cleanLatexAndChem} onChange={e=>{setStatus("");setCleanLatexAndChem(e.target.checked);}}/>
          <span>化学式/LaTeX 净化</span>
        </label>
      </div>
      <pre>{body}</pre>
      <small>{!record.authors?.length||!record.year?"题录信息不完整，请补充核对作者或年份。":"根据本地题录生成，请核对作者、期刊和年份。"}</small>
    </div>
    <footer>
      <span role="status">{status}</span>
      {format!=="text"&&<button type="button" onClick={()=>{
        const meta=CITATION_EXPORT_META[format];
        downloadText("illuminate-题录."+meta.ext,body,meta.mime);
      }}>
        <Icon name="download" size={14}/>导出 {labels[format]}</button>}
      <button type="button" className="preview-reference__primary" disabled={!body} onClick={()=>void copy(body)}>
        <Icon name="copy" size={14}/>复制引用</button>
    </footer>
  </dialog>;
}

export function ReferenceButton({paper,main}:{paper:Paper;main?:Paper}){
  const [visible,setVisible]=useState(false);
  const parent=main?.id===paper.id?undefined:main;
  const meta=[paper.journal||main?.journal,paper.year??main?.year].filter(Boolean).join(" · ");
  const doi=doiKey(paper)||(parent&&doiKey(parent));
  const title=anonymizeText(meta||paper.title);
  return <div className="preview-linkage-bar__meta">
    <button type="button" className="preview-linkage-card" aria-haspopup="dialog" aria-label="查看与复制题录"
      title={"查看与复制题录 · "+title+(doi?" · DOI "+doi:"")} onClick={()=>setVisible(true)}>
      <Icon name="book" size={15}/>
      <span className="preview-linkage-bar__journal">{title}</span>
      {doi&&<span className="preview-linkage-bar__doi">DOI {doi}</span>}
      <span className="preview-linkage-narrow">题录</span>
      <Icon name="chevron" size={13}/>
    </button>
    {visible&&<ReferenceCard paper={paper} main={parent} close={()=>setVisible(false)}/>}
  </div>;
}
