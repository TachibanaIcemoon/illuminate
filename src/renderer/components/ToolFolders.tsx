import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
export type ToolFolder = { id: string; title: string; ids: string[] };
export const folderKey = (project: string) => "illuminate.launchpad.folders." + project;
export function readFolders(project: string): { list: ToolFolder[]; recent: string[] } {
  const empty = { list: [], recent: [] };
  try {
    const raw = JSON.parse(localStorage.getItem(folderKey(project)) ?? "{}");
    const strings = (v: unknown) =>
      Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
    return {
      list: (Array.isArray(raw.list) ? raw.list : [])
        .filter((f: any) => typeof f?.title === "string" && typeof f.id === "string")
        .map((f: ToolFolder) => ({ id: f.id, title: f.title.slice(0, 30), ids: strings(f.ids) })),
      recent: strings(raw.recent).slice(0, 12),
    };
  } catch {
    return empty;
  }
}
export function FolderPicker({
  entries,
  list,
  selected,
  add,
  save,
  close,
}: {
  entries: { id: string; title: string }[];
  list: ToolFolder[];
  selected?: string;
  add?: string;
  save: (value: ToolFolder[], id?: string) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [active, focus] = useState(selected ?? list[0]?.id ?? "");
  const [name, edit] = useState(list.find((f) => f.id === active)?.title ?? "");
  const [issue, notice] = useState("");
  const [ids, check] = useState(
    () => new Set([...(list.find((f) => f.id === active)?.ids ?? []), ...(add ? [add] : [])]),
  );
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  function choose(f?: ToolFolder) {
    focus(f?.id ?? "");
    edit(f?.title ?? "");
    check(new Set([...(f?.ids ?? []), ...(add ? [add] : [])]));
    notice("");
  }
  function commit() {
    if (!name.trim() || !ids.size) return notice("请填写名称并选择工具。");
    if (list.some((f) => f.id !== active && f.title === name.trim())) return notice("已有同名文件夹。");
    const updated = { id: active || crypto.randomUUID(), title: name.trim(), ids: [...ids] };
    save(active ? list.map((f) => (f.id === active ? updated : f)) : [...list, updated], updated.id);
  }
  return (
    <dialog
      ref={ref}
      className="tool-folders"
      aria-label="整理工具文件夹"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <header>
        <strong>项目工具文件夹</strong>
        <button aria-label="关闭文件夹设置" onClick={close}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="tf-list">
        {list.map((f) => (
          <button key={f.id} aria-pressed={f.id === active} onClick={() => choose(f)}>
            {f.title}
          </button>
        ))}
        <button aria-pressed={!active} onClick={() => choose()}>
          ＋ 新建
        </button>
      </div>
      <input
        type="text"
        aria-label="工具文件夹名称"
        placeholder="文件夹名称"
        maxLength={30}
        value={name}
        onChange={(e) => edit(e.target.value)}
      />
      <div className="tf-grid">
        {entries.map((t) => (
          <label key={t.id}>
            <input
              type="checkbox"
              checked={ids.has(t.id)}
              onChange={(e) => {
                const next = new Set(ids);
                if (e.target.checked) next.add(t.id);
                else next.delete(t.id);
                check(next);
              }}
            />
            {t.title}
          </label>
        ))}
      </div>
      {issue && <p role="alert">{issue}</p>}
      <footer>
        {active && !add && <button onClick={() => save(list, active)}>打开</button>}
        {active && (
          <button
            onClick={() => {
              if (confirm("解散此文件夹？工具会保留在全部工具中。"))
                save(list.filter((f) => f.id !== active));
            }}
          >
            解散
          </button>
        )}
        <button className="tf-primary" onClick={commit}>
          保存文件夹
        </button>
      </footer>
    </dialog>
  );
}
