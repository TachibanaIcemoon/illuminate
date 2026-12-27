import {anonymizeText as mask} from "../../shared/anonymize";
import {tokenizeScientificRichText} from "../../shared/literature/chemicalFormulaTypography";
import {Fragment,useEffect,useRef,useState,type ReactNode} from "react";
import { Icon } from "../components/Icon";
import {downloadText} from "../utils/download";
import {jointReading,readingCalls,jointProofs,jointMarkdown,type ReadKind,type JointResult,type Claim} from "./joint";
import {confirmSources,type Proof} from "./sources";
import type {SessionProps} from "./ReadingSession";
import {CoverageList,livePdf} from "./ReadingSession";
import {proofKey} from "./proofs";

const readingLabels={answer:"联合问答",review:"综述草稿",local:"查找原文"} as const;
const examples:readonly [ReadKind,string][]=[
  ["answer","这些论文有哪些共同发现和不同结论？"],
  ["answer","比较研究方法、适用范围和局限。"],
  ["review","按研究主题撰写综述，区分共识与尚待验证的判断。"],
];

function renderChemText(text:string):ReactNode {
  if(!text)return "";
  const tokens=tokenizeScientificRichText(text);
  if(tokens.length===0)return text;
  if(tokens.length===1&&tokens[0].kind==="text")return tokens[0].value;
  return tokens.map((tok,i)=>tok.kind==="sub"?<sub key={i}>{tok.value}</sub>:
    tok.kind==="sup"?<sup key={i}>{tok.value}</sup>:<Fragment key={i}>{tok.value}</Fragment>);
}
export function JointPane({active,papers,index,library,job,request,model,result,update,jump}:SessionProps&{
  active:boolean;result?:JointResult;update:(r:JointResult)=>void;
}){
  const [kind,choose]=useState<ReadKind>(result?.kind??(request?.offline?"local":"answer"));
  const [question,setQuestion]=useState("");
  const [follow,setFollow]=useState(true);
  const [preview,setPreview]=useState(false);
  const [includeQuotes,setInclude]=useState(true);
  const [confirm,setConfirm]=useState(false);
  const [previous,setPrevious]=useState<JointResult[]>([]);
  const input=useRef<HTMLTextAreaElement>(null);
  const scroller=useRef<HTMLDivElement>(null);
  const asked=useRef<typeof request>(undefined);
  const current=useRef(0);
  const busy=job.busy;
  const canFollow=!!result&&result.kind!=="local"&&kind!=="local";

  useEffect(()=>{
    if(!active){setPreview(false);setConfirm(false);return;}
    if(request?.offline) choose("local");
    if(request&&request.view==="read"&&request!==asked.current){
      asked.current=request;
      if(request.prompt){
        setQuestion(request.prompt);
        choose(request.offline?"local":/综述/.test(request.prompt)?"review":"answer");
      }
    }
  },[active,request]);
  useEffect(()=>()=>{current.current++;},[]);

  useEffect(()=>{
    if(!active||!request?.resume||request.resume.id!==result?.id)return;
    const handle=requestAnimationFrame(()=>{
      const target=scroller.current?.querySelector<HTMLElement>('[data-resumed="true"]');
      if(!target)return;
      const parent=target.closest("details");
      if(parent)parent.open=true;
      target.querySelector("button")?.focus({preventScroll:true});
      target.scrollIntoView({block:"nearest"});
    });
    return ()=>cancelAnimationFrame(handle);
  },[active,request,result?.id]);

  const ask=()=>{
    if(!question.trim()||!request||busy||(kind!=="local"&&request.offline))return;
    const work=++current.current;
    const text=question.trim();
    const prior=result;
    setConfirm(false);
    setPreview(false);
    if(prior)setPrevious(items=>[prior,...items].slice(0,8));
    scroller.current?.scrollTo({top:0});
    void job.run("准备所选文献…",async task=>{
      await jointReading({question:text,kind,papers,api:livePdf(library),index,job:task,previous:canFollow&&follow?prior:undefined,
        onUpdate:r=>{if(work===current.current)update(r);}});
      if(!task.signal.aborted&&work===current.current)setQuestion("");
    });
  };

  const exportResult=()=>{
    if(!result||!confirm||busy||request?.readOnly)return;
    const source=result;
    void job.run("复查引用和原文…",async task=>{
      await confirmSources(library.libraryRef.current.papers,source.coverage,jointProofs(source),index,livePdf(library),task.signal);
      task.signal.throwIfAborted();
      downloadText(readingLabels[source.kind]+".md",jointMarkdown(source,includeQuotes));
      setPreview(false);setConfirm(false);
    });
  };
  const scopeCount=(r:JointResult,proof:Proof)=>r.coverage.findIndex(item=>item.ref.id===proof.ref.id)+1;
  const snippets=(r:JointResult,proofs:Proof[],inline=false)=><div className="rr-proof-list">
    {proofs.map(proof=><div key={proofKey(proof)} className="rr-proof"
        data-resumed={request?.resume?.id===r.id&&request.resume.proof===proofKey(proof)}>
      <button type="button" className="rr-link" title={mask(proof.ref.title)} onClick={()=>jump(proof)} disabled={busy}>
        <Icon name="book" size={14}/><b>文献 {scopeCount(r,proof)} · 第 {proof.page} 页</b>
        <span>{renderChemText(mask(proof.ref.title))}</span><Icon name="arrow-right" size={14}/></button>
      <p className={inline?"rr-excerpt":""}>{renderChemText(mask(proof.quote))}</p>
    </div>)}
  </div>;
  const claims=(r:JointResult,rows:Claim[])=>rows.map((item,i)=>
    <article className="rr-claim" key={i}>
      <h4 data-topic={item.topic}>{renderChemText(mask(item.topic))}</h4>
      <p>{renderChemText(mask(item.text))}</p>
      <details open={i===0}>
        <summary><Icon name="library" size={13}/>原文依据 · {item.proofs.length} 处
          <Icon name="chevron" size={13}/></summary>
        {snippets(r,item.proofs)}
      </details>
    </article>);
  const ready=result?.coverage.filter(c=>c.verified>0).length??0;
  const calls=readingCalls(papers.length,kind);
  if(preview&&result)return <section className="rr-share">
    <header><h3>导出预览</h3>
      <label><input type="checkbox" checked={includeQuotes} disabled={busy||result.kind==="local"}
        onChange={e=>{setInclude(e.target.checked);setConfirm(false);}}/>包含原文摘录</label>
    </header>
    <pre>{jointMarkdown(result,includeQuotes)}</pre>
    <footer className="rr-actions">
      <label><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/>已核对内容和分享范围</label>
      <div className="rr-spacer"/>
      <button type="button" onClick={()=>setPreview(false)} disabled={busy}>返回</button>
      <button type="button" className="rr-primary" disabled={busy||!confirm||request?.readOnly}
        onClick={exportResult}>确认导出 Markdown</button>
    </footer>
  </section>;
  return <div className="rr-joint">
    <div className="rr-joint-body" ref={scroller}>
      {!result?<div className="rr-joint-intro">
        <div className="rr-badge"><Icon name="book" size={26}/></div>
        <h3>一起读这 {papers.length} 篇文献</h3>
        <p>围绕一个问题比较结论，或直接查找原文。</p>
        <div className="rr-chosen">{papers.slice(0,3).map((p,i)=>
          <button type="button" key={p.id} onClick={()=>jump({ref:p,page:1,quote:""})} title={mask(p.title)} disabled={busy}>
            <small>{i+1}</small><span>{renderChemText(mask(p.title))}</span><Icon name="arrow-right" size={14}/>
          </button>)}{papers.length>3&&<span>等 {papers.length} 篇</span>}</div>
        {!request?.offline&&<div className="rr-prompts">{examples.map(([mode,q])=>
          <button type="button" key={q} onClick={()=>{choose(mode);setQuestion(q);input.current?.focus();}} disabled={busy}>
            <Icon name={mode==="review"?"note":"spark"} size={13}/>{q}
          </button>)}</div>}
      </div>:
      <div className="rr-article">
        <div className="rr-doc-title"><span>{readingLabels[result.kind]}</span>
          <div className="rr-spacer"/>
          {previous.length>0&&<select aria-label="查看本次提问记录" disabled={busy} value={result.id} onChange={e=>{
            const next=previous.find(r=>r.id===e.target.value);
            if(next){setPrevious(items=>[result,...items.filter(r=>r.id!==next.id)]);update(next);choose(next.kind);}
          }}>
            <option value={result.id}>当前问题</option>
            {previous.map(r=><option value={r.id} key={r.id}>{mask(r.question)}</option>)}</select>}
          {!request?.readOnly&&<button type="button" className="rr-quiet" disabled={busy||!ready}
            onClick={()=>{setInclude(true);setConfirm(false);setPreview(true);}}><Icon name="download" size={14}/>导出</button>}
        </div>
        <h3>{renderChemText(mask(result.question))}</h3>
        <div className="rr-result-meta">
          {result.kind==="local"&&<span>本地匹配 {result.matches.length} 处</span>}
          {result.kind!=="local"&&<span>原句已逐条比对，解释需人工核实</span>}
          {result.rejected>0&&<span className="rr-warning">省略 {result.rejected} 条依据不足的陈述</span>}
        </div>
        {result.warning&&<p className="rr-warning">{renderChemText(mask(result.warning))}</p>}
        {result.summary.length>0&&<><h4>综合阅读</h4>{claims(result,result.summary)}<h4>分批证据</h4></>}
        {claims(result,result.claims)}
        {result.matches.length>0&&snippets(result,result.matches,true)}
        {!ready&&!busy&&<p className="rr-no-proof">没有可核对的原文结果。可改用更具体的关键词，或检查本次处理范围。</p>}
        {!busy&&<details className="rr-coverage-detail" open={!ready}>
          <summary>查看处理范围和未匹配原因</summary><CoverageList items={result.coverage}/>
        </details>}
      </div>}
    </div>
    <div className="rr-compose-area">
      <div className="rr-question">
        <textarea ref={input} value={question} rows={2} maxLength={1800} disabled={busy}
          aria-label="文献问题" placeholder={kind==="local"?"输入关键词，在所选 PDF 中查找…":result?"继续围绕这些论文提问…":"想在这些论文中了解什么？"}
          onChange={e=>setQuestion(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();ask();}}}/>
        <div>
          <div className="rr-kind">
            {(Object.keys(readingLabels) as ReadKind[]).map(m=><button type="button" key={m}
              disabled={busy||!!request?.offline&&m!=="local"} aria-pressed={m===kind} onClick={()=>choose(m)}>{readingLabels[m]}</button>)}
          </div>
          {canFollow&&<label className="rr-follow" title={mask(result.question)}>
            <input type="checkbox" checked={follow} disabled={busy} onChange={e=>setFollow(e.target.checked)}/>附上上一问
          </label>}
          <button type="button" className="rr-primary" onClick={ask} disabled={busy||!question.trim()||!!request?.offline&&kind!=="local"}>
            <Icon name={kind==="local"?"search":"send"} size={15}/>{kind==="local"?"查找":kind==="review"?"生成综述":"提问"}
          </button>
        </div>
      </div>
      <p>{kind==="local"?"仅在所选论文的可读文字中检索，不请求模型。":
        model+" · 最多 "+calls+" 次调用，发送所选论文题名、候选段落和问题，可能计费。"}</p>
    </div>
  </div>;
}
