/** Store physical KeyboardEvent codes, never arbitrary commands or text. */
export const shortcuts = {
  voice:["语音输入","按住听写","Space"],
  newChat:["全局","新对话","Ctrl+KeyN"],
  search:["全局","搜索对话和工具","Ctrl+KeyK"],
  settings:["全局","打开设置","Ctrl+Comma"],
  importPDF:["全局","导入 PDF","Ctrl+KeyO"],
  navigation:["全局","展开或收起主导航","Ctrl+KeyB"],
  shelf:["全局","展开或收起论文或资料列表","Ctrl+KeyL"],
  assistant:["全局","展开或收起 AI 助手","Ctrl+Backslash"],
  back:["全局","后退","Alt+ArrowLeft"],
  forward:["全局","前进","Alt+ArrowRight"],
  prevWorkspace:["全局","上一个工作标签页","Ctrl+BracketLeft"],
  nextWorkspace:["全局","下一个工作标签页","Ctrl+BracketRight"],
  zoomIn:["全局","放大界面","Ctrl+Equal"],
  zoomOut:["全局","缩小界面","Ctrl+Minus"],
  zoomReset:["全局","实际大小","Ctrl+Digit0"],
  fullscreen:["全局","切换全屏","F11"],
  reload:["全局","重新载入","Ctrl+KeyR"],
  send:["对话","发送消息或开始研究","Enter"],
  find:["阅读与教程","查找","Ctrl+KeyF"],
  saveNotes:["阅读与教程","保存论文笔记","Ctrl+Enter"],
  terminalCopy:["终端","复制选中内容","Ctrl+Shift+KeyC"],
  terminalPaste:["终端","粘贴","Ctrl+Shift+KeyV"],
  play:["结构与轨迹","播放或暂停","Space"],
  previousFrame:["结构与轨迹","上一帧","ArrowLeft"],
  nextFrame:["结构与轨迹","下一帧","ArrowRight"],
  preview3D:["分子绘图","预览三维结构","Space"],
  undo:["三维建模","撤销","Ctrl+KeyZ"],
  redo:["三维建模","重做","Ctrl+Shift+KeyZ"],
  selectAll:["三维建模","选择全部原子","Ctrl+KeyA"],
  remove:["三维建模","删除选中原子","Delete"],
  removeAlt:["三维建模","删除选中原子（备用）","Backspace"],
  graphLeft:["知识网络","向左平移","ArrowLeft"],
  graphRight:["知识网络","向右平移","ArrowRight"],
  graphUp:["知识网络","向上平移","ArrowUp"],
  graphDown:["知识网络","向下平移","ArrowDown"],
  graphIn:["知识网络","放大","Equal"],
  graphOut:["知识网络","缩小","Minus"],
  graphReset:["知识网络","恢复视图","Digit0"],
} as const;
export type ShortcutID=keyof typeof shortcuts;
export type ShortcutMap=Partial<Record<ShortcutID,string>>;
export const actions=Object.keys(shortcuts) as ShortcutID[];
export const defaultVoiceKey=shortcuts.voice[2];
const keys=/^(?:Key[A-Z]|Digit[0-9]|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal|Enter)|F(?:[1-9]|1[0-9]|2[0-4])|Space|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Insert|ScrollLock|Pause|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|Enter|Delete|Backspace)$/;
const chord=/^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?([^+]+)$/;
export const triggerKey=(binding:string)=>binding.split("+").at(-1)!;
export function validBinding(value:unknown, action?:ShortcutID):value is string {
  if(typeof value!=="string" || value.length>64)return false;
  if(action==="voice" && /^(?:Control|Shift)Right$/.test(value))return true;
  const main=chord.exec(value)?.[1];
  if(!main || !keys.test(main))return false;
  if (action!=="terminalCopy" && action!=="terminalPaste" && ["Ctrl+KeyC","Ctrl+KeyX","Ctrl+KeyV"].includes(value))return false;
  if(action==="voice" && /^(Enter|Delete|Backspace|NumpadEnter|Arrow\w+|Home|End|PageUp|PageDown)$/.test(main))return false;
  if(["Alt+F4","Ctrl+KeyW","Ctrl+KeyQ","Ctrl+Shift+KeyR","Ctrl+Alt+Delete","Ctrl+Shift+Escape","Meta+KeyL"].includes(value))return false;
  return true;
}
export function sanitizeShortcuts(input:unknown):ShortcutMap {
  const out:ShortcutMap={};
  if(!input || typeof input!=="object" || Array.isArray(input))return out;
  for(const id of actions){
    const val=(input as ShortcutMap)[id];
    if(id!=="voice" && (val==="off"||validBinding(val,id)))out[id]=val;
  }
  return out;
}
export function bindingFor(id:ShortcutID,prefs:{voiceKey?:string;shortcuts?:ShortcutMap}){
  const value=id==="voice"?prefs.voiceKey:prefs.shortcuts?.[id];
  if(value==="off"||validBinding(value,id))return value;
  const fallback=shortcuts[id][2];
  // An existing custom binding always takes priority over a newly introduced default.
  if ((id==="navigation"||id==="shelf") &&
      (prefs.voiceKey===fallback||Object.values(prefs.shortcuts??{}).includes(fallback)))return "off";
  return fallback;
}
const captions:Record<string,string>={Space:"空格",ControlRight:"右 Ctrl",ShiftRight:"右 Shift",Comma:",",Period:".",Slash:"/",Backslash:"\\",Minus:"-",Equal:"=",Backquote:"~",BracketLeft:"[",BracketRight:"]",Semicolon:";",Quote:"'",ArrowLeft:"←",ArrowRight:"→",ArrowUp:"↑",ArrowDown:"↓",Meta:"Win",off:"未设置"};
export function keyCaption(binding:string){
  return binding.split("+").map(item=>captions[item]??item.replace(/^(?:Key|Digit)/,"").replace(/^Numpad/,"小键盘 ")).join(" + ");
}
type Press=Pick<KeyboardEvent,"code"|"key"|"ctrlKey"|"altKey"|"shiftKey"|"metaKey"|"isComposing">;
export function bindingFrom(event:Press){
  if(event.isComposing || event.key==="Process")return "";
  let key=event.code;
  if(!key){
    key=/^[a-z]$/i.test(event.key)?"Key"+event.key.toUpperCase():/^\d$/.test(event.key)?"Digit"+event.key:
      Object.keys(captions).find(k=>captions[k]===event.key)??(event.key===" "?"Space":event.key);
  }
  if(!key)return "";
  return [event.ctrlKey&&key!=="ControlRight"&&"Ctrl",event.altKey&&"Alt",event.shiftKey&&key!=="ShiftRight"&&"Shift",event.metaKey&&"Meta",key].filter(Boolean).join("+");
}
export function bareText(key:string){
  return !key.includes("+") && /^(Key|Digit|Numpad|Space|Minus|Equal|Bracket|Backslash|Backquote|Semicolon|Quote|Comma|Period|Slash)/.test(key);
}
export function conflict(id:ShortcutID,key:string,prefs:{voiceKey?:string;shortcuts?:ShortcutMap}) {
  if(key==="off")return;
  const group=shortcuts[id][0];
  return actions.find(other=>{
    if(other===id || bindingFor(other,prefs)!==key)return false;
    const target=shortcuts[other][0];
    if(group===target || group==="全局" || target==="全局")return true;
    if(id==="voice"||other==="voice")return id==="send"||other==="send"||(!bareText(key)&&target!=="终端"&&group!=="终端");
    return false;
  });
}
