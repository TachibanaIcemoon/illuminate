import { tools } from "./toolCatalog";

export const storageKey = "illuminate.launchpad.order.v1";
const initial = [
  "calculator",
  "data",
  "spectrum",
  "hplc",
  "structure",
  "wavefunction",
  "deepresearch",
  "literature",
  "reading",
  "preview",
  "knowledge",
  "docx",
  "ocr",
  "research",
  "experiment",
  "design",
  "separate",
  "optimization",
  "reaction",
  "draw",
  "model",
  "project",
  "terminal",
  "settings",
];

// Keep the reading room's position even when the active project is unavailable.
const catalog = new Set<string>([...tools.map((t) => t.id), "reading"]);
export const defaultOrder = [...new Set([...initial.filter((id) => catalog.has(id)), ...catalog])];

export type LayoutPreferences = {
  scale: "small" | "normal" | "large";
  spacing: "compact" | "normal" | "wide";
  align: "center" | "left";
};
export const defaults: LayoutPreferences = { scale: "normal", spacing: "normal", align: "center" };
export function restoreLayout(serialized: string | null, personal: string[] = []) {
  const initialOrder = [...new Set([...defaultOrder, ...personal])];
  const valid = new Set(initialOrder);
  try {
    const data = JSON.parse(serialized ?? "null");
    const list: unknown = Array.isArray(data) ? data : data?.order;
    const order = Array.isArray(list)
      ? [...new Set<string>([...list.filter((id) => valid.has(id)), ...initialOrder])]
      : initialOrder;
    const prefs: LayoutPreferences = {
      scale: data?.scale === "small" || data?.scale === "large" ? data.scale : defaults.scale,
      spacing: data?.spacing === "compact" || data?.spacing === "wide" ? data.spacing : defaults.spacing,
      align: data?.align === "left" ? data.align : defaults.align,
    };
    return { order, prefs };
  } catch {
    /* A truncated preference should never hide tools. */
  }
  return { order: initialOrder, prefs: defaults };
}

// Reorder the visible sequence, then weave it back into the complete catalog.
export function relocate(
  order: string[],
  id: string,
  to: number,
  reading: boolean,
  visible?: ReadonlySet<string>,
) {
  const shown = (key: string) => (reading || key !== "reading") && (!visible || visible.has(key));
  const list = order.filter(shown);
  const from = list.indexOf(id);
  if (from < 0 || from === to || to < 0 || to >= list.length) return order;
  list.splice(from, 1);
  list.splice(to, 0, id);
  let i = 0;
  return order.map((key) => (shown(key) ? list[i++] : key));
}

export function grid(
  width = typeof window === "undefined" ? 1440 : window.innerWidth,
  height = typeof window === "undefined" ? 900 : window.innerHeight,
) {
  const columns = width >= 920 ? 6 : width >= 750 ? 5 : width >= 570 ? 4 : width >= 400 ? 3 : 2;
  const rows = height >= 660 ? 4 : height >= 506 ? 3 : height >= 306 ? 2 : 1;
  return { columns, rows, size: columns * rows };
}

// Double the number of CSS tracks for half-cell precision on incomplete rows.
export function cell(
  index: number,
  count: number,
  columns: number,
  align: LayoutPreferences["align"] = "center",
) {
  const row = Math.floor(index / columns);
  const filled = Math.min(columns, count - row * columns);
  return {
    gridRow: row + 1,
    gridColumn: 1 + 2 * (index % columns) + (align === "center" ? columns - filled : 0) + " / span 2",
  };
}

// Use the fixed slot geometry for hit testing. Animated icons may still be
// moving towards those slots and must not cause the destination to oscillate.
export function slotAt(
  x: number,
  y: number,
  count: number,
  layout: ReturnType<typeof grid>,
  align: LayoutPreferences["align"] = "center",
) {
  const { columns, rows } = layout;
  if (!count) return -1;
  const row = Math.max(0, Math.min(Math.floor(y * rows), Math.ceil(count / columns) - 1));
  const filled = Math.min(columns, count - row * columns);
  const column = Math.floor(x * columns - (align === "center" ? (columns - filled) / 2 : 0));
  return row * columns + Math.max(0, Math.min(filled - 1, column));
}
