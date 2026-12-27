import {anonymizeText as mask} from "../../shared/anonymize";
import {tokenizeScientificRichText} from "../../shared/literature/chemicalFormulaTypography";
import {Fragment,lazy,Suspense,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {literatureTable} from "../calculator/transfer";
import { Icon } from "../components/Icon";
import { downloadBlob } from "../utils/download";
import type {ResearchController} from "../research/useResearchConversations";
import {comparisonSeries} from "./series";
import {ComparisonPlot} from "./ComparisonPlot";
import {ConditionTransfer} from "./ConditionTransfer";
import {confirmSources} from "./sources";
import { ReadingError } from "./readingModel";
import {CoverageList,livePdf,type SessionProps} from "./ReadingSession";
import {compareSelected,openComparison,parseFields,reviewRow,schemaLabels,schemas,valueOf,
  verdictLabels,type CompareRow,type Comparison,type Schema,type Verdict} from "./comparison";

const xlsxType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const TransferDialog=lazy(()=>import("../calculator/TransferDialog").then(m=>({default:m.TransferDialog})));
type Props=SessionProps & {controller:ResearchController;close:()=>void;active:boolean;result?:Comparison;update:(v:Comparison)=>void};

function chooseSchema(text:string):Schema {
  return /计算|DFT|AIMD|VASP|CP2K|基组|赝势|泛函|截断能|模拟/.test(text)?"compute":"reaction";
}

function renderChemText(text:string):ReactNode {
  if(!text)return "";
  const tokens=tokenizeScientificRichText(text);
  if(tokens.length===0)return text;
  if(tokens.length===1&&tokens[0].kind==="text")return tokens[0].value;
  return tokens.map((tok,i)=>tok.kind==="sub"?<sub key={i}>{tok.value}</sub>:
    tok.kind==="sup"?<sup key={i}>{tok.value}</sup>:<Fragment key={i}>{tok.value}</Fragment>);
}

function ReviewDrawer({row,fields,onClose,onSave,onOpen,readOnly}:{
  row:CompareRow;fields:string[];onClose:()=>void;onSave:(row:CompareRow)=>void;onOpen:()=>void;readOnly:boolean;
}){
  const ref=useRef<HTMLDialogElement>(null);
  const [values,setValues]=useState<Record<string,string>>({...row.original,...row.edits});
  const [note,setNote]=useState(row.note);
  const [error,setError]=useState("");
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();return ()=>dialog.close();
  },[]);
  const apply=(verdict:Verdict)=>{
    try{onSave(reviewRow(row,fields,values,note,verdict));}
    catch(e){setError(e instanceof ReadingError?e.message:"请检查对应字段。");}
  };
  const [discard,setDiscard]=useState(false);
  const changed=fields.some(k=>(values[k]??"").trim()!==valueOf(row,k))||note!==row.note;
  const dismiss=()=>{if(changed)setDiscard(true);else onClose();};
  return <dialog ref={ref} className="rr-detail" aria-label="核对文献原文" onCancel={e=>{e.preventDefault();dismiss();}}>
    <header><h3>核对原文</h3>
      <button type="button" className="rr-icon" aria-label="关闭核对" title="关闭" onClick={dismiss}><Icon name="close"/></button></header>
    {discard&&changed&&<div className="rr-batch" role="alert">
      <strong>放弃未保存的更正？</strong><div className="rr-spacer"/>
      <button type="button" onClick={()=>setDiscard(false)}>继续核对</button>
      <button type="button" className="rr-exclude" onClick={onClose}>放弃更正</button>
    </div>}
    <div className="rr-detail-body">
      <h4>{renderChemText(mask(row.ref.title))}</h4>
      <small>{row.ref.doi?"DOI "+row.ref.doi+" · ":""}{row.ref.attachmentRole==="supplement"?"补充材料":"正文"} 第 {row.page} 页</small>
      <blockquote>{renderChemText(mask(row.quote))}</blockquote>
      <button type="button" className="rr-link" onClick={onOpen} disabled={changed} title={changed?"请先保存修改":undefined}>
        <Icon name="book" size={15}/>打开 PDF 原句 <Icon name="arrow-right" size={13}/></button>
      <div className="rr-fields">{fields.map(field=>{
        const value=values[field]??"";
        const source=row.original[field]??"";
        return <label key={field}>
          <span>{renderChemText(mask(field))}</span>
          <input aria-label={"核对 "+field} readOnly={readOnly} maxLength={300} value={value}
            placeholder="未提取" data-edited={value!==source}
            onChange={e=>{setError("");setValues({...values,[field]:e.target.value});}}/>
          {source!==value&&<small>原始摘录　{renderChemText(mask(source))||"未提取"}</small>}
        </label>;
      })}</div>
      <label className="rr-note">核对说明
        <textarea readOnly={readOnly} aria-label="核对说明" maxLength={600} rows={2} value={note}
          onChange={e=>{setError("");setNote(e.target.value);}} placeholder="人工更正时请填写依据…"/>
      </label>
      <p className="rr-muted">请核对实验归属、单位和条件。原始摘录会单独保留，文献数值仅作参考。</p>
      {error&&<p className="rr-error" role="alert">{error}</p>}
    </div>
    {!readOnly&&<footer className="rr-actions">
      {row.verdict!=="excluded"&&<button type="button" className="rr-exclude" onClick={()=>apply("excluded")}>排除此行</button>}
      <div className="rr-spacer"/>
      <button type="button" onClick={()=>apply("pending")}>{row.verdict==="excluded"?"恢复为待核对":"保存待核对"}</button>
      <button type="button" className="rr-primary" onClick={()=>apply("checked")}><Icon name="check" size={15}/>确认此行</button>
    </footer>}
  </dialog>;
}

export function ComparisonPane({active,papers,library,job,index,request,model,result,update,jump,controller,close}:Props){
  const initialKind=result?.plan.kind??request?.table?.plan.kind??chooseSchema(request?.prompt??"");
  const [kind,setKind]=useState<Schema>(initialKind);
  const [fields,setFields]=useState<string[]>([...(result?.plan.fields??schemas[initialKind])]);
  const [custom,setCustom]=useState(result?.plan.kind==="custom"?result.plan.fields.join("，"):"");
  const [goal,setGoal]=useState(result?.plan.goal??(request?.view==="compare"?request.prompt?.slice(0,1200)??"":""));
  const [settings,setSettings]=useState(!result);
  const [current,setCurrent]=useState<CompareRow>();
  const [status,setStatus]=useState<Verdict|"all">("all");
  const [preview,setPreview]=useState(false);
  const [plot,setPlot]=useState(false);
  const [sendToPlot,transfer]=useState(false);
  const [checkedOnly,setCheckedOnly]=useState(false);
  const [includeQuotes,setQuotes]=useState(true);
  const [numeric,setNumeric]=useState(true);
  const [approved,setApproved]=useState(false);
  const [replace,setReplace]=useState(false);
  const incoming=useRef(request);
  const operation=useRef(0);
  const scroller=useRef<HTMLDivElement>(null);
  const viewFields=result?.plan.fields??[];
  const canExport=!!result?.rows.some(row=>row.verdict!=="excluded")&&!request?.readOnly;
  const busy=job.busy;
  const retry=result?.coverage.filter(c=>c.state==="error"||c.state==="waiting"||c.state==="cancelled").length??0;
  const rows=useMemo(()=>result?.rows.filter(r=>status==="all"||r.verdict===status)??[],[status,result]);
  const indicators=useMemo(()=>comparisonSeries(rows,viewFields),[rows,viewFields]);
  const transferTable=useMemo(()=>sendToPlot&&result?literatureTable(result,rows,indicators):undefined,
    [sendToPlot,result,rows,indicators]);
  const chart=plot&&!preview;
  const included=result?.rows.filter(r=>r.verdict!=="excluded"&&(!checkedOnly||r.verdict==="checked"))??[];
  const unavailable=result?.coverage.filter(c=>c.state!=="ready").length??0;
  const pickKind=(k:Schema)=>{setKind(k);setFields([...schemas[k]]);job.setIssue("");};

  useEffect(()=>{
    if(!active){setCurrent(undefined);setPreview(false);setApproved(false);transfer(false);return;}
    if(incoming.current===request)return;
    incoming.current=request;transfer(false);
    if(request?.resume?.rowID&&request.resume.id===result?.id){
      const row=result.rows.find(row=>row.id===request.resume?.rowID);
      if(row){setSettings(false);setCurrent(row);}
      return;
    }
    if(request?.view==="compare"&&request.prompt){
      setGoal(request.prompt.slice(0,1200));setSettings(true);setReplace(false);
      const preset=chooseSchema(request.prompt);
      setKind(preset);setFields([...schemas[preset]]);
    }
  },[active,request,result]);
  useEffect(()=>()=>{operation.current++;},[]);

  const begin=(resume=false)=>{
    if(busy||!request||request.offline)return;
    job.setIssue("");
    try{
      const initial=resume&&result?result:openComparison(papers,{kind,
        fields:kind==="custom"?parseFields(custom):fields,goal});
      if(!resume&&result&&!replace){setReplace(true);return;}
      const run=++operation.current;
      const api=livePdf(library);
      setReplace(false);setSettings(false);setStatus("all");setCurrent(undefined);setPlot(false);
      scroller.current?.scrollTo({top:0,left:0});
      void job.run("准备所选论文…",task=>compareSelected({papers,index,api,job:task,initial,
        onUpdate:next=>{if(operation.current===run)update(next);}}).then(()=>undefined));
    }catch(error){job.setIssue(error instanceof ReadingError?error.message:"请检查字段。");}
  };

  const exportXlsx=()=>{
    if(!approved||!result||!included.length||!canExport||busy)return;
    void job.run("核对来源并生成 Excel…",async task=>{
      await confirmSources(library.libraryRef.current.papers,result.coverage,included,index,livePdf(library),task.signal);
      const {comparisonWorkbook}=await import("./workbook");
      task.signal.throwIfAborted();
      const bytes=comparisonWorkbook(result,{checkedOnly,includeQuotes,numeric});
      task.signal.throwIfAborted();
      downloadBlob("文献对照-"+schemaLabels[result.plan.kind]+".xlsx",new Blob([bytes],{type:xlsxType}));
      setPreview(false);setApproved(false);
    });
  };

  if(settings||!result) return <div className="rr-setup">
    <div className="rr-planner">
      <div className="rr-doc-title"><Icon name="grid" size={16}/>数据对照</div>
      <h3>要从文献中提取哪些信息？</h3>
      <p className="rr-muted">同一篇可有多组条件。只保留能在对应原句中找到的字段，缺失项留空。</p>
      <div className="rr-presets">
        {(Object.keys(schemas) as Schema[]).map(id=>
          <button type="button" key={id} aria-pressed={kind===id} onClick={()=>pickKind(id)}>
            <Icon name={id==="reaction"?"flask":id==="compute"?"cube":"sliders"} size={17}/>
            {schemaLabels[id]}
          </button>)}
      </div>
      {kind==="custom"?<label className="rr-note">自定义列
        <input aria-label="自定义列" placeholder="例如，方法、样品、检测限、线性范围" value={custom} maxLength={520}
          onChange={e=>setCustom(e.target.value)}/>
      </label>:<div role="group" aria-label="提取字段" className="rr-chips">
        {schemas[kind].map(f=><button type="button" key={f} aria-pressed={fields.includes(f)}
          onClick={()=>setFields(current=>schemas[kind].filter(k=>k===f?!current.includes(k):current.includes(k)))}>
          <Icon name={fields.includes(f)?"check":"plus"} size={13}/>{f}
        </button>)}
      </div>}
      <label className="rr-note">提取重点 <small>可选</small>
        <textarea rows={3} aria-label="提取重点" maxLength={1200} value={goal} onChange={e=>setGoal(e.target.value)}
          placeholder={kind==="compute"?"例如，只比较正文和补充材料中优化结构时使用的设置。":"例如，区分不同温度的筛选结果，保留单位。"} />
      </label>
      <p className="rr-cost">{request?.offline?"此请求限定仅本地处理。可在联合阅读中使用「查找原文」。":
        model+" · 发送勾选论文的题名、候选段落和提取要求，最多 "+papers.length+" 次调用，可能计费。"}</p>
      {replace&&<p className="rr-warning">重新提取会替换当前对照表。需要保留时请先保存到项目。</p>}
      <div className="rr-plan-actions">
        {result&&<button type="button" onClick={()=>{setSettings(false);setReplace(false);job.setIssue("");}}>回到表格</button>}
        <button type="button" className="rr-primary" disabled={busy||!!request?.offline||(kind==="custom"?!custom.trim():!fields.length)}
          onClick={()=>begin()}><Icon name="spark" size={15}/>{replace?"确认重新提取":"开始提取"} · {papers.length} 篇</button>
      </div>
    </div>
  </div>;

  const shown=preview?included:rows;
  return <div className="rr-results">
    <header className="rr-result-bar">
      <strong>{preview?"Excel 导出预览":schemaLabels[result.plan.kind]}</strong>
      <span className="rr-muted">{shown.length} 行</span>
      {preview ? <>
        <label><input type="checkbox" checked={checkedOnly} disabled={busy} onChange={e=>{setCheckedOnly(e.target.checked);setApproved(false);}}/>
          仅已核对</label>
        <label><input type="checkbox" checked={includeQuotes} disabled={busy} onChange={e=>{setQuotes(e.target.checked);setApproved(false);}}/>
          包含原文</label>
        <label><input type="checkbox" checked={numeric} disabled={busy} onChange={e=>{setNumeric(e.target.checked);setApproved(false);}}/>
          附数值明细</label>
      </> : <>
        <select aria-label="按核对状态筛选" value={status} onChange={e=>setStatus(e.target.value as typeof status)}>
          <option value="all">所有行</option>
          {(Object.keys(verdictLabels) as Verdict[]).map(v=><option key={v} value={v}>{verdictLabels[v]}</option>)}
        </select>
        {(plot||indicators.length>0)&&<div className="rr-view-mode" role="group" aria-label="文献对照视图">
          <button type="button" aria-pressed={!plot} onClick={()=>setPlot(false)}><Icon name="grid" size={13}/>表格</button>
          <button type="button" aria-pressed={plot} onClick={()=>setPlot(true)}><Icon name="chart" size={13}/>图示</button>
        </div>}
        <div className="rr-spacer"/>
        {!!retry&&!request?.offline&&<button type="button" disabled={busy} onClick={()=>begin(true)}>继续未完成 · {retry} 篇</button>}
        {request&&active&&!request.readOnly&&!busy&&result.plan.kind==="reaction"&&
          <ConditionTransfer table={result} projectID={request.projectID} close={close} controller={controller} library={library} index={index}/>}
        {request&&active&&!request.readOnly&&indicators.length>0&&<button type="button" disabled={busy}
          title="仅带入已核对且单位一致的数值" onClick={()=>transfer(true)}>
          <Icon name="calculator" size={14}/>计算器</button>}
        <button type="button" disabled={busy} onClick={()=>{setReplace(false);setSettings(true);}}>调整字段</button>
        <button type="button" className="rr-primary" disabled={!canExport||busy}
          onClick={()=>{setCheckedOnly(status==="checked");setQuotes(true);setPreview(true);setApproved(false);}}>
          <Icon name="download" size={14}/>导出 Excel</button>
      </>}
    </header>
    {result.warning&&<p className="rr-warning">{renderChemText(mask(result.warning))}</p>}
    {request&&active&&!request.readOnly&&transferTable&&<Suspense fallback={null}>
      <TransferDialog projectID={request.projectID} table={transferTable}
        close={()=>transfer(false)} leave={close} validate={async(indices,signal)=>{
          const api=library.desktopAPI?.pdf;
          if(!api)throw new ReadingError("请在桌面版核对来源。");
          const chosen=indices.map(n=>transferTable.indices?.get(n)).filter((r):r is CompareRow=>!!r&&r.verdict==="checked");
          if(chosen.length!==indices.length)throw new ReadingError("对照表已变化，请重新核对。");
          await confirmSources(controller.desk.papers(request.projectID),result.coverage,chosen,index,api,signal);
        }}/>
    </Suspense>}
    {preview?<p className="rr-advice">导出 {included.length} 行和对应来源，包含核对说明。{numeric?"单值与单位分列，保留原文写法。":""}人工更正会保留原值。
      {!checkedOnly&&included.some(r=>r.verdict==="pending")?" 含待核对记录。":""}</p>:
      !chart&&<p className="rr-advice">点击行核对原文。横线表示未提取，蓝色标注人工更正。</p>}
    <div className="rr-data-scroll" ref={scroller}>
      {chart?<ComparisonPlot series={indicators} count={rows.length} review={setCurrent}/>:shown.length>0?<table className="rr-data-table">
        <thead><tr>
          <th>文献与页码</th>
          <th>状态</th>
          {viewFields.map(f=><th key={f}>{renderChemText(mask(f))}</th>)}
          {preview&&includeQuotes&&<th>原文摘录</th>}
          {preview&&<th>核对说明</th>}
        </tr></thead>
        <tbody>{shown.map(item=>
          <tr key={item.id} data-verdict={item.verdict} onClick={()=>{if(!busy&&!preview)setCurrent(item);}}>
            <td>
              <button type="button" disabled={busy} onClick={event=>{event.stopPropagation();if(preview)jump(item,shown.map(r=>r.id));else setCurrent(item);}}>
                <strong title={mask(item.ref.title)}>{renderChemText(mask(item.ref.title))}</strong>
                <small>{item.ref.attachmentRole==="supplement"?"补充材料 · ":""}第 {item.page} 页{preview?" ↗":" · 查看依据"}</small>
              </button>
            </td>
            <td><span className="rr-verdict">{verdictLabels[item.verdict]}</span></td>
            {viewFields.map(f=><td key={f} data-edited={Object.hasOwn(item.edits,f)}>
              {renderChemText(mask(valueOf(item,f)))||<span className="rr-muted">—</span>}
              {preview&&Object.hasOwn(item.edits,f)&&<small>原值 {renderChemText(mask(item.original[f]??""))||"未提取"}</small>}
            </td>)}
            {preview&&includeQuotes&&<td className="rr-evidence-col">{renderChemText(mask(item.quote))}</td>}
            {preview&&<td className="rr-evidence-col">{renderChemText(mask(item.note))||"—"}</td>}
          </tr>)}</tbody>
      </table>:!busy&&<div className="rr-blank"><strong>
        {result.rows.length?"当前筛选下没有数据行":"未找到可逐字核对的数据"}
      </strong><span>可检查处理范围和未匹配原因，或调整字段。</span></div>}
      {(!busy||unavailable>0)&&<details className="rr-coverage-detail" open={!!unavailable&&!busy&&!result.rows.length}>
        <summary>核对详情
          <span>{[["blank","无文字层"],["noMatch","未匹配"],["partial","部分匹配"],["error","失败"],["cancelled","未处理"]]
            .map(([id,name])=>{const n=result.coverage.filter(item=>item.state===id).length;return n?name+" "+n+" 篇":"";})
            .filter(Boolean).join(" · ")|| (busy?"正在处理":"全部通过")}</span>
        </summary>
        <CoverageList items={result.coverage}/>
      </details>}
    </div>
    {preview?<footer className="rr-actions">
      <label><input type="checkbox" aria-label="已核对导出范围" checked={approved} disabled={busy} onChange={e=>setApproved(e.target.checked)}/>
        已核对内容和分享范围</label><div className="rr-spacer"/>
      <button type="button" disabled={busy} onClick={()=>{setPreview(false);setApproved(false);}}>返回</button>
      <button type="button" className="rr-primary" disabled={!approved||busy||!included.length||!canExport} onClick={exportXlsx}>确认导出 Excel</button>
    </footer>:<footer className="rr-actions rr-tally">
      {(Object.keys(verdictLabels) as Verdict[]).map(v=><span key={v}>{verdictLabels[v]} <b>{result.rows.filter(r=>r.verdict===v).length}</b></span>)}
      <div className="rr-spacer"/><span>文献值仅供参考</span>
    </footer>}
    {current&&active&&<ReviewDrawer row={current} fields={viewFields}
      onClose={()=>setCurrent(undefined)} readOnly={!!request?.readOnly}
      onOpen={()=>{setCurrent(undefined);jump(current,shown.map(r=>r.id));}}
      onSave={next=>{update({...result,rows:result.rows.map(row=>row.id===next.id?next:row)});setCurrent(undefined);}}/>}
  </div>;
}
