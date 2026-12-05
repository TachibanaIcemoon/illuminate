const cdx: Record<string,number> = { singleOrDouble:3, singleOrAromatic:129, doubleOrAromatic:130, any:65535, dative:4096, ionic:8192, hydrogen:16384, threeCenter:32768 };
const cdxml: Record<string,string> = { singleOrDouble:"1 2", singleOrAromatic:"1 1.5", doubleOrAromatic:"2 1.5", any:"any", dative:"dative", ionic:"ionic", hydrogen:"hydrogen", threeCenter:"threecenter" };
export function queryBondFromCDX(n: number): string { return Object.entries(cdx).find(([,v]) => v === n)?.[0] ?? `cdx:${n}`; }
export function queryBondToCDX(value: string): number {
  const n = cdx[value] ?? (value.startsWith("cdx:") ? Number(value.slice(4)) : NaN);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw Error("此特殊键不能无损转为CDX，请保存原格式或JSON。");
  return n;
}
export function queryBondFromCDXML(value: string): string {
  return Object.entries(cdxml).find(([,v]) => v.toLowerCase() === value.toLowerCase().trim())?.[0] ?? `cdxml:${value}`;
}
export function queryBondToCDXML(value: string): string {
  const result = cdxml[value] ?? (value.startsWith("cdxml:") ? value.slice(6) : undefined);
  if (!result) throw Error("此特殊键不能无损转为CDXML，请保存原格式或JSON。");
  return result;
}
