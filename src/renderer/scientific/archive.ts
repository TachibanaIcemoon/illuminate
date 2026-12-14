const MAX_BYTES = 64 * 1024 * 1024;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let value = i;
  for (let bit = 0; bit < 8; bit++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes)
    value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

export async function decompress(
  bytes: Uint8Array,
  format: "gzip" | "deflate" | "deflate-raw",
  limit = MAX_BYTES,
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined")
    throw new Error("当前浏览器缺少解压支持。请先解压文件，或在桌面版中导入。");
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream(format));
  const reader = stream.getReader(),
    chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit)
        throw new Error(
          "解压内容超过64 MB或预期数组大小，请先截取需要的数据。",
        );
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const output = new Uint8Array(length);
  let position = 0;
  for (const chunk of chunks) {
    output.set(chunk, position);
    position += chunk.length;
  }
  return output;
}

/** Reads bounded ZIP members in the renderer; no executable or vendor runtime is needed. */
export async function readZip(
  bytes: Uint8Array,
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (
    let i = bytes.length - 22;
    i >= Math.max(0, bytes.length - 65_557);
    i--
  ) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("ZIP目录无效；请另存未加密的XLSX/ODS或CSV。");
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true))
    throw new Error("不支持分卷工作簿。");
  const count = view.getUint16(end + 10, true);
  let position = view.getUint32(end + 16, true),
    total = 0;
  if (count > 4096) throw new Error("工作簿包含过多ZIP成员。");
  const entries = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    if (
      position + 46 > bytes.length ||
      view.getUint32(position, true) !== 0x02014b50
    )
      throw new Error("ZIP目录被截断。");
    const flags = view.getUint16(position + 8, true),
      method = view.getUint16(position + 10, true);
    const expectedCRC = view.getUint32(position + 16, true);
    const compressed = view.getUint32(position + 20, true),
      length = view.getUint32(position + 24, true);
    const nameLength = view.getUint16(position + 28, true),
      extraLength = view.getUint16(position + 30, true),
      commentLength = view.getUint16(position + 32, true);
    const local = view.getUint32(position + 42, true);
    const name = new TextDecoder().decode(
      bytes.subarray(position + 46, position + 46 + nameLength),
    );
    position += 46 + nameLength + extraLength + commentLength;
    if (flags & 1) throw new Error("工作簿已加密，请另存未加密文件。");
    if (name.includes("..") || name.startsWith("/") || entries.has(name))
      throw new Error("ZIP成员路径无效或重复。");
    total += length;
    if (total > MAX_BYTES || length > MAX_BYTES)
      throw new Error("解压后的工作簿超过64 MB。");
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50)
      throw new Error("ZIP文件头无效。");
    const start =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true);
    if (start + compressed > bytes.length) throw new Error("ZIP数据被截断。");
    if (
      !name.endsWith(".xml") &&
      !name.endsWith(".rels") &&
      name !== "mimetype"
    )
      continue;
    const input = bytes.subarray(start, start + compressed);
    const data =
      method === 0
        ? input
        : method === 8
          ? await decompress(input, "deflate-raw", length)
          : undefined;
    if (!data || data.length !== length)
      throw new Error("工作簿压缩格式或解压长度无效。");
    if (crc32(data) !== expectedCRC)
      throw new Error("工作簿ZIP内容校验失败，请重新导出原文件。");
    entries.set(name, data);
  }
  return entries;
}

export function parseXML(text: string): Document {
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("XML不支持文档类型或外部实体。");
  if (typeof DOMParser === "undefined")
    throw new Error("请在桌面界面中读取XML工作簿或mzML文件。");
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.getElementsByTagName("parsererror").length)
    throw new Error("XML内容无效或被截断。");
  return document;
}
export const xmlElements = (
  root: Document | Element,
  localName: string,
): Element[] =>
  Array.from(root.getElementsByTagName("*")).filter(
    (element) => element.localName === localName,
  );

export function decodeText(bytes: Uint8Array, partial = false): string {
  const encodings =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? ["utf-16le"]
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? ["utf-16be"]
        : ["utf-8", "gb18030"];
  for (const encoding of encodings) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes, {stream:partial});
      if (!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) return text;
    } catch {
      /* Try the next supported encoding. */
    }
  }
  throw new Error(
    "未识别的二进制或文本编码。请导出UTF-8/UTF-16/GB18030数值文本。",
  );
}
