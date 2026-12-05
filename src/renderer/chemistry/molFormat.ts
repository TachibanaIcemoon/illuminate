import {
  atom,
  bond,
  newDrawing,
  validateDrawing,
  type ChemicalDrawing,
} from "./types";
import { molProgramLine, readV3000, writeV3000 } from "./molV3000";
import { assertExchangeCompatible, originalExchange, rememberExchange } from "./exchangeSource";
const int = (n: number, width = 3) => String(n).padStart(width);
const coord = (n: number) => n.toFixed(4).padStart(10);
export function writeMOL(doc: ChemicalDrawing, threeD = false) {
  validateDrawing(doc);
  assertExchangeCompatible(doc, "mol");
  const original = originalExchange(doc, "mol");
  if (original !== undefined && !threeD) return original;
  if (doc.exchange?.format === "mol" && doc.exchange.opaque?.length)
    throw Error("源MOL包含未解释的扩展对象；编辑后无法保证这些对象引用仍有效，请保存illuminate JSON或保留原文件。");
  if (doc.atoms.length > 999 || doc.bonds.length > 999 || doc.atoms.some((a) => a.enhancedStereo || a.query) || doc.bonds.some((b) => b.queryOrder))
    return writeV3000(doc, threeD);
  if (threeD && doc.atoms.some((a) => !a.position))
    throw Error("请先生成真实三维构象。");
  const lines = [
    doc.title.replace(/\n/g, " "),
    molProgramLine(threeD),
    "",
    `${int(doc.atoms.length)}${int(doc.bonds.length)}  0  0  0  0            999 V2000`,
  ];
  for (const a of doc.atoms) {
    const p = threeD ? a.position! : [a.x / 24, -a.y / 24, 0];
    lines.push(
      p.map(coord).join("") +
        " " +
        (a.element === "X" ? "L" : a.element).padEnd(3) +
        " 0" +
        Array.from({ length: 11 }, (_, i) =>
          int(i === 8 ? (a.mapNumber ?? 0) : i === 1 ? (a.atomParity ?? 0) : 0),
        ).join(""),
    );
  }
  const index = new Map(doc.atoms.map((a, i) => [a.id, i + 1]));
  for (const b of doc.bonds)
    lines.push(
      `${int(index.get(b.begin)!)}${int(index.get(b.end)!)}${int(b.order)}${int({ wedge: 1, hash: 6, wavy: 4, plain: 0 }[b.stereo])}  0  0  0`,
    );
  for (const kind of ["CHG", "ISO", "RAD"]) {
    const pairs = doc.atoms.flatMap((a, i) => {
      const v =
        kind === "CHG"
          ? a.charge
          : kind === "ISO"
            ? a.isotope
            : (
                { singlet: 1, doublet: 2, triplet: 3 } as Record<string, number>
              )[a.radical ?? ""];
      return v ? [[i + 1, v]] : [];
    });
    for (let offset = 0; offset < pairs.length; offset += 8) {
      const part = pairs.slice(offset, offset + 8);
      lines.push(
        `M  ${kind}${int(part.length)}${part.map(([a, v]) => int(a, 4) + int(v, 4)).join("")}`,
      );
    }
  }
  doc.atoms.forEach((a, i) => {
    if (a.element === "X")
      lines.push(`M  ALS${int(i + 1, 4)}  6 F F   Cl  Br  I   At  Ts  `);
  });
  lines.push("M  END");
  return lines.join("\n") + "\n";
}
export function readMOL(text: string, title = "导入结构") {
  const lines = text.replace(/\r/g, "").split("\n"),
    field = (s: string, a: number, b: number) => s.slice(a, b).trim();
  if (lines.length >= 4 && lines[3].includes("V3000")) return readV3000(text,title);
  if (lines.length < 4)
    throw Error("需要有效MOL/SDF V2000或V3000。");
  const na = Number(field(lines[3], 0, 3)),
    nb = Number(field(lines[3], 3, 6));
  if (
    ![na, nb].every((n) => Number.isInteger(n) && n >= 0 && n <= 999) ||
    lines.length < 4 + na + nb ||
    !text.includes("M  END")
  )
    throw Error("MOL计数或文件长度无效。");
  const doc = newDrawing(title);
  for (const line of lines.slice(4, 4 + na)) {
    const x = Number(field(line, 0, 10)),
      y = Number(field(line, 10, 20)),
      z = Number(field(line, 20, 30)),
      a = atom(x * 24, -y * 24, field(line, 31, 34));
    if (["*","A","Q","R#","L"].includes(a.element)) {
      const label = a.element; a.element = "X"; a.query = { type:"MOLQuery", label };
    }
    const parity = Number(field(line,39,42));
    if (parity) a.atomParity = parity;
    const code = Number(field(line, 36, 39));
    a.charge =
      ({ 1: 3, 2: 2, 3: 1, 5: -1, 6: -2, 7: -3 } as Record<number, number>)[
        code
      ] ?? 0;
    if (code === 4) a.radical = "doublet";
    const map = Number(field(line, 60, 63));
    if (map) a.mapNumber = map;
    if (lines[1].includes("3D") || z) a.position = [x, y, z];
    const diff = Number(field(line, 34, 36));
    if (diff) {
      const nominal: Record<string, number> = {
        H: 1,
        C: 12,
        N: 14,
        O: 16,
        F: 19,
        B: 11,
        Si: 28,
        P: 31,
        S: 32,
        Cl: 35,
        Br: 79,
        I: 127,
      };
      if (nominal[a.element]) a.isotope = nominal[a.element] + diff;
      else doc.warnings.push(`${a.element} 质量差字段未解析，请核对同位素。`);
    }
    doc.atoms.push(a);
  }
  for (const line of lines.slice(4 + na, 4 + na + nb)) {
    const a = Number(field(line, 0, 3)) - 1,
      b = Number(field(line, 3, 6)) - 1,
      order = Number(field(line, 6, 9)),
      stereo =
        ({ 1: "wedge", 6: "hash", 4: "wavy" } as const)[
          Number(field(line, 9, 12)) as 1 | 6 | 4
        ] ?? "plain";
    if (!doc.atoms[a] || !doc.atoms[b]) throw Error("MOL键端点无效。");
    const edge = bond(doc.atoms[a].id, doc.atoms[b].id, [1,2,3,4].includes(order) ? order : 1, stereo);
    if (![1,2,3,4].includes(order)) edge.queryOrder = ({5:"singleOrDouble",6:"singleOrAromatic",7:"doubleOrAromatic",8:"any"} as Record<number,string>)[order] ?? `mol:${order}`;
    doc.bonds.push(edge);
  }
  for (const line of lines.slice(4 + na + nb)) {
    if (line.trim() === "M  END") break;
    const f = line.trim().split(/\s+/);
    if (["CHG", "ISO", "RAD"].includes(f[1]))
      for (let i = 0; i < Number(f[2]); i++) {
        const a = doc.atoms[Number(f[3 + i * 2]) - 1],
          v = Number(f[4 + i * 2]);
        if (!a || !Number.isFinite(v)) throw Error("MOL属性字段无效。");
        if (f[1] === "CHG") a.charge = v;
        else if (f[1] === "ISO") a.isotope = v;
        else
          a.radical = (
            { 1: "singlet", 2: "doublet", 3: "triplet" } as Record<
              number,
              string
            >
          )[v];
      }
    else if (f[1] === "ALS") {
      const a = doc.atoms[Number(f[2]) - 1];
      if (!a || Number(f[3]) !== f.slice(5).length) throw Error("MOL查询元素列表无效。");
      const elements = f.slice(5).map((s) => ELEMENTS.indexOf(s) + 1);
      a.element = "X";
      a.query = { type:"ElementList", label:`${f[4] === "T" ? "NOT " : ""}[${f.slice(5).join(",")}]`, elements, negated:f[4] === "T" };
    } else if (line.trim())
      doc.warnings.push(`未保留MOL扩展属性：${line.slice(0, 40)}`);
  }
  readSDFProperties(doc,lines);
  const result = rememberExchange(validateDrawing(doc), "mol", lines.slice(0,lines.findIndex((l)=>l.trim()==="M  END")+1).join("\n")+"\n");
  if (doc.warnings.length) result.exchange!.opaque = [...doc.warnings];
  return result;
}

import { ELEMENTS } from "./fileUtilities";
export function readSDFProperties(doc: ChemicalDrawing, lines: string[]) {
  const properties: Record<string,string> = {};
  let key: string | undefined, value: string[] = [];
  const flush = () => { if (key) properties[key] = value.join("\n").replace(/\n+$/, ""); };
  for (const line of lines.slice(lines.findIndex((l) => l.trim() === "M  END") + 1)) {
    const match = line.match(/^>.*?<([^>]+)>/);
    if (match) { flush(); key = match[1]; value = []; }
    else if (line.trim() === "$$$$") break;
    else if (key) value.push(line);
  }
  flush(); if (Object.keys(properties).length) doc.properties = properties;
}
export function writeSDF(doc: ChemicalDrawing, threeD = false): string {
  const fields = Object.entries(doc.properties ?? {}).map(([key,value]) => {
    if (!key || /[<>\r\n]/.test(key)) throw Error("SDF字段名无效。");
    return `>  <${key}>\n${value}\n\n`;
  }).join("");
  return writeMOL(doc, threeD) + fields + "$$$$\n";
}
