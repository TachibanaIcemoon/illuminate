import {anonymizeText as mask} from "../../shared/anonymize";
import {useEffect,useRef,useState} from "react";
import type {Paper} from "../../shared/models";
import {Icon} from "../components/Icon";
import {parseTags,type PaperChange} from "./catalog";
import {classifySelection,groupSize,type Suggestion} from "./intelligence";
import {readError,useReadingTask} from "./readingModel";

interface Props {
  selected:Paper[];
  model:string;
  initial?:string;
  onClose():void;
  save:(change:PaperChange,ids:string[])=>Promise<void>;
  choose:(ids:string[])=>void;
}

interface Draft extends Suggestion {selected:boolean; value:string}
const level={"直接相关":0,"可能相关":1,"待核对":2};
export function SmartTags({selected,model,initial,onClose,save,choose}:Props) {
  const ref=useRef<HTMLDialogElement>(null);
  const job=useReadingTask();
  const [topic,setTopic]=useState(initial?.slice(0,400)??"");
  const [withSummary,setWithSummary]=useState(false);
  const [suggestions,setSuggestions]=useState<Draft[]>([]);
  const [saving,setSaving]=useState(false);
  const [attempted,setAttempted]=useState(false);
  const markers=suggestions.filter(s=>s.selected);
  const calls=Math.ceil(selected.length/groupSize);
  useEffect(()=>{
    const modal=ref.current!;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  const generate=()=>{
    if(!selected.length||job.busy||saving)return;
    setSuggestions([]);setAttempted(true);
    void job.run("整理题录…",async task=>{
      await classifySelection(selected,topic,withSummary,task,items=>{
        if(task.signal.aborted)return;
        const drafts=items.map(item=>({...item,value:item.tags.join("，"),selected:item.relevance!=="待核对"}));
        drafts.sort((a,b)=>(a.relevance?level[a.relevance]:0)-(b.relevance?level[b.relevance]:0));
        setSuggestions(drafts);
      });
    });
  };
  const dismiss=()=>{if(!saving){job.stop();onClose();}};
  const patch=(id:string,change:Partial<Draft>)=>{
    job.setIssue("");
    setSuggestions(prev=>prev.map(s=>s.id===id?{...s,...change}:s));
  };
  const apply=async()=>{
    if(!markers.length||saving||job.busy)return;
    setSaving(true);
    try{
      const tags=new Map<string,string[]>();
      for (const item of markers){
        const values=parseTags(item.value.split(/[,，;；]/));
        if(!values.length){job.setIssue("已勾选的文献至少需要一个标签。");return;}
        tags.set(item.id,values);
      }
      await save({kind:"curated",tags},[...tags.keys()]);
      onClose();
    }catch(e){job.setIssue(readError(e,"未保存。请检查单个标签不超过 48 个字符，每篇不超过 40 个。"));}
    finally{setSaving(false);}
  };
  return <dialog className="rr-detail rr-smart" aria-label="智能分类" ref={ref}
    onCancel={event=>{event.preventDefault();dismiss();}}>
    <header><h3>智能分类 · {selected.length} 篇</h3>
      <button type="button" className="rr-icon" disabled={saving} aria-label="关闭智能分类" onClick={dismiss}><Icon name="close"/></button></header>
    <div className="rr-detail-body">
      {!attempted||!suggestions.length ? <>
        <p>为所选文献推荐主题标签。填写研究主题后，还可以按语义相关性筛选。</p>
        <label className="rr-note">研究主题 <small>可选</small>
          <input aria-label="分类研究主题" value={topic} disabled={job.busy} maxLength={400}
            placeholder="例如，界面溶剂对催化选择性的影响" onChange={e=>setTopic(e.target.value)}/>
        </label>
        <div className="rr-smart-titles">{selected.map(p=><span title={mask(p.title)} key={p.id}><Icon name="document" size={14}/>{mask(p.title)}</span>)}</div>
        <label className="rr-share-abstract"><input type="checkbox" checked={withSummary} disabled={job.busy}
          onChange={e=>setWithSummary(e.target.checked)}/>附上已有分析摘要（每篇最多 900 字）</label>
        <p className="rr-muted">{model} · 发送已选文献的题名、已提取概念{withSummary?"、摘要":""}及本次主题，最多 {calls} 次调用，可能计费。不发送 PDF、笔记、对话或本地路径。</p>
      </>:<>
        <p>已对应 {suggestions.length} / {selected.length} 篇的原始信息。可修改或取消勾选，未返回有效依据的文献不作变更。</p>
        <div className="rr-smart-rows">{suggestions.map(item=><section key={item.id} data-enabled={item.selected}>
          <label><input type="checkbox" checked={item.selected} aria-label={"采用 "+mask(item.title)}
            disabled={job.busy||saving} onChange={e=>patch(item.id,{selected:e.target.checked})}/>
            <strong>{mask(item.title)}</strong>
            {item.relevance&&<small data-rank={item.relevance}>{item.relevance}</small>}
          </label>
          <p>「{item.basis}」 {item.reason}</p>
          <input type="text" aria-label={"建议标签 "+mask(item.title)} maxLength={250} value={item.value} disabled={job.busy||!item.selected||saving}
            onChange={e=>patch(item.id,{value:e.target.value})}/>
        </section>)}</div>
      </>}
    </div>
    {job.issue&&<p className="rr-error" role="alert">{job.issue}</p>}
    <footer className="rr-actions">
      {job.busy?<><span role="status">{job.progress}</span><div className="rr-spacer"/><button type="button"
        onClick={()=>{job.stop();job.setIssue("已停止。未写入任何标签。");}}>停止</button></>:
      suggestions.length?<><button type="button" className="rr-link" disabled={saving} onClick={()=>{setSuggestions([]);setAttempted(false);job.setIssue("");}}>返回</button>
        <div className="rr-spacer"/>
        <button type="button" disabled={!markers.length||saving} onClick={()=>{choose(markers.map(m=>m.id));dismiss();}}>只更新选择</button>
        <button type="button" className="rr-primary" disabled={!markers.length||saving} onClick={()=>void apply()}>添加标签 · {markers.length} 篇</button>
      </>:<><div className="rr-spacer"/><button type="button" onClick={dismiss}>取消</button>
        <button type="button" className="rr-primary" onClick={generate} disabled={!selected.length}><Icon name="spark" size={14}/>生成建议</button></>}
    </footer>
  </dialog>;
}
