import {
  atom,
  bond,
  newDrawing,
  uid,
  validateDrawing,
  type ChemicalDrawing,
  type DrawAnnotation,
} from "./types";
import { kekuleOrders } from "./editing";
import { ELEMENTS } from "./fileUtilities";
import { assertExchangeCompatible, decodeBytes, encodeBytes, exchangeIDs, originalExchange, rememberExchange } from "./exchangeSource";
import { mergeCDXSource } from "./cdxPreservation";
import { queryBondFromCDX, queryBondToCDX } from "./queryBonds";
/** Standard little endian CDX object/property codec. Unsupported embedded objects are reported. */
export function writeCDX(doc: ChemicalDrawing) {
  validateDrawing(doc);
  assertExchangeCompatible(doc, "cdx");
  const original = originalExchange(doc, "cdx");
  if (original !== undefined) return decodeBytes(original);
  const out: number[] = [
    ...new TextEncoder().encode("VjCD0100"),
    4,
    3,
    2,
    1,
    ...Array(10).fill(0),
  ];
  const u16 = (v: number) => [v & 255, (v >> 8) & 255],
    u32 = (v: number) => [
      v & 255,
      (v >> 8) & 255,
      (v >> 16) & 255,
      (v >> 24) & 255,
    ],
    fixed = (v: number) => u32(Math.round(v * 65536));
  const obj = (tag: number, id: number) => out.push(...u16(tag), ...u32(id)),
    prop = (tag: number, bytes: number[]) => {
      out.push(...u16(tag), ...(bytes.length < 65535 ? u16(bytes.length) : [...u16(65535), ...u32(bytes.length)]));
      for (const byte of bytes) out.push(byte);
    },
    end = () => out.push(0, 0);
  const text = (s: string) => [
    ...u16(1),
    ...u16(0),
    ...u16(32766),
    ...u16(0),
    ...u16(240),
    ...u16(0),
    ...new TextEncoder().encode(s),
  ];
  const { ids, allocate } = exchangeIDs(doc), orders = kekuleOrders(doc);
  obj(0x8000, 0);
  prop(0x100, [
    ...u16(0),
    ...u16(1),
    ...u16(32766),
    ...u16(65001),
    ...u16(5),
    ...new TextEncoder().encode("Arial"),
  ]);
  prop(8, text(doc.title));
  prop(0x805, fixed(36));
  obj(0x8001, allocate());
  obj(0x8003, allocate());
  doc.atoms.forEach((a) => {
    obj(0x8004, ids.get(a.id)!);
    prop(0x200, [...fixed(a.y), ...fixed(a.x)]);
    prop(0x402, u16(a.element === "X" ? 6 : ELEMENTS.indexOf(a.element) + 1));
    if (a.query) {
      prop(0x400, u16(a.query.elements ? 2 : 0));
      if (a.query.elements) prop(0x403, [...u16(a.query.negated ? -a.query.elements.length : a.query.elements.length), ...a.query.elements.flatMap(u16)]);
      obj(0x8006, allocate()); prop(0x700, text(a.query.label)); end();
    } else if (a.element === "X") {
      prop(0x400, u16(2));
      prop(0x403, [...u16(6), ...[9, 17, 35, 53, 85, 117].flatMap(u16)]);
    }
    if (a.charge) prop(0x421, [a.charge & 255]);
    if (a.isotope) prop(0x420, u16(a.isotope));
    if (a.hydrogenCount !== undefined) prop(0x42b, u16(a.hydrogenCount));
    if (a.mapNumber !== undefined) prop(0x4005, u16(a.mapNumber));
    if (a.cipStereo) prop(0x437, [({ R:2, S:3, r:4, s:5, unspecified:6 } as Record<string,number>)[a.cipStereo] ?? 0]);
    if (a.enhancedStereo) prop(0x446, [({ unknown:0, absolute:2, or:3, and:4 } as Record<string,number>)[a.enhancedStereo]]);
    if (a.enhancedStereoGroup !== undefined) prop(0x447, u16(a.enhancedStereoGroup));
    if (a.groupID) prop(0x4001, [...new TextEncoder().encode(a.groupID)]);
    if (a.radical)
      prop(0x422, [
        ({ singlet: 1, doublet: 2, triplet: 3 } as Record<string, number>)[
          a.radical
        ],
      ]);
    end();
  });
  doc.bonds.forEach((b) => {
    obj(0x8005, ids.get(b.id)!);
    prop(0x604, u32(ids.get(b.begin)!));
    prop(0x605, u32(ids.get(b.end)!));
    prop(
      0x600,
      u16(b.queryOrder ? queryBondToCDX(b.queryOrder) :
        ({ 1: 1, 2: 2, 3: 4 } as Record<number, number>)[
          b.order === 4 ? (orders.get(b.id) ?? 1) : b.order
        ],
      ),
    );
    prop(0x601, u16({ plain: 0, wedge: 6, hash: 3, wavy: 8 }[b.stereo]));
    if (b.cipStereo) prop(0x60a, [({ E:2, Z:3 } as Record<string,number>)[b.cipStereo] ?? 0]);
    if (b.order === 4) prop(0x4003, [1]);
    end();
  });
  end();
  doc.annotations.forEach((a) => {
    obj(a.kind === "text" ? 0x8006 : 0x8007, ids.get(a.id)!);
    if (a.groupID) prop(0x4001, [...new TextEncoder().encode(a.groupID)]);
    if (a.kind === "text") {
      prop(0x200, [...fixed(a.y), ...fixed(a.x)]);
      prop(0x700, text(a.text));
    } else if (a.kind === "plus") {
      prop(0xa00, u16(7));
      prop(0xa07, u16(8));
      prop(0x200, [...fixed(a.y), ...fixed(a.x)]);
    } else {
      prop(0x204, [
        ...fixed(a.endY),
        ...fixed(a.endX),
        ...fixed(a.y),
        ...fixed(a.x),
      ]);
      prop(0xa00, u16(1));
      prop(
        0xa02,
        u16({ full: 2, equilibrium: 8, retro: 32, none: 0 }[a.arrowStyle]),
      );
    }
    end();
  });
  if (doc.reaction) {
    const r = doc.reaction;
    obj(0x800d, allocate());
    obj(0x800e, allocate());
    prop(
      0xc01,
      r.reactantAtomIDs.flatMap((id) => u32(ids.get(id)!)),
    );
    prop(
      0xc02,
      r.productAtomIDs.flatMap((id) => u32(ids.get(id)!)),
    );
    prop(
      0xc05,
      r.agentAtomIDs.flatMap((id) => u32(ids.get(id)!)),
    );
    const reactantMaps = new Map(
      doc.atoms
        .filter((a) => r.reactantAtomIDs.includes(a.id) && a.mapNumber)
        .map((a) => [a.mapNumber!, ids.get(a.id)!]),
    );
    const productMaps = new Map(
      doc.atoms
        .filter((a) => r.productAtomIDs.includes(a.id) && a.mapNumber)
        .map((a) => [a.mapNumber!, ids.get(a.id)!]),
    );
    const pairs = [...reactantMaps.keys()]
      .filter((n) => productMaps.has(n))
      .sort((a, b) => a - b)
      .flatMap((n) => [
        ...u32(reactantMaps.get(n)!),
        ...u32(productMaps.get(n)!),
      ]);
    if (pairs.length) prop(0xc00, pairs);
    if (r.arrowID) {
      const i = doc.annotations.findIndex((a) => a.id === r.arrowID);
      if (i >= 0) prop(0xc04, u32(ids.get(r.arrowID)!));
    }
    if (r.conditions) prop(0x4000, [...new TextEncoder().encode(r.conditions)]);
    end();
    end();
  }
  end();
  end();
  const generated = new Uint8Array(out);
  return doc.exchange?.format === "cdx" ? mergeCDXSource(decodeBytes(doc.exchange.content), generated) : generated;
}
interface CDXNode {
  tag: number;
  id: number;
  props: Map<number, Uint8Array>;
  children: CDXNode[];
}
export function readCDX(bytes: Uint8Array, title: string) {
  if (
    new TextDecoder().decode(bytes.slice(0, 8)) !== "VjCD0100" ||
    bytes.length < 28
  )
    throw Error("不是有效CDX文件。");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 22,
    total = 0;
  const take = (n: number) => {
    if (offset + n > bytes.length) throw Error("CDX文件截断。");
    const v =
      n === 2 ? view.getUint16(offset, true) : view.getUint32(offset, true);
    offset += n;
    return v;
  };
  const parse = (tag: number, depth: number, explicitID = true): CDXNode => {
    if (depth > 64 || ++total > 20000) throw Error("CDX对象过多或嵌套过深。");
    const node: CDXNode = {
      tag,
      id: explicitID ? take(4) : 0,
      props: new Map(),
      children: [],
    };
    while (offset < bytes.length) {
      const t = take(2);
      if (!t) return node;
      if (t & 0x8000) node.children.push(parse(t, depth + 1));
      else {
        let size = take(2);
        if (size === 65535) size = take(4);
        if (offset + size > bytes.length || size > 16 * 1024 * 1024)
          throw Error("CDX属性长度无效。");
        node.props.set(t, bytes.slice(offset, offset + size));
        offset += size;
      }
    }
    throw Error("CDX对象未结束。");
  };
  const tag = take(2);
  let root: CDXNode;
  if (tag === 0x8000) root = parse(tag, 0);
  else if (bytes.slice(22, 28).every((v) => !v)) {
    offset = 28;
    root = parse(0x8000, 0, false);
  } else throw Error("CDX头无效。");
  const uint = (b: Uint8Array | undefined, n = 2, at = 0) =>
    b && b.length >= at + n
      ? n === 1
        ? b[at]
        : n === 2
          ? new DataView(b.buffer, b.byteOffset).getUint16(at, true)
          : new DataView(b.buffer, b.byteOffset).getUint32(at, true)
      : undefined;
  const xy = (b: Uint8Array | undefined, at: number) =>
    b && b.length >= at + 4
      ? new DataView(b.buffer, b.byteOffset).getInt32(at, true) / 65536
      : 0;
  const doc = newDrawing(title),
    nodes: CDXNode[] = [],
    edges: CDXNode[] = [],
    notes: CDXNode[] = [],
    ids = new Map<number, string>(),
    fragmentIDs = new Map<number, number[]>(),
    noteIDs = new Map<number, string>();
  const wrappers = new Map<number, { node: CDXNode; targets: number[]; members: number[] }>();
  const external = new Set<number>();
  const charsets = new Map<number,number>();
  const fonts = root.props.get(0x100);
  if (fonts && fonts.length >= 4) {
    let p = 4;
    for (let i = 0; i < (uint(fonts,2,2) ?? 0) && p + 6 <= fonts.length; i++) {
      const id = uint(fonts,2,p)!, charset = uint(fonts,2,p+2)!, length = uint(fonts,2,p+4)!;
      if (p + 6 + length > fonts.length) break;
      charsets.set(id,charset); p += 6 + length;
    }
  }
  const descendants = (node: CDXNode): CDXNode[] => [node, ...node.children.flatMap(descendants)];
  const idList = (b: Uint8Array | undefined) => b ? Array.from({ length: Math.floor(b.length / 4) }, (_, i) => uint(b, 4, i * 4)!) : [];
  const styledText = (node: CDXNode) => {
    const text = node.props.get(0x709) ?? node.props.get(0x700);
    if (!text) return "";
    const begin = 2 + (uint(text) ?? 0) * 10;
    if (begin > text.length) return "";
    const encoding = node.props.has(0x709) ? "utf-8" : ({65001:"utf-8",1252:"windows-1252",10000:"macintosh",936:"gbk",950:"big5",932:"shift_jis",949:"euc-kr",1251:"windows-1251"} as Record<number,string>)[charsets.get(uint(text,2,4) ?? 0) ?? -1];
    if (encoding) return new TextDecoder(encoding).decode(text.subarray(begin));
    try { return new TextDecoder("utf-8", { fatal: true }).decode(text.subarray(begin)); }
    catch { return new TextDecoder("windows-1252").decode(text.subarray(begin)); }
  };
  let step: CDXNode | undefined;
  const collect = (node: CDXNode, group?: string): number[] => {
    if (node.tag === 0x8004) {
      const type = uint(node.props.get(0x400)) ?? 1;
      if (type === 12) { external.add(node.id); return []; }
      const nested = node.children.find((c) => c.tag === 0x8003);
      if ([4,5].includes(type) && nested) {
        const children = descendants(nested), points = children.filter((c) => c.tag === 0x8004 && uint(c.props.get(0x400)) === 12);
        const order = idList(nested.props.get(0x505));
        const targets = (order.length ? order : points.map((c) => c.id)).map((id) => {
          const edge = children.find((c) => c.tag === 0x8005 && [uint(c.props.get(0x604),4), uint(c.props.get(0x605),4)].includes(id));
          if (!edge) return -1;
          const a = uint(edge.props.get(0x604),4)!, b = uint(edge.props.get(0x605),4)!;
          return a === id ? b : a;
        });
        if (targets.length && targets.every((id) => id >= 0)) {
          const members = collect(nested, group); wrappers.set(node.id, { node, targets, members });
          fragmentIDs.set(node.id, members); return members;
        }
        doc.warnings.push("嵌套缩写缺少明确连接点，保留为查询标签。");
      }
      if (type !== 1 && type !== 2) {
        doc.warnings.push("查询/未定义缩写按原标签保留，不作为确定分子参与计算。");
      }
      if (nodes.some((n) => n.id === node.id)) {
        throw Error("CDX原子ID重复。");
      }
      if (!node.props.has(0x200)) {
        doc.warnings.push("缺少坐标的CDX节点保留在源文件中。");
        return [];
      }
      if (group) node.props.set(0x4001, new TextEncoder().encode(group));
      nodes.push(node);
      return [node.id];
    }
    if (node.tag === 0x8005) {
      edges.push(node);
      return [];
    }
    if ([0x8006, 0x8007, 0x8021].includes(node.tag)) {
      if (group) node.props.set(0x4001, new TextEncoder().encode(group));
      notes.push(node);
      return [];
    }
    if (node.tag === 0x800e && !step) step = node;
    if (![0x8000, 0x8001, 0x8002, 0x8003, 0x800d, 0x800e].includes(node.tag))
      doc.warnings.push(`未保留CDX对象0x${node.tag.toString(16)}。`);
    const groupID =
      node.tag === 0x8002
        ? (group ??
          (node.props.has(0x4001)
            ? new TextDecoder().decode(node.props.get(0x4001))
            : uid()))
        : group;
    const nested = node.children.flatMap((c) => collect(c, groupID));
    if ([0x8002, 0x8003].includes(node.tag)) fragmentIDs.set(node.id, nested);
    return nested;
  };
  collect(root);
  const allObjects = new Map<number, CDXNode>();
  const remember = (n: CDXNode) => {
    allObjects.set(n.id, n);
    n.children.forEach(remember);
  };
  remember(root);
  const propertyIDs = (s: CDXNode | undefined, tag: number) => {
    const b = s?.props.get(tag);
    return b
      ? Array.from(
          { length: Math.floor(b.length / 4) },
          (_, i) => uint(b, 4, i * 4)!,
        )
      : [];
  };
  const conditionIDs = new Set<number>();
  const markCondition = (id: number) => {
    conditionIDs.add(id);
    allObjects.get(id)?.children.forEach((n) => markCondition(n.id));
  };
  [...propertyIDs(step, 0xc05), ...propertyIDs(step, 0xc06)].forEach(
    markCondition,
  );
  const conditions: string[] = [];
  for (const n of nodes) {
    const p = n.props,
      a = atom(
        xy(p.get(0x200), 4),
        xy(p.get(0x200), 0),
        ELEMENTS[(uint(p.get(0x402)) ?? 6) - 1],
      );
    a.exchangeID = String(n.id);
    if (ids.has(n.id)) throw Error("CDX原子ID重复。");
    const nodeType = uint(p.get(0x400)) ?? 1;
    if ([2,3].includes(nodeType)) {
      const raw = p.get(0x403), count = raw && raw.length >= 2 ? new DataView(raw.buffer, raw.byteOffset).getInt16(0,true) : 0;
      const elements = Array.from({ length: Math.abs(count) }, (_, i) => uint(raw,2,2+i*2)).filter((n): n is number => !!n);
      if (
        p.get(0x403)?.length === 14 &&
        Array.from({ length: 6 }, (_, i) => uint(p.get(0x403), 2, 2 + i * 2))
          .sort((a, b) => a! - b!)
          .join() === "9,17,35,53,85,117"
      )
        a.element = "X";
      else {
        a.element = "X";
        a.query = { type: "ElementList", label: n.children.filter((c) => c.tag === 0x8006).map(styledText).join("") || `${count < 0 ? "NOT " : ""}[${elements.map((n) => ELEMENTS[n-1]).join(",")}]`, elements: elements.length ? elements : undefined, negated: count < 0 };
      }
    } else if (![1].includes(nodeType)) {
      a.element = "X";
      a.query = { type: "Unspecified", label: n.children.filter((c) => c.tag === 0x8006).map(styledText).join("") || "?" };
    }
    const charge = p.get(0x421);
    if (charge)
      a.charge =
        charge.length === 1
          ? new DataView(charge.buffer, charge.byteOffset).getInt8(0)
          : new DataView(charge.buffer, charge.byteOffset).getInt32(0, true);
    a.isotope = uint(p.get(0x420));
    if (a.isotope === 0) a.isotope = undefined;
    a.hydrogenCount = uint(p.get(0x42b));
    a.mapNumber = uint(p.get(0x4005));
    a.cipStereo = ({ 2:"R", 3:"S", 4:"r", 5:"s", 6:"unspecified" } as Record<number,string>)[uint(p.get(0x437),1) ?? 0];
    a.enhancedStereo = ({ 0:"unknown", 2:"absolute", 3:"or", 4:"and" } as Record<number,string>)[uint(p.get(0x446),1) ?? -1];
    a.enhancedStereoGroup = uint(p.get(0x447));
    a.radical = (
      { 1: "singlet", 2: "doublet", 3: "triplet" } as Record<number, string>
    )[uint(p.get(0x422), 1) ?? 0];
    if (p.has(0x4001)) a.groupID = new TextDecoder().decode(p.get(0x4001));
    doc.atoms.push(a);
    ids.set(n.id, a.id);
  }
  const target = (id: number, edgeID?: number, depth = 0): number => {
    if (depth > 20) throw Error("CDX缩写连接递归过深。");
    const w = wrappers.get(id); if (!w) return id;
    const order = idList(w.node.props.get(0x431));
    const index = w.targets.length === 1 ? 0 : Math.max(0, order.indexOf(edgeID ?? -1));
    return target(w.targets[index], edgeID, depth + 1);
  };
  // Nested fragment geometry lives in its own coordinate system. Align the attachment atom to its visible nickname.
  for (const w of wrappers.values()) {
    const root = doc.atoms.find((a) => a.id === ids.get(target(w.node.id)));
    if (!root) continue;
    const x = xy(w.node.props.get(0x200),4), y = xy(w.node.props.get(0x200),0);
    const dx = x-root.x, dy = y-root.y;
    for (const id of w.members) { const a = doc.atoms.find((a) => a.id === ids.get(id)); if (a) { a.x += dx; a.y += dy; } }
    delete root.hydrogenCount;
    ids.set(w.node.id, root.id);
  }
  for (const n of edges) {
    const p = n.props;
    const sourceA = uint(p.get(0x604),4) ?? -1, sourceB = uint(p.get(0x605),4) ?? -1;
    if (external.has(sourceA) || external.has(sourceB)) continue;
    let a = ids.get(target(sourceA,n.id)), b = ids.get(target(sourceB,n.id));
    if (!a || !b) {
      doc.warnings.push("连接未支持节点的键未导入。");
      continue;
    }
    const display = uint(p.get(0x601)) ?? 0,
      order = p.has(0x4003)
        ? 4
        : (
            { 1: 1, 2: 2, 4: 3, 128: 4 } as Record<
              number,
              number
            >
          )[uint(p.get(0x600)) ?? 1];
    const queryOrder = !order ? queryBondFromCDX(uint(p.get(0x600)) ?? 1) : undefined;
    if (queryOrder) doc.warnings.push("查询/特殊键以查询虚线保留，不作为确定键级。");
    if ([4, 7].includes(display)) [a, b] = [b, a];
    doc.bonds.push(
      bond(
        a,
        b,
        order ?? 1,
        [3, 4].includes(display)
          ? "hash"
          : [6, 7].includes(display)
            ? "wedge"
            : display === 8
              ? "wavy"
              : "plain",
      ),
    );
    const added = doc.bonds.at(-1)!;
    added.exchangeID = String(n.id);
    added.queryOrder = queryOrder;
    added.cipStereo = ({ 2:"E", 3:"Z" } as Record<number,string>)[uint(p.get(0x60a),1) ?? 0];
  }
  for (const n of [
    ...notes.filter((n) => n.tag !== 0x8021),
    ...notes.filter((n) => n.tag === 0x8021),
  ]) {
    const p = n.props,
      text = p.get(0x709) ?? p.get(0x700);
    let a: DrawAnnotation | undefined;
    if (text) {
      const begin = 2 + (uint(text) ?? 0) * 10;
      if (begin <= text.length) {
        const value = styledText(n);
        if (p.has(0x4004) || conditionIDs.has(n.id)) {
          if (value) conditions.push(value);
          continue;
        }
        a = {
          id: uid(),
          kind: "text",
          text: value,
          x: xy(p.get(0x200), 4),
          y: xy(p.get(0x200), 0),
          endX: 0,
          endY: 0,
          arrowStyle: "full",
        };
      }
    } else if (uint(p.get(0xa00)) === 7 && uint(p.get(0xa07)) === 8) {
      const p2 = p.get(0x200) ?? p.get(0x204);
      a = {
        id: uid(),
        kind: "plus",
        text: "",
        x: xy(p2, 4),
        y: xy(p2, 0),
        endX: 0,
        endY: 0,
        arrowStyle: "full",
      };
    } else if (
      n.tag === 0x8021 &&
      p.get(0x207)?.length === 12 &&
      p.get(0x208)?.length === 12
    )
      a = {
        id: uid(),
        kind: "arrow",
        text: "",
        x: xy(p.get(0x208), 0),
        y: xy(p.get(0x208), 4),
        endX: xy(p.get(0x207), 0),
        endY: xy(p.get(0x207), 4),
        arrowStyle: "full",
      };
    else if (uint(p.get(0xa00)) === 1 && p.get(0x204)?.length === 16)
      a = {
        id: uid(),
        kind: "arrow",
        text: "",
        x: xy(p.get(0x204), 12),
        y: xy(p.get(0x204), 8),
        endX: xy(p.get(0x204), 4),
        endY: xy(p.get(0x204), 0),
        arrowStyle:
          ({ 0: "none", 8: "equilibrium", 32: "retro" } as const)[
            (uint(p.get(0xa02)) ?? 2) as 0 | 8 | 32
          ] ?? "full",
      };
    if (a) {
      a.exchangeID = String(n.id);
      if (n.tag === 0x8021) {
        const legacy = notes.find(
          (old) => uint(old.props.get(0x13), 4) === n.id && noteIDs.has(old.id),
        );
        if (legacy) {
          noteIDs.set(n.id, noteIDs.get(legacy.id)!);
          continue;
        }
      }
      if (p.has(0x4001)) a.groupID = new TextDecoder().decode(p.get(0x4001));
      doc.annotations.push(a);
      noteIDs.set(n.id, a.id);
    } else doc.warnings.push("CDX高级图形未导入。");
  }
  if (step) {
    const s = step as CDXNode,
      objIDs = (tag: number) => {
        const b = s.props.get(tag);
        return b
          ? Array.from(
              { length: Math.floor(b.length / 4) },
              (_, i) => uint(b, 4, i * 4)!,
            )
          : [];
      },
      resolve = (tag: number) => [
        ...new Set(
          objIDs(tag)
            .flatMap((id) => fragmentIDs.get(id) ?? [id])
            .map((id) => ids.get(id))
            .filter((id): id is string => !!id),
        ),
      ];
    const reactants = resolve(0xc01),
      products = resolve(0xc02),
      occupied = new Set([...reactants, ...products]);
    doc.reaction = {
      id: uid(),
      reactantAtomIDs: reactants,
      productAtomIDs: products,
      agentAtomIDs: [...new Set([...resolve(0xc05), ...resolve(0xc06)])].filter(
        (id) => !occupied.has(id),
      ),
      arrowID: objIDs(0xc04)
        .map((id) => noteIDs.get(id))
        .find(Boolean),
      conditions: s.props.has(0x4000)
        ? new TextDecoder().decode(s.props.get(0x4000))
        : conditions.join("\n"),
    };
    const pairs = objIDs(0xc00);
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const a = doc.atoms.find((a) => a.id === ids.get(pairs[i])),
        b = doc.atoms.find((a) => a.id === ids.get(pairs[i + 1]));
      if (a && !a.mapNumber) a.mapNumber = i / 2 + 1;
      if (b && !b.mapNumber) b.mapNumber = i / 2 + 1;
    }
  }
  doc.warnings = [...new Set(doc.warnings)];
  const result = rememberExchange(validateDrawing(doc), "cdx", encodeBytes(bytes), Math.max(0, ...allObjects.keys()));
  const opaque = [...allObjects.values()].filter((n) => [0x8008,0x8009,0x800a,0x8010,0x8016,0x8017].includes(n.tag)).map((n) => `0x${n.tag.toString(16)}`);
  if (opaque.length) result.exchange!.opaque = [...new Set(opaque)];
  return result;
}
