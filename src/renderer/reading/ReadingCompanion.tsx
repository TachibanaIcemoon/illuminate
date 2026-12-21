import {anonymizeText as mask} from "../../shared/anonymize";
import {forwardRef,useCallback,useContext,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState} from "react";
import type {PDFDocumentProxy} from "pdfjs-dist";
import type {Paper} from "../../shared/models";
import {Icon} from "../components/Icon";
import {downloadText} from "../utils/download";
import {shareText} from "../research/shareText";
import {ReadingContext} from "./ReadingContext";
import {readError,useReadingTask} from "./readingModel";
import {askSelection,langName,rangeOfPages,readParagraphs,targetLanguage,translatePage,translationBatches,
  type Language,type SelectionAction, type TranslationPair} from "./translation";
import {passageCard} from "../pdf/pdfLayout";
import type {PendingHighlightSelection} from "../pdf/PdfPage";
import "./companion.css";

interface Fragment {
  region:PendingHighlightSelection["region"];
  page:number;
  text:string;
}
interface Response extends Fragment {
  action: SelectionAction;
  question:string;
  answer:string;
  mismatch:boolean;
}
interface Translated {
  page:number;
  language:Language;
  pairs:TranslationPair[];
  total:number;
}
type Mode="bilingual"|"fragment";
type Props={
  pdf: PDFDocumentProxy;
  paper:Paper;
  current:number;
  visible:boolean;
  attachment?:boolean;
  changeVisible:(open:boolean)=>void;
  locate:(page:number,quote?:string)=>void;
};
export interface CompanionHandle {
  show:(mode:Mode,target?:Language)=>void;
  fromSelection:(action:SelectionAction,selected:Fragment)=>void;
}
const actionNames={translate:"翻译",explain:"解释",question:"提问"};
const keyFor=(page:number,lang:Language)=>lang+":"+page;
const numericHint="译文与原文的数字、符号或单位有差异，请核对。";

function pageMarkdown(row:Translated){
  return "## 第 "+row.page+" 页 · "+langName(row.language)+(row.pairs.length<row.total?"（部分）":"")+
    "\n\n"+row.pairs.map(pair=>"> "+pair.original+"\n\n"+pair.translation+
      (pair.numericMismatch?"\n\n"+numericHint:"")).join("\n\n");
}

export const ReadingCompanion=forwardRef<CompanionHandle,Props>(function ReadingCompanion({
  pdf,paper,current,visible,changeVisible,locate,attachment
},ref){
  const actions=useContext(ReadingContext);
  const {busy,progress,issue,setIssue,run,stop}=useReadingTask();
  const [mode,setMode]=useState<Mode>("bilingual");
  const [fragment,setFragment]=useState<Fragment>();
  const [question,setQuestion]=useState("");
  const [result,setResult]=useState<Response>();
  const [language,changeLanguage]=useState<Language>("zh");
  const [translations,setTranslations]=useState<Map<string,Translated>>(new Map());
  const [pageSource,setPageSource]=useState<{page:number;text:string[]}>();
  const [pageIssue,setPageIssue]=useState("");
  const [selectedPart,setSelectedPart]=useState(0);
  const [showOriginal,setShowOriginal]=useState(false);
  const [range,setRange]=useState(false);
  const [from,setFrom]=useState(1);
  const [to,setTo]=useState(1);
  const [info,setInfo]=useState("");
  const [saving,setSaving]=useState(false);
  const card=useRef<HTMLElement>(null);
  const [placement,setPlacement]=useState<React.CSSProperties>();
  const content=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const row=translations.get(keyFor(current,language));
  const available=useMemo(()=>[...translations.values()].filter(t=>t.language===language).sort((a,b)=>a.page-b.page),[translations,language]);

  useEffect(()=>{
    if(!visible){stop();return;}
    if(mode!=="bilingual")return;
    const c=new AbortController();
    setSelectedPart(0);
    setPageIssue("");
    content.current?.scrollTo({top:0});
    void readParagraphs(pdf,current,c.signal).then(text=>{
      if(!c.signal.aborted)setPageSource({page:current,text});
    }).catch(e=>{if(!c.signal.aborted)setPageIssue(readError(e,"页面文字读取失败。"));});
    return ()=>c.abort();
  },[visible,mode,current,pdf,stop]);

  useLayoutEffect(()=>{
    if(!visible || mode!=="fragment" || !fragment)return;
    const frame=card.current?.parentElement;
    const sheet=frame?.querySelector<HTMLElement>('.pdf-reader__page-surface[data-page-number="'+fragment.page+'"]');
    if(!frame||!sheet)return;
    const place=()=>{
      const r=sheet.getBoundingClientRect(), pos=fragment.region;
      if(!r.width||!r.height)return;
      setPlacement(passageCard(frame.getBoundingClientRect(),{
        left:r.left+pos.left*r.width, right:r.left+pos.right*r.width,
        top:r.top+pos.top*r.height, bottom:r.top+pos.bottom*r.height,
      }));
    };
    place();
    const resize=new ResizeObserver(place);
    resize.observe(frame);resize.observe(sheet);
    return ()=>resize.disconnect();
  },[fragment,mode,visible]);

  const ask=(action:SelectionAction,selected:Fragment,custom="")=>{
    if(busy)return;
    setInfo("");setResult(undefined);
    void run(action==="translate"?"正在翻译选段…":"正在阅读选段…",async job=>{
      const answer=await askSelection(action,selected.text,custom,job);
      job.signal.throwIfAborted();
      setResult({...selected,action,question:custom,answer:answer.text,mismatch:answer.numericMismatch});
    });
  };
  const show=(next:Mode,target?:Language)=>{
    if(target&&!busy)changeLanguage(target);
    setMode(next);changeVisible(true);setIssue("");setInfo("");
  };
  useImperativeHandle(ref,()=>({
    show,fromSelection:(action,selected)=>{
      if(busy){
        changeVisible(true);
        setInfo("请先停止或完成当前任务，再处理新的选段。");
        return;
      }
      content.current?.scrollTo({top:0});
      show("fragment");setQuestion("");setFragment(selected);setResult(undefined);
      if(action==="question")requestAnimationFrame(()=>input.current?.focus());
      else ask(action,selected);
    }
  }));
  const close=()=>{
    stop();setInfo("");changeVisible(false);
  };
  const addNote=useCallback(async(text:string)=>{
    if(attachment||!actions.append||saving)return;
    setSaving(true);
    try {
      await actions.append(paper.id,text);
      setInfo("已追加到论文笔记。");
    }catch(e){setIssue(readError(e,"保存笔记失败。"));}
    finally{setSaving(false);}
  },[actions,paper.id,saving,setIssue]);

  const translate=(first:number,last:number)=>{
    if(busy)return;
    const lang=language;
    setInfo("");
    void run("正在读取 PDF…",async job=>{
      const pages=rangeOfPages(first,last,pdf.numPages);
      let added=0,reused=0;
      const skipped:number[]=[];
      for (const page of pages){
        job.signal.throwIfAborted();
        const key=keyFor(page,lang),saved=translations.get(key);
        if(saved&&saved.pairs.length===saved.total){reused++;continue;}
        const original=await readParagraphs(pdf,page,job.signal);
        if(!original.length){skipped.push(page);continue;}
        await translatePage(original,lang,job,(part,total)=>{
          job.progress("正在翻译第 "+page+" 页"+(total>1?" · "+part+" / "+total:"")+(pages.length>1?" · 共 "+pages.length+" 页":""));
        },saved?.pairs,pairs=>{
          if(job.signal.aborted)return;
          setTranslations(cache=>new Map(cache).set(key,{page,language:lang,pairs,total:original.length}));
        });
        added++;
      }
      job.signal.throwIfAborted();
      setRange(false);
      const parts=[added?"完成 "+added+" 页":"",reused?"复用 "+reused+" 页":"",
        skipped.length?"第 "+skipped.slice(0,10).join("、")+(skipped.length>10?" 等":"")+" 页没有文字层，需先 OCR。":""].filter(Boolean);
      if(pages.length>1||skipped.length||reused)setInfo(parts.join(" · "));
    });
  };

  if(!visible)return null;
  const source=pageSource?.page===current?pageSource.text:undefined;
  const canTranslate=!!source?.length&&!busy;
  const runCount=source?translationBatches(source).length:0;
  const complete=!!row&&row.total===row.pairs.length;
  const note=result&&["### 第 "+result.page+" 页 · AI "+actionNames[result.action],"> "+result.text,
    result.question,result.answer,result.mismatch?numericHint:""].filter(Boolean).join("\n\n");
  const askQuestion=()=>{
    if(fragment&&question.trim()&&!busy)ask("question",fragment,question.trim());
  };
  return <aside ref={card} className="reading-companion" aria-label="双语与选段阅读" data-mode={mode}
    style={mode==="fragment"?placement:undefined}>
    <header className="rc-head">
      <div className="rc-tabs">
        <button type="button" aria-pressed={mode==="bilingual"} onClick={()=>show("bilingual")}>双语阅读</button>
        <button type="button" disabled={!fragment} aria-pressed={mode==="fragment"} onClick={()=>show("fragment")}>选段</button>
      </div>
      <button type="button" title="关闭阅读助手" aria-label="关闭阅读助手" onClick={close}><Icon name="close" size={15}/></button>
    </header>
    {mode==="bilingual"&&<>
      <div className="rc-bar">
        <span className="rc-page">第 {current} 页</span>
        <select aria-label="译文语言" disabled={busy} value={language}
          onChange={e=>{changeLanguage(e.target.value as Language);setIssue("");setInfo("");setSelectedPart(0);}}>
          <option value="zh">中文</option><option value="en">English</option>
        </select>
        <div className="rc-gap"/>
        {row&&<button type="button" aria-label="逐段对照" aria-pressed={showOriginal}
          onClick={()=>setShowOriginal(v=>!v)}>逐段对照</button>}
        <button type="button" title="选择翻译页码" aria-expanded={range} disabled={busy}
          onClick={()=>{setFrom(current);setTo(current);setRange(v=>!v);setIssue("");}}>选页</button>
      </div>
      {range&&<div className="rc-range">
        <span>第</span>
        <input type="number" min={1} max={pdf.numPages} aria-label="翻译起始页" value={from||""} disabled={busy}
          onChange={e=>setFrom(Number(e.target.value))}/>
        <span>至</span>
        <input type="number" min={1} max={pdf.numPages} aria-label="翻译结束页" value={to||""} disabled={busy}
          onChange={e=>setTo(Number(e.target.value))}/>
        <span>页</span>
        <button type="button" className="rc-primary" disabled={busy||from<1||to<from||to>pdf.numPages} onClick={()=>translate(from,to)}>
          翻译 {Math.max(0,to-from+1)} 页
        </button>
        <small>逐页发送所选文字，长页可能分多次调用。已译内容在本次阅读中复用。</small>
      </div>}
    </>}
    <div className="rc-scroll" ref={content}>
      {mode==="fragment"&&fragment ? <>
        <button type="button" className="rc-location" onClick={()=>locate(fragment.page,fragment.text)}>
          <Icon name="book" size={14}/>第 {fragment.page} 页 · 回到原句<Icon name="arrow-right" size={14}/></button>
        <details key={fragment.page+fragment.text.slice(0,64)} className="rc-quote">
          <summary>查看选段</summary>
          <blockquote>{mask(fragment.text)}</blockquote>
        </details>
        <div className="rc-quick">
          <button type="button" aria-label="重新翻译选段" disabled={busy} onClick={()=>ask("translate",fragment)}>
            译为{targetLanguage(fragment.text)==="zh"?"中文":"英文"}</button>
          <button type="button" disabled={busy} onClick={()=>ask("explain",fragment)}>解释这一段</button>
        </div>
        {result&&<article className="rc-answer">
          <h4><Icon name="spark" size={15}/>{result.question||actionNames[result.action]}</h4>
          <p>{result.answer}</p>
          {result.mismatch&&<small className="rc-alert">{numericHint}</small>}
          <div className="rc-quick">
            {!attachment&&actions.append&&note&&<button type="button" disabled={saving} onClick={()=>void addNote(note)}><Icon name="note" size={14}/>追加到笔记</button>}
            <button type="button" onClick={()=>{void navigator.clipboard.writeText(shareText(result.answer)).then(()=>setInfo("已复制。"),()=>setInfo("请手动复制文本。"));}}>复制</button>
          </div>
        </article>}
      </> : mode==="bilingual"&&<>
        {pageIssue&&<p className="rc-alert">{pageIssue}</p>}
        {!row&&!pageIssue&&source&&!source.length&&<div className="rc-intro">
          <Icon name="document" size={23}/><strong>这一页没有文字层</strong>
          <p>可用「扫描件识别」处理图像页，或滚动到其他页面。</p>
        </div>}
        {!row&&!pageIssue&&(!source||!!source.length)&&<div className="rc-intro">
          <div className="rc-badge">文<span>A</span></div>
          <strong>{!source?"正在读取页面…":"对照阅读第 "+current+" 页"}</strong>
          <p>译文跟随当前 PDF 页码。点击译文段落可核对原句。</p>
          <button type="button" className="rc-primary" onClick={()=>translate(current,current)} disabled={!canTranslate}>
            <Icon name="spark" size={15}/>翻译本页
          </button>
          <small>{runCount>1?"本页将分 "+runCount+" 次调用。":""}只发送本页文字，不含图片。</small>
        </div>}
        {row&&<div className="rc-paragraphs">
          {row.pairs.map(pair=><button type="button" className="rc-pair" key={pair.id}
            data-current={pair.id===selectedPart} title="定位原句"
            onClick={()=>{setSelectedPart(pair.id);locate(current,pair.original);}}>
            <small>{String(pair.id).padStart(2,"0")}</small>
            <span>{showOriginal&&<em>{mask(pair.original)}</em>}
              {pair.translation}
              {pair.numericMismatch&&<b>{numericHint}</b>}
            </span>
          </button>)}
          {!complete&&!busy&&<button type="button" className="rc-primary" onClick={()=>translate(current,current)}>继续翻译本页</button>}
        </div>}
      </>}
    </div>
    <footer>
      {busy&&<div className="rc-status" role="status"><span>{progress}</span>
        <button type="button" onClick={()=>{stop();setInfo("已停止。已完成的段落可以继续查看。");}}>停止</button></div>}
      {issue&&<p className="rc-alert" role="alert">{issue}</p>}
      {info&&<p className="rc-info" role="status">{info}</p>}
      {mode==="fragment"&&<form className="rc-compose" onSubmit={e=>{e.preventDefault();askQuestion();}}>
        <textarea ref={input} rows={1} value={question} maxLength={2400} placeholder="针对选段提问…"
          aria-label="选段问题" onChange={e=>setQuestion(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();askQuestion();}}}/>
        <button type="submit" className="rc-primary" aria-label="发送选段问题" disabled={busy||!question.trim()}>
          <Icon name="send" size={15}/></button>
      </form>}
      {mode==="bilingual"&&available.length>0&&<div className="rc-translated">
        <select aria-label="跳到已译页" value={row?row.page:""} onChange={e=>{if(e.target.value)locate(Number(e.target.value));}}>
          {!row&&<option value="">已译 {available.length} 页</option>}
          {available.map(r=><option key={r.page} value={r.page}>译文 · 第 {r.page} 页{r.pairs.length===r.total?"":"（部分）"}</option>)}
        </select>
        <button type="button" onClick={()=>downloadText("双语摘录.md",shareText("# "+paper.title+
          "\n\nAI 对照译文 · 请对照原文核验数字与术语\n\n"+available.map(pageMarkdown).join("\n\n")))}>
          <Icon name="download" size={14}/>导出译文</button>
      </div>}
      <p className="rc-disclosure" title={actions.model}>{actions.model} · {mode==="fragment"?"仅发送选段和问题":"按所选页发送文字"}，可能计费</p>
    </footer>
  </aside>;
});
