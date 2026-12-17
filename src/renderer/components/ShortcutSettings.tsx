import { useState } from "react";
import type { Preferences } from "../../shared/models";
import { actions, bareText, bindingFor, bindingFrom, conflict, keyCaption, shortcuts, validBinding, type ShortcutID } from "../../shared/shortcuts";
import { VoiceShortcut } from "./VoiceInput";
import "./shortcut-settings.css";

export function ShortcutSettings({draft,setDraft}:{
  draft:Preferences;setDraft:React.Dispatch<React.SetStateAction<Preferences>>;
}) {
  const [recording,record]=useState<ShortcutID>();
  const [issue,setIssue]=useState("");
  const [held,setHeld]=useState("");
  const stop=()=>{record(undefined);setHeld("");};
  const assign=(id:ShortcutID,key:string)=>{
    const other=conflict(id,key,draft);
    if(other){setIssue("已用于「"+shortcuts[other][1]+"」，请先改绑或停用该项。");return;}
    if(["send","saveNotes","find","terminalCopy","terminalPaste"].includes(id) && bareText(key)){
      setIssue("此操作用于文字输入区域，请选功能键或组合键，避免覆盖打字。");return;
    }
    setDraft(prev=>id==="voice"?{...prev,voiceKey:key}:{...prev,shortcuts:{...prev.shortcuts,[id]:key}});
    stop();setIssue("");
  };
  const row=(id:ShortcutID)=>{
    const [,title,original]=shortcuts[id];
    const key=bindingFor(id,draft);
    const waiting=recording===id;
    return <div className="shortcut-row" key={id} data-action={id}>
      <span>{title}</span>
      <button type="button" className="shortcut-key" aria-pressed={waiting}
        aria-label={id==="voice"?"设置语音按键":"设置"+title+"快捷键"}
        onClick={()=>{setIssue("");setHeld("");record(waiting?undefined:id);}}
        onBlur={()=>{if(waiting)stop();}}
        onKeyDown={e=>{
          if(!waiting)return;
          if(e.code==="Tab"){stop();return;}
          e.preventDefault();e.stopPropagation();
          if(e.key==="Escape"){stop();setIssue("");return;}
          if(e.repeat||e.nativeEvent.isComposing)return;
          const combo=bindingFrom(e.nativeEvent);
          if(["Control","Shift","Alt","Meta"].includes(e.key)){setHeld(e.key==="Control"?"Ctrl":e.key);return;}
          if(!validBinding(combo,id)){setIssue("这个按键不可用，请换一个按键或组合。");return;}
          assign(id,combo);
        }}
        onKeyUp={e=>{
          if(waiting && id==="voice" && ["ControlRight","ShiftRight"].includes(e.code) && held)
            assign(id,e.code);
          else setHeld("");
        }}>
        {waiting?(held?held+" + …":"请按键…"):keyCaption(key)}
      </button>
      <button type="button" className="shortcut-option" disabled={key===original} onClick={()=>assign(id,original)}>还原</button>
      <button type="button" className="shortcut-option" onClick={()=>assign(id,key==="off"?original:"off")}>{key==="off"?"启用":"停用"}</button>
    </div>;
  };
  return <div className="settings-section shortcut-settings">
    <div className="shortcut-top"><h2>快捷键</h2>
      <button type="button" className="button secondary-button" onClick={()=>{
        stop();setIssue("");setDraft(prev=>({...prev,shortcuts:{},voiceKey:shortcuts.voice[2]}));
      }}>全部还原</button></div>
    <p>点击键位后按单键或组合键，按 Esc 取消。全局字母单键在输入文字时暂停。</p>
    {issue&&<p className="shortcut-error" role="alert">{issue}</p>}
    <VoiceShortcut settings={draft} changeEngine={voiceEngine=>setDraft(prev=>({...prev,voiceEngine}))}>
      {row("voice")}
    </VoiceShortcut>
    {[...new Set(actions.slice(1).map(id=>shortcuts[id][0]))].map(group=>
      <section key={group} className="shortcut-section">
        <h3>{group}</h3>{actions.filter(id=>shortcuts[id][0]===group).map(row)}
      </section>)}
  </div>;
}
