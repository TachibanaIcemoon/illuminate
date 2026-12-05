import {
  atom,
  bond,
  clone,
  uid,
  validateDrawing,
  type ChemicalDrawing,
  type DrawAtom,
  type BondStereo,
} from "./types";
export const BOND_LENGTH = 36;
export function valence(doc: ChemicalDrawing, id: string) {
  const edges = doc.bonds.filter((b) => b.begin === id || b.end === id),
    aromatic = edges.filter((b) => b.order === 4).length;
  const regular = edges
      .filter((b) => b.order !== 4)
      .reduce((s, b) => s + b.order, 0),
    a = doc.atoms.find((a) => a.id === id);
  return (
    regular +
    (aromatic >= 2
      ? aromatic +
        (a?.element === "N" && !a.charge && edges.length === 3 ? 0 : 1)
      : aromatic * 1.5)
  );
}
export function limit(a: DrawAtom): number | undefined {
  if (["H", "D", "F", "Cl", "Br", "I", "At", "Ts", "X"].includes(a.element))
    return 1;
  return (
    {
      C: a.charge ? 3 : 4,
      B: a.charge < 0 ? 4 : 3,
      N: a.charge > 0 ? 4 : 3,
      O: a.charge > 0 ? 3 : a.charge < 0 ? 1 : 2,
      Si: 4,
      P: 5,
      S: 6,
    } as Record<string, number>
  )[a.element];
}
export function checkEdit(doc: ChemicalDrawing, old: ChemicalDrawing) {
  for (const a of doc.atoms) {
    const cap = limit(a);
    if (cap === undefined) continue;
    const excess = valence(doc, a.id) - cap,
      before = old.atoms.find((x) => x.id === a.id);
    if (
      excess >
      Math.max(
        0,
        before ? valence(old, a.id) - (limit(before) ?? Infinity) : 0,
      ) +
        0.01
    )
      throw Error(
        `${a.element} 已达到允许键价。请删除多余的键或选择其他原子。`,
      );
  }
  for (const a of doc.atoms.filter(
    (a) => !old.atoms.some((x) => x.id === a.id),
  ))
    if (
      doc.atoms.some(
        (b) => b.id !== a.id && Math.hypot(a.x - b.x, a.y - b.y) < 2,
      )
    )
      throw Error("新原子与已有原子重叠，请换一个方向。");
  const chemistry = (d: ChemicalDrawing) =>
    JSON.stringify({
      atoms: d.atoms.map(
        ({ x: _x, y: _y, position: _p, groupID: _g, ...a }) => a,
      ),
      bonds: d.bonds,
    });
  if (chemistry(doc) !== chemistry(old)) {
    doc.atoms.forEach((a) => {
      delete a.position;
    });
    delete doc.conformer;
  }
  return validateDrawing(doc);
}
export function nextEndpoint(doc: ChemicalDrawing, id: string) {
  const a = doc.atoms.find((a) => a.id === id);
  if (!a) throw Error("原子不存在。");
  const neighbors = doc.bonds
    .filter((b) => b.begin === id || b.end === id)
    .map(
      (b) =>
        doc.atoms.find((x) => x.id === (b.begin === id ? b.end : b.begin))!,
    );
  let best = {
      x: a.x + 36 * Math.cos(-Math.PI / 6),
      y: a.y + 36 * Math.sin(-Math.PI / 6),
    },
    score = -Infinity;
  for (let i = 0; i < 12; i++) {
    const angle = -Math.PI / 6 + (i * Math.PI) / 6,
      x = a.x + 36 * Math.cos(angle),
      y = a.y + 36 * Math.sin(angle);
    const near = Math.min(
      500,
      ...doc.atoms
        .filter((b) => b.id !== id)
        .map((b) => Math.hypot(x - b.x, y - b.y)),
    );
    const angular = neighbors.length
      ? Math.min(
          ...neighbors.map((n) =>
            Math.abs(
              Math.atan2(
                Math.sin(angle - Math.atan2(n.y - a.y, n.x - a.x)),
                Math.cos(angle - Math.atan2(n.y - a.y, n.x - a.x)),
              ),
            ),
          ),
        )
      : Math.PI;
    const s = Math.min(near, 36) * 3 + angular * 10 - i * 0.001;
    if (s > score) {
      score = s;
      best = { x, y };
    }
  }
  return best;
}
export function addBond(
  input: ChemicalDrawing,
  start: string | undefined,
  end: string | undefined,
  p: { x: number; y: number },
  q: { x: number; y: number },
  element: string,
  order: number,
  stereo: BondStereo,
) {
  const doc = clone(input);
  let a = start,
    b = end;
  if (!a) {
    const v = atom(p.x, p.y);
    doc.atoms.push(v);
    a = v.id;
  }
  if (!b) {
    const v = atom(q.x, q.y, element);
    doc.atoms.push(v);
    b = v.id;
  }
  if (a === b) throw Error("化学键两端不能是同一原子。");
  const edge = doc.bonds.find(
    (bond) =>
      [bond.begin, bond.end].includes(a!) &&
      [bond.begin, bond.end].includes(b!),
  );
  if (edge) {
    edge.order = order;
    edge.stereo = stereo;
    if (stereo !== "plain") {
      edge.begin = a;
      edge.end = b;
    }
  } else doc.bonds.push(bond(a, b, order, stereo));
  makeRoom(doc, a);
  makeRoom(doc, b);
  return checkEdit(doc, input);
}
function makeRoom(doc: ChemicalDrawing, id: string) {
  const a = doc.atoms.find((a) => a.id === id),
    cap = a && limit(a);
  if (!a || cap === undefined) return;
  let excess = valence(doc, id) - cap;
  if (excess < 0.01) return;
  const replaceable = doc.atoms.filter(
    (h) =>
      h.element === "H" &&
      !h.isotope &&
      !h.charge &&
      !h.radical &&
      a.element === "C" &&
      doc.bonds.filter((b) => b.begin === h.id || b.end === h.id).length ===
        1 &&
      doc.bonds.some(
        (b) =>
          b.order === 1 &&
          ((b.begin === id && b.end === h.id) ||
            (b.end === id && b.begin === h.id)),
      ),
  );
  for (const h of replaceable) {
    if (excess < 0.01) break;
    doc.atoms = doc.atoms.filter((a) => a.id !== h.id);
    doc.bonds = doc.bonds.filter((b) => b.begin !== h.id && b.end !== h.id);
    if (doc.reaction)
      for (const key of [
        "reactantAtomIDs",
        "productAtomIDs",
        "agentAtomIDs",
      ] as const)
        doc.reaction[key] = doc.reaction[key].filter((id) => id !== h.id);
    excess--;
  }
}
export function connected(doc: ChemicalDrawing, seed: string) {
  const seen = new Set([seed]),
    queue = [seed];
  while (queue.length) {
    const id = queue.pop()!;
    for (const b of doc.bonds.filter((b) => b.begin === id || b.end === id)) {
      const next = b.begin === id ? b.end : b.begin;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}
/** Native ring planner translated from ChemicalEditing: shared edge/atom or linked ring, collision scoring, fused vertex reuse. */
export function addRing(
  input: ChemicalDrawing,
  count: number,
  aromatic: boolean,
  x: number,
  y: number,
  attach?: string,
  bondID?: string,
  linked = false,
  direction?: number,
) {
  if (count < 3 || count > 8 || (aromatic && count !== 6))
    throw Error("请选择3–8元环；芳香模板为六元环。");
  const anchor = input.atoms.find((a) => a.id === attach),
    edge = input.bonds.find((b) => b.id === bondID),
    radius = BOND_LENGTH / (2 * Math.sin(Math.PI / count));
  let best: ChemicalDrawing | undefined,
    costBest = Infinity,
    failure: unknown;
  const orientations = edge
    ? direction === undefined
      ? [1, -1]
      : (() => {
          const a = input.atoms.find((a) => a.id === edge.begin)!,
            b = input.atoms.find((a) => a.id === edge.end)!;
          return [
            (b.x - a.x) * Math.sin(direction) -
              (b.y - a.y) * Math.cos(direction) >=
            0
              ? 1
              : -1,
          ];
        })()
    : direction === undefined
      ? Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12)
      : [direction];
  for (const orientation of orientations)
    try {
      const doc = clone(input),
        ids: string[] = [];
      let points: Array<{ x: number; y: number }> = [];
      if (edge) {
        const a = doc.atoms.find((a) => a.id === edge.begin)!,
          b = doc.atoms.find((a) => a.id === edge.end)!,
          len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 2) throw Error("该键坐标重叠，请先整理。");
        const rad = len / (2 * Math.sin(Math.PI / count)),
          h = len / (2 * Math.tan(Math.PI / count)),
          cx = (a.x + b.x) / 2 - ((b.y - a.y) / len) * h * orientation,
          cy = (a.y + b.y) / 2 + ((b.x - a.x) / len) * h * orientation;
        const first = Math.atan2(a.y - cy, a.x - cx);
        ids.push(a.id, b.id);
        points = [a, b];
        for (let i = 2; i < count; i++)
          points.push({
            x:
              cx +
              rad * Math.cos(first + (i * orientation * 2 * Math.PI) / count),
            y:
              cy +
              rad * Math.sin(first + (i * orientation * 2 * Math.PI) / count),
          });
      } else {
        const first = anchor
          ? {
              x: anchor.x + (linked ? BOND_LENGTH * Math.cos(orientation) : 0),
              y: anchor.y + (linked ? BOND_LENGTH * Math.sin(orientation) : 0),
            }
          : {
              x: x - radius * Math.cos(orientation),
              y: y - radius * Math.sin(orientation),
            };
        if (anchor && !linked) ids.push(anchor.id);
        const cx = first.x + radius * Math.cos(orientation),
          cy = first.y + radius * Math.sin(orientation);
        points = Array.from({ length: count }, (_, i) => ({
          x:
            cx +
            radius *
              Math.cos(orientation + Math.PI + (i * 2 * Math.PI) / count),
          y:
            cy +
            radius *
              Math.sin(orientation + Math.PI + (i * 2 * Math.PI) / count),
        }));
      }
      for (let i = ids.length; i < count; i++) {
        const point = points[i],
          nearby = edge
            ? input.atoms.find(
                (a) =>
                  a.element !== "H" &&
                  Math.hypot(a.x - point.x, a.y - point.y) < 5.76,
              )
            : undefined;
        if (nearby) ids.push(nearby.id);
        else {
          const a = atom(point.x, point.y);
          doc.atoms.push(a);
          ids.push(a.id);
        }
      }
      if (new Set(ids).size !== count) throw Error("环的顶点过近。");
      if (anchor && linked) doc.bonds.push(bond(anchor.id, ids[0]));
      // An imported alternating hexagon sharing this edge is promoted as a complete aromatic ring.
      if (aromatic) {
        for (const cycle of cycles(
          doc,
          (b) => b.order === 1 || b.order === 2,
          6,
        ))
          if (cycle.length === 6 && cycle.some((id) => ids.includes(id))) {
            const edges = cycle.map(
              (a, i) =>
                doc.bonds.find(
                  (b) =>
                    (b.begin === a && b.end === cycle[(i + 1) % 6]) ||
                    (b.end === a && b.begin === cycle[(i + 1) % 6]),
                )!,
            );
            if (edges.every((b, i) => b.order !== edges[(i + 1) % 6].order))
              edges.forEach((b) => {
                b.order = 4;
              });
          }
      }
      let added = 0;
      for (let i = 0; i < count; i++) {
        const a = ids[i],
          b = ids[(i + 1) % count],
          old = doc.bonds.find(
            (e) =>
              (e.begin === a && e.end === b) || (e.begin === b && e.end === a),
          );
        if (old) {
          if (aromatic) {
            if (old.order === 3 || old.stereo !== "plain")
              throw Error("芳香并环不能覆盖三键或立体键。");
            old.order = 4;
          }
        } else {
          doc.bonds.push(bond(a, b, aromatic ? 4 : 1));
          added++;
        }
      }
      if (!added) throw Error("这一侧已有环，请选择外侧键。");
      ids.forEach((id) => makeRoom(doc, id));
      if (anchor) makeRoom(doc, anchor.id);
      checkEdit(doc, input);
      let cost = 0;
      for (const a of doc.atoms.filter(
        (a) => !input.atoms.some((b) => a.id === b.id),
      ))
        for (const b of input.atoms) {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          cost += (d < 27 ? (27 - d) ** 2 * 10 : 0) + 25 / Math.max(4, d);
        }
      if (cost < costBest) {
        best = doc;
        costBest = cost;
      }
    } catch (e) {
      failure = e;
    }
  if (!best) throw failure ?? Error("此处无法接环。");
  return checkEdit(best, input);
}
export function cycles(
  doc: ChemicalDrawing,
  accepts = (b: ChemicalDrawing["bonds"][number]) => b.order === 4,
  max = 8,
) {
  const edges = doc.bonds.filter(accepts),
    found: string[][] = [],
    seen = new Set<string>();
  for (const a of doc.atoms) {
    const walk = (id: string, path: string[]) => {
      if (found.length >= 200) return;
      for (const b of edges.filter((b) => b.begin === id || b.end === id)) {
        const next = b.begin === id ? b.end : b.begin;
        if (next === a.id && path.length >= 3) {
          const key = [...path].sort().join("|");
          if (!seen.has(key)) {
            seen.add(key);
            found.push(path);
          }
        } else if (path.length < max && !path.includes(next))
          walk(next, [...path, next]);
      }
    };
    walk(a.id, [a.id]);
  }
  return found;
}
/** Edmonds blossom matching from ChemicalAromaticMatching.swift, including odd/fused cycles. */
export function maximumMatching(neighbors: number[][]) {
  const n = neighbors.length,
    paired = Array<number>(n).fill(-1);
  let parent = [...paired],
    base = Array.from({ length: n }, (_, i) => i),
    reached = Array<boolean>(n).fill(false),
    blossom = [...reached];
  const common = (a: number, b: number) => {
    const seen = new Set<number>();
    while (true) {
      a = base[a];
      seen.add(a);
      if (paired[a] === -1) break;
      a = parent[paired[a]];
    }
    while (true) {
      b = base[b];
      if (seen.has(b)) return b;
      b = parent[paired[b]];
    }
  };
  const mark = (v: number, root: number, child: number) => {
    while (base[v] !== root) {
      blossom[base[v]] = blossom[base[paired[v]]] = true;
      parent[v] = child;
      child = paired[v];
      v = parent[paired[v]];
    }
  };
  const augment = (root: number) => {
    parent = Array(n).fill(-1);
    base = Array.from({ length: n }, (_, i) => i);
    reached = Array(n).fill(false);
    const queue = [root];
    reached[root] = true;
    for (let offset = 0; offset < queue.length; offset++) {
      const v = queue[offset];
      for (const u of neighbors[v]) {
        if (base[v] === base[u] || paired[v] === u) continue;
        if (u === root || (paired[u] !== -1 && parent[paired[u]] !== -1)) {
          const r = common(v, u);
          blossom = Array(n).fill(false);
          mark(v, r, u);
          mark(u, r, v);
          for (let i = 0; i < n; i++)
            if (blossom[base[i]]) {
              base[i] = r;
              if (!reached[i]) {
                reached[i] = true;
                queue.push(i);
              }
            }
        } else if (parent[u] === -1) {
          parent[u] = v;
          if (paired[u] === -1) return u;
          const next = paired[u];
          reached[next] = true;
          queue.push(next);
        }
      }
    }
    return -1;
  };
  for (let root = 0; root < n; root++)
    if (paired[root] === -1) {
      let next = augment(root);
      while (next !== -1) {
        const previous = parent[next],
          following = previous === -1 ? -1 : paired[previous];
        paired[next] = previous;
        if (previous !== -1) paired[previous] = next;
        next = following;
      }
    }
  return paired;
}
export function kekuleOrders(doc: ChemicalDrawing) {
  const aromatic = doc.bonds.filter((b) => b.order === 4),
    ringSets = cycles(doc).map((c) => new Set(c));
  const eligible = doc.atoms.filter(
    (a) =>
      !["O", "S", "Se", "Te"].includes(a.element) &&
      aromatic.some((b) => b.begin === a.id || b.end === a.id) &&
      (limit(a) ?? 4) -
        doc.bonds
          .filter((b) => b.begin === a.id || b.end === a.id)
          .reduce((s, b) => s + (b.order === 4 ? 1 : b.order), 0) >=
        1,
  );
  const index = new Map(eligible.map((a, i) => [a.id, i])),
    neighbors = eligible.map(() => [] as number[]);
  for (const b of aromatic) {
    const a = index.get(b.begin),
      c = index.get(b.end);
    if (
      a !== undefined &&
      c !== undefined &&
      ringSets.some((s) => s.has(b.begin) && s.has(b.end))
    ) {
      neighbors[a].push(c);
      neighbors[c].push(a);
    }
  }
  const pairs = maximumMatching(neighbors);
  return new Map(
    aromatic.map((b) => {
      const a = index.get(b.begin),
        c = index.get(b.end);
      return [
        b.id,
        a !== undefined && c !== undefined && pairs[a] === c ? 2 : 1,
      ];
    }),
  );
}
export function removeObjects(
  doc: ChemicalDrawing,
  atoms: Set<string>,
  bonds: Set<string>,
  annotations: Set<string>,
) {
  doc.atoms = doc.atoms.filter((a) => !atoms.has(a.id));
  doc.bonds = doc.bonds.filter(
    (b) => !bonds.has(b.id) && !atoms.has(b.begin) && !atoms.has(b.end),
  );
  doc.annotations = doc.annotations.filter((a) => !annotations.has(a.id));
  if (doc.reaction) {
    for (const key of [
      "reactantAtomIDs",
      "productAtomIDs",
      "agentAtomIDs",
    ] as const)
      doc.reaction[key] = doc.reaction[key].filter((id) => !atoms.has(id));
    if (annotations.has(doc.reaction.arrowID ?? ""))
      delete doc.reaction.arrowID;
  }
  return doc;
}
export function pasteFragment(
  input: ChemicalDrawing,
  fragment: ChemicalDrawing,
  dx = 36,
  dy = 36,
) {
  const doc = clone(input),
    mapping = new Map(fragment.atoms.map((a) => [a.id, uid()])),
    groups = new Map<string, string>();
  delete doc.conformer;
  const group = (g?: string) => {
    if (!g) return undefined;
    if (!groups.has(g)) groups.set(g, uid());
    return groups.get(g);
  };
  const atoms = fragment.atoms.map((a) => ({
    ...a,
    id: mapping.get(a.id)!,
    groupID: group(a.groupID),
    x: a.x + dx,
    y: a.y + dy,
    position: undefined,
  }));
  doc.atoms.push(...atoms);
  doc.bonds.push(
    ...fragment.bonds
      .filter((b) => mapping.has(b.begin) && mapping.has(b.end))
      .map((b) => ({
        ...b,
        id: uid(),
        begin: mapping.get(b.begin)!,
        end: mapping.get(b.end)!,
      })),
  );
  doc.annotations.push(
    ...fragment.annotations.map((a) => ({
      ...a,
      id: uid(),
      groupID: group(a.groupID),
      x: a.x + dx,
      y: a.y + dy,
      endX: a.endX + dx,
      endY: a.endY + dy,
    })),
  );
  return { doc: validateDrawing(doc), ids: atoms.map((a) => a.id) };
}
export function arrangeReaction(input: ChemicalDrawing) {
  const doc = clone(input),
    r = doc.reaction;
  if (!r) throw Error("请先标记反应物、产物和试剂。");
  const roleGroups = (ids: string[]) => {
    const remaining = new Set(ids),
      groups: string[][] = [];
    while (remaining.size) {
      const group = [
        ...connected(doc, remaining.values().next().value!),
      ].filter((id) => remaining.has(id));
      groups.push(group);
      group.forEach((id) => remaining.delete(id));
    }
    return groups;
  };
  const arrange = (ids: string[], side: "left" | "right" | "above") => {
    const groups = roleGroups(ids),
      widths = groups.map((ids) => {
        const a = doc.atoms.filter((a) => ids.includes(a.id));
        return (
          Math.max(...a.map((a) => a.x)) - Math.min(...a.map((a) => a.x)) + 30
        );
      });
    const total =
      widths.reduce((s, v) => s + v, 0) + Math.max(0, groups.length - 1) * 40;
    let cursor =
      side === "left" ? -85 - total : side === "right" ? 85 : -total / 2;
    groups.forEach((ids, i) => {
      const atoms = doc.atoms.filter((a) => ids.includes(a.id)),
        minX = Math.min(...atoms.map((a) => a.x)),
        minY = Math.min(...atoms.map((a) => a.y)),
        maxY = Math.max(...atoms.map((a) => a.y));
      const dx = cursor + 15 - minX,
        dy = (side === "above" ? -70 : 0) - (minY + maxY) / 2;
      atoms.forEach((a) => {
        a.x += dx;
        a.y += dy;
      });
      if (i < groups.length - 1 && side !== "above")
        doc.annotations.push({
          id: uid(),
          kind: "plus",
          text: "",
          x: cursor + widths[i] + 20,
          y: 0,
          endX: 0,
          endY: 0,
          arrowStyle: "full",
        });
      cursor += widths[i] + 40;
    });
  };
  doc.annotations = doc.annotations.filter((a) => a.kind !== "plus");
  arrange(r.reactantAtomIDs, "left");
  arrange(r.productAtomIDs, "right");
  arrange(r.agentAtomIDs, "above");
  let arrow = doc.annotations.find(
    (a) => a.id === r.arrowID && a.kind === "arrow",
  );
  if (!arrow) {
    arrow = {
      id: uid(),
      kind: "arrow",
      text: "",
      x: -50,
      y: 0,
      endX: 50,
      endY: 0,
      arrowStyle: "full",
    };
    doc.annotations.push(arrow);
    r.arrowID = arrow.id;
  } else {
    arrow.x = -50;
    arrow.y = 0;
    arrow.endX = 50;
    arrow.endY = 0;
  }
  return validateDrawing(doc);
}
