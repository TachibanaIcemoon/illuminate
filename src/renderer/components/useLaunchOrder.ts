import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import {
  defaultOrder,
  defaults,
  grid,
  relocate,
  restoreLayout,
  slotAt,
  storageKey,
  type LayoutPreferences,
} from "./launchLayout";

type Options = {
  panel: RefObject<HTMLDialogElement | null>;
  open: boolean;
  enabled: boolean;
  reading: boolean;
  personal: string[];
  visible: ReadonlySet<string>;
  onOrder?(ids: string[]): void;
  onFolder?(id: string): void;
  layout: ReturnType<typeof grid>;
  page: number;
  go(page: number): void;
};

type Gesture = {
  id: string;
  pointer: number;
  from: number;
  before: string[];
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
  active: boolean;
  delay?: number;
  edgeTimer?: number;
  edge?: number;
};

const cells = ".launch-tile:not([hidden])";
const quiet = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function readOrder(personal: string[]) {
  try {
    return restoreLayout(localStorage.getItem(storageKey), personal);
  } catch {
    return restoreLayout(null, personal);
  }
}

export function useLaunchOrder({
  panel,
  open,
  enabled,
  reading,
  layout,
  page,
  go,
  personal,
  visible,
  onOrder,
  onFolder,
}: Options) {
  const [initial] = useState(() => readOrder(personal));
  const [order, setOrder] = useState(initial.order);
  const [prefs, setPrefs] = useState(initial.prefs);
  const savedPrefs = useRef(initial.prefs);
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState("");
  const [notice, inform] = useState("");
  const current = useRef(order);
  const saved = useRef(order);
  const landing = useRef("");
  const gesture = useRef<Gesture | null>(null);
  const floating = useRef<HTMLDivElement>(null);
  const previous = useRef(new Map<string, { left: number; top: number }>());
  const blockClick = useRef(false);
  const focusAfter = useRef("");
  const activePage = useRef(page);
  const total = order.filter((k) => visible.has(k)).length;
  const catalog = personal.join("|");
  useLayoutEffect(() => {
    const next = readOrder(catalog ? catalog.split("|") : []);
    current.current = saved.current = next.order;
    savedPrefs.current = next.prefs;
    setOrder(next.order);
    setPrefs(next.prefs);
    setEditing(false);
  }, [catalog]);
  const last = Math.max(0, Math.ceil(total / layout.size) - 1);

  function persist(next: string[]) {
    saved.current = next;
    savedPrefs.current = prefs;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ order: next, ...prefs }));
      onOrder?.(next);
      inform("");
    } catch {
      inform("无法保存排序，当前窗口仍可使用。");
    }
  }

  function remember() {
    const points = previous.current;
    points.clear();
    if (quiet()) return;
    for (const node of panel.current?.querySelectorAll<HTMLElement>(cells) ?? []) {
      points.set(node.dataset.slot!, node.getBoundingClientRect());
    }
  }

  function placeFloat(g: Gesture) {
    if (!floating.current) return;
    floating.current.style.width = g.width + "px";
    floating.current.style.height = g.height + "px";
    floating.current.style.transform = `translate3d(${g.x - g.anchorX}px,${g.y - g.anchorY}px,0)`;
  }

  // Animate only the moving slots. Tile artwork, edit feedback and entry
  // transitions live on separate children so they never overwrite a drag.
  useLayoutEffect(() => {
    activePage.current = page;
    const g = gesture.current;
    if (g?.active) placeFloat(g);
    const points = previous.current;
    if (!points.size && !focusAfter.current) return;
    for (const node of panel.current?.querySelectorAll<HTMLElement>(cells) ?? []) {
      const key = node.dataset.slot!;
      if (focusAfter.current === key) {
        node.querySelector<HTMLElement>(".launch-app")?.focus({ preventScroll: true });
      }
      const before = points.get(key);
      if (!before || key === dragging || quiet()) continue;
      node.getAnimations().forEach((a) => a.cancel());
      const after = node.getBoundingClientRect();
      const dx = before.left - after.left,
        dy = before.top - after.top;
      if (key === landing.current) {
        node.querySelector(".launch-icon")?.animate([{ transform: "translateY(-4px) scale(1.09)" }, {}], {
          duration: 220,
          easing: "cubic-bezier(.16,.8,.25,1)",
        });
      }
      if (Math.abs(dx) + Math.abs(dy) < 0.5) continue;
      node.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], {
        duration: 245,
        easing: "cubic-bezier(.18,.84,.23,1)",
      });
    }
    focusAfter.current = "";
    landing.current = "";
    points.clear();
  }, [order, dragging, page, editing, panel, prefs]);

  function arrange(next: string[]) {
    current.current = next;
    setOrder(next);
  }

  function end(cancel: boolean) {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    window.clearTimeout(g.delay);
    window.clearTimeout(g.edgeTimer);
    if (!g.active) return;
    const dialog = panel.current;
    if (dialog?.hasPointerCapture(g.pointer)) dialog.releasePointerCapture(g.pointer);
    if (cancel) {
      remember();
      arrange(g.before);
      go(g.from);
    } else if (!editing) {
      persist(current.current);
    }
    if (!quiet()) {
      const width =
        panel.current?.querySelector<HTMLElement>(cells)?.getBoundingClientRect().width ?? g.width;
      previous.current.set(g.id, { left: g.x - g.anchorX + (g.width - width) / 2, top: g.y - g.anchorY });
      landing.current = g.id;
    }
    if (editing) focusAfter.current = g.id;
    setDragging("");
  }

  function finish(save: boolean) {
    end(true);
    if (save) persist(current.current);
    else {
      remember();
      setPrefs(savedPrefs.current);
      arrange(saved.current);
    }
    setEditing(false);
  }

  function restore() {
    if (gesture.current?.active) return;
    remember();
    go(0);
    const ordered = [...defaultOrder, ...personal].filter((k) => visible.has(k));
    let position = 0;
    arrange(current.current.map((id) => (visible.has(id) ? ordered[position++] : id)));
    setPrefs(defaults);
  }

  function customize(patch: Partial<LayoutPreferences>) {
    if (gesture.current?.active) return;
    if (patch.align && patch.align !== prefs.align) remember();
    setPrefs({ ...prefs, ...patch });
  }

  function moveViaKeyboard(id: string, delta: number) {
    if (!enabled || gesture.current) return;
    const i = current.current.filter((k) => visible.has(k)).indexOf(id);
    if (i < 0) return;
    const to = Math.max(0, Math.min(total - 1, i + delta));
    const next = relocate(current.current, id, to, reading, visible);
    if (next === current.current) return;
    remember();
    focusAfter.current = id;
    go(Math.floor(to / layout.size));
    arrange(next);
    if (!editing) persist(next);
  }

  function moveTo(g: Gesture, to: number) {
    const next = relocate(current.current, g.id, to, reading, visible);
    if (current.current === next) return;
    remember();
    arrange(next);
  }

  function flip(g: Gesture, dir: number) {
    const n = activePage.current + dir;
    if (!g.active || n < 0 || n > last) return;
    activePage.current = n;
    previous.current.clear();
    go(n);
    arrange(
      relocate(
        current.current,
        g.id,
        dir > 0 ? n * layout.size : (n + 1) * layout.size - 1,
        reading,
        visible,
      ),
    );
  }

  function track(g: Gesture) {
    const box = panel.current?.querySelector(".launch-grid")?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return;
    placeFloat(g);
    const edge = g.x < 44 ? -1 : g.x > window.innerWidth - 44 ? 1 : 0;
    if (edge !== g.edge) {
      window.clearTimeout(g.edgeTimer);
      g.edge = edge;
      if (edge) g.edgeTimer = window.setTimeout(() => flip(g, edge), 460);
    }
    if (edge && last && activePage.current + edge >= 0 && activePage.current + edge <= last) return;
    const start = activePage.current * layout.size;
    const local = slotAt(
      (g.x - box.x) / box.width,
      (g.y - box.y) / box.height,
      Math.min(layout.size, total - start),
      layout,
      prefs.align,
    );
    if (local >= 0) moveTo(g, start + local);
  }

  function lift(g: Gesture) {
    const dialog = panel.current;
    if (!dialog?.open || gesture.current !== g) return;
    try {
      dialog.setPointerCapture(g.pointer);
    } catch {
      end(true);
      return;
    }
    window.clearTimeout(g.delay);
    // Hiding the picked-up button would otherwise drop keyboard focus on the
    // document body, outside the dialog's Escape handler.
    dialog.focus({ preventScroll: true });
    blockClick.current = true;
    g.active = true;
    setDragging(g.id);
  }

  function press(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (!enabled || event.button !== 0 || !event.isPrimary || gesture.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const g: Gesture = {
      id,
      pointer: event.pointerId,
      before: current.current,
      from: page,
      active: false,
      x: event.clientX,
      y: event.clientY,
      anchorX: event.clientX - rect.left,
      anchorY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
    gesture.current = g;
    g.delay = window.setTimeout(() => {
      if (gesture.current !== g) return;
      lift(g);
      if (g.active) setEditing(true);
    }, 380);
  }

  function motion(event: PointerEvent<HTMLDialogElement>) {
    const g = gesture.current;
    if (!g || event.pointerId !== g.pointer) return;
    if (!g.active) {
      if (Math.hypot(event.clientX - g.x, event.clientY - g.y) < 7) return;
      if (event.pointerType === "touch" && !editing) {
        end(true);
        return;
      }
      lift(g);
      if (!g.active) return;
    }
    g.x = event.clientX;
    g.y = event.clientY;
    track(g);
  }

  // A pending press is never allowed to outlive the dialog, a change of
  // project availability, or a cancelled OS gesture.
  useLayoutEffect(() => {
    end(true);
    if (!open || !enabled) {
      if (editing) {
        setPrefs(savedPrefs.current);
        arrange(saved.current);
        setEditing(false);
      }
    }
    if (!open) {
      blockClick.current = false;
      return;
    }
    const interrupt = () => {
      end(true);
    };
    window.addEventListener("blur", interrupt);
    window.addEventListener("resize", interrupt);
    return () => {
      window.removeEventListener("blur", interrupt);
      window.removeEventListener("resize", interrupt);
    };
  }, [open, enabled, reading]);
  useEffect(
    () => () => {
      window.clearTimeout(gesture.current?.delay);
      window.clearTimeout(gesture.current?.edgeTimer);
    },
    [],
  );

  return {
    order,
    prefs,
    customize,
    editing,
    dragging,
    floating,
    notice,
    press,
    restore,
    moveViaKeyboard,
    start: () => setEditing(true),
    done: () => finish(true),
    cancel: () => finish(false),
    interrupt: () => end(true),
    isDrag: () => blockClick.current,
    wheel: (dir: number) => {
      const g = gesture.current;
      if (g?.active) flip(g, dir);
    },
    events: {
      onPointerDownCapture: (e: PointerEvent<HTMLDialogElement>) => {
        if (e.isPrimary && !gesture.current?.active) {
          end(true);
          blockClick.current = false;
        }
      },
      onPointerMove: motion,
      onPointerUp: (e: PointerEvent<HTMLDialogElement>) => {
        const g = gesture.current;
        if (!g || g.pointer !== e.pointerId) return;
        if (
          g.active &&
          (e.clientX < 0 || e.clientY < 0 || e.clientX > innerWidth || e.clientY > innerHeight)
        ) {
          end(true);
          return;
        }
        if (g.active && onFolder && !editing) {
          const target = panel.current?.querySelector(".launch-folder-drop")?.getBoundingClientRect();
          if (
            target &&
            e.clientX >= target.left &&
            e.clientX <= target.right &&
            e.clientY >= target.top &&
            e.clientY <= target.bottom
          ) {
            end(true);
            onFolder(g.id);
            return;
          }
        }
        if (g.active && (e.clientX !== g.x || e.clientY !== g.y)) motion(e);
        end(false);
      },
      onPointerCancel: (e: PointerEvent<HTMLDialogElement>) => {
        if (gesture.current?.pointer === e.pointerId) end(true);
      },
      onLostPointerCapture: (e: PointerEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget && e.pointerId === gesture.current?.pointer) end(true);
      },
    },
  };
}
