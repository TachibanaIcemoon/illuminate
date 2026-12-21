import { useEffect, useRef, useState } from "react";

export function useAssistantWindow(
  project: string,
  expanded: boolean,
  onHide: () => void,
  onReturn: () => void,
) {
  const [child, change] = useState<{ view: Window; project: string; root: HTMLElement }>();
  const pending = useRef(false);
  const active = useRef(true);
  const existing = useRef<Window | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      existing.current?.close();
    };
  }, []);
  useEffect(() => {
    if (!child) return;
    const { view } = child;
    const clear = () => {
      existing.current = undefined;
      change(undefined);
    };
    const timer = setInterval(() => {
      if (view.closed) clear();
    }, 350);
    const sync = () => {
      if (view.closed) return;
      const root = view.document.documentElement;
      root.className = document.documentElement.className;
      root.dataset.theme = document.documentElement.dataset.theme ?? "";
      root.style.colorScheme = getComputedStyle(document.documentElement).colorScheme;
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class", "style"],
    });
    if (project !== child.project || expanded) {
      view.close();
      clear();
    }
    return () => {
      observer.disconnect();
      clearInterval(timer);
    };
  }, [child, project, expanded]);
  async function detach() {
    if (pending.current) return;
    const prepare = window.illuminate?.app.prepareAssistantWindow;
    if (!prepare) throw Error("当前窗口不支持分离助手。");
    pending.current = true;
    try {
      const token = await prepare();
      if (!active.current) return;
      const view = window.open("about:blank", token, "popup=yes,width=442,height=760");
      if (!view) throw Error("未能创建独立窗口。");
      try {
        view.opener = null;
        const doc = view.document;
        doc.title = "illuminate · AI 助手";
        const base = doc.createElement("base");
        base.href = document.baseURI;
        doc.head.appendChild(base);
        document
          .querySelectorAll('link[rel="stylesheet"],style')
          .forEach((n) => doc.head.appendChild(doc.importNode(n, true)));
        const css = doc.createElement("style");
        css.textContent =
          ".assistant-popout{padding:8px;display:flex;box-sizing:border-box;height:100dvh}.assistant-popout .workspace-ai-dock[data-open=true]{--dock-size:100%;--dock-limit:100%;width:100%;max-width:none;flex:1;height:100%;position:relative;inset:auto;border-radius:18px}.assistant-popout .workspace-ai-dock[data-open=true]>:not(.workspace-ai-dock-resizer,.workspace-ai-dock-drop-overlay){width:100%;align-self:stretch}.assistant-popout .workspace-ai-dock-header{padding:12px}.assistant-popout .workspace-ai-dock-resizer{display:none}@media(max-width:490px){.assistant-popout .workspace-ai-dock-toolbar .composer-action span{display:none}.assistant-popout .workspace-ai-dock-toolbar .composer-action{flex-shrink:0;min-width:30px;justify-content:center}}";
        doc.head.appendChild(css);
        const root = doc.createElement("div");
        root.className = "app-root assistant-popout";
        doc.body.appendChild(root);
        existing.current = view;
        change({ view, project, root });
        onHide();
        view.focus();
      } catch (e) {
        view.close();
        throw e;
      }
    } finally {
      pending.current = false;
    }
  }
  function close(restore = false) {
    existing.current?.close();
    existing.current = undefined;
    change(undefined);
    if (restore) onReturn();
  }
  return { detach, close, root: child?.project === project && !child.view.closed ? child.root : undefined };
}
