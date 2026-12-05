import { atom, bond, newDrawing, validateDrawing, type ChemicalDrawing } from "./types";
import { ELEMENTS } from "./fileUtilities";
import { rememberExchange } from "./exchangeSource";
import { APP_NAME } from "../../shared/brand";

export function molProgramLine(threeD: boolean) {
  // CTfile's program field occupies eight columns and precedes the fixed-position dimension.
  return "  " + APP_NAME.slice(0, 8).padEnd(8) + "          " + (threeD ? "3D" : "2D");
}

const queryTypes: Record<string, number> = { singleOrDouble:5, singleOrAromatic:6, doubleOrAromatic:7, any:8, dative:9, hydrogen:10 };
export function writeV3000(doc: ChemicalDrawing, threeD = false): string {
  validateDrawing(doc);
  if (threeD && doc.atoms.some((a) => !a.position)) throw Error("请先生成真实三维构象。");
  const ids = new Map(doc.atoms.map((a,i) => [a.id,i+1]));
  const lines = [doc.title.replace(/\n/g," "), molProgramLine(threeD), "", "  0  0  0     0  0            999 V3000"];
  const put = (line: string) => {
    // Continuations are folded by the V3000 reader, keeping the physical line short enough for other chemistry tools.
    while (line.length > 70) {
      let end = line.lastIndexOf(" ",69); if (end < 1) end = 69;
      lines.push(`M  V30 ${line.slice(0,end+1)}-`); line = line.slice(end+1);
    }
    lines.push(`M  V30 ${line}`);
  };
  put("BEGIN CTAB"); put(`COUNTS ${doc.atoms.length} ${doc.bonds.length} 0 0 0`); put("BEGIN ATOM");
  for (const a of doc.atoms) {
    let symbol = a.element;
    if (a.query?.elements) symbol = `${a.query.negated ? "NOT " : ""}[${a.query.elements.map((n) => ELEMENTS[n-1]).join(",")}]`;
    else if (a.query) {
      if (!["*","A","Q","R#"].includes(a.query.label)) throw Error(`查询标签「${a.query.label}」没有确定的MOL语义，请保存CDXML/CDX/JSON。`);
      symbol = a.query.label;
    } else if (symbol === "X") symbol = "[F,Cl,Br,I,At,Ts]";
    const p = threeD ? a.position! : [a.x/24,-a.y/24,0];
    const fields = [ids.get(a.id),symbol,...p.map((n) => Number(n.toFixed(6))),a.mapNumber ?? 0];
    if (a.charge) fields.push(`CHG=${a.charge}`);
    if (a.isotope) fields.push(`MASS=${a.isotope}`);
    if (a.radical) fields.push(`RAD=${({singlet:1,doublet:2,triplet:3} as Record<string,number>)[a.radical]}`);
    if (a.atomParity) fields.push(`CFG=${a.atomParity}`);
    if (a.hydrogenCount !== undefined) fields.push(`HCOUNT=${a.hydrogenCount === 0 ? -1 : a.hydrogenCount}`);
    put(fields.join(" "));
  }
  put("END ATOM"); put("BEGIN BOND");
  doc.bonds.forEach((b,i) => {
    const order = b.queryOrder ? queryTypes[b.queryOrder] : b.order;
    if (!order) throw Error("此特殊键无法无损写为MOL，改用原格式或JSON。");
    const cfg = {plain:0,wedge:1,wavy:2,hash:3}[b.stereo];
    put(`${i+1} ${order} ${ids.get(b.begin)} ${ids.get(b.end)}${cfg ? ` CFG=${cfg}` : ""}`);
  });
  put("END BOND");
  const groups = new Map<string, number[]>();
  for (const a of doc.atoms) {
    const kind = a.enhancedStereo;
    if (!kind || kind === "unknown") continue;
    const key = kind === "absolute" ? "MDLV30/STEABS" : `MDLV30/${kind === "and" ? "STERAC" : "STEREL"}${a.enhancedStereoGroup ?? 1}`;
    groups.set(key,[...(groups.get(key) ?? []),ids.get(a.id)!]);
  }
  if (groups.size) {
    put("BEGIN COLLECTION"); for (const [key, atoms] of groups) put(`${key} ATOMS=(${atoms.length} ${atoms.join(" ")})`); put("END COLLECTION");
  }
  put("END CTAB"); lines.push("M  END"); return lines.join("\n")+"\n";
}

export function readV3000(text: string, title: string): ChemicalDrawing {
  const physical = text.replace(/\r/g,"").split("\n"), records: string[] = [];
  let pending = "";
  for (const line of physical) {
    if (!line.startsWith("M  V30 ")) continue;
    const raw = line.slice(7), continued = raw.endsWith("-");
    pending += continued ? raw.slice(0,-1) : raw;
    if (!continued) { records.push(pending); pending = ""; }
  }
  if (pending || !records.includes("BEGIN CTAB") || !records.includes("END CTAB") || !physical.some((l) => l.trim() === "M  END")) throw Error("MOL V3000内容不完整。");
  const tokens = (s: string) => s.match(/(?:NOT\s+)?\[[^\]]+\]|[^\s=]+=\([^)]*\)|[^\s=]+="(?:[^"]|"")*"|"(?:[^"]|"")*"|[^\s]+/g) ?? [];
  const doc = newDrawing(title), ids = new Map<number,string>();
  let section = "", counts: number[] | undefined;
  for (const line of records) {
    const f = tokens(line);
    if (f[0] === "BEGIN") { section = f[1]; continue; }
    if (f[0] === "END") { section = ""; continue; }
    if (f[0] === "COUNTS") { counts = f.slice(1,3).map(Number); continue; }
    const properties = Object.fromEntries(f.slice(section === "ATOM" ? 6 : 4).filter((s) => s.includes("=")).map((s) => { const i=s.indexOf("="); return [s.slice(0,i),s.slice(i+1)]; }));
    if (section === "ATOM") {
      const index = Number(f[0]), p = f.slice(2,5).map(Number), symbol = f[1];
      if (!Number.isInteger(index) || index < 1 || ids.has(index) || p.length !== 3 || !p.every(Number.isFinite)) throw Error("V3000原子ID或坐标无效。");
      const a = atom(p[0]*24,-p[1]*24,symbol);
      if (symbol.startsWith("[") || symbol.startsWith("NOT ")) {
        const list = symbol.replace(/^NOT\s+/,"").replace(/^\[|\]$/g,"").split(",");
        a.element = "X"; a.query = {type:"ElementList",label:symbol,elements:list.map((s) => ELEMENTS.indexOf(s)+1),negated:symbol.startsWith("NOT ")};
      } else if (["*","A","Q","R#","X"].includes(symbol)) {
        a.element = "X"; a.query = {type:"MOLQuery",label:symbol};
      }
      a.charge = Number(properties.CHG ?? 0);
      a.isotope = properties.MASS ? Number(properties.MASS) : undefined;
      a.radical = ({1:"singlet",2:"doublet",3:"triplet"} as Record<number,string>)[Number(properties.RAD)];
      a.mapNumber = Number(f[5]) || undefined;
      a.atomParity = properties.CFG ? Number(properties.CFG) : undefined;
      if (properties.HCOUNT && properties.HCOUNT !== "0") a.hydrogenCount = Number(properties.HCOUNT) === -1 ? 0 : Number(properties.HCOUNT);
      if (physical[1]?.includes("3D") || p[2]) a.position = p;
      doc.atoms.push(a); ids.set(index,a.id);
    } else if (section === "BOND") {
      const order = Number(f[1]), begin = ids.get(Number(f[2])), end = ids.get(Number(f[3]));
      if (!begin || !end || !Number.isInteger(order)) throw Error("V3000键端点或类型无效。");
      const cfg = Number(properties.CFG), stereo = ({1:"wedge",2:"wavy",3:"hash"} as const)[cfg as 1|2|3] ?? "plain";
      const b = bond(begin,end,[1,2,3,4].includes(order) ? order : 1, order === 1 ? stereo : "plain");
      if (![1,2,3,4].includes(order)) b.queryOrder = Object.entries(queryTypes).find(([,n]) => n === order)?.[0] ?? `mol:${order}`;
      doc.bonds.push(b);
    } else if (section === "COLLECTION") {
      const match = line.match(/^MDLV30\/(STEABS|STERAC\d+|STEREL\d+)\s+ATOMS=\((\d+)\s+([\d\s]+)\)$/);
      if (!match) { doc.warnings.push("V3000扩展集合保留在原文件中，未作为可编辑结构解释。"); continue; }
      const atoms = match[3].trim().split(/\s+/).map(Number);
      if (atoms.length !== Number(match[2]) || atoms.some((n) => !ids.has(n))) throw Error("V3000立体集合引用无效。");
      for (const id of atoms) {
        const a = doc.atoms.find((a) => a.id === ids.get(id))!;
        a.enhancedStereo = match[1] === "STEABS" ? "absolute" : match[1].startsWith("STERAC") ? "and" : "or";
        if (a.enhancedStereo !== "absolute") a.enhancedStereoGroup = Number(match[1].match(/\d+$/)![0]);
      }
    } else if (["SGROUP","LINKNODE","OBJ3D"].includes(section)) doc.warnings.push(`V3000 ${section}图形扩展保留在原文件中，未解释为确定结构。`);
  }
  if (!counts || counts[0] !== doc.atoms.length || counts[1] !== doc.bonds.length) throw Error("V3000原子/键计数不符。");
  // Keep SDF numeric and descriptive fields with the imported record.
  const fields: Record<string,string> = {}; let key: string | undefined, value: string[] = [];
  const flush = () => { if(key) fields[key] = value.join("\n").replace(/\n+$/,""); };
  for(const line of physical.slice(physical.findIndex((l) => l.trim() === "M  END")+1)) {
    const m = line.match(/^>.*?<([^>]+)>/); if(m){flush(); key=m[1]; value=[];} else if(line.trim()==="$$$$") break; else if(key) value.push(line);
  }
  flush(); if(Object.keys(fields).length) doc.properties=fields;
  const result = rememberExchange(validateDrawing(doc), "mol", physical.slice(0,physical.findIndex((l)=>l.trim()==="M  END")+1).join("\n")+"\n");
  if (doc.warnings.length) result.exchange!.opaque = [...doc.warnings];
  return result;
}
