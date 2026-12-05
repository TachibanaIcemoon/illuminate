import { canonicalElementSymbol, elementColor } from "./elements";
import type { MoleculeAtom, MoleculeDataset, Vector3Tuple } from "./types";

export type MoleculeStyle = "ball-and-stick" | "space-filling" | "sticks" | "backbone";
export type MoleculeColoring = "element" | "chain" | "residue" | "type";
export type MoleculeFilter = "all" | "heavy" | "protein" | "backbone" | "water";
export interface MoleculeDisplaySettings {
  style: MoleculeStyle;
  coloring: MoleculeColoring;
  background: string;
  atomColor: string;
  customColors: Record<string, string>;
  categoryColors: Record<string, string>;
  inferBonds: boolean;
  bondScale: number;
  fallbackCutoff: number;
  bondRadius: number;
  showCell: boolean;
  wrap: boolean;
  selfImage: boolean;
  imageDirections: boolean[];
  imageCount: number;
  filter: MoleculeFilter;
  query: string;
  typeMapping: string;
  tracking: boolean;
  followTracked: boolean;
  trackedSerials: number[];
}

export function defaultMoleculeDisplay(): MoleculeDisplaySettings {
  return { style: "ball-and-stick", coloring: "element", background: "", atomColor: "#ff8a26", customColors: {}, categoryColors: {}, inferBonds: true, bondScale: 1, fallbackCutoff: 2, bondRadius: .09, showCell: true, wrap: true, selfImage: true, imageDirections: [false, false, false, false, false, false], imageCount: 3, filter: "all", query: "", typeMapping: "", tracking: false, followTracked: true, trackedSerials: [] };
}

export function restoreMoleculeDisplay(value: unknown): MoleculeDisplaySettings {
  const defaults = defaultMoleculeDisplay();
  if (!value || typeof value !== "object") return defaults;
  const saved = value as Record<string, unknown>;
  const result = { ...defaults };
  const choices = { style: ["ball-and-stick", "space-filling", "sticks", "backbone"], coloring: ["element", "chain", "residue", "type"], filter: ["all", "heavy", "protein", "backbone", "water"] } as const;
  for (const key of ["style", "coloring", "filter"] as const) if (typeof saved[key] === "string" && (choices[key] as readonly string[]).includes(saved[key])) Object.assign(result, { [key]: saved[key] });
  for (const key of ["background", "atomColor", "query", "typeMapping"] as const) if (typeof saved[key] === "string") result[key] = saved[key];
  for (const key of ["inferBonds", "showCell", "wrap", "selfImage", "tracking", "followTracked"] as const) if (typeof saved[key] === "boolean") result[key] = saved[key];
  for (const [key, low, high] of [["bondScale", .1, 3], ["fallbackCutoff", .1, 10], ["bondRadius", .01, .4], ["imageCount", 1, 10]] as const) if (typeof saved[key] === "number" && Number.isFinite(saved[key])) result[key] = Math.min(high, Math.max(low, saved[key]));
  for (const key of ["customColors", "categoryColors"] as const) if (saved[key] && typeof saved[key] === "object") result[key] = Object.fromEntries(Object.entries(saved[key]).filter((entry): entry is [string, string] => typeof entry[1] === "string" && /^#[0-9a-f]{6}$/i.test(entry[1])));
  const directions = saved.imageDirections;
  if (Array.isArray(directions)) result.imageDirections = defaults.imageDirections.map((_, index) => directions[index] === true);
  if (Array.isArray(saved.trackedSerials)) result.trackedSerials = saved.trackedSerials.filter((serial): serial is number => Number.isSafeInteger(serial)).slice(0, 8);
  try { parseTypeMapping(result.typeMapping); } catch { result.typeMapping = ""; }
  if (result.background && !/^#[0-9a-f]{6}$/i.test(result.background)) result.background = "";
  return result;
}

const aminoAcids = new Set("ALA ARG ASN ASP CYS GLN GLU GLY HIS ILE LEU LYS MET PHE PRO SER THR TRP TYR VAL HID HIE HIP HIP CYX ASH GLH LYN".split(" "));
const water = new Set(["HOH", "WAT", "SOL", "TIP3", "TIP3P"]);

export function atomInFrame(dataset: MoleculeDataset, index: number, frameIndex: number): MoleculeAtom {
  const atom = dataset.atoms[index];
  const frame = dataset.frames[frameIndex];
  return { ...atom, element: frame?.elements?.[index] ?? atom.element, atomType: frame?.atomTypes?.[index] ?? atom.atomType };
}

export function visibleAtomIndices(dataset: MoleculeDataset, frameIndex: number, display: Pick<MoleculeDisplaySettings, "filter" | "query" | "style">): number[] {
  const query = display.query.trim().toLocaleLowerCase();
  return dataset.atoms.flatMap((_, index) => {
    const atom = atomInFrame(dataset, index, frameIndex);
    const protein = aminoAcids.has(atom.residueName?.toUpperCase() ?? "");
    if (display.style === "backbone" && (!protein || atom.name.toUpperCase() !== "CA")) return [];
    if (display.filter === "heavy" && ["H", "D"].includes(atom.element)) return [];
    if (display.filter === "protein" && !protein) return [];
    if (display.filter === "backbone" && (!protein || !["N", "CA", "C", "O"].includes(atom.name.toUpperCase()))) return [];
    if (display.filter === "water" && !water.has(atom.residueName?.toUpperCase() ?? "")) return [];
    if (query && ![atom.name, atom.element, atom.atomType, atom.residueName, atom.residueSequence, atom.chain, String(atom.serial)].some(value => value?.toLocaleLowerCase().includes(query))) return [];
    return [index];
  });
}

export function atomCategory(atom: MoleculeAtom, coloring: MoleculeColoring): string {
  if (coloring === "type" || (coloring === "element" && atom.element === "X")) return atom.atomType ? `类型 ${atom.atomType}` : "未知类型";
  if (coloring === "chain") return atom.chain || "无链";
  if (coloring === "residue") return [atom.residueName, atom.residueSequence].filter(Boolean).join(" ") || "无残基";
  return atom.element;
}

const categoryPalette = ["#427dc2", "#3b9eaa", "#dc8e43", "#9273be", "#bd718f", "#62a081", "#5e75ae"];
export function categoryColor(category: string): string {
  let hash = 0;
  for (const character of category) hash = (hash * 31 + character.charCodeAt(0)) % categoryPalette.length;
  return categoryPalette[hash];
}
export function atomViewColor(atom: MoleculeAtom, display: MoleculeDisplaySettings): string {
  const category = atomCategory(atom, display.coloring);
  return display.customColors[String(atom.serial)] ?? display.categoryColors[category] ?? (display.coloring === "element" && atom.element !== "X" ? `#${elementColor(atom.element).toString(16).padStart(6, "0")}` : categoryColor(category));
}

export function parseTypeMapping(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const token of text.trim().split(/[\s,;]+/).filter(Boolean)) {
    const [type, element, extra] = token.split("=");
    const symbol = element && canonicalElementSymbol(element);
    if (!type || !symbol || extra !== undefined || result[type]) throw new Error("元素映射请使用 1=H,2=C,3=O，类型不能重复。");
    result[type] = symbol;
  }
  return result;
}
export function applyTypeMapping(dataset: MoleculeDataset, text: string): MoleculeDataset {
  const mapping = parseTypeMapping(text);
  if (!Object.keys(mapping).length) return dataset;
  const atoms = dataset.atoms.map(atom => ({ ...atom, element: (atom.atomType && mapping[atom.atomType]) || atom.element }));
  const frames = dataset.frames.map(frame => frame.elements || frame.atomTypes ? { ...frame, elements: atoms.map((atom, index) => mapping[frame.atomTypes?.[index] ?? atom.atomType ?? ""] ?? frame.elements?.[index] ?? atom.element) } : frame);
  return { ...dataset, atoms, frames };
}

export function periodicShifts(display: MoleculeDisplaySettings, atomCount: number, periodic: readonly boolean[] = [true, true, true]): Vector3Tuple[] {
  const shifts: Vector3Tuple[] = [];
  const count = Math.min(10, Math.max(1, Math.floor(display.imageCount)));
  for (let x = periodic[0] && display.imageDirections[1] ? -count : 0; x <= (periodic[0] && display.imageDirections[0] ? count : 0); x += 1) {
    for (let y = periodic[1] && display.imageDirections[3] ? -count : 0; y <= (periodic[1] && display.imageDirections[2] ? count : 0); y += 1) {
      for (let z = periodic[2] && display.imageDirections[5] ? -count : 0; z <= (periodic[2] && display.imageDirections[4] ? count : 0); z += 1) {
        if (x || y || z) shifts.push([x, y, z]);
      }
    }
  }
  shifts.sort((a, b) => a.reduce((sum, value) => sum + value ** 2, 0) - b.reduce((sum, value) => sum + value ** 2, 0) || a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return [...(display.selfImage ? [[0, 0, 0] as Vector3Tuple] : []), ...shifts.slice(0, Math.max(1, Math.floor(12000 / Math.max(1, atomCount))))];
}
