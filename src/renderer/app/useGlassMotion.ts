import { useEffect } from "react";

// One delegated pointer handler, independent from React renders and never attached
// to data tables, charts or the editors' canvases.
const targets=[
  ".launch-icon",".sidebar-new-conversation>button",".rail-view",".conversation-shortcuts button",".window-toolbar-controls",
  ".window-chat-project",".window-toolbar .workspace-assistant-toggle",".guide-start form",
  ".conversation-composer>form",".workspace-ai-dock-composer-form",".lit-search-row",".result-tile",
].join(",");

export function useGlassMotion() {
  useEffect(()=>{
    const quiet = window.matchMedia("(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)");
    let current:HTMLElement|undefined, frame=0,x=0,y=0;
    const clear=()=>{
      if(frame)cancelAnimationFrame(frame);
      frame=0;
      if(!current)return;
      current.removeAttribute("data-light");
      current.style.removeProperty("--light-x");current.style.removeProperty("--light-y");
      current=undefined;
    };
    const paint=()=>{
      frame=0;
      if(!current?.isConnected)return clear();
      const rect=current.getBoundingClientRect();
      if(!rect.width||!rect.height)return clear();
      current.style.setProperty("--light-x",Math.round(x-rect.left)+"px");
      current.style.setProperty("--light-y",Math.round(y-rect.top)+"px");
      current.setAttribute("data-light","true");
    };
    const move=(e:PointerEvent)=>{
      if(quiet.matches || e.pointerType==="touch" || e.buttons || !(e.target instanceof Element))return clear();
      const next=e.target.closest<HTMLElement>(targets);
      if(next!==current)clear();
      if(!next)return;
      current=next;x=e.clientX;y=e.clientY;
      if(!frame)frame=requestAnimationFrame(paint);
    };
    document.addEventListener("pointermove",move,{passive:true});
    document.addEventListener("pointerleave",clear);
    window.addEventListener("blur",clear);
    document.addEventListener("scroll",clear,true);
    quiet.addEventListener("change",clear);
    return ()=>{
      clear();
      document.removeEventListener("pointermove",move);document.removeEventListener("pointerleave",clear);
      window.removeEventListener("blur",clear);document.removeEventListener("scroll",clear,true);
      quiet.removeEventListener("change",clear);
    };
  },[]);
}
