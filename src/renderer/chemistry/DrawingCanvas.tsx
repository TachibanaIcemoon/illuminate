import { DrawingArtwork } from "./DrawingArtwork";
import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  addBond,
  addRing,
  kekuleOrders,
  nextEndpoint,
  valence,
} from "./editing";
import {
  atom,
  clone,
  uid,
  type ChemicalDrawing,
  type BondStereo,
  type DrawAnnotation,
} from "./types";

export interface DrawingSelection {
  atoms: string[];
  bonds: string[];
  annotations: string[];
}
export const emptySelection = (): DrawingSelection => ({
  atoms: [],
  bonds: [],
  annotations: [],
});
export interface DrawingCanvasHandle {
  fit(): void;
  configureView(options: { zoom?: number; center_x?: number; center_y?: number; fit?: boolean }): void;
  view(): { zoom: number; center_x: number; center_y: number };
  svg(): string | undefined;
  png(): Promise<Blob | null>;
}
export interface DrawingTool {
  mode: string;
  element: string;
  order: number;
  stereo: BondStereo;
  ring: number;
  aromatic: boolean;
  linked: boolean;
  fixedLengths: boolean;
  fixedAngles: boolean;
  annotationText: string;
  arrowStyle: DrawAnnotation["arrowStyle"];
}
interface Props {
  drawing: ChemicalDrawing;
  selection: DrawingSelection;
  settings: DrawingTool;
  showHydrogens: boolean;
  onSelect(selection: DrawingSelection): void;
  onEdit(doc: ChemicalDrawing): void;
  onErase(selection: DrawingSelection): void;
  onHover(hotspot: { atom?: string; bond?: string }): void;
  onError(message: string): void;
  ref?: Ref<DrawingCanvasHandle>;
}
export function DrawingCanvas(props: Props) {
  const host = useRef<SVGSVGElement>(null),
    [size, setSize] = useState({ w: 700, h: 550 }),
    [view, setView] = useState({ x: 0, y: 0, scale: 1.5 });
  const [preview, setPreview] = useState<ChemicalDrawing>(),
    [box, setBox] = useState<{ x: number; y: number; w: number; h: number }>();
  const gesture = useRef<
    | {
        p: { x: number; y: number };
        screen: { x: number; y: number };
        doc: ChemicalDrawing;
        selection: DrawingSelection;
        atom?: string;
        bond?: string;
        note?: string;
        mode: string;
        moved: boolean;
        view: typeof view;
      }
    | undefined
  >(undefined);
  const latest = useRef(props);
  latest.current = props;
  const fit = () => {
    const doc = latest.current.drawing,
      points = [
        ...doc.atoms,
        ...doc.annotations,
        ...doc.annotations
          .filter((a) => a.kind === "arrow")
          .map((a) => ({ x: a.endX, y: a.endY })),
      ];
    if (!points.length) {
      setView({ x: 0, y: 0, scale: 1.5 });
      return;
    }
    const xs = points.map((a) => a.x),
      ys = points.map((a) => a.y),
      x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys),
      r = host.current?.getBoundingClientRect();
    setView({
      x: (x0 + x1) / 2,
      y: (y0 + y1) / 2,
      scale: Math.max(
        0.2,
        Math.min(
          3,
          Math.min(
            (r?.width ?? 700) / (x1 - x0 + 120),
            (r?.height ?? 500) / (y1 - y0 + 120),
          ),
        ),
      ),
    });
  };
  useEffect(() => {
    if (!host.current) return;
    const resize = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setSize({ w: r.width || 700, h: r.height || 550 });
    });
    resize.observe(host.current);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    setPreview(undefined);
    setBox(undefined);
    gesture.current = undefined;
    fit();
  }, [props.drawing.id]);
  useImperativeHandle(
    props.ref,
    () => ({
      fit,
      configureView: (options) => {
        if (options.fit) fit();
        setView(current => ({
          x: options.center_x ?? current.x,
          y: options.center_y ?? current.y,
          scale: options.zoom ?? current.scale,
        }));
      },
      view: () => ({ zoom: view.scale, center_x: view.x, center_y: view.y }),
      svg: () => {
        const node = host.current?.cloneNode(true) as SVGSVGElement | undefined;
        if (!node) return;
        node.querySelectorAll("[data-decoration]").forEach((n) => n.remove());
        node.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        node.setAttribute("width", String(size.w));
        node.setAttribute("height", String(size.h));
        node.setAttribute("color", "#17202a");
        node.style.background = "white";
        return new XMLSerializer().serializeToString(node);
      },
      png: async () => {
        const node = host.current?.cloneNode(true) as SVGSVGElement | undefined;
        if (!node) return null;
        node.querySelectorAll("[data-decoration]").forEach((n) => n.remove());
        node.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        node.setAttribute("width", String(size.w * 2));
        node.setAttribute("height", String(size.h * 2));
        node.setAttribute("color", "#17202a");
        node.querySelectorAll("text").forEach((n) => {
          if (n.getAttribute("fill") === "var(--ink)")
            n.setAttribute("fill", "#17202a");
        });
        const url = URL.createObjectURL(
          new Blob([new XMLSerializer().serializeToString(node)], {
            type: "image/svg+xml",
          }),
        );
        try {
          const image = new Image();
          image.src = url;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = size.w * 2;
          canvas.height = size.h * 2;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0);
          return await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, "image/png"),
          );
        } finally {
          URL.revokeObjectURL(url);
        }
      },
    }),
    [size, view],
  );
  const doc = preview ?? props.drawing,
    aromatic = useMemo(() => kekuleOrders(doc), [doc]);
  const visible = doc.atoms.filter(
    (a) =>
      props.showHydrogens ||
      a.element !== "H" ||
      a.isotope ||
      a.charge ||
      doc.bonds.filter((b) => b.begin === a.id || b.end === a.id).length !==
        1 ||
      !doc.bonds.some(
        (b) =>
          ((b.begin === a.id &&
            doc.atoms.find((x) => x.id === b.end)?.element === "C") ||
            (b.end === a.id &&
              doc.atoms.find((x) => x.id === b.begin)?.element === "C")) &&
          b.order === 1 &&
          b.stereo === "plain",
      ),
  );
  const atomMap = new Map(doc.atoms.map((a) => [a.id, a])),
    visibleIDs = new Set(visible.map((a) => a.id));
  const point = (e: { clientX: number; clientY: number }) => {
    const r = host.current!.getBoundingClientRect();
    return {
      x: view.x + (e.clientX - r.left - r.width / 2) / view.scale,
      y: view.y + (e.clientY - r.top - r.height / 2) / view.scale,
    };
  };
  const hit = (p: { x: number; y: number }) => {
    const baseMap = new Map(props.drawing.atoms.map((a) => [a.id, a]));
    const a = props.drawing.atoms
      .filter((a) => visibleIDs.has(a.id))
      .map((a) => ({ a, d: Math.hypot(p.x - a.x, p.y - a.y) }))
      .filter(({ a, d }) => {
        const shortest = Math.min(
          40,
          ...props.drawing.bonds
            .filter((b) => b.begin === a.id || b.end === a.id)
            .map((b) => {
              const other = baseMap.get(b.begin === a.id ? b.end : b.begin)!;
              return Math.hypot(other.x - a.x, other.y - a.y) * view.scale;
            }),
        );
        return (
          d * view.scale <
          Math.min(a.element === "C" ? 10 : 13, Math.max(2, shortest * 0.26))
        );
      })
      .sort((a, b) => a.d - b.d)[0]?.a;
    if (a) return { atom: a.id };
    for (const b of props.drawing.bonds) {
      if (!visibleIDs.has(b.begin) || !visibleIDs.has(b.end)) continue;
      const a = baseMap.get(b.begin)!,
        c = baseMap.get(b.end)!,
        dx = c.x - a.x,
        dy = c.y - a.y,
        t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
      if (
        t > 0.12 &&
        t < 0.88 &&
        Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) * view.scale < 7
      )
        return { bond: b.id };
    }
    const note = props.drawing.annotations.find((a) =>
      a.kind === "arrow"
        ? Math.hypot(p.x - (a.x + a.endX) / 2, p.y - (a.y + a.endY) / 2) < 14
        : Math.abs(p.x - a.x) < Math.max(15, a.text.length * 4) &&
          Math.abs(p.y - a.y) < 15,
    );
    return note ? { note: note.id } : {};
  };
  const selectionFor = (h: {
    atom?: string;
    bond?: string;
    note?: string;
  }): DrawingSelection => ({
    atoms: h.atom ? [h.atom] : [],
    bonds: h.bond ? [h.bond] : [],
    annotations: h.note ? [h.note] : [],
  });
  const makePreview = (
    g: NonNullable<typeof gesture.current>,
    q: { x: number; y: number },
  ) => {
    const settings = props.settings,
      h = hit(q);
    if (g.mode === "bond") {
      const a = g.atom ? g.doc.atoms.find((a) => a.id === g.atom)! : g.p;
      if (!h.atom || h.atom === g.atom) {
        let angle = Math.atan2(q.y - a.y, q.x - a.x),
          length = Math.hypot(q.x - a.x, q.y - a.y);
        if (settings.fixedAngles)
          angle = (Math.round(angle / (Math.PI / 6)) * Math.PI) / 6;
        if (settings.fixedLengths) length = 36;
        q = {
          x: a.x + length * Math.cos(angle),
          y: a.y + length * Math.sin(angle),
        };
      }
      return addBond(
        g.doc,
        g.atom,
        h.atom === g.atom ? undefined : h.atom,
        a,
        q,
        settings.element,
        settings.order,
        settings.stereo,
      );
    }
    if (g.mode === "move") {
      const d = clone(g.doc),
        ids = new Set([
          ...g.selection.atoms,
          ...g.doc.bonds
            .filter((b) => g.selection.bonds.includes(b.id))
            .flatMap((b) => [b.begin, b.end]),
        ]),
        dx = q.x - g.p.x,
        dy = q.y - g.p.y;
      d.atoms.forEach((a) => {
        if (ids.has(a.id)) {
          a.x += dx;
          a.y += dy;
        }
      });
      d.annotations.forEach((a) => {
        if (g.selection.annotations.includes(a.id)) {
          a.x += dx;
          a.y += dy;
          a.endX += dx;
          a.endY += dy;
        }
      });
      return d;
    }
    if (g.mode === "arrow") {
      const d = clone(g.doc);
      d.annotations.push({
        id: "preview-arrow",
        kind: "arrow",
        text: "",
        x: g.p.x,
        y: g.p.y,
        endX: q.x,
        endY: q.y,
        arrowStyle: settings.arrowStyle,
      });
      return d;
    }
    return undefined;
  };
  const reset = () => {
    gesture.current = undefined;
    setPreview(undefined);
    setBox(undefined);
  };
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e),
      h = hit(p),
      settings = props.settings;
    let mode = settings.mode,
      selection = props.selection;
    if (e.button !== 0 || e.altKey || mode === "pan") mode = "pan";
    else if (mode === "select") {
      const clicked = selectionFor(h),
        isSelected =
          clicked.atoms.some((id) => selection.atoms.includes(id)) ||
          clicked.bonds.some((id) => selection.bonds.includes(id)) ||
          clicked.annotations.some((id) => selection.annotations.includes(id));
      if (h.atom || h.bond || h.note) {
        if (e.shiftKey || e.ctrlKey)
          selection = {
            atoms: [...new Set([...selection.atoms, ...clicked.atoms])],
            bonds: [...new Set([...selection.bonds, ...clicked.bonds])],
            annotations: [
              ...new Set([...selection.annotations, ...clicked.annotations]),
            ],
          };
        else if (!isSelected) selection = clicked;
        props.onSelect(selection);
        mode = "move";
      } else {
        mode = "box";
        if (!e.shiftKey && !e.ctrlKey) {
          selection = emptySelection();
          props.onSelect(selection);
        }
      }
    }
    gesture.current = {
      p,
      screen: { x: e.clientX, y: e.clientY },
      doc: props.drawing,
      selection,
      ...h,
      mode,
      moved: false,
      view,
    };
  };
  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g) return;
    const q = point(e),
      settings = props.settings;
    try {
      if (g.mode === "pan") return;
      if (g.mode === "box") {
        const x0 = Math.min(g.p.x, q.x),
          x1 = Math.max(g.p.x, q.x),
          y0 = Math.min(g.p.y, q.y),
          y1 = Math.max(g.p.y, q.y),
          inside = (a: { x: number; y: number }) =>
            a.x >= x0 && a.x <= x1 && a.y >= y0 && a.y <= y1;
        const ids = props.drawing.atoms.filter(inside).map((a) => a.id);
        props.onSelect({
          atoms: [...new Set([...g.selection.atoms, ...ids])],
          bonds: [
            ...new Set([
              ...g.selection.bonds,
              ...props.drawing.bonds
                .filter((b) => ids.includes(b.begin) && ids.includes(b.end))
                .map((b) => b.id),
            ]),
          ],
          annotations: [
            ...new Set([
              ...g.selection.annotations,
              ...props.drawing.annotations.filter(inside).map((a) => a.id),
            ]),
          ],
        });
        return;
      }
      if (g.mode === "move") {
        if (g.moved) {
          const d = makePreview(g, q);
          if (d) props.onEdit(d);
        }
        return;
      }
      if (g.mode === "erase") {
        props.onErase(selectionFor(g));
        return;
      }
      if (g.mode === "atom") {
        const d = clone(g.doc),
          a = d.atoms.find((a) => a.id === g.atom);
        if (a) {
          a.element = settings.element;
          a.isotope = undefined;
        } else d.atoms.push(atom(q.x, q.y, settings.element));
        props.onEdit(d);
        return;
      }
      if (g.mode === "ring") {
        props.onEdit(
          addRing(
            g.doc,
            settings.ring,
            settings.aromatic,
            g.p.x,
            g.p.y,
            g.atom,
            g.bond,
            settings.linked,
            g.moved ? Math.atan2(q.y - g.p.y, q.x - g.p.x) : undefined,
          ),
        );
        return;
      }
      if (g.mode === "text" || g.mode === "plus") {
        const d = clone(g.doc);
        d.annotations.push({
          id: uid(),
          kind: g.mode,
          text: settings.annotationText || "文本",
          x: q.x,
          y: q.y,
          endX: 0,
          endY: 0,
          arrowStyle: "full",
        });
        props.onEdit(d);
        return;
      }
      if (g.mode === "bond" && g.bond && !g.moved) {
        const d = clone(g.doc),
          b = d.bonds.find((b) => b.id === g.bond)!;
        b.order = settings.order;
        b.stereo = settings.stereo;
        props.onEdit(d);
        return;
      }
      if (g.mode === "bond" && !g.moved) {
        const target = g.atom
          ? nextEndpoint(g.doc, g.atom)
          : {
              x: g.p.x + 36 * Math.cos(-Math.PI / 6),
              y: g.p.y + 36 * Math.sin(-Math.PI / 6),
            };
        props.onEdit(
          addBond(
            g.doc,
            g.atom,
            undefined,
            g.p,
            target,
            settings.element,
            settings.order,
            settings.stereo,
          ),
        );
        return;
      }
      const d = makePreview(g, q);
      if (d) {
        d.annotations.forEach((a) => {
          if (a.id === "preview-arrow") a.id = uid();
        });
        props.onEdit(d);
      }
    } catch (e) {
      props.onError(String(e));
    } finally {
      reset();
    }
  };
  return (
    <svg
      ref={host}
      className="structure-canvas"
      tabIndex={0}
      role="application"
      aria-label="二维化学结构绘图画布"
      viewBox={`${view.x - size.w / view.scale / 2} ${view.y - size.h / view.scale / 2} ${size.w / view.scale} ${size.h / view.scale}`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerCancel={reset}
      onKeyDown={(e) => {
        if (e.key === "Escape") reset();
      }}
      onWheel={(e) => {
        setView((v) => ({
          ...v,
          scale: Math.max(
            0.15,
            Math.min(8, v.scale * Math.exp(-e.deltaY * 0.001)),
          ),
        }));
      }}
      onPointerMove={(e) => {
        const p = point(e),
          g = gesture.current;
        if (!g) {
          const h = hit(p);
          props.onHover({ atom: h.atom, bond: h.bond });
          return;
        }
        if (Math.hypot(e.clientX - g.screen.x, e.clientY - g.screen.y) > 3)
          g.moved = true;
        if (g.mode === "pan") {
          setView({
            ...g.view,
            x: g.view.x - (e.clientX - g.screen.x) / g.view.scale,
            y: g.view.y - (e.clientY - g.screen.y) / g.view.scale,
          });
          return;
        }
        if (g.mode === "box") {
          setBox({
            x: Math.min(g.p.x, p.x),
            y: Math.min(g.p.y, p.y),
            w: Math.abs(p.x - g.p.x),
            h: Math.abs(p.y - g.p.y),
          });
          return;
        }
        try {
          setPreview(makePreview(g, p));
        } catch {
          setPreview(undefined);
        }
      }}
    >
      <DrawingArtwork
        doc={doc}
        selection={props.selection}
        showHydrogens={props.showHydrogens}
      />
      {box && (
        <rect
          data-decoration="selection"
          x={box.x}
          y={box.y}
          width={box.w}
          height={box.h}
          fill="#4c98df"
          fillOpacity=".08"
          stroke="#4c98df"
          strokeWidth={1 / view.scale}
          strokeDasharray="3 3"
        />
      )}
    </svg>
  );
}
