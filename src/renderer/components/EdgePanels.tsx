import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import type {WorkspaceID} from "./libraryState";
import {Icon, type IconName} from "./Icon";
import {closePanel, dualPanelQuery, emptyLayout, fitPanels, isOpen, togglePanel, type EdgePanel} from "./panelLayout";
import "./edge-panels.css";

const collections = {
  calculator:["表达式与参数","sliders"],
  data:["数据文件","chart"],
  modeling:["三维结构列表","cube"],
  wavefunction:["波函数资料","wave"],
  trajectories:["轨迹库","molecule"],
  history:["调研记录","history"],
} as const;
type Collection = keyof typeof collections;
interface ShelfSlot {
  host:HTMLDivElement|null;
  register:(kind:Collection)=>()=>void;
  dismiss:()=>void;
  reveal:()=>void;
  visible:boolean;
}
export const ShelfContext=createContext<ShelfSlot|null>(null);

// Workspaces keep ownership of the document lists rendered in the shared left column.
export function useWorkspaceShelf(kind:Collection, enabled=true) {
  const slot=useContext(ShelfContext);
  const register=slot?.register;
  useLayoutEffect(()=>enabled?register?.(kind):undefined,[enabled,kind,register]);
  const floating=!!slot&&enabled;
  const render=(list:ReactNode)=>!floating?list:slot.host?createPortal(list,slot.host):null;
  return {floating,render,dismiss:floating?slot.dismiss:undefined,reveal:floating?slot.reveal:undefined,visible:!floating||slot.visible};
}

const names:Record<EdgePanel, [string, IconName, string]> = {
  navigation: ["主导航", "panel", "main-navigation"],
  shelf: ["论文列表", "library", "workspace-shelf"],
  assistant: ["AI 助手", "spark", "workspace-assistant"],
};
const overlay = "dialog[open], [popover]:popover-open, [role=dialog]";
const trigger = (id:EdgePanel) => document.querySelector<HTMLButtonElement>('[data-edge-trigger="'+id+'"]');

export function useEdgePanels(page:WorkspaceID, project?:string) {
  const docked = page !== "research";
  const paperPage = page === "library" || page === "favorites";
  const [host,attach]=useState<HTMLDivElement|null>(null);
  const [collection,setCollection]=useState<Collection>();
  const register=useCallback((kind:Collection)=>{
    setCollection(kind);
    return ()=>setCollection(current=>current===kind?undefined:current);
  },[]);
  const hasShelf=paperPage||!!collection;
  const [layout, setLayout] = useState(emptyLayout);
  const focusFrame = useRef<number | undefined>(undefined);
  const cancelFocus = useCallback(()=>{
    if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current);
  },[]);
  const dismiss = useCallback(()=>{
    cancelFocus();
    setLayout(emptyLayout);
  },[cancelFocus]);
  const close = useCallback((id:EdgePanel, restore=true)=>{
    cancelFocus();
    setLayout(current=>closePanel(current,id));
    if (restore) trigger(id)?.focus({preventScroll:true});
  },[cancelFocus]);
  const reveal=useCallback(()=>{
    const wide=window.matchMedia(dualPanelQuery).matches;
    setLayout(current=>togglePanel(current,"shelf",wide,true));
  },[]);
  const visible=layout.left==="shelf";
  const slot=useMemo(()=>({host,register,dismiss:()=>close("shelf",false),visible,reveal}),[host,register,close,visible,reveal]);

  useLayoutEffect(()=>{
    dismiss();
    return cancelFocus;
  },[page,project,dismiss,cancelFocus]);
  useLayoutEffect(()=>{
    if(!hasShelf)setLayout(current=>closePanel(current,"shelf"));
  },[hasShelf]);
  useLayoutEffect(()=>{
    if (!docked) return;
    const media=window.matchMedia(dualPanelQuery);
    const resize=()=>setLayout(current=>fitPanels(current,media.matches));
    media.addEventListener("change",resize);
    return ()=>media.removeEventListener("change",resize);
  },[docked]);

  const activate = useCallback((id:EdgePanel, keyboard=false, keep=false)=>{
    if (!docked || (id === "shelf" && !hasShelf)) return;
    if (!keep && isOpen(layout,id)) {close(id);return;}
    cancelFocus();
    const wide=window.matchMedia(dualPanelQuery).matches;
    setLayout(current=>togglePanel(current,id,wide,keep));
    if (!keyboard) return;
    focusFrame.current=requestAnimationFrame(()=>{
      const panel=document.getElementById(names[id][2]);
      if(!panel || panel.inert || document.querySelector("dialog[open]"))return;
      const primary = id==="shelf" ? '.calc-expression,input[type="search"],select' : id==="assistant" ? "textarea:not(:disabled)" : ".sidebar-new-conversation button";
      const visible=(q:string)=>[...panel.querySelectorAll<HTMLElement>(q)].find(el=>el.getClientRects().length>0);
      const field=visible(primary) ?? visible("button:enabled");
      field?.focus({preventScroll:true});
      if(id==="shelf" && field instanceof HTMLInputElement)field.select();
    });
  },[docked,hasShelf,layout,cancelFocus,close]);

  useEffect(()=>{
    if (!layout.last) return;
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=="Escape" || event.defaultPrevented || event.isComposing || event.repeat ||
         document.querySelector(overlay))return;
      const target=event.target instanceof Element?event.target:null;
      const owner=target?.closest<HTMLElement>("[data-edge-panel],[data-edge-trigger]");
      if(!owner && document.querySelector(".pdf-reader__search,.pdf-reader__navigation,.reading-companion,.pdf-reader__selection-toolbar,.pdf-reader__file-menu"))return;
      const focused=(owner?.dataset.edgePanel??owner?.dataset.edgeTrigger) as EdgePanel|undefined;
      const id=focused&&isOpen(layout,focused)?focused:layout.last;
      if(!id)return;
      event.preventDefault();
      event.stopPropagation();
      close(id);
    };
    document.addEventListener("keydown",escape);
    return ()=>document.removeEventListener("keydown",escape);
  },[layout,close]);

  return {layout, docked, paperPage, activate, close, dismiss, slot, attach, collection, hasShelf};
}

type Panels=ReturnType<typeof useEdgePanels>;

export function PanelButtons({panels,side,hasUpdate=false}:{panels:Panels;side:"left"|"right";hasUpdate?:boolean}) {
  const listing=panels.collection?collections[panels.collection]:undefined;
  const tab=(id:EdgePanel)=>{
    const [name,icon]=id==="shelf"&&listing?listing:names[id];
    const selected=isOpen(panels.layout,id);
    const label=(selected?"收起":"展开")+(id==="assistant"?" ":"")+name;
    return <button type="button" className={"panel-toggle"+(id==="assistant"?" workspace-assistant-toggle":"")}
      data-edge-trigger={id} aria-expanded={selected} aria-controls={names[id][2]}
      aria-label={label} title={label} data-active={selected}
      onClick={e=>panels.activate(id,e.detail===0)}>
      <Icon name={icon} size={16}/>
      {id==="shelf"&&panels.collection==="calculator"&&<span>表达式</span>}
      {id==="assistant"&&<span>AI 助手</span>}
      {id==="navigation"&&hasUpdate&&<i className="panel-update" aria-label="有可用更新"/>}
    </button>;
  };
  return <div className={"panel-buttons panel-buttons-"+side} role="group" aria-label={side==="left"?"左侧面板":"右侧面板"}>
    {side==="left"?<>{tab("navigation")}{panels.hasShelf&&tab("shelf")}</>:tab("assistant")}
  </div>;
}

export function ToolShelf({panels}:{panels:Panels}) {
  const listing=panels.collection?collections[panels.collection]:undefined;
  return <section className="tool-shelf" id="workspace-shelf" aria-label={listing?.[0]}
    data-edge-panel="shelf" inert={panels.layout.left!=="shelf"||!listing}>
    <header>
      {listing&&<><Icon name={listing[1]} size={17}/><strong>{listing[0]}</strong></>}
      <button type="button" className="icon-button edge-close" aria-label="关闭资料列表" onClick={()=>panels.close("shelf")}>
        <Icon name="close" size={15}/>
      </button>
    </header>
    <div ref={panels.attach} className="tool-shelf-body"/>
  </section>;
}
