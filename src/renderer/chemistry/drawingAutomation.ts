import { addBond, addRing, checkEdit, nextEndpoint } from "./editing";
import { atom, clone, uid, validateDrawing, type ChemicalDrawing, type DrawAtom } from "./types";

// Same named templates as ChemicalEditing.swift. Five-member heteroaromatics
// use alternating bonds so pyrrolic N and divalent O are represented correctly.
export const ringTemplates = {
  benzene: { count: 6, aromatic: true }, naphthalene: { count: 10, aromatic: true },
  cyclopropane: { count: 3 }, cyclobutane: { count: 4 }, cyclopentane: { count: 5 }, cyclohexane: { count: 6 }, cyclooctane: { count: 8 },
  pyridine: { count: 6, aromatic: true, hetero: { 0: "N" } },
  pyrimidine: { count: 6, aromatic: true, hetero: { 0: "N", 2: "N" } },
  pyrazine: { count: 6, aromatic: true, hetero: { 0: "N", 3: "N" } },
  piperidine: { count: 6, hetero: { 0: "N" } }, piperazine: { count: 6, hetero: { 0: "N", 3: "N" } }, morpholine: { count: 6, hetero: { 0: "N", 3: "O" } },
  pyrrole: { count: 5, hetero: { 0: "N" }, alternating: true }, furan: { count: 5, hetero: { 0: "O" }, alternating: true }, thiophene: { count: 5, hetero: { 0: "S" }, alternating: true },
  thiazole: { count: 5, hetero: { 0: "S", 2: "N" }, alternating: true }, oxazole: { count: 5, hetero: { 0: "O", 2: "N" }, alternating: true },
  imidazole: { count: 5, hetero: { 0: "N", 2: "N" }, alternating: true }, pyrazole: { count: 5, hetero: { 0: "N", 1: "N" }, alternating: true },
} as const;
type RingTemplate = { count: number; aromatic?: boolean; hetero?: Record<number, string>; alternating?: boolean };
export function insertTemplate(input: ChemicalDrawing, name: string, x = 0, y = 0) {
  const template: RingTemplate | undefined = Object.hasOwn(ringTemplates, name)
    ? ringTemplates[name as keyof typeof ringTemplates] : undefined;
  if (!template) throw Error(`未知环模板：${name}。`);
  const before = new Set(input.atoms.map(a => a.id));
  let doc = addRing(input, name === "naphthalene" ? 6 : template.count, !!template.aromatic, x, y);
  if (name === "naphthalene") {
    const edge = doc.bonds.find(b => !before.has(b.begin) && !before.has(b.end));
    if (!edge) throw Error("萘模板缺少可连接的环边。");
    return addRing(doc, 6, true, x, y, undefined, edge.id);
  }
  const added = doc.atoms.filter(a => !before.has(a.id));
  for (const [index, element] of Object.entries(template.hetero ?? {})) added[Number(index)].element = element;
  if (template.alternating) for (const [i, j] of [[1, 2], [3, 4]]) {
    const edge = doc.bonds.find(b => [b.begin, b.end].includes(added[i].id) && [b.begin, b.end].includes(added[j].id));
    if (edge) edge.order = 2;
  }
  return checkEdit(doc, input);
}
export const groupTemplates = ["methyl", "hydroxyl", "amino", "carboxyl", "nitro", "aldehyde"] as const;
export function insertGroup(input: ChemicalDrawing, name: string, attach?: string, x = 0, y = 0) {
  if (!(groupTemplates as readonly string[]).includes(name)) throw Error(`未知官能团：${name}。`);
  if (attach && !input.atoms.some(a => a.id === attach)) throw Error("基团附着原子不存在。");
  const rootElement = name === "hydroxyl" ? "O" : ["amino", "nitro"].includes(name) ? "N" : "C";
  let doc = clone(input);
  const point = attach ? nextEndpoint(doc, attach) : { x, y }, root = atom(point.x, point.y, rootElement);
  if (name === "nitro") root.charge = 1;
  doc.atoms.push(root);
  if (attach) doc = addBond(doc, attach, root.id, point, point, rootElement, 1, "plain");
  const oxygen = (order: number, charge = 0) => {
    const p = nextEndpoint(doc, root.id), a = atom(p.x, p.y, "O"); a.charge = charge; doc.atoms.push(a);
    doc = addBond(doc, root.id, a.id, point, p, "O", order, "plain");
  };
  if (["carboxyl", "aldehyde", "nitro"].includes(name)) oxygen(2);
  if (name === "carboxyl") oxygen(1);
  if (name === "nitro") oxygen(1, -1);
  return checkEdit(doc, input);
}
export function extendChain(input: ChemicalDrawing, attach: string, count: number, element: string, order: number) {
  let doc = input, anchor = attach;
  for (let i = 0; i < count; i++) {
    const point = nextEndpoint(doc, anchor); doc = addBond(doc, anchor, undefined, point, point, element, order, "plain"); anchor = doc.atoms.at(-1)!.id;
  }
  return doc;
}
function atomicIdentity(a: DrawAtom) {
  const { id: _id, x: _x, y: _y, position: _position, groupID: _group, ...semantic } = a;
  return JSON.stringify(Object.entries(semantic).sort(([a], [b]) => a.localeCompare(b)));
}
export function repairOverlaps(input: ChemicalDrawing, tolerance = 0.25) {
  const doc = clone(input), mapping = new Map<string, string>(), unique: DrawAtom[] = [];
  for (const a of doc.atoms) {
    const near = unique.find(b => Math.hypot(a.x - b.x, a.y - b.y) < tolerance);
    if (near && !a.query && !near.query && atomicIdentity(a) === atomicIdentity(near)) {
      if (a.groupID !== near.groupID) throw Error("重叠原子的编组不同，未合并。"); mapping.set(a.id, near.id);
    } else { mapping.set(a.id, a.id); unique.push(a); }
  }
  doc.atoms = unique; doc.bonds = [];
  const edges = new Map<string, ChemicalDrawing["bonds"][number]>();
  for (const edge of input.bonds) {
    const begin = mapping.get(edge.begin)!, end = mapping.get(edge.end)!;
    if (begin === end) throw Error("合并会形成自环键，原图未修改。");
    const key = [begin, end].sort().join("|"), previous = edges.get(key);
    if (previous) {
      if (previous.queryOrder || edge.queryOrder) throw Error("重叠查询键不能自动合并，原图未修改。");
      if (previous.order !== edge.order || previous.stereo !== edge.stereo || previous.cipStereo !== edge.cipStereo || (edge.stereo !== "plain" && (previous.begin !== begin || previous.end !== end))) throw Error("重叠键的键级或立体信息不同，原图未修改。");
    } else { const next = { ...edge, begin, end }; edges.set(key, next); doc.bonds.push(next); }
  }
  const hidden = new Set(doc.atoms.filter(a => {
    if (a.element !== "H" || a.charge || a.isotope || a.mapNumber || a.cipStereo || a.radical || a.enhancedStereo || a.groupID || Object.keys(a).some(key => ["query", "enhancedStereoGroup", "hydrogenCount"].includes(key))) return false;
    const bonds = doc.bonds.filter(b => b.begin === a.id || b.end === a.id);
    return bonds.length === 1 && bonds[0].order === 1 && bonds[0].stereo === "plain" && doc.atoms.find(b => b.id === (bonds[0].begin === a.id ? bonds[0].end : bonds[0].begin))?.element === "C";
  }).map(a => a.id));
  doc.atoms = doc.atoms.filter(a => !hidden.has(a.id)); doc.bonds = doc.bonds.filter(b => !hidden.has(b.begin) && !hidden.has(b.end));
  if (doc.reaction) {
    const roles = new Map<string, string>();
    for (const key of ["reactantAtomIDs", "productAtomIDs", "agentAtomIDs"] as const) {
      const ids = [...new Set(doc.reaction[key].map(id => mapping.get(id)!).filter(id => !hidden.has(id)))];
      if (ids.some(id => roles.has(id))) throw Error("重叠原子属于不同反应角色，原图未修改。");
      ids.forEach(id => roles.set(id, key)); doc.reaction[key] = ids;
    }
  }
  if (doc.atoms.length !== input.atoms.length || doc.bonds.length !== input.bonds.length) { doc.atoms.forEach(a => delete a.position); delete doc.conformer; }
  return validateDrawing(doc);
}
export function groupObjects(input: ChemicalDrawing, atoms: string[], annotations: string[], ungroup = false) {
  if (!atoms.length && !annotations.length) throw Error("请先选择原子或标注。");
  const doc = clone(input), groupID = ungroup ? undefined : uid();
  doc.atoms.filter(a => atoms.includes(a.id)).forEach(a => a.groupID = groupID);
  doc.annotations.filter(a => annotations.includes(a.id)).forEach(a => a.groupID = groupID);
  return doc;
}
