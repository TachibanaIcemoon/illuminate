/** Binary preservation is independent of chemistry interpretation. Unknown property payloads are never decoded or executed. */
interface Node { tag: number; id: number; props: Map<number, Uint8Array>; children: Node[] }
function parse(bytes: Uint8Array): Node {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 22, count = 0;
  const take = (n: number) => {
    if (p + n > bytes.length) throw Error("CDX文件截断。");
    const value = n === 2 ? v.getUint16(p, true) : v.getUint32(p, true); p += n; return value;
  };
  const read = (tag: number, depth: number, explicit = true): Node => {
    if (depth > 64 || ++count > 20000) throw Error("CDX嵌套或对象数量超限。");
    const node: Node = { tag, id: explicit ? take(4) : 0, props: new Map(), children: [] };
    while (p < bytes.length) {
      const t = take(2); if (!t) return node;
      if (t & 0x8000) node.children.push(read(t, depth + 1));
      else {
        let size = take(2); if (size === 65535) size = take(4);
        if (size > 16 * 1024 * 1024 || p + size > bytes.length) throw Error("CDX属性长度无效。");
        node.props.set(t, bytes.slice(p, p + size)); p += size;
      }
    }
    throw Error("CDX对象未结束。");
  };
  const tag = take(2);
  if (tag === 0x8000) return read(tag, 0);
  if (bytes.slice(22, 28).every((b) => !b)) { p = 28; return read(0x8000, 0, false); }
  throw Error("CDX头无效。");
}
function encode(root: Node): Uint8Array {
  const out: number[] = [...new TextEncoder().encode("VjCD0100"), 4, 3, 2, 1, ...Array(10).fill(0)];
  const u16 = (v: number) => out.push(v & 255, (v >>> 8) & 255);
  const u32 = (v: number) => { u16(v); u16(v >>> 16); };
  const put = (n: Node) => {
    u16(n.tag); u32(n.id);
    for (const [tag, bytes] of n.props) {
      u16(tag); if (bytes.length < 65535) u16(bytes.length); else { u16(65535); u32(bytes.length); }
      for (const b of bytes) out.push(b);
    }
    n.children.forEach(put); u16(0);
  };
  put(root); return new Uint8Array(out);
}
const known = new Map<number, Set<number>>([
  [0x8004, new Set([0x200,0x400,0x402,0x403,0x420,0x421,0x422,0x42b,0x437,0x446,0x447,0x4001,0x4005])],
  [0x8005, new Set([0x600,0x601,0x604,0x605,0x60a,0x4003])],
  [0x8006, new Set([0x200,0x700,0x709,0x4001])],
  [0x8007, new Set([0x200,0x204,0xa00,0xa02,0xa07,0x4001])],
]);
function mergeFontTables(old: Uint8Array | undefined, fresh: Uint8Array | undefined) {
  if (!old || !fresh) return fresh ?? old;
  if (old.length < 4 || fresh.length < 4) return fresh;
  const result = new Uint8Array(old.length + fresh.length - 4); result.set(old);
  result[2] = (old[2] + fresh[2]) & 255; result[3] = old[3] + fresh[3] + ((old[2] + fresh[2]) >>> 8);
  result.set(fresh.subarray(4), old.length); return result;
}
export function mergeCDXSource(source: Uint8Array, generated: Uint8Array): Uint8Array {
  const old = parse(source), fresh = parse(generated), byID = new Map<string, Node>();
  const visit = (node: Node, fn: (node: Node) => void) => { fn(node); node.children.forEach((n) => visit(n, fn)); };
  visit(old, (n) => { if (n.id) byID.set(`${n.tag}:${n.id}`, n); });
  visit(fresh, (n) => {
    const original = byID.get(`${n.tag}:${n.id}`), fields = known.get(n.tag);
    if (!original || !fields) return;
    for (const [tag, data] of original.props) if (!fields.has(tag) && tag !== 0x431) n.props.set(tag, data);
    // Labels are regenerated from the edited chemistry; opaque object tags stay with their owning atom.
    n.children.push(...original.children.filter((c) => ![0x8003,0x8004,0x8005,0x8006].includes(c.tag)));
  });
  const oldFont = old.props.get(0x100);
  for (const [tag, data] of old.props) if (tag !== 8 && tag !== 0x100) fresh.props.set(tag, data);
  const fonts = mergeFontTables(oldFont, fresh.props.get(0x100)); if (fonts) fresh.props.set(0x100, fonts);
  const page = fresh.children.find((n) => n.tag === 0x8001)!;
  const sourcePages = old.children.filter((n) => n.tag === 0x8001);
  const pages = new Map(sourcePages.map((p) => [p,{...p,props:new Map(p.props),children:[] as Node[]}]));
  const owners = new Map<string,Node>();
  for (const p of sourcePages) visit(p,(n) => { if(n.id)owners.set(`${n.tag}:${n.id}`,pages.get(p)!); });
  const ownerOf = (n:Node):Node|undefined => owners.get(`${n.tag}:${n.id}`) ?? n.children.map(ownerOf).find(Boolean);
  const fallback = pages.values().next().value ?? page;
  if (pages.size) {
    for(const n of page.children) (ownerOf(n) ?? fallback).children.push(n);
    fresh.children = [...fresh.children.filter((n) => n!==page),...pages.values()];
  }
  const retainOpaque = (n: Node, owner: Node) => {
    if (n.tag === 0x8001) owner = pages.get(n) ?? owner;
    if ([0x8000,0x8001,0x8002,0x8003].includes(n.tag)) n.children.forEach((child) => retainOpaque(child,owner));
    else if (![0x8004,0x8005,0x8006,0x8007,0x800d,0x800e,0x8021].includes(n.tag)) owner.children.push(n);
    else if (n.tag === 0x8007) {
      const code = n.props.get(0xa00), kind = code ? new DataView(code.buffer, code.byteOffset).getUint16(0, true) : 0;
      if (![1,7].includes(kind)) owner.children.push(n);
    }
  };
  old.children.forEach((n) => retainOpaque(n,fallback));
  return encode(fresh);
}
