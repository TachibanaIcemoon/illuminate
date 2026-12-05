import { addBond, addRing, nextEndpoint, valence } from "./editing";
import { atom, clone, type ChemicalDrawing } from "./types";
import type { DrawingSelection } from "./DrawingCanvas";
export interface Hotspot {
  atom?: string;
  bond?: string;
}
export function navigateHotspot(
  doc: ChemicalDrawing,
  hotspot: Hotspot,
  dx: number,
  dy: number,
): Hotspot {
  const point = (h: Hotspot) => {
    if (h.atom) return doc.atoms.find((a) => a.id === h.atom);
    const b = doc.bonds.find((b) => b.id === h.bond);
    if (!b) return;
    const a = doc.atoms.find((a) => a.id === b.begin)!,
      c = doc.atoms.find((a) => a.id === b.end)!;
    return { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
  };
  let origin = point(hotspot);
  if (!origin) {
    const a = [...doc.atoms].sort(
      (a, b) =>
        Number(a.element === "C") - Number(b.element === "C") ||
        a.x - b.x ||
        a.y - b.y,
    )[0];
    if (!a) return {};
    hotspot = { atom: a.id };
    origin = a;
  }
  const adjacent: Hotspot[] = hotspot.atom
    ? doc.bonds
        .filter((b) => b.begin === hotspot.atom || b.end === hotspot.atom)
        .map((b) => ({ bond: b.id }))
    : (() => {
        const b = doc.bonds.find((b) => b.id === hotspot.bond);
        return b ? [{ atom: b.begin }, { atom: b.end }] : [];
      })();
  const nearest = (pool: Hotspot[]) =>
    pool
      .map((h) => ({ h, p: point(h)! }))
      .filter(
        ({ p }) => p && (p.x - origin!.x) * dx + (p.y - origin!.y) * dy > 0.01,
      )
      .map(({ h, p }) => {
        const x = p.x - origin!.x,
          y = p.y - origin!.y,
          d = Math.hypot(x, y);
        return { h, score: (x * dx + y * dy) / d - d * 0.00001 };
      })
      .sort((a, b) => b.score - a.score)[0]?.h;
  return (
    nearest(adjacent) ??
    nearest([
      ...doc.atoms.map((a) => ({ atom: a.id })),
      ...doc.bonds.map((b) => ({ bond: b.id })),
    ]) ??
    hotspot
  );
}
export function drawingHotkey(
  doc: ChemicalDrawing,
  selection: DrawingSelection,
  key: string,
  hotspot: Hotspot,
): { doc: ChemicalDrawing; hotspot: Hotspot } | undefined {
  const aID =
      hotspot.atom ??
      (selection.atoms.length === 1 ? selection.atoms[0] : undefined),
    bID =
      hotspot.bond ??
      (!aID && selection.bonds.length === 1 ? selection.bonds[0] : undefined);
  let result = clone(doc),
    last = aID;
  if (bID || (!aID && selection.bonds.length > 1)) {
    const bonds = bID ? [bID] : selection.bonds,
      order = ({ "1": 1, "2": 2, "3": 3 } as Record<string, number>)[key],
      stereo = ({ w: "wedge", h: "hash", W: "hash", y: "wavy" } as const)[
        key as "w" | "h" | "W" | "y"
      ];
    if (order || stereo) {
      result.bonds.forEach((b) => {
        if (bonds.includes(b.id)) {
          b.order = order ?? 1;
          b.stereo = stereo ?? "plain";
        }
      });
      return { doc: result, hotspot: bID ? { bond: bID } : {} };
    }
    if (bID && (key === "a" || /^[4-8]$/.test(key)))
      return {
        doc: addRing(
          doc,
          key === "a" ? 6 : Number(key),
          key === "a",
          0,
          0,
          undefined,
          bID,
        ),
        hotspot: { bond: bID },
      };
    return;
  }
  const labels: Record<string, string> = {
    c: "C",
    C: "Cl",
    h: "H",
    d: "D",
    n: "N",
    w: "N",
    o: "O",
    q: "O",
    s: "S",
    S: "Si",
    p: "P",
    f: "F",
    l: "Cl",
    L: "Li",
    b: "Br",
    B: "B",
    i: "I",
    x: "X",
  };
  const rings: Record<string, number> = {
    "3": 6,
    a: 6,
    "6": 6,
    "7": 5,
    v: 3,
    u: 4,
  };
  if (
    !/^\d$/.test(key) &&
    !(aID && (labels[key] || rings[key] || ["+", "-", "z"].includes(key)))
  )
    return;
  if (!last) {
    const a = atom(0, 0);
    result.atoms.push(a);
    last = a.id;
  }
  const anchor = last;
  const append = (
    from = anchor,
    element = "C",
    order = 1,
    stereo: "plain" | "wedge" | "hash" = "plain",
  ) => {
    const q = nextEndpoint(result, from),
      a = result.atoms.find((a) => a.id === from)!;
    result = addBond(result, from, undefined, a, q, element, order, stereo);
    return result.atoms.at(-1)!.id;
  };
  if (labels[key]) {
    const a = result.atoms.find((a) => a.id === anchor)!;
    a.element = labels[key] === "D" ? "H" : labels[key];
    a.isotope = labels[key] === "D" ? 2 : undefined;
  } else if (key === "+" || key === "-")
    result.atoms.find((a) => a.id === anchor)!.charge += key === "+" ? 1 : -1;
  else if (rings[key]) {
    const aromatic = key === "3" || key === "a";
    result = addRing(
      result,
      rings[key],
      aromatic,
      0,
      0,
      anchor,
      undefined,
      valence(result, anchor) + (aromatic ? 3 : 2) > 4,
    );
    last = result.atoms.at(-1)!.id;
  } else if (key === "0" || key === "1") last = append();
  else if (key === "2") {
    const root = valence(result, anchor) > 2 ? append() : anchor;
    append(root, "O", 2);
    last = valence(doc, anchor) <= 1 || root !== anchor ? append(root) : root;
  } else if (key === "4" || key === "5") {
    const aromatic = result.bonds.some(
      (b) => (b.begin === anchor || b.end === anchor) && b.order === 4,
    );
    last = append(
      aromatic ? append() : anchor,
      "C",
      1,
      key === "4" ? "wedge" : "hash",
    );
  } else if (key === "8")
    last = append(valence(result, anchor) > 2 ? append() : anchor, "C", 2);
  else if (key === "9") {
    const root = valence(result, anchor) > 2 ? append() : anchor;
    append(root);
    last = append(root);
  } else if (key === "z") last = append(anchor, "C", 3);
  else return;
  return { doc: result, hotspot: { atom: last } };
}
