import type { ChemicalDrawing } from "./types";

/** Only rendered/chemical content participates; changing a title/save time cannot erase an opaque source. */
export function drawingFingerprint(doc: ChemicalDrawing): string {
  return JSON.stringify({ title: doc.title, atoms: doc.atoms, bonds: doc.bonds, annotations: doc.annotations, reaction: doc.reaction });
}
export function rememberExchange(doc: ChemicalDrawing, format: "cdx" | "cdxml" | "mol", content: string, highestID?: number) {
  doc.exchange = { format, content, fingerprint: drawingFingerprint(doc), highestID };
  return doc;
}
export function originalExchange(doc: ChemicalDrawing, format: "cdx" | "cdxml" | "mol"): string | undefined {
  return doc.exchange?.format === format && doc.exchange.fingerprint === drawingFingerprint(doc)
    ? doc.exchange.content : undefined;
}
export function assertExchangeCompatible(doc: ChemicalDrawing, format: "cdx" | "cdxml" | "mol") {
  if (doc.exchange?.opaque?.length && doc.exchange.format !== format)
    throw Error(`源文件包含此格式无法无损转换的对象（${doc.exchange.opaque.slice(0,3).join("、")}）。请保存源格式或illuminate JSON。`);
}
export function encodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function decodeBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

/** Use input IDs where possible, so retained metadata references continue to point at the same atoms. */
export function exchangeIDs(doc: ChemicalDrawing) {
  const occupied = new Set<number>();
  const ids = new Map<string, number>();
  const objects = [...doc.atoms, ...doc.bonds, ...doc.annotations];
  for (const item of objects) {
    const n = Number(item.exchangeID);
    if (item.exchangeID && Number.isInteger(n) && n > 0 && n < 0xffff0000 && !occupied.has(n)) {
      ids.set(item.id, n); occupied.add(n);
    }
  }
  let next = Math.max(9, doc.exchange?.highestID ?? 0, ...occupied) + 1;
  const allocate = () => { while (occupied.has(next)) next++; const n = next++; occupied.add(n); return n; };
  for (const item of objects) if (!ids.has(item.id)) ids.set(item.id, allocate());
  return { ids, allocate };
}
