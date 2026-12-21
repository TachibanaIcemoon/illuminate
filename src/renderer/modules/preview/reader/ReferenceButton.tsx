import {useEffect,useRef,useState} from "react";
import type {Paper} from "../../../../shared/models";
import {anonymizeText} from "../../../../shared/anonymize";
import {Icon} from "../../../components/Icon";
import {bibliography,doiKey,shortCitation} from "../../../reading/catalog";
import {downloadText} from "../../../utils/download";

type Format="text"|"bib"|"ris";
const labels:Record<Format,string>={text:"简明引用",bib:"BibTeX",ris:"RIS"};

function ReferenceCard({paper,main,close}:{paper:Paper;main?:Paper;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [format,setFormat]=useState<Format>("text");
  const [status,setStatus]=useState("");
  const [useMain,setUseMain]=useState(!!main);
  const record=useMain&&main?main:paper;
  const body=format==="text"?shortCitation(record):bibliography([record],format);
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
      <h3>{anonymizeText(record.title)}</h3>
      {doi&&<button type="button" className="preview-reference__doi" aria-label="复制 DOI" title="复制 DOI"
        onClick={()=>void copy(doi)}>DOI <span>{doi}</span><Icon name="copy" size={13}/></button>}
      <div role="group" aria-label="题录格式">
        {(Object.keys(labels) as Format[]).map(k=><button type="button" key={k} aria-pressed={format===k}
           onClick={()=>{setStatus("");setFormat(k);}}>{labels[k]}</button>)}
      </div>
      <pre>{body}</pre>
      <small>{!record.authors?.length||!record.year?"题录信息不完整，请补充核对作者或年份。":"根据本地题录生成，请核对作者、期刊和年份。"}</small>
    </div>
    <footer>
      <span role="status">{status}</span>
      {format!=="text"&&<button type="button" onClick={()=>downloadText("illuminate-题录."+format,body,
        format==="bib"?"application/x-bibtex;charset=utf-8":"application/x-research-info-systems;charset=utf-8")}>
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
