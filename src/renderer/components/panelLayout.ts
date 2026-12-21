export type LeftPanel = "navigation" | "shelf";
export type EdgePanel = LeftPanel | "assistant";

export interface PanelLayout {
  left?: LeftPanel;
  assistant: boolean;
  last?: EdgePanel;
}

export const emptyLayout: PanelLayout = {assistant: false};
export const dualPanelQuery = "(min-width: 1240px)";

// Leave at least 540 px for content plus two gutters and window insets.
// When both sides are open their limits share a single width budget.
export function panelLimit(viewport:number, both:boolean, side:"left"|"right") {
  const fraction = both ? (side === "left" ? .46 : .54) : 1;
  return Math.max(side === "left" ? 262 : 300, Math.floor((viewport - 580) * fraction));
}

export function isOpen(layout: PanelLayout, id: EdgePanel) {
  return id === "assistant" ? layout.assistant : layout.left === id;
}

export function closePanel(layout: PanelLayout, id: EdgePanel): PanelLayout {
  if (!isOpen(layout, id)) return layout;
  if (id === "assistant") return {left: layout.left, assistant: false, last: layout.left};
  return layout.assistant ? {assistant: true, last: "assistant"} : emptyLayout;
}

export function togglePanel(layout: PanelLayout, id: EdgePanel, wide: boolean, keep = false): PanelLayout {
  if (!keep && isOpen(layout, id)) return closePanel(layout, id);
  return id === "assistant"
    ? {left: wide ? layout.left : undefined, assistant: true, last: id}
    : {left: id, assistant: wide && layout.assistant, last: id};
}

export function fitPanels(layout: PanelLayout, wide: boolean): PanelLayout {
  if (wide || !layout.assistant || !layout.left) return layout;
  return closePanel(layout, layout.last === "assistant" ? layout.left : "assistant");
}
