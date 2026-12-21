import { readVault, writeVault, changeKey, type Vault, publicSpec } from "./vault";
import { useEffect, useState, useRef, type ReactNode } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import type { ResearchController } from "../research/useResearchConversations";
import type { ConversationContext } from "../research/types";
import { restoreLayout, storageKey } from "../components/launchLayout";
import { checkChatSkill } from "../desk/chatPermissions";
import { PersonalContext, type PersonalAPI, type Origin } from "./context";
import {
  available,
  emptyCollection,
  setFavorite,
  removeTool,
  saveTool,
  parseToolIntent,
  renderRequest,
  type Collection,
  type PersonalTool,
  type ToolSpec,
} from "./definitions";
import { ToolDialog } from "./ToolDialog";

interface Props {
  children: ReactNode;
  projectID: string;
  owner: ResearchController;
  ai?: IlluminateAPI["ai"];
  source: () => ConversationContext | undefined;
  onChat: () => void;
  onBuiltin: (id: string) => void;
  notify: (message: string, failed?: boolean) => void;
}
type Session = {
  project: string;
  origin: Origin;
  old?: PersonalTool;
  description?: string;
  use?: PersonalTool;
  values?: Map<string, string>;
};
function layout(state: Collection) {
  let raw = null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {}
  return restoreLayout(
    raw,
    state.items.map((t) => t.id),
  ).order;
}
export function PersonalTools({ children, owner, projectID, source, ai, onChat, onBuiltin, notify }: Props) {
  const [library, setLibrary] = useState<Vault & { order: string[] }>(() => ({
    state: emptyCollection(),
    revision: 0,
    history: new Map(),
    skipped: 0,
    order: layout(emptyCollection()),
  }));
  const projectRef = useRef(projectID);
  projectRef.current = projectID;
  const notice = useRef(notify);
  notice.current = notify;
  const [panel, show] = useState<Session>();
  const launching = useRef(false);
  const readOnlyScopes = useRef(new Set<symbol>()).current;
  const { state, order } = library;
  const items = state.items.filter((item) => available(item, projectID));
  const visible = new Set(items.map((t) => t.id));
  const favorites = state.favorites
    .filter((id) => !id.startsWith("user-") || visible.has(id))
    .sort((a, b) => {
      const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
      return rank(a) - rank(b);
    });
  const project = owner.projects.find((p) => p.id === projectID && !p.archivedAt);

  useEffect(() => {
    let live = true;
    const refresh = () => {
      void readVault()
        .then((v) => {
          if (!live) return;
          setLibrary((old) => (old.revision > v.revision ? old : { ...v, order: layout(v.state) }));
          if (v.skipped)
            notice.current("已隔离 " + v.skipped + " 条异常工具记录，其余工具可照常使用。", true);
        })
        .catch(() => {
          if (live) notice.current("本机工具库无法读取，原数据已保留。", true);
        });
    };
    const changed = (evt: StorageEvent) => {
      if (evt.key === changeKey || evt.key === storageKey || evt.key === null) {
        show(undefined);
        refresh();
      }
    };
    window.addEventListener("storage", changed);
    refresh();
    return () => {
      live = false;
      window.removeEventListener("storage", changed);
    };
  }, []);
  useEffect(() => {
    if (panel && panel.project !== projectID) show(undefined);
  }, [projectID, panel]);

  async function commit(next: Collection) {
    if (!library.revision) throw Error("工具库尚未加载。");
    const v = await writeVault(library, next);
    setLibrary((prev) => ({ ...v, order: layout(v.state) }));
  }
  function pin(id: string, value: boolean) {
    if (id.startsWith("user-") && !visible.has(id)) throw Error("此工具在当前项目中不可用。");
    return commit(setFavorite(state, id, value));
  }
  function begin(request: Omit<Session, "project">) {
    if (!project) throw Error("请先选择可用的项目。");
    if (!library.revision) throw Error("自建工具记录异常，请先备份本机资料。");
    show({ project: projectID, ...request });
  }
  function safely(work: () => void) {
    try {
      work();
    } catch (e) {
      notify(e instanceof Error ? e.message : "工具操作失败。", true);
    }
  }
  const controls: PersonalAPI = {
    projectID,
    readOnlyScopes,
    tools: items,
    ids: state.items.map((t) => t.id),
    favorites,
    openBuiltin: onBuiltin,
    orderChanged(next) {
      setLibrary((prev) => ({ ...prev, order: next }));
    },
    toggle: (id) =>
      safely(() => {
        void pin(id, !favorites.includes(id)).catch((e) => notify(e.message, true));
      }),
    create: (description, origin = {}) => safely(() => begin({ description, origin })),
    edit: (old, origin = {}) => safely(() => begin({ old, origin })),
    use: (use, origin = {}, values) => safely(() => begin({ use, origin, values })),
    fromChat(text, origin) {
      const thread = owner.conversations.find((t) => t.id === origin.threadID && t.projectID === projectID);
      const last = thread?.messages
        .slice(thread.contextStart ?? 0)
        .findLast(
          (m) => m.role === "user" && !m.attached && (!m.sourceProjectID || m.sourceProjectID === projectID),
        );
      const match = parseToolIntent(text, items, last?.content);
      if (!match) return false;
      if (match.kind === "favorite") {
        void pin(match.id, match.pin)
          .then(() => {
            origin.consumed?.();
            notify(match.pin ? "已加入常用，在新对话首页可以直接打开。" : "已取消收藏。");
          })
          .catch((e) => notify(e.message, true));
      } else if (match.kind === "create") begin({ description: match.description, origin });
      else begin({ use: match.item, origin, values: match.values });
      return true;
    },
  };

  async function save(spec: ToolSpec, onlyHere: boolean, favorite: boolean, copy: boolean) {
    if (!panel || panel.project !== projectID || !project) throw Error("项目已切换，请重新打开。");
    const item: PersonalTool = {
      ...publicSpec(spec),
      title: spec.title.trim(),
      template: spec.template.trim(),
      id: !copy && panel.old ? panel.old.id : "user-" + crypto.randomUUID(),
      project: onlyHere ? projectID : undefined,
    };
    await commit(saveTool(state, item, favorite));
    show(undefined);
    panel.origin.consumed?.();
    panel.origin.onSave?.(item);
    notify("「" + item.title + "」已保存到工具箱 · 自建" + (favorite ? "，已加入常用。" : "。"));
  }
  async function launch(values: Map<string, string>, draft: boolean) {
    if (
      !panel?.use ||
      !project ||
      panel.project !== projectID ||
      launching.current ||
      owner.busy ||
      !owner.ready
    )
      throw Error("请等当前操作结束后再使用。");
    const item = items.find((t) => t.id === panel.use?.id);
    if (!item || projectRef.current !== projectID || library.revision !== (await readVault()).revision)
      throw Error("工具内容已更改，请重新打开。");
    const text = renderRequest(item, values);
    const { origin } = panel;
    const thread = owner.conversations.find(
      (t) => t.id === origin.threadID && t.projectID === projectID && !t.archivedAt,
    );
    if (origin.threadID && !thread) throw Error("原对话已变化，未发送。");
    const access =
      thread?.mode ??
      origin.mode ??
      (readOnlyScopes.size ? "readOnly" : undefined) ??
      (owner.selected?.projectID === projectID ? owner.selected.mode : undefined);
    if (item.mode !== "chat" && access === "readOnly")
      throw Error("当前为只读模式。请先切换为可读写，再创建计划。");
    launching.current = true;
    let dispatched = false;
    try {
      const book = await owner.desk.load(projectID);
      checkChatSkill(book, item.skill);
      if (projectRef.current !== projectID || library.revision !== (await readVault()).revision)
        throw Error("工具内容已更改，请重新打开。");
      // Reuse only the conversation that explicitly invoked this tool. A tool
      // started from the launcher never overwrites an existing unsent draft.
      const id = thread?.id ?? (await owner.create(projectID, origin.source ?? source()));
      if (!thread && access === "readOnly") await owner.setMode(id, "readOnly");
      owner.select(id);
      origin.onLaunch?.();
      onChat();
      if (draft) {
        if (!thread) origin.consumed?.();
        owner.updateDraft(
          id,
          (item.mode === "agent" ? "在后台" : item.mode === "persistent" ? "持续执行：" : "") + text,
        );
      } else {
        if (!thread) origin.consumed?.();
        show(undefined);
        dispatched = true;
        await owner.send(id, text, undefined, undefined, item.mode === "chat" ? undefined : item.mode);
      }
      show(undefined);
    } catch (e) {
      if (dispatched) notify(e instanceof Error ? e.message : "工具未能启动。", true);
      throw e;
    } finally {
      launching.current = false;
    }
  }
  return (
    <PersonalContext.Provider value={controls}>
      {children}
      {panel && panel.project === projectID && project && (
        <ToolDialog
          key={(panel.use ? "run" : "edit") + (panel.use?.id ?? panel.old?.id ?? "create") + projectID}
          project={project.name}
          projectID={projectID}
          history={
            panel.old
              ? (library.history.get(panel.old.id) ?? []).filter(
                  (v) => !v.value.project || v.value.project === projectID,
                )
              : []
          }
          canCalculate={() =>
            owner.desk.load(projectID).then((book) => {
              if (projectRef.current !== projectID) throw Error("项目已更改。");
              checkChatSkill(book, "calculator");
            })
          }
          ai={ai}
          item={panel.use ?? panel.old}
          description={panel.description}
          using={!!panel.use}
          values={panel.values}
          pinned={favorites.includes((panel.use ?? panel.old)?.id ?? "")}
          onClose={() => show(undefined)}
          onSave={save}
          onLaunch={launch}
          onEdit={(item) => show({ ...panel, old: item, use: undefined })}
          onDelete={async () => {
            if (!panel.old) return;
            await commit(removeTool(state, panel.old.id));
            show(undefined);
            notify("已删除自建工具，原有对话和研究记录保留。");
          }}
        />
      )}
    </PersonalContext.Provider>
  );
}
