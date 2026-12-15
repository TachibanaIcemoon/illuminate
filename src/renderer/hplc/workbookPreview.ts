import * as XLSX from "xlsx";
import { HPLC_WORKBOOK_PREVIEW_LIMIT } from "../../shared/hplc/workbook-source";

const maxRows = 1_000;
const maxColumns = 64;
const maxCells = 48_000;
const percentHeading = /^(?:产率|收率|剩余量|转化率|选择性)\s*[（(][%％][）)]$/u;

export interface PreviewCell {
  address: string;
  column: number;
  text: string;
  rows: number;
  columns: number;
  numeric: boolean;
  value?: number;
  numberFormat?: string;
  percentage?: boolean;
  highlight: boolean;
  fill?: string;
}

export interface PreviewSheet {
  name: string;
  headingRows: number;
  widths: number[];
  rows: PreviewCell[][];
}

export interface PreviewWorkbook {
  filename: string;
  sheets: PreviewSheet[];
}

function cellText(cell?: XLSX.CellObject): string {
  return cell?.w ?? String(cell?.v ?? "");
}

function cellFill(cell?: XLSX.CellObject): string | undefined {
  const style = cell?.s as { patternType?: string; fgColor?: { rgb?: string } } | undefined;
  const rgb = style?.fgColor?.rgb;
  if (style?.patternType === "solid" && rgb && /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/iu.test(rgb)) return "#" + rgb.slice(-6);
}

function previewSheet(name: string, sheet: XLSX.WorkSheet): PreviewSheet {
  const range = XLSX.utils.decode_range(sheet["!fullref"] ?? sheet["!ref"] ?? "A1");
  const height = range.e.r - range.s.r + 1;
  const width = range.e.c - range.s.c + 1;
  if (height > maxRows || width > maxColumns || height * width > maxCells) {
    throw new Error(`工作表「${name}」超出预览大小，请保留要查看的区域后再打开。`);
  }
  const label = /^(?:编号|样品编号|样品名|样品名称|样品|来源文件|文件名|sample(?:[ _]?id|[ _]?name)?|filename)$/iu;
  const offset = [0,1,2].find(i => i < height && label.test(cellText(sheet[
    XLSX.utils.encode_cell({r:range.s.r+i,c:range.s.c})]).trim()));
  const sampleHeader = sheet["!merges"]?.find(({s,e})=>s.c===range.s.c && e.c===s.c && s.r===range.s.r+(offset??-1));
  const headerEnd = sampleHeader ? sampleHeader.e.r-range.s.r : offset;
  const threeRows = height>=3 && label.test(cellText(sheet.A3).trim()) && /HPLC.*统计/iu.test(cellText(sheet.A1));
  const headingRows = threeRows ? 3 : headerEnd === undefined ? 0 : headerEnd + 1;
  const spans = new Map<number, { rows: number; columns: number }>();
  const covered = new Set<number>();
  for (const { s, e } of sheet["!merges"] ?? []) {
    if (s.r < range.s.r || s.c < range.s.c || e.r > range.e.r || e.c > range.e.c) continue;
    const start = (s.r - range.s.r) * width + s.c - range.s.c;
    spans.set(start, { rows: e.r - s.r + 1, columns: e.c - s.c + 1 });
    for (let row = s.r; row <= e.r; row++) {
      for (let col = s.c; col <= e.c; col++) {
        const index = (row - range.s.r) * width + col - range.s.c;
        if (index !== start) covered.add(index);
      }
    }
  }
  const widths = Array.from({ length: width }, (_, column) => {
    const c = column + range.s.c;
    const title = headingRows ? cellText(sheet[XLSX.utils.encode_cell({ r: range.s.r+headingRows-1, c })]) : "";
    const headingWidth = Array.from(title).reduce((size, char) => size + (/[^\x20-\x7e]/u.test(char) ? 13 : 7), 20);
    const storedWidth = sheet["!cols"]?.[c]?.wpx;
    return Math.min(300, Math.max(84, headingWidth, typeof storedWidth === "number" ? storedWidth : 110));
  });
  const percentColumns = new Set<number>();
  if (headingRows) for (let col = range.s.c; col <= range.e.c; col++) {
    if (percentHeading.test(cellText(sheet[XLSX.utils.encode_cell({ r: range.s.r+headingRows-1, c: col })]).trim())) percentColumns.add(col);
  }
  const rows = Array.from({ length: height }, (_, rowIndex) => {
    const row: PreviewCell[] = [];
    const r = rowIndex + range.s.r;
    for (let column = 0; column < width; column++) {
      const index = rowIndex * width + column;
      if (covered.has(index)) continue;
      const c = column + range.s.c;
      const address = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[address] as XLSX.CellObject | undefined;
      const value = cell?.t === "n" && typeof cell.v === "number" && Number.isFinite(cell.v) ? cell.v : undefined;
      const numeric = value !== undefined;
      const percentage = numeric && typeof cell?.z === "string" && /%/u.test(cell.z.replace(/"[^"]*"|\\./gu, ""));
      row.push({
        address, column, text: cellText(cell), ...(spans.get(index) ?? { rows: 1, columns: 1 }), numeric, value, percentage,
        numberFormat: numeric && typeof cell?.z === "string" ? cell.z : undefined,
        highlight: value !== undefined && (value < 0 || value * (percentage ? 100 : 1) > 100) && (percentage || percentColumns.has(c)),
        fill: cellFill(cell),
      });
    }
    return row;
  });
  return { name, headingRows, widths, rows };
}

export function readPreviewWorkbook(bytes: Uint8Array, filename: string): PreviewWorkbook {
  if (bytes.byteLength > HPLC_WORKBOOK_PREVIEW_LIMIT) throw new Error("Excel 工作簿超过 8 MB，无法预览。");
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04)
    throw new Error("请选择有效的 .xlsx 工作簿。");
  const book = XLSX.read(bytes, {
    type: "array", cellStyles: true, cellHTML: false, cellText: true, cellNF: true, cellFormula: false, bookVBA: false, sheetRows: maxRows + 1,
  });
  const visible = book.SheetNames.filter((_, index) => !book.Workbook?.Sheets?.[index]?.Hidden);
  if (!visible.length) throw new Error("此工作簿没有可见工作表。");
  if (visible.length > 24) throw new Error("工作簿超过 24 张可见工作表，请拆分后打开。");
  const sheets = visible.map((name) => previewSheet(name, book.Sheets[name]));
  return { filename, sheets };
}
