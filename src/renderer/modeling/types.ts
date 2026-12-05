import { isKnownElement } from "../molecule/elements";
import { uid, type SourceFile, type ChemicalDrawing } from "../chemistry/types";
export type Vec3 = [number, number, number];
export type Cell = [Vec3, Vec3, Vec3];
export interface ModelAtom {
  id: string;
  element: string;
  position: Vec3;
  fixed: [boolean, boolean, boolean];
  constraintBasis: "cartesian" | "fractional";
  charge: number;
  tag: number;
}
export interface ModelBond {
  id: string;
  begin: string;
  end: string;
  order: number;
  image: Vec3;
}
/** Positions and row cell vectors in ångström, matching the Swift and ASE documents. */
export interface AtomicStructure {
  id: string;
  title: string;
  updatedAt: string;
  atoms: ModelAtom[];
  bonds: ModelBond[];
  cell: Cell;
  pbc: [boolean, boolean, boolean];
  metadata: Record<string, string>;
  originals?: SourceFile[];
  warnings?: string[];
}
export const zeroCell = (): Cell => [
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
];
export const newStructure = (title = "未命名三维结构"): AtomicStructure => ({
  id: uid(),
  title,
  updatedAt: new Date().toISOString(),
  atoms: [],
  bonds: [],
  cell: zeroCell(),
  pbc: [false, false, false],
  metadata: {},
});
export const modelAtom = (element: string, position: Vec3): ModelAtom => ({
  id: uid(),
  element,
  position,
  fixed: [false, false, false],
  constraintBasis: "cartesian",
  charge: 0,
  tag: 0,
});
export const add = (a: Vec3, b: Vec3): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export const sub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: Vec3) => Math.hypot(...a);
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const volume = (cell: Cell) => dot(cell[0], cross(cell[1], cell[2]));
export function fractional(point: Vec3, cell: Cell): Vec3 {
  const v = volume(cell);
  if (Math.abs(v) < 1e-8) throw Error("分数坐标需要非退化三维晶胞。");
  return [
    dot(point, cross(cell[1], cell[2])) / v,
    dot(point, cross(cell[2], cell[0])) / v,
    dot(point, cross(cell[0], cell[1])) / v,
  ];
}
export const cartesian = (p: Vec3, cell: Cell) =>
  add(add(mul(cell[0], p[0]), mul(cell[1], p[1])), mul(cell[2], p[2]));
export function validateStructure(raw: AtomicStructure) {
  const d = structuredClone(raw);
  d.updatedAt ??= new Date().toISOString();
  d.metadata ??= {};
  const ids = new Set(d.atoms?.map((a) => a.id));
  if (
    !d.id ||
    !d.title?.trim() ||
    d.title.length > 200 ||
    d.atoms.length > 5000 ||
    d.bonds.length > 60000 ||
    ids.size !== d.atoms.length ||
    d.cell.length !== 3 ||
    d.cell.some(
      (v) =>
        v.length !== 3 ||
        v.some((n) => !Number.isFinite(n) || Math.abs(n) >= 100000),
    ) ||
    d.pbc.length !== 3 ||
    d.pbc.some((value) => typeof value !== "boolean")
  )
    throw Error("三维结构的数量、坐标或晶胞无效。");
  for (const a of d.atoms) {
    a.fixed ??= [false, false, false];
    a.constraintBasis ??= "cartesian";
    a.charge ??= 0;
    a.tag ??= 0;
    if (
      !isKnownElement(a.element) ||
      a.position.length !== 3 ||
      a.position.some((n) => !Number.isFinite(n) || Math.abs(n) >= 100000) ||
      a.fixed.length !== 3 ||
      a.fixed.some((value) => typeof value !== "boolean") ||
      !["cartesian", "fractional"].includes(a.constraintBasis) ||
      !Number.isFinite(a.charge) ||
      Math.abs(a.charge) > 100 ||
      !Number.isInteger(a.tag) ||
      a.tag < -2147483648 || a.tag > 2147483647
    )
      throw Error("原子包含无效坐标、元素或约束。");
  }
  if (
    (d.pbc.some(Boolean) ||
      d.atoms.some(
        (a) => a.constraintBasis === "fractional" && a.fixed.some(Boolean),
      )) &&
    Math.abs(volume(d.cell)) <= 1e-8
  )
    throw Error("周期边界或分数坐标约束需要非退化的三维晶胞。");
  const edges = new Set<string>();
  const bondIDs = new Set<string>();
  for (const b of d.bonds) {
    b.image ??= [0, 0, 0];
    const f = `${b.begin}|${b.end}|${b.image.join()}`,
      r = `${b.end}|${b.begin}|${b.image.map((v) => -v).join()}`,
      key = f < r ? f : r;
    if (
      !b.id || bondIDs.has(b.id) ||
      !ids.has(b.begin) ||
      !ids.has(b.end) ||
      ![1, 2, 3, 4].includes(b.order) ||
      b.image.length !== 3 ||
      b.image.some(
        (v, i) =>
          !Number.isInteger(v) || Math.abs(v) > 128 || (!d.pbc[i] && v !== 0),
      ) ||
      (b.begin === b.end && b.image.every((v) => !v)) ||
      edges.has(key)
    )
      throw Error("存在无效或重复的周期连接。");
    edges.add(key);
    bondIDs.add(b.id);
  }
  return d;
}
/** Bounded closest lattice vector search; rounding fractional components fails for skew cells. */
export function minimumImage(delta: Vec3, doc: AtomicStructure): Vec3 {
  if (!doc.pbc.some(Boolean)) return delta;
  const f = fractional(delta, doc.cell),
    initial: Vec3 = f.map((v, i) => (doc.pbc[i] ? Math.round(v) : 0)) as Vec3;
  let best = sub(delta, cartesian(initial, doc.cell)),
    squared = dot(best, best);
  if (squared < 1e-20) return best;
  const v = volume(doc.cell),
    reciprocal = [
      cross(doc.cell[1], doc.cell[2]),
      cross(doc.cell[2], doc.cell[0]),
      cross(doc.cell[0], doc.cell[1]),
    ].map((a) => mul(a, 1 / v)),
    radius = Math.sqrt(squared);
  const ranges = reciprocal.map((r, i) =>
    doc.pbc[i]
      ? [
          Math.ceil(f[i] - radius * norm(r) - 1e-9),
          Math.floor(f[i] + radius * norm(r) + 1e-9),
        ]
      : [0, 0],
  );
  if (
    ranges.some(
      ([a, b]) =>
        !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || b - a > 250000,
    ) ||
    ranges.reduce((n, [a, b]) => n * (b - a + 1), 1) > 250000
  )
    throw Error("晶胞过度倾斜，请先约化晶胞后测量。");
  for (let x = ranges[0][0]; x <= ranges[0][1]; x++)
    for (let y = ranges[1][0]; y <= ranges[1][1]; y++)
      for (let z = ranges[2][0]; z <= ranges[2][1]; z++) {
        const p = sub(delta, cartesian([x, y, z], doc.cell)),
          d = dot(p, p);
        if (d < squared) {
          squared = d;
          best = p;
        }
      }
  return best;
}
export function constrainedPosition(
  target: Vec3,
  atom: ModelAtom,
  doc: AtomicStructure,
) {
  let delta = sub(target, atom.position);
  if (atom.constraintBasis === "fractional" && atom.fixed.some(Boolean)) {
    delta = fractional(delta, doc.cell);
    atom.fixed.forEach((fixed, i) => {
      if (fixed) delta[i] = 0;
    });
    delta = cartesian(delta, doc.cell);
  } else
    atom.fixed.forEach((fixed, i) => {
      if (fixed) delta[i] = 0;
    });
  return add(atom.position, delta);
}
export function checkOverlaps(
  doc: AtomicStructure,
  changed?: Set<string>,
  cutoff = 0.35,
) {
  for (let i = 0; i < doc.atoms.length; i++)
    for (let j = i + 1; j < doc.atoms.length; j++) {
      const a = doc.atoms[i],
        b = doc.atoms[j];
      if (changed && !changed.has(a.id) && !changed.has(b.id)) continue;
      const d = norm(minimumImage(sub(a.position, b.position), doc));
      if (d < cutoff)
        throw Error(
          `原子${i + 1} (${a.element})与${j + 1} (${b.element})相距${d.toFixed(3)} Å，发生重叠。`,
        );
    }
}
export function measurement(doc: AtomicStructure, ids: string[]) {
  if (ids.length < 2 || ids.length > 4 || new Set(ids).size !== ids.length)
    throw Error("按顺序选择2、3或4个不同的原子。");
  const a = ids.map((id) => doc.atoms.find((a) => a.id === id)?.position);
  if (a.some((p) => !p)) throw Error("测量原子已不存在。");
  const u = minimumImage(sub(a[0]!, a[1]!), doc);
  if (ids.length === 2) return norm(u);
  const v = minimumImage(sub(a[2]!, a[1]!), doc);
  if (norm(u) < 1e-9 || norm(v) < 1e-9) throw Error("重合原子不能测量角度。");
  if (ids.length === 3)
    return (
      (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / norm(u) / norm(v)))) *
        180) /
      Math.PI
    );
  const w = minimumImage(sub(a[3]!, a[2]!), doc),
    axis = mul(v, 1 / norm(v)),
    p = sub(u, mul(axis, dot(u, axis))),
    q = sub(w, mul(axis, dot(w, axis)));
  if (norm(p) < 1e-9 || norm(q) < 1e-9) throw Error("共线原子的二面角未定义。");
  return (Math.atan2(dot(cross(axis, p), q), dot(p, q)) * 180) / Math.PI;
}
export function rotatePoint(
  point: Vec3,
  center: Vec3,
  axis: Vec3,
  degrees: number,
) {
  if (norm(axis) < 1e-9) throw Error("旋转轴不能为零。");
  const p = sub(point, center),
    n = mul(axis, 1 / norm(axis)),
    a = (degrees * Math.PI) / 180;
  return add(
    center,
    add(
      add(mul(p, Math.cos(a)), mul(cross(n, p), Math.sin(a))),
      mul(n, dot(n, p) * (1 - Math.cos(a))),
    ),
  );
}
export function fragment(
  doc: AtomicStructure,
  start: string,
  cut: Set<string> = new Set(),
) {
  const seen = new Set([start]),
    queue = [start];
  while (queue.length) {
    const id = queue.pop()!;
    for (const b of doc.bonds.filter(
      (b) =>
        b.image.every((v) => !v) &&
        (b.begin === id || b.end === id) &&
        !(cut.has(b.begin) && cut.has(b.end)),
    )) {
      const next = b.begin === id ? b.end : b.begin;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}
export function adjustMeasurement(
  doc: AtomicStructure,
  ids: string[],
  value: number,
) {
  if (doc.pbc.some(Boolean))
    throw Error("片段内坐标调整仅用于非周期分子；周期体系请编辑原子坐标。");
  const current = measurement(doc, ids);
  if (
    !Number.isFinite(value) ||
    (ids.length === 2
      ? value < 0.35 || value > 1000 || current < 1e-9
      : ids.length === 3
        ? value <= 0 || value >= 180
        : Math.abs(value) > 180)
  )
    throw Error("目标长度或角度超出有效范围。");
  const a = doc.atoms.find((a) => a.id === ids[0])!,
    b = doc.atoms.find((a) => a.id === ids[1])!;
  let side: Set<string>,
    result = structuredClone(doc);
  if (ids.length === 2) {
    side = fragment(doc, b.id, new Set(ids));
    if (side.has(a.id)) throw Error("该键在环中，不能独立移动一侧片段。");
    const delta = mul(sub(b.position, a.position), (value - current) / current);
    result.atoms.forEach((p) => {
      if (side.has(p.id)) p.position = add(p.position, delta);
    });
  } else {
    const c = doc.atoms.find((a) => a.id === ids[2])!;
    side = fragment(doc, c.id, new Set([b.id, c.id]));
    if (
      side.has(a.id) ||
      side.has(b.id) ||
      (ids.length === 4 && !side.has(ids[3]))
    )
      throw Error("请选择连续的非环片段。");
    const u = sub(a.position, b.position),
      v = sub(c.position, b.position);
    let axis = ids.length === 4 ? v : cross(u, v);
    if (norm(axis) < 1e-9)
      axis = cross(u, Math.abs(u[0]) < Math.abs(u[1]) ? [1, 0, 0] : [0, 1, 0]);
    const candidate = (delta: number) => {
      const d = structuredClone(doc);
      d.atoms.forEach((p) => {
        if (side.has(p.id))
          p.position = rotatePoint(p.position, b.position, axis, delta);
      });
      return d;
    };
    result = candidate(value - current);
    if (
      ids.length === 4 &&
      Math.abs(
        Math.atan2(
          Math.sin(((measurement(result, ids) - value) * Math.PI) / 180),
          Math.cos(((measurement(result, ids) - value) * Math.PI) / 180),
        ),
      ) > 1e-7
    )
      result = candidate(current - value);
  }
  result.atoms.forEach((a, i) => {
    if (
      side.has(a.id) &&
      norm(
        sub(constrainedPosition(a.position, doc.atoms[i], doc), a.position),
      ) > 1e-8
    )
      throw Error("片段含固定坐标，无法达到指定几何值。");
  });
  checkOverlaps(result, side);
  return result;
}
export function drawingToStructure(doc: ChemicalDrawing) {
  const spatial = doc.conformer ?? doc;
  if (doc.atoms.some(a => a.query) || doc.bonds.some(b => b.queryOrder))
    throw Error("查询结构尚未指定唯一分子，请先在二维工作区明确原子与键。");
  if (doc.atoms.some(a => ["and", "or", "unknown"].includes(a.enhancedStereo ?? "")))
    throw Error("增强相对立体组可在二维图及其三维代表构象中保留；本三维原子模型不承载该组语义，请保留原图CDXML/JSON和构象。");
  if (spatial.atoms.some((a) => !a.position)) throw Error("请先生成三维构象。");
  if (spatial.atoms.some((a) => a.isotope || a.radical))
    throw Error("三维桥接不能无损表示同位素或自由基，请保留二维原图。");
  return validateStructure({
    ...newStructure(doc.title),
    atoms: spatial.atoms.map((a) => ({
      ...modelAtom(a.element, a.position as Vec3),
      id: a.id,
      charge: a.charge,
    })),
    bonds: spatial.bonds.map((b) => ({
      id: b.id,
      begin: b.begin,
      end: b.end,
      order: b.order,
      image: [0, 0, 0],
    })),
    metadata: { source: "illuminate drawing", source_drawing_id: doc.id },
  });
}
