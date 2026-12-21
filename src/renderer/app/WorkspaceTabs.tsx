import { useLayoutEffect, useRef, useState } from "react";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import { WORKSPACE_TITLES } from "../components/libraryState";
import type { WorkspaceLocation as Place } from "./useWorkspaceHistory";
import "./tabs.css";

type Tab = { id: string; to: Place; label: string; pinned?: boolean; visited: number };
const titles = {
  library: "论文阅读",
  favorites: "论文收藏",
  concepts: "知识网络",
  research: "对话",
  projects: "项目工作台",
  "research-runs": "调研记录",
  deepresearch:"深度调研",
  analysis: "数据分析",
  spectroscopy: "光谱与色谱",
  hplc: "HPLC 批量分析",
  molecules: "结构与轨迹",
  drawing: "分子绘图",
  modeling: "三维建模",
  wavefunction: "波函数",
  calculator: "图形计算器",
};
export const tabKey = (p: Place) =>
  JSON.stringify([
    p.projectID,
    p.workspace,
    p.workspace === "research" ? p.conversationID : (p.paperID ?? p.document?.id ?? p.researchRunID),
    p.document?.namespace,
  ]);
const scoped = (all: Tab[], project: string) => all.filter((t) => t.to.projectID === project);
export function withLocation(all: Tab[], to: Place, label: string, now: number) {
  const id = tabKey(to);
  const old = all.find((t) => t.id === id);
  if (old && old.to === to && old.label === label) return all;
  const previous =
    old ??
    all.find(
      (t) =>
        !t.pinned &&
        t.to.projectID === to.projectID &&
        t.to.workspace === to.workspace &&
        !t.to.paperID &&
        !t.to.document &&
        !t.to.conversationID &&
        !t.to.researchRunID,
    );
  const next = { ...previous, to, id, label, visited: now };
  if (previous) return all.map((t) => (t === previous ? next : t));
  const group = scoped(all, to.projectID).filter((t) => !t.pinned);
  const drop = group.length >= 10 ? group.reduce((a, b) => (a.visited < b.visited ? a : b)) : null;
  return [...all.filter((t) => t !== drop), next];
}

export function useWorkspaceTabs(
  location: Place,
  ready: boolean,
  restore: (to: Place) => void,
  label: string,
  valid: (to: Place) => boolean,
) {
  const [all, store] = useState<Tab[]>([]);
  const current = tabKey(location);
  const ref = useRef<HTMLDivElement>(null);
  const id = location.projectID;
  const name = anonymizeText(
    label || titles[location.workspace as keyof typeof titles] || WORKSPACE_TITLES[location.workspace],
  );
  useLayoutEffect(() => {
    if (!ready) return;
    const now = Date.now();
    store((old) => withLocation(old, location, name, now));
  }, [location, name, ready]);
  const tabs = scoped(all, id)
    .filter((t) => valid(t.to))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
  const index = tabs.findIndex((t) => t.id === current);
  useLayoutEffect(() => {
    const active = ref.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, tabs.length]);
  function pick(t: Tab) {
    if (t.id !== current && valid(t.to)) restore(t.to);
  }
  function close(t: Tab) {
    if (tabs.length < 2) return;
    const next = tabs.filter((tab) => tab !== t).sort((a, b) => b.visited - a.visited)[0];
    store((list) => list.filter((tab) => tab.id !== t.id));
    if (t.id === current && next) pick(next);
  }
  function cycle(dir: number) {
    if (tabs.length > 1 && index !== -1) pick(tabs[(index + tabs.length + dir) % tabs.length]);
  }
  const drag = useRef("");
  const bar =
    !ready || tabs.length < 2 ? null : (
      <nav aria-label="工作标签页" className="workspace-tabs" ref={ref}>
        {tabs.map((t, i) => (
          <div
            key={t.id}
            className="workspace-tab"
            data-pinned={!!t.pinned}
            data-selected={t.id === current}
            draggable
            onDragStart={(e) => {
              drag.current = t.id;
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("application/x-illuminate-tab", "move");
            }}
            onDragEnd={() => (drag.current = "")}
            onDragOver={(e) => {
              if (drag.current) e.preventDefault();
            }}
            onDrop={(e) => {
              if (!drag.current) return;
              e.preventDefault();
              e.stopPropagation();
              const from = drag.current;
              drag.current = "";
              store((list) => {
                const start = list.findIndex((s) => s.id === from),
                  end = list.findIndex((s) => s.id === t.id);
                if (start < 0 || end < 0 || !!list[start].pinned !== !!t.pinned) return list;
                const out = list.slice();
                out.splice(end, 0, ...out.splice(start, 1));
                return out;
              });
            }}
          >
            <button
              className="tab-stick"
              title={t.pinned ? "取消固定" : "固定标签页"}
              aria-label={(t.pinned ? "取消固定" : "固定") + t.label}
              aria-pressed={!!t.pinned}
              onClick={() =>
                store((list) => list.map((v) => (v.id === t.id ? { ...v, pinned: !v.pinned } : v)))
              }
            >
              <Icon name="bookmark" size={13} filled={t.pinned} />
            </button>
            <button
              className="tab-open"
              aria-current={t.id === current ? "page" : undefined}
              onClick={() => pick(t)}
              title={t.label}
              onAuxClick={(e) => {
                if (e.button === 1 && !t.pinned) close(t);
              }}
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
                e.preventDefault();
                const j = (i + (e.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length;
                ref.current?.querySelectorAll<HTMLButtonElement>(".tab-open")[j]?.focus();
                pick(tabs[j]);
              }}
            >
              {t.label}
            </button>
            {!t.pinned && (
              <button
                title="关闭标签页"
                aria-label={"关闭标签页 " + t.label}
                className="tab-close"
                onClick={() => close(t)}
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
        ))}
      </nav>
    );
  return { bar, cycle };
}
