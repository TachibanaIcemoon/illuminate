import { newDrawing, uid } from "../chemistry/types";
import { readMOL, writeMOL, writeSDF } from "../chemistry/formats";
import { covalentRadius } from "../molecule/elements";
import {
  add,
  cartesian,
  fractional,
  modelAtom,
  newStructure,
  norm,
  sub,
  validateStructure,
  volume,
  type AtomicStructure,
  type Cell,
  type Vec3,
} from "./types";

const encode = (value: unknown) => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.slice(i, i + 16384));
  return btoa(binary);
};
const decode = (value: string) =>
  JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(value), (c) => c.charCodeAt(0)),
    ),
  );
export function inferMolecularBonds(doc: AtomicStructure) {
  if (doc.pbc.some(Boolean))
    throw Error("周期连接使用ASE推断，以保留跨晶胞键的image信息。");
  doc.bonds = [];
  for (let i = 0; i < doc.atoms.length; i++)
    for (let j = i + 1; j < doc.atoms.length; j++) {
      const a = doc.atoms[i],
        b = doc.atoms[j],
        d = norm(sub(a.position, b.position));
      if (
        d > 0.35 &&
        d <= 1.15 * (covalentRadius(a.element) + covalentRadius(b.element))
      )
        doc.bonds.push({
          id: uid(),
          begin: a.id,
          end: b.id,
          order: 1,
          image: [0, 0, 0],
        });
    }
  return doc;
}
export function requiresXYZEngine(text: string) {
  const comment = text.replace(/\r/g, "").split("\n")[1] ?? "";
  const schema = comment.match(/Properties=(?:"([^"]+)"|([^\s]+))/i);
  if (!schema) return false;
  const fields = (schema[1] ?? schema[2]).split(":");
  if (fields.length !== 6) return true;
  const pairs = [
    fields.slice(0, 3).join(":"),
    fields.slice(3).join(":"),
  ].sort();
  return pairs.join("|") !== ["pos:R:3", "species:S:1"].sort().join("|");
}
export function readXYZ(text: string, title: string) {
  if (requiresXYZEngine(text))
    throw Error(
      "此扩展XYZ包含电荷、标签、约束或其他附加属性，须用桌面ASE引擎导入；未静默丢弃这些数据。",
    );
  const lines = text.replace(/\r/g, "").split("\n"),
    count = Number(lines[0]?.trim());
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 5000 ||
    lines.length < count + 2
  )
    throw Error("XYZ原子数量或文件长度无效。");
  const d = newStructure(title),
    comment = lines[1],
    lattice = comment.match(/Lattice="([^"]+)"/),
    pbc = comment.match(/pbc="([^"]+)"/i),
    propertyMatch = comment.match(/Properties=(?:"([^"]+)"|([^\s]+))/i),
    props = (propertyMatch?.[1] ?? propertyMatch?.[2])?.split(":");
  if (lattice) {
    const flat = lattice[1].trim().split(/\s+/).map(Number);
    if (flat.length !== 9) throw Error("XYZ晶胞必须有9个数字。");
    d.cell = [flat.slice(0, 3), flat.slice(3, 6), flat.slice(6)] as Cell;
    d.pbc = pbc
      ? (pbc[1]
          .split(/\s+/)
          .map((v) => ["t", "true", "1"].includes(v.toLowerCase())) as [
          boolean,
          boolean,
          boolean,
        ])
      : [true, true, true];
  }
  let speciesOffset = 0,
    posOffset = 1;
  if (props) {
    let offset = 0;
    for (let i = 0; i < props.length; i += 3) {
      if (props[i] === "species") speciesOffset = offset;
      if (props[i] === "pos") posOffset = offset;
      offset += Number(props[i + 2]);
    }
  }
  for (let i = 0; i < count; i++) {
    const f = lines[i + 2].trim().split(/\s+/);
    d.atoms.push(
      modelAtom(
        f[speciesOffset],
        f.slice(posOffset, posOffset + 3).map(Number) as Vec3,
      ),
    );
  }
  const roundtrip = comment.match(/\b(?:illuminate|timstudy)="([^"]+)"/);
  if (roundtrip) {
    const meta = decode(roundtrip[1]) as AtomicStructure;
    if (meta.atoms.length !== count) throw Error("XYZ身份记录与原子数不符。");
    d.id = meta.id;
    d.atoms.forEach((a, i) => {
      if (meta.atoms[i].element !== a.element)
        throw Error("XYZ身份元素不一致。");
      d.atoms[i] = { ...meta.atoms[i], position: a.position };
    });
    d.bonds = meta.bonds;
    d.metadata = meta.metadata;
    d.title = meta.title;
  } else if (!d.pbc.some(Boolean)) inferMolecularBonds(d);
  if (lines.slice(count + 2).some((l) => l.trim()))
    d.warnings = ["仅导入XYZ第一帧；轨迹请在分子工作区打开。"];
  return validateStructure(d);
}
export function writeXYZ(doc: AtomicStructure) {
  const metadata = {
    ...doc,
    originals: undefined,
    atoms: doc.atoms.map((a) => ({ ...a, position: [0, 0, 0] })),
  };
  return `${doc.atoms.length}\nLattice="${doc.cell.flat().join(" ")}" Properties=species:S:1:pos:R:3 pbc="${doc.pbc.map((v) => (v ? "T" : "F")).join(" ")}" illuminate="${encode(metadata)}"\n${doc.atoms.map((a) => `${a.element} ${a.position.map((v) => v.toFixed(10)).join(" ")}`).join("\n")}\n`;
}
export function readPOSCAR(text: string, title: string) {
  const l = text.replace(/\r/g, "").trimEnd().split("\n"),
    d = newStructure(title),
    scale = Number(l[1]?.trim());
  if (!Number.isFinite(scale) || scale === 0)
    throw Error("POSCAR单个缩放因子无效；多轴缩放请通过ASE导入。");
  const cell = l
    .slice(2, 5)
    .map((s) => s.trim().split(/\s+/).map(Number)) as Cell;
  if (
    cell.length !== 3 ||
    cell.some((v) => v.length !== 3 || v.some((n) => !Number.isFinite(n)))
  )
    throw Error("POSCAR晶胞无效。");
  const factor = scale < 0 ? Math.cbrt(Math.abs(scale / volume(cell))) : scale;
  d.cell = cell.map((row) => row.map((v) => v * factor)) as Cell;
  d.pbc = [true, true, true];
  const species = l[5]?.trim().split(/\s+/);
  if (!species || species.every((s) => /^\d+$/.test(s)))
    throw Error("POSCAR缺少元素行，请使用带元素的VASP5格式。");
  const counts = l[6]?.trim().split(/\s+/).map(Number);
  if (
    !counts ||
    counts.length !== species.length ||
    counts.some((n) => !Number.isInteger(n) || n < 0) ||
    counts.reduce((a, b) => a + b, 0) > 5000
  )
    throw Error("POSCAR元素计数无效。");
  let index = 7,
    selective = false;
  if (/^s/i.test(l[index]?.trim() ?? "")) {
    selective = true;
    index++;
  }
  const direct = /^d/i.test(l[index]?.trim() ?? "");
  if (!direct && !/^[ck]/i.test(l[index]?.trim() ?? ""))
    throw Error("POSCAR坐标模式无效。");
  index++;
  species.forEach((element, i) => {
    for (let j = 0; j < counts[i]; j++) {
      const f = l[index++]?.trim().split(/\s+/);
      if (!f || f.length < (selective ? 6 : 3))
        throw Error("POSCAR坐标或约束截断。");
      const p = f.slice(0, 3).map(Number) as Vec3,
        a = modelAtom(
          element,
          direct ? cartesian(p, d.cell) : (p.map((v) => v * factor) as Vec3),
        );
      if (selective) {
        if (!f.slice(3, 6).every((v) => /^[tf]/i.test(v)))
          throw Error("POSCAR选择性动力学标记无效。");
        a.fixed = f.slice(3, 6).map((v) => /^f/i.test(v)) as [
          boolean,
          boolean,
          boolean,
        ];
        a.constraintBasis = "fractional";
      }
      d.atoms.push(a);
    }
  });
  d.metadata = { source: "POSCAR", original_title: l[0] };
  return validateStructure(d);
}
/** POSCAR selective flags constrain lattice directions even with Cartesian coordinate output. */
export function writePOSCAR(doc: AtomicStructure) {
  if (Math.abs(volume(doc.cell)) < 1e-8)
    throw Error("POSCAR需要非退化三维晶胞。");
  const runs: Array<{ element: string; count: number }> = [];
  for (const a of doc.atoms) {
    const last = runs.at(-1);
    if (last?.element === a.element) last.count++;
    else runs.push({ element: a.element, count: 1 });
  }
  const selective = doc.atoms.some((a) => a.fixed.some(Boolean));
  const lines = [
    doc.title.replace(/\n/g, " "),
    "1.0",
    ...doc.cell.map((v) => v.map((n) => n.toFixed(12)).join(" ")),
    runs.map((r) => r.element).join(" "),
    runs.map((r) => r.count).join(" "),
    ...(selective ? ["Selective dynamics"] : []),
    "Direct",
  ];
  for (const a of doc.atoms) {
    let mask = a.fixed;
    if (
      a.constraintBasis === "cartesian" &&
      mask.some(Boolean) &&
      !mask.every(Boolean)
    ) {
      const converted = doc.cell.map((v) => {
        const axes = v
          .map(Math.abs)
          .map((n, i) => (n > 1e-9 ? i : -1))
          .filter((i) => i >= 0);
        if (axes.length !== 1)
          throw Error(
            "倾斜晶胞的部分笛卡尔轴约束无法无损写入POSCAR，请改用JSON/extxyz。",
          );
        return mask[axes[0]];
      });
      mask = converted as [boolean, boolean, boolean];
    }
    lines.push(
      fractional(a.position, doc.cell)
        .map((n) => n.toFixed(12))
        .join(" ") +
        (selective ? " " + mask.map((f) => (f ? "F" : "T")).join(" ") : ""),
    );
  }
  return lines.join("\n") + "\n";
}
export function readPDB(text: string, title: string) {
  if (/^CRYST1/m.test(text))
    throw Error("PDB含晶胞，请使用ASE导入以保留周期晶胞；也可导入CIF/POSCAR。");
  const d = newStructure(title),
    serial = new Map<number, string>(),
    edgeCounts = new Map<string, number>(),
    lines = text.replace(/\r/g, "").split("\n");
  let model = 0;
  for (const l of lines) {
    if (l.startsWith("MODEL")) {
      model++;
      if (model > 1) break;
    }
    if (/^(ATOM  |HETATM)/.test(l)) {
      const element =
        l.slice(76, 78).trim() || l.slice(12, 16).trim().replace(/^\d+/, "")[0];
      const a = modelAtom(element, [
        Number(l.slice(30, 38)),
        Number(l.slice(38, 46)),
        Number(l.slice(46, 54)),
      ]);
      d.atoms.push(a);
      serial.set(Number(l.slice(6, 11)), a.id);
    }
    if (l.startsWith("CONECT")) {
      const from = Number(l.slice(6, 11));
      for (let at = 11; at + 5 <= l.length; at += 5) {
        const to = Number(l.slice(at, at + 5));
        if (to && from < to) {
          const key = `${from}|${to}`;
          edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
        }
      }
    }
  }
  for (const [key, order] of edgeCounts) {
    const [a, b] = key.split("|").map(Number);
    if (serial.has(a) && serial.has(b))
      d.bonds.push({
        id: uid(),
        begin: serial.get(a)!,
        end: serial.get(b)!,
        order: Math.min(3, order),
        image: [0, 0, 0],
      });
  }
  if (!d.bonds.length) inferMolecularBonds(d);
  return validateStructure(d);
}
export function writePDB(doc: AtomicStructure) {
  if (doc.pbc.some(Boolean) || doc.bonds.some((b) => b.image.some(Boolean)))
    throw Error("周期连接不能无损写入当前PDB导出，请选择CIF/POSCAR/extxyz。");
  const lines = [`TITLE     ${doc.title}`];
  for (let i = 0; i < doc.atoms.length; i++) {
    const a = doc.atoms[i];
    lines.push(
      `HETATM${String(i + 1).padStart(5)} ${a.element.padStart(2).padEnd(4)} MOL A   1    ${a.position.map((v) => v.toFixed(3).padStart(8)).join("")}  1.00  0.00          ${a.element.padStart(2)}`,
    );
  }
  const ids = new Map(doc.atoms.map((a, i) => [a.id, i + 1]));
  for (const a of doc.atoms) {
    const next = doc.bonds
      .filter((b) => b.begin === a.id || b.end === a.id)
      .flatMap((b) =>
        Array(b.order === 4 ? 1 : b.order).fill(
          ids.get(b.begin === a.id ? b.end : b.begin)!,
        ),
      );
    for (let i = 0; i < next.length; i += 4)
      lines.push(
        `CONECT${String(ids.get(a.id)).padStart(5)}${next
          .slice(i, i + 4)
          .map((n) => String(n).padStart(5))
          .join("")}`,
      );
  }
  lines.push("END");
  return lines.join("\n") + "\n";
}
/** Preserve the actual 3D graph. The ASE exporter has no MOL/SDF writer. */
export function modelToMOL(model:AtomicStructure, format:"mol"|"sdf") {
  const doc=validateStructure(model);
  if (!doc.atoms.length || doc.pbc.some(Boolean) || doc.bonds.some(b=>b.image.some(Boolean)))
    throw Error("MOL/SDF 仅支持非周期分子。晶胞结构请导出为 XYZ 或 CIF。");
  if (doc.atoms.some(a=>!Number.isInteger(a.charge)))
    throw Error("MOL/SDF 需要整数形式电荷。部分电荷请保留在项目或 JSON 中。");
  if (doc.atoms.length<=999 && doc.bonds.length<=999 &&
      doc.atoms.some(a=>a.position.some(v=>v.toFixed(4).length>10)))
    throw Error("坐标超出 MOL V2000 字段宽度，请先平移分子或使用 XYZ。");
  const drawing=newDrawing(doc.title.replace(/[\r\n]+/g," "));
  drawing.atoms=doc.atoms.map(({id,element,charge,position})=>({
    id,element,charge,position:[...position],x:24*position[0],y:-24*position[1],
  }));
  drawing.bonds=doc.bonds.map(({id,begin,end,order})=>({id,begin,end,order,stereo:"plain"}));
  return format==="sdf" ? writeSDF(drawing,true) : writeMOL(drawing,true);
}

export function modelFromMOL(text: string, title: string) {
  const d = readMOL(text, title);
  if (d.atoms.some(a => a.query) || d.bonds.some(b => b.queryOrder))
    throw Error("此MOL/SDF的查询结构尚未指定唯一分子，请先在二维工作区明确原子与键。");
  if (d.atoms.some(a => ["and", "or", "unknown"].includes(a.enhancedStereo ?? "")))
    throw Error("此MOL/SDF增强相对立体组可在二维图及其代表构象中保留；三维原子模型不承载该组语义，请使用二维工作区导入。");
  if (d.atoms.some((a) => !a.position))
    throw Error("MOL没有三维坐标，请在结构绘制中生成三维构象后导入。");
  if (d.atoms.some((a) => a.isotope || a.radical))
    throw Error(
      "三维编辑暂不支持同位素/自由基，原文件保留，请使用二维工作区。",
    );
  const result = newStructure(title);
  result.atoms = d.atoms.map((a) => ({
    ...modelAtom(a.element, a.position as Vec3),
    id: a.id,
    charge: a.charge,
  }));
  result.bonds = d.bonds.map((b) => ({ ...b, image: [0, 0, 0] }));
  return validateStructure(result);
}
export function appendStructure(
  base: AtomicStructure,
  part: AtomicStructure,
  offset?: Vec3,
) {
  if (part.pbc.some(Boolean)) throw Error("追加片段必须是非周期分子。");
  const d = structuredClone(base),
    map = new Map(part.atoms.map((a) => [a.id, uid()]));
  const delta =
    offset ??
    ([
      base.atoms.length
        ? Math.max(...base.atoms.map((a) => a.position[0])) +
          3 -
          Math.min(...part.atoms.map((a) => a.position[0]))
        : 0,
      0,
      0,
    ] as Vec3);
  d.atoms.push(
    ...part.atoms.map((a) => ({
      ...a,
      id: map.get(a.id)!,
      position: add(a.position, delta),
    })),
  );
  d.bonds.push(
    ...part.bonds.map((b) => ({
      ...b,
      id: uid(),
      begin: map.get(b.begin)!,
      end: map.get(b.end)!,
    })),
  );
  return validateStructure(d);
}
