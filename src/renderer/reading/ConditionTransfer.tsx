import {useEffect,useRef,useState} from "react";
import type {ResearchController} from "../research/useResearchConversations";
import {projectTopics} from "../research/studyProgress";
import {ChooseConditions} from "../research/CitedConditions";
import {Icon} from "../components/Icon";
import {confirmSources,type ReadingIndex} from "./sources";
import {reviewedConditions} from "./reviewedConditions";
import type {Comparison} from "./comparison";
import type {LibraryState} from "../app/useLibrary";
import {ReadingError,readError} from "./readingModel";

interface Props {
  controller:ResearchController;
  projectID:string;
  close:()=>void;
  library:LibraryState;
  table:Comparison;
  index:ReadingIndex;
}
export function ConditionTransfer({controller,projectID,close,library,table,index}:Props){
  const [open,setOpen]=useState(false);
  const [pending,setPending]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const task=useRef<AbortController|undefined>(undefined);
  const links=reviewedConditions(table,controller.desk.papers(projectID));
  const hasDraft=!!links.length&&projectTopics(controller.conversations.filter(t=>t.mode==="workspace"),projectID)
    .some(t=>t.draft&&!t.historical);
  useEffect(()=>{
    const modal=dialog.current;
    if(!open||!modal||!hasDraft)return;
    modal.showModal();
    return ()=>{task.current?.abort();modal.close();};
  },[open,hasDraft]);
  if(!hasDraft)return null;
  const rows=links.map(link=>link.evidence);
  const identity=JSON.stringify(links.map(link=>link.row.id));
  return <>
    <button type="button" className="rr-send-conditions" title="将本项目中已核对的文献条件带入待确认课题"
      disabled={controller.busy} onClick={()=>setOpen(true)}><Icon name="note" size={14}/>引用到草案</button>
    {open&&<dialog ref={dialog} className="rr-detail rr-transfer" aria-label="引用到条件草案"
      onCancel={event=>{event.preventDefault();if(!pending)setOpen(false);}}>
      <header><h3>引用文献条件</h3><button type="button" className="rr-icon" aria-label="取消引用"
        disabled={pending} onClick={()=>setOpen(false)}><Icon name="close" size={16}/></button></header>
      <div className="rr-detail-body">
        <p>已选项目内可追溯的 {links.length} 行。仅列出已核对且能对应原句的条件。</p>
        <ChooseConditions key={identity} projectID={projectID} controller={controller} rows={rows}
          reviewed={{suggested:links.map(link=>link.suggested),onPending:setPending,apply:async(pointer,choices)=>{
            const api=library.desktopAPI?.pdf;
            if(!api)throw new ReadingError("请在桌面版打开文献。");
            const {signal}=task.current=new AbortController();
            const chosen=choices.map(item=>links[item.row]?.row);
            if(chosen.some(row=>!row))throw new ReadingError("对照行已变化，请重新核对。");
            try{
              await confirmSources(controller.desk.papers(projectID),table.coverage,chosen,index,api,signal);
            }catch(e){
              throw new ReadingError(readError(e,"读取来源 PDF 失败，请检查文件。").replace("停止导出","停止引用"));
            }
            signal.throwIfAborted();
            await controller.attachReading(pointer,projectID,rows,choices);
            close();
          }}}/>
      </div>
    </dialog>}
  </>;
}
