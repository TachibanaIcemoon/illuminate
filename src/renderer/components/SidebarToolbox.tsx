import { useState, useSyncExternalStore } from "react";
import { resolveActiveNavigationForWorkspace, resolvePreviewSubpageToWorkspace } from "../../core/navigation";
import { skillRegistry } from "../../core/skills/registry/SkillRegistry";
import type { SkillManifest } from "../../core/skills/interfaces/types";
import type { LiteratureTabID } from "../../shared/literature/types";
import { useSelectionMotion } from "../app/useSelectionMotion";
import { Icon } from "./Icon";
import type { SidebarProps } from "./Sidebar";
import { currentTool, toolGroups, type ToolEntry } from "./toolCatalog";

type Props = Pick<SidebarProps, "workspace" | "activeFolderID" | "folders" | "onNavigate" |
  "activeSkillSubpages" | "activeLiteratureTab" | "onTool" | "onCreateFolder" | "onEditFolder" |
  "onSelectLiteratureTab" | "onSelectSkillRoute"> & {
  displayText(value: string): string;
  onPick(): void;
};

export function SidebarToolbox({
  workspace, activeFolderID, folders, activeSkillSubpages, activeLiteratureTab, displayText,
  onTool, onPick, onNavigate, onCreateFolder, onEditFolder, onSelectLiteratureTab, onSelectSkillRoute,
}: Props) {
  // Disclosure is a user choice. Route changes only update the highlighted row.
  const [expanded, setExpanded] = useState<string>();
  const selectionRef = useSelectionMotion("y");
  const groups = useSyncExternalStore(
    skillRegistry.subscribe, skillRegistry.getNavigationGroups, skillRegistry.getNavigationGroups,
  );
  const manifests = [...groups.explore, ...groups.data];
  const match = resolveActiveNavigationForWorkspace(workspace, {
    activeFolderId: activeFolderID, activeSubpages: activeSkillSubpages, activeLiteratureTab,
  });
  const active = currentTool(workspace, match.subpageId);

  const openSubpage = (entry: ToolEntry, child: string) => {
    onPick();
    onSelectSkillRoute?.(entry.id, child);
    if (entry.id === "literature" && onSelectLiteratureTab) {
      onSelectLiteratureTab(child as LiteratureTabID);
    } else {
      onTool({
        ...entry.skill,
        workspace: entry.id === "preview" ? resolvePreviewSubpageToWorkspace(child) : entry.skill.workspace,
        defaultSubpage: child,
      });
    }
  };

  const folderControls = () => (
    <>
      <div className="sidebar-level3-divider" role="separator" />
      <button className="sidebar-nav-item sidebar-level3-button" type="button"
        onClick={() => { onPick(); onCreateFolder(); }}>
        <span className="sidebar-plus" aria-hidden="true">＋</span>创建文件夹
      </button>
      {folders.map(folder => {
        const name = displayText(folder.name);
        const selected = workspace === "library" && activeFolderID === folder.id;
        return <div className="folder-nav-row" key={folder.id}>
          <button type="button" className="sidebar-nav-item sidebar-level3-button"
            data-active={selected} data-skill-folder={folder.id} title={name}
            aria-current={selected ? "page" : undefined}
            onClick={() => {
              onPick();
              onSelectSkillRoute?.("preview", undefined, folder.id);
              onNavigate("library", folder.id);
            }}>
            <Icon name="folder" size={14} />
            <span className="sidebar-item-label">{name}</span>
          </button>
          <button type="button" className="icon-button folder-edit" aria-label={"编辑文件夹 " + name}
            onClick={() => { onPick(); onEditFolder(folder.id); }}>···</button>
        </div>;
      })}
    </>
  );

  function subpages(entry: ToolEntry, manifest: SkillManifest, open: boolean) {
    return (
      <div className="sidebar-level3-collapse" id={"tool-pages-" + entry.id} data-open={open}
        inert={!open} aria-hidden={!open}>
        <div className="sidebar-level3-inner">
          <div className="sidebar-level3-list" role="group" aria-label={entry.title + "子页面"}>
            {manifest.children.map(child => {
              const selected = match.skill?.id === entry.id && match.subpageId === child.id &&
                workspace !== "research-runs" && workspace !== "reaction" && !activeFolderID;
              const label = child.zhLabel || child.label;
              return <button type="button" key={child.id} className="sidebar-nav-item sidebar-level3-button"
                ref={selected ? selectionRef : undefined} data-subpage-id={child.id}
                data-literature-tab={entry.id === "literature" ? child.id : undefined}
                data-active={selected} aria-current={selected ? "page" : undefined}
                title={child.description || label} onClick={() => openSubpage(entry, child.id)}>
                <span className="sidebar-item-label">{label}</span>
              </button>;
            })}
            {entry.id === "preview" && folderControls()}
          </div>
        </div>
      </div>
    );
  }

  const row = (entry: ToolEntry) => {
    const { id, title, skill } = entry;
    const manifest = manifests.find(item => item.id === id);
    const hasPages = !!manifest?.children.length;
    const open = expanded === id;
    return (
      <div key={id} className="sidebar-level2-group" data-skill-id={manifest?.id} data-open={open}>
        <div className="toolbox-row">
          <button type="button" className="sidebar-nav-item sidebar-level2-button"
            data-tool={id} data-skill-button={manifest?.id} data-command={skill.command}
            data-active={active === id} aria-current={active === id ? "page" : undefined}
            title={(!skill.workspace && id !== "settings" ? "加入对话  " : title + "  ") + skill.command}
            onClick={() => { onPick(); onTool(skill); }}>
            <Icon name={skill.icon} size={16} />
            <span className="sidebar-item-label">{title}</span>
          </button>
          {hasPages && <button type="button" className="toolbox-disclosure"
            data-skill-toggle={id} aria-expanded={open} aria-controls={"tool-pages-" + id}
            aria-label={(open ? "收起" : "展开") + title + "子页面"}
            onClick={() => setExpanded(open ? undefined : id)}>
            <Icon name="chevron" size={13} className="sidebar-l2-chevron" />
          </button>}
        </div>
        {hasPages && subpages(entry, manifest, open)}
      </div>
    );
  };

  return <div className="toolbox-content">
    {toolGroups.map(group => (
      <section className="toolbox-group" key={group.title} aria-label={group.title}>
        <h2>{group.title}</h2>
        {group.tools.map(row)}
      </section>
    ))}
  </div>;
}
