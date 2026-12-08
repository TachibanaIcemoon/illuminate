import { useState } from "react";
import type { PaperFolder } from "../../shared/models";
import { APP_NAME, BRAND_ASSET } from "../../shared/brand";
import type { WorkspaceProject } from "../projects/types";
import type { ResearchConversation } from "../research/types";
import { Icon, type IconName } from "./Icon";
import { WORKSPACE_TITLES, type WorkspaceID } from "./libraryState";

interface Props {
  workspace: WorkspaceID;
  compact: boolean;
  activeFolderID?: string;
  folders: readonly PaperFolder[];
  isPreview: boolean;
  projects: readonly WorkspaceProject[];
  projectsReady: boolean;
  conversations: readonly ResearchConversation[];
  selectedConversationID?: string;
  busyConversationID?: string;
  onNavigate(workspace: WorkspaceID, folderID?: string): void;
  onOpenSettings(): void;
  onCreateFolder(): void;
  onEditFolder(folderID: string): void;
  onNewConversation(): void;
  onSelectConversation(id: string): void;
  onEditConversation(conversation: ResearchConversation): void;
}

interface NavItem {
  id: WorkspaceID;
  label: string;
  icon: IconName;
}

const primary: readonly NavItem[] = [
  { id: "skills", label: "技能", icon: "spark" },
  { id: "research-runs", label: "研究记录", icon: "flask" },
  { id: "library", label: "文献库", icon: "library" },
  { id: "reaction", label: "反应研究", icon: "molecule" },
  { id: "hplc", label: "HPLC Analyzer", icon: "chart" },
  { id: "terminal", label: "终端", icon: "terminal" },
  { id: "projects", label: "项目", icon: "folder" },
];

const library: readonly NavItem[] = [
  { id: "library", label: "所有论文", icon: "library" },
  { id: "favorites", label: "收藏", icon: "star" },
  { id: "concepts", label: "知识网络", icon: "network" },
];

export function Sidebar({
  workspace, compact, activeFolderID, folders, isPreview, projects, projectsReady,
  conversations, selectedConversationID, busyConversationID, onNavigate, onOpenSettings,
  onCreateFolder, onEditFolder, onNewConversation, onSelectConversation, onEditConversation,
}: Props) {
  const [historySearch, setHistorySearch] = useState("");
  const query = compact ? "" : historySearch.trim().toLocaleLowerCase();
  const histories = conversations.filter((conversation) => {
    const currentSource = conversation.id === selectedConversationID && !!conversation.context;
    if (!conversation.messages.length && !conversation.draft.trim() && !currentSource) return false;
    if (!query) return true;
    const text = conversation.title + " " + (conversation.context?.title ?? "") + " " +
      conversation.messages.map((message) => message.content).join(" ");
    return text.toLocaleLowerCase().includes(query);
  });
  const paperWorkspace = library.some((item) => item.id === workspace);
  const workspaceTitle = workspace === "research" ? APP_NAME : WORKSPACE_TITLES[workspace];

  return (
    <aside className="sidebar glass-surface" id="main-navigation" aria-label="主导航">
      <div className="brand-lockup" data-workspace-title={workspace !== "research"} title={workspaceTitle}>
        <img className="illuminate-logo" src={BRAND_ASSET} alt={compact ? workspaceTitle : ""} width="34" height="34" />
        <div className="brand-copy"><strong>{workspaceTitle}</strong></div>
      </div>

      <div className="sidebar-new-conversation">
        <button type="button" className="button primary-button" aria-label="新对话" title="新对话（Ctrl+N）"
          disabled={!projectsReady} onClick={onNewConversation}>
          <Icon name="chat-add" size={16} /><span className="nav-label">新对话</span>
          <kbd className="nav-label">Ctrl+N</kbd>
        </button>
      </div>
      {isPreview && <div className="preview-badge">浏览器预览</div>}

      <nav className="sidebar-navigation">
        <div className="illuminate-main-nav">
          {primary.map((item) => <NavButton item={item} key={item.id} active={workspace === item.id}
            onClick={() => onNavigate(item.id)} />)}
        </div>

        {paperWorkspace && (
          <section className="sidebar-library" aria-label="文献资料">
            <h2 className="sidebar-group-title nav-label">文献</h2>
            {library.map((item) => <NavButton item={item} key={item.id} active={workspace === item.id && !activeFolderID}
              onClick={() => onNavigate(item.id)} />)}
            {folders.map((folder) => (
              <div className="folder-nav-row" key={folder.id}>
                <button className="sidebar-nav-item" type="button" data-active={activeFolderID === folder.id}
                  title={folder.name} onClick={() => onNavigate("library", folder.id)}>
                  <Icon name="folder" /><span className="nav-label">{folder.name}</span>
                </button>
                <button className="icon-button folder-edit nav-label" type="button"
                  aria-label={"编辑文件夹 " + folder.name} onClick={() => onEditFolder(folder.id)}>···</button>
              </div>
            ))}
            <button className="sidebar-nav-item folder-create" aria-label="新建文件夹" title="新建文件夹"
              type="button" onClick={onCreateFolder}>
              <span aria-hidden="true" className="folder-plus">＋</span>
              <span className="nav-label">新建文件夹</span>
            </button>
          </section>
        )}

        <section className="sidebar-recent" aria-label="最近对话">
          <h2 className="sidebar-group-title nav-label">最近对话</h2>
          {(conversations.length > 7 || historySearch) && (
            <input className="nav-label sidebar-history-search" value={historySearch}
              aria-label="搜索对话" placeholder="搜索对话" onChange={(event) => setHistorySearch(event.target.value)} />
          )}
          {histories.map((conversation) => {
            const project = projects.find((item) => item.id === conversation.projectID);
            const detail = [project?.name, conversation.context?.title].filter(Boolean).join(" · ");
            const active = workspace === "research" && selectedConversationID === conversation.id;
            return (
              <div className="folder-nav-row" key={conversation.id}>
                <button className="sidebar-nav-item sidebar-conversation-row" type="button"
                  title={detail ? conversation.title + "\n" + detail : conversation.title}
                  aria-label={conversation.title} aria-current={active ? "page" : undefined} data-active={active}
                  onClick={() => onSelectConversation(conversation.id)}>
                  <Icon name="chat" size={15} /><span className="nav-label">{conversation.title}</span>
                  {conversation.id === busyConversationID && <span className="operation-spinner" aria-label="正在回复" />}
                </button>
                <button className="icon-button folder-edit nav-label" type="button"
                  aria-label={"重命名对话 " + conversation.title}
                  onClick={() => onEditConversation(conversation)}>···</button>
              </div>
            );
          })}
          {!histories.length && <p className="sidebar-empty nav-label">{query ? "没有匹配的对话" : "暂无对话"}</p>}
        </section>
      </nav>

      <div className="sidebar-footer">
        <button type="button" className="sidebar-nav-item" onClick={onOpenSettings} title="设置（Ctrl+,）" aria-label="设置">
          <Icon name="settings" /><span className="nav-label">设置</span>
          <kbd className="nav-label">Ctrl+,</kbd>
        </button>
      </div>
    </aside>
  );
}

function NavButton({ item, active, onClick }: { item: NavItem; active: boolean; onClick(): void }) {
  return (
    <button className="sidebar-nav-item" type="button" data-active={active} aria-current={active ? "page" : undefined}
      onClick={onClick} title={item.label} aria-label={item.label}>
      <Icon name={item.icon} filled={item.id === "favorites" && active} />
      <span className="nav-label">{item.label}</span>
    </button>
  );
}
