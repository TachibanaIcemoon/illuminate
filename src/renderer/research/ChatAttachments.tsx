import { useEffect, useRef, useState, type DragEvent } from "react";
import { byteLength, droppedSources, fileSources, type FileSource } from "../utils/fileSources";
import { Icon } from "../components/Icon";
import { localSource } from "./localFiles";
import { fileName, fileKinds, headerText, inferFileKind, isAutoDataBatch,
  type AttachmentMode, type ConversationFiles } from "./chatFiles";

export function useChatFiles(scope: string, report: (message:string)=>void, disabled:boolean) {
  const [pending,setPending] = useState<ConversationFiles>();
  const [reading,setReading] = useState(false);
  const [header,setHeader] = useState("");
  const collecting=useRef<AbortController | undefined>(undefined);
  const picker=useRef<HTMLInputElement>(null);
  const revision=useRef(0);
  const preferred=useRef<AttachmentMode>("auto");
  useEffect(()=>{
    revision.current++;
    setPending(undefined);
    setReading(false);
    return ()=>{ revision.current++; collecting.current?.abort(); };
  },[scope]);

  function open(mode:AttachmentMode="auto"){
    preferred.current=mode;
    picker.current?.click();
  }

  async function stage(read:(signal:AbortSignal)=>Promise<FileSource[]>,mode:AttachmentMode,auto?:(files:ConversationFiles)=>void) {
    const token=++revision.current;
    collecting.current?.abort();
    const controller = new AbortController();
    collecting.current=controller;
    setReading(true);
    report("");
    try {
      const uploads=await read(controller.signal);
      if (revision.current!==token) return;
      const batch={uploads,mode};
      if (mode==="auto" && auto && !pending && isAutoDataBatch(uploads)) {
        auto({...batch,automatic:true});
      } else {
        const head=await headerText(uploads[0]);
        if (revision.current!==token) return;
        setHeader(head);
        setPending(batch);
      }
    } catch (error) {
      if (revision.current===token) report(error instanceof Error?error.message:"无法读取附件。");
    } finally {
      if (revision.current===token) {setReading(false);collecting.current=undefined;}
    }
  }
  function drop(event:DragEvent<HTMLElement>,auto?:(files:ConversationFiles)=>void) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled || reading) return;
    const data=event.dataTransfer;
    void stage(signal=>droppedSources(data,signal),"auto",auto);
  }

  const first=pending?.uploads[0];
  const kind=first && inferFileKind(fileName(first),header);
  const total=pending?.uploads.reduce((n,item)=>n+byteLength(item),0)??0;
  const preview=reading ? <div className="file-chip" role="status">正在读取文件…</div> : pending && first ? (
    <div className="file-chip" aria-label="对话附件">
      <Icon name="document" size={16}/>
      <span title={pending.uploads.slice(0,10).map(fileName).join("\n")}>{fileName(first)}{pending.uploads.length>1?" 等 "+pending.uploads.length+" 项":""}
        <small>{total>=1048576 ? (total/1048576).toFixed(1)+" MiB · " : ""}发送后，模型将读取分析摘要或文档片段</small>
      </span>
      <select aria-label="附件处理方式" value={pending.mode} onChange={e=>setPending({...pending,mode:e.currentTarget.value as AttachmentMode})}>
        <option value="auto">{kind && pending.uploads.length===1?"自动 · "+fileKinds[kind]:"自动识别"}</option>
        {Object.entries(fileKinds).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
      <button type="button" className="icon-button" aria-label="移除附件" onClick={()=>setPending(undefined)}><Icon name="close" size={14}/></button>
    </div>
  ) : null;

  const button=<>
    <button type="button" className="composer-action chat-file-picker" disabled={disabled || reading} onClick={()=>open()}
      title="添加数据表、论文、图稿、谱图、结构或 HPLC 批次" aria-label="添加附件">
      <Icon name="paperclip" size={16}/><span>附件</span>
    </button>
    <input type="file" ref={picker} aria-label="选择对话附件" hidden multiple onChange={event=>{
      const chosen=Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value="";
      if (chosen.length) void stage(async()=>fileSources(chosen),preferred.current);
    }}/>
  </>;
  function addLocal(projectID:string,path:string) {
    const files = window.illuminate?.projectFiles;
    if (files && !disabled && !reading)
      void stage(async signal=>[await localSource(files,projectID,path,signal)],"auto");
  }
  return { pending, reading, preview, button, open, drop, addLocal, clear:()=>setPending(undefined) };
}
