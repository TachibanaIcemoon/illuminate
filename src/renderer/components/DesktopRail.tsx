import { panelLimit } from "./panelLayout";
import { useLayoutEffect, useRef } from "react";
import type { WorkspaceProject } from "../projects/types";
import { readSelection, writeSelection } from "../projects/types";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "./Icon";

export function ChatProject({projects,id,choose,open}:{
  projects:readonly WorkspaceProject[];id:string;choose(id:string):void;open():void;
}) {
  const live=projects.filter(project=>!project.archivedAt);
  const active=live.find(project=>project.id===id);
  if(!active)return null;
  return <div className="window-chat-project">
    <button type="button" onClick={open} aria-label="打开对话所属项目" title="打开项目文件和论文">
      <Icon name="folder" size={15}/>
    </button>
    <label title="切换项目时新建对话，原来的对话仍保留在原项目">
      <span>{anonymizeText(active.name)}</span><Icon name="chevron" size={13}/>
      <select aria-label="切换项目并新建对话" value={id} onChange={e=>choose(e.currentTarget.value)}>
        {live.map(project=><option value={project.id} key={project.id}>{anonymizeText(project.name)}</option>)}
      </select>
    </label>
  </div>;
}

export function clampRail(width:number, viewport:number) {
  return Math.round(Math.max(218,Math.min(376,viewport*.275,width)));
}

interface RailDrag {
  pointer: number;
  x: number;
  from: number;
  to: number;
  frame?: number;
}

// Keep the handle and the two panes on the same grid edge. A drag only
// changes layout once per frame and does not persist intermediate widths.
export function RailDivider({compact,docked=false,shelf=false,visible=true,both=false}:{
  compact:boolean;docked?:boolean;shelf?:boolean;visible?:boolean;both?:boolean;
}) {
  const key=shelf?"shelf-width":"sidebar-width";
  const property=shelf?"--user-shelf":"--user-rail";
  const clamp=(width:number,viewport:number)=>{
    const limit=docked?panelLimit(viewport,both,"left"):Infinity;
    return shelf ? Math.round(Math.max(262,Math.min(490,limit,width)))
      : Math.min(limit,clampRail(width,viewport));
  };
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<RailDrag | null>(null);
  const saved = useRef<number | undefined>(undefined);

  function paint(node:HTMLDivElement, width?:number) {
    const shell = node.parentElement;
    if (!shell) return;
    const viewport = window.innerWidth;
    const pixels = width === undefined ? undefined : clamp(width, viewport);
    if (pixels === undefined || node.hidden) shell.style.removeProperty(property);
    else shell.style.setProperty(property, pixels + "px");
    const auto = shelf ? Math.min(342,Math.max(298,viewport*.23))
      : viewport <= 1120 ? 221 : Math.min(276, Math.max(232, viewport * .18));
    node.setAttribute("aria-valuenow", String(pixels ?? Math.round(auto)));
    node.setAttribute("aria-valuemax", String(clamp(1000, viewport)));
  }

  function apply(node:HTMLDivElement, width?:number) {
    const shell = node.parentElement;
    if (shell) {
      // Skip the normal expand/collapse transition for a single layout update.
      shell.setAttribute("data-rail-resize", "");
      requestAnimationFrame(()=>requestAnimationFrame(()=>shell.removeAttribute("data-rail-resize")));
    }
    paint(node, width);
  }

  function commit(node:HTMLDivElement, width?:number) {
    saved.current = width === undefined ? undefined : clamp(width, window.innerWidth);
    apply(node, saved.current);
    writeSelection(key, saved.current === undefined ? undefined : String(saved.current));
  }

  function finish(node:HTMLDivElement, save:boolean) {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    if (state.frame !== undefined) cancelAnimationFrame(state.frame);
    if (save && state.to !== state.from) commit(node, state.to);
    else apply(node, saved.current);
    node.removeAttribute("data-drag");
    if (node.hasPointerCapture(state.pointer)) node.releasePointerCapture(state.pointer);
  }

  useLayoutEffect(()=>{
    const node = bar.current;
    const shell = node?.parentElement;
    if (!node || !shell || compact) return;
    saved.current = Number(readSelection(key)) || undefined;
    const cancel = () => finish(node, false);
    const update = () => {
      cancel();
      paint(node, saved.current);
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("blur", cancel);
    return ()=>{
      window.removeEventListener("resize", update);
      window.removeEventListener("blur", cancel);
      cancel();
      shell.style.removeProperty(property);
    };
  },[compact,shelf,docked,both]);

  return <div ref={bar} className="rail-divider" role="separator" aria-label={shelf?"调整资料列表宽度":"调整侧栏宽度"} title="拖动调整宽度，双击恢复"
    data-edge-panel={docked?(shelf?"shelf":"navigation"):undefined} inert={!visible}
    aria-orientation="vertical" aria-valuemin={shelf?262:218} tabIndex={compact||!visible?-1:0} hidden={compact}
    onDoubleClick={e=>commit(e.currentTarget)}
    onPointerDown={e=>{
      if (e.button !== 0 || !e.isPrimary || drag.current) return;
      const node = e.currentTarget;
      const from = Number(node.getAttribute("aria-valuenow"));
      if (!from) return;
      // Chromium can keep :focus-visible on the same node after Esc + a new drag.
      node.dataset.pointerFocus = "";
      node.focus({preventScroll:true});
      node.setPointerCapture(e.pointerId);
      node.setAttribute("data-drag","true");
      drag.current = {pointer:e.pointerId, x:e.clientX, from, to:from};
    }}
    onPointerMove={e=>{
      const state = drag.current;
      if (!state || state.pointer !== e.pointerId) return;
      const to = clamp(state.from + e.clientX - state.x, window.innerWidth);
      if (to === state.to) return;
      state.to = to;
      const node = e.currentTarget;
      state.frame ??= requestAnimationFrame(()=>{
        state.frame = undefined;
        paint(node, state.to);
      });
    }}
    onPointerUp={e=>{
      const state = drag.current;
      if (!state || state.pointer !== e.pointerId) return;
      state.to = clamp(state.from + e.clientX - state.x, window.innerWidth);
      finish(e.currentTarget, true);
    }}
    onPointerCancel={e=>{if (drag.current?.pointer === e.pointerId) finish(e.currentTarget, false);}}
    onLostPointerCapture={e=>{if (drag.current?.pointer === e.pointerId) finish(e.currentTarget, false);}}
    onBlur={e=>{delete e.currentTarget.dataset.pointerFocus;}}
    onKeyDown={e=>{
      if (drag.current) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(e.currentTarget, false);
        }
        return;
      }
      delete e.currentTarget.dataset.pointerFocus;
      if (e.key === "Home" || e.key === "Enter") {
        e.preventDefault();
        commit(e.currentTarget);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const current = Number(e.currentTarget.getAttribute("aria-valuenow"));
        commit(e.currentTarget, current + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 32 : 12));
      }
    }}/>
}
