import {crc32} from "../scientific/archive";
const encoder=new TextEncoder();

export function zipStored(files: Readonly<Record<string, string>>): Uint8Array {
  const locals: Uint8Array[] = [], directory: Uint8Array[] = [];
  let offset = 0, directorySize = 0;
  for (const [name, value] of Object.entries(files)) {
    const path = encoder.encode(name), contents = encoder.encode(value), crc = crc32(contents);
    const local = new Uint8Array(30 + path.length), entry = new Uint8Array(46 + path.length);
    const lv = new DataView(local.buffer), cv = new DataView(entry.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(12, 33, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, contents.length, true);
    lv.setUint32(22, contents.length, true);
    lv.setUint16(26, path.length, true);
    local.set(path, 30);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(14, 33, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, contents.length, true);
    cv.setUint32(24, contents.length, true);
    cv.setUint16(28, path.length, true);
    cv.setUint32(42, offset, true);
    entry.set(path, 46);
    locals.push(local, contents);
    directory.push(entry);
    directorySize += entry.length;
    offset += local.length + contents.length;
  }
  const output = new Uint8Array(offset + directorySize + 22);
  let cursor = 0;
  for (const segment of [...locals, ...directory]) {
    output.set(segment, cursor);
    cursor += segment.length;
  }
  const eo = new DataView(output.buffer, cursor);
  eo.setUint32(0, 0x06054b50, true);
  eo.setUint16(8, directory.length, true);
  eo.setUint16(10, directory.length, true);
  eo.setUint32(12, directorySize, true);
  eo.setUint32(16, offset, true);
  return output;
}

export function xmlText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
