import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { DEFAULT_PROJECT_ID, type WorkspaceProject } from "../projects/types";
import type { ResearchConversation } from "../research/types";
import type { SidebarProps } from "./Sidebar";
import { Icon } from "./Icon";
import {
  assignSection, itemKey, readSidebar, relativeTime, reorderSection, writeSidebar,
  type Section, type SidebarItem, type SidebarState, type SidebarView,
} from "./sidebarSections";

type Props = Pick<SidebarProps, "compact" | "workspace" | "projectsReady" | "projectOverview" | "onExpandCompact" |
  "onEditConversation" | "onSelectConversation" | "onNewConversation" | "onSelectProject" | "onNavigate" |
  "onCreateProject" | "onEditProject" | "selectedProjectID" | "busyConversationID" | "selectedConversationID"> & {
    projects: WorkspaceProject[];
    histories: ResearchConversation[];
    displayText(raw: string): string;
    displayPath(raw: string): string;
  };

type Editor = { action:"new"; item?:SidebarItem } | { action:"remove"|"rename"; section:Section };
type Menu = SidebarItem | {kind:"section"; id:string};

function SectionEditor({ editor, groups, onCommit, close }: {
  editor: Editor; groups: Section[]; onCommit(groups:Section[]):void; close():void;
}) {
  const [name, setName] = useState(editor.action === "new" ? "" : editor.section.name);
  const modal = useRef<HTMLDialogElement>(null);
  const id = editor.action === "new" ? undefined : editor.section.id;
  const duplicate = groups.some(s=>s.id !== id && s.name.toLowerCase() === name.trim().toLowerCase());
  const removing = editor.action === "remove";
  useLayoutEffect(()=>{ modal.current?.showModal(); },[]);
  return <dialog ref={modal} className="library-dialog section-editor" aria-labelledby="section-edit-title" onCancel={close}
    onKeyDown={event=>event.stopPropagation()}>
    <form onSubmit={event=>{
      event.preventDefault();
      if (removing) onCommit(groups.filter(s=>s.id !== id));
      else if (!name.trim() || duplicate) return;
      else if (editor.action === "new") {
        const section = { id:crypto.randomUUID(), name:name.trim(), folded:false, items:[] };
        const all = [...groups, section];
        onCommit(editor.item ? assignSection(all,editor.item,section.id) : all);
      } else onCommit(groups.map(s=>s.id === id ? {...s,name:name.trim()} : s));
      close();
    }}>
      <h2 id="section-edit-title">{removing ? "删除分区" : editor.action === "new" ? "新建分区" : "重命名分区"}</h2>
      {removing ? <p>分区内的项目与对话会回到未分区列表，文件和消息都会保留。</p> :
        <label>分区名称<input maxLength={60} required autoFocus value={name} placeholder="例如：催化反应"
          onChange={event=>setName(event.currentTarget.value)}/></label>}
      {!removing && duplicate && <p role="alert">已有同名分区。</p>}
      <footer><button type="button" className="button secondary-button" onClick={close}>取消</button>
        <span/><button type="submit" className={removing?"button danger-button":"button primary-button"}
          disabled={!removing && (!name.trim() || duplicate)}>{removing?"删除分区":editor.action==="new"?"创建":"保存"}</button>
      </footer>
    </form>
  </dialog>;
}

/** Organization is visual only. Project ownership changes only in the move dialog. */
export function SidebarLibrary({projects, histories, compact, workspace, selectedProjectID, selectedConversationID,
  busyConversationID, projectsReady, projectOverview, onEditProject, onSelectProject, onNavigate,
  onCreateProject, onEditConversation, onSelectConversation, onNewConversation, onExpandCompact,
  displayText, displayPath}: Props) {
  const [state, setState] = useState(readSidebar);
  const { view, sections, closedProjects } = state;
  const [menu,setMenu] = useState<Menu>();
  const [editor,setEditor] = useState<Editor>();
  const [picker,setPicker] = useState(false);
  const [storageIssue,setStorageIssue] = useState(false);
  const [drop,setDrop] = useState<string>();
  const [now,setNow] = useState(Date.now);
  const popover = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const dragging = useRef<SidebarItem | null>(null);
  const isProject = view === "projects";
  const prefix = isProject ? "project:" : "chat:";
  const selected = selectedProjectID ?? DEFAULT_PROJECT_ID;
  const currentChat = menu?.kind === "chat" && histories.find(c=>c.id===menu.id);
  const currentProject = menu?.kind === "project" && projects.find(p=>p.id===menu.id);
  const currentSection = menu?.kind === "section" && sections.find(s=>s.id===menu.id);
  const assigned = useMemo(()=>new Map(sections.flatMap(s=>s.items.map(key=>[key,s.id] as const))),[sections]);
  const chatsByProject = useMemo(()=>{
    const byProject = new Map<string, ResearchConversation[]>();
    for(const c of histories) {
      const list=byProject.get(c.projectID)??[];
      list.push(c);byProject.set(c.projectID,list);
    }
    return byProject;
  },[histories]);
  useEffect(()=>{
    const timer = window.setInterval(()=>setNow(Date.now()),60000);
    return ()=>window.clearInterval(timer);
  },[]);
  const change = (patch:Partial<SidebarState>) => {
    const next = {...state,...patch};
    setState(next);
    setStorageIssue(!writeSidebar(next));
  };
  const toggleProject = (id:string) => change({closedProjects:closedProjects.includes(id)
    ? closedProjects.filter(value=>value!==id) : [...closedProjects,id]});
  const choose = (tab:SidebarView) => {
    change({view:tab});
    if (compact) onExpandCompact?.();
  };
  const close = () => {popover.current?.hidePopover();setMenu(undefined);};
  const open = (item:Menu, el:HTMLElement) => {
    anchor.current=el;
    setPicker(false);setMenu(item);
  };
  useLayoutEffect(()=>{
    const panel=popover.current;
    if (!panel || !anchor.current || !menu) return;
    const box = anchor.current.getBoundingClientRect();
    if (!panel.matches(":popover-open")) panel.showPopover();
    panel.style.left = Math.max(10,Math.min(box.right - 38,window.innerWidth - panel.offsetWidth - 10)) + "px";
    panel.style.top = Math.max(10,Math.min(box.top - 4,window.innerHeight - panel.offsetHeight - 10))+"px";
    panel.querySelector<HTMLButtonElement>("button:enabled")?.focus({preventScroll:true});
  },[menu,picker]);
  const actions = (item: Menu, label:string, cls="shelf-edit") =>
    <button type="button" aria-expanded={menu?.kind===item.kind&&menu?.id===item.id} aria-controls="chat-actions"
      title={label} className={"icon-button "+cls} aria-label={label}
      onClick={event=>open(item,event.currentTarget)}><Icon name="more" size={17}/></button>;
  function dragItem(item: SidebarItem) {
    return {
      draggable:true,
      onDragStart:(event:DragEvent<HTMLDivElement>)=>{
        dragging.current=item;
        event.dataTransfer.setData("application/x-illuminate-nav",itemKey(item));
        event.dataTransfer.effectAllowed="move";
      },
      onDragEnd:()=>{dragging.current=null;setDrop(undefined);},
    };
  }
  function dropZone(id:string) {
    return {
      "data-drop":drop===id,
      onDragOver:(event:DragEvent)=>{
        if (!dragging.current) return;
        event.preventDefault();event.dataTransfer.dropEffect="move";setDrop(id);
      },
      onDrop:(event:DragEvent)=>{
        const item=dragging.current;
        if (!item) return;
        event.preventDefault();event.stopPropagation();
        if(itemKey(item)===event.dataTransfer.getData("application/x-illuminate-nav"))
          change({sections:assignSection(sections,item,id||undefined)});
        dragging.current=null;setDrop(undefined);
      },
    };
  }
  const chatRow = (c:ResearchConversation) => {
    const item: SidebarItem = {kind:"chat",id:c.id};
    const title = displayText(c.title || c.draft.slice(0,45) || "新对话");
    const active = workspace==="research" && selectedConversationID===c.id;
    const detail = [projects.find(p=>p.id===c.projectID)?.name,c.context?.title].filter(Boolean).join(" · ");
    return <div key={c.id} className="folder-nav-row rail-chat" data-active={active} {...dragItem(item)}
      onContextMenu={event=>{ event.preventDefault();open(item,event.currentTarget); }}>
      <button className="sidebar-nav-item sidebar-conversation-row" aria-current={active?"page":undefined}
        type="button" title={title+(detail?"\n"+displayText(detail):"")} aria-label={title}
        onClick={()=>onSelectConversation(c.id)}>
        {c.id===busyConversationID ? <span className="operation-spinner" aria-label="正在回复"/> :
          <Icon name={c.draft.trim()?"compose":c.messages.at(-1)?.study?"flask":"chat"} size={15}/>}
        <span className="nav-label">{title}</span>
        <time dateTime={new Date(c.updatedAt).toISOString()}>{relativeTime(c.updatedAt,now)}</time>
      </button>
      {actions(item,"管理对话 "+title,"folder-edit nav-label")}
    </div>;
  };
  const projectRow = (p: WorkspaceProject) => {
    const name=displayText(p.name), nested=chatsByProject.get(p.id)??[];
    const item: SidebarItem = {kind:"project",id:p.id};
    const active=p.id===selected;
    const expanded=!closedProjects.includes(p.id);
    return <div className="rail-project" key={p.id} data-current={active} data-expanded={expanded}>
      <div className="rail-project-row" {...dragItem(item)}
        onContextMenu={event=>{event.preventDefault();open(item,event.currentTarget);}}>
        <button type="button" className="rail-reveal" aria-label={(expanded?"折叠":"展开")+name} aria-expanded={expanded}
          onClick={()=>toggleProject(p.id)}><Icon name="chevron" size={13}/></button>
        <button type="button" className="rail-project-name" title={p.localFolderPath?name+"\n"+displayPath(p.localFolderPath):name}
          aria-current={active&&workspace==="projects"&&!projectOverview?"page":undefined}
          onClick={()=>onSelectProject?onSelectProject(p.id):onNavigate("projects")}>
          <Icon name="folder" size={16}/><span>{name}</span>
        </button>
        <button type="button" className="rail-add-chat" aria-label={"在"+name+"中新建对话"} title="在项目中新建对话"
          disabled={!projectsReady} onClick={()=>{
            if(!expanded)toggleProject(p.id);
            onNewConversation(p.id);
          }}><Icon name="compose" size={15}/></button>
        {actions(item,"管理项目 "+name)}
      </div>
      <div className="rail-fold" data-open={expanded} inert={!expanded}><div>
        {nested.map(chatRow)}
        {!nested.length&&active&&<button type="button" className="rail-first" disabled={!projectsReady} onClick={()=>onNewConversation(p.id)}>
          <Icon name="plus" size={13}/>新建对话</button>}
      </div></div>
    </div>;
  };
  const grouped = (id?:string) => isProject ?
    projects.filter(p=>assigned.get(prefix+p.id)===id).map(projectRow) :
    histories.filter(c=>assigned.get(prefix+c.id)===id).map(chatRow);
  const rest=grouped();
  const moveOrder = (section:Section, shift:-1|1) => {
    change({sections:reorderSection(sections,section.id,shift)}); close();
  };
  if(compact) return <div className="rail-mini">
    <button type="button" className="sidebar-nav-item" data-category-toggle="projects" aria-label="项目" title="项目" onClick={()=>choose("projects")}><Icon name="folder" size={17}/></button>
    <button type="button" className="sidebar-nav-item" aria-label="最近" title="最近" onClick={()=>choose("recent")}><Icon name="history" size={17}/></button>
  </div>;
  return <div className="rail-library" data-view={view}>
    <div className="rail-switch">
      <div role="group" aria-label="项目和最近对话" className="rail-view">
        <button type="button" aria-label="项目" data-category-toggle="projects" aria-pressed={isProject}
          onClick={()=>choose("projects")}><Icon name="folder" size={14}/>项目</button>
        <button type="button" aria-label="最近" aria-pressed={!isProject}
          onClick={()=>choose("recent")}><Icon name="history" size={14}/>最近</button>
      </div>
      <button type="button" className="rail-add" title="新建分区" aria-label="新建分区"
        onClick={()=>setEditor({action:"new"})}><Icon name="section-add" size={16}/></button>
    </div>
    {storageIssue&&<p className="rail-hint" role="alert">本次分区调整尚未保存，请检查本地存储。</p>}
    <section className="sidebar-recent rail-list" key={view} aria-label={isProject?"项目列表":"最近对话"}>
      {isProject && <button type="button" className="rail-create" disabled={!projectsReady}
        aria-label="创建项目" onClick={()=>onCreateProject?onCreateProject():onNavigate("projects")}><Icon name="plus" size={15}/>创建项目</button>}
      {sections.map(group=>{
        const rows=grouped(group.id);
        return <section key={group.id} className="rail-section" aria-label={displayText(group.name)} {...dropZone(group.id)}>
          <div className="rail-section-title" data-expanded={!group.folded}>
            <button type="button" className="rail-section-toggle" aria-expanded={!group.folded} onClick={()=>change({
              sections:sections.map(s=>s.id===group.id?{...s,folded:!s.folded}:s),
            })}><Icon name="chevron" size={13}/><span>{displayText(group.name)}</span><small>{rows.length}</small></button>
            {actions({kind:"section",id:group.id},"管理分区 "+displayText(group.name))}
          </div>
          <div className="rail-fold" data-open={!group.folded} inert={group.folded}><div>
            {rows.length?rows:<div className="rail-drop">拖入{isProject?"项目":"对话"}</div>}
          </div></div>
        </section>;
      })}
      <section className="rail-section" aria-label="未分区" {...dropZone("")}>
        {!!sections.length && <div className="rail-ungrouped">未分区</div>}
        {rest}
        {!rest.length && !!sections.length && <div className="rail-drop">移出分区</div>}
        {!histories.length && !sections.length && !isProject && <p className="rail-hint">还没有最近对话</p>}
      </section>
    </section>
    <div id="chat-actions" className="chat-actions-popup rail-actions" popover="auto" role="group"
      aria-label="侧栏操作" ref={popover} onToggle={event=>{if(event.newState==="closed")setMenu(undefined);}}
      onKeyDown={event=>{
        event.stopPropagation();
        if(event.key==="ArrowUp"||event.key==="ArrowDown"){
          const list=Array.from(event.currentTarget.querySelectorAll("button:enabled")) as HTMLButtonElement[];
          const at=list.indexOf(event.target as HTMLButtonElement);
          event.preventDefault();list[(at+(event.key==="ArrowUp"?-1:1)+list.length)%list.length]?.focus();
        }
      }}>
      {currentSection && <>
        <button type="button" onClick={()=>{close();setEditor({action:"rename",section:currentSection});}}>重命名分区</button>
        <button type="button" disabled={sections[0]===currentSection} onClick={()=>moveOrder(currentSection,-1)}>上移分区</button>
        <button type="button" disabled={sections.at(-1)===currentSection} onClick={()=>moveOrder(currentSection,1)}>下移分区</button>
        <button type="button" data-danger="true" onClick={()=>{close();setEditor({action:"remove",section:currentSection});}}>删除分区</button>
      </>}
      {menu && menu.kind!=="section" && (picker ? <>
        <button type="button" onClick={()=>setPicker(false)}>‹ 返回</button>
        {sections.map(s=><button type="button" key={s.id} onClick={()=>{change({sections:assignSection(sections,menu,s.id)});close();}}>
          <span>{displayText(s.name)}</span>{assigned.get(itemKey(menu))===s.id && <Icon name="check" size={14}/>}</button>)}
        {assigned.has(itemKey(menu))&&<button type="button" onClick={()=>{change({sections:assignSection(sections,menu)});close();}}>移出分区</button>}
        <button type="button" onClick={()=>{close();setEditor({action:"new",item:menu});}}><Icon name="plus" size={14}/>新建分区</button>
      </> : <>
        {currentChat && (["rename","move","archive"] as const).map(kind=><button key={kind} type="button"
          disabled={busyConversationID===currentChat.id} data-danger={kind==="archive"}
          onClick={()=>{close();onEditConversation(currentChat,kind);}}>
          <Icon name={kind==="rename"?"note":kind==="move"?"folder":"close"} size={15}/>
          {kind==="rename"?"重命名":kind==="move"?"移动到项目":"删除对话"}
        </button>)}
        {currentProject && currentProject.id!==DEFAULT_PROJECT_ID && onEditProject && <button type="button"
          onClick={()=>{close();onEditProject(currentProject);}}><Icon name="note" size={14}/>重命名项目</button>}
        <button type="button" onClick={()=>setPicker(true)}><Icon name="section-add" size={15}/>移入分区<Icon name="chevron" size={12}/></button>
      </>)}
    </div>
    {editor && <SectionEditor editor={editor} groups={sections} close={()=>setEditor(undefined)} onCommit={groups=>change({sections:groups})}/>}
  </div>;
}
