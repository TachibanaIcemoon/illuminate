import { isKnownElement } from "../molecule/elements";

export type BondStereo = "plain" | "wedge" | "hash" | "wavy";
export interface DrawAtom {
  id: string;
  element: string;
  x: number;
  y: number;
  charge: number;
  isotope?: number;
  mapNumber?: number;
  enhancedStereo?: string;
  enhancedStereoGroup?: number;
  /** A query/label is retained as a query, never treated as an actual carbon. */
  query?: { type: string; label: string; elements?: number[]; negated?: boolean };
  hydrogenCount?: number;
  atomParity?: number;
  exchangeID?: string;
  radical?: string;
  cipStereo?: string;
  groupID?: string;
  position?: number[];
}
export interface DrawBond {
  id: string;
  begin: string;
  end: string;
  order: number;
  stereo: BondStereo;
  cipStereo?: string;
  exchangeID?: string;
  queryOrder?: string;
}
export interface DrawAnnotation {
  id: string;
  kind: "text" | "arrow" | "plus";
  text: string;
  x: number;
  y: number;
  endX: number;
  endY: number;
  arrowStyle: "full" | "equilibrium" | "retro" | "none";
  groupID?: string;
  exchangeID?: string;
}
export interface DrawReaction {
  id: string;
  reactantAtomIDs: string[];
  productAtomIDs: string[];
  agentAtomIDs: string[];
  arrowID?: string;
  conditions: string;
}
export interface SourceFile {
  name: string;
  blob: Blob;
}
export interface ChemicalDrawing {
  id: string;
  title: string;
  updatedAt: string;
  atoms: DrawAtom[];
  bonds: DrawBond[];
  annotations: DrawAnnotation[];
  reaction?: DrawReaction;
  warnings: string[];
  sourceName?: string;
  properties?: Record<string, string>;
  originals?: SourceFile[];
  exchange?: { format: "cdx" | "cdxml" | "mol"; content: string; fingerprint: string; highestID?: number; opaque?: string[] };
  conformer?: {
    atoms: DrawAtom[];
    bonds: DrawBond[];
    forceField: string;
    log: string;
    createdAt?: string;
  };
}
export const uid = () => crypto.randomUUID();
export const atom = (x: number, y: number, element = "C"): DrawAtom => ({
  id: uid(),
  element,
  x,
  y,
  charge: 0,
});
export const bond = (
  begin: string,
  end: string,
  order = 1,
  stereo: BondStereo = "plain",
): DrawBond => ({ id: uid(), begin, end, order, stereo });
export const newDrawing = (title = "未命名结构"): ChemicalDrawing => ({
  id: uid(),
  title,
  updatedAt: new Date().toISOString(),
  atoms: [],
  bonds: [],
  annotations: [],
  warnings: [],
});
export function clone<T>(value: T): T {
  return structuredClone(value);
}
export function validateDrawing(raw: ChemicalDrawing): ChemicalDrawing {
  const doc = clone(raw);
  doc.updatedAt ??= new Date().toISOString();
  doc.warnings ??= [];
  if (
    !doc.id ||
    !doc.title?.trim() ||
    doc.title.length > 200 ||
    !Array.isArray(doc.atoms) ||
    doc.atoms.length > 2000 ||
    !Array.isArray(doc.bonds) ||
    doc.bonds.length > 6000 ||
    !Array.isArray(doc.annotations) ||
    doc.annotations.length > 500
  )
    throw Error("结构的标题、数量或版本无效。");
  const ids = new Set(doc.atoms.map((a) => a.id)),
    edges = new Set<string>();
  if (
    ids.size !== doc.atoms.length ||
    new Set(doc.bonds.map((b) => b.id)).size !== doc.bonds.length
  )
    throw Error("结构包含重复ID。");
  for (const a of doc.atoms) {
    if (a.element === "D") {
      a.element = "H";
      a.isotope = 2;
    }
    if (
      !(isKnownElement(a.element) || a.element === "X") ||
      !a.id ||
      ![a.x, a.y].every((x) => Number.isFinite(x) && Math.abs(x) < 20000) ||
      !Number.isInteger(a.charge) ||
      Math.abs(a.charge) > 8 ||
      (a.isotope !== undefined &&
        (!Number.isInteger(a.isotope) || a.isotope < 1 || a.isotope > 300)) ||
      (a.mapNumber !== undefined &&
        (!Number.isInteger(a.mapNumber) ||
          a.mapNumber < 1 ||
          a.mapNumber > 999))
    )
      throw Error("原子包含无效元素、同位素、电荷或坐标。");
    if (a.enhancedStereo !== undefined && !["absolute", "and", "or", "unknown"].includes(a.enhancedStereo))
      throw Error("增强立体类型无效。");
    if (a.enhancedStereoGroup !== undefined && (!Number.isInteger(a.enhancedStereoGroup) || a.enhancedStereoGroup < 0 || a.enhancedStereoGroup > 65535))
      throw Error("增强立体组号无效。");
    if (a.hydrogenCount !== undefined && (!Number.isInteger(a.hydrogenCount) || a.hydrogenCount < 0 || a.hydrogenCount > 20))
      throw Error("氢原子数无效。");
    if (a.query && (a.element !== "X" || typeof a.query.label !== "string" || a.query.label.length > 100 || typeof a.query.type !== "string" || (a.query.elements && (!a.query.elements.length || a.query.elements.some((n) => !Number.isInteger(n) || n < 1 || n > 118)))))
      throw Error("查询原子内容无效。");
    if (a.element === "X" && !a.query && (a.charge || a.isotope))
      throw Error("X 是卤素查询原子，不能指定电荷或同位素。");
    if (
      a.position &&
      (a.position.length !== 3 || !a.position.every(Number.isFinite))
    )
      throw Error("三维坐标无效。");
  }
  for (const b of doc.bonds) {
    const key = [b.begin, b.end].sort().join("|");
    if (
      !ids.has(b.begin) ||
      !ids.has(b.end) ||
      b.begin === b.end ||
      ![1, 2, 3, 4].includes(b.order) ||
      !["plain", "wedge", "hash", "wavy"].includes(b.stereo) ||
      (b.stereo !== "plain" && b.order !== 1) ||
      edges.has(key)
    )
      throw Error("结构包含重复、悬空或无效化学键。");
    edges.add(key);
  }
  for (const a of doc.annotations)
    if (
      ![a.x, a.y, a.endX, a.endY].every(Number.isFinite) ||
      a.text.length > 1000
    )
      throw Error("标注坐标或文本无效。");
  if (doc.reaction) {
    const r = doc.reaction,
      all = [...r.reactantAtomIDs, ...r.productAtomIDs, ...r.agentAtomIDs];
    if (
      all.some((id) => !ids.has(id)) ||
      new Set(all).size !== all.length ||
      r.conditions.length > 1000 ||
      (r.arrowID &&
        !doc.annotations.some((a) => a.id === r.arrowID && a.kind === "arrow"))
    )
      throw Error("反应角色或箭头无效。");
  }
  if (doc.conformer) {
    const c = doc.conformer;
    if (!["MMFF94", "UFF"].includes(c.forceField) || c.log.length > 40000)
      throw Error("构象力场或记录无效。");
    const spatial = validateDrawing({
      ...doc,
      atoms: c.atoms,
      bonds: c.bonds,
      conformer: undefined,
      reaction: undefined,
    });
    if (
      spatial.atoms.some((a) => !a.position) ||
      doc.atoms.some(
        (a) =>
          !spatial.atoms.some(
            (b) =>
              b.id === a.id &&
              b.element === a.element &&
              b.charge === a.charge &&
              b.isotope === a.isotope,
          ),
      ) ||
      spatial.atoms.some((a) => !ids.has(a.id) && a.element !== "H") ||
      doc.bonds.some(
        (b) =>
          !spatial.bonds.some(
            (c) =>
              c.id === b.id &&
              c.begin === b.begin &&
              c.end === b.end &&
              c.order === b.order,
          ),
      )
    )
      throw Error("三维构象与二维连接不一致，未载入过期坐标。");
  }
  return doc;
}
