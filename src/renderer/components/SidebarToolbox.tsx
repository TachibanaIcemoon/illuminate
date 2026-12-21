import { FolderPicker, readFolders, folderKey } from "./ToolFolders";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { resolveActiveNavigationForWorkspace, resolvePreviewSubpageToWorkspace } from "../../core/navigation";
import { skillRegistry } from "../../core/skills/registry/SkillRegistry";
import type { LiteratureTabID } from "../../shared/literature/types";
import { showReadingRoom } from "../reading/roomRoute";
import { normalizeTerm } from "../reading/catalog";
import type { SidebarProps } from "./Sidebar";
import { Icon } from "./Icon";
import { LaunchIcon } from "./LaunchIcon";
import { BrandMark } from "./BrandMark";
import { ConversationLight } from "../research/ConversationLight";
import { cell, grid, type LayoutPreferences } from "./launchLayout";
import { usePersonal } from "../personal/context";
import type { PersonalTool } from "../personal/definitions";
import { useLaunchOrder } from "./useLaunchOrder";
import { currentTool, tools, type ToolEntry } from "./toolCatalog";
import "./launchpad.css";

type Props = Pick<
  SidebarProps,
  | "workspace"
  | "activeFolderID"
  | "folders"
  | "onNavigate"
  | "selectedProjectID"
  | "activeSkillSubpages"
  | "activeLiteratureTab"
  | "onTool"
  | "onCreateFolder"
  | "onEditFolder"
  | "onSelectLiteratureTab"
  | "onSelectSkillRoute"
> & {
  displayText(value: string): string;
  onPick(): void;
  open: boolean;
  keyboard: boolean;
  close(): void;
};

const itemSelector = "[data-tool],[data-reading-room],[data-personal]";

export function SidebarToolbox({
  workspace,
  activeFolderID,
  folders,
  selectedProjectID,
  activeSkillSubpages,
  activeLiteratureTab,
  displayText,
  onTool,
  onPick,
  onNavigate,
  onCreateFolder,
  onEditFolder,
  onSelectLiteratureTab,
  onSelectSkillRoute,
  open,
  keyboard,
  close,
}: Props) {
  const panel = useRef<HTMLDialogElement>(null),
    search = useRef<HTMLInputElement>(null);
  const [query, filter] = useState(""),
    [page, setPage] = useState(0),
    [layout, resize] = useState(grid);
  const [direction, slide] = useState(0);
  const [expanded, expand] = useState<string>();
  const wheel = useRef(-Infinity),
    touch = useRef<{ x: number; y: number } | undefined>(undefined);
  const groups = useSyncExternalStore(
    skillRegistry.subscribe,
    skillRegistry.getNavigationGroups,
    skillRegistry.getNavigationGroups,
  );
  const manifests = [...groups.explore, ...groups.data];
  const match = resolveActiveNavigationForWorkspace(workspace, {
    activeFolderId: activeFolderID,
    activeSubpages: activeSkillSubpages,
    activeLiteratureTab,
  });
  const active = currentTool(workspace, match.subpageId);
  const terms = normalizeTerm(query).split(/\s+/).filter(Boolean);
  const personal = usePersonal();
  const [view, setView] = useState<"all" | "star" | "mine" | "recent" | "folder">("all");
  const projectKey = selectedProjectID ?? "";
  const [collections, storeCollections] = useState(() => readFolders(projectKey));
  const [folder, chooseFolder] = useState<string>();
  const [organizing, organize] = useState<{ add?: string }>();
  const choice = collections.list.find((f) => f.id === folder);
  const [folderError, reportFolder] = useState("");
  useLayoutEffect(() => {
    storeCollections(readFolders(projectKey));
    chooseFolder(undefined);
    organize(undefined);
    setView("all");
  }, [projectKey, open]);
  function persistFolders(next: typeof collections) {
    try {
      localStorage.setItem(folderKey(projectKey), JSON.stringify(next));
      storeCollections(next);
      reportFolder("");
      return true;
    } catch {
      reportFolder("无法保存工具文件夹，请检查本机存储空间。");
      return false;
    }
  }
  function markRecent(id: string) {
    persistFolders({
      ...collections,
      recent: [id, ...collections.recent.filter((k) => k !== id)].slice(0, 12),
    });
  }
  const catalog: { id: string; title: string; entry?: ToolEntry; custom?: PersonalTool }[] = [
    ...tools.map((entry) => ({ id: entry.id, title: entry.title, entry })),
    ...(selectedProjectID ? [{ id: "reading", title: "文献工作台" }] : []),
    ...(personal?.tools.map((custom) => ({ id: custom.id, title: custom.title, custom })) ?? []),
  ];
  const included = new Set(
    catalog
      .filter(
        (t) =>
          view === "all" ||
          (view === "folder"
            ? choice?.ids.includes(t.id)
            : view === "recent"
              ? collections.recent.includes(t.id)
              : view === "mine"
                ? !!t.custom
                : personal?.favorites.includes(t.id)),
      )
      .map((t) => t.id),
  );
  function switchView(next: typeof view) {
    filter("");
    slide(0);
    setPage(0);
    setView(next);
  }
  function reveal(item: PersonalTool) {
    switchView("mine");
    const ids = sort.order.filter((id) => personal?.tools.some((t) => t.id === id));
    const offset = ids.indexOf(item.id);
    setPage(Math.floor((offset < 0 ? ids.length : offset) / layout.size));
    requestAnimationFrame(() =>
      panel.current?.querySelector<HTMLElement>('[data-personal="' + item.id + '"]')?.focus(),
    );
  }
  const sort = useLaunchOrder({
    personal: personal?.ids ?? [],
    visible: included,
    onOrder: personal?.orderChanged,
    onFolder: (id) => organize({ add: id }),
    panel,
    open,
    layout,
    page,
    reading: !!selectedProjectID,
    enabled: open && !expanded && !terms.length && view !== "recent" && !organizing,
    go: (next) => {
      if (page !== next) {
        slide(0);
        setPage(next);
      }
    },
  });
  const rank = (id: string) => (view === "recent" ? collections.recent : sort.order).indexOf(id);
  const entries = catalog
    .map((item) => {
      const manifest = manifests.find((m) => m.id === item.id);
      const skill = item.entry?.skill;
      const text = normalizeTerm(
        [
          item.title,
          item.custom?.template,
          skill?.command,
          skill?.description,
          ...(skill?.aliases ?? []),
          ...(manifest?.children.map((p) => p.zhLabel || p.label) ?? []),
          item.id === "reading" ? "论文 资料库 联合阅读 对照表" : "",
        ].join(" "),
      );
      const name = normalizeTerm(item.title);
      const quality =
        terms.length === 0
          ? 0
          : name === terms.join(" ")
            ? 0
            : terms.every((term) => name.includes(term))
              ? 1
              : skill?.aliases?.some((a) => normalizeTerm(a) === terms.join(" "))
                ? 2
                : 3;
      return {
        ...item,
        manifest,
        quality,
        matches: included.has(item.id) && terms.every((term) => text.includes(term)),
      };
    })
    .sort((a, b) => a.quality - b.quality || rank(a.id) - rank(b.id));
  const lifted = entries.find((e) => e.id === sort.dragging);
  const hits = entries.filter((e) => e.matches);
  const count = Math.max(1, Math.ceil(hits.length / layout.size)),
    current = Math.min(page, count - 1);
  const visible = hits.slice(current * layout.size, (current + 1) * layout.size);
  const first = () =>
    panel.current?.querySelector<HTMLButtonElement>(".launch-tile:not([hidden]) .launch-app");
  const change = (n: number, focus = false) => {
    if (n < 0 || n >= count || n === current) return;
    slide(Math.sign(n - current));
    setPage(n);
    requestAnimationFrame(() => (focus ? first()?.focus() : search.current?.focus({ preventScroll: true })));
  };
  useLayoutEffect(() => {
    const dialog = panel.current!;
    if (!open) {
      if (dialog.open) dialog.close();
      return;
    }
    resize(grid());
    filter("");
    slide(0);
    setPage(0);
    expand(undefined);
    setView("all");
    wheel.current = -Infinity;
    if (!dialog.open) dialog.showModal();
    const frame = requestAnimationFrame(() => {
      if (dialog.open) (keyboard ? first() : search.current)?.focus({ preventScroll: true });
    });
    const update = () => {
      resize(grid());
      setPage(0);
      expand(undefined);
      search.current?.focus({ preventScroll: true });
    };
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      cancelAnimationFrame(frame);
    };
  }, [open, keyboard]);
  // Anchor entrance motion to a view change. A CSS entry animation on each
  // item would restart when React moves a keyed node during reordering.
  useLayoutEffect(() => {
    if (!open || sort.dragging || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const faces = panel.current?.querySelectorAll(".launch-tile:not([hidden]) .launch-face");
    const shift = direction && !query ? `translateX(${direction * 46}px)` : "translateY(9px) scale(.9)";
    faces?.forEach((node, i) => {
      node.animate(
        [
          { opacity: 0, transform: shift },
          { opacity: 1, transform: "none" },
        ],
        {
          duration: query ? 155 : direction ? 245 : 300,
          delay: query || direction ? 0 : i * 5,
          easing: "cubic-bezier(.18,.84,.22,1)",
          fill: "backwards",
        },
      );
    });
  }, [open, current, query, view]);

  useEffect(() => {
    if (!open || !expanded) return;
    panel.current
      ?.querySelector<HTMLButtonElement>(".launch-subpages:not([hidden]) .launch-link")
      ?.focus({ preventScroll: true });
  }, [expanded, open]);
  function back() {
    const key = expanded;
    expand(undefined);
    requestAnimationFrame(() =>
      panel.current
        ?.querySelector<HTMLButtonElement>('[data-skill-toggle="' + key + '"]')
        ?.focus({ preventScroll: true }),
    );
  }
  function cancel() {
    if (sort.dragging) {
      sort.interrupt();
      return;
    }
    if (sort.editing) {
      sort.cancel();
      return;
    }
    if (expanded) {
      back();
      return;
    }
    if (query) {
      filter("");
      setPage(0);
      search.current?.focus();
      return;
    }
    close();
  }
  function select(entry?: ToolEntry) {
    onPick();
    if (entry) onTool(entry.skill);
    else if (selectedProjectID)
      showReadingRoom({
        projectID: selectedProjectID,
        view: "library",
        ...(workspace === "library" && activeFolderID ? { folderID: activeFolderID } : {}),
      });
  }
  function subpage(entry: ToolEntry, child: string) {
    onPick();
    onSelectSkillRoute?.(entry.id, child);
    if (entry.id === "literature" && onSelectLiteratureTab) onSelectLiteratureTab(child as LiteratureTabID);
    else
      onTool({
        ...entry.skill,
        workspace: entry.id === "preview" ? resolvePreviewSubpageToWorkspace(child) : entry.skill.workspace,
        defaultSubpage: child,
      });
  }
  function keyDown(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return;
    }
    if (e.target instanceof HTMLSelectElement) return;
    if (sort.dragging) {
      e.preventDefault();
      return;
    }
    const target = e.target as HTMLElement;
    const id = target.closest<HTMLElement>(".launch-tile")?.dataset.slot;
    if (id && !expanded && !terms.length && (sort.editing || e.ctrlKey || e.metaKey)) {
      const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -layout.columns, ArrowDown: layout.columns }[
        e.key
      ];
      if (delta !== undefined) {
        e.preventDefault();
        e.stopPropagation();
        sort.moveViaKeyboard(id, delta);
        return;
      }
      if (sort.editing && e.key === "Enter") {
        e.preventDefault();
        sort.done();
        return;
      }
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (expanded) {
      if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const links = Array.from(
        e.currentTarget.querySelectorAll<HTMLButtonElement>(".launch-subpages:not([hidden]) .launch-link"),
      );
      const offset = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
      links[(links.indexOf(target as HTMLButtonElement) + offset + links.length) % links.length]?.focus();
      return;
    }
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      change(current + (e.key === "PageDown" ? 1 : -1), true);
      return;
    }
    if (target === search.current) {
      if (e.key === "Enter") {
        e.preventDefault();
        first()?.click();
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        first()?.focus();
      }
      return;
    }
    if (e.key.length === 1 && e.key !== " " && !sort.editing) {
      e.preventDefault();
      filter(e.key);
      setPage(0);
      search.current?.focus();
      return;
    }
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const list = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>(".launch-tile:not([hidden]) .launch-app"),
    );
    const tile = target.closest(".launch-tile")?.querySelector<HTMLButtonElement>(itemSelector);
    const i = tile ? list.indexOf(tile) : -1;
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? list.length - 1
          : i +
            ({ ArrowLeft: -1, ArrowRight: 1, ArrowDown: layout.columns, ArrowUp: -layout.columns }[e.key] ??
              0);
    if (next < 0) {
      if (e.key === "ArrowLeft" && current) change(current - 1, true);
      else search.current?.focus();
    } else if (next >= list.length && current + 1 < count) change(current + 1, true);
    else list[Math.min(next, list.length - 1)]?.focus();
  }
  return (
    <dialog
      ref={panel}
      id="sidebar-tools"
      className="sidebar-tools launchpad"
      aria-label="工具箱"
      inert={!open}
      data-open={open}
      data-folder={!!expanded}
      data-editing={sort.editing}
      data-icon-size={sort.prefs.scale}
      data-spacing={sort.prefs.spacing}
      data-alignment={sort.prefs.align}
      data-moving={!!sort.dragging}
      {...sort.events}
      onClickCapture={(e) => {
        if (sort.isDrag() && e.detail) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onContextMenuCapture={(e) => {
        if (sort.editing || sort.dragging) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
      onKeyDown={keyDown}
      onClick={(e) => {
        if (
          e.target === e.currentTarget ||
          (e.target as HTMLElement).matches(".launch-grid,.launch-stage,.launch-tile,.launch-face")
        )
          expanded ? back() : sort.editing ? sort.done() : close();
      }}
      onWheel={(e) => {
        if (expanded || count === 1 || e.ctrlKey || e.metaKey) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const now = performance.now();
        if (Math.abs(delta) < 5 || now - wheel.current < 430) return;
        wheel.current = now;
        if (sort.dragging) sort.wheel(Math.sign(delta));
        else change(current + Math.sign(delta));
      }}
      onTouchStart={(e) => {
        if (sort.dragging) return;
        const p = e.touches[0];
        touch.current = p ? { x: p.clientX, y: p.clientY } : undefined;
      }}
      onTouchEnd={(e) => {
        const p = e.changedTouches[0],
          start = touch.current;
        touch.current = undefined;
        if (
          !expanded &&
          !sort.isDrag() &&
          p &&
          start &&
          Math.abs(p.clientX - start.x) > Math.max(60, Math.abs(p.clientY - start.y))
        )
          change(current + Math.sign(start.x - p.clientX));
      }}
    >
      <div className="launch-wall" aria-hidden="true">
        <ConversationLight />
      </div>
      <div className="launch-heading" inert={!!expanded}>
        <BrandMark variant="lockup" size={35} />
        <div className="launch-actions">
          {sort.editing ? (
            <>
              <button type="button" className="launch-reset" onClick={sort.restore} aria-label="恢复默认排列">
                <Icon name="refresh" size={15} />
                <span>恢复默认</span>
              </button>
              <button type="button" onClick={sort.cancel}>
                取消
              </button>
              <button type="button" className="launch-done" onClick={sort.done}>
                完成
              </button>
            </>
          ) : (
            <>
              {personal && (
                <button
                  type="button"
                  className="launch-new"
                  aria-label="新建工具"
                  title="新建工具"
                  onClick={() => personal.create(undefined, { onSave: reveal })}
                >
                  <Icon name="plus" size={16} />
                  <span>新建工具</span>
                </button>
              )}
              {!terms.length && hits.length > 0 && view !== "recent" && (
                <button
                  type="button"
                  className="launch-edit"
                  aria-label="整理工具"
                  title="拖动图标或用方向键调整位置"
                  onClick={() => {
                    sort.start();
                    requestAnimationFrame(() => first()?.focus({ preventScroll: true }));
                  }}
                >
                  <Icon name="grid" size={15} />
                  整理
                </button>
              )}
              <button className="launch-close" type="button" onClick={close} aria-label="关闭工具箱">
                <Icon name="close" size={19} />
              </button>
            </>
          )}
        </div>
        {sort.editing && (
          <div className="launch-guide" role="group" aria-label="工具箱布局">
            <label>
              <span>图标</span>
              <select
                aria-label="图标大小"
                value={sort.prefs.scale}
                onChange={(e) => sort.customize({ scale: e.target.value as LayoutPreferences["scale"] })}
              >
                <option value="small">小</option>
                <option value="normal">中</option>
                <option value="large">大</option>
              </select>
              <Icon name="chevron" size={12} />
            </label>
            <label>
              <span>间距</span>
              <select
                aria-label="图标间距"
                value={sort.prefs.spacing}
                onChange={(e) => sort.customize({ spacing: e.target.value as LayoutPreferences["spacing"] })}
              >
                <option value="compact">紧凑</option>
                <option value="normal">标准</option>
                <option value="wide">宽松</option>
              </select>
              <Icon name="chevron" size={12} />
            </label>
            <label>
              <span>末行</span>
              <select
                aria-label="末行对齐"
                value={sort.prefs.align}
                onChange={(e) => sort.customize({ align: e.target.value as LayoutPreferences["align"] })}
              >
                <option value="center">居中</option>
                <option value="left">靠左</option>
              </select>
              <Icon name="chevron" size={12} />
            </label>
          </div>
        )}
        <div className="launch-search" hidden={sort.editing}>
          <Icon name="search" size={16} />
          <input
            ref={search}
            value={query}
            maxLength={120}
            aria-label="搜索工具"
            placeholder="搜索工具"
            spellCheck={false}
            onChange={(e) => {
              filter(e.currentTarget.value);
              slide(0);
              setPage(0);
            }}
          />
          {query && (
            <button
              aria-label="清除搜索"
              type="button"
              onClick={() => {
                filter("");
                setPage(0);
                search.current?.focus();
              }}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      </div>
      {personal && (
        <div className="launch-scopes" role="group" aria-label="工具范围" inert={!!expanded || sort.editing}>
          {(["all", "star", "mine", "recent"] as const).map((v, i) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => switchView(v)}>
              {v === "star" && <Icon name="star" size={13} filled={view === v} />}
              {["全部", "常用", "自建", "最近"][i]}
            </button>
          ))}
          <button
            type="button"
            className="launch-folder-drop"
            aria-pressed={view === "folder"}
            aria-label="工具文件夹"
            title="拖到这里添加到文件夹"
            onClick={() => organize({})}
          >
            <Icon name="folder" size={15} />
            <span>{sort.dragging ? "移入" : view === "folder" && choice ? choice.title : "文件夹"}</span>
          </button>
        </div>
      )}
      {organizing && open && (
        <FolderPicker
          list={collections.list}
          entries={catalog}
          selected={folder}
          add={organizing.add}
          close={() => organize(undefined)}
          save={(list, id) => {
            if (persistFolders({ ...collections, list })) {
              chooseFolder(id);
              switchView(id ? "folder" : "all");
              organize(undefined);
            }
          }}
        />
      )}
      {folderError && <div role="alert">{folderError}</div>}
      <div className="launch-stage">
        <div
          className="launch-grid"
          data-filtered={!!terms.length}
          style={
            {
              "--tracks": layout.columns * 2,
              "--rows": layout.rows,
            } as CSSProperties
          }
        >
          {entries.map(({ id, title, entry, manifest, custom }) => {
            const index = visible.findIndex((v) => v.id === id);
            const hasPages = !!manifest?.children.length;
            const sheet = expanded === id;
            const icon = entry?.skill.icon ?? "grid";
            return (
              <div
                key={id}
                className="launch-tile"
                hidden={index < 0}
                data-slot={id}
                data-lifted={sort.dragging === id}
                data-skill-id={manifest?.id}
                data-open={sheet}
                style={
                  {
                    ...cell(
                      Math.max(0, index),
                      visible.length,
                      layout.columns,
                      terms.length ? "center" : sort.prefs.align,
                    ),
                    "--delay": Math.max(0, index) * 5 + "ms",
                  } as CSSProperties
                }
              >
                <div className="launch-face" inert={!!expanded}>
                  <button
                    type="button"
                    className="launch-app"
                    aria-current={active === id ? "page" : undefined}
                    data-tool={entry?.id}
                    data-reading-room={id === "reading" ? true : undefined}
                    data-personal={custom?.id}
                    data-command={entry?.skill.command}
                    data-skill-button={manifest?.id}
                    data-active={active === id}
                    onContextMenu={(e) => {
                      if (custom) {
                        e.preventDefault();
                        if (!sort.editing) personal?.edit(custom, { onSave: reveal });
                      } else if (hasPages) {
                        e.preventDefault();
                        expand(id);
                      }
                    }}
                    onPointerDown={(e) => sort.press(e, id)}
                    aria-label={
                      sort.editing ? title + "，第 " + (index + current * layout.size + 1) + " 位" : title
                    }
                    onClick={() => {
                      if (sort.editing) return;
                      markRecent(id);
                      if (custom) personal?.use(custom, { onLaunch: onPick, onSave: reveal });
                      else select(entry);
                    }}
                  >
                    <LaunchIcon id={custom?.icon ?? id} icon={icon} />
                    <span className="launch-name" data-custom={!!custom} title={title}>
                      {title}
                    </span>
                  </button>
                  {!sort.editing && personal && (
                    <button
                      type="button"
                      className="launch-star"
                      title={personal.favorites.includes(id) ? "取消收藏" : "加入常用"}
                      aria-label={(personal.favorites.includes(id) ? "取消收藏" : "收藏") + title}
                      aria-pressed={personal.favorites.includes(id)}
                      onClick={() => personal.toggle(id)}
                    >
                      <Icon name="star" size={14} filled={personal.favorites.includes(id)} />
                    </button>
                  )}
                  {custom && !sort.editing && (
                    <button
                      className="launch-pencil"
                      type="button"
                      title="编辑工具"
                      aria-label={"编辑" + title}
                      onClick={() => personal?.edit(custom, { onSave: reveal })}
                    >
                      <Icon name="compose" size={14} />
                    </button>
                  )}
                  {hasPages && (
                    <button
                      className="launch-more"
                      type="button"
                      aria-label={"展开" + title + "子页面"}
                      title="子页面"
                      hidden={sort.editing}
                      data-skill-toggle={id}
                      aria-expanded={sheet}
                      aria-controls={"tool-pages-" + id}
                      onClick={() => expand(id)}
                    >
                      <Icon name="chevron" size={13} />
                    </button>
                  )}
                </div>
                {hasPages && entry && (
                  <section
                    hidden={!sheet}
                    inert={!sheet}
                    id={"tool-pages-" + id}
                    className="launch-subpages"
                    aria-label={title + "子页面"}
                  >
                    <header>
                      <LaunchIcon id={id} icon={icon} />
                      <strong>{title}</strong>
                      <button type="button" aria-label="收起子页面" onClick={back}>
                        <Icon name="close" size={17} />
                      </button>
                    </header>
                    <div className="launch-links">
                      {manifest.children.map((child) => {
                        const selected =
                          match.skill?.id === id &&
                          match.subpageId === child.id &&
                          workspace !== "research-runs" &&
                          workspace !== "reaction" &&
                          !activeFolderID;
                        return (
                          <button
                            type="button"
                            className="launch-link"
                            key={child.id}
                            data-subpage-id={child.id}
                            data-literature-tab={id === "literature" ? child.id : undefined}
                            data-active={selected}
                            aria-current={selected ? "page" : undefined}
                            onClick={() => subpage(entry, child.id)}
                          >
                            <Icon name={icon} size={18} />
                            <span>{child.zhLabel || child.label}</span>
                          </button>
                        );
                      })}
                      {id === "preview" && (
                        <>
                          <button
                            type="button"
                            className="launch-link"
                            onClick={() => {
                              onPick();
                              onCreateFolder();
                            }}
                          >
                            <Icon name="plus" />
                            创建文件夹
                          </button>
                          {folders.map((folder) => (
                            <div className="launch-folder" key={folder.id}>
                              <button
                                type="button"
                                className="launch-link"
                                data-skill-folder={folder.id}
                                data-active={workspace === "library" && activeFolderID === folder.id}
                                onClick={() => {
                                  onPick();
                                  onSelectSkillRoute?.("preview", undefined, folder.id);
                                  onNavigate("library", folder.id);
                                }}
                              >
                                <Icon name="folder" />
                                <span>{displayText(folder.name)}</span>
                              </button>
                              <button
                                type="button"
                                aria-label={"编辑文件夹 " + displayText(folder.name)}
                                onClick={() => {
                                  onPick();
                                  onEditFolder(folder.id);
                                }}
                              >
                                <Icon name="more" />
                              </button>
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                  </section>
                )}
              </div>
            );
          })}
        </div>
        {!hits.length && (
          <div role="status" className="launch-empty">
            {terms.length
              ? "没有匹配的工具"
              : view === "recent"
                ? "打开过的工具会显示在这里"
                : view === "star"
                  ? "点击工具左上角的星标，添加到常用"
                  : "点击「新建工具」，用一句话描述你的需求"}
          </div>
        )}
      </div>
      {lifted && (
        <div className="launch-floating" ref={sort.floating} aria-hidden="true">
          <LaunchIcon id={lifted.custom?.icon ?? lifted.id} icon={lifted.entry?.skill.icon ?? "grid"} />
          <span className="launch-name">{lifted.title}</span>
        </div>
      )}
      {sort.notice && (
        <span className="launch-notice" role="status">
          {sort.notice}
        </span>
      )}
      {count > 1 && (
        <div className="launch-pages" inert={!!expanded}>
          {Array.from({ length: count }, (_, i) => (
            <button
              type="button"
              key={i}
              aria-label={"第 " + (i + 1) + " 页"}
              aria-current={i === current ? "page" : undefined}
              onClick={() => change(i)}
            />
          ))}
        </div>
      )}
    </dialog>
  );
}
