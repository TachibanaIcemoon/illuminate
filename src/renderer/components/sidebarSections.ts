import { projectStorageKey } from "../projects/types";

export type SidebarView = "projects" | "recent";
export type SidebarItem = { kind: "project" | "chat"; id: string };
export type Section = { id: string; name: string; folded: boolean; items: string[] };
export type SidebarState = { view: SidebarView; sections: Section[]; closedProjects: string[] };

export const itemKey = (item: SidebarItem) => item.kind + ":" + item.id;
const uniqueStrings = (value: unknown): string[] =>
  Array.isArray(value) ? Array.from(new Set(value.filter((s): s is string => typeof s === "string" && !!s))) : [];

export function sidebarState(raw?: string | null): SidebarState {
  let state: Partial<SidebarState> = {};
  try { if (raw) state = JSON.parse(raw) ?? {}; } catch { /* recover malformed view state */ }
  const sections: Section[] = [];
  const used = new Set<string>();
  if (Array.isArray(state.sections)) {
    for (const group of state.sections) {
      if (!group || typeof group.id !== "string" || typeof group.name !== "string" || !group.id ||
        !group.name.trim() || sections.some(s => s.id === group.id)) continue;
      const items = uniqueStrings(group.items).filter(id => /^(project|chat):.+/.test(id) && !used.has(id));
      items.forEach(id => used.add(id));
      sections.push({id:group.id, name:group.name.trim().slice(0,60), folded:group.folded === true, items});
    }
  }
  return { view:state.view === "projects" ? "projects" : "recent", sections, closedProjects:uniqueStrings(state.closedProjects) };
}

export function readSidebar(): SidebarState {
  try { return sidebarState(localStorage.getItem(projectStorageKey("sidebar-sections-v1"))); }
  catch { return sidebarState(); }
}

export function writeSidebar(value: SidebarState): boolean {
  try { localStorage.setItem(projectStorageKey("sidebar-sections-v1"), JSON.stringify(value)); return true; }
  catch { return false; }
}

export function assignSection(groups: Section[], item: SidebarItem, id?: string) {
  if (id && !groups.some(group => group.id === id)) return groups;
  const key = itemKey(item);
  return groups.map(group => {
    const others = group.items.filter(value => value !== key);
    return group.id === id ? {...group, folded:false, items:[key,...others]} : {...group, items:others};
  });
}

export function reorderSection(groups: Section[], id: string, shift: -1 | 1) {
  const from = groups.findIndex(group => group.id === id);
  const to = from + shift;
  if (from < 0 || to < 0 || to >= groups.length) return groups;
  const next = groups.slice();
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function relativeTime(value: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now-value)/60000));
  if (!minutes) return "刚刚";
  if (minutes < 60) return minutes+"分";
  if (minutes < 1440) return Math.floor(minutes/60)+"时";
  if (minutes < 10080) return Math.floor(minutes/1440)+"天";
  const date = new Date(value);
  return (date.getMonth()+1)+"/"+date.getDate();
}
